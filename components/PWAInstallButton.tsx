import React, { useState } from 'react';
import { Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'sidebar' | 'header';
}

const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'sidebar' }) => {
  const { isInstallable, isInstalled, isIOS, promptInstall } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const outcome = await promptInstall();
      if (outcome === 'unavailable') {
        setShowGuide(true);
      }
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      {variant === 'sidebar' ? (
        <button
          type="button"
          onClick={handleClick}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-gold-500/35 bg-gold-500/10 px-3 py-2 text-xs font-semibold text-gold-400 transition-colors hover:bg-gold-500/20 hover:text-gold-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-500 whitespace-nowrap"
        >
          <Download className="h-3.5 w-3.5 shrink-0" />
          Install Mobile App
        </button>
      ) : (
        <button
          type="button"
          onClick={handleClick}
          aria-label="Install app"
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.04] px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-gold-500/40 hover:bg-white/[0.08] hover:text-gold-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-500 whitespace-nowrap shrink-0"
        >
          <Download className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden sm:inline">Install App</span>
        </button>
      )}

      {showGuide && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="install-guide-title"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-white/[0.1] bg-[#11161d] p-6 text-slate-100 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-gold-500/30 bg-gold-500/10 text-gold-400">
                  <Smartphone className="h-5 w-5" />
                </div>
                <div>
                  <h2 id="install-guide-title" className="font-display text-base font-bold text-slate-100">
                    Install Aurum Gold Desk
                  </h2>
                  <p className="text-xs text-slate-400">
                    Full-screen mobile app &amp; Android APK path
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install instructions"
                className="rounded-md p-1.5 text-slate-400 hover:bg-white/[0.06] hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 text-xs leading-relaxed text-slate-300">
              {isIOS ? (
                <div className="rounded-lg border border-white/[0.08] bg-[#0b0e12] p-3.5">
                  <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-gold-400">
                    <Share className="h-3.5 w-3.5" />
                    iPhone &amp; iPad (Safari)
                  </div>
                  <ol className="list-decimal space-y-1 pl-4 text-slate-300">
                    <li>Open this app in Safari (not inside a preview frame).</li>
                    <li>Tap the <strong>Share</strong> button at the bottom of the screen.</li>
                    <li>Scroll down and tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
                  </ol>
                </div>
              ) : (
                <div className="rounded-lg border border-white/[0.08] bg-[#0b0e12] p-3.5">
                  <div className="mb-1.5 font-semibold text-gold-400">
                    Android (Chrome / Edge / Brave)
                  </div>
                  <ol className="list-decimal space-y-1 pl-4 text-slate-300">
                    <li>Open the published app URL directly in Chrome.</li>
                    <li>Tap the <strong>three-dot menu</strong> in the top-right corner.</li>
                    <li>Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.</li>
                  </ol>
                </div>
              )}

              <div className="rounded-lg border border-white/[0.08] bg-[#0b0e12] p-3.5 space-y-2">
                <div className="font-semibold text-amber-400">
                  Direct Android APK (with in-app APK updater)
                </div>
                <p className="text-slate-300">
                  Download the standalone Android package directly from GitHub Releases, or use <strong>Add to Home screen</strong> above for automatic background Web OTA updates.
                </p>
                <a
                  href="https://github.com/Boyapati13/Gold-ai-commander/releases/latest/download/AurumGoldDesk.apk"
                  download="AurumGoldDesk.apk"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-gold-500/40 bg-gold-500/15 px-3 py-1.5 font-semibold text-gold-300 hover:bg-gold-500/25"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download AurumGoldDesk.apk
                </a>
              </div>
            </div>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="rounded-lg bg-gold-500 px-4 py-2 text-xs font-semibold text-[#0b0e12] transition-colors hover:bg-gold-400"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default PWAInstallButton;
