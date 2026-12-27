import React, { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';

const OfflineIndicator: React.FC = () => {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (isOnline) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-1/2 z-[60] flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center gap-2.5 rounded-lg border border-amber-500/35 bg-[#161c25] px-4 py-2.5 text-xs text-slate-200 shadow-xl"
    >
      <WifiOff className="h-4 w-4 shrink-0 text-amber-400" />
      <span>
        Offline mode. Strategies, Encyclopedia, Risk Calculator, and Journal remain available. Live signals will resume when reconnected.
      </span>
    </div>
  );
};

export default OfflineIndicator;
