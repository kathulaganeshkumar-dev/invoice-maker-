// src/renderer/components/LoginScreen.tsx - Mandatory Employee Login & Host Connection Screen
import React, { useState, useEffect } from 'react';
import { AuthenticatedEmployee } from '../../shared/types';
import { api, getHostOrigin, setAuthToken, setLocalDeviceIdentity } from '../services/api';
import {
  Lock,
  User,
  Eye,
  EyeOff,
  Server,
  Wifi,
  WifiOff,
  ShieldCheck,
  AlertCircle,
  Loader2,
  CheckCircle2,
  Settings2,
  KeyRound,
  Upload,
  X,
} from 'lucide-react';

interface Props {
  onLoginSuccess: (session: AuthenticatedEmployee) => void;
  initialError?: string | null;
}

export const LoginScreen: React.FC<Props> = ({ onLoginSuccess, initialError }) => {
  const [needsBootstrap, setNeedsBootstrap] = useState<boolean>(false);
  const [checkingHost, setCheckingHost] = useState<boolean>(true);
  const [hostOnline, setHostOnline] = useState<boolean>(false);

  // Login form state
  const [username, setUsername] = useState<string>(() => {
    try {
      return localStorage.getItem('eim_remembered_username') || '';
    } catch {
      return '';
    }
  });
  const [password, setPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [rememberUsername, setRememberUsername] = useState<boolean>(() => {
    try {
      return localStorage.getItem('eim_remember_username') !== 'false';
    } catch {
      return true;
    }
  });
  const [keepSignedIn, setKeepSignedIn] = useState<boolean>(() => {
    try {
      return localStorage.getItem('eim_auto_login_enabled') === 'true';
    } catch {
      return false;
    }
  });
  const [saveHostConnection, setSaveHostConnection] = useState<boolean>(true);

  // First-time Host Admin Bootstrap state
  const [fullName, setFullName] = useState<string>('');
  const [employeeCode, setEmployeeCode] = useState<string>('EMP-001');
  const [designation, setDesignation] = useState<string>('Central Host');
  const [confirmPassword, setConfirmPassword] = useState<string>('');
  const [backupFile, setBackupFile] = useState<File | null>(null);

  // Host Connection Settings
  const [showHostConfig, setShowHostConfig] = useState<boolean>(false);
  const [hostIp, setHostIp] = useState<string>(() => {
    try {
      return localStorage.getItem('eim_lan_host_ip') || '';
    } catch {
      return '';
    }
  });
  const [hostPort, setHostPort] = useState<string>(() => {
    try {
      return localStorage.getItem('eim_lan_host_port') || '4200';
    } catch {
      return '4200';
    }
  });
  const [useHttps, setUseHttps] = useState<boolean>(() => {
    try {
      return localStorage.getItem('eim_lan_use_https') === 'true';
    } catch {
      return false;
    }
  });

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(initialError || null);

  // Tailscale live status & peer picker
  const [tsStatus, setTsStatus] = useState<{
    installed: boolean;
    running: boolean;
    loggedIn: boolean;
    backendState: string;
    selfIp: string | null;
    selfName: string | null;
    authUrl: string | null;
    peers: Array<{ id: string; hostName: string; dnsName: string; ip: string; online: boolean; os?: string }>;
  } | null>(null);
  const [tsLoading, setTsLoading] = useState<boolean>(false);
  const [tsConnecting, setTsConnecting] = useState<boolean>(false);
  const [tsMessage, setTsMessage] = useState<string | null>(null);

  const loadTailscaleStatus = async () => {
    setTsLoading(true);
    setTsMessage(null);
    try {
      const s = await api.getTailscaleStatus();
      setTsStatus(s);
      if (s.error) {
        setTsMessage(s.error);
      }
    } catch (err: any) {
      setTsStatus(null);
      setTsMessage(err?.message || 'Unable to check Tailscale status.');
    } finally {
      setTsLoading(false);
    }
  };

  const handleConnectTailscale = async () => {
    setTsConnecting(true);
    setTsMessage(null);
    try {
      const res = await api.connectTailscale();
      setTsStatus(res.status);
      setTsMessage(res.message);
      if (res.authUrl) {
        window.open(res.authUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (err: any) {
      setTsMessage(err?.message || 'Could not connect Tailscale.');
    } finally {
      setTsConnecting(false);
    }
  };

  const handleSwitchTailscaleAccount = async () => {
    setTsConnecting(true);
    setTsMessage(null);
    try {
      const res = await api.switchTailscaleAccount();
      setTsStatus(res.status);
      setTsMessage(res.message);
      if (res.authUrl) {
        window.open(res.authUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (err: any) {
      setTsMessage(err?.message || 'Could not switch Tailscale account.');
    } finally {
      setTsConnecting(false);
    }
  };

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('hostOffline') === '1') {
        const savedHost = params.get('savedHost');
        const savedPort = params.get('savedPort');
        if (savedHost) setHostIp(savedHost);
        if (savedPort) setHostPort(savedPort);
        setShowHostConfig(true);
        setError(
          `Could not reach Central Host${savedHost ? ` at ${savedHost}:${savedPort || '4200'}` : ''}. Update the IP / Tailscale / VPN below or switch to This PC as Central Host.`
        );
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (showHostConfig) {
      loadTailscaleStatus();
    }
  }, [showHostConfig]);

  useEffect(() => {
    if (initialError) setError(initialError);
  }, [initialError]);

  const [hostStatusLabel, setHostStatusLabel] = useState<string>('Checking host server...');

  const probeHost = async () => {
    setCheckingHost(true);
    setHostStatusLabel('Checking host server...');
    try {
      const health = await api.checkHostHealthDetailed();
      if (!health.reachable) {
        setHostOnline(false);
        setShowHostConfig(true);
        const mode = localStorage.getItem('eim_lan_role');
        const hostVal = localStorage.getItem('eim_lan_host_ip');
        if (mode === 'LAN_CLIENT' && !hostVal) {
          setHostStatusLabel('SERVER NOT CONFIGURED');
        } else {
          setHostStatusLabel('SERVER UNAVAILABLE');
        }
        return;
      }
      if (!health.dbConnected) {
        setHostOnline(false);
        setHostStatusLabel('DATABASE UNAVAILABLE');
        return;
      }
      setHostOnline(true);
      setHostStatusLabel('CONNECTED');
      const [bs] = await Promise.all([
        api.getBootstrapStatus().catch(() => ({ needsBootstrap: false })),
        api.syncAndCacheRemoteServerConfig().catch(() => null),
      ]);
      setNeedsBootstrap(Boolean(bs?.needsBootstrap));
    } catch {
      setHostOnline(false);
      setHostStatusLabel('SERVER UNAVAILABLE');
    } finally {
      setCheckingHost(false);
    }
  };

  useEffect(() => {
    probeHost();
  }, []);

  const handleSaveHostConnection = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmedHost = hostIp.trim();
    const trimmedPort = hostPort.trim() || '4200';
    try {
      if (saveHostConnection) {
        if (trimmedHost) {
          localStorage.setItem('eim_lan_role', 'LAN_CLIENT');
          localStorage.setItem('eim_lan_host_ip', trimmedHost);
          localStorage.setItem('eim_lan_host_port', trimmedPort);
          localStorage.setItem('eim_lan_use_https', useHttps ? 'true' : 'false');
        } else {
          localStorage.setItem('eim_lan_role', 'LAN_HOST');
          localStorage.removeItem('eim_lan_host_ip');
          localStorage.setItem('eim_lan_use_https', 'false');
        }
        const electronAPI = (window as any)?.electronAPI;
        if (electronAPI?.setLanConfig) {
          await electronAPI.setLanConfig({
            role: trimmedHost ? 'LAN_CLIENT' : 'LAN_HOST',
            hostIp: trimmedHost,
            port: Number(trimmedPort) || 4200,
          }).catch(() => {});
        }
      }
    } catch {
      // ignore storage errors
    }
    await probeHost();
    setShowHostConfig(false);
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!hostOnline) {
      setError('Cannot log in: Central Host server is unavailable. Check LAN/VPN or Host Connection settings.');
      return;
    }

    setSubmitting(true);
    try {
      const deviceId = localStorage.getItem('eim_device_id') || undefined;
      const deviceName = localStorage.getItem('eim_device_name') || undefined;

      if (needsBootstrap) {
        if (!fullName.trim() || !employeeCode.trim() || !username.trim()) {
          throw new Error('Full Name, Employee ID, and Username are required.');
        }
        if (password.length < 6) {
          throw new Error('Password must be at least 6 characters.');
        }
        if (password !== confirmPassword) {
          throw new Error('Passwords do not match.');
        }
        let res: { employee: any; token: string; session: AuthenticatedEmployee };
        if (backupFile) {
          const formData = new FormData();
          formData.append('file', backupFile);
          formData.append('full_name', fullName.trim());
          formData.append('employee_code', employeeCode.trim());
          formData.append('username', username.trim());
          formData.append('password', password);
          formData.append('designation', designation.trim() || 'Central Host');
          if (deviceId) formData.append('device_id', deviceId);
          if (deviceName) formData.append('device_name', deviceName);
          res = await api.bootstrapWithBackup(formData);
        } else {
          res = await api.bootstrapAdmin({
            full_name: fullName.trim(),
            employee_code: employeeCode.trim(),
            username: username.trim(),
            password,
            designation: designation.trim() || 'Central Host',
            device_id: deviceId,
            device_name: deviceName,
          });
        }
        setAuthToken(res.token, keepSignedIn);
        try {
          localStorage.setItem('eim_remember_username', rememberUsername ? 'true' : 'false');
          localStorage.setItem('eim_auto_login_enabled', keepSignedIn ? 'true' : 'false');
          if (rememberUsername) {
            localStorage.setItem('eim_remembered_username', username.trim());
          } else {
            localStorage.removeItem('eim_remembered_username');
          }
        } catch {
          // ignore
        }
        setLocalDeviceIdentity(res.session.deviceId, res.session.deviceName, res.session.fullName);
        onLoginSuccess(res.session);
        return;
      }

      const res = await api.login({
        username: username.trim(),
        password,
        device_id: deviceId,
        device_name: deviceName,
      });
      setAuthToken(res.token, keepSignedIn);
      try {
        localStorage.setItem('eim_remember_username', rememberUsername ? 'true' : 'false');
        localStorage.setItem('eim_auto_login_enabled', keepSignedIn ? 'true' : 'false');
        if (rememberUsername) {
          localStorage.setItem('eim_remembered_username', username.trim());
        } else {
          localStorage.removeItem('eim_remembered_username');
        }
      } catch {
        // ignore
      }
      setLocalDeviceIdentity(res.session.deviceId, res.session.deviceName, res.session.fullName);
      onLoginSuccess(res.session);
    } catch (err: any) {
      setError(err?.message || 'Login failed. Please check your credentials.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="min-h-screen w-full flex items-center justify-center bg-slate-100 dark:bg-slate-950 p-4 select-none">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        {/* Header */}
        <div className="px-6 py-5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 flex items-center justify-center shadow-sm">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-bold text-black dark:text-slate-100 leading-tight">
                Enterprise Management 2.0
              </h1>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                {needsBootstrap ? 'Initial Central Host Server Setup' : 'Central Host, Admin & Employee Login'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowHostConfig((v) => !v)}
            title="Host Connection Settings"
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300"
          >
            <Settings2 className="w-4 h-4" />
          </button>
        </div>

        {/* Host Connectivity Status Bar */}
        <div className="px-6 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs bg-white dark:bg-slate-900">
          <div className="flex items-center space-x-2">
            {checkingHost ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-500" />
                <span className="text-slate-600 dark:text-slate-400">Checking host server...</span>
              </>
            ) : hostOnline ? (
              <>
                <Wifi className="w-3.5 h-3.5 text-emerald-600" />
                <span className="font-semibold text-emerald-700 dark:text-emerald-400">{hostStatusLabel}</span>
              </>
            ) : (
              <>
                <WifiOff className="w-3.5 h-3.5 text-rose-600" />
                <span className="font-semibold text-rose-600 dark:text-rose-400">{hostStatusLabel}</span>
              </>
            )}
          </div>
          <div className="flex items-center space-x-2">
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate max-w-[170px]">
              {getHostOrigin()}
            </span>
            <button
              type="button"
              onClick={probeHost}
              className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 hover:underline"
            >
              Retry
            </button>
          </div>
        </div>

        {/* Optional Host Connection Configuration */}
        {showHostConfig && (
          <form
            onSubmit={handleSaveHostConnection}
            className="px-6 py-4 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-700 space-y-3 text-xs"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-1.5 font-bold text-black dark:text-slate-100">
                <Server className="w-3.5 h-3.5" />
                <span>Central Host Connection (LAN / Wi-Fi / VPN)</span>
              </div>
              <button
                type="button"
                onClick={loadTailscaleStatus}
                disabled={tsLoading}
                className="text-[10px] font-semibold text-slate-600 dark:text-slate-300 hover:underline disabled:opacity-50"
              >
                {tsLoading ? 'Checking Tailscale...' : 'Refresh Tailscale'}
              </button>
            </div>

            {/* Integrated Tailscale Status & Host Picker */}
            {tsStatus && (
              <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center space-x-1.5 text-[11px]">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        tsStatus.running
                          ? 'bg-emerald-500'
                          : tsStatus.installed
                          ? 'bg-amber-500'
                          : 'bg-slate-400'
                      }`}
                    />
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      {tsStatus.running
                        ? `Tailscale Connected${tsStatus.selfIp ? ` (${tsStatus.selfIp})` : ''}`
                        : tsStatus.installed
                        ? `Tailscale: ${tsStatus.backendState}`
                        : 'Tailscale Not Installed'}
                    </span>
                  </div>
                  {!tsStatus.installed ? (
                    <a
                      href="https://tailscale.com/download"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2 py-1 rounded bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[10px] font-bold"
                    >
                      Install Tailscale
                    </a>
                  ) : (
                    <div className="flex items-center space-x-1.5">
                      {!tsStatus.running && (
                        <button
                          type="button"
                          onClick={handleConnectTailscale}
                          disabled={tsConnecting}
                          className="px-2.5 py-1 rounded bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[10px] font-bold disabled:opacity-50"
                        >
                          {tsConnecting ? 'Connecting...' : 'Connect / Sign In'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleSwitchTailscaleAccount}
                        disabled={tsConnecting}
                        className="px-2 py-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-[10px] font-semibold hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50"
                        title="Sign out of current Tailscale ID and log in with a different Tailscale account"
                      >
                        Switch Tailscale ID
                      </button>
                    </div>
                  )}
                </div>

                {tsMessage && (
                  <div className="text-[10px] text-slate-600 dark:text-slate-300">{tsMessage}</div>
                )}

                {tsStatus.running && tsStatus.peers.length > 0 && (
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Quick-Pick Host PC from Tailscale:
                    </label>
                    <select
                      value={tsStatus.peers.some((p) => p.ip === hostIp.trim()) ? hostIp.trim() : ''}
                      onChange={(e) => {
                        if (e.target.value) setHostIp(e.target.value);
                      }}
                      className="w-full border border-slate-300 dark:border-slate-600 rounded-md px-2 py-1 text-[11px] bg-slate-50 dark:bg-slate-800 text-black dark:text-slate-100"
                    >
                      <option value="">-- Select a Tailscale PC --</option>
                      {tsStatus.peers.map((peer) => (
                        <option key={peer.id} value={peer.ip}>
                          {peer.hostName} ({peer.ip}) {peer.online ? '• Online' : '• Offline'}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}
            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2">
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Host IP / Hostname (blank = This PC)
                </label>
                <input
                  type="text"
                  value={hostIp}
                  onChange={(e) => setHostIp(e.target.value)}
                  placeholder="e.g. 192.168.1.10 or 100.x.x.x"
                  className="w-full border border-slate-300 dark:border-slate-600 rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 text-black dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Port
                </label>
                <input
                  type="text"
                  value={hostPort}
                  onChange={(e) => setHostPort(e.target.value)}
                  placeholder="4200"
                  className="w-full border border-slate-300 dark:border-slate-600 rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 text-black dark:text-slate-100"
                />
              </div>
            </div>
            <label className="flex items-center space-x-2 cursor-pointer text-[11px] text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={useHttps}
                onChange={(e) => setUseHttps(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>Use encrypted HTTPS/TLS connection (recommended for remote VPN/gateway)</span>
            </label>
            <label className="flex items-center space-x-2 cursor-pointer text-[11px] text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={saveHostConnection}
                onChange={(e) => setSaveHostConnection(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>Save host connection for automatic connection on startup</span>
            </label>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setHostIp('');
                  setHostPort('4200');
                  setUseHttps(false);
                }}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                Use This PC (Central Host)
              </button>
              <div className="flex space-x-2">
                <button
                  type="button"
                  onClick={() => setShowHostConfig(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-bold"
                >
                  Save &amp; Test Host
                </button>
              </div>
            </div>
          </form>
        )}

        {/* Main Login / Bootstrap Form */}
        <form onSubmit={handleLoginSubmit} className="p-6 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 flex items-start space-x-2 text-xs text-rose-700 dark:text-rose-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {needsBootstrap && (
            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-1">
              <div className="font-bold flex items-center space-x-1.5">
                <KeyRound className="w-3.5 h-3.5" />
                <span>Create Primary Central Host Account</span>
              </div>
              <p className="text-[11px] opacity-90">
                No accounts exist yet on this server. Set up the primary Central Host account with full all-round permissions.
              </p>
            </div>
          )}

          {needsBootstrap && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="bootstrap-full-name" className="block text-xs font-semibold text-black dark:text-slate-200 mb-1">
                  Full Name
                </label>
                <input
                  id="bootstrap-full-name"
                  name="full_name"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Administrator Name"
                  className="w-full border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-2 text-xs bg-white dark:bg-slate-800 text-black dark:text-slate-100 outline-none focus:ring-2 focus:ring-slate-400"
                />
              </div>
              <div>
                <label htmlFor="bootstrap-employee-code" className="block text-xs font-semibold text-black dark:text-slate-200 mb-1">
                  Employee ID
                </label>
                <input
                  id="bootstrap-employee-code"
                  name="employee_code"
                  type="text"
                  required
                  value={employeeCode}
                  onChange={(e) => setEmployeeCode(e.target.value)}
                  placeholder="EMP-001"
                  className="w-full border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-2 text-xs bg-white dark:bg-slate-800 text-black dark:text-slate-100 outline-none focus:ring-2 focus:ring-slate-400"
                />
              </div>
            </div>
          )}

          <div>
            <label htmlFor="login-username" className="block text-xs font-semibold text-black dark:text-slate-200 mb-1">
              {needsBootstrap ? 'Central Host Username' : 'Username (Central Host / Admin / Employee)'}
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                id="login-username"
                name="username"
                type="text"
                required
                autoFocus
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Enter your username"
                className="w-full border border-slate-300 dark:border-slate-700 rounded-lg pl-9 pr-3 py-2 text-xs bg-white dark:bg-slate-800 text-black dark:text-slate-100 outline-none focus:ring-2 focus:ring-slate-400"
              />
            </div>
          </div>

          <div>
            <label htmlFor="login-password" className="block text-xs font-semibold text-black dark:text-slate-200 mb-1">
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                id="login-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete={needsBootstrap ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={needsBootstrap ? 'Minimum 6 characters' : 'Enter your password'}
                className="w-full border border-slate-300 dark:border-slate-700 rounded-lg pl-9 pr-9 py-2 text-xs bg-white dark:bg-slate-800 text-black dark:text-slate-100 outline-none focus:ring-2 focus:ring-slate-400"
              />
              <button
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                title={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {needsBootstrap && (
            <div className="space-y-3">
              <div>
                <label htmlFor="bootstrap-confirm-password" className="block text-xs font-semibold text-black dark:text-slate-200 mb-1">
                  Confirm Password
                </label>
                <input
                  id="bootstrap-confirm-password"
                  name="confirm_password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  className="w-full border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-2 text-xs bg-white dark:bg-slate-800 text-black dark:text-slate-100 outline-none focus:ring-2 focus:ring-slate-400"
                />
              </div>

              {/* Optional Backup Upload on Initial Central Host Creation */}
              <div className="p-3 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 space-y-2">
                <div className="flex items-center justify-between">
                  <label htmlFor="bootstrap-backup-file" className="text-xs font-bold text-black dark:text-slate-200 flex items-center space-x-1.5">
                    <Upload className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
                    <span>Optional: Upload Backup File (.sqlite3)</span>
                  </label>
                  {backupFile && (
                    <button
                      type="button"
                      onClick={() => setBackupFile(null)}
                      className="text-[11px] font-semibold text-rose-600 hover:underline inline-flex items-center space-x-0.5"
                    >
                      <X className="w-3 h-3" />
                      <span>Remove</span>
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                  Restore your old companies, settings, and data while creating this Central Host. If you don&apos;t have a backup, leave this empty to continue fresh.
                </p>
                <input
                  id="bootstrap-backup-file"
                  name="backup_file"
                  type="file"
                  accept=".sqlite3,.db"
                  onChange={(e) => setBackupFile(e.target.files?.[0] || null)}
                  className="block w-full text-[11px] text-slate-700 dark:text-slate-300 file:mr-2 file:py-1 file:px-2.5 file:rounded-md file:border file:border-slate-300 dark:file:border-slate-600 file:text-[11px] file:font-semibold file:bg-white dark:file:bg-slate-800 file:text-black dark:file:text-slate-200 hover:file:bg-slate-100 cursor-pointer"
                />
                {backupFile && (
                  <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 truncate">
                    Selected: {backupFile.name} ({(backupFile.size / 1024).toFixed(1)} KB)
                  </div>
                )}
              </div>
            </div>
          )}

          {!needsBootstrap && (
            <div className="space-y-2 pt-0.5">
              <label className="flex items-center space-x-2 cursor-pointer text-xs text-slate-700 dark:text-slate-300 select-none">
                <input
                  type="checkbox"
                  checked={rememberUsername}
                  onChange={(e) => setRememberUsername(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Save employee username on this computer</span>
              </label>
              <label className="flex items-center space-x-2 cursor-pointer text-xs text-slate-700 dark:text-slate-300 select-none">
                <input
                  type="checkbox"
                  checked={keepSignedIn}
                  onChange={(e) => setKeepSignedIn(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Keep me signed in (Automatic Login via verified session token)</span>
              </label>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || !hostOnline}
            className="w-full py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 font-bold text-xs shadow-sm flex items-center justify-center space-x-2 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{needsBootstrap ? 'Creating Admin & Connecting...' : 'Authenticating & Synchronizing...'}</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {needsBootstrap
                    ? backupFile
                      ? 'Restore Backup, Create Central Host & Enter'
                      : 'Create Central Host & Enter Software'
                    : 'Sign In & Sync with Host'}
                </span>
              </>
            )}
          </button>

          <p className="text-[11px] text-center text-slate-500 dark:text-slate-400">
            Strict Online Mode: All data is centralized on the Host Server. Contact your administrator if you need credentials.
          </p>
        </form>
      </div>
    </main>
  );
};
