import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ExternalLink,
  RefreshCw,
  Settings2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  DEFAULT_TIMESFM_FEED_URL,
  fetchTimesFmForecast,
  loadTimesFmEndpoint,
  saveTimesFmEndpoint,
} from '../services/timesfmService';
import {
  LiveSignal,
  TimesFmForecastResponse,
  TimesFmTimeframeForecast,
} from '../types';

interface TimesFmPanelProps {
  liveSignal: LiveSignal | null;
  onSummaryChange?: (summary: {
    bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    expectedMovePct: number;
    interval: string;
  } | null) => void;
}

function fmtUsd(val: number): string {
  return val.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fmtAge(iso: string): string {
  const diffMin = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.round(diffMin / 60);
  return `${hrs}h ago`;
}

const ForecastFanChart: React.FC<{ data: TimesFmTimeframeForecast }> = ({ data }) => {
  const width = 760;
  const height = 250;
  const padL = 62;
  const padR = 18;
  const padT = 18;
  const padB = 28;

  const geometry = useMemo(() => {
    const hist = data.history;
    const fc = data.forecast;
    if (hist.length < 2 || fc.length === 0) return null;

    const allVals: number[] = [
      ...hist.map((h) => h.close),
      ...fc.flatMap((p) => [p.q10, p.q50, p.q90]),
    ];
    const minRaw = Math.min(...allVals);
    const maxRaw = Math.max(...allVals);
    const margin = Math.max((maxRaw - minRaw) * 0.12, 1.0);
    const minVal = minRaw - margin;
    const maxVal = maxRaw + margin;
    const totalPoints = hist.length + fc.length;

    const xAt = (idx: number) =>
      padL + (idx / Math.max(1, totalPoints - 1)) * (width - padL - padR);
    const yAt = (val: number) =>
      padT + ((maxVal - val) / Math.max(0.0001, maxVal - minVal)) * (height - padT - padB);

    const histPath = hist
      .map((h, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yAt(h.close).toFixed(1)}`)
      .join(' ');

    const anchorX = xAt(hist.length - 1);
    const anchorY = yAt(hist[hist.length - 1].close);

    const fcMedianPath = [
      `M${anchorX.toFixed(1)},${anchorY.toFixed(1)}`,
      ...fc.map(
        (p, i) => `L${xAt(hist.length + i).toFixed(1)},${yAt(p.q50).toFixed(1)}`
      ),
    ].join(' ');

    const upperPts = [
      `${anchorX.toFixed(1)},${anchorY.toFixed(1)}`,
      ...fc.map((p, i) => `${xAt(hist.length + i).toFixed(1)},${yAt(p.q90).toFixed(1)}`),
    ];
    const lowerPts = [
      ...fc
        .map((p, i) => `${xAt(hist.length + i).toFixed(1)},${yAt(p.q10).toFixed(1)}`)
        .reverse(),
      `${anchorX.toFixed(1)},${anchorY.toFixed(1)}`,
    ];
    const bandPath = `M${upperPts.join(' L')} L${lowerPts.join(' L')} Z`;

    const gridLevels = [0, 0.25, 0.5, 0.75, 1].map((t) => {
      const val = minVal + (maxVal - minVal) * (1 - t);
      return { y: yAt(val), val };
    });

    return {
      histPath,
      fcMedianPath,
      bandPath,
      anchorX,
      anchorY,
      endX: xAt(totalPoints - 1),
      endY: yAt(fc[fc.length - 1].q50),
      gridLevels,
    };
  }, [data]);

  if (!geometry) return null;

  const isBull = data.bias === 'BULLISH';
  const isBear = data.bias === 'BEARISH';
  const strokeColor = isBull ? '#34d399' : isBear ? '#f87171' : '#e5be5c';
  const fillColor = isBull
    ? 'rgba(52, 211, 153, 0.14)'
    : isBear
      ? 'rgba(248, 113, 113, 0.14)'
      : 'rgba(229, 190, 92, 0.14)';

  return (
    <div className="overflow-x-auto rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full min-w-[540px]"
        role="img"
        aria-label={`TimesFM 2.5 forecast chart for COMEX GC=F ${data.interval}`}
      >
        {geometry.gridLevels.map((g, idx) => (
          <g key={idx}>
            <line
              x1={padL}
              y1={g.y}
              x2={width - padR}
              y2={g.y}
              stroke="rgba(255,255,255,0.06)"
              strokeDasharray="3 4"
            />
            <text
              x={padL - 8}
              y={g.y + 3.5}
              textAnchor="end"
              fill="#64748b"
              fontSize="10"
              fontFamily="IBM Plex Mono, monospace"
            >
              ${g.val.toFixed(0)}
            </text>
          </g>
        ))}

        {/* Vertical divider between actual closes and forecast horizon */}
        <line
          x1={geometry.anchorX}
          y1={padT}
          x2={geometry.anchorX}
          y2={height - padB}
          stroke="rgba(229,190,92,0.35)"
          strokeDasharray="4 4"
        />
        <text
          x={geometry.anchorX + 6}
          y={padT + 10}
          fill="#d4a843"
          fontSize="10"
          fontFamily="IBM Plex Mono, monospace"
        >
          Forecast →
        </text>

        {/* q10–q90 quantile cone */}
        <path d={geometry.bandPath} fill={fillColor} />

        {/* Historical closes */}
        <path
          d={geometry.histPath}
          fill="none"
          stroke="#cbd5e1"
          strokeWidth="2"
          strokeLinejoin="round"
        />

        {/* Projected q50 median */}
        <path
          d={geometry.fcMedianPath}
          fill="none"
          stroke={strokeColor}
          strokeWidth="2.2"
          strokeDasharray="6 3"
          strokeLinejoin="round"
        />

        <circle cx={geometry.anchorX} cy={geometry.anchorY} r="3.5" fill="#d4a843" />
        <circle cx={geometry.endX} cy={geometry.endY} r="4" fill={strokeColor} />

        <text
          x={padL}
          y={height - 8}
          fill="#64748b"
          fontSize="10"
          fontFamily="IBM Plex Mono, monospace"
        >
          Last {data.history.length} closed candles
        </text>
        <text
          x={width - padR}
          y={height - 8}
          textAnchor="end"
          fill="#94a3b8"
          fontSize="10"
          fontFamily="IBM Plex Mono, monospace"
        >
          +{data.horizonBars} bars ({data.interval}) · Shaded band = q10–q90
        </text>
      </svg>
    </div>
  );
};

const TimesFmPanel: React.FC<TimesFmPanelProps> = ({ liveSignal, onSummaryChange }) => {
  const [endpointUrl, setEndpointUrl] = useState<string>(() => loadTimesFmEndpoint());
  const [draftUrl, setDraftUrl] = useState<string>(() => loadTimesFmEndpoint());
  const [showSettings, setShowSettings] = useState<boolean>(false);

  const [data, setData] = useState<TimesFmForecastResponse | null>(null);
  const [selectedTf, setSelectedTf] = useState<string>('1h');
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const loadForecast = useCallback(
    async (targetUrl?: string) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchTimesFmForecast(targetUrl || endpointUrl);
        setData(res);
        const tfKeys = Object.keys(res.timeframes);
        const activeKey = res.timeframes[selectedTf] ? selectedTf : tfKeys[0];
        if (activeKey && activeKey !== selectedTf) setSelectedTf(activeKey);
        const chosen = activeKey ? res.timeframes[activeKey] : null;
        if (chosen && onSummaryChange) {
          onSummaryChange({
            bias: chosen.bias,
            expectedMovePct: chosen.expectedMovePct,
            interval: chosen.interval,
          });
        }
      } catch (err: any) {
        setData(null);
        setError(err?.message || 'Unable to fetch TimesFM 2.5 forecast feed.');
        if (onSummaryChange) onSummaryChange(null);
      } finally {
        setLoading(false);
      }
    },
    [endpointUrl, selectedTf, onSummaryChange]
  );

  useEffect(() => {
    loadForecast(endpointUrl);
    const id = window.setInterval(() => loadForecast(endpointUrl), 5 * 60 * 1000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpointUrl]);

  const activeForecast = data?.timeframes?.[selectedTf] || null;

  useEffect(() => {
    if (activeForecast && onSummaryChange) {
      onSummaryChange({
        bias: activeForecast.bias,
        expectedMovePct: activeForecast.expectedMovePct,
        interval: activeForecast.interval,
      });
    }
  }, [activeForecast, onSummaryChange]);

  const handleSaveEndpoint = () => {
    const saved = saveTimesFmEndpoint(draftUrl);
    setEndpointUrl(saved);
    setDraftUrl(saved);
    setShowSettings(false);
  };

  const handleResetEndpoint = () => {
    const saved = saveTimesFmEndpoint(DEFAULT_TIMESFM_FEED_URL);
    setEndpointUrl(saved);
    setDraftUrl(saved);
    setShowSettings(false);
  };

  const confluenceStatus = useMemo(() => {
    if (!activeForecast || !liveSignal) return null;
    if (liveSignal.verdict === 'NEUTRAL' || activeForecast.bias === 'NEUTRAL') {
      return {
        label: 'MIXED / NEUTRAL',
        tone: 'text-slate-300 border-white/[0.1] bg-white/[0.04]',
        note: 'Either the signal engine or TimesFM 2.5 is currently inside its neutral range.',
      };
    }
    const signalBull = liveSignal.verdict.includes('BUY');
    const tfmBull = activeForecast.bias === 'BULLISH';
    if (signalBull === tfmBull) {
      return {
        label: 'CONFLUENCE CONFIRMED',
        tone: 'text-emerald-300 border-emerald-500/35 bg-emerald-500/10',
        note: `Both the deterministic desk (${liveSignal.verdict}) and TimesFM 2.5 (${activeForecast.bias}) align.`,
      };
    }
    return {
      label: 'DIVERGENCE WARNING',
      tone: 'text-amber-300 border-amber-500/35 bg-amber-500/10',
      note: `Desk signals ${liveSignal.verdict}, while TimesFM 2.5 projects ${activeForecast.bias} over the next ${activeForecast.horizonBars} bars.`,
    };
  }, [activeForecast, liveSignal]);

  const isNotPublished = error?.startsWith('TIMESFM_NOT_PUBLISHED');

  return (
    <section className="rounded-xl border border-white/[0.08] bg-[#11161d] p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.08] pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Activity className="h-4 w-4 text-gold-400" />
            <h2 className="font-display text-base font-semibold text-slate-100">
              TimesFM 2.5 COMEX Forecast
            </h2>
            <span className="font-mono text-[11px] text-slate-400">
              200M Params · Boyapati13/timesfm
            </span>
          </div>
          <p className="text-xs text-slate-400">
            Zero-shot foundation-model quantile forecast (q10 / q50 / q90) executed externally on GitHub Actions or your own FastAPI server—keeps the APK small and fast.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowSettings((s) => !s)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] px-3 py-2 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.05]"
          >
            <Settings2 className="h-3.5 w-3.5" />
            Endpoint
          </button>
          <button
            type="button"
            onClick={() => loadForecast(endpointUrl)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gold-500/35 bg-gold-500/10 px-3 py-2 text-xs font-medium text-gold-300 transition-colors hover:bg-gold-500/20 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {showSettings && (
        <div className="rounded-lg border border-white/[0.08] bg-[#0b0e12] p-4 space-y-3">
          <label className="block text-xs font-medium text-slate-200">
            TimesFM JSON Feed / FastAPI Endpoint URL
          </label>
          <input
            type="url"
            value={draftUrl}
            onChange={(e) => setDraftUrl(e.target.value)}
            placeholder={DEFAULT_TIMESFM_FEED_URL}
            className="w-full rounded-lg border border-white/[0.1] bg-[#11161d] px-3 py-2 font-mono text-xs text-slate-100 focus:border-gold-500/50 focus:outline-none"
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSaveEndpoint}
              className="rounded-lg bg-gold-500 px-3.5 py-1.5 text-xs font-semibold text-[#0b0e12] hover:bg-gold-400"
            >
              Save &amp; Reload
            </button>
            <button
              type="button"
              onClick={handleResetEndpoint}
              className="rounded-lg border border-white/[0.1] px-3 py-1.5 text-xs text-slate-300 hover:bg-white/[0.05]"
            >
              Reset to GitHub Feed
            </button>
          </div>
          <p className="text-[11px] text-slate-500">
            Trading-bar horizons (not calendar-time predictions). Supports either the scheduled GitHub <code className="text-slate-300">timesfm-data/forecast.json</code> feed or your self-hosted <code className="text-slate-300">timesfm_service/server.py</code> endpoint.
          </p>
        </div>
      )}

      {loading && !data && (
        <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] px-5 py-10 text-center text-xs text-slate-400">
          Loading latest TimesFM 2.5 forecast...
        </div>
      )}

      {error && !data && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-5 space-y-3">
          <div className="text-sm font-semibold text-amber-300">
            {isNotPublished
              ? 'Waiting for first TimesFM 2.5 run'
              : 'TimesFM 2.5 feed unavailable'}
          </div>
          <p className="text-xs leading-relaxed text-slate-300">
            {isNotPublished
              ? 'This app never displays fake model predictions. Push the new workflow to GitHub, then open Actions → "Run TimesFM 2.5 COMEX Forecast" → Run workflow. Once finished, COMEX q10/q50/q90 research forecasts will appear automatically here and inside your Android APK every hour.'
              : error}
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <a
              href="https://github.com/Boyapati13/Gold-ai-commander/actions"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg bg-gold-500 px-3.5 py-2 text-xs font-semibold text-[#0b0e12] hover:bg-gold-400"
            >
              Open GitHub Actions
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <a
              href="https://github.com/Boyapati13/timesfm"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-white/[0.05]"
            >
              View Boyapati13/timesfm
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      )}

      {data && activeForecast && (
        <div className="space-y-5">
          {/* Timeframe tabs + freshness */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {Object.values(data.timeframes).map((tf) => {
                const isSelected = tf.intervalKey === activeForecast.intervalKey;
                return (
                  <button
                    key={tf.intervalKey}
                    type="button"
                    onClick={() => setSelectedTf(tf.intervalKey)}
                    className={`rounded-lg border px-3 py-1.5 font-mono text-xs font-medium transition-colors ${
                      isSelected
                        ? 'border-gold-500/50 bg-gold-500/15 text-gold-300'
                        : 'border-white/[0.08] bg-[#0b0e12] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {tf.interval} · {tf.bias === 'BULLISH' ? '↑' : tf.bias === 'BEARISH' ? '↓' : '→'}{' '}
                    {tf.expectedMovePct >= 0 ? '+' : ''}
                    {tf.expectedMovePct.toFixed(2)}%
                  </button>
                );
              })}
            </div>
            <div className="font-mono text-[11px] text-slate-500 tabular-nums">
              Updated {fmtAge(data.updatedAt)} · {data.model}
            </div>
          </div>

          {/* KPI strip */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-4">
              <div className="text-[11px] text-slate-500">Projected Bias</div>
              <div
                className={`mt-1 inline-flex items-center gap-1.5 font-display text-lg font-bold ${
                  activeForecast.bias === 'BULLISH'
                    ? 'text-emerald-400'
                    : activeForecast.bias === 'BEARISH'
                      ? 'text-red-400'
                      : 'text-gold-300'
                }`}
              >
                {activeForecast.bias === 'BULLISH' && <TrendingUp className="h-4 w-4" />}
                {activeForecast.bias === 'BEARISH' && <TrendingDown className="h-4 w-4" />}
                {activeForecast.bias}
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                +{activeForecast.horizonBars} {activeForecast.interval} bars ahead
              </div>
            </div>

            <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-4">
              <div className="text-[11px] text-slate-500">Median Target (q50)</div>
              <div className="mt-1 font-mono text-lg font-semibold text-slate-100 tabular-nums">
                ${fmtUsd(activeForecast.targetPrice)}
              </div>
              <div
                className={`mt-0.5 font-mono text-[11px] tabular-nums ${
                  activeForecast.expectedMoveUsd >= 0 ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {activeForecast.expectedMoveUsd >= 0 ? '+' : ''}
                ${fmtUsd(activeForecast.expectedMoveUsd)} ({activeForecast.expectedMovePct >= 0 ? '+' : ''}
                {activeForecast.expectedMovePct.toFixed(2)}%)
              </div>
            </div>

            <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-4">
              <div className="text-[11px] text-slate-500">Uncertainty Band (q10–q90)</div>
              <div className="mt-1 font-mono text-sm font-semibold text-slate-100 tabular-nums">
                ${fmtUsd(activeForecast.targetQ10)} – ${fmtUsd(activeForecast.targetQ90)}
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                Spread {activeForecast.bandWidthPct.toFixed(2)}%
              </div>
            </div>

            <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-4">
              <div className="text-[11px] text-slate-500">Last Closed Context Bar</div>
              <div className="mt-1 font-mono text-lg font-semibold text-slate-100 tabular-nums">
                ${fmtUsd(activeForecast.lastClose)}
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                {activeForecast.contextBars} bars context
              </div>
            </div>
          </div>

          {confluenceStatus && (
            <div className={`rounded-lg border px-4 py-3 text-xs ${confluenceStatus.tone}`}>
              <span className="font-bold">{confluenceStatus.label}:</span> {confluenceStatus.note}
            </div>
          )}

          <ForecastFanChart data={activeForecast} />
        </div>
      )}
    </section>
  );
};

export default TimesFmPanel;

