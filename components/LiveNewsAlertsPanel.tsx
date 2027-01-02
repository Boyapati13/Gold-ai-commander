import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Copy,
  Newspaper,
  RefreshCw,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { fetchGoldNewsAlerts } from '../services/signalService';
import { playNewsChime } from '../utils/alertAudio';
import { NewsAlertItem, NewsAlertsResponse, NewsAlertsSummary, MonitorStatus, ScreenNotice } from '../types';
import { collectNewsNotices } from '../utils/screenNotifications.js';

interface LiveNewsAlertsPanelProps {
  soundEnabled: boolean;
  noticesEnabled: boolean;
  onNotices: (entries: ScreenNotice[]) => number;
  onMonitorStatus: (status: MonitorStatus) => void;
  onSummaryChange?: (summary: NewsAlertsSummary | null) => void;
}

type NewsFilter = 'ALL' | 'HIGH' | 'BULLISH' | 'BEARISH';

function formatAge(ageMinutes: number): string {
  if (ageMinutes < 1) return 'Just now';
  if (ageMinutes < 60) return `${ageMinutes}m ago`;
  const hrs = Math.floor(ageMinutes / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

const LiveNewsAlertsPanel: React.FC<LiveNewsAlertsPanelProps> = ({
  soundEnabled,
  onSummaryChange,
  noticesEnabled, onNotices, onMonitorStatus,
}) => {
  const [data, setData] = useState<NewsAlertsResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<NewsFilter>('ALL');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const busyRef = useRef(false);
  const deliveryRef = useRef({noticesEnabled,onNotices,onMonitorStatus});
  deliveryRef.current={noticesEnabled,onNotices,onMonitorStatus};
  const initializedRef = useRef<boolean>(false);
  const soundEnabledRef = useRef<boolean>(soundEnabled);
  const onSummaryChangeRef = useRef(onSummaryChange);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    onSummaryChangeRef.current = onSummaryChange;
  }, [onSummaryChange]);

  const loadNews = useCallback(async (force = false) => {
    if(busyRef.current)return;
    busyRef.current=true;
    if (!initializedRef.current) setIsLoading(true);
    else setIsRefreshing(true);
    setError(null);
    try {
      const res = await fetchGoldNewsAlerts(force);
      if (!res.sourcesUsed?.length || !Number.isFinite(Date.parse(res.updatedAt)) || Date.parse(res.updatedAt)>Date.now()+5000 || Date.now()-Date.parse(res.updatedAt)>5*60_000) throw new Error('News feed unavailable or stale');
      setData(res);
      if (onSummaryChangeRef.current) {
        onSummaryChangeRef.current(res.summary);
      }

      const delivery=deliveryRef.current;
      delivery.onMonitorStatus({state:delivery.noticesEnabled?'available':'paused',at:res.updatedAt});
      const added=delivery.noticesEnabled?delivery.onNotices(collectNewsNotices(res)):0;
      if(added && soundEnabledRef.current) void playNewsChime();
      initializedRef.current = true;
    } catch (err: any) {
      setData(null);
      onSummaryChangeRef.current?.(null);
      setError('News sources unavailable. Try refreshing.');
      deliveryRef.current.onMonitorStatus({state:'unavailable'});
    } finally {
      busyRef.current=false;
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadNews(false);
    const id = window.setInterval(() => loadNews(false), 120 * 1000);
    const resume=()=>{if(!document.hidden)void loadNews(false);};
    document.addEventListener('visibilitychange',resume);
    return () => {window.clearInterval(id);document.removeEventListener('visibilitychange',resume);};
  }, [loadNews]);
  useEffect(()=>{ if(data){onMonitorStatus({state:noticesEnabled?'available':'paused',at:data.updatedAt});if(noticesEnabled)onNotices(collectNewsNotices(data));} },[noticesEnabled,data]);

  const handleCopyHeadline = async (item: NewsAlertItem) => {
    const tag =
      item.bias === 'BULLISH'
        ? 'BULLISH HEADLINE'
        : item.bias === 'BEARISH'
          ? 'BEARISH HEADLINE'
          : 'NEWS UPDATE';
    const text = `[XAU/USD ${item.impact} ${tag}] ${item.title}\nSource: ${item.source} (${formatAge(item.ageMinutes)}) | Category: ${item.category}\n${item.url}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(item.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === item.id ? null : prev)), 1800);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  const alerts = data?.alerts ?? [];
  const filtered = alerts.filter((a) => {
    if (filter === 'HIGH') return a.impact === 'HIGH';
    if (filter === 'BULLISH') return a.bias === 'BULLISH';
    if (filter === 'BEARISH') return a.bias === 'BEARISH';
    return true;
  });

  const summary = data?.summary;
  const biasTone =
    summary?.bias === 'BULLISH'
      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
      : summary?.bias === 'BEARISH'
        ? 'border-red-500/35 bg-red-500/10 text-red-300'
        : 'border-white/[0.12] bg-white/[0.04] text-slate-300';

  return (
    <section className="rounded-xl border border-white/[0.08] bg-[#11161d] p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.08] pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Newspaper className="h-4 w-4 text-gold-400" />
            <h2 className="font-display text-base font-semibold text-slate-100">
              Live Gold News · Headline sentiment
            </h2>
            <span className="font-mono text-[11px] text-slate-400">
              Headline research
            </span>
          </div>
          <p className="text-xs text-slate-400">
            {summary?.summaryNote ??
              'Gold, Federal Reserve, US dollar and geopolitical headlines.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {summary && (
            <div
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-bold tracking-wide ${biasTone}`}
            >
              {summary.bias === 'BULLISH' ? (
                <TrendingUp className="h-3.5 w-3.5" />
              ) : summary.bias === 'BEARISH' ? (
                <TrendingDown className="h-3.5 w-3.5" />
              ) : null}
              <span>{summary.actionLabel}</span>
              <span className="font-mono tabular-nums">
                {summary.netScore > 0 ? '+' : ''}
                {summary.netScore}
              </span>
            </div>
          )}

          <button
            onClick={() => loadNews(true)}
            disabled={isLoading || isRefreshing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#161c25] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-[#1e2632] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            Refresh News
          </button>
        </div>
      </div>

      {/* Filter Bar & Live Counts */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0b0e12] p-1">
          {[
            { key: 'ALL' as NewsFilter, label: `All (${summary?.totalHeadlines ?? 0})` },
            { key: 'HIGH' as NewsFilter, label: `High Impact (${summary?.highImpactCount ?? 0})` },
            { key: 'BULLISH' as NewsFilter, label: `Bullish (${summary?.bullishCount ?? 0})` },
            { key: 'BEARISH' as NewsFilter, label: `Bearish (${summary?.bearishCount ?? 0})` },
          ].map((tab) => (
            <button
              key={tab.key}
              onClick={() => setFilter(tab.key)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                filter === tab.key
                  ? 'bg-white/[0.1] text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="font-mono text-[11px] text-slate-500 tabular-nums">
          {data?.updatedAt
            ? `Synced ${new Date(data.updatedAt).toISOString().slice(11, 16)} UTC · ${data.sourcesUsed.join(' / ')}`
            : 'Syncing live RSS feeds...'}
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-500/25 bg-red-500/[0.07] px-4 py-3 text-xs text-red-200">
          {error}
        </div>
      )}

      {isLoading ? (
        <div className="space-y-2.5 py-1">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-16 rounded-lg bg-white/[0.04] animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] px-4 py-6 text-center text-xs text-slate-400">
          No headlines match this filter right now. Try switching to All or refreshing.
        </div>
      ) : (
        <div className="max-h-[420px] overflow-y-auto divide-y divide-white/[0.06] rounded-lg border border-white/[0.06] bg-[#0b0e12]">
          {filtered.map((item) => {
            const isBull = item.bias === 'BULLISH';
            const isBear = item.bias === 'BEARISH';
            return (
              <div
                key={item.id}
                className="flex flex-col gap-2 px-4 py-3.5 transition-colors hover:bg-white/[0.02] sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono">
                    <span
                      className={`rounded border px-1.5 py-0.5 font-bold tracking-wide ${
                        isBull
                          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                          : isBear
                            ? 'border-red-500/35 bg-red-500/10 text-red-300'
                            : 'border-white/[0.12] bg-white/[0.04] text-slate-400'
                      }`}
                    >
                      {isBull ? 'BULLISH BIAS' : isBear ? 'BEARISH BIAS' : 'NEUTRAL'}
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.5 font-semibold ${
                        item.impact === 'HIGH'
                          ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                          : item.impact === 'MEDIUM'
                            ? 'border-white/[0.12] text-slate-300'
                            : 'border-white/[0.08] text-slate-500'
                      }`}
                    >
                      {item.impact}
                    </span>
                    <span className="text-slate-400">{item.category}</span>
                    <span className="text-slate-600">·</span>
                    <span className="text-slate-400">{item.source}</span>
                    <span className="text-slate-600">·</span>
                    <span className="text-slate-500 tabular-nums">
                      {formatAge(item.ageMinutes)}
                    </span>
                  </div>

                  <a
                    href={/^https?:\/\//i.test(item.url) ? item.url : undefined}
                    target="_blank"
                    rel="noreferrer"
                    className="group inline-flex items-start gap-1.5 text-sm font-medium text-slate-100 hover:text-gold-300"
                  >
                    <span className="leading-snug">{item.title}</span>
                    <ArrowUpRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500 group-hover:text-gold-400" />
                  </a>

                  {item.matchedTerms.length > 0 && (
                    <div className="flex flex-wrap gap-x-2.5 gap-y-1 font-mono text-[10px] text-slate-500">
                      {item.matchedTerms.map((term) => (
                        <span
                          key={term}
                          className={
                            term.startsWith('+') ? 'text-emerald-400/80' : 'text-red-400/80'
                          }
                        >
                          {term}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-2 sm:pt-1">
                  <button
                    onClick={() => handleCopyHeadline(item)}
                    title="Copy formatted news alert"
                    className="inline-flex items-center gap-1 rounded-md border border-white/[0.1] px-2.5 py-1 text-[11px] font-medium text-slate-300 transition-colors hover:bg-white/[0.06]"
                  >
                    {copiedId === item.id ? (
                      <Check className="h-3 w-3 text-emerald-400" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    {copiedId === item.id ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <p className="text-[11px] text-slate-500">
        Rule-based news bias scores recent headlines for directional catalyst risk (auto-refreshes every 2m). Always confirm price reaction and market hours before placing a trade.
      </p>
    </section>
  );
};

export default LiveNewsAlertsPanel;

