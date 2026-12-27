import React from 'react';
import { Activity, BarChart3, Calculator, FlaskConical, RefreshCw, X } from 'lucide-react';
import { NavSection } from '../types';
import { AppUpdaterState } from '../hooks/useAppUpdater';
import PWAInstallButton from './PWAInstallButton';

interface SidebarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  openTradeCount: number;
  alertCount: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  updater: AppUpdaterState;
}

const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'SIGNALS', label: 'Live Signals', description: 'Formula, news & levels', icon: Activity },
  { id: 'OVERVIEW', label: 'Chart', description: 'Gold, DXY & US10Y', icon: BarChart3 },
  { id: 'BACKTEST', label: 'Backtester', description: 'Historical edge proof', icon: FlaskConical },
  { id: 'RISK', label: 'Risk & Journal', description: 'Lot sizer & trade log', icon: Calculator },
];

const Sidebar: React.FC<SidebarProps> = ({
  activeSection,
  onSelectSection,
  openTradeCount,
  alertCount,
  mobileOpen,
  onCloseMobile,
  updater,
}) => {
  const handleNav = (id: NavSection) => {
    onSelectSection(id);
    onCloseMobile();
  };

  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/70 lg:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-60 shrink-0 flex-col border-r border-white/[0.08] bg-[#0d1117] transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-white/[0.08] px-5">
          <button
            onClick={() => handleNav('SIGNALS')}
            className="font-display text-base font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-500 rounded"
          >
            Aurum Gold Desk
          </button>
          <button
            onClick={onCloseMobile}
            aria-label="Close navigation"
            className="rounded-md p-1.5 text-slate-400 hover:bg-white/[0.06] hover:text-slate-100 lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            const meta =
              item.id === 'SIGNALS' && alertCount > 0
                ? `${alertCount}`
                : item.id === 'RISK' && openTradeCount > 0
                  ? `${openTradeCount}`
                  : undefined;

            return (
              <button
                key={item.id}
                onClick={() => handleNav(item.id)}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-500 ${
                  isActive
                    ? 'bg-white/[0.08] text-slate-50'
                    : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    isActive ? 'text-gold-400' : 'text-slate-500'
                  }`}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium">{item.label}</span>
                    {meta && (
                      <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
                        {meta}
                      </span>
                    )}
                  </div>
                  <div className="truncate text-xs text-slate-500">{item.description}</div>
                </div>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-white/[0.08] px-4 py-4 space-y-2.5">
          <div className="flex items-center justify-between px-1 text-xs">
            <span className="text-slate-500">Market</span>
            <span className="font-mono font-semibold text-gold-400">XAU/USD</span>
          </div>
          <div className="flex items-center justify-between px-1 text-[11px] text-slate-400">
            <span className="font-mono tabular-nums">
              v{updater.currentBuild.version} · {updater.isNativeApk ? 'APK' : 'OTA'}
            </span>
            <button
              type="button"
              onClick={updater.checkNow}
              disabled={updater.checking}
              className="inline-flex items-center gap-1 font-medium text-gold-400 hover:text-gold-300 disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`h-3 w-3 ${updater.checking ? 'animate-spin' : ''}`} />
              Check Updates
            </button>
          </div>
          {updater.statusNote && (
            <div className="px-1 text-[11px] text-slate-500 leading-snug">
              {updater.statusNote}
            </div>
          )}
          <PWAInstallButton variant="sidebar" />
        </div>
      </aside>
    </>
  );
};

export default Sidebar;
