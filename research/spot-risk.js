// Manual XAUUSD planning, not broker fills or a guarantee against gaps.
export function estimateSpotRisk({equity,riskPct,direction,entry,stopLoss,takeProfit,leverage,contractSizeOz,lotStep,spread,slippage,commission,freeMargin,dailyRemaining,totalRemaining,reserve=0,propFirmMode=true}) {
  const values=[equity,riskPct,entry,stopLoss,takeProfit,leverage,contractSizeOz,lotStep,spread,slippage,commission,freeMargin,reserve];
  if (!values.every(Number.isFinite)||equity<=0||riskPct<=0||riskPct>5||entry<=0||stopLoss<=0||takeProfit<=0||leverage<1||contractSizeOz<=0||contractSizeOz>10000||lotStep<0.001||lotStep>1||spread<0||slippage<0||commission<0||freeMargin<0||reserve<0) return null;
  if (!['LONG','SHORT'].includes(direction)) return null;
  if ((direction==='LONG' && !(stopLoss<entry&&takeProfit>entry)) || (direction==='SHORT' && !(stopLoss>entry&&takeProfit<entry))) return null;
  if (propFirmMode && (![dailyRemaining,totalRemaining].every(Number.isFinite)||dailyRemaining<0||totalRemaining<0)) return null;
  const stopDistance=Math.abs(entry-stopLoss),targetDistance=Math.abs(takeProfit-entry);
  const perLotCosts=(spread+slippage)*contractSizeOz+commission;
  const lossPerLot=stopDistance*contractSizeOz+perLotCosts;
  const rewardPerLot=targetDistance*contractSizeOz-perLotCosts;
  const budget=Math.max(0,Math.min(equity*riskPct/100,propFirmMode?Math.min(dailyRemaining,totalRemaining)-reserve:Infinity));
  const size=rewardPerLot>0?Math.floor(Math.min(budget/lossPerLot,Math.min(freeMargin,equity)*leverage/(entry*contractSizeOz))/lotStep)*lotStep:0;
  return {validDirection:true,riskDollars:size*lossPerLot,riskBudget:budget,stopDistance,stopPct:stopDistance/entry*100,size,sizeLabel:Number(size.toFixed(8))+' lots ('+Number((size*contractSizeOz).toFixed(4))+' oz)',notional:size*contractSizeOz*entry,marginRequired:size*contractSizeOz*entry/leverage,estFees:size*perLotCosts,grossReward:size*targetDistance*contractSizeOz,netReward:size*rewardPerLot,rr:rewardPerLot/lossPerLot};
}

export function recordJournalExit(trade,exitPrice,actualFees) {
  const multiplier=trade.sizeUnit==='contracts'?(trade.instrument==='GC'?100:trade.instrument==='MGC'?10:null):(trade.contractSizeOz??100);
  if (![exitPrice,actualFees,multiplier,trade.positionSize,trade.entryPrice,trade.riskAmount].every(Number.isFinite)||exitPrice<=0||actualFees<0||multiplier<=0||trade.positionSize<=0||trade.entryPrice<=0||trade.riskAmount<=0||!['LONG','SHORT'].includes(trade.direction)) return null;
  const pnl=Number((((exitPrice-trade.entryPrice)*(trade.direction==='LONG'?1:-1)*multiplier*trade.positionSize)-actualFees).toFixed(2));
  if(!Number.isFinite(pnl)) return null;
  return {exitPrice,fees:actualFees,pnl,rMultiple:Number((pnl/trade.riskAmount).toFixed(2)),status:pnl>0?'WIN':pnl<0?'LOSS':'BREAKEVEN'};
}
