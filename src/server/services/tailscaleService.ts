// src/server/services/tailscaleService.ts - Local Tailscale CLI status, peer discovery & connect helper
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';

export interface TailscalePeer {
  id: string;
  hostName: string;
  dnsName: string;
  ip: string;
  online: boolean;
  os?: string;
}

export interface TailscaleStatusResult {
  installed: boolean;
  running: boolean;
  loggedIn: boolean;
  backendState: string;
  selfIp: string | null;
  selfName: string | null;
  authUrl: string | null;
  peers: TailscalePeer[];
  error?: string;
}

function resolveTailscaleBinary(): string | null {
  if (process.platform === 'win32') {
    const candidates = [
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Tailscale', 'tailscale.exe'),
      path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Tailscale', 'tailscale.exe'),
      path.join(process.env.LOCALAPPDATA || '', 'Tailscale', 'tailscale.exe'),
    ].filter(Boolean);
    for (const candidate of candidates) {
      try {
        if (fs.existsSync(candidate)) {
          return candidate;
        }
      } catch {
        // ignore
      }
    }
    return 'tailscale.exe';
  }
  if (process.platform === 'darwin') {
    const macApp = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';
    if (fs.existsSync(macApp)) return macApp;
  }
  return 'tailscale';
}

function runCli(
  bin: string,
  args: string[],
  timeoutMs = 5000
): Promise<{ code: number | null; stdout: string; stderr: string; notFound?: boolean }> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;

    const child = execFile(bin, args, { timeout: timeoutMs, windowsHide: true }, (err, out, errOut) => {
      if (settled) return;
      settled = true;
      stdout = out || stdout;
      stderr = errOut || stderr;
      const code = typeof (err as any)?.code === 'number' ? (err as any).code : err ? 1 : 0;
      const notFound = (err as any)?.code === 'ENOENT';
      resolve({ code, stdout, stderr, notFound });
    });

    child.stdout?.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr?.on('data', (chunk) => {
      stderr += String(chunk);
    });
  });
}

function pickIpv4(ips: unknown): string | null {
  if (!Array.isArray(ips)) return null;
  const ipv4 = ips.find((ip) => typeof ip === 'string' && /^\d+\.\d+\.\d+\.\d+$/.test(ip));
  return typeof ipv4 === 'string' ? ipv4 : null;
}

function extractAuthUrl(text: string): string | null {
  const match = text.match(/https:\/\/login\.tailscale\.com\/[^\s"']+/i);
  return match ? match[0] : null;
}

export async function getTailscaleStatus(): Promise<TailscaleStatusResult> {
  const bin = resolveTailscaleBinary();
  if (!bin) {
    return {
      installed: false,
      running: false,
      loggedIn: false,
      backendState: 'NotInstalled',
      selfIp: null,
      selfName: null,
      authUrl: null,
      peers: [],
    };
  }

  const res = await runCli(bin, ['status', '--json'], 5000);
  if (res.notFound) {
    return {
      installed: false,
      running: false,
      loggedIn: false,
      backendState: 'NotInstalled',
      selfIp: null,
      selfName: null,
      authUrl: null,
      peers: [],
    };
  }

  let parsed: any = null;
  try {
    parsed = JSON.parse(res.stdout);
  } catch {
    // tailscale status --json sometimes returns non-JSON if daemon is stopped
    return {
      installed: true,
      running: false,
      loggedIn: false,
      backendState: 'Stopped',
      selfIp: null,
      selfName: null,
      authUrl: extractAuthUrl(`${res.stdout}\n${res.stderr}`),
      peers: [],
      error: res.stderr.trim() || res.stdout.trim() || undefined,
    };
  }

  const backendState = String(parsed?.BackendState || 'Unknown');
  const running = backendState === 'Running';
  const loggedIn = backendState !== 'NeedsLogin' && backendState !== 'NoState';
  const selfIp = pickIpv4(parsed?.Self?.TailscaleIPs) || pickIpv4(parsed?.TailscaleIPs);
  const selfName = parsed?.Self?.HostName || null;
  const authUrl = parsed?.AuthURL || extractAuthUrl(`${res.stdout}\n${res.stderr}`) || null;

  const peers: TailscalePeer[] = [];
  const rawPeers = parsed?.Peer && typeof parsed.Peer === 'object' ? Object.entries(parsed.Peer) : [];
  for (const [id, peerVal] of rawPeers) {
    const p = peerVal as any;
    const ip = pickIpv4(p?.TailscaleIPs);
    if (!ip) continue;
    peers.push({
      id,
      hostName: String(p?.HostName || p?.DNSName || ip).replace(/\.$/, ''),
      dnsName: String(p?.DNSName || '').replace(/\.$/, ''),
      ip,
      online: Boolean(p?.Online),
      os: p?.OS ? String(p.OS) : undefined,
    });
  }

  peers.sort((a, b) => {
    if (a.online !== b.online) return a.online ? -1 : 1;
    return a.hostName.localeCompare(b.hostName);
  });

  return {
    installed: true,
    running,
    loggedIn,
    backendState,
    selfIp,
    selfName,
    authUrl,
    peers,
  };
}

export async function connectTailscale(): Promise<{
  success: boolean;
  authUrl: string | null;
  status: TailscaleStatusResult;
  message: string;
}> {
  const bin = resolveTailscaleBinary();
  if (!bin) {
    const status = await getTailscaleStatus();
    return {
      success: false,
      authUrl: null,
      status,
      message: 'Tailscale is not installed on this computer.',
    };
  }

  const upRes = await runCli(bin, ['up'], 6000);
  if (upRes.notFound) {
    const status = await getTailscaleStatus();
    return {
      success: false,
      authUrl: null,
      status,
      message: 'Tailscale is not installed on this computer.',
    };
  }

  const status = await getTailscaleStatus();
  const authUrl = extractAuthUrl(`${upRes.stdout}\n${upRes.stderr}`) || status.authUrl;

  if (status.running) {
    return {
      success: true,
      authUrl: null,
      status,
      message: status.selfIp
        ? `Tailscale connected (${status.selfIp}).`
        : 'Tailscale connected.',
    };
  }

  if (authUrl) {
    return {
      success: true,
      authUrl,
      status,
      message: 'Complete Tailscale sign-in in your browser to finish connecting.',
    };
  }

  return {
    success: false,
    authUrl: null,
    status,
    message: upRes.stderr.trim() || upRes.stdout.trim() || `Tailscale state: ${status.backendState}`,
  };
}

export async function switchTailscaleAccount(): Promise<{
  success: boolean;
  authUrl: string | null;
  status: TailscaleStatusResult;
  message: string;
}> {
  const bin = resolveTailscaleBinary();
  if (!bin) {
    const status = await getTailscaleStatus();
    return {
      success: false,
      authUrl: null,
      status,
      message: 'Tailscale is not installed on this computer.',
    };
  }

  // Sign out of current Tailscale ID first, ignoring non-fatal errors if already logged out
  const logoutRes = await runCli(bin, ['logout'], 6000);
  if (logoutRes.notFound) {
    const status = await getTailscaleStatus();
    return {
      success: false,
      authUrl: null,
      status,
      message: 'Tailscale is not installed on this computer.',
    };
  }

  // Initiate fresh sign-in flow so user can authenticate with a different Tailscale ID
  const upRes = await runCli(bin, ['up', '--force-reauth'], 8000);
  const status = await getTailscaleStatus();
  const authUrl =
    extractAuthUrl(`${upRes.stdout}\n${upRes.stderr}`) ||
    extractAuthUrl(`${logoutRes.stdout}\n${logoutRes.stderr}`) ||
    status.authUrl;

  if (authUrl) {
    return {
      success: true,
      authUrl,
      status,
      message: 'Signed out of previous Tailscale ID. Complete sign-in in your browser with the new Tailscale account.',
    };
  }

  return {
    success: status.loggedIn === false || status.running,
    authUrl: null,
    status,
    message:
      status.backendState === 'NeedsLogin'
        ? 'Signed out of previous Tailscale ID. Click Connect / Sign In or open the Tailscale app to log in with the new ID.'
        : upRes.stderr.trim() || upRes.stdout.trim() || `Tailscale state: ${status.backendState}`,
  };
}
