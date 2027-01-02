import {assessBrokerSnapshot} from '../research/broker-readiness.js';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Calculator,
  CalendarClock,
  LineChart,
  LogOut,
  Plug,
  RefreshCw,
} from 'lucide-react';
import {
  disconnectNinjaTrader,
  fetchGoldEventReactions,
  fetchNinjaTraderAuthUrl,
  fetchNinjaTraderGoldFeed,
  fetchNinjaTraderStatus,
  openDeviceBrowser,
  readDeskOrigin,
  redeemNinjaTraderHandoff,
  saveDeskOrigin,
  watchNinjaTraderReturn,
} from '../services/signalService';
import {
  AssetSymbol,
  GoldEventReactionResponse,
  GoldFuturesSignal,
  NinjaTraderGoldFeed,
  NinjaTraderStatus,
  SignalVerdict,
  ScannerResponse,
} from '../types';

interface FuturesDecisionPanelProps {
  scanner: ScannerResponse | null;
  scannerLoading: boolean;
  scannerError: string | null;
  onRefreshScanner: () => void;
  selectedInterval: string;
  onSelectInterval: (intervalKey: string) => void;
  onSendFuturesToCalculator: () => void;
  onOpenChart: (asset: AssetSymbol) => void;

}

function fmtPrice(v: number | null | undefined) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  return v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtPct(v: number | null | undefined) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}%`;
}

function verdictTone(verdict: SignalVerdict): { text: string; bg: string; border: string } {
  if (verdict === 'STRONG BUY') return { text: 'text-emerald-300', bg: 'bg-emerald-500/15', border: 'border-emerald-500/40' };
  if (verdict === 'BUY') return { text: 'text-emerald-400', bg: 'bg-emerald-500/10', border: 'border-emerald-500/25' };
  if (verdict === 'STRONG SELL') return { text: 'text-red-300', bg: 'bg-red-500/15', border: 'border-red-500/40' };
  if (verdict === 'SELL') return { text: 'text-red-400', bg: 'bg-red-500/10', border: 'border-red-500/25' };
  return { text: 'text-slate-300', bg: 'bg-white/[0.04]', border: 'border-white/[0.1]' };
}

function readNum(obj: Record<string, unknown> | null | undefined, keys: string[]): number | null {
  if (!obj) return null;
  for (const k of keys) {
    const val = Number(obj[k]);
    if (Number.isFinite(val) && val > 0) return val;
  }
  return null;
}

export function BrokerCandleChart({candles}:{candles:NonNullable<NinjaTraderGoldFeed['candles']>}) {
  const bars=candles.slice(-80);
  const lo=Math.min(...bars.map(c=>c.low)),hi=Math.max(...bars.map(c=>c.high));
  const span=Math.max(hi-lo,0.1);
  const y=(p:number)=>(hi-p)/span*100;
  return <div aria-label="Completed futures candles" className="space-y-1">
    <div className="flex justify-between font-mono text-[10px] text-slate-400"><span>Completed OHLC · {bars.length} bars</span><span>{fmtPrice(hi)} / {fmtPrice(lo)}</span></div>
    <div className="relative h-40 rounded border border-white/[0.06] bg-[#10151b] flex gap-px px-1 py-2 overflow-hidden">
      {bars.map(b=><div key={b.time} title={new Date(b.time).toISOString()+' · O '+b.open+' H '+b.high+' L '+b.low+' C '+b.close} className="relative flex-1 min-w-px">
        <div className={`absolute left-1/2 w-px ${b.close>=b.open?'bg-emerald-500':'bg-red-500'}`} style={{top:y(b.high)+'%',height:Math.max(.5,y(b.low)-y(b.high))+'%'}} />
        <div className={`absolute inset-x-0.5 min-w-px rounded-[1px] ${b.close>=b.open?'bg-emerald-500':'bg-red-500'}`} style={{top:y(Math.max(b.open,b.close))+'%',height:Math.max(1,Math.abs(y(b.close)-y(b.open)))+'%'}} />
      </div>)}
    </div>
    <div className="flex justify-between text-[10px] text-slate-500"><span>{new Date(bars[0].time).toLocaleString('en-GB',{timeZone:'Europe/Malta'})}</span><span>{new Date(bars[bars.length-1].time).toLocaleString('en-GB',{timeZone:'Europe/Malta'})} Malta</span></div>
  </div>;
}

const FuturesDecisionPanel: React.FC<FuturesDecisionPanelProps> = ({
  scanner, scannerLoading, scannerError, onRefreshScanner,
  selectedInterval,
  onSelectInterval,
  onSendFuturesToCalculator,
  onOpenChart,
}) => {
  const cells = scanner?.assets.find(a => a.asset === 'GC=F')?.timeframes;
  const futuresScan = cells && scanner ? {updatedAt:scanner.updatedAt,timeframes:cells} : null;
  const [eventStudy, setEventStudy] = useState<GoldEventReactionResponse | null>(null);
  const loadingFutures = scannerLoading;
  const [loadingEvents, setLoadingEvents] = useState<boolean>(true);
  const futuresError = scannerError;

  // Event-reaction & session research filters
  const [lookbackDays, setLookbackDays] = useState<5 | 15 | 30>(30);
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [sessionFilter, setSessionFilter] = useState<string>('ALL');
  const [includeOverlapping, setIncludeOverlapping] = useState<boolean>(false);

  const [ntEnv, setNtEnv] = useState<'demo' | 'live'>('live');
  const [ntStatus, setNtStatus] = useState<NinjaTraderStatus | null>(null);
  const [ntFeed, setNtFeed] = useState<NinjaTraderGoldFeed | null>(null);
  const [connecting, setConnecting] = useState<boolean>(false);
  const [ntError, setNtError] = useState<string | null>(null);
  const [deskOrigin, setDeskOrigin] = useState(readDeskOrigin);
  const onDevice = typeof window !== 'undefined' && Boolean((window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.());

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const brokerRequest = useRef(0);
  const loadBrokerAndFeed = useCallback(async (envOverride?: 'demo' | 'live', iv = selectedInterval) => {
    const request=++brokerRequest.current;
    try {
      const status = await fetchNinjaTraderStatus(envOverride ?? ntEnv);
      if (request!==brokerRequest.current) return null;
      setNtStatus(status);
      setNtError(null);
      if (status?.connected) {
        const feed = await fetchNinjaTraderGoldFeed(iv);
        if(request!==brokerRequest.current)return status;
        setNtFeed(feed?.connected && !feed.error ? feed : null);
        if (!feed || feed.error) setNtError(feed?.error || 'No NinjaTrader market-data response.');
      } else {
        setNtFeed(null);
      }
      return status;
    } catch {
      if(request===brokerRequest.current){setNtFeed(null);setNtError('NinjaTrader connection unavailable. Retry from the hosted web app.');}
      return null;
    }
  }, [ntEnv, selectedInterval]);

  useEffect(()=>{
    if(!ntStatus?.connected)return;
    const id=window.setInterval(()=>{void loadBrokerAndFeed(ntStatus.environment,selectedInterval);},30000);
    return ()=>window.clearInterval(id);
  },[ntStatus?.connected,ntStatus?.environment,selectedInterval,loadBrokerAndFeed]);

  // The desk owns the scanner. Fetch the separate event study only when this tab opens or its range changes.
  const eventsRequest=useRef(0);
  const loadEvents=useCallback(async(days:5|15|30)=>{
    const request=++eventsRequest.current;setLoadingEvents(true);setEventStudy(null);
    try{const response=await fetchGoldEventReactions(days);if(request===eventsRequest.current)setEventStudy(response);}
    catch{/* No event study shown on failure. */}
    finally{if(request===eventsRequest.current)setLoadingEvents(false);}
  },[]);
  useEffect(()=>{void loadEvents(lookbackDays);return()=>{++eventsRequest.current;};},[lookbackDays,loadEvents]);
  useEffect(()=>{void loadBrokerAndFeed();return()=>{++brokerRequest.current;};},[loadBrokerAndFeed]);
  const refreshFutures=()=>{onRefreshScanner();void loadEvents(lookbackDays);void loadBrokerAndFeed();};
  const handleLookbackChange=(days:5|15|30)=>setLookbackDays(days);

  const filteredEventRows = useMemo(() => {
    if (!eventStudy?.events) return [];
    return eventStudy.events.filter((ev) => {
      if (!includeOverlapping && ev.overlapping) return false;
      if (categoryFilter === 'INFLATION' && !/CPI|PPI/i.test(ev.category)) return false;
      if (categoryFilter === 'JOBS' && !/NFP|JOLTS|Employment/i.test(ev.category)) return false;
      if (categoryFilter === 'GROWTH' && !/PCE|GDP/i.test(ev.category)) return false;
      if (categoryFilter === 'FED' && !/FOMC|Beige/i.test(ev.category)) return false;
      if (sessionFilter !== 'ALL' && ev.sessionBucket !== sessionFilter) return false;
      return true;
    });
  }, [eventStudy, includeOverlapping, categoryFilter, sessionFilter]);

  const filteredHorizonSummary = useMemo(() => {
    const observedRows = filteredEventRows.filter(
      (ev) => ev.status === 'observed' && (includeOverlapping || !ev.overlapping)
    );
    return [5, 15, 30, 60].map((minutes) => {
      const vals = observedRows
        .map((ev) => ev.reactions.find((r) => r.minutes === minutes)?.returnPct)
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      const sorted = [...vals].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      const median =
        sorted.length === 0
          ? null
          : sorted.length % 2 === 1
            ? sorted[mid]
            : (sorted[mid - 1] + sorted[mid]) / 2;
      const mean = vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
      return {
        minutes,
        sampleCount: vals.length,
        positiveCount: vals.filter((v) => v > 0).length,
        negativeCount: vals.filter((v) => v < 0).length,
        meanReturnPct: mean !== null ? Number(mean.toFixed(3)) : null,
        medianReturnPct: median !== null ? Number(median.toFixed(3)) : null,
      };
    });
  }, [filteredEventRows, includeOverlapping]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (event.data?.type === 'NINJATRADER_OAUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setNtError(null);
        loadBrokerAndFeed(ntEnv, selectedInterval);
      } else if (event.data?.type === 'NINJATRADER_OAUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setNtError(event.data?.error || 'NinjaTrader authentication failed');
      }
    };
    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [loadBrokerAndFeed, ntEnv, selectedInterval]);

  const activeCell =
    futuresScan?.timeframes.find((t) => t.intervalKey === selectedInterval) || null;
  const candidate=activeCell?.signal as GoldFuturesSignal|undefined;
  const risk=candidate?.contractRisk;
  const activeFutures:GoldFuturesSignal|null = candidate && risk && [risk.mgcStopRiskUsd,risk.gcStopRiskUsd,risk.mgcTp2Usd,risk.gcTp2Usd].every(Number.isFinite) ? candidate : null;



  useEffect(() => {
    return watchNinjaTraderReturn((code) => {
      void redeemNinjaTraderHandoff(code).then(() => loadBrokerAndFeed(ntEnv, selectedInterval)).catch((error: Error) => {
        setNtError(error.message || 'Sign-in did not finish.');
      }).finally(() => setConnecting(false));
    });
  }, [loadBrokerAndFeed, ntEnv, selectedInterval]);

  const handleConnectNinjaTrader = async () => {
    setNtError(null);
    setConnecting(true);
    if (onDevice) {
      try {
        const origin = saveDeskOrigin(deskOrigin);
        setDeskOrigin(origin);
        openDeviceBrowser(`${origin}/auth/ninjatrader/start?env=${ntEnv}`);
      } catch (error) {
        setConnecting(false);
        setNtError(error instanceof Error ? error.message : 'Enter the desk server address.');
      }
      return;
    }
    // Open synchronously from user gesture to avoid popup blockers.
    const popup=window.open('about:blank','ninjatrader_oauth','width=580,height=720');
    if(!popup){setConnecting(false);setNtError('Allow popups for this site to sign in to NinjaTrader.');return;}
    popupRef.current=popup;
    popup.document.body.textContent='Starting NinjaTrader secure sign-in…';
    try {
      const auth=await fetchNinjaTraderAuthUrl(ntEnv);
      if(auth.error||!auth.url)throw new Error(auth.error||'NinjaTrader authorization URL unavailable.');
      const url=new URL(auth.url);
      if(url.origin!=='https://web.ninjatrader.com'||url.searchParams.get('env')!==ntEnv)throw new Error('Unexpected NinjaTrader login destination.');
      popup.location.href=url.href;
      stopPolling();
      pollTimerRef.current=window.setInterval(async()=>{
        if(!popup.closed)return;
        stopPolling();popupRef.current=null;setConnecting(false);
        await loadBrokerAndFeed(ntEnv,selectedInterval);
      },500);
    } catch(err:any) {
      popup.close();popupRef.current=null;setConnecting(false);setNtError(err?.message||'Unable to start NinjaTrader OAuth.');
    }
  };

  const handleDisconnect = async () => {
    if(!await disconnectNinjaTrader()){setNtError('Logout failed; retry.');return;}
    ++brokerRequest.current;
    setNtFeed(null);
    setNtError(null);
    await loadBrokerAndFeed(ntEnv, selectedInterval);
  };

  const handleSendToRisk = () => { if (activeFutures) onSendFuturesToCalculator(); };

  const tone = activeFutures ? verdictTone(activeFutures.verdict) : verdictTone('NEUTRAL');

  const [quoteClock,setQuoteClock]=useState(Date.now());
  useEffect(()=>{
    if(!ntStatus?.connected||!ntFeed)return;
    setQuoteClock(Date.now());
    const timer=window.setInterval(()=>setQuoteClock(Date.now()),1000);
    return ()=>window.clearInterval(timer);
  },[ntStatus?.connected,ntFeed]);
  const brokerReadiness=assessBrokerSnapshot(ntFeed,quoteClock);
  const gcSnap = ntFeed?.snapshots?.gc ?? null;
  const mgcSnap = ntFeed?.snapshots?.mgc ?? null;
  const gcLast = readNum(gcSnap, ['last', 'lastPrice', 'price', 'close']);
  const gcBid = readNum(gcSnap, ['bid', 'bidPrice']);
  const gcAsk = readNum(gcSnap, ['ask', 'askPrice', 'offer']);
  const mgcLast = readNum(mgcSnap, ['last', 'lastPrice', 'price', 'close']);

  return (
    <div className="space-y-6">
      {/* Optional broker connection; market data stays visible when available. */}
      <section className="rounded-xl border border-white/[0.08] bg-[#11161d] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Plug className="h-4 w-4 text-gold-400" />
              <h2 className="font-display text-base font-semibold text-slate-100">
                NinjaTrader
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span>Read-only market data</span>
              <span aria-hidden="true">·</span>
              <span>
                {ntStatus?.connected
                  ? `Connected (${ntStatus.environment.toUpperCase()})`
                  : ntStatus?.oauthConfigured
                    ? 'Ready to connect'
                    : 'Unavailable'}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onDevice && (
              <label className="flex min-w-[220px] flex-1 items-center gap-2 rounded-lg border border-white/10 bg-[#0b0e12] px-2.5 py-1.5 text-xs text-slate-300">
                <span className="shrink-0 text-slate-500">Desk</span>
                <input
                  value={deskOrigin}
                  onChange={(event) => setDeskOrigin(event.target.value)}
                  onBlur={() => {
                    if (!deskOrigin.trim()) return;
                    try { setDeskOrigin(saveDeskOrigin(deskOrigin)); setNtError(null); }
                    catch (error) { setNtError(error instanceof Error ? error.message : 'Desk address must start with https://'); }
                  }}
                  placeholder="https://your-desk.example"
                  className="w-full bg-transparent font-mono text-slate-100 outline-none"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                />
              </label>
            )}
            <div className="flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#0b0e12] p-1">
              {(['demo', 'live'] as const).map((envOpt) => (
                <button
                  key={envOpt}
                  type="button"
                  disabled={Boolean(ntStatus?.connected) || connecting}
                  onClick={() => {
                    setNtEnv(envOpt);
                    loadBrokerAndFeed(envOpt, selectedInterval);
                  }}
                  className={`rounded px-2.5 py-1 font-mono text-xs font-medium uppercase transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 ${
                    ntEnv === envOpt
                      ? 'bg-gold-500/20 text-gold-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {envOpt}
                </button>
              ))}
            </div>

            {ntStatus?.connected ? (
              <button
                type="button"
                onClick={handleDisconnect}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/35 bg-red-500/10 px-3.5 py-2 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/20 whitespace-nowrap shrink-0"
              >
                <LogOut className="h-3.5 w-3.5" />
                Disconnect NinjaTrader
              </button>
            ) : (
              <button
                type="button"
                onClick={handleConnectNinjaTrader}
                disabled={connecting || (!onDevice && !ntStatus?.oauthConfigured)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-gold-500 px-4 py-2 text-xs font-semibold text-[#0b0e12] transition-colors hover:bg-gold-400 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Plug className="h-3.5 w-3.5" />
                {connecting ? 'Waiting for NinjaTrader Login...' : `Connect NinjaTrader (${ntEnv.toUpperCase()})`}
              </button>
            )}

            <button
              type="button"
              onClick={refreshFutures}
              disabled={loadingFutures}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#161c25] px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-[#1e2632] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingFutures ? 'animate-spin' : ''}`} />
              Refresh Futures
            </button>
          </div>
        </div>

        {ntError && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/[0.08] px-4 py-3 text-xs text-amber-200">
            {ntError}
          </div>
        )}

        {!ntStatus?.connected && (
          <div className="border-t border-white/[0.08] pt-3 text-xs text-slate-400 leading-relaxed">
            {ntStatus?.oauthConfigured || onDevice ? <>Each person signs in to their own NinjaTrader Live account. Allow Market Data and View Contracts. The phone stores only your session. This app cannot send an order.</> : <>This screen cannot start the NinjaTrader login. Open the hosted desk in a desktop browser.</>}
          </div>
        )}

        {ntStatus?.connected && ntFeed && !ntFeed.error && (
          <div className="space-y-3 rounded-lg border border-white/[0.08] bg-[#0b0e12] p-4">
            <div className="flex flex-wrap justify-between gap-2 text-xs">
              <strong className="text-slate-100">{ntFeed.contracts?.gc ?? 'Unresolved GC'} · {ntFeed.intervalKey ?? selectedInterval} · broker snapshots</strong>
              <span className="text-slate-400">Provider quote: {ntFeed.quoteObservedAt ? new Date(ntFeed.quoteObservedAt).toLocaleString('en-GB',{timeZone:'Europe/Malta'})+' Malta' : 'Missing timestamp'} · age {ntFeed.quoteAgeSeconds ?? '—'}s at retrieval</span>
            </div>
            <div className="flex flex-wrap gap-2 text-xs"><span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-amber-200">{brokerReadiness.label}</span><span className="rounded-full border border-white/10 px-2 py-1">Bid/ask spread: {brokerReadiness.spread==null?'—':'$'+fmtPrice(brokerReadiness.spread)}</span><span className="rounded-full border border-white/10 px-2 py-1">{ntFeed.environment === 'live' ? 'Live contract' : 'Demo data'}</span></div>
            {ntFeed.dailyDecision ? (
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-100">
                <div className="font-semibold">{ntFeed.contracts?.gc} daily decision: {ntFeed.dailyDecision.verdict} · score {ntFeed.dailyDecision.score}</div>
                <div className="mt-1 text-emerald-50/80">{ntFeed.dailyDecision.matchedStrategy}. The intraday chart is the live tape. It does not create a new entry. Place the order in NinjaTrader.</div>
              </div>
            ) : (
              <div className="rounded-lg border border-white/10 px-3 py-2 text-xs text-slate-300">No daily decision yet. The live contract needs 200 completed daily bars.</div>
            )}
            <p className="text-xs text-slate-400">{ntFeed.warning || 'Read-only broker data. Orders stay in NinjaTrader.'}</p>
            {ntFeed.intervalKey === selectedInterval && ntFeed.candles && ntFeed.candles.length > 0 && <BrokerCandleChart candles={ntFeed.candles} />}
            {ntFeed.analysis && ntFeed.intervalKey === selectedInterval && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div><span className="text-slate-500">Research verdict</span><div className="font-semibold text-slate-200">{ntFeed.analysis.verdict}</div></div>
                <div><span className="text-slate-500">Confluence</span><div className="font-mono text-slate-200">{ntFeed.analysis.score}/100</div></div>
                <div><span className="text-slate-500">RSI</span><div className="font-mono text-slate-200">{ntFeed.analysis.indicators.rsi.toFixed(1)}</div></div>
                <div><span className="text-slate-500">ATR</span><div className="font-mono text-slate-200">{fmtPrice(ntFeed.analysis.levels.atr)}</div></div>
              </div>
            )}
          </div>
        )}
        {/* Authenticated NinjaTrader Live Broker Telemetry */}
        {ntStatus?.connected && ntFeed && !ntFeed.error && (
          <div className="grid grid-cols-1 gap-4 border-t border-white/[0.08] pt-4 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-5">
              <div className="text-xs font-medium text-slate-400">
                NinjaTrader Fixed-Expiry Snapshots ({ntFeed.contracts?.gc} · {ntFeed.contracts?.mgc})
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3">
                  <div className="text-[11px] text-slate-400">{ntFeed.contracts?.gc || 'GC'} Last / Bid-Ask</div>
                  <div className="mt-1 font-mono text-lg font-semibold text-gold-300 tabular-nums">
                    ${fmtPrice(gcLast)}
                  </div>
                  <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                    Bid ${fmtPrice(gcBid)} · Ask ${fmtPrice(gcAsk)}
                  </div>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3">
                  <div className="text-[11px] text-slate-400">{ntFeed.contracts?.mgc || 'MGC'} Micro Last</div>
                  <div className="mt-1 font-mono text-lg font-semibold text-slate-100 tabular-nums">
                    ${fmtPrice(mgcLast)}
                  </div>
                  <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                    Bars synced: {ntFeed.historyBars ?? 0}
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-2 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-slate-400">DOM Order Book Depth ({ntFeed.contracts?.gc})</span>
                {ntFeed.dom && (
                  <span className="font-mono text-slate-300 tabular-nums">
                    Bid Pressure {ntFeed.dom.bidRatioPct}% · {ntFeed.dom.imbalanceLabel}
                  </span>
                )}
              </div>
              {ntFeed.dom && (ntFeed.dom.bids.length > 0 || ntFeed.dom.asks.length > 0) ? (
                <div className="grid grid-cols-2 gap-3 rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3 font-mono text-xs tabular-nums">
                  <div className="space-y-1">
                    <div className="text-[11px] text-emerald-400">Top Bids ({ntFeed.dom.totalBidSize})</div>
                    {ntFeed.dom.bids.map((b, i) => (
                      <div key={`b-${i}`} className="flex justify-between text-slate-300">
                        <span>${fmtPrice(b.price)}</span>
                        <span className="text-emerald-400">{b.size}</span>
                      </div>
                    ))}
                  </div>
                  <div className="space-y-1">
                    <div className="text-[11px] text-red-400">Top Asks ({ntFeed.dom.totalAskSize})</div>
                    {ntFeed.dom.asks.map((a, i) => (
                      <div key={`a-${i}`} className="flex justify-between text-slate-300">
                        <span>${fmtPrice(a.price)}</span>
                        <span className="text-red-400">{a.size}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] px-4 py-3 text-xs text-slate-500">
                  DOM snapshot empty (market may be in closed/settlement window or account lacks Level 2 entitlement).
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {futuresError && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/[0.08] px-5 py-3 text-sm text-red-200">
          {futuresError}
        </div>
      )}

      {/* COMEX GC=F Multi-Timeframe Scanner Strip */}
      <section className="rounded-xl border border-white/[0.08] bg-[#11161d]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-gold-400" />
            <h2 className="font-display text-sm font-semibold text-slate-100">
              COMEX Gold Futures Multi-Timeframe Matrix (GC=F)
            </h2>
          </div>
          <div className="font-mono text-xs text-slate-400 tabular-nums">
            {futuresScan?.updatedAt
              ? `Research updated ${new Date(futuresScan.updatedAt).toLocaleTimeString('en-GB',{timeZone:'Europe/Malta'})} Malta`
              : 'Loading COMEX futures candles...'}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-5">
          {loadingFutures && !futuresScan
            ? [0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="h-16 rounded-lg bg-white/[0.04] animate-pulse" />
              ))
            : futuresScan?.timeframes.map((cell) => {
                const cellTone = verdictTone(cell.verdict);
                const selected = selectedInterval === cell.intervalKey;
                return (
                  <button
                    key={cell.intervalKey}
                    type="button"
                    onClick={() => onSelectInterval(cell.intervalKey)}
                    className={`flex flex-col items-start gap-1 rounded-lg border px-3.5 py-2.5 text-left transition-colors ${cellTone.bg} ${
                      selected ? 'ring-2 ring-gold-400/70 border-transparent' : cellTone.border
                    } hover:brightness-110`}
                  >
                    <div className="flex w-full items-center justify-between">
                      <span className="font-mono text-xs font-semibold text-slate-200">{cell.interval}</span>
                      <span className={`text-[11px] font-bold tracking-wide ${cellTone.text}`}>{cell.verdict}</span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-300 tabular-nums">
                      {cell.score > 0 ? '+' : ''}{cell.score} · RSI {cell.rsi} · ADX {cell.adx}
                    </div>
                  </button>
                );
              })}
        </div>
      </section>

      {/* Active COMEX Futures Decision + Levels Split */}
      {activeFutures && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="space-y-5 rounded-xl border border-white/[0.08] bg-[#11161d] p-6 lg:col-span-7">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.08] pb-4">
              <div>
                <div className="text-xs text-slate-400">
                  {activeFutures.symbolLabel} · {activeFutures.interval} · {activeFutures.regime} Regime · {activeFutures.barsAnalyzed} Completed Bars
                </div>
                <div className="mt-1 flex items-baseline gap-3">
                  <span className="font-mono text-3xl font-semibold text-gold-300 tabular-nums">
                    ${fmtPrice(activeFutures.price)}
                  </span>
                  <span
                    className={`font-mono text-sm font-semibold tabular-nums ${
                      activeFutures.changePct24h >= 0 ? 'text-emerald-400' : 'text-red-400'
                    }`}
                  >
                    {activeFutures.changePct24h >= 0 ? '+' : ''}
                    {activeFutures.changePct24h.toFixed(2)}%
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  {activeFutures.dataSource} · Observed quote {new Date(activeFutures.quoteObservedAt).toLocaleString('en-GB', { timeZone: 'Europe/Malta' })} Malta
                </div>
              </div>

              <div className={`rounded-xl border px-4 py-3 text-right ${tone.bg} ${tone.border}`}>
                <div className={`font-display text-lg font-bold ${tone.text}`}>{activeFutures.verdict}</div>
                <div className="font-mono text-xs text-slate-300 tabular-nums">
                  Score {activeFutures.score > 0 ? '+' : ''}{activeFutures.score} / 100
                </div>
              </div>
            </div>

            {activeFutures.isWeekendClosed && (
              <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/[0.08] px-4 py-3 text-xs text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                <span>
                  COMEX Gold Futures are currently in the weekend settlement window. Readings reflect the latest closed session bars ({activeFutures.barsAnalyzed} bars analyzed) without synthetic weekend ticks.
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3.5">
                <div className="text-[11px] text-slate-500">Public GC=F quote age</div>
                <div className="mt-1 font-mono text-base font-semibold text-slate-100 tabular-nums">
                  {activeFutures.marketStatus?.quoteDelaySeconds ?? '—'}s at retrieval
                </div>
                <div className="font-mono text-[11px] text-amber-300">Delayed · research only</div>
              </div>

              <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3.5">
                <div className="text-[11px] text-slate-500">Micro Gold (MGC · $10/pt)</div>
                <div className="mt-1 font-mono text-base font-semibold text-slate-100 tabular-nums">
                  ${activeFutures.contractRisk.mgcStopRiskUsd.toFixed(0)} Risk / 1 ct
                </div>
                <div className="font-mono text-[11px] text-emerald-400 tabular-nums">
                  TP2 Potential: +${activeFutures.contractRisk.mgcTp2Usd.toFixed(0)}
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3.5">
                <div className="text-[11px] text-slate-500">Full COMEX (GC · $100/pt)</div>
                <div className="mt-1 font-mono text-base font-semibold text-slate-100 tabular-nums">
                  ${activeFutures.contractRisk.gcStopRiskUsd.toFixed(0)} Risk / 1 ct
                </div>
                <div className="font-mono text-[11px] text-emerald-400 tabular-nums">
                  TP2 Potential: +${activeFutures.contractRisk.gcTp2Usd.toFixed(0)}
                </div>
              </div>
            </div>

            <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-4">
              <div className="text-xs text-slate-500">Active Futures Strategy Playbook</div>
              <div className="mt-1 text-sm font-semibold text-slate-100">{activeFutures.matchedStrategy}</div>
              <div className="mt-1 font-mono text-[11px] text-slate-400 tabular-nums">
                VWAP ${fmtPrice(activeFutures.indicators.vwap)} · EMA20 ${fmtPrice(activeFutures.indicators.ema20)} · EMA50 ${fmtPrice(activeFutures.indicators.ema50)} · Volume Ratio {activeFutures.indicators.volumeRatio ?? 1}x
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleSendToRisk}
                className="inline-flex items-center gap-2 rounded-lg bg-gold-500 px-4 py-2.5 text-xs font-semibold text-[#0b0e12] transition-colors hover:bg-gold-400 whitespace-nowrap shrink-0"
              >
                <Calculator className="h-3.5 w-3.5" />
                Estimate Futures Contract Risk
              </button>
              <button
                type="button"
                onClick={() => onOpenChart('GC=F')}
                className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] px-4 py-2.5 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.05] whitespace-nowrap shrink-0"
              >
                <LineChart className="h-3.5 w-3.5" />
                Open Chart
              </button>
            </div>
          </section>

          <section className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#11161d] p-6 lg:col-span-5">
            <div className="space-y-4">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-100">
                  COMEX Futures Key Levels ({activeFutures.direction})
                </h3>
                <p className="text-xs text-slate-400">
                  ATR(14) = <span className="font-mono tabular-nums">${fmtPrice(activeFutures.levels.atr)}</span> · Stop Dist{' '}
                  <span className="font-mono tabular-nums">${fmtPrice(activeFutures.levels.stopDistance)}</span>
                </p>
              </div>

              <dl className="divide-y divide-white/[0.06]">
                <div className="flex items-baseline justify-between py-2.5">
                  <dt className="text-sm text-slate-400">Futures Entry Zone</dt>
                  <dd className="font-mono text-base font-semibold text-slate-100 tabular-nums">
                    ${fmtPrice(activeFutures.levels.entry)}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between py-2.5">
                  <dt className="text-sm text-slate-400">Stop Loss</dt>
                  <dd className="font-mono text-base font-semibold text-red-400 tabular-nums">
                    ${fmtPrice(activeFutures.levels.stopLoss)} ({activeFutures.levels.stopPct.toFixed(2)}%)
                  </dd>
                </div>
                <div className="flex items-baseline justify-between py-2.5">
                  <dt className="text-sm text-slate-400">Take Profit 1 (1.5R)</dt>
                  <dd className="font-mono text-sm font-medium text-emerald-400 tabular-nums">
                    ${fmtPrice(activeFutures.levels.tp1)}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between py-2.5">
                  <dt className="text-sm text-slate-400">Take Profit 2 (2.5R)</dt>
                  <dd className="font-mono text-sm font-medium text-emerald-400 tabular-nums">
                    ${fmtPrice(activeFutures.levels.tp2)}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between py-2.5">
                  <dt className="text-sm text-slate-400">Take Profit 3 (3.5R)</dt>
                  <dd className="font-mono text-sm font-medium text-emerald-300 tabular-nums">
                    ${fmtPrice(activeFutures.levels.tp3)}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="mt-4 overflow-x-auto rounded-lg border border-white/[0.06] bg-[#0b0e12]">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.08] text-slate-400">
                    <th className="px-3 py-2 font-medium">Factor</th>
                    <th className="px-3 py-2 font-medium">Bias</th>
                    <th className="px-3 py-2 text-right font-medium">Score</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {activeFutures.factors.map((f) => (
                    <tr key={f.name}>
                      <td className="px-3 py-2 text-slate-200">{f.name}</td>
                      <td
                        className={`px-3 py-2 font-medium ${
                          f.bias === 'Bullish'
                            ? 'text-emerald-400'
                            : f.bias === 'Bearish'
                              ? 'text-red-400'
                              : 'text-slate-400'
                        }`}
                      >
                        {f.bias}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-slate-300 tabular-nums">
                        {f.score > 0 ? '+' : ''}{f.score}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* COMEX Gold Event-Reaction Study (Point-in-time completed GC=F bars vs BLS/BEA/Fed) */}
      <section className="rounded-xl border border-white/[0.08] bg-[#11161d]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] px-5 py-3.5">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-gold-400" />
              <h2 className="font-display text-sm font-semibold text-slate-100">
                COMEX Gold Event-Reaction &amp; Session Research (GC=F)
              </h2>
            </div>
            <p className="text-xs text-slate-400">
              BLS · BEA · Federal Reserve · Completed COMEX bars · Exchange timezone America/Chicago
            </p>
          </div>
          <div className="font-mono text-xs text-slate-400 tabular-nums">
            {eventStudy
              ? `${filteredEventRows.length}/${eventStudy.events.length} Shown · ${eventStudy.summary.overlappingCount} Overlapping`
              : loadingEvents
                ? 'Computing point-in-time reactions...'
                : 'Unavailable'}
          </div>
        </div>

        {/* Interactive Session, Category, Lookback, and Overlap Research Filters */}
        <div className="flex flex-wrap items-center gap-2.5 border-b border-white/[0.08] bg-[#0d1117] px-5 py-3">
          <div className="flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#0b0e12] p-0.5">
            {([5, 15, 30] as const).map((days) => (
              <button
                key={days}
                type="button"
                onClick={() => void handleLookbackChange(days)}
                className={`rounded px-2.5 py-1 font-mono text-xs font-medium transition-colors whitespace-nowrap ${
                  lookbackDays === days
                    ? 'bg-gold-500/20 text-gold-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {days}d
              </button>
            ))}
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filter by economic release type"
            className="rounded-lg border border-white/[0.08] bg-[#0b0e12] px-2.5 py-1.5 text-xs text-slate-200 focus:border-gold-500/40 focus:outline-none"
          >
            <option value="ALL">All Releases</option>
            <option value="INFLATION">CPI / PPI Inflation</option>
            <option value="JOBS">NFP / JOLTS Jobs</option>
            <option value="GROWTH">PCE / US GDP</option>
            <option value="FED">FOMC / Beige Book</option>
          </select>

          <select
            value={sessionFilter}
            onChange={(e) => setSessionFilter(e.target.value)}
            aria-label="Filter by COMEX trading session"
            className="rounded-lg border border-white/[0.08] bg-[#0b0e12] px-2.5 py-1.5 text-xs text-slate-200 focus:border-gold-500/40 focus:outline-none"
          >
            <option value="ALL">All Exchange Sessions</option>
            <option value="NY COMEX Core">NY COMEX Core (07:20–12:30 CT)</option>
            <option value="NY Afternoon / FOMC">NY Afternoon / FOMC (12:30–16:00 CT)</option>
            <option value="London / Europe">London / Europe (01:00–07:20 CT)</option>
            <option value="Asia / Globex">Asia / Globex (17:00–01:00 CT)</option>
          </select>

          <button
            type="button"
            onClick={() => setIncludeOverlapping((v) => !v)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              includeOverlapping
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                : 'border-white/[0.08] bg-[#0b0e12] text-slate-300 hover:text-slate-100'
            }`}
          >
            {includeOverlapping ? 'Showing Overlapping (±60m)' : 'Clean Non-Overlapping Only'}
          </button>
        </div>

        {loadingEvents && !eventStudy ? (
          <div className="space-y-2 p-5">
            <div className="h-10 rounded-lg bg-white/[0.04] animate-pulse" />
            <div className="h-24 rounded-lg bg-white/[0.04] animate-pulse" />
          </div>
        ) : eventStudy ? (
          <div className="divide-y divide-white/[0.08]">
            <div className="grid grid-cols-2 divide-x divide-white/[0.06] sm:grid-cols-4">
              {filteredHorizonSummary.map((h) => (
                <div key={h.minutes} className="p-4">
                  <div className="text-xs text-slate-400">+{h.minutes}m Horizon (Filtered Sample)</div>
                  <div
                    className={`mt-1 font-mono text-base font-semibold tabular-nums ${
                      h.medianReturnPct === null
                        ? 'text-slate-400'
                        : h.medianReturnPct > 0
                          ? 'text-emerald-400'
                          : h.medianReturnPct < 0
                            ? 'text-red-400'
                            : 'text-slate-200'
                    }`}
                  >
                    Median {fmtPct(h.medianReturnPct)}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                    Mean {fmtPct(h.meanReturnPct)} · n={h.sampleCount} ({h.positiveCount}↑ / {h.negativeCount}↓)
                  </div>
                </div>
              ))}
            </div>

            {filteredEventRows.length === 0 ? (
              <div className="px-5 py-6 text-xs text-slate-400">
                No observed releases match the selected lookback, release category, and session filters. Try widening the lookback window or including overlapping events.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-slate-400">
                      <th className="px-4 py-2.5 font-medium">Release</th>
                      <th className="px-4 py-2.5 font-medium">Session (CT)</th>
                      <th className="px-4 py-2.5 text-right font-medium">Pre Price</th>
                      <th className="px-4 py-2.5 text-right font-medium">+5m</th>
                      <th className="px-4 py-2.5 text-right font-medium">+15m</th>
                      <th className="px-4 py-2.5 text-right font-medium">+30m</th>
                      <th className="px-4 py-2.5 text-right font-medium">+60m</th>
                      <th className="px-4 py-2.5 text-right font-medium">60m Excursion</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {filteredEventRows.map((ev) => {
                      const r5 = ev.reactions.find((r) => r.minutes === 5)?.returnPct ?? null;
                      const r15 = ev.reactions.find((r) => r.minutes === 15)?.returnPct ?? null;
                      const r30 = ev.reactions.find((r) => r.minutes === 30)?.returnPct ?? null;
                      const r60 = ev.reactions.find((r) => r.minutes === 60)?.returnPct ?? null;
                      const retColor = (val: number | null) =>
                        val === null
                          ? 'text-slate-500'
                          : val > 0
                            ? 'text-emerald-400'
                            : val < 0
                              ? 'text-red-400'
                              : 'text-slate-300';
                      return (
                        <tr key={ev.id} className="hover:bg-white/[0.02]">
                          <td className="px-4 py-2.5">
                            <div className="font-medium text-slate-100">{ev.category}</div>
                            <div className="text-[11px] text-slate-400">
                              {ev.source}
                              {ev.resolution ? ` · ${ev.resolution} bars` : ''}
                              {ev.overlapping ? ' · Overlapping (±60m)' : ''}
                              {ev.status === 'closed_or_outside_window' ? ' · Closed / outside bar window' : ''}
                            </div>
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[11px] text-slate-300 whitespace-nowrap tabular-nums">
                            <div>{ev.exchangeSession}</div>
                            <div className="text-slate-500">{ev.sessionBucket}</div>
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono text-slate-200 tabular-nums">
                            {ev.baselinePrice !== null ? `$${fmtPrice(ev.baselinePrice)}` : '—'}
                          </td>
                          <td className={`px-4 py-2.5 text-right font-mono tabular-nums ${retColor(r5)}`}>{fmtPct(r5)}</td>
                          <td className={`px-4 py-2.5 text-right font-mono tabular-nums ${retColor(r15)}`}>{fmtPct(r15)}</td>
                          <td className={`px-4 py-2.5 text-right font-mono tabular-nums ${retColor(r30)}`}>{fmtPct(r30)}</td>
                          <td className={`px-4 py-2.5 text-right font-mono tabular-nums ${retColor(r60)}`}>{fmtPct(r60)}</td>
                          <td className="px-4 py-2.5 text-right font-mono text-[11px] text-slate-300 whitespace-nowrap tabular-nums">
                            {ev.excursionHighPct !== null && ev.excursionLowPct !== null
                              ? `${fmtPct(ev.excursionLowPct)} / ${fmtPct(ev.excursionHighPct)}`
                              : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="px-5 py-3 text-[11px] text-slate-400">
              Historical scheduled-release returns from completed COMEX GC=F bars ({eventStudy.candles5mCount} 5m / {eventStudy.candles15mCount} 15m bars). Missing or closed-session baselines remain &ldquo;—&rdquo;; bar publication timing is assumed, not audited; reactions are not trade returns or win probabilities.
            </div>
          </div>
        ) : (
          <div className="px-5 py-6 text-xs text-slate-400">
            Event-reaction study temporarily unavailable. Click Refresh Futures above to retry.
          </div>
        )}
      </section>
    </div>
  );
};

export default FuturesDecisionPanel;

