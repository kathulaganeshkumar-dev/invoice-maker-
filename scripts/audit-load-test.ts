import fs from 'fs';
import os from 'os';
import path from 'path';
import { performance } from 'perf_hooks';
import { startServer, stopServer } from '../src/server';

type Sample = { status: number; elapsedMs: number };

async function main() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eim-load-audit-'));
  process.env.APP_DATA_DIR = dataDir;
  process.env.SERVER_HOST = '127.0.0.1';
  const cpuStart = process.cpuUsage();
  let serverStarted = false;

  try {
    const app = (await startServer(0)) as any;
    serverStarted = true;
    const port = Number(app.httpServer.address().port);
    const base = `http://127.0.0.1:${port}/api`;

    const bootstrap = await fetch(`${base}/auth/bootstrap-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        full_name: 'Load Audit Admin',
        employee_code: 'LOAD-ADMIN',
        username: 'load_admin',
        password: 'LoadAuditPassword123!',
      }),
    });
    if (!bootstrap.ok) throw new Error(`Admin bootstrap failed: ${bootstrap.status} ${await bootstrap.text()}`);
    const { token } = (await bootstrap.json()) as { token: string };

    const companyRes = await fetch(`${base}/companies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ name: 'Load Audit Co', state_code: '27', state_name: 'Maharashtra' }),
    });
    if (!companyRes.ok) throw new Error(`Company setup failed: ${companyRes.status} ${await companyRes.text()}`);
    const { id: companyId } = (await companyRes.json()) as { id: string };

    const levels = [1, 5, 10, 25, 50];
    const results: Record<string, unknown>[] = [];
    for (const users of levels) {
      const samples: Sample[] = [];
      const startedAt = performance.now();
      await Promise.all(
        Array.from({ length: users }, async (_, index) => {
          for (const request of [
            {
              method: 'GET',
              endpoint: `/companies/${companyId}/reports/dashboard`,
            },
            {
              method: 'POST',
              endpoint: `/companies/${companyId}/customers`,
              body: { name: `Load ${users} User ${index + 1}`, state_code: '27' },
            },
          ]) {
            const start = performance.now();
            try {
              const res = await fetch(`${base}${request.endpoint}`, {
                method: request.method,
                headers: {
                  Authorization: `Bearer ${token}`,
                  'Content-Type': 'application/json',
                  ...(request.method === 'POST'
                    ? { 'X-Idempotency-Key': `load-${users}-${index}-${Math.random().toString(36).slice(2)}` }
                    : {}),
                },
                ...(request.body ? { body: JSON.stringify(request.body) } : {}),
              });
              await res.arrayBuffer();
              samples.push({ status: res.status, elapsedMs: performance.now() - start });
            } catch {
              samples.push({ status: 0, elapsedMs: performance.now() - start });
            }
          }
        })
      );

      const ordered = samples.map((s) => s.elapsedMs).sort((a, b) => a - b);
      const percentile = (p: number) => ordered[Math.max(0, Math.ceil(p * ordered.length) - 1)] || 0;
      results.push({
        virtualUsers: users,
        requests: samples.length,
        failedRequests: samples.filter((s) => s.status < 200 || s.status >= 300).length,
        elapsedMs: Number((performance.now() - startedAt).toFixed(1)),
        throughputReqPerSec: Number((samples.length / ((performance.now() - startedAt) / 1000)).toFixed(1)),
        p95Ms: Number(percentile(0.95).toFixed(1)),
        p99Ms: Number(percentile(0.99).toFixed(1)),
        maxMs: Number(Math.max(0, ...ordered).toFixed(1)),
      });
    }

    // Let response-finish hooks persist their sync events before the test shuts down Knex.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const cpu = process.cpuUsage(cpuStart);
    const report = {
      test: 'single-process HTTP dashboard reads + customer creates',
      note: 'All virtual users share one administrator token and one local server; this is not equivalent to separate PCs or sessions.',
      dbBytes: fs.statSync(path.join(dataDir, 'invoice_manager.sqlite3')).size,
      processRssBytes: process.memoryUsage().rss,
      processCpuMs: Number(((cpu.user + cpu.system) / 1000).toFixed(1)),
      results,
    };
    console.log(JSON.stringify(report, null, 2));
  } finally {
    if (serverStarted) await stopServer();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
