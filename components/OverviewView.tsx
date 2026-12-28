import React, { useState } from 'react';
import TradingViewWidget from './TradingViewWidget';
import { ChartSymbolId } from '../types';

const CHART_SYMBOLS: Array<{ id: ChartSymbolId; label: string }> = [
  { id: 'COMEX:GC1!', label: 'COMEX Gold · continuous futures' },
  { id: 'OANDA:XAUUSD', label: 'Spot gold comparison · XAU/USD' },
  { id: 'TVC:DXY', label: 'US Dollar · DXY' },
  { id: 'TVC:US10Y', label: 'US 10Y Yield' },
  { id: 'OANDA:XAGUSD', label: 'Silver · XAG/USD' },
];

const TIMEFRAMES = [
  { label: '5m', value: '5' },
  { label: '15m', value: '15' },
  { label: '1H', value: '60' },
  { label: '4H', value: '240' },
  { label: '1D', value: 'D' },
  { label: '1W', value: 'W' },
];

const OverviewView: React.FC = () => {
  const [chartSymbol, setChartSymbol] = useState<ChartSymbolId>('COMEX:GC1!');
  const [interval, setInterval] = useState<string>('240');

  return (
    <div className="flex h-full flex-col gap-4 p-5 lg:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-white/[0.08] bg-[#11161d] p-1">
          {CHART_SYMBOLS.map((sym) => (
            <button
              key={sym.id}
              onClick={() => setChartSymbol(sym.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                chartSymbol === sym.id
                  ? 'bg-[#1c232e] text-gold-400'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              {sym.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#11161d] p-1">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf.value}
              onClick={() => setInterval(tf.value)}
              className={`rounded-md px-3 py-1.5 font-mono text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                interval === tf.value
                  ? 'bg-white/[0.1] text-slate-100'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              {tf.label}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-[480px] flex-1 w-full">
        <TradingViewWidget symbol={chartSymbol} interval={interval} theme="dark" />
      </div>
    </div>
  );
};

export default OverviewView;

