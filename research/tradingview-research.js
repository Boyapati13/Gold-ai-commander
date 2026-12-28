// This module only builds on-demand prompts and setup text for a personal MCP client.
// It intentionally has no networking, authentication, persistence, or signal hooks.
export const TRADINGVIEW_MCP_URL = 'https://mcp.tradingview.com/mcp';
export const TRADINGVIEW_MCP_DOCS = 'https://www.tradingview.com/mcp/docs/';
export const TRADINGVIEW_TERMS = 'https://www.tradingview.com/policies/';

export const RESEARCH_SYMBOLS = Object.freeze([
  { id: 'COMEX:GC1!', label: 'GC · Gold futures (continuous)' },
  { id: 'COMEX:MGC1!', label: 'MGC · Micro gold futures (continuous)' },
  { id: 'OANDA:XAUUSD', label: 'XAU/USD · Spot comparison (not COMEX futures)' },
]);
export const RESEARCH_TIMEFRAMES = Object.freeze(['1m', '5m', '15m', '30m', '1h', '4h', '1D']);
export const RESEARCH_TASKS = Object.freeze([
  { id: 'chart', label: 'Chart review', description: 'Completed candles, context, data mode' },
  { id: 'calendar', label: 'News calendar', description: 'High-impact USD events in Malta time' },
  { id: 'pine', label: 'Pine validation', description: 'Compiler checks and repaint review' },
  { id: 'backtest', label: 'Strategy backtest', description: 'Trade count, profit factor, drawdown and assumptions' },
]);
export const RESEARCH_TOOLS = Object.freeze([
  'search_symbols', 'get_ohlcv', 'get_technicals_rating', 'get_economic_calendar',
  'get_news', 'validate_pine_script', 'run_pine_indicator', 'run_pine_backtest',
]);
export const CODEX_SETUP = `[mcp_servers.tradingview]\nurl = "${TRADINGVIEW_MCP_URL}"\nenabled_tools = [${RESEARCH_TOOLS.map((name) => `"${name}"`).join(', ')}]`;

function checkSymbol(symbol) {
  if (!RESEARCH_SYMBOLS.some((item) => item.id === symbol)) throw new Error('Unsupported research symbol');
  return symbol;
}

export function tradingViewChartUrl(symbol) {
  return `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(checkSymbol(symbol))}`;
}

export function buildTradingViewResearchPrompt({ task, symbol, timeframe }) {
  checkSymbol(symbol);
  if (!RESEARCH_TIMEFRAMES.includes(timeframe)) throw new Error('Unsupported research timeframe');
  if (!RESEARCH_TASKS.some((item) => item.id === task)) throw new Error('Unsupported research task');
  const context = `Using the official TradingView MCP for my personal, one-off research only, focus on ${symbol} (${timeframe}). Resolve the exact listing and report any data-delay notice, data timestamp, and limitations; do not silently substitute another market or imply continuous futures prices are an executable fixed-expiry contract. `;
  const boundaries = ' Summarize findings in this conversation for human review; no bulk export, persistent market-data storage, model training, automated signal generation, orders, alert creation, account changes, or recurring requests.';
  const requests = {
    chart: 'Review up to 30 completed OHLCV bars and, if available, the indicator snapshot. Explain observed trend, volatility, and volume, with timestamps and explicit limitations. Do not provide execution signals or trade recommendations.',
    calendar: 'Review high-importance USD economic events over the next 24 hours; convert release times to Europe/Malta including daylight saving. Distinguish announced events from actual results, cite sources, and explain why they matter to gold without predicting trade direction.',
    pine: 'Ask me to supply my Pine Script if it is not already in this conversation. Check it with the Pine compiler, explain diagnostics, inspect repainting/look-ahead and incomplete-bar behavior. Do not save or change scripts in my account.',
    backtest: 'Ask me to supply my Pine strategy if not already provided. Compile and run a single historical research backtest using the selected symbol and timeframe, then report actual tested period, trade count, profit factor, drawdown, commission/slippage assumptions and limitations. Do not invent results; suggest separate out-of-sample and walk-forward checks. Do not save or change scripts.',
  };
  return context + requests[task] + boundaries;
}
