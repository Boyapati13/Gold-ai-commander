import React, { useState } from 'react';
import { ArrowUpRight, ChartNoAxesCombined } from 'lucide-react';
import TradingViewWidget from './TradingViewWidget';
import { ChartSymbolId } from '../types';

const CHART_SYMBOLS: Array<{ id: ChartSymbolId; label: string; short: string }> = [
  { id: 'COMEX:GC1!', label: 'COMEX Gold · continuous futures', short: 'GC futures' },
  { id: 'OANDA:XAUUSD', label: 'Spot gold comparison · XAU/USD', short: 'XAU/USD' },
  { id: 'TVC:DXY', label: 'US Dollar · DXY', short: 'DXY' },
  { id: 'TVC:US10Y', label: 'US 10Y Yield', short: 'US10Y' },
  { id: 'OANDA:XAGUSD', label: 'Silver · XAG/USD', short: 'Silver' },
];

const TIMEFRAMES = [
  { label: '5m', value: '5' }, { label: '15m', value: '15' },
  { label: '1H', value: '60' }, { label: '4H', value: '240' },
  { label: '1D', value: 'D' }, { label: '1W', value: 'W' },
];

const OverviewView: React.FC = () => {
  const [chartSymbol, setChartSymbol] = useState<ChartSymbolId>('COMEX:GC1!');
  const [interval, setInterval] = useState<string>('240');
  const current = CHART_SYMBOLS.find(sym => sym.id === chartSymbol)!;

  return (
    <div className="mx-auto flex h-full w-full max-w-[1440px] min-w-0 flex-col gap-4 p-3 sm:p-6 lg:p-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium text-gold-300"><ChartNoAxesCombined className="h-4 w-4" /> Market charts</div>
          <h1 className="mt-1 font-display text-2xl font-bold tracking-tight sm:text-3xl">{current.label}</h1>
          <p className="mt-1 text-xs text-slate-400">TradingView display · Data entitlement and delay depend on the provider.</p>
        </div>
        <a href={'https://www.tradingview.com/chart/?symbol=' + encodeURIComponent(chartSymbol)} target="_blank" rel="noopener noreferrer"
          className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-white/10 bg-surface px-3 text-xs font-semibold text-slate-200 hover:bg-white/[0.05]">
          TradingView <ArrowUpRight className="h-4 w-4" />
        </a>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-surface p-2.5">
        <div className="grid w-full grid-cols-5 gap-1 sm:w-auto">
          {CHART_SYMBOLS.map(sym => (
            <button key={sym.id} onClick={() => setChartSymbol(sym.id)} aria-pressed={chartSymbol === sym.id}
              className={`min-h-10 rounded-lg px-1 text-[10px] font-semibold sm:px-3 sm:text-xs ${chartSymbol === sym.id ? 'bg-gold-500/15 text-gold-300 ring-1 ring-gold-500/30' : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-100'}`}>
              {sym.short}
            </button>
          ))}
        </div>
        <div aria-label="Chart timeframe" className="grid w-full grid-cols-6 gap-1 rounded-lg bg-canvas p-1 sm:w-auto">
          {TIMEFRAMES.map(tf => (
            <button key={tf.value} onClick={() => setInterval(tf.value)} aria-pressed={interval === tf.value}
              className={`min-h-9 rounded-md px-2 font-mono text-xs font-semibold ${interval === tf.value ? 'bg-white/10 text-slate-100' : 'text-slate-400 hover:text-slate-100'}`}>
              {tf.label}
            </button>
          ))}
        </div>
      </div>
      <div className="chart-workspace w-full flex-1">
        <TradingViewWidget symbol={chartSymbol} interval={interval} theme="dark" />
      </div>
      <p className="pb-2 text-[11px] leading-relaxed text-slate-400">External chart only · Not an authenticated execution feed for the research engine.</p>
    </div>
  );
};
export default OverviewView;
