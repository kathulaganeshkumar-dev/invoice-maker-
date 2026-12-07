// src/renderer/components/CentralServerConfigPanel.tsx - Admin-Only Central Server, Remote VPN & Static IP Configuration
import React, { useState, useEffect } from 'react';
import { CentralServerConfig, ServerConnectionMode, ServerEnvironment } from '../../shared/types';
import { api } from '../services/api';
import {
  Server,
  Shield,
  Wifi,
  CheckCircle2,
  AlertCircle,
  RotateCcw,
  RefreshCw,
  Save,
} from 'lucide-react';

export const CentralServerConfigPanel: React.FC = () => {
  const [config, setConfig] = useState<CentralServerConfig | null>(null);
  const [network, setNetwork] = useState<{
    lanIps: string[];
    vpnIps: string[];
    vpnDetected: boolean;
    vpnInterfaces: string[];
  } | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [testing, setTesting] = useState<boolean>(false);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [testResult, setTestResult] = useState<{
    reachable: boolean;
    dbConnected: boolean;
    latencyMs: number;
    targetUrl: string;
    error?: string;
  } | null>(null);

  const loadConfig = async () => {
    setLoading(true);
    try {
      const res = await api.getServerConfig();
      setConfig(res.config);
      setNetwork(res.network);
    } catch (err: any) {
      setStatusMsg({ ok: false, text: err?.message || 'Failed to load central server configuration.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadConfig();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!config) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      const res = await api.updateServerConfig(config);
      setConfig(res.config);
      setStatusMsg({
        ok: true,
        text: `Central Server Configuration saved (v${res.config.config_version}). Connected employee apps will automatically sync this profile.`,
      });
    } catch (err: any) {
      setStatusMsg({ ok: false, text: err?.message || 'Failed to save configuration.' });
    } finally {
      setSaving(false);
    }
  };

  const handleRollback = async () => {
    if (!window.confirm('Roll back to the previous validated server configuration?')) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      const res = await api.rollbackServerConfig();
      setConfig(res.config);
      setStatusMsg({ ok: true, text: `Rolled back to previous configuration (v${res.config.config_version}).` });
    } catch (err: any) {
      setStatusMsg({ ok: false, text: err?.message || 'Rollback failed.' });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    if (!config) return;
    setTesting(true);
    setTestResult(null);
    try {
      const targetHost =
        config.connection_mode === 'LOCAL_DEV'
          ? '127.0.0.1'
          : (config.server_hostname || config.server_ip || '127.0.0.1');
      const res = await api.testServerConfig({
        host: targetHost,
        port: config.api_port,
        protocol: config.api_protocol,
        timeoutMs: config.connection_timeout_ms,
      });
      setTestResult(res);
    } catch (err: any) {
      setTestResult({
        reachable: false,
        dbConnected: false,
        latencyMs: 0,
        targetUrl: '',
        error: err?.message || 'Test failed',
      });
    } finally {
      setTesting(false);
    }
  };

  if (loading || !config) {
    return (
      <div className="p-6 text-xs text-slate-500 flex items-center space-x-2">
        <RefreshCw className="w-4 h-4 animate-spin" />
        <span>Loading central server configuration...</span>
      </div>
    );
  }

  return (
    <div className="space-y-4 text-xs">
      {/* Live Detected Host Network & VPN Status */}
      {network && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="text-[10px] font-bold uppercase text-slate-500">Office LAN IPv4</div>
            <div className="font-mono font-bold text-sm text-black dark:text-slate-100 mt-1">
              {network.lanIps.length > 0 ? network.lanIps.join(', ') : 'None detected'}
            </div>
          </div>
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="text-[10px] font-bold uppercase text-slate-500">Private VPN (Tailscale / WireGuard)</div>
            <div className="font-mono font-bold text-sm mt-1 flex items-center space-x-1.5">
              {network.vpnDetected ? (
                <>
                  <Wifi className="w-4 h-4 text-emerald-600" />
                  <span className="text-emerald-700 dark:text-emerald-400">{network.vpnIps.join(', ')}</span>
                </>
              ) : (
                <span className="text-slate-500">Not connected on host</span>
              )}
            </div>
          </div>
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="text-[10px] font-bold uppercase text-slate-500">Profile Version &amp; Database</div>
            <div className="font-bold text-sm text-black dark:text-slate-100 mt-1">
              v{config.config_version} • {config.db_type.toUpperCase()} ({config.environment})
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              Last Verified: {config.last_successful_connection ? new Date(config.last_successful_connection).toLocaleString() : 'Never'}
            </div>
          </div>
        </div>
      )}

      {statusMsg && (
        <div
          className={`p-3 rounded-lg border flex items-center space-x-2 ${
            statusMsg.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-300'
              : 'bg-rose-50 border-rose-200 text-rose-700 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-300'
          }`}
        >
          {statusMsg.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
          <span>{statusMsg.text}</span>
        </div>
      )}

      {testResult && (
        <div
          className={`p-3 rounded-lg border flex items-center justify-between ${
            testResult.reachable && testResult.dbConnected
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-700'
          }`}
        >
          <div>
            <strong>{testResult.reachable && testResult.dbConnected ? 'Connection Healthy' : 'Connection Failed'}</strong>
            <span className="ml-2 font-mono">{testResult.targetUrl}</span>
            {testResult.error && <span className="ml-2">— {testResult.error}</span>}
          </div>
          <span className="font-mono font-bold">{testResult.latencyMs}ms</span>
        </div>
      )}

      <form
        onSubmit={handleSave}
        className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-white dark:bg-slate-900 space-y-4 shadow-xs"
      >
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
          <div className="flex items-center space-x-2">
            <Server className="w-4 h-4" />
            <h3 className="font-bold text-sm text-black dark:text-slate-100">
              Central Company Server &amp; Remote Connectivity Profile
            </h3>
          </div>
          <span className="inline-flex items-center space-x-1 text-[11px] text-slate-500">
            <Shield className="w-3.5 h-3.5" />
            <span>Admin Only • Zero DB Credentials Exposed</span>
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block font-semibold mb-1">Company Server Name</label>
            <input
              type="text"
              required
              value={config.server_name}
              onChange={(e) => setConfig({ ...config, server_name: e.target.value })}
              placeholder="OFFICE-SERVER"
              className="w-full border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-1.5 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">Connection Mode</label>
            <select
              value={config.connection_mode}
              onChange={(e) => setConfig({ ...config, connection_mode: e.target.value as ServerConnectionMode })}
              className="w-full border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-1.5 bg-white dark:bg-slate-800"
            >
              <option value="LOCAL_DEV">Local / Development (127.0.0.1)</option>
              <option value="OFFICE_LAN">Office LAN / Wi-Fi (Permanent LAN IP)</option>
              <option value="PRIVATE_VPN">Private VPN (Tailscale / WireGuard)</option>
              <option value="PUBLIC_HTTPS">Public Static IP / Company DNS (HTTPS)</option>
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">Environment</label>
            <select
              value={config.environment}
              onChange={(e) => setConfig({ ...config, environment: e.target.value as ServerEnvironment })}
              className="w-full border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-1.5 bg-white dark:bg-slate-800"
            >
              <option value="development">Development</option>
              <option value="testing">Testing</option>
              <option value="production">Production</option>
            </select>
          </div>

          <div>
            <label className="block font-semibold mb-1">Server DNS Hostname (Recommended)</label>
            <input
              type="text"
              value={config.server_hostname}
              onChange={(e) => setConfig({ ...config, server_hostname: e.target.value })}
              placeholder="e.g. erp.yourcompany.com (optional)"
              className="w-full border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-1.5 bg-white dark:bg-slate-800 font-mono"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">Server IP Address (LAN / VPN / Future Static)</label>
            <input
              type="text"
              value={config.server_ip}
              onChange={(e) => setConfig({ ...config, server_ip: e.target.value })}
              placeholder="Not configured yet"
              className="w-full border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-1.5 bg-white dark:bg-slate-800 font-mono"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block font-semibold mb-1">Protocol</label>
              <select
                value={config.api_protocol}
                onChange={(e) => setConfig({ ...config, api_protocol: e.target.value as 'http' | 'https' })}
                className="w-full border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5 bg-white dark:bg-slate-800"
              >
                <option value="http">HTTP</option>
                <option value="https">HTTPS (TLS)</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">API Port</label>
              <input
                type="number"
                value={config.api_port}
                onChange={(e) => setConfig({ ...config, api_port: Number(e.target.value) || 4200 })}
                className="w-full border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5 bg-white dark:bg-slate-800 font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block font-semibold mb-1">API Base Path</label>
            <input
              type="text"
              value={config.api_base_path}
              onChange={(e) => setConfig({ ...config, api_base_path: e.target.value })}
              className="w-full border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-1.5 bg-white dark:bg-slate-800 font-mono"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">Connection Timeout (ms)</label>
            <input
              type="number"
              min={1000}
              max={60000}
              value={config.connection_timeout_ms}
              onChange={(e) => setConfig({ ...config, connection_timeout_ms: Number(e.target.value) || 8000 })}
              className="w-full border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-1.5 bg-white dark:bg-slate-800 font-mono"
            />
          </div>
          <div>
            <label className="block font-semibold mb-1">Retry Interval (ms)</label>
            <input
              type="number"
              min={1000}
              max={60000}
              value={config.retry_interval_ms}
              onChange={(e) => setConfig({ ...config, retry_interval_ms: Number(e.target.value) || 3000 })}
              className="w-full border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-1.5 bg-white dark:bg-slate-800 font-mono"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
          <div className="flex items-center space-x-2">
            <button
              type="button"
              disabled={testing}
              onClick={handleTest}
              className="px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {testing ? 'Testing...' : 'Test Endpoint & DB Health'}
            </button>
            {config.has_previous_config && (
              <button
                type="button"
                disabled={saving}
                onClick={handleRollback}
                className="inline-flex items-center space-x-1 px-3.5 py-1.5 rounded-lg border border-amber-300 text-amber-700 font-semibold hover:bg-amber-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Rollback Config</span>
              </button>
            )}
          </div>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center space-x-1.5 px-4 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-bold"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Saving...' : 'Save Central Server Configuration'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
