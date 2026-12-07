// src/server/events.ts - Real-Time Authenticated SSE Broadcaster & Connected Client Registry
import { EventEmitter } from 'events';
import type express from 'express';

export const serverEvents = new EventEmitter();
export const NOTIFY_DATA_CHANGE = 'notify_data_change';
export const NOTIFY_SESSION_REVOKED = 'notify_session_revoked';

export interface DataChangeEvent {
  entity: string;
  action: string;
  timestamp: number;
  data?: any;
}

export interface ConnectedRealtimeClient {
  sessionId: string;
  employeeId: string;
  deviceId: string;
  deviceName: string;
  res: express.Response;
  connectedAt: string;
}

const activeClients = new Set<ConnectedRealtimeClient>();

export function registerRealtimeClient(client: ConnectedRealtimeClient): void {
  activeClients.add(client);
}

export function unregisterRealtimeClient(client: ConnectedRealtimeClient): void {
  activeClients.delete(client);
}

export function getConnectedEmployeeIds(): Set<string> {
  const ids = new Set<string>();
  for (const c of activeClients) {
    ids.add(c.employeeId);
  }
  return ids;
}

export function getConnectedSessionIds(): Set<string> {
  const ids = new Set<string>();
  for (const c of activeClients) {
    ids.add(c.sessionId);
  }
  return ids;
}

export function notifySessionRevoked(target: { sessionId?: string; employeeId?: string; reason?: string }): void {
  const payload = JSON.stringify({
    type: 'session-revoked',
    sessionId: target.sessionId || null,
    employeeId: target.employeeId || null,
    reason: target.reason || 'Session revoked by Host Administrator',
    timestamp: Date.now(),
  });
  for (const client of Array.from(activeClients)) {
    const matchSession = target.sessionId && client.sessionId === target.sessionId;
    const matchEmployee = target.employeeId && client.employeeId === target.employeeId;
    if (matchSession || matchEmployee) {
      try {
        client.res.write(`data: ${payload}\n\n`);
        client.res.end();
      } catch {
        // ignore
      }
      activeClients.delete(client);
    }
  }
  serverEvents.emit(NOTIFY_SESSION_REVOKED, target);
}

export function broadcastDataChange(entity: string, action = 'update', data?: any) {
  const event: DataChangeEvent = {
    entity,
    action,
    timestamp: Date.now(),
    data,
  };
  serverEvents.emit(NOTIFY_DATA_CHANGE, event);
}
