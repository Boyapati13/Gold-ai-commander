// Inputs must be normalized from verified provider data, in USD and epoch ms.
export function assessRisk({account, rules, trade, now = Date.now(), maxAgeMs = 30000} = {}) {
  const blocked = reason => ({allowed: false, reason});
  if (!account || !rules || !trade || !Number.isFinite(now) || !Number.isFinite(maxAgeMs) || maxAgeMs <= 0) return blocked('missing-input');
  if (account.verified !== true || rules.verified !== true || account.accountId !== rules.accountId || !account.accountId) return blocked('unverified-account-rules');
  if (!Number.isFinite(account.asOf) || account.asOf > now || now-account.asOf > maxAgeMs) return blocked('stale-account');
  if (account.tradingAllowed !== true || account.openOrders !== 0 || account.openPositions !== 0) return blocked('account-not-flat-or-restricted');
  const {dailyRemaining, totalRemaining} = account;
  const {maxContracts, reserveUsd} = rules;
  const {symbol, contracts, stopDistance, roundTripCostUsd} = trade;
  const multiplier = {GC:100,MGC:10}[symbol];
  if (!multiplier || ![dailyRemaining,totalRemaining,maxContracts,reserveUsd,contracts,stopDistance,roundTripCostUsd].every(Number.isFinite) || !Number.isInteger(contracts) || !Number.isInteger(maxContracts) || contracts <= 0 || maxContracts <= 0 || reserveUsd < 0 || stopDistance <= 0 || roundTripCostUsd < 0 || rules.symbol !== symbol) return blocked('invalid-risk-input');
  if (contracts > maxContracts) return blocked('contract-limit');
  const estimatedLossUsd = contracts * (stopDistance * multiplier + roundTripCostUsd);
  const availableUsd = Math.min(dailyRemaining,totalRemaining)-reserveUsd;
  if (!Number.isFinite(estimatedLossUsd) || estimatedLossUsd >= availableUsd) return blocked('loss-budget');
  return {allowed:true, estimatedLossUsd, availableUsd, advisoryOnly:true};
}


// Manual calculator only: never treats local user-entered figures as verified broker data.
export function estimateManualRisk({symbol,accountBalance,riskPct,contracts,stopDistance,maxContracts,dailyRemaining,reserveUsd,roundTripFee} = {}) {
  const multiplier = {GC:100,MGC:10}[symbol];
  const valid = multiplier && [accountBalance,riskPct,contracts,stopDistance,maxContracts,dailyRemaining,reserveUsd,roundTripFee].every(Number.isFinite) && accountBalance>0 && riskPct>0 && riskPct<=100 && Number.isInteger(contracts) && contracts>0 && Number.isInteger(maxContracts) && maxContracts>0 && stopDistance>0 && dailyRemaining>=0 && reserveUsd>=0 && roundTripFee>=0;
  if(!valid) return {perContractCost:0,targetRiskDollars:0,recommendedContracts:0,withinBudget:false};
  const perContractCost=stopDistance*multiplier+roundTripFee;
  const targetRiskDollars=accountBalance*riskPct/100;
  const riskBudget=Math.min(targetRiskDollars,Math.max(0,dailyRemaining-reserveUsd));
  const recommendedContracts=Math.max(0,Math.min(maxContracts,Math.floor(riskBudget/perContractCost)));
  return {perContractCost,targetRiskDollars,recommendedContracts,withinBudget:contracts<=recommendedContracts};
}
