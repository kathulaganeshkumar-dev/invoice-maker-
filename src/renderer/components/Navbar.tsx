// src/renderer/components/Navbar.tsx - Desktop Top Navigation Bar
import React, { useState, useEffect } from 'react';
import { Company, Branch } from '../../shared/types';
import {
  Building2,
  GitBranch,
  Settings,
  PlusCircle,
  FilePlus,
  Users,
  UserPlus,
  Moon,
  Sun,
  Calendar,
  X,
  CheckCircle2,
  Sparkles,
  ArrowRight,
  Info,
} from 'lucide-react';
import { getIndianFinancialYear } from '../../server/services/numberingService';
import { NotificationsBell } from './NotificationsBell';
import { ModalPortal } from './ModalPortal';

interface Props {
  company: Company | null;
  branch: Branch | null;
  softwareIcon?: string | null;
  onOpenCompanyModal: () => void;
  onOpenConfigModal: () => void;
  onQuickNewInvoice: () => void;
  onQuickNewQuotation: () => void;
  onQuickNewCustomer?: () => void;
  onNavigate: (tab: string) => void;
  isDarkMode: boolean;
  onToggleTheme: () => void;
  allowedMenus?: string[] | null;
  canOpenSettings?: boolean;
  hasEnteredCompany?: boolean;
  savedServerIp?: string;
}

export const Navbar: React.FC<Props> = ({
  company,
  branch,
  softwareIcon,
  onOpenCompanyModal,
  onOpenConfigModal,
  onQuickNewInvoice,
  onQuickNewQuotation,
  onQuickNewCustomer,
  onNavigate,
  isDarkMode,
  onToggleTheme,
  allowedMenus,
  canOpenSettings = true,
  hasEnteredCompany = false,
  savedServerIp,
}) => {
  const [liveFy, setLiveFy] = useState<string>(() => getIndianFinancialYear());
  const [isMaximized, setIsMaximized] = useState<boolean>(false);
  const [hasOpenModal, setHasOpenModal] = useState<boolean>(false);

  const electronAPI = typeof window !== 'undefined' ? (window as any).electronAPI : undefined;
  const isElectron = Boolean(electronAPI);
  const hasWindowControls = Boolean(electronAPI?.windowMinimize && electronAPI?.platform === 'win32');

  useEffect(() => {
    // Keep liveFy in sync with system clock across day/year boundaries
    const interval = setInterval(() => {
      const next = getIndianFinancialYear();
      setLiveFy((prev) => (prev !== next ? next : prev));
    }, 60000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!hasWindowControls) return;
    let unsub: (() => void) | undefined;
    electronAPI.windowIsMaximized?.().then((val: boolean) => setIsMaximized(Boolean(val))).catch(() => {});
    if (electronAPI.onWindowMaximizedChange) {
      unsub = electronAPI.onWindowMaximizedChange((val: boolean) => setIsMaximized(Boolean(val)));
    }
    return () => {
      if (unsub) unsub();
    };
  }, [hasWindowControls]);

  useEffect(() => {
    if (!hasWindowControls || typeof document === 'undefined') return;
    const checkModals = () => {
      const overlays = document.querySelectorAll('.fixed.inset-0');
      setHasOpenModal(overlays.length > 0);
    };
    checkModals();
    const observer = new MutationObserver(checkModals);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, [hasWindowControls]);

  const canAccess = (menuId: string) => !allowedMenus || allowedMenus.length === 0 || allowedMenus.includes(menuId);

  return (
    <>
    <header
      className={`h-14 bg-white dark:bg-slate-900 flex items-center justify-between select-none z-20 ${
        hasWindowControls ? 'pl-4 pr-0 app-drag-region' : isElectron ? 'px-4 app-drag-region' : 'px-4'
      }`}
    >
      {/* Left: Brand logo & Active Business Selector */}
      <div className="flex items-center space-x-3">
        <div className="flex items-center space-x-2 text-black dark:text-white font-extrabold text-base tracking-tight">
          <div className="w-8 h-8 rounded-lg bg-brand-600 flex items-center justify-center text-white shadow-sm font-bold text-lg shrink-0">
            Σ
          </div>
          <span className="hidden sm:inline">Enterprise Management</span>
        </div>

        {/* Business Selector Pill matching user workflow */}
        <button
          type="button"
          onClick={onOpenCompanyModal}
          className="flex items-center space-x-2 px-3 py-1 bg-slate-100 hover:bg-slate-200/80 dark:bg-slate-800 dark:hover:bg-slate-700 rounded-lg text-xs font-semibold text-black dark:text-slate-100 transition-colors border border-slate-200 dark:border-slate-700 cursor-pointer"
          title="Click to switch Company or Branch"
        >
          <span className="max-w-[140px] truncate">{company?.name || 'Select Business'}</span>
          {branch && (
            <>
              <span className="text-black">•</span>
              <span className="text-black dark:text-slate-400 max-w-[100px] truncate">{branch.name}</span>
            </>
          )}
        </button>

        {/* Financial Year Badge (Automatic) */}
        <div
          className="inline-flex items-center px-1.5 py-1 text-black dark:text-slate-200 text-[11px] font-mono font-bold"
          title="Indian Financial Year (Automatically assigned and advances every 01 April)"
        >
          <span>FY {liveFy}</span>
        </div>

        {/* Saved Server IP Badge in Staff Mode */}
        {savedServerIp && (
          <div
            className="hidden md:inline-flex items-center space-x-1.5 px-1.5 py-1 text-black dark:text-emerald-400 text-[11px] font-mono font-semibold"
            title={`Connected to Main Office Server: ${savedServerIp} (Auto-connected)`}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            <span>Server: {savedServerIp}</span>
          </div>
        )}
      </div>

      {/* Right: Quick Actions, Theme, Status */}
      <div className="flex items-center space-x-2.5">
        {canAccess('invoices') && (
          <button
            type="button"
            onClick={onQuickNewInvoice}
            className="inline-flex items-center space-x-1.5 px-3 py-1 bg-slate-100 hover:bg-slate-200 text-black dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 rounded-md text-xs font-semibold transition-all"
            title="Create New Invoice"
          >
            <span>New Invoice</span>
          </button>
        )}

        {canAccess('quotations') && (
          <button
            type="button"
            onClick={onQuickNewQuotation}
            className="inline-flex items-center space-x-1.5 px-3 py-1 bg-slate-100 hover:bg-slate-200 text-black dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 rounded-md text-xs font-semibold transition-all"
            title="Create New Quotation"
          >
            <span className="hidden md:inline">New Quotation</span>
          </button>
        )}

        {canAccess('customers') && (
          <button
            type="button"
            onClick={onQuickNewCustomer || (() => onNavigate('customers'))}
            className="inline-flex items-center space-x-1.5 px-3 py-1 bg-slate-100 hover:bg-slate-200 text-black dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 rounded-md text-xs font-semibold transition-all"
            title="Create New Customer"
          >
            <span className="hidden md:inline">New Customer</span>
          </button>
        )}

        {/* Notifications Bell */}
        <NotificationsBell
          companyId={company?.id}
          onNavigate={onNavigate}
          hasEnteredCompany={hasEnteredCompany}
        />

        {/* Dark/Light toggle */}
        <button
          type="button"
          onClick={onToggleTheme}
          className="p-1.5 text-black hover:text-black dark:text-slate-400 dark:hover:text-slate-200 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          title="Toggle Dark/Light Mode"
        >
          {isDarkMode ? <Sun className="w-4 h-4 text-black" /> : <Moon className="w-4 h-4" />}
        </button>

        {/* Configuration Modal Trigger - Always accessible so staff can configure network or switch to Standalone mode */}
        <button
          type="button"
          onClick={onOpenConfigModal}
          className="p-1.5 text-black hover:text-black dark:text-slate-400 dark:hover:text-slate-200 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          title="Settings & Preferences (Network, Deployment, Configuration)"
        >
          <Settings className="w-4 h-4" />
        </button>

        {/* Custom Desktop Window Controls (hidden automatically whenever any modal/window is open) */}
        {hasWindowControls && (
          <div
            className={`h-14 flex items-center shrink-0 ml-2 no-drag transition-opacity duration-150 ${
              hasOpenModal ? 'opacity-0 pointer-events-none' : 'opacity-100'
            }`}
            aria-hidden={hasOpenModal}
          >
            <button
              type="button"
              onClick={() => electronAPI.windowMinimize?.()}
              className="w-[46px] h-full flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-200/80 dark:hover:bg-slate-800 transition-colors"
              title="Minimize"
              aria-label="Minimize window"
            >
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                <path d="M1 5H9" stroke="currentColor" strokeWidth="1.2" />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => electronAPI.windowMaximize?.().then((val: boolean) => setIsMaximized(Boolean(val))).catch(() => {})}
              className="w-[46px] h-full flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-200/80 dark:hover:bg-slate-800 transition-colors"
              title={isMaximized ? 'Restore Down' : 'Maximize'}
              aria-label={isMaximized ? 'Restore window' : 'Maximize window'}
            >
              {isMaximized ? (
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                  <path d="M3 1.5H8.5V7M1.5 3H7V8.5H1.5V3Z" stroke="currentColor" strokeWidth="1.1" />
                </svg>
              ) : (
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                  <rect x="1.5" y="1.5" width="7" height="7" stroke="currentColor" strokeWidth="1.1" />
                </svg>
              )}
            </button>
            <button
              type="button"
              onClick={() => electronAPI.windowClose?.()}
              className="w-[46px] h-full flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-[#e81123] hover:text-white transition-colors"
              title="Close"
              aria-label="Close window"
            >
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                <path d="M1.5 1.5L8.5 8.5M8.5 1.5L1.5 8.5" stroke="currentColor" strokeWidth="1.2" />
              </svg>
            </button>
          </div>
        )}
      </div>
    </header>

  </>
  );
};
