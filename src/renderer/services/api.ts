// src/renderer/services/api.ts - Typed REST API Client
import {
  Company,
  Branch,
  CompanySettings,
  Customer,
  Supplier,
  Product,
  Category,
  Unit,
  NumberingSequence,
  Invoice,
  Quotation,
  PurchaseOrder,
  PurchaseInvoice,
  Warehouse,
  StockBalance,
  InventoryTransaction,
  CustomerPayment,
  SupplierPayment,
  LetterheadTemplate,
  LetterheadOCRResult,
  AppSettings,
  AutoBackupSettings,
  SoftwareActivityItem,
  ActivitySummary,
  AuthenticatedEmployee,
  EmployeeRecord,
  EmployeeSessionRecord,
  EmployeeLoginHistoryRecord,
  SyncEventRecord,
  HostMonitoringSummary,
  CentralServerConfig,
} from '../../shared/types';

export const getBaseUrl = (): string => {
  if (typeof window === 'undefined') return 'http://127.0.0.1:4200/api';
  try {
    const lanRole = localStorage.getItem('eim_lan_role');
    const customHost = localStorage.getItem('eim_lan_host_ip');
    const customPort = localStorage.getItem('eim_lan_host_port') || '4200';
    const useHttps = localStorage.getItem('eim_lan_use_https') === 'true';
    const proto = useHttps ? 'https' : 'http';
    if (lanRole === 'LAN_CLIENT' && customHost && customHost.trim()) {
      return `${proto}://${customHost.trim()}:${customPort}/api`;
    }
  } catch {
    // ignore
  }
  if (window.location.protocol === 'file:') return 'http://127.0.0.1:4200/api';
  if (window.location.origin && window.location.origin.startsWith('http')) {
    if (window.location.port === '5173') return 'http://127.0.0.1:4200/api';
    return `${window.location.origin}/api`;
  }
  return '/api';
};

export const getHostOrigin = (): string => getBaseUrl().replace(/\/api$/, '');

export const BASE_URL = getBaseUrl();

let cachedDeviceId = '';
let cachedDeviceName = '';
let cachedStaffName = '';
let sessionAdminPin = '';
let memoryAuthToken = '';

const AUTH_TOKEN_STORAGE_KEY = 'eim_auth_token';
const PERSISTENT_AUTH_TOKEN_KEY = 'eim_persistent_auth_token';

export function setAuthToken(token: string, persist = false) {
  memoryAuthToken = String(token || '').trim();
  try {
    if (memoryAuthToken) {
      sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, memoryAuthToken);
      if (persist) {
        localStorage.setItem(PERSISTENT_AUTH_TOKEN_KEY, memoryAuthToken);
      } else {
        localStorage.removeItem(PERSISTENT_AUTH_TOKEN_KEY);
      }
    } else {
      sessionStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
      localStorage.removeItem(PERSISTENT_AUTH_TOKEN_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function getAuthToken(): string {
  if (memoryAuthToken) return memoryAuthToken;
  try {
    const stored =
      sessionStorage.getItem(AUTH_TOKEN_STORAGE_KEY) ||
      localStorage.getItem(PERSISTENT_AUTH_TOKEN_KEY) ||
      '';
    if (stored) memoryAuthToken = stored;
    return stored;
  } catch {
    return '';
  }
}

export function clearAuthSession() {
  memoryAuthToken = '';
  try {
    sessionStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    localStorage.removeItem(PERSISTENT_AUTH_TOKEN_KEY);
    localStorage.removeItem('eim_staff_name');
  } catch {
    // ignore
  }
}

export function withAuthToken(url: string): string {
  const token = getAuthToken();
  if (!token) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}token=${encodeURIComponent(token)}`;
}

function generateIdempotencyKey(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // ignore
  }
  return `idem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function setSessionAdminPin(pin: string) {
  sessionAdminPin = String(pin || '').trim();
}

export function getSessionAdminPin(): string {
  return sessionAdminPin;
}

export function setLocalDeviceIdentity(deviceId: string, deviceName?: string, staffName?: string) {
  if (deviceId) cachedDeviceId = deviceId;
  if (deviceName !== undefined) cachedDeviceName = deviceName;
  if (staffName !== undefined) cachedStaffName = staffName;
  try {
    if (deviceId) localStorage.setItem('eim_device_id', deviceId);
    if (deviceName !== undefined) localStorage.setItem('eim_device_name', deviceName);
    if (staffName !== undefined) localStorage.setItem('eim_staff_name', staffName);
  } catch {
    // ignore storage errors
  }
}

export async function initDeviceIdentity(): Promise<{ deviceId: string; deviceName: string; staffName?: string }> {
  try {
    const electronAPI = (window as any)?.electronAPI;
    let config: any = null;
    const isLocalBrowser =
      typeof window !== 'undefined' &&
      (window.location.hostname === '127.0.0.1' ||
        window.location.hostname === 'localhost' ||
        window.location.protocol === 'file:');
    if (electronAPI?.getLanConfig) {
      const info = await electronAPI.getLanConfig();
      config = info?.config;
    } else if (isLocalBrowser && getAuthToken()) {
      try {
        const res = await request<{ config: any }>('/system/lan-config');
        config = res?.config;
      } catch {
        // ignore
      }
    }

    if (config) {
      const dId = config.deviceId;
      const dName = config.deviceName;
      const sName = config.staffName;
      if (dId) {
        setLocalDeviceIdentity(dId, dName || 'Office PC', sName || '');
      }
      // Automatically keep Staff Mode and Server IP synchronized in localStorage for auto-connect
      if (config.role === 'LAN_CLIENT' && config.hostIp && config.hostIp.trim()) {
        localStorage.setItem('eim_lan_role', 'LAN_CLIENT');
        localStorage.setItem('eim_lan_host_ip', config.hostIp.trim());
        localStorage.setItem('eim_lan_host_port', String(Number(config.port) || 4200));
        if (sName) {
          localStorage.setItem('eim_staff_name', sName.trim());
          localStorage.setItem('eim_workstation_name', sName.trim());
        }
      }
      return { deviceId: cachedDeviceId, deviceName: cachedDeviceName, staffName: cachedStaffName };
    }
  } catch {
    // fallback to browser localStorage
  }

  try {
    let id = localStorage.getItem('eim_device_id') || '';
    if (!id) {
      id =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? `web-${crypto.randomUUID()}`
          : `web-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem('eim_device_id', id);
    }
    const name = localStorage.getItem('eim_device_name') || 'Office PC';
    const sName = localStorage.getItem('eim_staff_name') || '';
    cachedDeviceId = id;
    cachedDeviceName = name;
    cachedStaffName = sName;
  } catch {
    cachedDeviceId = cachedDeviceId || 'local-host-pc';
    cachedDeviceName = cachedDeviceName || 'Office PC';
    cachedStaffName = cachedStaffName || '';
  }
  return { deviceId: cachedDeviceId, deviceName: cachedDeviceName, staffName: cachedStaffName };
}

function getIdentityHeaders(): Record<string, string> {
  if (!cachedDeviceId) {
    try {
      cachedDeviceId = localStorage.getItem('eim_device_id') || '';
      cachedDeviceName = localStorage.getItem('eim_device_name') || '';
      cachedStaffName = localStorage.getItem('eim_staff_name') || '';
    } catch {
      // ignore
    }
  }
  const h: Record<string, string> = {};
  if (cachedDeviceId) h['X-EIM-Device-Id'] = cachedDeviceId;
  if (cachedDeviceName) h['X-EIM-Device-Name'] = cachedDeviceName;
  if (cachedStaffName) h['X-EIM-Staff-Name'] = cachedStaffName;
  if (sessionAdminPin) h['X-EIM-Admin-Pin'] = sessionAdminPin;
  const token = getAuthToken();
  if (token) h['Authorization'] = `Bearer ${token}`;
  return h;
}

function notifyConnectionState(online: boolean, error?: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('eim-host-connection', { detail: { online, error } }));
}

function notifyAuthInvalid(message: string) {
  clearAuthSession();
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('eim-auth-invalid', { detail: { message } }));
}

async function requestFormData<T>(endpoint: string, formData: FormData): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${getBaseUrl()}${endpoint}`, {
      method: 'POST',
      headers: {
        ...getIdentityHeaders(),
        'X-Idempotency-Key': generateIdempotencyKey(),
      },
      body: formData,
    });
  } catch (err: any) {
    notifyConnectionState(false, err?.message || 'Host unreachable');
    throw new Error('Host server unavailable. Check LAN/VPN connection.');
  }
  notifyConnectionState(true);
  if (!res.ok) {
    let errMsg = `Upload failed with status ${res.status}`;
    try {
      const errData = await res.json();
      if (errData.error) errMsg = errData.error;
    } catch {
      // ignore
    }
    if (res.status === 401) {
      notifyAuthInvalid(errMsg);
    }
    throw new Error(errMsg);
  }
  return res.json();
}

async function request<T>(endpoint: string, options?: RequestInit): Promise<T> {
  const method = String(options?.method || 'GET').toUpperCase();
  const isMutation = ['POST', 'PUT', 'DELETE'].includes(method);
  const isAuthEndpoint = endpoint.startsWith('/auth/login') || endpoint.startsWith('/auth/bootstrap');

  let res: Response;
  try {
    res = await fetch(`${getBaseUrl()}${endpoint}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...getIdentityHeaders(),
        ...(isMutation && !isAuthEndpoint ? { 'X-Idempotency-Key': generateIdempotencyKey() } : {}),
        ...options?.headers,
      },
    });
  } catch (err: any) {
    notifyConnectionState(false, err?.message || 'Host unreachable');
    throw new Error('Host server unavailable. Check LAN/VPN connection.');
  }

  notifyConnectionState(true);

  if (!res.ok) {
    let errMsg = `Request failed with status ${res.status}`;
    try {
      const errData = await res.json();
      if (errData.error) errMsg = errData.error;
    } catch {
      // ignore
    }
    if (res.status === 401 && !isAuthEndpoint) {
      notifyAuthInvalid(errMsg);
    }
    throw new Error(errMsg);
  }

  return res.json();
}

export const api = {
  // App Settings
  getAppSettings: () => request<AppSettings>('/settings'),
  updateAppSettings: (data: Partial<AppSettings>) =>
    request<AppSettings>('/settings', { method: 'PUT', body: JSON.stringify(data) }),
  applySoftwareIcon: (software_icon: string | null) =>
    request<{
      success: boolean;
      software_icon: string | null;
      desktopUpdated: boolean;
      iconPath?: string;
      shortcutsUpdated: string[];
      message: string;
    }>('/settings/software-icon', { method: 'POST', body: JSON.stringify({ software_icon }) }),
  testDatabaseConnection: (data: any) =>
    request<{ success: boolean; message?: string }>('/settings/test-db', { method: 'POST', body: JSON.stringify(data) }),
  getDatabaseMode: () =>
    request<{ type: 'sqlite' | 'postgres'; connected: boolean; config?: any }>('/database/mode'),
  autoSyncDatabaseMode: (role: string) =>
    request<{ success: boolean; type: string; message: string }>('/database/auto-sync', {
      method: 'POST',
      body: JSON.stringify({ role }),
    }),
  switchDatabaseMode: (data: any) =>
    request<{ success: boolean; message: string }>('/database/switch', { method: 'POST', body: JSON.stringify(data) }),
  getTailscaleStatus: async () => {
    const token = getAuthToken();
    const res = await fetch(`${getBaseUrl()}/system/tailscale/status`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      const msg = err.error || 'Failed to check Tailscale status.';
      if (res.status === 401 && token) notifyAuthInvalid(msg);
      throw new Error(msg);
    }
    return res.json() as Promise<{
      installed: boolean;
      running: boolean;
      loggedIn: boolean;
      backendState: string;
      selfIp: string | null;
      selfName: string | null;
      authUrl: string | null;
      peers: Array<{ id: string; hostName: string; dnsName: string; ip: string; online: boolean; os?: string }>;
      error?: string;
    }>;
  },
  connectTailscale: async () => {
    const token = getAuthToken();
    const res = await fetch(`${getBaseUrl()}/system/tailscale/connect`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      const msg = err.error || 'Failed to connect Tailscale.';
      if (res.status === 401 && token) notifyAuthInvalid(msg);
      throw new Error(msg);
    }
    return res.json() as Promise<{
      success: boolean;
      authUrl: string | null;
      message: string;
      status: {
        installed: boolean;
        running: boolean;
        loggedIn: boolean;
        backendState: string;
        selfIp: string | null;
        selfName: string | null;
        authUrl: string | null;
        peers: Array<{ id: string; hostName: string; dnsName: string; ip: string; online: boolean; os?: string }>;
      };
    }>;
  },
  switchTailscaleAccount: async () => {
    const token = getAuthToken();
    const res = await fetch(`${getBaseUrl()}/system/tailscale/switch-account`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      const msg = err.error || 'Failed to switch Tailscale account.';
      if (res.status === 401 && token) notifyAuthInvalid(msg);
      throw new Error(msg);
    }
    return res.json() as Promise<{
      success: boolean;
      authUrl: string | null;
      message: string;
      status: {
        installed: boolean;
        running: boolean;
        loggedIn: boolean;
        backendState: string;
        selfIp: string | null;
        selfName: string | null;
        authUrl: string | null;
        peers: Array<{ id: string; hostName: string; dnsName: string; ip: string; online: boolean; os?: string }>;
      };
    }>;
  },
  getDiagnosticsDownloadUrl: () => withAuthToken(`${getBaseUrl()}/system/diagnostics`),
  getSystemVersion: () =>
    request<{
      success: boolean;
      version: string;
      appName: string;
      hasUpdateBundle: boolean;
      dataDir: string;
      serverHost: string;
      serverPort: number;
    }>('/system/version'),
  installOfflineUpdateWeb: (formData: FormData) =>
    requestFormData<{ success: boolean; message: string; backupPath?: string }>(
      '/system/install-offline-update',
      formData
    ),
  getUpdateBundleDownloadUrl: () => withAuthToken(`${getBaseUrl()}/system/update-bundle`),
  getNetworkInfo: () =>
    request<{ localIps: string[]; serverHost: string; serverPort: number }>('/network-info'),
  getLanConfig: () =>
    request<{ config: any }>('/system/lan-config'),
  saveLanConfig: (config: any) =>
    request<{ success: boolean; config: any }>('/system/lan-config', {
      method: 'POST',
      body: JSON.stringify(config),
    }),

  // Workstation Menu Permissions & MD Staff Oversight
  getMyWorkstationPermission: () =>
    request<{
      workstation: {
        device_id: string;
        device_name: string;
        role: 'ADMIN' | 'STAFF';
        is_admin: boolean;
        allowed_menus: string[];
        can_open_settings: boolean;
        last_ip?: string | null;
        last_seen_at: string;
      };
      has_admin_pin: boolean;
      has_custom_pin?: boolean;
      menu_catalog: { id: string; label: string; group: string }[];
      presets: Record<string, { label: string; is_admin: boolean; can_open_settings: boolean; allowed_menus: string[] }>;
    }>('/workstations/me'),
  getWorkstations: () =>
    request<{
      workstations: any[];
      default_staff_menus: string[];
      has_admin_pin: boolean;
      has_custom_pin?: boolean;
      menu_catalog: { id: string; label: string; group: string }[];
      presets: Record<string, { label: string; is_admin: boolean; can_open_settings: boolean; allowed_menus: string[] }>;
    }>('/workstations'),
  createStaffMember: (
    staff_name: string,
    allowed_menus: string[],
    can_open_settings?: boolean,
    admin_pin?: string,
    is_admin?: boolean,
    staff_names?: string[],
    username?: string,
    password?: string
  ) =>
    request<{ success: boolean; workstation?: any; workstations?: any[]; employees?: any[]; count?: number }>('/workstations/staff', {
      method: 'POST',
      headers: admin_pin ? { 'X-EIM-Admin-Pin': admin_pin } : undefined,
      body: JSON.stringify({ staff_name, allowed_menus, can_open_settings, admin_pin, is_admin, staff_names, username, password }),
    }),
  createStaffMembersBatch: (
    staff_list: Array<{
      staff_name: string;
      username?: string;
      password?: string;
      allowed_menus?: string[];
      can_open_settings?: boolean;
      is_admin?: boolean;
    }>,
    admin_pin?: string
  ) =>
    request<{ success: boolean; count: number; workstations: any[]; employees?: any[] }>('/workstations/staff/batch', {
      method: 'POST',
      headers: admin_pin ? { 'X-EIM-Admin-Pin': admin_pin } : undefined,
      body: JSON.stringify({ staff_list, admin_pin }),
    }),
  updateWorkstationPermission: (
    deviceId: string,
    patch: {
      device_name?: string;
      is_admin?: boolean;
      allowed_menus?: string[];
      can_open_settings?: boolean;
      new_password?: string;
    },
    admin_pin?: string
  ) =>
    request<{ success: boolean; workstation: any }>(`/workstations/${encodeURIComponent(deviceId)}`, {
      method: 'PUT',
      headers: admin_pin ? { 'X-EIM-Admin-Pin': admin_pin } : undefined,
      body: JSON.stringify({ ...patch, admin_pin }),
    }),
  deleteWorkstation: (deviceId: string, admin_pin?: string) =>
    request<{ success: boolean }>(`/workstations/${encodeURIComponent(deviceId)}`, {
      method: 'DELETE',
      headers: admin_pin ? { 'X-EIM-Admin-Pin': admin_pin } : undefined,
      body: admin_pin ? JSON.stringify({ admin_pin }) : undefined,
    }),
  updateDefaultStaffMenus: (allowed_menus: string[], admin_pin?: string) =>
    request<{ success: boolean; default_staff_menus: string[] }>('/workstations/default-staff-menus', {
      method: 'PUT',
      headers: admin_pin ? { 'X-EIM-Admin-Pin': admin_pin } : undefined,
      body: JSON.stringify({ allowed_menus, admin_pin }),
    }),
  setAdminPin: (new_pin: string | null, current_pin?: string | null) =>
    request<{ success: boolean; has_admin_pin: boolean }>('/workstations/admin-pin', {
      method: 'POST',
      body: JSON.stringify({ new_pin, current_pin }),
    }),
  verifyAdminPin: (pin: string) =>
    request<{ valid: boolean }>('/workstations/verify-pin', {
      method: 'POST',
      body: JSON.stringify({ pin }),
    }),
  getStaffActivityReport: (companyId: string, startDate?: string, endDate?: string) => {
    const q = new URLSearchParams();
    if (startDate) q.set('start_date', startDate);
    if (endDate) q.set('end_date', endDate);
    const qs = q.toString();
    return request<any[]>(`/companies/${companyId}/reports/staff-activity${qs ? `?${qs}` : ''}`);
  },
  resetAllData: (adminPin?: string) =>
    request<{ success: boolean; message: string }>('/reset-all-data', {
      method: 'POST',
      headers: {
        'X-EIM-Confirm-Reset': 'CONFIRM_RESET_ALL_DATA',
        ...(adminPin ? { 'X-EIM-Admin-Pin': adminPin } : {}),
      },
      body: JSON.stringify({ confirm: 'RESET_ALL_DATA', admin_pin: adminPin }),
    }),

  // Companies & Branches
  getCompanies: () => request<Company[]>('/companies'),
  getCompany: (id: string) => request<Company>(`/companies/${id}`),
  createCompany: (data: Partial<Company>) => request<Company>('/companies', { method: 'POST', body: JSON.stringify(data) }),
  updateCompany: (id: string, data: Partial<Company>) => request<Company>(`/companies/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteCompany: (id: string) => request<{ success: boolean }>(`/companies/${id}`, { method: 'DELETE' }),
  setDefaultCompany: (id: string) => request<{ success: boolean }>(`/companies/${id}/default`, { method: 'POST' }),

  getBranches: (companyId: string) => request<Branch[]>(`/companies/${companyId}/branches`),
  createBranch: (companyId: string, data: Partial<Branch>) =>
    request<Branch>(`/companies/${companyId}/branches`, { method: 'POST', body: JSON.stringify(data) }),
  updateBranch: (companyId: string, branchId: string, data: Partial<Branch>) =>
    request<Branch>(`/companies/${companyId}/branches/${branchId}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteBranch: (companyId: string, branchId: string) =>
    request<{ success: boolean }>(`/companies/${companyId}/branches/${branchId}`, { method: 'DELETE' }),

  getCompanySettings: (companyId: string) => request<CompanySettings>(`/companies/${companyId}/settings`),
  updateCompanySettings: (companyId: string, data: Partial<CompanySettings>) =>
    request<CompanySettings>(`/companies/${companyId}/settings`, { method: 'PUT', body: JSON.stringify(data) }),
  getTermsPoints: (companyId: string, docType?: string) =>
    request<any[]>(
      `/companies/${companyId}/terms-points${docType ? `?doc_type=${encodeURIComponent(docType)}` : ''}`
    ),
  createTermsPoint: (companyId: string, text: string, doc_type = 'ALL') =>
    request<any>(`/companies/${companyId}/terms-points`, { method: 'POST', body: JSON.stringify({ text, doc_type }) }),
  deleteTermsPoint: (companyId: string, pointId: string) =>
    request<{ success: boolean }>(`/companies/${companyId}/terms-points/${pointId}`, { method: 'DELETE' }),

  // Customers & Suppliers
  getCustomers: (companyId: string, search?: string) =>
    request<Customer[]>(`/companies/${companyId}/customers${search ? `?search=${encodeURIComponent(search)}` : ''}`),
  createCustomer: (companyId: string, data: Partial<Customer>) =>
    request<Customer>(`/companies/${companyId}/customers`, { method: 'POST', body: JSON.stringify(data) }),
  updateCustomer: (companyId: string, id: string, data: Partial<Customer>) =>
    request<Customer>(`/companies/${companyId}/customers/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteCustomer: (companyId: string, id: string) =>
    request<{ success: boolean }>(`/companies/${companyId}/customers/${id}`, { method: 'DELETE' }),

  getSuppliers: (companyId: string, search?: string) =>
    request<Supplier[]>(`/companies/${companyId}/suppliers${search ? `?search=${encodeURIComponent(search)}` : ''}`),
  createSupplier: (companyId: string, data: Partial<Supplier>) =>
    request<Supplier>(`/companies/${companyId}/suppliers`, { method: 'POST', body: JSON.stringify(data) }),
  updateSupplier: (companyId: string, id: string, data: Partial<Supplier>) =>
    request<Supplier>(`/companies/${companyId}/suppliers/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteSupplier: (companyId: string, id: string) =>
    request<{ success: boolean }>(`/companies/${companyId}/suppliers/${id}`, { method: 'DELETE' }),

  // Products & Services
  getProducts: (companyId: string, params?: { item_type?: string; category_id?: string; search?: string }) => {
    const qs = new URLSearchParams(params as any).toString();
    return request<Product[]>(`/companies/${companyId}/products${qs ? `?${qs}` : ''}`);
  },
  createProduct: (companyId: string, data: Partial<Product>) =>
    request<Product>(`/companies/${companyId}/products`, { method: 'POST', body: JSON.stringify(data) }),
  updateProduct: (companyId: string, id: string, data: Partial<Product>) =>
    request<Product>(`/companies/${companyId}/products/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteProduct: (companyId: string, id: string) =>
    request<{ success: boolean }>(`/companies/${companyId}/products/${id}`, { method: 'DELETE' }),

  getCategories: (companyId: string) => request<Category[]>(`/companies/${companyId}/categories`),
  createCategory: (companyId: string, name: string, description?: string) =>
    request<Category>(`/companies/${companyId}/categories`, { method: 'POST', body: JSON.stringify({ name, description }) }),
  deleteCategory: (companyId: string, id: string) =>
    request<{ success: boolean }>(`/companies/${companyId}/categories/${id}`, { method: 'DELETE' }),

  getUnits: (companyId: string) => request<Unit[]>(`/companies/${companyId}/units`),

  // Numbering Sequences
  getSequences: (companyId: string) => request<NumberingSequence[]>(`/companies/${companyId}/sequences`),
  updateSequence: (companyId: string, seqId: string, data: Partial<NumberingSequence>) =>
    request<NumberingSequence>(`/companies/${companyId}/sequences/${seqId}`, { method: 'PUT', body: JSON.stringify(data) }),
  previewNextNumber: (companyId: string, docType: string, branchId?: string) =>
    request<{ preview: string }>(`/companies/${companyId}/sequences/preview?document_type=${docType}${branchId ? `&branch_id=${branchId}` : ''}`),

  // Invoices
  getInvoices: (companyId: string, filters?: { document_type?: string; status?: string; search?: string }) => {
    const qs = new URLSearchParams(filters as any).toString();
    return request<Invoice[]>(`/companies/${companyId}/invoices${qs ? `?${qs}` : ''}`);
  },
  getInvoice: (companyId: string, id: string) => request<Invoice>(`/companies/${companyId}/invoices/${id}`),
  createInvoice: (companyId: string, data: any) =>
    request<Invoice>(`/companies/${companyId}/invoices`, { method: 'POST', body: JSON.stringify(data) }),
  finalizeInvoice: (companyId: string, id: string) =>
    request<Invoice>(`/companies/${companyId}/invoices/${id}/finalize`, { method: 'POST' }),
  markInvoiceAsPaid: (
    companyId: string,
    id: string,
    data?: {
      amount?: string | number;
      payment_method?: string;
      payment_date?: string;
      reference_number?: string;
      notes?: string;
      close_remaining_balance?: boolean;
    }
  ) =>
    request<Invoice>(`/companies/${companyId}/invoices/${id}/mark-paid`, {
      method: 'POST',
      body: JSON.stringify(data || {}),
    }),
  closeInvoice: (
    companyId: string,
    id: string,
    data?: { reason?: string; notes?: string }
  ) =>
    request<Invoice>(`/companies/${companyId}/invoices/${id}/close`, {
      method: 'POST',
      body: JSON.stringify(data || {}),
    }),
  cancelInvoice: (companyId: string, id: string, reason: string) =>
    request<Invoice>(`/companies/${companyId}/invoices/${id}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) }),
  deleteInvoice: (companyId: string, id: string) =>
    request<{ success: boolean }>(`/companies/${companyId}/invoices/${id}`, { method: 'DELETE' }),
  updateInvoice: (companyId: string, id: string, data: any) =>
    request<Invoice>(`/companies/${companyId}/invoices/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  updateInvoiceCreator: (companyId: string, id: string, creatorName: string) =>
    request<Invoice>(`/companies/${companyId}/invoices/${id}/creator`, {
      method: 'PATCH',
      body: JSON.stringify({ creator_name: creatorName }),
    }),
  getInvoicePdfUrl: (companyId: string, id: string, mode = 'DIGITAL_LETTERHEAD', templateId?: string, letterheadId?: string) =>
    withAuthToken(
      `${getBaseUrl()}/companies/${companyId}/invoices/${id}/pdf?mode=${mode}${templateId ? `&template_id=${encodeURIComponent(templateId)}` : ''}${letterheadId !== undefined ? `&letterhead_id=${encodeURIComponent(letterheadId)}` : ''}`
    ),

  // Quotations
  getQuotations: (companyId: string, search?: string) =>
    request<Quotation[]>(`/companies/${companyId}/quotations${search ? `?search=${encodeURIComponent(search)}` : ''}`),
  getQuotation: (companyId: string, id: string) =>
    request<Quotation>(`/companies/${companyId}/quotations/${id}`),
  createQuotation: (companyId: string, data: any) =>
    request<Quotation>(`/companies/${companyId}/quotations`, { method: 'POST', body: JSON.stringify(data) }),
  updateQuotation: (companyId: string, id: string, data: any) =>
    request<Quotation>(`/companies/${companyId}/quotations/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  previewQuotationNumber: (companyId: string, date?: string) =>
    request<{ quotation_number: string }>(`/companies/${companyId}/quotations/preview-number${date ? `?date=${encodeURIComponent(date)}` : ''}`),
  updateQuotationStatus: (companyId: string, id: string, status: string) =>
    request<Quotation>(`/companies/${companyId}/quotations/${id}/status`, { method: 'POST', body: JSON.stringify({ status }) }),
  convertQuotationToInvoice: (companyId: string, id: string) =>
    request<Invoice>(`/companies/${companyId}/quotations/${id}/convert-to-invoice`, { method: 'POST' }),
  deleteQuotation: (companyId: string, id: string) =>
    request<{ success: boolean }>(`/companies/${companyId}/quotations/${id}`, { method: 'DELETE' }),
  updateQuotationCreator: (companyId: string, id: string, creatorName: string) =>
    request<Quotation>(`/companies/${companyId}/quotations/${id}/creator`, {
      method: 'PATCH',
      body: JSON.stringify({ creator_name: creatorName }),
    }),
  getQuotationPdfUrl: (companyId: string, id: string, options?: { mode?: string; templateId?: string; letterheadId?: string; overlay?: boolean; top_margin_mm?: number; bottom_margin_mm?: number }) => {
    const params = new URLSearchParams();
    if (options?.mode) params.append('mode', options.mode);
    if (options?.templateId) params.append('template_id', options.templateId);
    if (options?.letterheadId !== undefined) params.append('letterhead_id', options.letterheadId);
    if (options?.overlay) params.append('overlay', 'true');
    if (options?.top_margin_mm !== undefined) params.append('top_margin_mm', options.top_margin_mm.toString());
    if (options?.bottom_margin_mm !== undefined) params.append('bottom_margin_mm', options.bottom_margin_mm.toString());
    const qs = params.toString();
    return withAuthToken(`${getBaseUrl()}/companies/${companyId}/quotations/${id}/pdf${qs ? `?${qs}` : ''}`);
  },
  getQuotationCalibrationPdfUrl: () => withAuthToken(`${getBaseUrl()}/quotations/calibration-pdf`),

  // Purchases
  getPurchaseOrders: (companyId: string) => request<PurchaseOrder[]>(`/companies/${companyId}/purchases/orders`),
  createPurchaseOrder: (companyId: string, data: any) =>
    request<PurchaseOrder>(`/companies/${companyId}/purchases/orders`, { method: 'POST', body: JSON.stringify(data) }),
  deletePurchaseOrder: (companyId: string, id: string) =>
    request<{ success: boolean }>(`/companies/${companyId}/purchases/orders/${id}`, { method: 'DELETE' }),
  convertPurchaseOrderToBill: (
    companyId: string,
    id: string,
    data?: { warehouse_id?: string; bill_number?: string; bill_date?: string; finalize?: boolean }
  ) =>
    request<PurchaseInvoice>(`/companies/${companyId}/purchases/orders/${id}/convert-to-bill`, {
      method: 'POST',
      body: JSON.stringify(data || {}),
    }),
  getPurchaseInvoices: (companyId: string) => request<PurchaseInvoice[]>(`/companies/${companyId}/purchases/invoices`),
  createPurchaseInvoice: (companyId: string, data: any) =>
    request<PurchaseInvoice>(`/companies/${companyId}/purchases/invoices`, { method: 'POST', body: JSON.stringify(data) }),
  finalizePurchaseInvoice: (companyId: string, id: string) =>
    request<PurchaseInvoice>(`/companies/${companyId}/purchases/invoices/${id}/finalize`, { method: 'POST' }),
  deletePurchaseInvoice: (companyId: string, id: string) =>
    request<{ success: boolean }>(`/companies/${companyId}/purchases/invoices/${id}`, { method: 'DELETE' }),

  // Inventory
  getWarehouses: (companyId: string) => request<Warehouse[]>(`/companies/${companyId}/inventory/warehouses`),
  createWarehouse: (companyId: string, data: Partial<Warehouse>) =>
    request<Warehouse>(`/companies/${companyId}/inventory/warehouses`, { method: 'POST', body: JSON.stringify(data) }),
  updateWarehouse: (companyId: string, warehouseId: string, data: Partial<Warehouse>) =>
    request<Warehouse>(`/companies/${companyId}/inventory/warehouses/${warehouseId}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteWarehouse: (companyId: string, warehouseId: string) =>
    request<{ success: boolean }>(`/companies/${companyId}/inventory/warehouses/${warehouseId}`, { method: 'DELETE' }),
  getStockBalances: (companyId: string, warehouseId?: string) =>
    request<StockBalance[]>(`/companies/${companyId}/inventory/balances${warehouseId ? `?warehouse_id=${warehouseId}` : ''}`),
  getInventoryTransactions: (companyId: string, productId?: string) =>
    request<InventoryTransaction[]>(`/companies/${companyId}/inventory/transactions${productId ? `?product_id=${productId}` : ''}`),
  recordStockAdjustment: (companyId: string, data: any) =>
    request<{ success: boolean }>(`/companies/${companyId}/inventory/adjust`, { method: 'POST', body: JSON.stringify(data) }),
  transferStock: (companyId: string, data: { product_id: string; from_warehouse_id: string; to_warehouse_id: string; quantity: number; notes?: string }) =>
    request<{ success: boolean }>(`/companies/${companyId}/inventory/transfer`, { method: 'POST', body: JSON.stringify(data) }),

  // Payments
  getCustomerPayments: (companyId: string) => request<CustomerPayment[]>(`/companies/${companyId}/payments/customer`),
  recordCustomerPayment: (companyId: string, data: any) =>
    request<CustomerPayment>(`/companies/${companyId}/payments/customer`, { method: 'POST', body: JSON.stringify(data) }),
  updateCustomerPayment: (companyId: string, id: string, data: any) =>
    request<CustomerPayment>(`/companies/${companyId}/payments/customer/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteCustomerPayment: (companyId: string, id: string) =>
    request<{ success: boolean }>(`/companies/${companyId}/payments/customer/${id}`, { method: 'DELETE' }),
  getSupplierPayments: (companyId: string) => request<SupplierPayment[]>(`/companies/${companyId}/payments/supplier`),
  recordSupplierPayment: (companyId: string, data: any) =>
    request<SupplierPayment>(`/companies/${companyId}/payments/supplier`, { method: 'POST', body: JSON.stringify(data) }),
  updateSupplierPayment: (companyId: string, id: string, data: any) =>
    request<SupplierPayment>(`/companies/${companyId}/payments/supplier/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteSupplierPayment: (companyId: string, id: string) =>
    request<{ success: boolean }>(`/companies/${companyId}/payments/supplier/${id}`, { method: 'DELETE' }),

  // Reports
  getDashboardMetrics: (companyId: string, startDate?: string, endDate?: string) => {
    const params = new URLSearchParams();
    if (startDate) params.set('start_date', startDate);
    if (endDate) params.set('end_date', endDate);
    const qs = params.toString();
    return request<any>(`/companies/${companyId}/reports/dashboard${qs ? `?${qs}` : ''}`);
  },
  getGstSalesReport: (companyId: string, startDate?: string, endDate?: string) => {
    const params = new URLSearchParams();
    if (startDate) params.set('start_date', startDate);
    if (endDate) params.set('end_date', endDate);
    const qs = params.toString();
    return request<any>(`/companies/${companyId}/reports/gst-sales${qs ? `?${qs}` : ''}`);
  },
  getTallyGstr1Report: (companyId: string, startDate?: string, endDate?: string) => {
    const params = new URLSearchParams();
    if (startDate) params.set('start_date', startDate);
    if (endDate) params.set('end_date', endDate);
    const qs = params.toString();
    return request<any>(`/companies/${companyId}/reports/tally-gstr1${qs ? `?${qs}` : ''}`);
  },
  getTallyGstr3BReport: (companyId: string, startDate?: string, endDate?: string) => {
    const params = new URLSearchParams();
    if (startDate) params.set('start_date', startDate);
    if (endDate) params.set('end_date', endDate);
    const qs = params.toString();
    return request<any>(`/companies/${companyId}/reports/tally-gstr3b${qs ? `?${qs}` : ''}`);
  },
  getTallyGstr2Report: (companyId: string, startDate?: string, endDate?: string) => {
    const params = new URLSearchParams();
    if (startDate) params.set('start_date', startDate);
    if (endDate) params.set('end_date', endDate);
    const qs = params.toString();
    return request<any>(`/companies/${companyId}/reports/tally-gstr2${qs ? `?${qs}` : ''}`);
  },
  getGstr1ExcelUrl: (companyId: string, startDate?: string, endDate?: string) => {
    const params = new URLSearchParams();
    if (startDate) params.set('start_date', startDate);
    if (endDate) params.set('end_date', endDate);
    const qs = params.toString();
    return withAuthToken(`${getBaseUrl()}/companies/${companyId}/reports/gstr1-excel${qs ? `?${qs}` : ''}`);
  },
  getGstr1JsonUrl: (companyId: string, startDate?: string, endDate?: string) => {
    const params = new URLSearchParams();
    if (startDate) params.set('start_date', startDate);
    if (endDate) params.set('end_date', endDate);
    const qs = params.toString();
    return withAuthToken(`${getBaseUrl()}/companies/${companyId}/reports/gstr1-json${qs ? `?${qs}` : ''}`);
  },

  // Letterheads
  getLetterheads: (companyId: string) => request<LetterheadTemplate[]>(`/companies/${companyId}/letterheads`),
  createLetterhead: (companyId: string, data: any) =>
    request<LetterheadTemplate>(`/companies/${companyId}/letterheads`, { method: 'POST', body: JSON.stringify(data) }),
  updateLetterhead: (companyId: string, id: string, data: any) =>
    request<LetterheadTemplate>(`/companies/${companyId}/letterheads/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteLetterhead: (companyId: string, id: string) =>
    request<{ success: boolean }>(`/companies/${companyId}/letterheads/${id}`, { method: 'DELETE' }),
  analyzeLetterheadPath: (companyId: string, filePath: string) =>
    request<LetterheadOCRResult>(`/companies/${companyId}/letterheads/analyze`, {
      method: 'POST',
      body: JSON.stringify({ file_path: filePath }),
    }),
  analyzeLetterheadFile: (companyId: string, formData: FormData) =>
    requestFormData<LetterheadOCRResult & { suggested_name?: string }>(
      `/companies/${companyId}/letterheads/analyze-file`,
      formData
    ),
  importLetterhead: (companyId: string, formData: FormData) =>
    requestFormData<{ template: LetterheadTemplate; analysis: LetterheadOCRResult }>(
      `/companies/${companyId}/letterheads/import`,
      formData
    ),
  getLetterheadFileUrl: (companyId: string, templateId: string) =>
    withAuthToken(`${getBaseUrl()}/companies/${companyId}/letterheads/${templateId}/file`),

  // Export & Import URLs
  getCustomersExportUrl: (companyId: string) => withAuthToken(`${getBaseUrl()}/companies/${companyId}/export/customers`),
  getProductsExportUrl: (companyId: string) => withAuthToken(`${getBaseUrl()}/companies/${companyId}/export/products`),
  getSuppliersExportUrl: (companyId: string) => withAuthToken(`${getBaseUrl()}/companies/${companyId}/export/suppliers`),
  getPurchasesExportUrl: (companyId: string) => withAuthToken(`${getBaseUrl()}/companies/${companyId}/export/purchases`),
  getInventoryExportUrl: (companyId: string) => withAuthToken(`${getBaseUrl()}/companies/${companyId}/export/inventory`),
  getPaymentsReceivableExportUrl: (companyId: string) => withAuthToken(`${getBaseUrl()}/companies/${companyId}/export/payments-receivable`),
  getPaymentsToSuppliersExportUrl: (companyId: string) => withAuthToken(`${getBaseUrl()}/companies/${companyId}/export/payments-suppliers`),
  getActivityCsvExportUrl: (companyId: string) => withAuthToken(`${getBaseUrl()}/companies/${companyId}/activity/export-csv`),
  getCustomerImportTemplateUrl: () => withAuthToken(`${getBaseUrl()}/export/template/customers`),
  getImportTemplateUrl: (category: string) => withAuthToken(`${getBaseUrl()}/export/template/${category}`),
  importExcelData: (companyId: string, category: string, formData: FormData) =>
    requestFormData<{
      category: string;
      imported: number;
      updated: number;
      skipped: number;
      extraColumnsCaptured: string[];
      errors: string[];
    }>(`/companies/${companyId}/import/${category}`, formData),

  // Backup & Restore (strictly isolated per company)
  getBackups: (companyId?: string) =>
    request<any[]>(`/backups${companyId ? `?companyId=${encodeURIComponent(companyId)}` : ''}`),
  createBackup: (companyId?: string) =>
    request<any>('/backups', {
      method: 'POST',
      body: JSON.stringify(companyId ? { companyId } : {}),
    }),
  inspectBackup: (filename: string, companyId?: string) =>
    request<{ companies: any[] }>(
      `/backups/${encodeURIComponent(filename)}/inspect${companyId ? `?companyId=${encodeURIComponent(companyId)}` : ''}`
    ),
  inspectUploadedBackup: (formData: FormData) =>
    requestFormData<{ companies: any[] }>('/backups/inspect-upload', formData),
  restoreBackup: (
    filename: string,
    options?: { mode?: 'INTO_COMPANY' | 'FULL_REPLACE'; targetCompanyId?: string; sourceCompanyId?: string }
  ) =>
    request<any>('/backups/restore', {
      method: 'POST',
      body: JSON.stringify({ filename, ...options }),
    }),
  getBackupDownloadUrl: (filename: string, companyId?: string) =>
    withAuthToken(
      `${getBaseUrl()}/backups/${encodeURIComponent(filename)}/download${companyId ? `?companyId=${encodeURIComponent(companyId)}` : ''}`
    ),
  uploadRestoreBackup: (formData: FormData) => requestFormData<any>('/backups/upload-restore', formData),

  // Automated Daily Backup & Retention Configuration
  getAutoBackupSettings: (companyId?: string) =>
    request<AutoBackupSettings>(`/backups/auto-backup/settings${companyId ? `?companyId=${encodeURIComponent(companyId)}` : ''}`),
  updateAutoBackupSettings: (settings: Partial<AutoBackupSettings>, companyId?: string) =>
    request<{ success: boolean; settings: AutoBackupSettings }>('/backups/auto-backup/settings', {
      method: 'PUT',
      body: JSON.stringify({ ...settings, companyId }),
    }),
  runAutoBackupNow: (companyId?: string) =>
    request<{
      success: boolean;
      backup: any;
      destinationDir: string;
      prunedCount: number;
      totalRemaining: number;
      message: string;
    }>('/backups/auto-backup/run', {
      method: 'POST',
      body: JSON.stringify(companyId ? { companyId } : {}),
    }),

  // Software Activity & Audit Trail (Owner Exclusive)
  getActivityFeed: (
    companyId: string,
    params?: {
      staff?: string;
      module?: string;
      start_date?: string;
      end_date?: string;
      search?: string;
      limit?: number;
    }
  ) => {
    const q = new URLSearchParams();
    if (params?.staff) q.append('staff', params.staff);
    if (params?.module) q.append('module', params.module);
    if (params?.start_date) q.append('start_date', params.start_date);
    if (params?.end_date) q.append('end_date', params.end_date);
    if (params?.search) q.append('search', params.search);
    if (params?.limit) q.append('limit', String(params.limit));
    const qs = q.toString() ? `?${q.toString()}` : '';
    return request<SoftwareActivityItem[]>(`/companies/${companyId}/activity${qs}`);
  },
  getActivitySummary: (companyId: string) =>
    request<ActivitySummary>(`/companies/${companyId}/activity/summary`),

  // Authentication, Sessions & Host Connection
  checkHostHealth: async (): Promise<boolean> => {
    try {
      const res = await fetch(`${getHostOrigin()}/health`, { method: 'GET' });
      return res.ok;
    } catch {
      return false;
    }
  },
  checkHostHealthDetailed: async (): Promise<{
    reachable: boolean;
    dbConnected: boolean;
    code?: string;
    error?: string;
  }> => {
    try {
      const res = await fetch(`${getHostOrigin()}/health`, { method: 'GET' });
      let body: any = {};
      try {
        body = await res.json();
      } catch {
        // ignore
      }
      if (res.status === 503 || body?.dbConnected === false) {
        return {
          reachable: true,
          dbConnected: false,
          code: body?.code || 'DATABASE_UNAVAILABLE',
          error: body?.error || 'Database temporarily unavailable',
        };
      }
      return { reachable: res.ok, dbConnected: res.ok };
    } catch (err: any) {
      return {
        reachable: false,
        dbConnected: false,
        code: 'SERVER_UNAVAILABLE',
        error: err?.message || 'Host server unreachable',
      };
    }
  },
  getPublicServerConfig: () =>
    request<{
      config: CentralServerConfig;
      network: { lanIps: string[]; vpnIps: string[]; vpnDetected: boolean; vpnInterfaces: string[] };
    }>('/server-config/public'),
  getServerConfig: () =>
    request<{
      config: CentralServerConfig;
      network: { lanIps: string[]; vpnIps: string[]; vpnDetected: boolean; vpnInterfaces: string[] };
    }>('/server-config'),
  updateServerConfig: (data: Partial<CentralServerConfig>) =>
    request<{ config: CentralServerConfig }>('/server-config', {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  rollbackServerConfig: () =>
    request<{ config: CentralServerConfig }>('/server-config/rollback', { method: 'POST' }),
  testServerConfig: (data: { host?: string; port?: number; protocol?: 'http' | 'https'; timeoutMs?: number }) =>
    request<{
      reachable: boolean;
      dbConnected: boolean;
      latencyMs: number;
      targetUrl: string;
      status?: string;
      error?: string;
    }>('/server-config/test', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  syncAndCacheRemoteServerConfig: async (): Promise<CentralServerConfig | null> => {
    try {
      const res = await request<{ config: CentralServerConfig }>('/server-config/public');
      const cfg = res?.config;
      if (!cfg) return null;
      try {
        localStorage.setItem('eim_cached_server_config', JSON.stringify(cfg));
      } catch {
        // ignore
      }
      // Only switch endpoint automatically for non-LOCAL_DEV modes if the new endpoint passes /health
      const targetHost = (cfg.server_hostname || cfg.server_ip || '').trim();
      if (cfg.connection_mode !== 'LOCAL_DEV' && targetHost) {
        const proto = cfg.api_protocol === 'https' ? 'https' : 'http';
        const testUrl = `${proto}://${targetHost}:${cfg.api_port}/health`;
        try {
          const probe = await fetch(testUrl, { method: 'GET' });
          if (probe.ok) {
            localStorage.setItem('eim_lan_role', 'LAN_CLIENT');
            localStorage.setItem('eim_lan_host_ip', targetHost);
            localStorage.setItem('eim_lan_host_port', String(cfg.api_port));
            localStorage.setItem('eim_lan_use_https', cfg.api_protocol === 'https' ? 'true' : 'false');
          }
        } catch {
          // Do not overwrite working local configuration if new endpoint is unreachable
        }
      }
      return cfg;
    } catch {
      return null;
    }
  },
  getBootstrapStatus: () => request<{ needsBootstrap: boolean }>('/auth/bootstrap-status'),
  bootstrapAdmin: (data: {
    full_name: string;
    employee_code: string;
    username: string;
    password: string;
    designation?: string;
    device_id?: string;
    device_name?: string;
  }) =>
    request<{ employee: EmployeeRecord; token: string; session: AuthenticatedEmployee }>('/auth/bootstrap-admin', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  bootstrapWithBackup: (formData: FormData) =>
    requestFormData<{ employee: EmployeeRecord; token: string; session: AuthenticatedEmployee; restoreSummary?: any }>(
      '/auth/bootstrap-with-backup',
      formData
    ),
  login: (data: { username: string; password: string; device_id?: string; device_name?: string }) =>
    request<{ employee: EmployeeRecord; token: string; session: AuthenticatedEmployee }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getMe: () => request<{ session: AuthenticatedEmployee }>('/auth/me'),
  logout: () => request<{ success: boolean }>('/auth/logout', { method: 'POST' }),
  changeMyPassword: (current_password: string, new_password: string) =>
    request<{ success: boolean }>('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ current_password, new_password }),
    }),

  // Real-time Sync Events
  getSyncEvents: (companyId?: string, since?: string) => {
    const q = new URLSearchParams();
    if (companyId) q.append('companyId', companyId);
    if (since) q.append('since', since);
    const qs = q.toString() ? `?${q.toString()}` : '';
    return request<{ events: SyncEventRecord[]; serverTime: string }>(`/sync/events${qs}`);
  },
  ackSync: () => request<{ success: boolean; serverTime: string }>('/sync/ack', { method: 'POST' }),

  // Host Administrator: Employee Management & Monitoring
  listEmployees: () => request<{ employees: EmployeeRecord[] }>('/employees'),
  createEmployee: (data: {
    full_name: string;
    employee_code: string;
    username: string;
    password: string;
    designation?: string;
    role?: string;
    status?: string;
    is_admin?: boolean;
    permissions?: any;
  }) =>
    request<{ employee: EmployeeRecord }>('/employees', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateEmployee: (employeeId: string, data: Partial<EmployeeRecord>) =>
    request<{ employee: EmployeeRecord }>(`/employees/${employeeId}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  resetEmployeePassword: (employeeId: string, password: string) =>
    request<{ success: boolean }>(`/employees/${employeeId}/reset-password`, {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),
  setEmployeeStatus: (employeeId: string, status: 'ACTIVE' | 'INACTIVE' | 'REVOKED' | 'DISABLED', reason?: string) =>
    request<{ employee: EmployeeRecord }>(`/employees/${employeeId}/status`, {
      method: 'POST',
      body: JSON.stringify({ status, reason }),
    }),
  terminateEmployeeSessions: (employeeId: string) =>
    request<{ success: boolean; terminated: number }>(`/employees/${employeeId}/terminate-sessions`, {
      method: 'POST',
    }),
  getMonitoringOverview: () =>
    request<{
      summary: HostMonitoringSummary;
      sessions: EmployeeSessionRecord[];
      loginHistory: EmployeeLoginHistoryRecord[];
      syncEvents: SyncEventRecord[];
    }>('/monitoring/overview'),
  terminateSession: (sessionId: string) =>
    request<{ success: boolean }>(`/monitoring/sessions/${sessionId}/terminate`, {
      method: 'POST',
    }),
};
