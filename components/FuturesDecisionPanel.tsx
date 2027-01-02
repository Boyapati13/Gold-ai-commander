import {assessBrokerSnapshot} from '../research/broker-readiness.js';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  LogOut,
  Plug,
  RefreshCw,
} from 'lucide-react';
import {
  disconnectNinjaTrader,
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
  NinjaTraderGoldFeed,
  NinjaTraderStatus,
  ScannerResponse,
  AssetSymbol,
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
  onRefreshScanner,
  selectedInterval,
}) => {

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

  useEffect(()=>{void loadBrokerAndFeed();return()=>{++brokerRequest.current;};},[loadBrokerAndFeed]);
  const refreshFutures=()=>{onRefreshScanner();void loadBrokerAndFeed();};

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
              disabled={connecting}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#161c25] px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-[#1e2632] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${connecting ? 'animate-spin' : ''}`} />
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

    </div>
  );
};

export default FuturesDecisionPanel;
