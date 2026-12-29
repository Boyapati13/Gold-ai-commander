import React, { useEffect, useMemo, useState } from 'react';
import { Check, Download, Plus, Trash2 } from 'lucide-react';
import {estimateSpotRisk, recordJournalExit} from '../research/spot-risk.js';
import NinjaTraderFuturesPanel from './NinjaTraderFuturesPanel';
import {
  AssetSymbol,
  CalculatorPrefill,
  JournalTrade,
  PersonalAccountSettings,
  TradeDirection,
  TradeStatus,
} from '../types';

const GOLD_STRATEGIES = [
  'Liquidity Sweep & Stop Hunt Reversal',
  'Order Block & Fair Value Gap Continuation',
  'EMA 20 / 50 / 200 Dynamic Pullback',
  'Gold 20-Bar Breakout + Mid-Bar 50% Limit',
  'Hybrid Box / Donchian + EMA200 + ADX',
  'Killzone Box 20/10 (07–18 UTC)',
  'Bollinger Band Squeeze & Outer-Band Mean Reversion',
  'VWAP Standard Deviation Reversion (±2σ / ±3σ)',
  'RSI Divergence at Key HTF Levels',
  'Multi-Timeframe S/R Flip',
  'Other / Discretionary',
];

const PRE_TRADE_CHECKLIST = [
  'Higher-timeframe (4H / 1D) bias confirmed and not opposing entry',
  '7-Gate Signal Formula has 0 hard blocks (market open, adequate volatility)',
  'Price is at a pre-marked level (not chasing mid-range or spike candle)',
  'Hard Stop Loss set at structural invalidation (not arbitrary dollar pain)',
  'Reward-to-Risk ratio is at least 1:2 net of spread and swaps',
  'Position size calculated strictly at ≤ 1.0% account risk',
  'Checked DXY / US 10Y alignment and live Gold news alerts',
  'No CPI, NFP, PCE, or FOMC print within 15 minutes',
  'Current session is liquid (London / NY Overlap) and spread is normal',
];

interface RiskJournalViewProps {
  activeAsset: AssetSymbol;
  trades: JournalTrade[];
  settings?: PersonalAccountSettings;
  onUpdateSettings?: (patch: Partial<PersonalAccountSettings>) => void;
  onAddTrade: (trade: JournalTrade) => void;
  onUpdateTrade: (id: string, patch: Partial<JournalTrade>) => void;
  onDeleteTrade: (id: string) => void;
  prefill: CalculatorPrefill | null;
  onConsumePrefill: () => void;
}

const RiskJournalView: React.FC<RiskJournalViewProps> = ({
  trades,
  settings,
  onUpdateSettings,
  onAddTrade,
  onUpdateTrade,
  onDeleteTrade,
  prefill,
  onConsumePrefill,
}) => {
  // Calculator state (Gold XAU/USD only)
  const [equity, setEquity] = useState<number>(settings?.accountBalanceUsd ?? 25000);
  const [riskPct, setRiskPct] = useState<number>(settings?.riskPerTradePct ?? 1.0);
  const [direction, setDirection] = useState<TradeDirection>('LONG');
  const [entry, setEntry] = useState<number>(0);
  const [stopLoss, setStopLoss] = useState<number>(0);
  const [takeProfit, setTakeProfit] = useState<number>(0);
  const [leverage, setLeverage] = useState<number>(0);
  const [contractSizeOz,setContractSizeOz]=useState('100');
  const [lotStep,setLotStep]=useState('0.01');
  const [spread,setSpread]=useState('');
  const [slippage,setSlippage]=useState('');
  const [commission,setCommission]=useState('');
  const [freeMargin,setFreeMargin]=useState('');
  const [dailyRemaining,setDailyRemaining]=useState('');
  const [totalRemaining,setTotalRemaining]=useState('');
  const [confirmed,setConfirmed]=useState(false);
  const [closing,setClosing]=useState<JournalTrade|null>(null);
  const [exitPrice,setExitPrice]=useState('');
  const [exitFees,setExitFees]=useState('');
  const [strategy, setStrategy] = useState<string>(GOLD_STRATEGIES[0]);
  const [session, setSession] = useState<string>('London / NY Overlap');
  const [notes, setNotes] = useState<string>('');

  // Expectancy simulator state
  const [simWinRate, setSimWinRate] = useState<number>(45);
  const [simAvgR, setSimAvgR] = useState<number>(2.5);

  // Checklist state
  const [checked, setChecked] = useState<Record<string, boolean>>({});

  // Journal filter state
  const [journalStatusFilter, setJournalStatusFilter] = useState<'ALL' | TradeStatus>('ALL');
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    if (settings) {
      setEquity(settings.accountBalanceUsd);
      setRiskPct(settings.riskPerTradePct);
    }
  }, [settings?.accountBalanceUsd, settings?.riskPerTradePct]);

  useEffect(() => {
    if (prefill) {
      if (prefill.strategy) setStrategy(prefill.strategy);
      if (prefill.direction) setDirection(prefill.direction);

      if (prefill.entryPrice && prefill.stopLoss && prefill.takeProfit) {
        setEntry(prefill.entryPrice);
        setStopLoss(prefill.stopLoss);
        setTakeProfit(prefill.takeProfit);
      } else {
        setEntry(0);
        setStopLoss(0);
        setTakeProfit(0);
      }
      setConfirmed(false);
      onConsumePrefill();
    }
  }, [prefill, onConsumePrefill]);

  const parse=(v:string)=>v.trim()===''?NaN:Number(v);
  const calc=useMemo(()=>estimateSpotRisk({equity,riskPct,direction,entry,stopLoss,takeProfit,leverage,
    contractSizeOz:parse(contractSizeOz),lotStep:parse(lotStep),spread:parse(spread),slippage:parse(slippage),
    commission:parse(commission),freeMargin:parse(freeMargin),dailyRemaining:parse(dailyRemaining),totalRemaining:parse(totalRemaining),
    reserve:settings?.totalReserveUsd??0,propFirmMode:settings?.propFirmMode??true
  }),[equity,riskPct,direction,entry,stopLoss,takeProfit,leverage,contractSizeOz,lotStep,spread,slippage,commission,freeMargin,dailyRemaining,totalRemaining,settings?.totalReserveUsd,settings?.propFirmMode]);
  const exitPreview=closing?recordJournalExit(closing,parse(exitPrice),parse(exitFees)):null;
  useEffect(()=>setConfirmed(false),[calc,entry,stopLoss,takeProfit,direction]);
  const expectancy = useMemo(() => {
    const w = simWinRate / 100;
    const l = 1 - w;
    const expR = w * simAvgR - l * 1;
    const breakEvenW = (1 / (1 + simAvgR)) * 100;
    const profitFactor = l > 0 ? (w * simAvgR) / l : Infinity;
    return { expR, breakEvenW, profitFactor };
  }, [simWinRate, simAvgR]);

  const activeChecklist = PRE_TRADE_CHECKLIST;
  const checkedCount = activeChecklist.filter((item) => checked[item]).length;

  const handleSaveToJournal = () => {
    if (!calc || calc.size <= 0 || !confirmed) return;
    const trade: JournalTrade = {
      id: `tr-${Date.now()}`,
      date: new Date().toISOString().slice(0, 10),
      asset: 'XAUUSD',
      direction,
      strategy,
      entryPrice: entry,
      stopLoss,
      takeProfit,
      positionSize: Number(calc.size.toFixed(8)),
      contractSizeOz: Number(contractSizeOz),
      sizeUnit: 'lots',
      fees: Number(calc.estFees.toFixed(2)),
      riskAmount: Number(calc.riskDollars.toFixed(2)),
      status: 'OPEN',
      session,
      notes: notes.trim(),
    };
    onAddTrade(trade);
    setNotes('');
    setConfirmed(false);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 2500);
  };

  function openExit(trade:JournalTrade){setClosing(trade);setExitPrice('');setExitFees('');}
  function saveExit(){
    if(!closing||!exitPreview)return;
    onUpdateTrade(closing.id,exitPreview);
    setClosing(null);
  }

  const filteredTrades = useMemo(() => {
    return trades.filter((t) => {
      if (journalStatusFilter !== 'ALL' && t.status !== journalStatusFilter) return false;
      return true;
    });
  }, [trades, journalStatusFilter]);

  const stats = useMemo(() => {
    const closed = trades.filter((t) => t.status !== 'OPEN');
    const wins = closed.filter((t) => t.status === 'WIN');
    const losses = closed.filter((t) => t.status === 'LOSS');
    const totalPnl = closed.reduce((sum, t) => sum + (t.pnl || 0), 0);
    const avgR = closed.length > 0 ? closed.reduce((sum, t) => sum + (t.rMultiple || 0), 0) / closed.length : 0;
    const grossWin = wins.reduce((sum, t) => sum + Math.max(0, t.pnl || 0), 0);
    const grossLoss = Math.abs(losses.reduce((sum, t) => sum + Math.min(0, t.pnl || 0), 0));
    const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0;
    return {
      total: trades.length,
      closed: closed.length,
      winRate: closed.length > 0 ? (wins.length / closed.length) * 100 : 0,
      totalPnl,
      avgR,
      profitFactor,
    };
  }, [trades]);

  const exportCsv = () => {
    const headers = ['Date', 'Asset', 'Direction', 'Strategy', 'Entry', 'SL', 'TP', 'Exit', 'Size', 'Unit', 'OzPerLot', 'RiskUSD', 'Fees', 'PnL', 'RMultiple', 'Status', 'Session', 'Notes'];
    const rows = trades.map((t) =>
      [
        t.date,
        t.instrument === 'MGC' || t.instrument === 'GC' ? t.instrument : t.asset,
        t.direction,
        `"${t.strategy.replace(/"/g, '""')}"`,
        t.entryPrice,
        t.stopLoss,
        t.takeProfit,
        t.exitPrice ?? '',
        t.positionSize,
        t.sizeUnit,
        t.contractSizeOz ?? (t.sizeUnit==='lots'?100:''),
        t.riskAmount,
        t.fees,
        t.pnl ?? '',
        t.rMultiple ?? '',
        t.status,
        `"${t.session.replace(/"/g, '""')}"`,
        `"${(t.notes || '').replace(/"/g, '""')}"`,
      ].join(',')
    );
    const blob = new Blob([[headers.join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gold-journal-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-5 p-3 sm:space-y-8 sm:p-6 lg:p-8">
      <div className="border-b border-white/[0.08] pb-6">
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-100">
          Risk Calculator &amp; Trade Journal
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Cost-aware manual XAU/USD risk estimates, prop-firm headroom and actual-fill journaling. No broker connection or guaranteed stop execution. Older journal entries may contain assumed exits; verify against your broker history.
        </p>
      </div>

      {/* Calculator + Outputs */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="space-y-5 rounded-xl border border-white/[0.08] bg-[#11161d] p-6 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-base font-semibold text-slate-100">
              Position Sizing Inputs
            </h2>
            <div className="rounded-lg border border-gold-500/30 bg-[#0b0e12] px-3 py-1.5 text-xs font-semibold text-gold-400">
              Gold (XAU/USD)
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="space-y-1.5 text-xs text-slate-400">
              <span>Account Equity (USD)</span>
              <input
                type="number"
                value={equity}
                onChange={(e) => setEquity(Number(e.target.value))}
                className="w-full rounded-lg border border-white/[0.08] bg-[#0b0e12] px-3.5 py-2.5 font-mono text-sm text-slate-100 focus:border-gold-500/50 focus:outline-none"
              />
            </label>
            <label className="space-y-1.5 text-xs text-slate-400">
              <span>Risk Per Trade (%)</span>
              <input
                type="number"
                step="0.1"
                min="0.1"
                max="5"
                value={riskPct}
                onChange={(e) => setRiskPct(Number(e.target.value))}
                className="w-full rounded-lg border border-white/[0.08] bg-[#0b0e12] px-3.5 py-2.5 font-mono text-sm text-slate-100 focus:border-gold-500/50 focus:outline-none"
              />
            </label>

            <div className="space-y-1.5 text-xs text-slate-400 sm:col-span-2">
              <span>Direction</span>
              <div className="grid grid-cols-2 gap-2">
                {(['LONG', 'SHORT'] as TradeDirection[]).map((dir) => (
                  <button
                    key={dir}
                    onClick={() => setDirection(dir)}
                    className={`rounded-lg border px-4 py-2 text-xs font-semibold transition-colors ${
                      direction === dir
                        ? dir === 'LONG'
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                          : 'border-red-500/40 bg-red-500/10 text-red-400'
                        : 'border-white/[0.08] bg-[#0b0e12] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {dir}
                  </button>
                ))}
              </div>
            </div>

            <label className="space-y-1.5 text-xs text-slate-400">
              <span>Entry Price ($)</span>
              <input
                type="number"
                step="any"
                value={entry}
                onChange={(e) => setEntry(Number(e.target.value))}
                className="w-full rounded-lg border border-white/[0.08] bg-[#0b0e12] px-3.5 py-2.5 font-mono text-sm text-slate-100 focus:border-gold-500/50 focus:outline-none"
              />
            </label>
            <label className="space-y-1.5 text-xs text-slate-400">
              <span>Stop Loss ($)</span>
              <input
                type="number"
                step="any"
                value={stopLoss}
                onChange={(e) => setStopLoss(Number(e.target.value))}
                className="w-full rounded-lg border border-white/[0.08] bg-[#0b0e12] px-3.5 py-2.5 font-mono text-sm text-red-300 focus:border-red-500/50 focus:outline-none"
              />
            </label>
            <label className="space-y-1.5 text-xs text-slate-400">
              <span>Take Profit ($)</span>
              <input
                type="number"
                step="any"
                value={takeProfit}
                onChange={(e) => setTakeProfit(Number(e.target.value))}
                className="w-full rounded-lg border border-white/[0.08] bg-[#0b0e12] px-3.5 py-2.5 font-mono text-sm text-emerald-300 focus:border-emerald-500/50 focus:outline-none"
              />
            </label>
            <label className="space-y-1.5 text-xs text-slate-400">
              <span>Leverage (x)</span>
              <input
                type="number"
                min="1"
                max="500"
                value={leverage}
                onChange={(e) => setLeverage(Number(e.target.value))}
                className="w-full rounded-lg border border-white/[0.08] bg-[#0b0e12] px-3.5 py-2.5 font-mono text-sm text-slate-100 focus:border-gold-500/50 focus:outline-none"
              />
            </label>

            <div className="sm:col-span-2 rounded-lg border border-white/10 bg-[#0b0e12] p-3 space-y-3">
              <h3 className="text-sm font-semibold">Broker costs &amp; remaining limits</h3>
              <p className="text-xs text-slate-400">Enter your broker's contract size, lot increment, current free margin and estimated round-trip costs. Spread and slippage are dollars per ounce; commission includes both sides per lot. Use 0 only if confirmed. Prop-firm mode requires current remaining loss limits from your account, including floating losses.</p>
              <div className="grid gap-3 sm:grid-cols-2">{([
                ['Ounces per lot',contractSizeOz,setContractSizeOz],['Lot increment',lotStep,setLotStep],
                ['Spread ($/oz)',spread,setSpread],['Total slippage allowance ($/oz)',slippage,setSlippage],
                ['Round-trip commission per lot ($)',commission,setCommission],['Free margin ($)',freeMargin,setFreeMargin],
                ...((settings?.propFirmMode??true)?[['Daily loss headroom ($)',dailyRemaining,setDailyRemaining],['Total loss headroom ($)',totalRemaining,setTotalRemaining]]:[])
              ] as [string,string,(v:string)=>void][]).map(([label,val,set])=><label key={label} className="space-y-1 text-xs text-slate-400"><span>{label}</span><input type="number" min="0" step="any" value={val} placeholder="Required" onChange={e=>{set(e.target.value);setConfirmed(false);}} className="w-full rounded-lg border border-white/10 bg-[#11161d] px-3 py-2 text-sm text-slate-100"/></label>)}</div>
              {(settings?.propFirmMode??true)&&<p className="text-xs text-amber-300">Additional safety reserve: {'$'}{settings?.totalReserveUsd??0}. Account limits are manually supplied, not verified by the app.</p>}
            </div>

            <label className="space-y-1.5 text-xs text-slate-400">
              <span>Strategy</span>
              <select
                value={strategy}
                onChange={(e) => setStrategy(e.target.value)}
                className="w-full rounded-lg border border-white/[0.08] bg-[#0b0e12] px-3.5 py-2.5 text-sm text-slate-100 focus:border-gold-500/50 focus:outline-none"
              >
                {GOLD_STRATEGIES.map((name) => (
                  <option key={name} value={name} className="bg-[#0b0e12]">
                    {name}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1.5 text-xs text-slate-400">
              <span>Session</span>
              <select
                value={session}
                onChange={(e) => setSession(e.target.value)}
                className="w-full rounded-lg border border-white/[0.08] bg-[#0b0e12] px-3.5 py-2.5 text-sm text-slate-100 focus:border-gold-500/50 focus:outline-none"
              >
                <option value="Asian Session">Asian Session</option>
                <option value="London Open">London Open</option>
                <option value="London / NY Overlap">London / NY Overlap</option>
                <option value="NY Afternoon">NY Afternoon</option>
              </select>
            </label>

            <label className="space-y-1.5 text-xs text-slate-400 sm:col-span-2">
              <span>Setup Notes</span>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Confluence, key level, catalyst context..."
                className="w-full rounded-lg border border-white/[0.08] bg-[#0b0e12] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:border-gold-500/50 focus:outline-none"
              />
            </label>
          </div>
        </section>

        {/* Computed Sizing Summary */}
        <section className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#11161d] p-6 lg:col-span-5">
          <div className="space-y-5">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100">
                Position Output
              </h2>
              <p className="text-xs text-slate-400">
                Estimate using your entered contract, costs and margin. Stops can slip beyond the allowance.
              </p>
            </div>

            {calc && !calc.validDirection && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
                Check Stop Loss &amp; Take Profit placement relative to Entry for a {direction} trade.
              </div>
            )}

            {calc ? (
              <dl className="divide-y divide-white/[0.06]">
                <div className="flex items-baseline justify-between py-3">
                  <dt className="text-sm text-slate-400">Estimated maximum size</dt>
                  <dd className="font-mono text-lg font-semibold text-gold-400 tabular-nums">
                    {calc.sizeLabel}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between py-3">
                  <dt className="text-sm text-slate-400">Estimated loss at stop</dt>
                  <dd className="font-mono text-sm font-medium text-red-400 tabular-nums">
                    -${calc.riskDollars.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between py-3">
                  <dt className="text-sm text-slate-400">Stop Distance</dt>
                  <dd className="font-mono text-sm text-slate-200 tabular-nums">
                    ${calc.stopDistance.toLocaleString(undefined, { maximumFractionDigits: 2 })} ({calc.stopPct.toFixed(2)}%)
                  </dd>
                </div>
                <div className="flex items-baseline justify-between py-3">
                  <dt className="text-sm text-slate-400">Net Reward / R:R</dt>
                  <dd className="font-mono text-sm font-medium text-emerald-400 tabular-nums">
                    ${calc.netReward.toLocaleString(undefined, { maximumFractionDigits: 2 })} · 1:{calc.rr.toFixed(2)}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between py-3">
                  <dt className="text-sm text-slate-400">Notional / Est. Margin</dt>
                  <dd className="font-mono text-sm text-slate-200 tabular-nums">
                    ${calc.notional.toLocaleString(undefined, { maximumFractionDigits: 0 })} / $
                    {calc.marginRequired.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between py-3"><dt className="text-sm text-slate-400">Risk cap / estimated costs</dt><dd className="font-mono text-sm">{'$'}{calc.riskBudget.toFixed(2)} / {'$'}{calc.estFees.toFixed(2)}</dd></div>
              </dl>
            ) : (
              <p className="py-8 text-center text-sm text-slate-500">
                Enter valid prices, leverage, costs, margin and applicable loss limits to calculate size.
              </p>
            )}
          </div>

          <label className="mt-4 flex gap-2 text-xs text-slate-400"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I confirm the manual trade was actually entered at this price and calculated size.</label>
          <button
            onClick={handleSaveToJournal}
            disabled={!calc || calc.size <= 0 || !confirmed}
            className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-gold-500 px-4 py-2.5 text-xs font-semibold text-[#0b0e12] transition-colors hover:bg-gold-400 disabled:opacity-40"
          >
            <Plus className="h-4 w-4" />
            {savedNotice ? 'Saved to Trade Journal' : 'Record manual entry'}
          </button>
        </section>
      </div>

      {/* Personal NinjaTrader MGC / GC Risk Gate */}
      <NinjaTraderFuturesPanel
        defaultStopDistance={calc?.stopDistance ?? 20}
        settings={settings}
        onUpdateSettings={onUpdateSettings}
      />

      {/* Expectancy Simulator + Pre-Trade Checklist */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="space-y-5 rounded-xl border border-white/[0.08] bg-[#11161d] p-6 lg:col-span-5">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100">
              Expectancy Simulator
            </h2>
            <p className="text-xs text-slate-400">
              Verify mathematical edge before risking capital.
            </p>
          </div>

          <div className="space-y-4">
            <label className="block space-y-2">
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">Win Rate</span>
                <span className="font-mono font-semibold text-slate-100 tabular-nums">{simWinRate}%</span>
              </div>
              <input
                type="range"
                min="15"
                max="85"
                value={simWinRate}
                onChange={(e) => setSimWinRate(Number(e.target.value))}
                className="w-full accent-amber-500"
              />
            </label>

            <label className="block space-y-2">
              <div className="flex justify-between text-xs">
                <span className="text-slate-400">Average Win R-Multiple</span>
                <span className="font-mono font-semibold text-slate-100 tabular-nums">{simAvgR.toFixed(1)}R</span>
              </div>
              <input
                type="range"
                min="0.5"
                max="6"
                step="0.1"
                value={simAvgR}
                onChange={(e) => setSimAvgR(Number(e.target.value))}
                className="w-full accent-amber-500"
              />
            </label>
          </div>

          <div className="grid grid-cols-3 gap-4 border-t border-white/[0.08] pt-4">
            <div>
              <div className="text-xs text-slate-500">Expectancy</div>
              <div
                className={`mt-1 font-mono text-lg font-semibold tabular-nums ${
                  expectancy.expR >= 0 ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {expectancy.expR >= 0 ? '+' : ''}
                {expectancy.expR.toFixed(2)}R
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Break-Even WR</div>
              <div className="mt-1 font-mono text-lg font-semibold text-slate-100 tabular-nums">
                {expectancy.breakEvenW.toFixed(1)}%
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Profit Factor</div>
              <div className="mt-1 font-mono text-lg font-semibold text-slate-100 tabular-nums">
                {Number.isFinite(expectancy.profitFactor) ? expectancy.profitFactor.toFixed(2) : '∞'}
              </div>
            </div>
          </div>
        </section>

        <section className="space-y-4 rounded-xl border border-white/[0.08] bg-[#11161d] p-6 lg:col-span-7">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100">
                Pre-Trade Checklist (Gold · XAU/USD)
              </h2>
              <p className="text-xs text-slate-400">
                {checkedCount} of {activeChecklist.length} items verified
              </p>
            </div>
            <button
              onClick={() => setChecked({})}
              className="text-xs text-slate-400 hover:text-slate-200 underline underline-offset-4"
            >
              Reset
            </button>
          </div>

          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {activeChecklist.map((item) => {
              const isDone = !!checked[item];
              return (
                <li key={item}>
                  <button
                    onClick={() => setChecked((prev) => ({ ...prev, [item]: !prev[item] }))}
                    className={`flex w-full items-start gap-2.5 rounded-lg border px-3 py-2.5 text-left text-xs leading-relaxed transition-colors ${
                      isDone
                        ? 'border-emerald-500/30 bg-emerald-500/[0.07] text-emerald-200'
                        : 'border-white/[0.06] bg-[#0b0e12] text-slate-300 hover:border-white/[0.15]'
                    }`}
                  >
                    <span
                      className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                        isDone
                          ? 'border-emerald-500 bg-emerald-500 text-[#0b0e12]'
                          : 'border-slate-600'
                      }`}
                    >
                      {isDone && <Check className="h-3 w-3" />}
                    </span>
                    <span>{item}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      </div>

      {/* Trade Journal */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-100">
              Trade Journal
            </h2>
            <p className="text-xs font-mono text-slate-400 tabular-nums mt-0.5">
              {stats.total} logged · {stats.closed} closed · Win Rate {stats.winRate.toFixed(0)}% · Net P&amp;L{' '}
              <span className={stats.totalPnl >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                {stats.totalPnl >= 0 ? '+' : ''}${stats.totalPnl.toFixed(2)}
              </span>{' '}
              · Avg {stats.avgR >= 0 ? '+' : ''}
              {stats.avgR.toFixed(2)}R
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={journalStatusFilter}
              onChange={(e) => setJournalStatusFilter(e.target.value as 'ALL' | TradeStatus)}
              aria-label="Filter trades by status"
              className="rounded-lg border border-white/[0.08] bg-[#11161d] px-3 py-1.5 text-xs text-slate-200 focus:outline-none"
            >
              <option value="ALL">All Statuses</option>
              <option value="OPEN">Open</option>
              <option value="WIN">Win</option>
              <option value="LOSS">Loss</option>
              <option value="BREAKEVEN">Breakeven</option>
            </select>

            <button
              onClick={exportCsv}
              disabled={trades.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#11161d] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/[0.05] disabled:opacity-40 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
          </div>
        </div>

        <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#11161d]">
          {filteredTrades.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <p className="text-sm font-medium text-slate-300">No trades logged yet.</p>
              <p className="mt-1 text-xs text-slate-500">
                Use the Position Sizing Calculator above and click “Record manual entry” to start tracking performance.
              </p>
            </div>
          ) : (
            <table className="w-full min-w-[920px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-white/[0.08] font-medium text-slate-400">
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Asset</th>
                  <th className="px-4 py-3">Side</th>
                  <th className="px-4 py-3">Strategy</th>
                  <th className="px-4 py-3 text-right">Entry</th>
                  <th className="px-4 py-3 text-right">SL / TP</th>
                  <th className="px-4 py-3 text-right">Size</th>
                  <th className="px-4 py-3 text-right">P&amp;L / R</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filteredTrades.map((t) => (
                  <tr key={t.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-3 font-mono text-slate-400 tabular-nums whitespace-nowrap">{t.date}</td>
                    <td className="px-4 py-3 font-semibold text-gold-400 whitespace-nowrap">
                      {t.instrument === 'MGC' || t.instrument === 'GC' ? `${t.instrument} (COMEX)` : 'XAU/USD'}
                    </td>
                    <td className={`px-4 py-3 font-semibold whitespace-nowrap ${t.direction === 'LONG' ? 'text-emerald-400' : 'text-red-400'}`}>
                      {t.direction}
                    </td>
                    <td className="px-4 py-3 text-slate-200 max-w-[200px] truncate" title={t.strategy}>
                      {t.strategy}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-200 tabular-nums whitespace-nowrap">
                      ${t.entryPrice.toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-400 tabular-nums whitespace-nowrap">
                      ${t.stopLoss.toLocaleString()} / ${t.takeProfit.toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-300 tabular-nums whitespace-nowrap">
                      {t.positionSize} {t.sizeUnit}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                        t.status === 'OPEN'
                          ? 'text-slate-500'
                          : (t.pnl || 0) >= 0
                            ? 'text-emerald-400'
                            : 'text-red-400'
                      }`}
                    >
                      {t.status === 'OPEN'
                        ? `Risk $${t.riskAmount}`
                        : `${(t.pnl || 0) >= 0 ? '+' : ''}$${(t.pnl || 0).toFixed(2)} (${(t.rMultiple || 0) >= 0 ? '+' : ''}${(t.rMultiple || 0).toFixed(2)}R)`}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-300 whitespace-nowrap">{t.status}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {t.status === 'OPEN' && (
                          <button onClick={()=>openExit(t)} className="rounded border border-gold-500/30 px-2 py-1 text-xs text-gold-300">Record exit</button>
                        )}
                        <button
                          onClick={() => onDeleteTrade(t.id)}
                          aria-label="Delete trade"
                          className="rounded p-1 text-slate-500 hover:bg-white/[0.06] hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
      {closing&&<div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-label="Record actual exit">
        <div className="w-full max-w-sm rounded-xl border border-white/15 bg-[#11161d] p-5 space-y-4">
          <h2 className="text-lg font-semibold">Record actual exit</h2><p className="text-xs text-slate-400">Use the actual filled exit price and total commission, financing and other cash fees. Spread/slippage already included in actual fill prices must not be added again.</p>
          <label className="block text-xs text-slate-400">Actual exit price<input type="number" min="0" step="any" value={exitPrice} onChange={e=>setExitPrice(e.target.value)} className="mt-1 w-full rounded border border-white/10 bg-[#0b0e12] p-2 text-slate-100"/></label>
          <label className="block text-xs text-slate-400">Actual total fees ($)<input type="number" min="0" step="any" value={exitFees} onChange={e=>setExitFees(e.target.value)} className="mt-1 w-full rounded border border-white/10 bg-[#0b0e12] p-2 text-slate-100"/></label>
          {exitPreview&&<p className="font-mono text-sm">Net P&amp;L: {'$'}{exitPreview.pnl.toFixed(2)} · {exitPreview.rMultiple}R · {exitPreview.status}</p>}
          <div className="flex justify-end gap-3"><button onClick={()=>setClosing(null)} className="text-sm text-slate-400">Cancel</button><button disabled={!exitPreview} onClick={saveExit} className="primary-btn disabled:opacity-40">Save exit</button></div>
        </div>
      </div>}
    </div>
  );
};

export default RiskJournalView;

