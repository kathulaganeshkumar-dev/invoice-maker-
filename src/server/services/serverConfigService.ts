// src/server/services/serverConfigService.ts - Centralized Server Connection Profile, Validation, Rollback & VPN Detection
import os from 'os';
import { Knex } from 'knex';
import { v4 as uuidv4 } from 'uuid';
import {
  CentralServerConfig,
  ServerConnectionMode,
  ServerEnvironment,
} from '../../shared/types';
import { getActiveDbConfig } from '../database/connection';

const VALID_MODES: ServerConnectionMode[] = ['LOCAL_DEV', 'OFFICE_LAN', 'PRIVATE_VPN', 'PUBLIC_HTTPS'];
const VALID_ENVS: ServerEnvironment[] = ['development', 'testing', 'production'];

export function validateHostnameOrIp(raw: string, label: string): string {
  const val = String(raw || '').trim();
  if (!val) return '';
  if (val.length > 253 || /[\s/\\@:?#]/.test(val)) {
    throw new Error(`${label} contains invalid characters.`);
  }
  const lower = val.toLowerCase();
  if (lower === '0.0.0.0' || lower === '::' || lower.startsWith('169.254.') || lower === 'metadata.google.internal') {
    throw new Error(`${label} cannot use reserved address "${val}".`);
  }
  // Allow valid IPv4 or DNS hostname
  const isIpv4 = /^(\d{1,3}\.){3}\d{1,3}$/.test(val);
  if (isIpv4) {
    const octets = val.split('.').map(Number);
    if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      throw new Error(`${label} is not a valid IPv4 address.`);
    }
    return val;
  }
  if (!/^[a-zA-Z0-9.-]+$/.test(val)) {
    throw new Error(`${label} must be a valid DNS hostname or IPv4 address.`);
  }
  return val;
}

export class ServerConfigService {
  constructor(private db: Knex) {}

  private mapRow(row: any): CentralServerConfig {
    const dbCfg = getActiveDbConfig();
    return {
      id: row.id,
      server_name: row.server_name || 'OFFICE-SERVER',
      server_hostname: row.server_hostname || '',
      server_ip: row.server_ip || '',
      connection_mode: (VALID_MODES.includes(row.connection_mode) ? row.connection_mode : 'LOCAL_DEV') as ServerConnectionMode,
      api_protocol: row.api_protocol === 'https' ? 'https' : 'http',
      api_port: Number(row.api_port || 4200),
      api_base_path: row.api_base_path || '/api',
      db_type: dbCfg?.type === 'postgres' ? 'postgres' : 'sqlite',
      connection_timeout_ms: Number(row.connection_timeout_ms || 8000),
      retry_interval_ms: Number(row.retry_interval_ms || 3000),
      environment: (VALID_ENVS.includes(row.environment) ? row.environment : 'development') as ServerEnvironment,
      config_version: Number(row.config_version || 1),
      last_successful_connection: row.last_successful_connection || null,
      has_previous_config: Boolean(row.previous_config_json),
      updated_at: row.updated_at,
    };
  }

  async getConfig(): Promise<CentralServerConfig> {
    let row = await this.db('server_connection_profiles').first();
    if (!row) {
      const now = new Date().toISOString();
      const dbCfg = getActiveDbConfig();
      row = {
        id: uuidv4(),
        server_name: 'OFFICE-SERVER',
        server_hostname: '',
        server_ip: '',
        connection_mode: 'LOCAL_DEV',
        api_protocol: 'http',
        api_port: Number(process.env.ACTUAL_SERVER_PORT || 4200),
        api_base_path: '/api',
        db_type: dbCfg?.type === 'postgres' ? 'postgres' : 'sqlite',
        connection_timeout_ms: 8000,
        retry_interval_ms: 3000,
        environment: process.env.NODE_ENV === 'production' ? 'production' : 'development',
        config_version: 1,
        last_successful_connection: now,
        previous_config_json: null,
        created_at: now,
        updated_at: now,
      };
      await this.db('server_connection_profiles').insert(row);
    }
    return this.mapRow(row);
  }

  async getPublicConfig(): Promise<Omit<CentralServerConfig, 'has_previous_config'>> {
    const cfg = await this.getConfig();
    const { has_previous_config: _omit, ...pub } = cfg;
    return pub;
  }

  async updateConfig(
    input: Partial<CentralServerConfig>,
    updatedByEmployeeId?: string
  ): Promise<CentralServerConfig> {
    const existing = await this.getConfig();
    const rawRow = await this.db('server_connection_profiles').where({ id: existing.id }).first();

    const serverName = String(input.server_name ?? existing.server_name).trim().slice(0, 64);
    if (!serverName) throw new Error('Server name is required.');

    const serverHostname = validateHostnameOrIp(
      input.server_hostname !== undefined ? input.server_hostname : existing.server_hostname,
      'Server Hostname'
    );
    const serverIp = validateHostnameOrIp(
      input.server_ip !== undefined ? input.server_ip : existing.server_ip,
      'Server IP Address'
    );

    const connectionMode = String(input.connection_mode ?? existing.connection_mode).toUpperCase() as ServerConnectionMode;
    if (!VALID_MODES.includes(connectionMode)) {
      throw new Error('Invalid connection mode.');
    }

    const apiProtocol = input.api_protocol !== undefined ? (input.api_protocol === 'https' ? 'https' : 'http') : existing.api_protocol;
    const apiPort = Number(input.api_port !== undefined ? input.api_port : existing.api_port);
    if (!Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65535) {
      throw new Error('API Port must be an integer between 1 and 65535.');
    }

    let apiBasePath = String(input.api_base_path ?? existing.api_base_path).trim() || '/api';
    if (!apiBasePath.startsWith('/')) apiBasePath = `/${apiBasePath}`;

    const timeoutMs = Number(input.connection_timeout_ms !== undefined ? input.connection_timeout_ms : existing.connection_timeout_ms);
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60000) {
      throw new Error('Connection timeout must be between 1000ms and 60000ms.');
    }

    const retryMs = Number(input.retry_interval_ms !== undefined ? input.retry_interval_ms : existing.retry_interval_ms);
    if (!Number.isInteger(retryMs) || retryMs < 1000 || retryMs > 60000) {
      throw new Error('Retry interval must be between 1000ms and 60000ms.');
    }

    const environment = String(input.environment ?? existing.environment).toLowerCase() as ServerEnvironment;
    if (!VALID_ENVS.includes(environment)) {
      throw new Error('Environment must be development, testing, or production.');
    }

    if (connectionMode !== 'LOCAL_DEV' && !serverHostname && !serverIp) {
      throw new Error(`Please provide a Server Hostname or Server IP for ${connectionMode} mode.`);
    }

    const snapshot = rawRow
      ? JSON.stringify({
          server_name: rawRow.server_name,
          server_hostname: rawRow.server_hostname,
          server_ip: rawRow.server_ip,
          connection_mode: rawRow.connection_mode,
          api_protocol: rawRow.api_protocol,
          api_port: rawRow.api_port,
          api_base_path: rawRow.api_base_path,
          connection_timeout_ms: rawRow.connection_timeout_ms,
          retry_interval_ms: rawRow.retry_interval_ms,
          environment: rawRow.environment,
        })
      : null;

    const now = new Date().toISOString();
    await this.db('server_connection_profiles')
      .where({ id: existing.id })
      .update({
        server_name: serverName,
        server_hostname: serverHostname,
        server_ip: serverIp,
        connection_mode: connectionMode,
        api_protocol: apiProtocol,
        api_port: apiPort,
        api_base_path: apiBasePath,
        connection_timeout_ms: timeoutMs,
        retry_interval_ms: retryMs,
        environment,
        config_version: existing.config_version + 1,
        previous_config_json: snapshot,
        updated_by_employee_id: updatedByEmployeeId || null,
        updated_at: now,
      });

    return this.getConfig();
  }

  async rollbackConfig(updatedByEmployeeId?: string): Promise<CentralServerConfig> {
    const existing = await this.getConfig();
    const rawRow = await this.db('server_connection_profiles').where({ id: existing.id }).first();
    if (!rawRow?.previous_config_json) {
      throw new Error('No previous server configuration snapshot is available to roll back to.');
    }
    const prev = JSON.parse(rawRow.previous_config_json);
    const now = new Date().toISOString();
    await this.db('server_connection_profiles')
      .where({ id: existing.id })
      .update({
        server_name: prev.server_name,
        server_hostname: prev.server_hostname,
        server_ip: prev.server_ip,
        connection_mode: prev.connection_mode,
        api_protocol: prev.api_protocol,
        api_port: prev.api_port,
        api_base_path: prev.api_base_path,
        connection_timeout_ms: prev.connection_timeout_ms,
        retry_interval_ms: prev.retry_interval_ms,
        environment: prev.environment,
        config_version: existing.config_version + 1,
        previous_config_json: null,
        updated_by_employee_id: updatedByEmployeeId || null,
        updated_at: now,
      });

    return this.getConfig();
  }

  async recordSuccessfulConnection(): Promise<void> {
    const existing = await this.getConfig();
    await this.db('server_connection_profiles')
      .where({ id: existing.id })
      .update({ last_successful_connection: new Date().toISOString() })
      .catch(() => {});
  }

  detectNetworkInterfaces(): {
    lanIps: string[];
    vpnIps: string[];
    vpnDetected: boolean;
    vpnInterfaces: string[];
  } {
    const lanIps: string[] = [];
    const vpnIps: string[] = [];
    const vpnInterfaces: string[] = [];
    try {
      for (const [ifaceName, entries] of Object.entries(os.networkInterfaces())) {
        if (!entries) continue;
        const isVpn = /tailscale|vpn|wireguard|zerotier|wintun/i.test(ifaceName);
        for (const info of entries) {
          if (info.family === 'IPv4' && !info.internal && !info.address.startsWith('169.254.')) {
            if (isVpn || info.address.startsWith('100.')) {
              vpnIps.push(info.address);
              vpnInterfaces.push(ifaceName);
            } else {
              lanIps.push(info.address);
            }
          }
        }
      }
    } catch {
      // ignore
    }
    return {
      lanIps: Array.from(new Set(lanIps)),
      vpnIps: Array.from(new Set(vpnIps)),
      vpnDetected: vpnIps.length > 0,
      vpnInterfaces: Array.from(new Set(vpnInterfaces)),
    };
  }

  async testEndpoint(input: {
    host?: string;
    port?: number;
    protocol?: 'http' | 'https';
    timeoutMs?: number;
  }): Promise<{
    reachable: boolean;
    dbConnected: boolean;
    latencyMs: number;
    targetUrl: string;
    status?: string;
    error?: string;
  }> {
    const host = validateHostnameOrIp(input.host || '127.0.0.1', 'Server Address') || '127.0.0.1';
    const port = Number(input.port || 4200);
    const protocol = input.protocol === 'https' ? 'https' : 'http';
    const timeoutMs = Math.min(15000, Math.max(1000, Number(input.timeoutMs || 5000)));
    const targetUrl = `${protocol}://${host}:${port}/health`;
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(targetUrl, { signal: controller.signal });
      const latencyMs = Date.now() - started;
      let body: any = {};
      try {
        body = await res.json();
      } catch {
        // ignore
      }
      return {
        reachable: res.ok,
        dbConnected: Boolean(body?.dbConnected ?? res.ok),
        latencyMs,
        targetUrl,
        status: body?.status || (res.ok ? 'ok' : 'error'),
        error: res.ok ? undefined : body?.error || `HTTP ${res.status}`,
      };
    } catch (err: any) {
      return {
        reachable: false,
        dbConnected: false,
        latencyMs: Date.now() - started,
        targetUrl,
        error: err?.name === 'AbortError' ? `Connection timed out after ${timeoutMs}ms` : err?.message || 'Host unreachable',
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
