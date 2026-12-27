import React, { useEffect, useRef } from 'react';

interface TradingViewWidgetProps {
  symbol: string;
  interval: string;
  theme?: 'dark' | 'light';
  style?: string;
}

const TradingViewWidget: React.FC<TradingViewWidgetProps> = React.memo(
  ({ symbol, interval, theme = 'dark', style = '1' }) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const lastKeyRef = useRef<string>('');

    useEffect(() => {
      if (!containerRef.current) return;
      const key = `${symbol}|${interval}|${theme}|${style}`;
      if (lastKeyRef.current === key) return;
      lastKeyRef.current = key;

      containerRef.current.innerHTML = '';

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

      wrapper.appendChild(script);
    }, [symbol, interval, theme, style]);

    return (
      <div
        ref={containerRef}
        className="h-full w-full overflow-hidden rounded-xl border border-white/[0.08] bg-[#0b0e12]"
      />
    );
  }
);

export default TradingViewWidget;
