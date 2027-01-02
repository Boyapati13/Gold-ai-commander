export type AssetSymbol = 'XAUUSD' | 'GC=F' | 'NQ=F';

export type NavSection = 'SIGNALS' | 'OVERVIEW' | 'BACKTEST' | 'TV_RESEARCH' | 'RISK';

export type ChartSymbolId =
  | 'COMEX:GC1!'
  | 'OANDA:XAUUSD'
  | 'TVC:DXY'
  | 'TVC:US10Y'
  | 'OANDA:XAGUSD';

export type TradeDirection = 'LONG' | 'SHORT';
export type TradeStatus = 'OPEN' | 'WIN' | 'LOSS' | 'BREAKEVEN';

export interface JournalTrade {
  id: string;
  date: string;
  asset: AssetSymbol;
  direction: TradeDirection;
  strategy: string;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  exitPrice?: number;
  positionSize: number;
  sizeUnit: 'lots' | 'contracts';
  contractSizeOz?: number;
  instrument?: 'XAUUSD' | 'MGC' | 'GC';
  fees: number;
  riskAmount: number;
  pnl?: number;
  rMultiple?: number;
  status: TradeStatus;
  session: string;
  notes: string;
}

export interface PersonalAccountSettings {
  preferredSymbol: 'MGC' | 'GC';
  accountBalanceUsd: number;
  riskPerTradePct: number;
  maxContracts: number;
  dailyMaxLossUsd: number;
  totalReserveUsd: number;
  alertsEnabled: boolean;
  newsAlertsEnabled: boolean;
  minDispatchScore: number;
  soundPreset: string;
  propFirmMode: boolean;
}

export interface CalculatorPrefill {
  asset: AssetSymbol;
  strategy?: string;
  suggestedRR?: string;
  direction?: TradeDirection;
  entryPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
}

export type SignalVerdict = 'STRONG BUY' | 'BUY' | 'NEUTRAL' | 'SELL' | 'STRONG SELL';

export interface SignalFactor {
  name: string;
  value: string;
  bias: 'Bullish' | 'Bearish' | 'Neutral';
  score: number;
  maxScore: number;
  note: string;
}

export interface SignalLevels {
  entry: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  atr: number;
  stopDistance: number;
  stopPct: number;
  rrTP1: number;
  rrTP2: number;
  rrTP3: number;
}

export interface LiveSignal {
  sourceType?: 'COMEX_PUBLIC' | 'CME_PUBLIC' | 'NINJATRADER_MCP';
  asset: AssetSymbol;
  symbolLabel: string;
  dataSource: string;
  interval: string;
  intervalKey: string;
  updatedAt: string;
  candleCloseAt?: string;
  candleClose?: number;
  candleOpen?: number;
  quoteObservedAt?: string;
  quotePrice?: number;
  price: number;
  changePct24h: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  verdict: SignalVerdict;
  direction: TradeDirection;
  score: number;
  confidence: number;
  regime: string;
  matchedStrategy: string;
  levels: SignalLevels;
  indicators: {
    ema20: number;
    ema50: number;
    ema200: number;
    rsi: number;
    macdHist: number;
    adx: number;
    vwap: number;
    bbUpper: number;
    bbLower: number;
    bbWidthPct: number;
    bbSqueeze: boolean;
    swingHigh: number | null;
    swingLow: number | null;
    sweep: string | null;
    fvg: { type: string; low: number; high: number } | null;
    bos: string | null;
    rsiDivergence: string | null;
    atrPct?: number;
    volumeRatio?: number;
  };
  macro: {
    dxy: { price: number; changePct: number; marketState?: string; updatedAt?: string | null; ageHours?: number | null; isStale?: boolean } | null;
    us10y: { price: number; changePct: number; marketState?: string; updatedAt?: string | null; ageHours?: number | null; isStale?: boolean } | null;
    comex: { price: number; changePct: number; marketState?: string; updatedAt?: string | null; ageHours?: number | null; isStale?: boolean } | null;
  } | null;
  marketStatus?: MarketStatus;
  factors: SignalFactor[];
  contractRisk?: {
    mgcStopRiskUsd: number;
    gcStopRiskUsd: number;
    mgcTp2Usd: number;
    gcTp2Usd: number;
  };
}

export interface MarketStatus {
  executionEligible?: boolean;
  brokerVerified?: boolean;
  quoteDelaySeconds?: number;
  isSpotOpen: boolean;
  isWeekendClosed: boolean;
  isMacroStale: boolean;
  label: string;
  note: string;
  lastMacroTimestamp: string | null;
  proxyGapUsd: number | null;
  proxyGapPct: number | null;
}

export type FormulaDecision = 'SEND SIGNAL' | 'WAIT CONFIRMATION' | 'HOLD (NO SEND)';
export type FormulaGateStatus = 'PASS' | 'WARN' | 'BLOCK';

export interface SignalFormulaGate {
  id: string;
  name: string;
  score: number;
  maxScore: number;
  status: FormulaGateStatus;
  isHardGate: boolean;
  reading: string;
  detail: string;
}

export interface SignalFormulaResult {
  decision: FormulaDecision;
  actionable: boolean;
  confirmed: boolean;
  dispatchScore: number;
  maxScore: number;
  threshold: number;
  equation: string;
  gates: SignalFormulaGate[];
  blockers: string[];
  alignedTimeframes: number;
  totalTimeframes: number;
  htfBias: 'Bullish' | 'Bearish' | 'Mixed' | 'Neutral';
  triggerRule: string;
  invalidationRule: string;
}

export type NewsBias = 'BULLISH' | 'BEARISH' | 'NEUTRAL';
export type NewsImpact = 'HIGH' | 'MEDIUM' | 'LOW';

export interface NewsAlertItem {
  id: string;
  title: string;
  source: string;
  url: string;
  publishedAt: string;
  ageMinutes: number;
  category: string;
  impact: NewsImpact;
  bias: NewsBias;
  score: number;
  matchedTerms: string[];
}

export interface NewsAlertsSummary {
  netScore: number;
  bias: NewsBias;
  actionLabel: string;
  totalHeadlines: number;
  bullishCount: number;
  bearishCount: number;
  neutralCount: number;
  highImpactCount: number;
  summaryNote: string;
}

export interface NewsAlertsResponse {
  updatedAt: string;
  sourcesUsed: string[];
  summary: NewsAlertsSummary;
  alerts: NewsAlertItem[];
}

export interface ScannerTimeframeCell {
  signal?: LiveSignal;
  intervalKey: string;
  interval: string;
  price: number;
  verdict: SignalVerdict;
  score: number;
  confidence: number;
  regime: string;
  rsi: number;
  adx: number;
  matchedStrategy: string;
  levels: SignalLevels;
}

export interface ScannerResponse {
  updatedAt: string;
  assets: Array<{
    asset: AssetSymbol;
    timeframes: ScannerTimeframeCell[];
  }>;
}

export interface SignalAlertEntry {
  confirmed?: boolean;
  candleCloseAt?: string;
  dispatchScore?: number;
  id: string;
  timestamp: string;
  asset: AssetSymbol;
  interval: string;
  verdict: SignalVerdict;
  score: number;
  price: number;
  strategy: string;
  stopLoss: number;
  tp2: number;
}

export interface BacktestTrade {
  direction: TradeDirection;
  entryTime: string;
  exitTime: string;
  entryPrice: number;
  exitPrice: number;
  stopLoss: number;
  takeProfit: number | null;
  rMultiple: number;
  pnl: number;
  equityAfter: number;
  reason: string;
  barsHeld: number;
}

export interface BacktestEquityPoint {
  time: number;
  equity: number;
}

export interface TimesFmHistoryPoint {
  time: string;
  close: number;
}

export interface TimesFmForecastPoint {
  step: number;
  time: string | null;
  mean: number;
  q10: number;
  q50: number;
  q90: number;
}

export interface TimesFmTimeframeForecast {
  intervalKey: string;
  interval: string;
  contextBars: number;
  horizonBars: number;
  lastClose: number;
  lastCandleTime: string;
  targetTime: string | null;
  targetPrice: number;
  targetQ10: number;
  targetQ90: number;
  expectedMoveUsd: number;
  expectedMovePct: number;
  bandWidthPct: number;
  thresholdPct?: number;
  volatilityPct?: number;
  contract?: string | null;
  bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  history: TimesFmHistoryPoint[];
  forecast: TimesFmForecastPoint[];
}

export interface TimesFmForecastResponse {
  marketSource: 'COMEX_PUBLIC';
  policyVersion?: string;
  executionEligible?: false;
  horizonMode: 'trading-bars';
  updatedAt: string;
  asset: AssetSymbol;
  symbolLabel: string;
  model: string;
  sourceRepo: string;
  timeframes: Record<string, TimesFmTimeframeForecast>;
}

export interface TimesFmBacktestEquityPoint {
  time: string;
  equity: number;
}

export interface TimesFmBacktestWindow {
  entryTime: string;
  exitTime: string;
  entryPrice: number;
  predQ50: number;
  predQ10: number;
  predQ90: number;
  actualExit: number;
  predMovePct: number;
  actualMovePct: number;
  signal: 'LONG' | 'SHORT' | 'SKIP';
  tradeRetPct: number;
  inBand: boolean;
}

export interface TimesFmBacktestInterval {
  intervalKey: string;
  interval: string;
  contextBars: number;
  horizonBars: number;
  windows: number;
  thresholdPct: number;
  feePctRoundTrip: number;
  directionalHitRatePct: number;
  bandCoveragePct: number;
  maeUsd: number;
  mapePct: number;
  tradesTaken: number;
  wins: number;
  losses: number;
  winRatePct: number;
  profitFactor: number | null;
  naiveMaeUsd?: number;
  maeSkillVsLastClosePct?: number | null;
  momentumDirectionalHitRatePct?: number | null;
  meanIntervalScore?: number;
  rangeBaseline?: { coveragePct: number; meanIntervalScore: number; meanBandWidthUsd: number; modelMeanBandWidthUsd: number; scoreSkillPct: number | null };
  gateDiagnostics?: { moveOnly: number; uncertaintyOnly: number; both: number; qualified: number };
  directionalSampleCount?: number;
  validationStatus?: string;
  netReturnPct: number;
  buyHoldReturnPct: number;
  maxDrawdownPct: number;
  startTime: string;
  endTime: string;
  equityCurve: TimesFmBacktestEquityPoint[];
  windowsDetail: TimesFmBacktestWindow[];
}

export interface TimesFmBacktestResponse {
  marketSource: 'COMEX_PUBLIC';
  policyVersion?: string;
  executionEligible?: false;
  updatedAt: string;
  asset: AssetSymbol;
  symbolLabel: string;
  model: string;
  sourceRepo: string;
  methodology: string;
  timeframes: Record<string, TimesFmBacktestInterval>;
}

export interface TimesFmAuditInterval {
  records: number;
  pending: number;
  excluded: number;
  resolved: number;
  scored: number;
  overlapping: number;
  directionalSamples: number;
  maeUsd: number | null;
  naiveMaeUsd: number | null;
  maeSkillVsLastClosePct: number | null;
  coveragePct: number | null;
  meanIntervalScore: number | null;
  directionalHitRatePct: number | null;
}

export interface TimesFmAuditResponse {
  updatedAt: string;
  unavailableIntervals?: string[];
  timeframes: Record<'15m' | '1h' | '4h', TimesFmAuditInterval>;
  executionEligible: false;
}

export type BacktestMetrics = Pick<BacktestStrategyResult, 'totalTrades' | 'winRatePct' | 'expectancyR' | 'profitFactor' | 'netReturnPct' | 'maxDrawdownPct' | 'totalR'>;

export interface BacktestStrategyResult {
  strategyId: string;
  strategyName: string;
  description: string;
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number | null;
  avgWinR: number;
  avgLossR: number;
  expectancyR: number | null;
  totalR: number;
  profitFactor: number | null;
  isProfitFactor: number | null;
  oosProfitFactor: number | null;
  netReturnPct: number;
  maxDrawdownPct: number;
  maxConsecLosses: number;
  finalEquity: number;
  buyAndHoldPct: number;
  verdict: string;
  equityCurve: BacktestEquityPoint[];
  recentTrades: BacktestTrade[];
}

export type BacktestMarket = 'GC_FUTURES';

export interface BacktestResponse {
  asset: 'GC=F';
  market: BacktestMarket;
  historyNote: string;
  historyQuality: { rawBars: number; validHourlyOrNativeBars: number; invalidBars: number; emptyBars: number; irregularBars: number; snapshotRows: number; notClosed: number; duplicateBars: number; partial4hBuckets: number; availableBars: number; requestedBars: number } | null;
  symbolLabel: string;
  dataSource: string;
  interval: string;
  totalBarsFetched: number;
  barsTested: number;
  testStart: string;
  splitDate: string;
  testEnd: string;
  assumptions: {
    entryModel: string;
    conflictRule: string;
    riskPerTradePct: number;
    feePctRoundTrip: number;
    rrTarget: number;
    allowShorts: boolean;
  };
  buyAndHoldPct: number;
  topStrategyId: string | null;
  selectionMethod: 'development-only-v2';
  validationStatus: 'NO_DEVELOPMENT_CANDIDATE' | 'INSUFFICIENT_HOLDOUT_TRADES' | 'HOLDOUT_OR_STRESS_FAILED' | 'FURTHER_FORWARD_REVIEW_REQUIRED';
  executionAllowed: false;
  holdout: { strategyId: string; base: BacktestMetrics; stress: BacktestMetrics; stressFeePct: number } | null;
  results: BacktestStrategyResult[];
}

export interface EconomicEvent {
  id: string;
  title: string;
  category: string;
  time: string;
  source: string;
  url: string;
}
export interface EconomicCalendarResponse {
  updatedAt: string;
  sources: { source: string; url: string; ok: boolean }[];
  events: EconomicEvent[];
}

export interface NinjaTraderStatus {
  provider: string;
  environment: 'demo' | 'live';
  endpoint: string;
  callbackUrl?: string;
  connected: boolean;
  oauthImplemented: boolean;
  oauthConfigured?: boolean;
  executionEnabled: boolean;
  status: string;
}

export interface GoldFuturesSignal extends LiveSignal {
  instrument: string;
  symbolLabel: string;
  dataSource: string;
  sourceType: 'COMEX_PUBLIC' | 'NINJATRADER_MCP';
  exchange: string;
  interval: string;
  intervalKey: string;
  updatedAt: string;
  candleCloseAt: string;
  candleClose: number;
  quoteObservedAt: string;
  price: number;
  spotProxyPrice: number | null;
  basisUsd: number | null;
  basisPct: number | null;
  changePct24h: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  barsAnalyzed: number;
  isMarketOpen: boolean;
  isWeekendClosed: boolean;
  sessionBreak: boolean;
  verdict: SignalVerdict;
  direction: TradeDirection;
  score: number;
  confidence: number;
  regime: string;
  matchedStrategy: string;
  levels: SignalLevels;
  indicators: LiveSignal['indicators'];
  factors: SignalFactor[];
  contractRisk: {
    mgcStopRiskUsd: number;
    gcStopRiskUsd: number;
    mgcTp2Usd: number;
    gcTp2Usd: number;
  };
}

export interface GoldFuturesScannerCell {
  signal: GoldFuturesSignal;
  intervalKey: string;
  interval: string;
  price: number;
  verdict: SignalVerdict;
  score: number;
  confidence: number;
  regime: string;
  rsi: number;
  adx: number;
  matchedStrategy: string;
  levels: SignalLevels;
}

export interface GoldFuturesScannerResponse {
  updatedAt: string;
  instrument: string;
  timeframes: GoldFuturesScannerCell[];
}

export interface NinjaTraderDomLevel {
  price: number;
  size: number;
}

export interface NinjaTraderGoldFeed {
  connected: boolean;
  provider?: string;
  environment?: 'demo' | 'live';
  endpoint?: string;
  updatedAt?: string;
  allowedTools?: string[];
  contracts?: {
    gc: string;
    mgc: string | null;
  };
  snapshots?: {
    gc: Record<string, unknown> | null;
    mgc: Record<string, unknown> | null;
  };
  dom?: {
    bids: NinjaTraderDomLevel[];
    asks: NinjaTraderDomLevel[];
    totalBidSize: number;
    totalAskSize: number;
    bidRatioPct: number;
    imbalanceLabel: string;
  } | null;
  historyBars?: number;
  candles?: {time:number;closeTime:number;open:number;high:number;low:number;close:number;volume:number}[];
  intervalKey?: string;
  quoteObservedAt?: string | null;
  quoteAgeSeconds?: number | null;
  executionEnabled?: boolean;
  warning?: string;
  dailyDecision?: {
    price: number;
    score: number;
    verdict: SignalVerdict;
    matchedStrategy: string;
  } | null;
  analysis?: {
    price: number;
    score: number;
    verdict: SignalVerdict;
    confidence: number;
    direction: TradeDirection;
    regime: string;
    matchedStrategy: string;
    factors: SignalFactor[];
    levels: SignalLevels;
    indicators: LiveSignal['indicators'];
  } | null;
  error?: string;
}

export interface GoldEventReactionHorizonPoint {
  minutes: number;
  price: number | null;
  observedAt: string | null;
  returnPct: number | null;
}

export interface GoldEventReactionRow {
  id: string;
  title: string;
  category: string;
  source: string;
  url: string;
  timeUtc: string;
  maltaTime: string;
  exchangeSession: string;
  sessionBucket: 'NY COMEX Core' | 'NY Afternoon / FOMC' | 'London / Europe' | 'Asia / Globex' | 'Settlement Break';
  contract: string;
  resolution: '5m' | '15m' | null;
  overlapping: boolean;
  status: 'observed' | 'closed_or_outside_window' | 'awaiting_horizon';
  baselinePrice: number | null;
  baselineAt: string | null;
  excursionHighPct: number | null;
  excursionLowPct: number | null;
  reactions: GoldEventReactionHorizonPoint[];
}

export interface GoldEventReactionHorizonSummary {
  minutes: number;
  sampleCount: number;
  missingCount: number;
  positiveCount: number;
  negativeCount: number;
  meanReturnPct: number | null;
  medianReturnPct: number | null;
}

export interface GoldEventReactionResponse {
  updatedAt: string;
  contract: string;
  lookbackDays: number;
  exchangeTimezone: string;
  calendarSources: { source: string; url: string; ok: boolean }[];
  candles5mCount: number;
  candles15mCount: number;
  summary: {
    totalEventsConsidered: number;
    observedCount: number;
    nonOverlappingObservedCount: number;
    missingBaselineCount: number;
    overlappingCount: number;
    horizons: GoldEventReactionHorizonSummary[];
  };
  events: GoldEventReactionRow[];
}

export interface AppBuildInfo {
  version: string;
  versionCode: number;
  commit: string;
  builtAt: string;
  apkUrl: string;
  manifestUrl: string;
}

declare global {
  const __APP_BUILD__: AppBuildInfo;
}


export type ScreenNoticeKind = 'news' | 'calendar' | 'research' | 'confirmed' | 'test';
export interface ScreenNotice {
  id: string;
  kind: ScreenNoticeKind;
  title: string;
  message: string;
  source: string;
  eventAt: string;
  createdAt: string;
  read: boolean;
  url?: string;
}
export type MonitorChannel = 'market' | 'news' | 'calendar';
export interface MonitorStatus {
  state: 'loading' | 'available' | 'unavailable' | 'paused';
  at?: string;
  detail?: string;
}


export interface NewsStrategyMetrics {
  events: number; trades: number; netR: number | null; expectancyR: number | null;
  netRPerEvent: number | null; winRatePct: number | null; profitFactor: number | null;
  maxClosedDrawdownR: number | null; adverseDrawdownR: number | null;
}
export interface NewsStrategyTrade {
  status: 'skip' | 'trade'; reason?: string; direction?: 'LONG' | 'SHORT';
  entry?: number; stop?: number; target?: number; exit?: number; exitReason?: string;
  entryAt?: number; exitAt?: number; netR?: number; worstR?: number;
}
export interface NewsStrategyReport {
  policy: {version:string; feePct:number; stressFeePct:number};
  executionEligible:false; marketSource:'COMEX_PUBLIC'|'USER_PROVIDED_HISTORY'; updatedAt:string; allSourcesAvailable:boolean;
  provenance?:string;
  surpriseComparison?:Record<'development'|'holdout',{matched:number;eligible:number;baseline:NewsStrategyMetrics;aligned:NewsStrategyMetrics;stressBaseline:NewsStrategyMetrics;stressAligned:NewsStrategyMetrics}>;
  candles:number; scheduledEvents:number; eligibleEvents:number; developmentEvents:number; holdoutEvents:number;
  exclusionCounts:Record<string,number>; skipCounts:Record<string,number>; validationStatus:string;
  summary:Record<'confirmation'|'momentum', Record<'full'|'development'|'holdout'|'stressHoldout',NewsStrategyMetrics>>;
  rows:Array<{id:string; title:string; category:string; time:string; source:string; excluded:string|null; baseCase?:Record<'confirmation'|'momentum',NewsStrategyTrade>; stressCase?:Record<'confirmation'|'momentum',NewsStrategyTrade>}>;
}
