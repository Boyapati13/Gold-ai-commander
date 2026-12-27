import React, { useCallback, useEffect, useState } from 'react';
import { Activity, Calculator, Menu, RefreshCw } from 'lucide-react';
import Sidebar from './components/Sidebar';
import SignalsView from './components/SignalsView';
import BacktesterView from './components/BacktesterView';
import OverviewView from './components/OverviewView';
import RiskJournalView from './components/RiskJournalView';
import PWAInstallButton from './components/PWAInstallButton';
import OfflineIndicator from './components/OfflineIndicator';
import AppUpdateBanner from './components/AppUpdateBanner';
import { useAppUpdater } from './hooks/useAppUpdater';
import {
  AssetSymbol,
  CalculatorPrefill,
  JournalTrade,
  LiveSignal,
  NavSection,
  SignalAlertEntry,
} from './types';

const STORAGE_KEYS = {
  trades: 'aurum_gold_trades_v1',
  alerts: 'aurum_gold_signal_alerts_v1',
};

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

const SECTION_TITLES: Record<NavSection, string> = {
  SIGNALS: 'Live Signals',
  OVERVIEW: 'Chart',
  BACKTEST: 'Backtester',
  RISK: 'Risk & Journal',
};

const App: React.FC = () => {
  const [activeSection, setActiveSection] = useState<NavSection>('SIGNALS');
  const [activeAsset] = useState<AssetSymbol>('XAUUSD');
  const [trades, setTrades] = useState<JournalTrade[]>(() =>
    readStorage<JournalTrade[]>(STORAGE_KEYS.trades, [])
  );
  const [alertLog, setAlertLog] = useState<SignalAlertEntry[]>(() =>
    readStorage<SignalAlertEntry[]>(STORAGE_KEYS.alerts, [])
  );
  const [calculatorPrefill, setCalculatorPrefill] = useState<CalculatorPrefill | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const updater = useAppUpdater();

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.trades, JSON.stringify(trades));
    } catch {
      // ignore
    }
  }, [trades]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.alerts, JSON.stringify(alertLog.slice(0, 50)));
    } catch {
      // ignore
    }
  }, [alertLog]);

  const handleRecordAlert = useCallback((entry: SignalAlertEntry) => {
    setAlertLog((prev) => prev.some(a => a.id === entry.id) ? prev : [entry, ...prev].slice(0, 50));
  }, []);

  const handleSendSignalToCalculator = (signal: LiveSignal) => {
    setCalculatorPrefill({
      asset: 'XAUUSD',
      strategy: signal.matchedStrategy,
      direction: signal.direction,
      entryPrice: signal.levels.entry,
      stopLoss: signal.levels.stopLoss,
      takeProfit: signal.levels.tp2,
    });
    setActiveSection('RISK');
  };

  const openTradeCount = trades.filter((t) => t.status === 'OPEN').length;

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#0b0e12] text-slate-100">
      <Sidebar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        openTradeCount={openTradeCount}
        alertCount={alertLog.length}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        updater={updater}
      />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b border-white/[0.08] bg-[#0d1117] px-5 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation"
              className="rounded-lg p-2 text-slate-400 hover:bg-white/[0.06] hover:text-slate-100 lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="font-semibold text-slate-100 truncate">
                {SECTION_TITLES[activeSection]}
              </span>
              <span aria-hidden="true" className="hidden text-slate-600 sm:inline">
                /
              </span>
              <span className="hidden font-mono text-xs font-medium text-gold-400 sm:inline whitespace-nowrap">
                XAU/USD
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={
                updater.swNeedRefresh || updater.webVersionChanged
                  ? updater.applyWebUpdate
                  : updater.checkNow
              }
              disabled={updater.checking}
              aria-label="Check for app updates"
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 sm:px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                updater.swNeedRefresh || updater.webVersionChanged || updater.apkUpdateAvailable
                  ? 'border-gold-500/45 bg-gold-500/15 text-gold-300 hover:bg-gold-500/25'
                  : 'border-white/[0.12] bg-white/[0.04] text-slate-200 hover:border-gold-500/40 hover:text-gold-300'
              }`}
            >
              <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${updater.checking ? 'animate-spin' : ''}`} />
              <span className="sm:hidden">
                {updater.swNeedRefresh || updater.webVersionChanged || updater.apkUpdateAvailable
                  ? 'Update Ready'
                  : 'Update'}
              </span>
              <span className="hidden sm:inline">
                {updater.swNeedRefresh || updater.webVersionChanged || updater.apkUpdateAvailable
                  ? 'Update Ready'
                  : 'Check Updates'}
              </span>
            </button>
            <PWAInstallButton variant="header" />
            {activeSection === 'SIGNALS' ? (
              <button
                onClick={() => setActiveSection('RISK')}
                className="inline-flex items-center gap-2 rounded-lg bg-gold-500 px-3 sm:px-4 py-2 text-xs font-semibold text-[#0b0e12] transition-colors hover:bg-gold-400 whitespace-nowrap shrink-0"
              >
                <Calculator className="h-3.5 w-3.5" />
                Risk Calculator
              </button>
            ) : (
              <button
                onClick={() => setActiveSection('SIGNALS')}
                className="inline-flex items-center gap-2 rounded-lg bg-gold-500 px-3 sm:px-4 py-2 text-xs font-semibold text-[#0b0e12] transition-colors hover:bg-gold-400 whitespace-nowrap shrink-0"
              >
                <Activity className="h-3.5 w-3.5" />
                Live Signals
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 overflow-y-auto bg-[#0b0e12]">
          <AppUpdateBanner updater={updater} />
          <div className={activeSection === 'SIGNALS' ? '' : 'hidden'}>
            <SignalsView
              alertLog={alertLog}
              onRecordAlert={handleRecordAlert}
              onClearAlertLog={() => setAlertLog([])}
              onSendSignalToCalculator={handleSendSignalToCalculator}
              onOpenChart={() => setActiveSection('OVERVIEW')}
            />
          </div>

          {activeSection === 'OVERVIEW' && <OverviewView />}

          {activeSection === 'BACKTEST' && <BacktesterView />}

          {activeSection === 'RISK' && (
            <RiskJournalView
              activeAsset={activeAsset}
              trades={trades}
              onAddTrade={(trade) => setTrades((prev) => [trade, ...prev])}
              onUpdateTrade={(id, patch) =>
                setTrades((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)))
              }
              onDeleteTrade={(id) =>
                setTrades((prev) => prev.filter((t) => t.id !== id))
              }
              prefill={calculatorPrefill}
              onConsumePrefill={() => setCalculatorPrefill(null)}
            />
          )}
        </main>
      </div>
      <OfflineIndicator />
    </div>
  );
};

export default App;
