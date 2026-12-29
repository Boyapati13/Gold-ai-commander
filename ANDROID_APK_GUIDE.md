# Aurum Gold Desk — Android installation

Download the latest signed standalone debug APK from the [GitHub Releases page](https://github.com/Boyapati13/Gold-ai-commander/releases/tag/latest-apk). Install on the same device to preserve your local journal and encrypted Tauric vault when the signing certificate is unchanged. Android may require permission to install from the browser or file manager; only install releases from this repository.

The app supports delayed COMEX gold futures research, news and calendar reminders, read-only personal Tauric access, TradingView charts, risk estimates and on-demand historical backtests. These are research tools, not verified executable entry signals. Licensed live GC/MGC data and NinjaTrader OAuth require their own authorized connection; background/lock-screen push alerts are not provided by the APK. Internet access is required for fresh data. The personal Tauric API key stays in the locally encrypted vault and is sent only to Tauric during an unlocked session.

## Build locally

Use Node.js 22, Java 21, Android Studio and an installed Android SDK. The GitHub Actions workflow is the reference build.

```bash
npm ci
npm run lint && npm test && npm run build
npm install --no-save @capacitor/core@8 @capacitor/cli@8 @capacitor/android@8
npx cap add android  # first time only
npx cap sync android
cd android
./gradlew assembleDebug
```

The generated APK is `android/app/build/outputs/apk/debug/app-debug.apk`. Local debug builds use the local signing key and may not update an official release in place; export your journal before replacing an installation. The existing CI publishes version metadata for app update checks.
