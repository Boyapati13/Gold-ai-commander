import React from 'react';
import { Download, RefreshCw, X } from 'lucide-react';
import { AppUpdaterState } from '../hooks/useAppUpdater';

interface AppUpdateBannerProps {
  updater: AppUpdaterState;
}

const AppUpdateBanner: React.FC<AppUpdateBannerProps> = ({ updater }) => {
  const showWebUpdate = !updater.isNativeApk && (updater.swNeedRefresh || updater.webVersionChanged);
  const showApkUpdate = updater.isNativeApk && updater.apkUpdateAvailable && updater.remoteRelease;
  const showManualStatus = updater.manualFeedbackVisible && Boolean(updater.statusNote);

  if (!showWebUpdate && !showApkUpdate && !showManualStatus) return null;

  return (
    <div className="mx-6 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gold-500/35 bg-gold-500/[0.1] px-4 py-3 text-xs text-slate-100 lg:mx-8">
      <div className="min-w-0">
        {showApkUpdate && updater.remoteRelease ? (
          <span>
            <strong className="text-gold-300">App Update Ready (v{updater.remoteRelease.version})</strong> · Tap to download and install over your current APK without losing your journal.
          </span>
        ) : showWebUpdate ? (
          <span>
            <strong className="text-gold-300">New OTA Update Ready</strong> · Apply the latest trading signals, futures tools, and bug fixes cleanly.
          </span>
        ) : (
          <span>
            <strong className="text-gold-300">App Version v{updater.currentBuild.version}</strong> · {updater.statusNote}
          </span>
        )}
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {showApkUpdate && updater.remoteRelease ? (
          <a
            href={updater.remoteRelease.apkUrl}
            download="AurumGoldDesk.apk"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg bg-gold-500 px-3.5 py-1.5 font-semibold text-[#0b0e12] transition-colors hover:bg-gold-400 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Download &amp; Install APK
          </a>
        ) : showWebUpdate ? (
          <button
            type="button"
            onClick={updater.applyWebUpdate}
            className="inline-flex items-center gap-1.5 rounded-lg bg-gold-500 px-3.5 py-1.5 font-semibold text-[#0b0e12] transition-colors hover:bg-gold-400 whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Reload to Update
          </button>
        ) : (
          <a
            href={updater.remoteRelease?.apkUrl || updater.currentBuild.apkUrl}
            download="AurumGoldDesk.apk"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.15] bg-[#0b0e12] px-3 py-1.5 font-medium text-slate-200 transition-colors hover:border-gold-500/40 hover:text-gold-300 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Get Latest APK
          </a>
        )}
        <button
          type="button"
          onClick={updater.dismissBanner}
          aria-label="Dismiss update notification"
          className="rounded-md p-1.5 text-slate-400 hover:bg-white/[0.08] hover:text-slate-100"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
};

export default AppUpdateBanner;
