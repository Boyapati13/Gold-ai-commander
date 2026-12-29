import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, Calculator, Menu, RefreshCw } from 'lucide-react';
import Sidebar from './components/Sidebar';
import { BrandMark, MobileNavigation, NAV_ITEMS } from './components/WorkspaceNavigation';
import SignalsView from './components/SignalsView';
import BacktesterView from './components/BacktesterView';
import OverviewView from './components/OverviewView';
import MarketFeedView from './components/MarketFeedView';
import RiskJournalView from './components/RiskJournalView';
import PWAInstallButton from './components/PWAInstallButton';
import OfflineIndicator from './components/OfflineIndicator';
import AppUpdateBanner from './components/AppUpdateBanner';
import { useAppUpdater } from './hooks/useAppUpdater';
import { useCloudSync } from './hooks/useCloudSync';
import { useNotificationCenter } from './hooks/useNotificationCenter';
import NotificationCenter from './components/NotificationCenter';
import {
  AssetSymbol,
  CalculatorPrefill,
  NavSection,
} from './types';

const App: React.FC = () => {
  const [activeSection, setActiveSection] = useState<NavSection>('SIGNALS');
  const [activeAsset] = useState<AssetSymbol>('XAUUSD');
  const [calculatorPrefill, setCalculatorPrefill] = useState<CalculatorPrefill | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const updater = useAppUpdater();
  const cloud = useCloudSync();
  const notifications = useNotificationCenter();

  const openTradeCount = cloud.trades.filter((t) => t.status === 'OPEN').length;

  const mainRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const selectSection = (section: NavSection) => {
    setActiveSection(section);
    setMobileMenuOpen(false);
  };
  useEffect(() => { mainRef.current?.scrollTo({ top: 0 }); }, [activeSection]);
  const closeMenu = useCallback(() => {
    setMobileMenuOpen(false);
    menuButtonRef.current?.focus();
  }, []);
  const page = NAV_ITEMS.find(item => item.id === activeSection)!;
  const hasUpdate = updater.swNeedRefresh || updater.webVersionChanged || updater.apkUpdateAvailable;

  return (
    <div className="app-shell flex w-full overflow-hidden bg-canvas text-slate-100">
      <Sidebar
        activeSection={activeSection}
        onSelectSection={selectSection}
        openTradeCount={openTradeCount}
        alertCount={notifications.unread}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={closeMenu}
        updater={updater}
        cloudSync={cloud}
      />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="app-header shrink-0 border-b border-white/[0.08] bg-[#0f141a]">
          <div className="flex min-h-[64px] items-center justify-between gap-2 px-4 sm:px-6 lg:px-8">
            <div className="flex min-w-0 items-center gap-3">
              <div className="lg:hidden"><BrandMark /></div>
              <div className="min-w-0">
                <div className="truncate text-[11px] font-medium text-slate-400 lg:hidden">Aurum Gold Desk</div>
                <div className="truncate font-display text-base font-bold tracking-tight sm:text-lg">{page.label}</div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className={`${activeSection === 'TV_RESEARCH' ? 'hidden' : 'hidden sm:flex'} items-center gap-2 rounded-full border border-amber-400/20 bg-amber-400/[0.06] px-3 py-1.5 text-xs font-medium text-amber-200`}>
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400" /> Delayed research
              </span>
              <button type="button" onClick={updater.swNeedRefresh || updater.webVersionChanged ? updater.applyWebUpdate : updater.checkNow}
                disabled={updater.checking} aria-label={hasUpdate ? 'App update ready' : 'Check for app updates'}
                title={hasUpdate ? 'Update ready' : 'Check for updates'}
                className={`relative flex h-10 items-center justify-center gap-2 rounded-lg border px-3 text-xs font-semibold disabled:opacity-50 ${hasUpdate ? 'border-gold-500/45 bg-gold-500/15 text-gold-300' : 'border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.07]'}`}>
                <RefreshCw className={`h-4 w-4 ${updater.checking ? 'animate-spin' : ''}`} />
                <span className="hidden xl:inline">{hasUpdate ? 'Update ready' : 'Updates'}</span>
                {hasUpdate && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-gold-400" />}
              </button>
              <button type="button" onClick={notifications.openInbox} aria-label={`Notifications (${notifications.unread} unread)`} className="notification-bell relative flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-slate-200 hover:text-gold-300">
                <Bell className="h-[19px] w-[19px]"/>
                {notifications.unread>0&&<span className="bell-count">{notifications.unread>99?'99+':notifications.unread}</span>}
              </button>
              <div className="hidden lg:block"><PWAInstallButton variant="header" /></div>
              {activeSection === 'SIGNALS' && (
                <button onClick={() => selectSection('RISK')} className="hidden h-10 items-center gap-2 rounded-lg bg-gold-500 px-4 text-xs font-bold text-canvas hover:bg-gold-400 lg:flex">
                  <Calculator className="h-4 w-4" /> Risk calculator
                </button>
              )}
              <button ref={menuButtonRef} onClick={() => setMobileMenuOpen(true)} aria-label="Open account and settings menu" aria-expanded={mobileMenuOpen}
                className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] text-slate-300 lg:hidden">
                <Menu className="h-5 w-5" />
              </button>
            </div>
          </div>
        </header>

        <main ref={mainRef} className="app-content min-h-0 flex-1 overflow-y-auto overflow-x-hidden bg-canvas">
          <AppUpdateBanner updater={updater} />
          <div className={activeSection === 'SIGNALS' ? '' : 'hidden'}>
            <SignalsView
              visible={activeSection === 'SIGNALS'}
              notifications={notifications}
              onOpenFeed={() => selectSection('TV_RESEARCH')}
              alertLog={cloud.alertLog}
              onRecordAlert={cloud.recordAlert}
              onClearAlertLog={cloud.clearAlertLog}
              onOpenChart={() => selectSection('OVERVIEW')}
              settings={cloud.settings}
              onUpdateSettings={cloud.updateSettings}
              onAddTrade={cloud.addTrade}
            />
          </div>

          {activeSection === 'OVERVIEW' && <OverviewView />}

          {activeSection === 'BACKTEST' && <BacktesterView />}

          {activeSection === 'TV_RESEARCH' && <MarketFeedView profile={cloud.authReady?(cloud.user?'account:'+cloud.user.uid:'guest'):null} />}

          {activeSection === 'RISK' && (
            <RiskJournalView
              activeAsset={activeAsset}
              trades={cloud.trades}
              settings={cloud.settings}
              onUpdateSettings={cloud.updateSettings}
              onAddTrade={cloud.addTrade}
              onUpdateTrade={cloud.updateTrade}
              onDeleteTrade={cloud.deleteTrade}
              prefill={calculatorPrefill}
              onConsumePrefill={() => setCalculatorPrefill(null)}
            />
          )}
        </main>
        <MobileNavigation activeSection={activeSection} onSelect={selectSection} />
      </div>
      <OfflineIndicator />
      <NotificationCenter center={notifications} soundEnabled={cloud.settings.alertsEnabled} newsEnabled={cloud.settings.newsAlertsEnabled}
        onSound={v=>cloud.updateSettings({alertsEnabled:v})} onNews={v=>cloud.updateSettings({newsAlertsEnabled:v})}/>
    </div>
  );
};

export default App;

