// src/renderer/App.tsx - Main Application Shell & View Routing
import React, { useState, useEffect } from 'react';
import { Company, Branch, Invoice, AuthenticatedEmployee, HostConnectionState } from '../shared/types';
import { api, initDeviceIdentity, getBaseUrl, getAuthToken, clearAuthSession } from './services/api';
import { Navbar } from './components/Navbar';
import { Sidebar } from './components/Sidebar';
import { LoginScreen } from './components/LoginScreen';
import { CompanyBranchModal } from './components/CompanyBranchModal';
import { ConfigurationModal } from './components/ConfigurationModal';
import { DashboardView } from './views/DashboardView';
import { InvoicesView } from './views/InvoicesView';
import { QuotationsView } from './views/QuotationsView';
import { CustomersView } from './views/CustomersView';
import { SuppliersView } from './views/SuppliersView';
import { ProductsView } from './views/ProductsView';
import { PurchasesView } from './views/PurchasesView';
import { InventoryView } from './views/InventoryView';
import { PaymentsView } from './views/PaymentsView';
import { LetterheadsView } from './views/LetterheadsView';
import { ReportsView } from './views/ReportsView';
import { WorkSummaryView } from './views/WorkSummaryView';
import { ImportExportView } from './views/ImportExportView';
import { BackupRestoreView } from './views/BackupRestoreView';
import { QuickAddCustomerModal } from './components/QuickAddCustomerModal';
import { ActivityView } from './views/ActivityView';
import { EmployeeManagementView } from './views/EmployeeManagementView';
import { RefreshCw, Building2, PlusCircle, WifiOff } from 'lucide-react';

export const App: React.FC = () => {
  const [activeCompany, setActiveCompany] = useState<Company | null>(null);
  const [activeBranch, setActiveBranch] = useState<Branch | null>(null);
  const [hasEnteredCompany, setHasEnteredCompany] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<string>('dashboard');
  const [isCompanyModalOpen, setIsCompanyModalOpen] = useState<boolean>(false);
  const [isConfigModalOpen, setIsConfigModalOpen] = useState<boolean>(false);
  const [isQuickInvoiceOpen, setIsQuickInvoiceOpen] = useState<boolean>(false);
  const [pendingEditInvoice, setPendingEditInvoice] = useState<Invoice | null>(null);
  const [isQuickQuotationOpen, setIsQuickQuotationOpen] = useState<boolean>(false);
  const [isQuickCustomerOpen, setIsQuickCustomerOpen] = useState<boolean>(false);
  const [allowedMenus, setAllowedMenus] = useState<string[] | null>(null);
  const [canOpenSettings, setCanOpenSettings] = useState<boolean>(true);
  const [isDarkMode, setIsDarkMode] = useState<boolean>(false);
  const [initializing, setInitializing] = useState<boolean>(true);
  const [dbMode, setDbMode] = useState<any>(null);
  const [softwareIcon, setSoftwareIcon] = useState<string | null>(null);
  const [savedServerIp, setSavedServerIp] = useState<string>(() => {
    try {
      return localStorage.getItem('eim_lan_host_ip') || '';
    } catch {
      return '';
    }
  });
  const [isOwnerOrHost, setIsOwnerOrHost] = useState<boolean>(true);
  const [authUser, setAuthUser] = useState<AuthenticatedEmployee | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [connectionState, setConnectionState] = useState<HostConnectionState>('CONNECTING');

  const deriveMenusFromEmployee = (user: AuthenticatedEmployee | null): string[] | null => {
    if (!user || user.isCentralHost || user.isAdmin) return null;
    const p = user.permissions;
    const menus: string[] = [];
    if (p?.dashboard?.view) menus.push('dashboard');
    if (p?.invoices?.view) menus.push('invoices', 'invoices_other', 'payments');
    if (p?.quotations?.view) menus.push('quotations');
    if (p?.customers?.view) menus.push('customers');
    if (p?.suppliers?.view) menus.push('suppliers');
    if (p?.products?.view) menus.push('products');
    if (p?.purchases?.view) menus.push('purchases');
    if (p?.inventory?.view || p?.stock?.view) menus.push('inventory');
    if (p?.reports?.view) menus.push('reports', 'work_summary');
    if (p?.settings?.view) menus.push('letterheads', 'import_export');
    if (p?.backup_restore?.view) menus.push('backup_restore');
    if (p?.employees?.admin) menus.push('employees');
    return menus;
  };

  const applyBrowserFavicon = (iconDataUrl: string | null) => {
    let link = document.querySelector("link[rel~='icon']") as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    if (iconDataUrl) {
      link.type = 'image/png';
      link.href = iconDataUrl;
    } else {
      link.type = 'image/svg+xml';
      link.href =
        'data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 64 64%22><rect width=%2264%22 height=%2264%22 rx=%2214%22 fill=%22%232563eb%22/><text x=%2250%25%22 y=%2254%25%22 dominant-baseline=%22middle%22 text-anchor=%22middle%22 fill=%22white%22 font-size=%2238%22 font-family=%22Arial%22 font-weight=%22bold%22>Σ</text></svg>';
    }
  };

  useEffect(() => {
    applyBrowserFavicon(softwareIcon);
    try {
      if (softwareIcon) localStorage.setItem('eim_software_icon', softwareIcon);
      else localStorage.removeItem('eim_software_icon');
    } catch {
      // ignore storage quota errors
    }
  }, [softwareIcon]);

  const loadMyPermissions = async (currentUser?: AuthenticatedEmployee | null) => {
    let user = currentUser !== undefined ? currentUser : authUser;
    if (currentUser === undefined) {
      try {
        const meRes = await api.getMe();
        if (meRes?.session) {
          user = meRes.session;
          setAuthUser(meRes.session);
        }
      } catch {
        // ignore if offline or unauthenticated
      }
    }
    if (!user) return;
    const isOwner = Boolean(user.isCentralHost || user.isAdmin || user.permissions?.employees?.admin);
    setIsOwnerOrHost(isOwner);
    const menus = deriveMenusFromEmployee(user);
    setAllowedMenus(menus);
    setCanOpenSettings(Boolean(isOwner || user.permissions?.settings?.view || user.permissions?.settings?.edit));
    if (menus && menus.length > 0) {
      setActiveTab((prev) => (menus.includes(prev) ? prev : menus[0]));
    }
  };

  const checkSystemStatus = async () => {
    try {
      const db = await api.getDatabaseMode().catch(() => null);
      if (db) setDbMode(db);
    } catch {
      // ignore
    }
  };

  // LAN Real-Time Synchronization Engine (3.5s interval + focus + eim-data-sync event)
  // Ensures Staff PC automatically receives newly created companies, updated company details,
  // and permissions from the Host PC without requiring manual restarts or reloads.
  const syncLiveLanData = async () => {
    try {
      try {
        const hostIp = localStorage.getItem('eim_lan_host_ip') || '';
        setSavedServerIp(hostIp);
      } catch {
        // ignore
      }
      const [freshCompanies, appSettings] = await Promise.all([
        api.getCompanies(),
        api.getAppSettings().catch(() => null),
      ]);
      if (appSettings) {
        if (Object.prototype.hasOwnProperty.call(appSettings, 'software_icon')) {
          setSoftwareIcon(appSettings.software_icon || null);
        }
        if (appSettings.theme === 'dark' || appSettings.theme === 'light') {
          const wantDark = appSettings.theme === 'dark';
          setIsDarkMode(wantDark);
          if (wantDark) document.documentElement.classList.add('dark');
          else document.documentElement.classList.remove('dark');
        }
      }
      if (!Array.isArray(freshCompanies)) return;

      setActiveCompany((current) => {
        // Case 1: Staff PC had NO active company (e.g. host created first company)
        if (!current && freshCompanies.length > 0) {
          const target = freshCompanies.find((c) => c.is_default) || freshCompanies[0];
          setHasEnteredCompany(true);
          setIsCompanyModalOpen(false);
          api
            .getBranches(target.id)
            .then((branches) => {
              const b = branches.find((item) => item.is_default) || branches[0] || null;
              setActiveBranch(b);
            })
            .catch(() => {});
          return target;
        }

        // Case 2: Active company exists, check if any details were updated on Host
        if (current) {
          const updated = freshCompanies.find((c) => c.id === current.id);
          if (updated) {
            if (JSON.stringify(updated) !== JSON.stringify(current)) {
              return updated;
            }
          } else if (freshCompanies.length > 0) {
            // Current company was deleted or switched server, switch to first available and load its branch
            const fallback = freshCompanies.find((c) => c.is_default) || freshCompanies[0];
            setHasEnteredCompany(true);
            setIsCompanyModalOpen(false);
            api
              .getBranches(fallback.id)
              .then((branches) => {
                const b = branches.find((item) => item.is_default) || branches[0] || null;
                setActiveBranch(b);
              })
              .catch(() => {});
            return fallback;
          }
        }
        return current;
      });
    } catch {
      // transient LAN disconnection, ignore
    }
  };

  useEffect(() => {
    const onIconChanged = (evt: Event) => {
      const custom = evt as CustomEvent<string | null>;
      setSoftwareIcon(custom.detail || null);
    };
    const onPermissionsChanged = () => {
      loadMyPermissions();
      syncLiveLanData();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      // Hidden MD / Admin shortcut (Ctrl+Shift+A) to open Configuration even on locked staff PCs
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setIsConfigModalOpen(true);
        return;
      }

      // Individual views (for example Quotations and Purchases) own their Escape
      // behavior. For dialogs in views that do not yet have a local handler,
      // activate the close control in the topmost dialog only.
      if (e.key === 'Escape' && !e.defaultPrevented) {
        const overlays = Array.from(
          document.querySelectorAll<HTMLElement>(
            '.fixed.inset-0.z-50, .fixed.inset-0.z-\\[60\\], .fixed.inset-0.z-\\[70\\], .fixed.inset-0.z-\\[100\\]'
          )
        );
        const topOverlay = overlays
          .map((element) => ({
            element,
            zIndex: Number.parseInt(window.getComputedStyle(element).zIndex, 10) || 0,
          }))
          .sort((a, b) => b.zIndex - a.zIndex)[0]?.element;

        if (topOverlay) {
          const dialog = topOverlay.firstElementChild as HTMLElement | null;
          const dialogRect = (dialog || topOverlay).getBoundingClientRect();
          const closeButton = Array.from(topOverlay.querySelectorAll<HTMLButtonElement>('button'))
            .filter((button) => {
              const rect = button.getBoundingClientRect();
              const label = `${button.getAttribute('aria-label') || ''} ${button.title || ''} ${button.textContent || ''}`;
              const hasCloseIcon = Array.from(button.querySelectorAll('svg path')).some((path) => {
                const shape = path.getAttribute('d') || '';
                return /m?\s*18\s*6.*12\s*12|m?\s*6\s*6.*12\s*12/i.test(shape);
              });
              const inDialogHeader = rect.top >= dialogRect.top && rect.top < dialogRect.top + 110;
              const nearRightEdge = rect.right >= dialogRect.right - 125;
              return /close|dismiss/i.test(label) || (hasCloseIcon && inDialogHeader && nearRightEdge);
            })
            .sort((a, b) => {
              const aRect = a.getBoundingClientRect();
              const bRect = b.getBoundingClientRect();
              return aRect.top - bRect.top || bRect.right - aRect.right;
            });

          if (closeButton[0]) {
            e.preventDefault();
            closeButton[0].click();
          }
        }
      }
    };

    // Global mouse-wheel / laptop touchpad intelligent scrolling helper:
    // When a modal dialog is open, if user wheels anywhere inside the modal overlay
    // (even over the header, footer, or modal borders), automatically forward the wheel scroll
    // to the active modal's scrollable container.
    const onWheel = (e: WheelEvent) => {
      const modalOverlays = document.querySelectorAll(
        '.fixed.inset-0.z-50, .fixed.inset-0.z-\\[60\\], .fixed.inset-0.z-\\[70\\], .fixed.inset-0.z-\\[100\\]'
      );
      if (modalOverlays.length > 0) {
        const topModal = modalOverlays[modalOverlays.length - 1] as HTMLElement;
        const target = e.target as HTMLElement | null;
        if (topModal.contains(target)) {
          const scrollables = topModal.querySelectorAll('.overflow-y-auto, .overflow-auto');
          if (scrollables.length > 0) {
            let isInsideScrollable = false;
            for (let i = 0; i < scrollables.length; i++) {
              if (scrollables[i].contains(target)) {
                isInsideScrollable = true;
                break;
              }
            }
            if (!isInsideScrollable) {
              const primaryScroll = scrollables[0] as HTMLElement;
              primaryScroll.scrollTop += e.deltaY;
            }
          }
        }
      }
    };

    const onAuthInvalid = (evt: Event) => {
      const detail = (evt as CustomEvent<{ message?: string }>).detail;
      clearAuthSession();
      setAuthUser(null);
      setActiveCompany(null);
      setActiveBranch(null);
      setHasEnteredCompany(false);
      setIsCompanyModalOpen(false);
      setIsConfigModalOpen(false);
      setConnectionState('AUTHENTICATION_FAILED');
      setAuthError(detail?.message || 'Your session has expired or been revoked by the Host Administrator.');
    };

    const onHostConnection = (evt: Event) => {
      const detail = (evt as CustomEvent<{ online?: boolean }>).detail;
      if (detail && detail.online === false) {
        setConnectionState((prev) =>
          prev === 'AUTHENTICATION_FAILED' ? prev : 'CONNECTION_LOST'
        );
      }
    };

    window.addEventListener('eim-software-icon-changed', onIconChanged);
    window.addEventListener('eim-permissions-changed', onPermissionsChanged);
    window.addEventListener('eim-data-sync', onPermissionsChanged);
    window.addEventListener('eim-auth-invalid', onAuthInvalid);
    window.addEventListener('eim-host-connection', onHostConnection);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('wheel', onWheel, { passive: true });
    bootstrap();

    return () => {
      window.removeEventListener('eim-software-icon-changed', onIconChanged);
      window.removeEventListener('eim-permissions-changed', onPermissionsChanged);
      window.removeEventListener('eim-auth-invalid', onAuthInvalid);
      window.removeEventListener('eim-host-connection', onHostConnection);
      window.removeEventListener('eim-data-sync', onPermissionsChanged);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('wheel', onWheel);
    };
  }, []);

  // Authenticated Real-Time SSE & Strict Online Reconnection Manager
  useEffect(() => {
    if (!authUser) return;
    const token = getAuthToken();
    if (!token) return;

    let sseSource: EventSource | null = null;
    try {
      const sseUrl = `${getBaseUrl()}/realtime-sync?token=${encodeURIComponent(token)}`;
      sseSource = new EventSource(sseUrl);
      sseSource.onopen = () => {
        setConnectionState('SYNCHRONIZED');
      };
      sseSource.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data);
          if (payload?.type === 'connected') {
            setConnectionState('SYNCHRONIZED');
          } else if (payload?.type === 'session-revoked') {
            clearAuthSession();
            setAuthUser(null);
            setActiveCompany(null);
            setActiveBranch(null);
            setHasEnteredCompany(false);
            setIsCompanyModalOpen(false);
            setIsConfigModalOpen(false);
            setConnectionState('AUTHENTICATION_FAILED');
            setAuthError(payload?.reason || 'Session revoked by Host Administrator.');
          } else if (payload?.type === 'data-changed') {
            setConnectionState('SYNCHRONIZING');
            window.dispatchEvent(new CustomEvent('eim-data-changed', { detail: payload }));
            syncLiveLanData().finally(() => {
              setConnectionState('SYNCHRONIZED');
            });
            if (payload?.entity === 'server-config') {
              api.syncAndCacheRemoteServerConfig().catch(() => {});
            }
            if (payload?.entity === 'employees' || payload?.entity === 'workstations') {
              api.getMe().then((r) => {
                if (r?.session) {
                  setAuthUser(r.session);
                  loadMyPermissions(r.session);
                }
              }).catch(() => {});
            }
          }
        } catch {
          // ignore parsing error
        }
      };
      sseSource.onerror = () => {
        setConnectionState((prev) =>
          prev === 'AUTHENTICATION_FAILED' ? prev : 'RECONNECTING'
        );
      };
    } catch {
      // EventSource not supported or blocked
    }

    // Strict Online Health & Session Revalidation Loop with Exponential Backoff (2s -> 4s -> 8s -> 16s -> 30s)
    let backoffMs = 5000;
    let monitorTimeout: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    const runHealthCheck = async () => {
      if (cancelled) return;
      const health = await api.checkHostHealthDetailed();
      if (!health.reachable) {
        setConnectionState((prev) =>
          prev === 'AUTHENTICATION_FAILED' || prev === 'AUTHENTICATION_REQUIRED' ? prev : 'CONNECTION_LOST'
        );
        backoffMs = Math.min(30000, backoffMs === 5000 ? 2000 : backoffMs * 2);
      } else if (!health.dbConnected) {
        setConnectionState('DATABASE_UNAVAILABLE');
        backoffMs = Math.min(30000, backoffMs === 5000 ? 4000 : backoffMs * 2);
      } else {
        backoffMs = 5000;
        try {
          const me = await api.getMe();
          if (me?.session) {
            setAuthUser(me.session);
            loadMyPermissions(me.session);
            setConnectionState((prev) => {
              if (
                prev === 'CONNECTION_LOST' ||
                prev === 'RECONNECTING' ||
                prev === 'HOST_UNAVAILABLE' ||
                prev === 'SERVER_UNAVAILABLE' ||
                prev === 'DATABASE_UNAVAILABLE'
              ) {
                syncLiveLanData();
                window.dispatchEvent(new CustomEvent('eim-data-changed', { detail: { entity: 'all', action: 'reconnect-sync' } }));
              }
              return 'SYNCHRONIZED';
            });
          }
        } catch {
          // 401 handled by eim-auth-invalid
        }
      }
      if (!cancelled) {
        monitorTimeout = setTimeout(runHealthCheck, backoffMs);
      }
    };

    monitorTimeout = setTimeout(runHealthCheck, 5000);

    return () => {
      cancelled = true;
      if (monitorTimeout) clearTimeout(monitorTimeout);
      if (sseSource) {
        try {
          sseSource.close();
        } catch {
          // ignore
        }
      }
    };
  }, [authUser?.sessionId]);

  const loadAuthenticatedWorkspace = async (verifiedSession: AuthenticatedEmployee) => {
    setConnectionState('SYNCHRONIZING');
    await loadMyPermissions(verifiedSession);
    const [companies, appSettings] = await Promise.all([
      api.getCompanies(),
      api.getAppSettings().catch(() => null),
      checkSystemStatus(),
    ]);

    if (appSettings && Object.prototype.hasOwnProperty.call(appSettings, 'software_icon')) {
      const iconVal = appSettings.software_icon || null;
      setSoftwareIcon(iconVal);
      const electronAPI = (window as any)?.electronAPI;
      if (iconVal && electronAPI?.setSoftwareIcon) {
        electronAPI.setSoftwareIcon(iconVal).catch(() => {});
      }
    }

    if (companies.length > 0) {
      const restoredCompId = sessionStorage.getItem('eim_restore_active_company_id');
      if (restoredCompId) {
        sessionStorage.removeItem('eim_restore_active_company_id');
      }
      const defaultComp =
        (restoredCompId ? companies.find((c) => c.id === restoredCompId) : null) ||
        companies.find((c) => c.is_default) ||
        companies[0];
      setActiveCompany(defaultComp);

      const branches = await api.getBranches(defaultComp.id).catch(() => []);
      const defaultBranch = branches.find((b) => b.is_default) || branches[0];
      setActiveBranch(defaultBranch || null);
      setHasEnteredCompany(true);
      setIsCompanyModalOpen(false);
    } else if (!verifiedSession.isAdmin && !verifiedSession.isCentralHost) {
      setActiveCompany(null);
      setActiveBranch(null);
      setHasEnteredCompany(false);
      setIsCompanyModalOpen(false);
    } else {
      setActiveCompany(null);
      setActiveBranch(null);
      setHasEnteredCompany(false);
      setIsCompanyModalOpen(true);
    }
    await api.ackSync().catch(() => {});
    setConnectionState('SYNCHRONIZED');
  };

  const bootstrap = async () => {
    try {
      await initDeviceIdentity();
      const hostIp = localStorage.getItem('eim_lan_host_ip') || '';
      if (hostIp) setSavedServerIp(hostIp);

      const token = getAuthToken();
      if (!token) {
        setAuthUser(null);
        setInitializing(false);
        return;
      }

      const meRes = await api.getMe();
      if (!meRes?.session) {
        clearAuthSession();
        setAuthUser(null);
        setInitializing(false);
        return;
      }

      setAuthUser(meRes.session);
      await loadAuthenticatedWorkspace(meRes.session);
    } catch (err) {
      console.error('Bootstrap error:', err);
      clearAuthSession();
      setAuthUser(null);
    } finally {
      setInitializing(false);
    }
  };

  const handleLoginSuccess = async (session: AuthenticatedEmployee) => {
    setAuthError(null);
    setAuthUser(session);
    setInitializing(true);
    try {
      await loadAuthenticatedWorkspace(session);
    } finally {
      setInitializing(false);
    }
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    clearAuthSession();
    setAuthUser(null);
    setAuthError(null);
    setActiveCompany(null);
    setActiveBranch(null);
    setHasEnteredCompany(false);
    setIsCompanyModalOpen(false);
    setIsConfigModalOpen(false);
    setConnectionState('CONNECTING');
  };

  const handleSelectCompanyBranch = (company: Company | null, branch?: Branch | null) => {
    setActiveCompany(company);
    setActiveBranch(branch || null);
    if (company) {
      setHasEnteredCompany(true);
    }
  };

  const toggleTheme = () => {
    setIsDarkMode((prev) => {
      const next = !prev;
      if (next) {
        document.documentElement.classList.add('dark');
      } else {
        document.documentElement.classList.remove('dark');
      }
      return next;
    });
  };

  useEffect(() => {
    const electronAPI = (window as any)?.electronAPI;
    if (electronAPI?.setTitleBarTheme) {
      electronAPI.setTitleBarTheme(isDarkMode).catch(() => {});
    }
  }, [isDarkMode]);

  if (initializing) {
    return (
      <div className="h-screen w-screen flex flex-col items-center justify-center bg-slate-900 text-white select-none">
        {softwareIcon ? (
          <img
            src={softwareIcon}
            alt="Software Icon"
            className="w-12 h-12 rounded-xl object-cover shadow-lg mb-4"
          />
        ) : (
          <div className="w-12 h-12 rounded-xl bg-brand-600 flex items-center justify-center font-bold text-2xl shadow-lg mb-4">
            Σ
          </div>
        )}
        <div className="text-lg font-bold">Enterprise Management</div>
        <div className="flex items-center text-xs text-slate-400 mt-2 space-x-2">
          <RefreshCw className="w-4 h-4 animate-spin text-brand-400" />
          <span>Starting local database & engine...</span>
        </div>
      </div>
    );
  }

  if (!authUser) {
    return <LoginScreen onLoginSuccess={handleLoginSuccess} initialError={authError} />;
  }

  return (
    <div className={`h-screen w-screen flex flex-col overflow-hidden bg-slate-50 dark:bg-slate-950 text-black dark:text-slate-100 ${isDarkMode ? 'dark' : ''}`}>
      {/* Strict Online Policy Blocking Overlay when Host or Database Connection is Lost */}
      {(connectionState === 'CONNECTION_LOST' ||
        connectionState === 'HOST_UNAVAILABLE' ||
        connectionState === 'SERVER_UNAVAILABLE' ||
        connectionState === 'DATABASE_UNAVAILABLE' ||
        connectionState === 'VPN_REQUIRED' ||
        connectionState === 'RECONNECTING') && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-slate-900 border-2 border-rose-500 rounded-2xl p-6 max-w-md w-full shadow-2xl text-center space-y-4">
            <div className="w-12 h-12 rounded-full bg-rose-100 dark:bg-rose-950 text-rose-600 flex items-center justify-center mx-auto">
              <WifiOff className="w-6 h-6" />
            </div>
            <h2 className="text-base font-bold text-black dark:text-slate-100">
              {connectionState === 'DATABASE_UNAVAILABLE'
                ? 'Central Database Temporarily Unavailable'
                : connectionState === 'VPN_REQUIRED'
                ? 'Private VPN Connection Required'
                : 'Central Host Connection Lost'}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {connectionState === 'DATABASE_UNAVAILABLE'
                ? 'The Host API is reachable, but the central database is temporarily unavailable. Unsaved inputs remain on screen while waiting for recovery.'
                : 'Strict Online Policy is active. Business operations are locked until the connection to the Central Host Server is restored and your session is revalidated.'}
            </p>
            <div className="inline-flex items-center space-x-2 text-xs font-semibold text-amber-700 dark:text-amber-300">
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              <span>Attempting automatic reconnection...</span>
            </div>
            <div className="pt-2">
              <button
                type="button"
                onClick={handleLogout}
                className="px-4 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Return to Login Screen
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Top Navbar */}
      <Navbar
        company={activeCompany}
        branch={activeBranch}
        softwareIcon={softwareIcon}
        onOpenCompanyModal={() => setIsCompanyModalOpen(true)}
        onOpenConfigModal={() => (activeCompany ? setIsConfigModalOpen(true) : setIsCompanyModalOpen(true))}
        onQuickNewInvoice={() => (activeCompany ? setIsQuickInvoiceOpen(true) : setIsCompanyModalOpen(true))}
        onQuickNewQuotation={() => (activeCompany ? setIsQuickQuotationOpen(true) : setIsCompanyModalOpen(true))}
        onQuickNewCustomer={() => (activeCompany ? setIsQuickCustomerOpen(true) : setIsCompanyModalOpen(true))}
        onNavigate={(tab) => {
          if (!allowedMenus || allowedMenus.includes(tab)) setActiveTab(tab);
        }}
        isDarkMode={isDarkMode}
        onToggleTheme={toggleTheme}
        allowedMenus={allowedMenus}
        canOpenSettings={canOpenSettings}
        hasEnteredCompany={hasEnteredCompany && !isCompanyModalOpen}
        savedServerIp={savedServerIp}
        authUser={authUser}
        connectionState={connectionState}
        onLogout={handleLogout}
      />

      {/* Top Critical Status Banners */}
      {dbMode?.type === 'postgres' && !dbMode?.connected && (
        <div className="bg-amber-500 text-black px-4 py-2 text-xs font-bold flex items-center justify-between shadow-sm z-50">
          <div className="flex items-center space-x-2">
            <span>Local LAN PostgreSQL Server Unreachable. The software can automatically fall back to SQLite WAL mode to continue working offline.</span>
          </div>
          <button
            onClick={() => api.switchDatabaseMode({ type: 'sqlite' }).then(checkSystemStatus)}
            className="border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-black dark:text-slate-200 px-3 py-1 rounded text-xs font-semibold ml-4 shadow-xs"
          >
            Auto-Switch to SQLite
          </button>
        </div>
      )}

      {/* Main Container: Sidebar + View Content */}
      <div className="flex flex-1 overflow-hidden">
        <Sidebar
          activeTab={activeTab}
          onSelectTab={(tab) => {
            if (
              !allowedMenus ||
              allowedMenus.includes(tab) ||
              (tab === 'activity' && isOwnerOrHost)
            ) {
              setActiveTab(tab);
            }
          }}
          onOpenSettings={() => setIsConfigModalOpen(true)}
          allowedMenus={allowedMenus}
          canOpenSettings={canOpenSettings}
          isOwnerOrHost={isOwnerOrHost}
        />

        <main className="flex-1 overflow-y-auto bg-slate-50 dark:bg-slate-950">
          {!activeCompany ? (
            activeTab === 'backup_restore' ? (
              <BackupRestoreView />
            ) : savedServerIp ? (
              <div className="h-full w-full flex flex-col items-center justify-center p-8 text-center">
                <h2 className="text-xl font-bold text-black dark:text-slate-100">
                  Connecting to Server at {savedServerIp}...
                </h2>
                <p className="text-sm text-black dark:text-slate-400 max-w-md mt-2">
                  Staff Mode is active. Your computer is automatically connecting to the Main Office Server. Invoices and business data will open as soon as the connection is ready.
                </p>
                <div className="mt-5 flex items-center space-x-3">
                  <button
                    type="button"
                    onClick={() => syncLiveLanData()}
                    className="inline-flex items-center space-x-2 px-4 py-2 border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-black dark:text-slate-200 rounded-lg text-xs font-semibold shadow-xs transition-colors cursor-pointer"
                  >
                    <span>Retry Connection</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsConfigModalOpen(true)}
                    className="text-xs text-black hover:text-black dark:hover:text-slate-300 underline cursor-pointer"
                  >
                    Change Server IP
                  </button>
                </div>
              </div>
            ) : (
              <div className="h-full w-full flex flex-col items-center justify-center p-8 text-center">
                <h2 className="text-xl font-bold text-black dark:text-slate-100">No Business Profile Selected</h2>
                <p className="text-sm text-black dark:text-slate-400 max-w-md mt-2">
                  Create your company profile to start managing GST invoices, quotations, purchases, warehouses, payments, and print templates.
                </p>
                <button
                  type="button"
                  onClick={() => setIsCompanyModalOpen(true)}
                  className="mt-5 inline-flex items-center space-x-2 px-5 py-2.5 border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-black dark:text-slate-200 rounded-lg text-sm font-semibold shadow-xs transition-colors"
                >
                  <span>Create or Select Company Profile</span>
                </button>
              </div>
            )
          ) : (
            <>
              {activeTab === 'dashboard' && (
                <DashboardView key={`dashboard-${activeCompany.id}`} companyId={activeCompany.id} onNavigate={(tab) => setActiveTab(tab)} />
              )}
              {activeTab === 'activity' && isOwnerOrHost && (
                <ActivityView key={`activity-${activeCompany.id}`} companyId={activeCompany.id} />
              )}
              {activeTab === 'invoices' && (
                <InvoicesView
                  key={`invoices-sales-${activeCompany.id}`}
                  companyId={activeCompany.id}
                  mode="sales"
                  initialEditInvoice={pendingEditInvoice}
                  onClearInitialEditInvoice={() => setPendingEditInvoice(null)}
                  isOwnerOrHost={isOwnerOrHost}
                />
              )}
              {activeTab === 'invoices_other' && (
                <InvoicesView key={`invoices-other-${activeCompany.id}`} companyId={activeCompany.id} mode="other" isOwnerOrHost={isOwnerOrHost} />
              )}
              {activeTab === 'quotations' && (
                <QuotationsView
                  key={`quotations-${activeCompany.id}`}
                  companyId={activeCompany.id}
                  onNavigateToInvoice={(convertedInv) => {
                    setPendingEditInvoice(convertedInv || null);
                    setActiveTab('invoices');
                  }}
                  isOwnerOrHost={isOwnerOrHost}
                />
              )}
              {activeTab === 'customers' && (
                <CustomersView key={`customers-${activeCompany.id}`} companyId={activeCompany.id} />
              )}
              {activeTab === 'suppliers' && (
                <SuppliersView key={`suppliers-${activeCompany.id}`} companyId={activeCompany.id} />
              )}
              {activeTab === 'products' && (
                <ProductsView key={`products-${activeCompany.id}`} companyId={activeCompany.id} />
              )}
              {activeTab === 'purchases' && (
                <PurchasesView key={`purchases-${activeCompany.id}`} companyId={activeCompany.id} />
              )}
              {activeTab === 'inventory' && (
                <InventoryView key={`inventory-${activeCompany.id}`} companyId={activeCompany.id} />
              )}
              {activeTab === 'payments' && (
                <PaymentsView key={`payments-${activeCompany.id}`} companyId={activeCompany.id} />
              )}
              {activeTab === 'letterheads' && (
                <LetterheadsView key={`letterheads-${activeCompany.id}`} companyId={activeCompany.id} />
              )}
              {activeTab === 'reports' && (
                <ReportsView key={`reports-${activeCompany.id}`} companyId={activeCompany.id} />
              )}
              {activeTab === 'employees' && isOwnerOrHost && (
                <EmployeeManagementView />
              )}
              {activeTab === 'work_summary' && (
                <WorkSummaryView key={`work_summary-${activeCompany.id}`} companyId={activeCompany.id} />
              )}
              {activeTab === 'import_export' && (
                <ImportExportView key={`import_export-${activeCompany.id}`} companyId={activeCompany.id} />
              )}
              {activeTab === 'backup_restore' && (
                <BackupRestoreView key={`backup_restore-${activeCompany.id}`} companyId={activeCompany.id} companyName={activeCompany.name} />
              )}
            </>
          )}
        </main>
      </div>

      {/* Company Selection / Creation Modal */}
      {isCompanyModalOpen && (
        <CompanyBranchModal
          isOpen={isCompanyModalOpen}
          onClose={() => setIsCompanyModalOpen(false)}
          onSelect={handleSelectCompanyBranch}
          currentCompanyId={activeCompany?.id}
        />
      )}

      {/* System & Company Configuration Modal */}
      <ConfigurationModal
        isOpen={isConfigModalOpen}
        onClose={() => setIsConfigModalOpen(false)}
        companyId={activeCompany?.id}
        isAdmin={isOwnerOrHost}
        isCentralHost={Boolean(authUser?.isCentralHost)}
        canEditSettings={Boolean(
          authUser?.isCentralHost || authUser?.isAdmin || authUser?.permissions?.settings?.edit
        )}
        authUser={authUser}
        onOpenCompanyModal={() => {
          setIsConfigModalOpen(false);
          setIsCompanyModalOpen(true);
        }}
      />

      {/* Quick Create Sales Invoice Modal (opens directly from Navbar without leaving current menu) */}
      {activeCompany && isQuickInvoiceOpen && (
        <InvoicesView
          companyId={activeCompany.id}
          mode="sales"
          modalOnly
          onCloseModal={() => setIsQuickInvoiceOpen(false)}
          onInvoiceCreated={() => {
            setIsQuickInvoiceOpen(false);
            setActiveTab('invoices');
          }}
        />
      )}

      {/* Quick Create Quotation Modal (opens directly from Navbar without leaving current menu) */}
      {activeCompany && isQuickQuotationOpen && (
        <QuotationsView
          companyId={activeCompany.id}
          modalOnly
          onCloseModal={() => setIsQuickQuotationOpen(false)}
          onQuotationCreated={() => {
            setIsQuickQuotationOpen(false);
            setActiveTab('quotations');
          }}
        />
      )}

      {/* Quick Create Customer Modal (opens directly from Navbar) */}
      {activeCompany && isQuickCustomerOpen && (
        <QuickAddCustomerModal
          isOpen={isQuickCustomerOpen}
          companyId={activeCompany.id}
          onClose={() => setIsQuickCustomerOpen(false)}
          onCustomerCreated={() => {
            setIsQuickCustomerOpen(false);
            setActiveTab('customers');
          }}
        />
      )}
    </div>
  );
};
