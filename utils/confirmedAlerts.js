import { assessCalendarRisk } from './newsTradeGuard.js';
import { evaluateSignalFormula, buildSignalMessage } from './signalFormulaCore.js';

// Each timeframe alerts only when it enters/flips a confirmed state. A candle/direction
// ID lets the caller deduplicate re-entries and reloads without treating raw verdicts as signals.
export function collectConfirmedAlerts(scanner, previous = {}, minScore = 70, now = Date.now(), calendar = null) {
  const state = {};
  const alerts = [];
  for (const asset of scanner?.assets || []) {
    for (const cell of asset.timeframes || []) {
      const key = asset.asset + ':' + cell.intervalKey;
      const signal = cell.signal;
      if (!signal || asset.asset !== 'GC=F' || signal.asset !== 'GC=F' || signal.sourceType !== 'NINJATRADER_MCP' || signal.marketStatus?.executionEligible !== true || signal.marketStatus?.brokerVerified !== true) { state[key] = 'HOLD'; continue; }
      const result = evaluateSignalFormula(signal, scanner, now);
      const ready = assessCalendarRisk(calendar, now).allowed && result.actionable && result.dispatchScore >= minScore;
      const direction = signal.direction === 'SHORT' ? 'SELL' : 'BUY';
      const next = ready ? direction : 'HOLD';
      state[key] = next;
      if (!ready || next === previous[key]) continue;
      const id = 'confirmed:' + key + ':' + signal.candleCloseAt + ':' + direction;
      alerts.push({ id, direction, result, signal, message: buildSignalMessage(signal, result) });
    }
  }
  return { state, alerts };
}

