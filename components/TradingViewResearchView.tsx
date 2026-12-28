import React, { useRef, useState } from 'react';
import { ClipboardCopy, ExternalLink, ShieldCheck, BookOpen, ChartCandlestick, Check, Info } from 'lucide-react';
import {
  TRADINGVIEW_MCP_URL, TRADINGVIEW_MCP_DOCS, TRADINGVIEW_TERMS, RESEARCH_SYMBOLS,
  RESEARCH_TIMEFRAMES, RESEARCH_TASKS, CODEX_SETUP, buildTradingViewResearchPrompt,
  tradingViewChartUrl,
} from '../research/tradingview-research.js';

const panel = 'rounded-xl border border-white/[0.09] bg-[#11161d] p-4 sm:p-5';
const field = 'w-full rounded-lg border border-white/[0.12] bg-[#0b0e12] px-3 py-2.5 text-sm text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-500';
const button = 'inline-flex items-center justify-center gap-2 rounded-lg border border-white/[0.12] bg-white/[0.04] px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-gold-500/40 hover:text-gold-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-500';

function CopyBox({ label, value, rows = 4 }: { label: string; value: string; rows?: number }) {
  const textRef = useRef<HTMLTextAreaElement>(null);
  const [status, setStatus] = useState('');
  const copy = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(value);
      setStatus('Copied');
    } catch {
      // A standalone APK / non-HTTPS browser may not have clipboard permission.
      textRef.current?.focus();
      textRef.current?.select();
      setStatus('Text selected — copy it using your device.');
    }
  };
  return <div className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <label className="text-xs font-medium text-slate-300">{label}</label>
      <button type="button" className={button} onClick={copy}>
        {status === 'Copied' ? <Check className="h-3.5 w-3.5" /> : <ClipboardCopy className="h-3.5 w-3.5" />}
        Copy
      </button>
    </div>
    <textarea ref={textRef} readOnly aria-label={label} rows={rows}
      className={`${field} font-mono text-xs leading-relaxed resize-y`} value={value}
      onFocus={() => setStatus('')} />
    {status && <p role="status" className="text-xs text-gold-300">{status}</p>}
  </div>;
}

const TradingViewResearchView: React.FC = () => {
  const [symbol, setSymbol] = useState('COMEX:GC1!');
  const [timeframe, setTimeframe] = useState('5m');
  const [task, setTask] = useState('connection');
  const prompt = buildTradingViewResearchPrompt({ task, symbol, timeframe });

  return <section className="mx-auto max-w-6xl space-y-5 p-3 sm:p-6 lg:p-8" aria-label="TradingView personal research">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="flex items-center gap-2 text-xs font-medium text-gold-400"><BookOpen className="h-4 w-4"/> Personal research</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-100">TradingView MCP</h1>
        <p className="mt-2 max-w-2xl text-sm text-slate-400">Review gold charts, economic events and Pine strategies in your own authorized AI client. This desk prepares requests; it does not connect to or pull market data from TradingView.</p>
      </div>
      <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-xs font-medium text-amber-300"><Info className="h-3.5 w-3.5" /> Personal-client connection · not verified here</span>
    </header>

    <div className="grid gap-4 lg:grid-cols-[1fr_1.15fr]">
      <div className={`${panel} space-y-5`}>
        <div className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-gold-400" /><h2 className="text-base font-semibold">Connect your personal AI client</h2></div>
        <p className="text-sm text-slate-400">A compatible paid TradingView plan is required. OAuth sign-in happens in your AI client, not here. No credentials or tokens belong in this app. Tool availability, quotas and data delays are determined by TradingView and your exchange entitlements.</p>
        <div className="space-y-2">
          <CopyBox key="url" label="Official MCP server URL" value={TRADINGVIEW_MCP_URL} rows={2} />
          <ol className="list-decimal space-y-2 pl-5 text-sm text-slate-300">
            <li>In ChatGPT or Codex, open Settings → Plugins → Add → MCPs → Add MCP Server (where available).</li>
            <li>Choose Streamable HTTP, enter the URL, then use Authenticate to sign in to TradingView via OAuth 2.1.</li>
            <li>Use only read-only research tools; disable all write and trading tools. Set the client not to use conversations for model training.</li>
          </ol>
        </div>
        <CopyBox key="config" label="Optional Codex config (read-only research allowlist)" value={CODEX_SETUP} rows={5} />
        <p className="text-xs leading-relaxed text-slate-500">Add the snippet to your own Codex config, then run <code className="text-slate-300">codex mcp login tradingview</code>. Do not paste credentials into the snippet.</p>
        <div className="flex flex-wrap gap-2">
          <a className={button} target="_blank" rel="noopener noreferrer" href={TRADINGVIEW_MCP_DOCS}><ExternalLink className="h-3.5 w-3.5"/> Official setup guide</a>
          <a className={button} target="_blank" rel="noopener noreferrer" href={TRADINGVIEW_TERMS}><ExternalLink className="h-3.5 w-3.5"/> Usage terms</a>
        </div>
      </div>
      <div className={`${panel} space-y-4`}>
        <div className="flex items-center gap-2"><ChartCandlestick className="h-5 w-5 text-gold-400"/><h2 className="text-base font-semibold">Prepare a research request</h2></div>
        <div className="rounded-lg border border-gold-500/25 bg-gold-500/[0.05] p-3 space-y-1">
          <h3 className="text-sm font-semibold text-gold-300">Start with Verify connection</h3>
          <p className="text-xs leading-relaxed text-slate-300">Copy the diagnostic request into your personally authenticated AI client. Confirm that the tool succeeds, returns the exact listing, a bar timestamp and a provider data-mode notice. Copying the request or opening the chart does not establish a connection.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-2 text-xs font-medium text-slate-300">Market<select aria-label="Research market" className={field} value={symbol} onChange={(event) => setSymbol(event.target.value)}>{RESEARCH_SYMBOLS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
          <label className="space-y-2 text-xs font-medium text-slate-300">Timeframe<select aria-label="Research timeframe" className={field} value={timeframe} onChange={(event) => setTimeframe(event.target.value)}>{RESEARCH_TIMEFRAMES.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="group" aria-label="Research task">
          {RESEARCH_TASKS.map((item) => <button key={item.id} type="button" aria-pressed={task === item.id} onClick={() => setTask(item.id)} className={`rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-500 ${task === item.id ? 'border-gold-500/45 bg-gold-500/10 text-gold-300' : 'border-white/[0.09] bg-[#0d1117] text-slate-200 hover:border-white/20'}`}><span className="block text-sm font-medium">{item.label}</span><span className="mt-1 block text-xs text-slate-400">{item.description}</span></button>)}
        </div>
        <CopyBox key={prompt} label={task === "connection" ? "Copy connection check into your personal AI chat" : "Copy request into your connected personal AI chat"} value={prompt} rows={8} />
        <a className={button} target="_blank" rel="noopener noreferrer" href={tradingViewChartUrl(symbol)}><ExternalLink className="h-3.5 w-3.5" /> Open selected chart in TradingView</a>
      </div>
    </div>
    <div className={`${panel} flex gap-3`}>
      <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
      <div><h2 className="font-semibold text-sm text-slate-200">Research only — not a live feed</h2><p className="mt-1 text-xs leading-relaxed text-slate-400">TradingView MCP is subject to plan quotas and exchange entitlements. Only the selected research request is copied out of this app when you choose Copy. Returned data and authentication remain in your personal AI client; do not import, store, redistribute or use the results for automated trading decisions. The app’s futures scanner, alerts, backtester and broker connection are unchanged. Continuous GC/MGC streaming requires an independently licensed feed.</p></div>
    </div>
  </section>;
};

export default TradingViewResearchView;
