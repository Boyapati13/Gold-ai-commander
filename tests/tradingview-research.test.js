import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTradingViewResearchPrompt, tradingViewChartUrl, RESEARCH_SYMBOLS, RESEARCH_TIMEFRAMES, RESEARCH_TASKS, RESEARCH_TOOLS, CODEX_SETUP, TRADINGVIEW_MCP_URL } from '../research/tradingview-research.js';

test('all supported research requests remain personal and on demand', () => {
  for (const { id: task } of RESEARCH_TASKS) {
    for (const { id: symbol } of RESEARCH_SYMBOLS) {
      for (const timeframe of RESEARCH_TIMEFRAMES) {
        const prompt = buildTradingViewResearchPrompt({ task, symbol, timeframe });
        assert.ok(prompt.includes(symbol));
        assert.ok(prompt.includes(timeframe));
        assert.match(prompt, /one-off research only/);
        assert.match(prompt, /no bulk export, persistent market-data storage, model training, automated signal generation, orders, alert creation/);
        assert.match(prompt, /data-delay notice/);
      }
    }
  }
});
test('unsupported research inputs are rejected rather than substituted', () => {
  assert.throws(() => buildTradingViewResearchPrompt({ task: 'chart', symbol: 'COMEX:INVALID', timeframe: '5m' }));
  assert.throws(() => buildTradingViewResearchPrompt({ task: 'trade', symbol: 'COMEX:GC1!', timeframe: '5m' }));
  assert.throws(() => buildTradingViewResearchPrompt({ task: 'chart', symbol: 'COMEX:GC1!', timeframe: '1s' }));
  assert.throws(() => tradingViewChartUrl('https://untrusted.example'));
});
test('chart links point only to official TradingView and preserve symbol identity', () => {
  for (const { id } of RESEARCH_SYMBOLS) {
    const url = new URL(tradingViewChartUrl(id));
    assert.equal(url.origin, 'https://www.tradingview.com');
    assert.equal(url.searchParams.get('symbol'), id);
  }
});
test('Codex setup uses the official endpoint and a read-only research allowlist', () => {
  assert.equal(TRADINGVIEW_MCP_URL, 'https://mcp.tradingview.com/mcp');
  assert.match(CODEX_SETUP, /\[mcp_servers\.tradingview\]/);
  assert.ok(RESEARCH_TOOLS.includes('get_ohlcv'));
  assert.ok(RESEARCH_TOOLS.includes('run_pine_backtest'));
  assert.ok(RESEARCH_TOOLS.every((tool) => !/^(?:create|update|delete|place|cancel|modify|close|submit)_/.test(tool)));
  assert.ok(!CODEX_SETUP.includes('token'));
});

test('connection diagnostic makes a bounded read-only check and never asserts a live feed', () => {
  for (const { id: symbol } of RESEARCH_SYMBOLS) {
    for (const timeframe of RESEARCH_TIMEFRAMES) {
      const prompt = buildTradingViewResearchPrompt({ task: 'connection', symbol, timeframe });
      const args = JSON.parse(prompt.match(/JSON arguments (\{[^}]+\})/)[1]);
      assert.deepEqual(args, { symbol, interval: timeframe, count: 3, format: 'rows' });
      assert.match(prompt, /exactly one on-demand, read-only get_ohlcv call/);
      assert.match(prompt, /UTC and Europe\/Malta/);
      assert.match(prompt, /Do not label data real-time without an explicit provider notice/);
      assert.match(prompt, /Do not copy MCP results into Gold AI Commander/);
      assert.match(prompt, /authentication fails, report that failure explicitly/);
      assert.match(prompt, /not substitute a web search, an estimated quote, or invented data/);
    }
  }
});
