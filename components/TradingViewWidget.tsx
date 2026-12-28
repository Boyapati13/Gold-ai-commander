import React, { useEffect, useRef, useState } from 'react';

interface TradingViewWidgetProps {
  symbol: string;
  interval: string;
  theme?: 'dark' | 'light';
  style?: string;
}

const TradingViewWidget: React.FC<TradingViewWidgetProps> = React.memo(
  ({ symbol, interval, theme = 'dark', style = '1' }) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const [failed, setFailed] = useState(false);
      const [attempt, setAttempt] = useState(0);

    useEffect(() => {
      if (!containerRef.current) return;
      const container = containerRef.current;
      let canceled = false;
      setFailed(false);
      container.innerHTML = '';

      const widgetId = `tv_${Math.random().toString(36).slice(2, 10)}`;
      const wrapper = document.createElement('div');
      wrapper.id = widgetId;
      wrapper.style.height = '100%';
      wrapper.style.width = '100%';
      containerRef.current.appendChild(wrapper);

      const script = document.createElement('script');
      script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
      script.type = 'text/javascript';
      script.async = true;
      script.innerHTML = JSON.stringify({
        autosize: true,
        symbol,
        interval,
        timezone: 'Etc/UTC',
        theme,
        style,
        locale: 'en',
        backgroundColor: '#0b0e12',
        gridColor: 'rgba(255, 255, 255, 0.04)',
        withdateranges: true,
        hide_side_toolbar: false,
        allow_symbol_change: true,
        save_image: true,
        details: true,
        hotlist: false,
        calendar: false,
        show_popup_button: true,
        studies: ['STD;EMA', 'STD;RSI'],
        container_id: widgetId,
      });

      script.onerror = () => { if (!canceled) setFailed(true); };
      wrapper.appendChild(script);
      return () => { canceled = true; container.innerHTML = ''; };
    }, [symbol, interval, theme, style, attempt]);

    return (
      <div className="relative h-full w-full overflow-hidden rounded-xl border border-white/[0.08] bg-canvas">
        <div ref={containerRef} className="h-full w-full" />
        {failed && <div role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-canvas p-5 text-center">
          <div className="font-display font-bold text-slate-200">Chart could not load</div>
          <p className="max-w-xs text-sm text-slate-400">Check your connection or open the chart directly on TradingView.</p>
          <button onClick={() => setAttempt(n => n + 1)} className="rounded-lg border border-gold-500/35 bg-gold-500/10 px-4 py-2.5 text-xs font-semibold text-gold-300">Retry chart</button>
        </div>}
      </div>
    );
  }
);

export default TradingViewWidget;

