import { useCallback, useEffect, useRef, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';
import { AppBuildInfo } from '../types';
import { installOfficialApk, isOfficialApkUrl } from '../services/apkUpdate.js';

const DEFAULT_BUILD: AppBuildInfo =
  typeof __APP_BUILD__ !== 'undefined'
    ? __APP_BUILD__
    : {
        version: '1.0.0',
        versionCode: 1,
        commit: 'local',
        builtAt: '',
        apkUrl: 'https://github.com/Boyapati13/Gold-ai-commander/releases/latest/download/AurumGoldDesk.apk',
        manifestUrl: 'https://github.com/Boyapati13/Gold-ai-commander/releases/latest/download/update-manifest.json',
      };

const GITHUB_RELEASE_API =
  'https://api.github.com/repos/Boyapati13/Gold-ai-commander/releases/tags/latest-apk';

function detectNativeApk(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.location.protocol === 'file:') return true;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return Boolean(cap?.isNativePlatform?.());
}

export interface AppUpdaterState {
  currentBuild: AppBuildInfo;
  isNativeApk: boolean;
  swNeedRefresh: boolean;
  webVersionChanged: boolean;
  apkUpdateAvailable: boolean;
  remoteRelease: {
    version: string;
    versionCode: number;
    builtAt: string;
    apkUrl: string;
  } | null;
  checking: boolean;
  lastCheckedAt: string | null;
  statusNote: string | null;
  manualFeedbackVisible: boolean;
  checkNow: () => Promise<void>;
  installApk: () => Promise<void>;
  applyWebUpdate: () => Promise<void>;
  dismissBanner: () => void;
}

export function useAppUpdater(): AppUpdaterState {
  const isNativeApk = detectNativeApk();
  const [swNeedRefresh, setSwNeedRefresh] = useState(false);
  const [webVersionChanged, setWebVersionChanged] = useState(false);
  const [apkUpdateAvailable, setApkUpdateAvailable] = useState(false);
  const [remoteRelease, setRemoteRelease] = useState<AppUpdaterState['remoteRelease']>(null);
  const [checking, setChecking] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [manualFeedbackVisible, setManualFeedbackVisible] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  const swRegistrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const updateSwFnRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);

  const checkRemoteVersion = useCallback(
    async (manual = false) => {
      if (manual) {
        setChecking(true);
        setManualFeedbackVisible(true);
        setStatusNote('Checking for updates...');
      }
      try {
        if (!isNativeApk) {
          // 1) Trigger Service Worker byte-check for PWA/Web OTA
          if (swRegistrationRef.current) {
            await swRegistrationRef.current.update().catch(() => {});
          }
          // 2) Check server /version.json build drift (catches server/dev updates cleanly)
          const res = await fetch(`/version.json?ts=${Date.now()}`, { cache: 'no-store' });
          if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
            const live = (await res.json()) as AppBuildInfo;
            const changed =
              Boolean(live?.builtAt && DEFAULT_BUILD.builtAt && live.builtAt !== DEFAULT_BUILD.builtAt) ||
              (live?.versionCode ?? 1) > DEFAULT_BUILD.versionCode;
            if (changed) {
              setWebVersionChanged(true);
              setDismissed(false);
              setStatusNote(`New Web OTA update ready (${live.version})`);
            } else if (manual && !swNeedRefresh) {
              setStatusNote(`Up to date · v${DEFAULT_BUILD.version}`);
            }
          } else if (manual && !swNeedRefresh) {
            setStatusNote(`Up to date · v${DEFAULT_BUILD.version}`);
          }
        }

        // Check latest GitHub Release APK manifest (for Android APK FOTA & APK downloads)
        let nextRemote: AppUpdaterState['remoteRelease'] = null;
        try {
          const mRes = await fetch(`${DEFAULT_BUILD.manifestUrl}?ts=${Date.now()}`, { cache: 'no-store' });
          if (mRes.ok) {
            const m = (await mRes.json()) as AppBuildInfo;
            if (m?.version) {
              nextRemote = {
                version: m.version,
                versionCode: Number(m.versionCode) || 1,
                builtAt: m.builtAt || '',
                apkUrl: m.apkUrl || DEFAULT_BUILD.apkUrl,
              };
            }
          }
        } catch {
          // Fallback to GitHub Releases tag API
        }

        if (!nextRemote) {
          try {
            const gRes = await fetch(GITHUB_RELEASE_API, { cache: 'no-store' });
            if (gRes.ok) {
              const g = (await gRes.json()) as {
                name?: string;
                published_at?: string;
                assets?: Array<{ name?: string; browser_download_url?: string }>;
              };
              const match = g.name?.match(/v(\d+\.\d+\.(\d+))/i);
              const parsedCode = match?.[2] ? Number(match[2]) : 1;
              const apkAsset = g.assets?.find((a) => a.name?.endsWith('.apk'));
              nextRemote = {
                version: match?.[1] ? match[1] : DEFAULT_BUILD.version,
                versionCode: parsedCode,
                builtAt: g.published_at || '',
                apkUrl: apkAsset?.browser_download_url || DEFAULT_BUILD.apkUrl,
              };
            }
          } catch {
            // Offline or GitHub rate limit
          }
        }

        if (nextRemote) {
          setRemoteRelease(nextRemote);
          const isNewerApk =
            nextRemote.versionCode > DEFAULT_BUILD.versionCode ||
            Boolean(
              isNativeApk &&
                nextRemote.builtAt &&
                DEFAULT_BUILD.builtAt &&
                Date.parse(nextRemote.builtAt) > Date.parse(DEFAULT_BUILD.builtAt) + 60_000
            );
          setApkUpdateAvailable(isNewerApk);
          if (isNativeApk) {
            if (isNewerApk) {
              setDismissed(false);
              setStatusNote(`APK update available: v${nextRemote.version}`);
            } else if (manual) {
              setStatusNote(`APK is up to date · v${DEFAULT_BUILD.version}`);
            }
          }
        } else if (isNativeApk && manual) {
          setStatusNote('Unable to reach GitHub Releases. Check internet connection.');
        }

        setLastCheckedAt(new Date().toISOString());
      } finally {
        if (manual) setChecking(false);
      }
    },
    [isNativeApk, swNeedRefresh]
  );

  useEffect(() => {
    if (isNativeApk) {
      const t = window.setTimeout(() => checkRemoteVersion(false), 2000);
      return () => window.clearTimeout(t);
    }

    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        setSwNeedRefresh(true);
        setDismissed(false);
        setStatusNote('New Web OTA bundle ready to apply.');
      },
      onRegisteredSW(_swUrl, registration) {
        if (registration) swRegistrationRef.current = registration;
      },
    });
    updateSwFnRef.current = updateSW;

    const timer = window.setInterval(() => {
      checkRemoteVersion(false);
    }, 5 * 60_000);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkRemoteVersion(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [isNativeApk, checkRemoteVersion]);

  const applyWebUpdate = useCallback(async () => {
    if (updateSwFnRef.current && swNeedRefresh) {
      await updateSwFnRef.current(true);
    }
    window.location.reload();
  }, [swNeedRefresh]);

  const installApk = useCallback(async () => {
    const url = remoteRelease?.apkUrl || DEFAULT_BUILD.apkUrl;
    if (!isOfficialApkUrl(url)) {
      setStatusNote('Update address was rejected.');
      setManualFeedbackVisible(true);
      return;
    }
    setStatusNote('Opening the Android installer. Do not uninstall.');
    setManualFeedbackVisible(true);
    try {
      await installOfficialApk(url);
    } catch (error) {
      setStatusNote(error instanceof Error ? error.message : 'Update could not start.');
    }
  }, [remoteRelease]);

  return {
    currentBuild: DEFAULT_BUILD,
    isNativeApk,
    swNeedRefresh: !dismissed && swNeedRefresh,
    webVersionChanged: !dismissed && webVersionChanged,
    apkUpdateAvailable: !dismissed && apkUpdateAvailable,
    remoteRelease,
    checking,
    lastCheckedAt,
    statusNote,
    manualFeedbackVisible,
    checkNow: () => checkRemoteVersion(true),
    installApk,
    applyWebUpdate,
    dismissBanner: () => {
      setDismissed(true);
      setManualFeedbackVisible(false);
    },
  };
}
