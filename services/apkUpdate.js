const PATHS = new Set([
  '/Boyapati13/Gold-ai-commander/releases/download/latest-apk/AurumGoldDesk.apk',
  '/Boyapati13/Gold-ai-commander/releases/latest/download/AurumGoldDesk.apk',
]);

export function isOfficialApkUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'github.com' && PATHS.has(url.pathname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

export async function installOfficialApk(url) {
  if (!isOfficialApkUrl(url)) throw new Error('Update address was rejected.');
  const plugin = window.Capacitor?.registerPlugin?.('DeskUpdate');
  if (plugin?.install) {
    await plugin.install({ url });
    return;
  }
  window.open(url, '_blank', 'noopener');
}
