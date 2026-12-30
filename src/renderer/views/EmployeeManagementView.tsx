// src/renderer/views/EmployeeManagementView.tsx - Host Administrator Employee Management, RBAC & Live Monitoring
import React, { useState, useEffect, useCallback } from 'react';
import {
  AppModuleKey,
  EmployeeLoginHistoryRecord,
  EmployeePermissions,
  EmployeeRecord,
  EmployeeSessionRecord,
  EmployeeStatus,
  HostMonitoringSummary,
  PermissionAction,
  SyncEventRecord,
} from '../../shared/types';
import { api } from '../services/api';
import { ModalPortal } from '../components/ModalPortal';
import { CentralServerConfigPanel } from '../components/CentralServerConfigPanel';
import {
  Users,
  UserPlus,
  Shield,
  Server,
  Monitor,
  History,
  RefreshCw,
  KeyRound,
  Ban,
  CheckCircle2,
  XCircle,
  Edit3,
  PowerOff,
  Activity,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';

const MODULE_LIST: { key: AppModuleKey; label: string }[] = [
  { key: 'dashboard', label: 'Dashboard' },
  { key: 'invoices', label: 'Invoices' },
  { key: 'quotations', label: 'Quotations' },
  { key: 'customers', label: 'Customers' },
  { key: 'suppliers', label: 'Suppliers' },
  { key: 'products', label: 'Products' },
  { key: 'inventory', label: 'Inventory' },
  { key: 'stock', label: 'Stock Management' },
  { key: 'purchases', label: 'Purchases' },
  { key: 'reports', label: 'Reports & GST' },
  { key: 'settings', label: 'Settings' },
  { key: 'employees', label: 'Employee Management' },
  { key: 'backup_restore', label: 'Backup & Restore' },
];

const ACTION_LIST: { key: PermissionAction; label: string }[] = [
  { key: 'view', label: 'View' },
  { key: 'create', label: 'Create' },
  { key: 'edit', label: 'Edit' },
  { key: 'delete', label: 'Delete' },
  { key: 'approve', label: 'Approve' },
  { key: 'export', label: 'Export' },
  { key: 'admin', label: 'Admin' },
];

function createEmptyPermissions(val = false): EmployeePermissions {
  const perms = {} as EmployeePermissions;
  for (const m of MODULE_LIST) {
    perms[m.key] = {
      view: val,
      create: val,
      edit: val,
      delete: val,
      approve: val,
      export: val,
      admin: val,
    };
  }
  return perms;
}

function buildPresetForRole(role: string): EmployeePermissions {
  const r = role.toUpperCase();
  if (r === 'ADMIN') return createEmptyPermissions(true);
  const p = createEmptyPermissions(false);
  if (r === 'MANAGER') {
    for (const k of ['dashboard', 'invoices', 'quotations', 'customers', 'suppliers', 'products', 'inventory', 'stock', 'purchases', 'reports'] as AppModuleKey[]) {
      p[k] = { view: true, create: true, edit: true, delete: true, approve: true, export: true, admin: false };
    }
    p.settings = { view: true, create: false, edit: true, delete: false, approve: false, export: false, admin: false };
    return p;
  }
  if (r === 'BILLING') {
    for (const k of ['invoices', 'quotations', 'customers', 'products'] as AppModuleKey[]) {
      p[k] = {
        view: true,
        create: true,
        edit: true,
        delete: false,
        approve: k === 'invoices' || k === 'quotations',
        export: true,
        admin: false,
      };
    }
    return p;
  }
  if (r === 'ACCOUNTS') {
    for (const k of ['dashboard', 'invoices', 'quotations', 'customers', 'suppliers', 'products', 'purchases', 'inventory', 'stock', 'reports'] as AppModuleKey[]) {
      p[k] = { view: true, create: true, edit: true, delete: false, approve: true, export: true, admin: false };
    }
    return p;
  }
  if (r === 'WAREHOUSE') {
    for (const k of ['products', 'inventory', 'stock', 'purchases'] as AppModuleKey[]) {
      p[k] = { view: true, create: true, edit: true, delete: false, approve: false, export: false, admin: false };
    }
    return p;
  }
  for (const k of ['dashboard', 'reports'] as AppModuleKey[]) {
    p[k] = { view: true, create: false, edit: false, delete: false, approve: false, export: true, admin: false };
  }
  return p;
}

function generateTempPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789@#';
  let out = '';
  for (let i = 0; i < 10; i++) {
    out += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return out;
}

export const EmployeeManagementView: React.FC = () => {
  const [subTab, setSubTab] = useState<'employees' | 'sessions' | 'logins' | 'sync' | 'server'>('employees');
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [summary, setSummary] = useState<HostMonitoringSummary | null>(null);
  const [sessions, setSessions] = useState<EmployeeSessionRecord[]>([]);
  const [loginHistory, setLoginHistory] = useState<EmployeeLoginHistoryRecord[]>([]);
  const [syncEvents, setSyncEvents] = useState<SyncEventRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Create / Edit Employee Modal
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [editingEmployee, setEditingEmployee] = useState<EmployeeRecord | null>(null);
  const [fullName, setFullName] = useState<string>('');
  const [employeeCode, setEmployeeCode] = useState<string>('');
  const [username, setUsername] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [designation, setDesignation] = useState<string>('');
  const [role, setRole] = useState<string>('BILLING');
  const [status, setStatus] = useState<EmployeeStatus>('ACTIVE');
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [permissions, setPermissions] = useState<EmployeePermissions>(() => buildPresetForRole('BILLING'));
  const [saving, setSaving] = useState<boolean>(false);

  // Reset Password Modal
  const [resetTarget, setResetTarget] = useState<EmployeeRecord | null>(null);
  const [newPassword, setNewPassword] = useState<string>('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [empRes, monRes] = await Promise.all([
        api.listEmployees(),
        api.getMonitoringOverview(),
      ]);
      setEmployees(empRes.employees || []);
      setSummary(monRes.summary || null);
      setSessions(monRes.sessions || []);
      setLoginHistory(monRes.loginHistory || []);
      setSyncEvents(monRes.syncEvents || []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load employee & monitoring data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
    const timer = setInterval(loadAll, 10000);
    return () => clearInterval(timer);
  }, [loadAll]);

  const openCreateModal = () => {
    setEditingEmployee(null);
    setFullName('');
    setEmployeeCode(`EMP-${String(employees.length + 1).padStart(3, '0')}`);
    setUsername('');
    setPassword(generateTempPassword());
    setDesignation('');
    setRole('BILLING');
    setStatus('ACTIVE');
    setIsAdmin(false);
    setPermissions(buildPresetForRole('BILLING'));
    setIsModalOpen(true);
  };

  const openEditModal = (emp: EmployeeRecord) => {
    setEditingEmployee(emp);
    setFullName(emp.full_name);
    setEmployeeCode(emp.employee_code);
    setUsername(emp.username);
    setPassword('');
    setDesignation(emp.designation || '');
    setRole(emp.role);
    setStatus(emp.status);
    setIsAdmin(emp.is_admin);
    setPermissions(emp.permissions || buildPresetForRole(emp.role));
    setIsModalOpen(true);
  };

  const handleRoleChange = (nextRole: string) => {
    setRole(nextRole);
    const adminFlag = nextRole === 'ADMIN';
    setIsAdmin(adminFlag);
    setPermissions(buildPresetForRole(nextRole));
  };

  const togglePermission = (mod: AppModuleKey, act: PermissionAction) => {
    setPermissions((prev) => ({
      ...prev,
      [mod]: {
        ...prev[mod],
        [act]: !prev[mod]?.[act],
      },
    }));
  };

  const handleSaveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editingEmployee) {
        await api.updateEmployee(editingEmployee.id, {
          full_name: fullName.trim(),
          employee_code: employeeCode.trim(),
          username: username.trim(),
          designation: designation.trim() || null,
          role,
          status,
          is_admin: isAdmin,
          permissions,
        });
      } else {
        await api.createEmployee({
          full_name: fullName.trim(),
          employee_code: employeeCode.trim(),
          username: username.trim(),
          password,
          designation: designation.trim(),
          role,
          status,
          is_admin: isAdmin,
          permissions,
        });
      }
      setIsModalOpen(false);
      await loadAll();
    } catch (err: any) {
      alert(err?.message || 'Failed to save employee.');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (emp: EmployeeRecord, nextStatus: EmployeeStatus) => {
    const label =
      nextStatus === 'ACTIVE'
        ? 'activate'
        : nextStatus === 'INACTIVE'
        ? 'deactivate'
        : nextStatus === 'REVOKED'
        ? 'revoke access for'
        : 'permanently disable';
    if (!window.confirm(`Are you sure you want to ${label} ${emp.full_name} (${emp.employee_code})?`)) {
      return;
    }
    try {
      await api.setEmployeeStatus(emp.id, nextStatus);
      await loadAll();
    } catch (err: any) {
      alert(err?.message || 'Failed to update employee status.');
    }
  };

  const handleResetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    try {
      await api.resetEmployeePassword(resetTarget.id, newPassword);
      alert(`Password reset for ${resetTarget.full_name}. All active sessions for this employee have been revoked.`);
      setResetTarget(null);
      setNewPassword('');
      await loadAll();
    } catch (err: any) {
      alert(err?.message || 'Failed to reset password.');
    }
  };

  const handleTerminateSession = async (sessionId: string) => {
    try {
      await api.terminateSession(sessionId);
      await loadAll();
    } catch (err: any) {
      alert(err?.message || 'Failed to terminate session.');
    }
  };

  return (
    <div className="p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-black dark:text-slate-100 flex items-center space-x-2">
            <Shield className="w-5 h-5" />
            <span>Employee Management &amp; Host Monitor</span>
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
            Create employee credentials, assign granular module permissions, monitor connected PCs, and revoke sessions in real time.
          </p>
        </div>

        <div className="flex items-center space-x-2">
          <button
            type="button"
            onClick={loadAll}
            className="inline-flex items-center space-x-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold text-black dark:text-slate-200"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center space-x-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 text-xs font-bold shadow-xs"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Create Employee</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Host Monitoring Summary Cards */}
      {summary && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
          {[
            { label: 'Total Employees', value: summary.total_employees },
            { label: 'Active Accounts', value: summary.active_employees },
            { label: 'Inactive / Revoked', value: summary.inactive_employees },
            { label: 'Connected Now', value: summary.connected_employees },
            { label: 'Disconnected', value: summary.disconnected_employees },
            { label: 'Active Sessions', value: summary.active_sessions },
            { label: 'Devices', value: summary.registered_devices },
            { label: 'Sync Events', value: summary.recent_sync_count },
          ].map((card) => (
            <div
              key={card.label}
              className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/60 shadow-xs"
            >
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {card.label}
              </div>
              <div className="text-lg font-bold text-black dark:text-slate-100 mt-1">{card.value}</div>
            </div>
          ))}
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
        {[
          { id: 'employees', label: `Employees (${employees.length})`, icon: Users },
          { id: 'sessions', label: `Connected Devices & Sessions (${sessions.length})`, icon: Monitor },
          { id: 'logins', label: `Login History (${loginHistory.length})`, icon: History },
          { id: 'sync', label: `Sync History (${syncEvents.length})`, icon: Activity },
          { id: 'server', label: 'Central Server Config', icon: Server },
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id as any)}
              className={`inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                active
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                  : 'bg-white dark:bg-slate-800 text-black dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: EMPLOYEES */}
      {subTab === 'employees' && (
        <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-slate-900 shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-[11px] uppercase text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="px-4 py-2.5">Employee</th>
                  <th className="px-4 py-2.5">Username</th>
                  <th className="px-4 py-2.5">Role / Designation</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Last Login</th>
                  <th className="px-4 py-2.5">Last Sync</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {employees.map((emp) => (
                  <tr key={emp.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-2.5">
                      <div className="font-bold text-black dark:text-slate-100">{emp.full_name}</div>
                      <div className="text-[11px] text-slate-500">{emp.employee_code}</div>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-black dark:text-slate-200">{emp.username}</td>
                    <td className="px-4 py-2.5">
                      <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-semibold text-[11px]">
                        {emp.role}
                      </span>
                      {emp.designation && <div className="text-[11px] text-slate-500 mt-0.5">{emp.designation}</div>}
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          emp.status === 'ACTIVE'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                        }`}
                      >
                        {emp.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-[11px] text-slate-600 dark:text-slate-400">
                      {emp.last_login_at ? new Date(emp.last_login_at).toLocaleString() : 'Never'}
                    </td>
                    <td className="px-4 py-2.5 text-[11px] text-slate-600 dark:text-slate-400">
                      {emp.last_sync_at ? new Date(emp.last_sync_at).toLocaleString() : 'Never'}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center space-x-1">
                        <button
                          type="button"
                          onClick={() => openEditModal(emp)}
                          className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title="Edit Details & Permissions"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setResetTarget(emp);
                            setNewPassword(generateTempPassword());
                          }}
                          className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title="Reset Password"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                        </button>
                        {!emp.is_central_host && (emp.status === 'ACTIVE' ? (
                          <button
                            type="button"
                            onClick={() => handleStatusChange(emp, 'INACTIVE')}
                            className="p-1.5 rounded border border-amber-200 text-amber-700 hover:bg-amber-50"
                            title="Deactivate Employee"
                          >
                            <PowerOff className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleStatusChange(emp, 'ACTIVE')}
                            className="p-1.5 rounded border border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                            title="Activate Employee"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          </button>
                        ))}
                        {!emp.is_central_host && emp.status !== 'DISABLED' && (
                          <button
                            type="button"
                            onClick={() => handleStatusChange(emp, 'DISABLED')}
                            className="p-1.5 rounded border border-rose-200 text-rose-700 hover:bg-rose-50"
                            title="Permanently Disable Account"
                          >
                            <Ban className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: SESSIONS & DEVICES */}
      {subTab === 'sessions' && (
        <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-slate-900 shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-[11px] uppercase text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="px-4 py-2.5">Employee</th>
                  <th className="px-4 py-2.5">Device / IP</th>
                  <th className="px-4 py-2.5">Live Link</th>
                  <th className="px-4 py-2.5">Session Status</th>
                  <th className="px-4 py-2.5">Last Sync</th>
                  <th className="px-4 py-2.5 text-right">Control</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {sessions.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-2.5">
                      <div className="font-bold text-black dark:text-slate-100">{s.full_name}</div>
                      <div className="text-[11px] text-slate-500">
                        {s.employee_code} ({s.username})
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-black dark:text-slate-200">{s.device_name}</div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {s.ip_address || 'local'} • {s.device_id}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      {s.is_connected ? (
                        <span className="inline-flex items-center space-x-1 text-emerald-700 font-semibold">
                          <Wifi className="w-3.5 h-3.5" />
                          <span>Online</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center space-x-1 text-slate-500">
                          <WifiOff className="w-3.5 h-3.5" />
                          <span>Offline</span>
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          s.status === 'ACTIVE'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {s.status}
                      </span>
                      {s.revoked_reason && <div className="text-[10px] text-slate-500 mt-0.5">{s.revoked_reason}</div>}
                    </td>
                    <td className="px-4 py-2.5 text-[11px] text-slate-600 dark:text-slate-400">
                      {s.last_sync_at ? new Date(s.last_sync_at).toLocaleString() : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {s.status === 'ACTIVE' && (
                        <button
                          type="button"
                          onClick={() => handleTerminateSession(s.id)}
                          className="px-2.5 py-1 rounded border border-rose-300 text-rose-700 hover:bg-rose-50 text-[11px] font-semibold"
                        >
                          Terminate Session
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: LOGIN HISTORY */}
      {subTab === 'logins' && (
        <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-slate-900 shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-[11px] uppercase text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="px-4 py-2.5">Time</th>
                  <th className="px-4 py-2.5">Username</th>
                  <th className="px-4 py-2.5">Device / IP</th>
                  <th className="px-4 py-2.5">Result</th>
                  <th className="px-4 py-2.5">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {loginHistory.map((h) => (
                  <tr key={h.id}>
                    <td className="px-4 py-2 text-[11px] text-slate-600 dark:text-slate-400">
                      {new Date(h.created_at).toLocaleString()}
                    </td>
                    <td className="px-4 py-2 font-mono font-semibold text-black dark:text-slate-200">
                      {h.username}
                      {h.full_name && <span className="font-sans text-slate-500 ml-1.5">({h.full_name})</span>}
                    </td>
                    <td className="px-4 py-2 text-[11px] text-slate-600 dark:text-slate-400">
                      {h.device_name || '—'} ({h.ip_address || 'local'})
                    </td>
                    <td className="px-4 py-2">
                      {h.success ? (
                        <span className="inline-flex items-center space-x-1 text-emerald-700 font-bold">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Success</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center space-x-1 text-rose-600 font-bold">
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Failed</span>
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-[11px] text-slate-600 dark:text-slate-400">
                      {h.failure_reason || 'Authenticated'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: SYNC HISTORY */}
      {subTab === 'sync' && (
        <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-slate-900 shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-[11px] uppercase text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="px-4 py-2.5">Timestamp</th>
                  <th className="px-4 py-2.5">Employee</th>
                  <th className="px-4 py-2.5">Entity</th>
                  <th className="px-4 py-2.5">Action</th>
                  <th className="px-4 py-2.5">Device / Idempotency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {syncEvents.map((ev) => (
                  <tr key={ev.id}>
                    <td className="px-4 py-2 text-[11px] text-slate-600 dark:text-slate-400">
                      {new Date(ev.created_at).toLocaleString()}
                    </td>
                    <td className="px-4 py-2 font-semibold text-black dark:text-slate-200">
                      {ev.employee_name || 'System'}
                    </td>
                    <td className="px-4 py-2 font-mono text-[11px] uppercase">{ev.entity}</td>
                    <td className="px-4 py-2 font-bold text-[11px]">{ev.action}</td>
                    <td className="px-4 py-2 font-mono text-[10px] text-slate-500">
                      {ev.device_id || '—'} {ev.idempotency_key ? `• ${ev.idempotency_key.slice(0, 8)}` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: CENTRAL SERVER CONFIG */}
      {subTab === 'server' && <CentralServerConfigPanel />}

      {/* CREATE / EDIT EMPLOYEE MODAL */}
      {isModalOpen && (
        <ModalPortal>
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
            <form
              onSubmit={handleSaveEmployee}
              className="bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-700 w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden text-xs"
            >
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between bg-slate-50 dark:bg-slate-800/60">
                <h2 className="font-bold text-sm text-black dark:text-slate-100">
                  {editingEmployee ? `Edit Employee: ${editingEmployee.full_name}` : 'Create New Employee Account'}
                </h2>
                <button type="button" onClick={() => setIsModalOpen(false)}>
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 overflow-y-auto space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-semibold mb-1">Full Name *</label>
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="w-full border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-1.5 bg-white dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Employee ID *</label>
                    <input
                      type="text"
                      required
                      value={employeeCode}
                      onChange={(e) => setEmployeeCode(e.target.value)}
                      className="w-full border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-1.5 bg-white dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Username *</label>
                    <input
                      type="text"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      className="w-full border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-1.5 bg-white dark:bg-slate-800"
                    />
                  </div>
                  {!editingEmployee && (
                    <div>
                      <label className="block font-semibold mb-1">Initial Password *</label>
                      <div className="flex space-x-1">
                        <input
                          type="text"
                          required
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          className="w-full border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-1.5 font-mono bg-white dark:bg-slate-800"
                        />
                        <button
                          type="button"
                          onClick={() => setPassword(generateTempPassword())}
                          className="px-2 py-1 border border-slate-300 rounded-lg text-[11px] font-semibold"
                        >
                          Gen
                        </button>
                      </div>
                    </div>
                  )}
                  <div>
                    <label className="block font-semibold mb-1">Designation</label>
                    <input
                      type="text"
                      value={designation}
                      onChange={(e) => setDesignation(e.target.value)}
                      placeholder="e.g. Billing Executive"
                      className="w-full border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-1.5 bg-white dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Role Preset</label>
                    <select
                      value={role}
                      disabled={Boolean(editingEmployee?.is_central_host)}
                      onChange={(e) => handleRoleChange(e.target.value)}
                      className="w-full border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-1.5 bg-white dark:bg-slate-800 disabled:opacity-60"
                    >
                      {editingEmployee?.is_central_host && (
                        <option value="CENTRAL_HOST">Central Host (Primary Server)</option>
                      )}
                      <option value="BILLING">Billing Staff</option>
                      <option value="ACCOUNTS">Accounts Staff</option>
                      <option value="WAREHOUSE">Warehouse &amp; Stock</option>
                      <option value="MANAGER">Manager</option>
                      <option value="VIEWER">View Only</option>
                      <option value="ADMIN">Admin (Full Host Privileges)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Account Status</label>
                    <select
                      value={status}
                      disabled={Boolean(editingEmployee?.is_central_host)}
                      onChange={(e) => setStatus(e.target.value as EmployeeStatus)}
                      className="w-full border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-1.5 bg-white dark:bg-slate-800 disabled:opacity-60"
                    >
                      <option value="ACTIVE">ACTIVE</option>
                      <option value="INACTIVE">INACTIVE</option>
                      <option value="REVOKED">REVOKED</option>
                      <option value="DISABLED">DISABLED</option>
                    </select>
                  </div>
                </div>

                {/* Granular RBAC Matrix */}
                <div className="border border-slate-200 dark:border-slate-700 rounded-lg overflow-hidden">
                  <div className="px-3 py-2 bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between">
                    <span className="font-bold">Module Permissions Matrix (Enforced on Server)</span>
                    <label className="inline-flex items-center space-x-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isAdmin}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setIsAdmin(checked);
                          if (checked) setPermissions(createEmptyPermissions(true));
                        }}
                      />
                      <span className="font-semibold">Full Administrator Privileges</span>
                    </label>
                  </div>
                  <div className="overflow-x-auto max-h-64">
                    <table className="w-full text-[11px]">
                      <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-700">
                        <tr>
                          <th className="px-3 py-1.5 text-left">Module</th>
                          {ACTION_LIST.map((act) => (
                            <th key={act.key} className="px-2 py-1.5 text-center">
                              {act.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {MODULE_LIST.map((mod) => (
                          <tr key={mod.key}>
                            <td className="px-3 py-1.5 font-semibold">{mod.label}</td>
                            {ACTION_LIST.map((act) => (
                              <td key={act.key} className="px-2 py-1.5 text-center">
                                <input
                                  type="checkbox"
                                  disabled={isAdmin}
                                  checked={isAdmin ? true : Boolean(permissions[mod.key]?.[act.key])}
                                  onChange={() => togglePermission(mod.key, act.key)}
                                />
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 flex justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-bold disabled:opacity-50"
                >
                  {saving ? 'Saving...' : editingEmployee ? 'Update Employee' : 'Create Employee'}
                </button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}

      {/* RESET PASSWORD MODAL */}
      {resetTarget && (
        <ModalPortal>
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
            <form
              onSubmit={handleResetPasswordSubmit}
              className="bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-700 w-full max-w-sm p-5 space-y-4 text-xs"
            >
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                <h3 className="font-bold text-sm">Reset Password — {resetTarget.full_name}</h3>
                <button type="button" onClick={() => setResetTarget(null)}>
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div>
                <label className="block font-semibold mb-1">New Password (min 6 chars)</label>
                <input
                  type="text"
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-2 font-mono bg-white dark:bg-slate-800"
                />
              </div>
              <div className="flex justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-bold"
                >
                  Reset &amp; Revoke Sessions
                </button>
              </div>
            </form>
          </div>
        </ModalPortal>
      )}
    </div>
  );
};
