declare module './signalEngine.js' {
  import type { LiveSignal, ScannerResponse } from './types';
  export function analyzeAssetSignal(asset?: string, interval?: string): Promise<LiveSignal>;
  export function runMultiTimeframeScanner(): Promise<ScannerResponse>;
}

declare module './backtestEngine.js' {
  import type { BacktestResponse } from './types';
  export function runBacktestComparison(params: {
    asset?: string;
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
