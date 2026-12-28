declare module './signalEngine.js' {
  import type {
    GoldFuturesScannerResponse,
    GoldFuturesSignal,
    LiveSignal,
    ScannerResponse,
  } from './types';
  export function analyzeAssetSignal(asset?: string, interval?: string): Promise<LiveSignal>;
  export function runMultiTimeframeScanner(): Promise<ScannerResponse>;
  export function analyzeGoldFuturesSignal(interval?: string): Promise<GoldFuturesSignal>;
  export function runFuturesScanner(): Promise<GoldFuturesScannerResponse>;
}

declare module './backtestEngine.js' {
  import type { BacktestMarket, BacktestResponse } from './types';
  export function runBacktestComparison(params: {
    market?: BacktestMarket;
    interval?: string;
    bars?: number;
    rrTarget?: number;
    feePctRoundTrip?: number;
    allowShorts?: boolean;
    riskPerTradePct?: number;
  }): Promise<BacktestResponse>;
}

declare module './newsEngine.js' {
  import type { NewsAlertsResponse } from './types';
  export function fetchGoldNewsAlerts(force?: boolean): Promise<NewsAlertsResponse>;
  export function fetchGoldNewsAlertsClient(force?: boolean): Promise<NewsAlertsResponse>;
}

declare module './research/risk-guardian.js' {
  export function assessRisk(params: {
    account: {
      accountId: string;
      verified: boolean;
      asOf: number;
      tradingAllowed: boolean;
      openOrders: number;
      openPositions: number;
      dailyRemaining: number;
      totalRemaining: number;
    };
    rules: {
      accountId: string;
      verified: boolean;
      symbol: 'GC' | 'MGC';
      maxContracts: number;
      reserveUsd: number;
    };
    trade: {
      symbol: 'GC' | 'MGC';
      contracts: number;
      stopDistance: number;
      roundTripCostUsd: number;
    };
    now?: number;
    maxAgeMs?: number;
  }): {
    allowed: boolean;
    reason?: string;
    estimatedLossUsd?: number;
    availableUsd?: number;
    advisoryOnly?: boolean;
  };
}

declare module './research/event-reactions.js' {
  import type { GoldEventReactionResponse } from './types';
  export function computeLiveGoldEventReactions(lookbackDays?: number): Promise<GoldEventReactionResponse>;
}

