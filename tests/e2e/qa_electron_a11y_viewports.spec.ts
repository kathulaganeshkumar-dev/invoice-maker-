import { test, expect, _electron as electron } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import fs from 'fs';
import os from 'os';
import path from 'path';

const VIEWPORTS = [
  { width: 1024, height: 768, label: '1024x768 (XGA / Legacy)' },
  { width: 1280, height: 720, label: '1280x720 (HD)' },
  { width: 1366, height: 768, label: '1366x768 (Laptop)' },
  { width: 1440, height: 900, label: '1440x900 (WXGA+)' },
  { width: 1536, height: 864, label: '1536x864 (125% Scale FHD)' },
  { width: 1600, height: 900, label: '1600x900 (HD+)' },
  { width: 1920, height: 1080, label: '1920x1080 (Full HD)' },
  { width: 2560, height: 1440, label: '2560x1440 (2K QHD)' },
];

test('Phase 7: Accessibility (axe-core), Light/Dark Theme & ALL 8 Monitor Dimensions', async ({ page, request }) => {
  await page.goto('/');
  await expect(page.getByText('CONNECTED', { exact: false })).toBeVisible();

  // Axe audit on Login Screen
  const loginAxe = await new AxeBuilder({ page }).analyze();
  const loginViolations = loginAxe.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, help: v.help }));
  console.log('[A11Y-LOGIN]', JSON.stringify(loginViolations));

  // Bootstrap admin & company
  await page.getByPlaceholder('Administrator Name').fill('A11y Admin');
  await page.getByPlaceholder('EMP-001').fill('A11Y-01');
  await page.getByPlaceholder('Enter your username').fill('a11y_admin');
  await page.getByPlaceholder('Minimum 6 characters').fill('A11yPass123!');
  await page.getByPlaceholder('Re-enter password').fill('A11yPass123!');
  await page.locator('button[type="submit"]').click();
  await expect(page.locator('button[type="submit"]')).not.toBeVisible({ timeout: 15_000 });

  const token = await page.evaluate(() => sessionStorage.getItem('eim_auth_token') || '');
  const compRes = await request.post('/api/companies', {
    headers: { Authorization: `Bearer ${token}` },
    data: { name: 'Viewport Test Corp', gstin: '32ABCDE1234F1Z5', state: 'Kerala', state_code: '32' },
  });
  expect(compRes.status()).toBe(201);

  await page.goto('/');
  await expect(page.getByText('Executive Financial Dashboard')).toBeVisible({ timeout: 15_000 });
  const dismiss = page.getByRole('button', { name: /Dismiss for today/i });
  if (await dismiss.isVisible().catch(() => false)) await dismiss.click();

  // Axe audit on Dashboard (Light mode)
  const dashAxeLight = await new AxeBuilder({ page }).analyze();
  console.log('[A11Y-DASH-LIGHT]', JSON.stringify(dashAxeLight.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, help: v.help }))));

  // Toggle Dark Mode & run Axe audit
  await page.getByRole('button', { name: /Toggle Dark\/Light Mode/i }).click();
  await page.waitForTimeout(200);
  const dashAxeDark = await new AxeBuilder({ page }).analyze();
  console.log('[A11Y-DASH-DARK]', JSON.stringify(dashAxeDark.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, targets: v.nodes.map((n) => ({ html: n.html.slice(0,120), target: n.target })) }))));
  // Toggle back to Light
  await page.getByRole('button', { name: /Toggle Dark\/Light Mode/i }).click();

  // Test all 8 monitor resolutions across key screens!
  const screens = ['Dashboard', 'Invoices (Sales)', 'Quotations', 'Purchases', 'Inventory & Stock', 'Reports & GST', 'Backup & Restore'];
  const overflowIssues: any[] = [];
  for (const vp of VIEWPORTS) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    for (const s of screens) {
      await page.getByRole('button', { name: new RegExp(`^${s.replace(/[()]/g, '\\$&')}$`, 'i') }).click();
      await page.waitForTimeout(150);
      const metrics = await page.evaluate(() => ({
        docScrollW: document.documentElement.scrollWidth,
        docClientW: document.documentElement.clientWidth,
        bodyScrollW: document.body.scrollWidth,
      }));
      if (metrics.docScrollW > metrics.docClientW + 2) {
        overflowIssues.push({ viewport: vp.label, screen: s, scrollW: metrics.docScrollW, clientW: metrics.docClientW, overflowPx: metrics.docScrollW - metrics.docClientW });
      }
    }
  }
  console.log('[VIEWPORT-OVERFLOW]', JSON.stringify(overflowIssues, null, 2));
});

test('Phase 3: Real Native Electron Desktop Shell E2E (isolated temp AppData)', async () => {
  const tempData = fs.mkdtempSync(path.join(os.tmpdir(), 'eim-electron-qa-'));
  const exePath = path.resolve('version 2.0/win-unpacked/Enterprise Management.exe');
  const env = { ...process.env, APP_DATA_DIR: tempData, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' };
  delete env.ELECTRON_RUN_AS_NODE;

  const electronApp = await electron.launch({ executablePath: exePath, env });
  try {
    const win = await electronApp.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    const title = await win.title();
    const apiKeys = await win.evaluate(() => Object.keys((window as any).electronAPI || {}));
    const hasNode = await win.evaluate(() => typeof (window as any).require !== 'undefined' || typeof (window as any).process !== 'undefined');
    const bounds = await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getBounds());
    console.log('[ELECTRON]', JSON.stringify({ title, apiKeys, nodeExposedInRenderer: hasNode, bounds }));
    expect(hasNode).toBe(false);
    expect(apiKeys.length).toBeGreaterThan(0);
  } finally {
    await electronApp.close();
    try { fs.rmSync(tempData, { recursive: true, force: true }); } catch {}
  }
});
