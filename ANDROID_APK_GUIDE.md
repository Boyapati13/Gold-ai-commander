# Building a Standalone Android `.apk` for Aurum Gold Desk

This project is now **100% standalone-ready** — it runs live Gold (`XAU/USD`) signals, the 7-gate formula, live RSS `BUY/SELL` news alerts, backtesting, TradingView charts, and the Risk & Journal calculator directly on the phone's internet connection with **no backend server required**.

> Because Android SDK, Java, and Gradle are not available inside this browser build sandbox, the binary `.apk` file must be compiled on your computer or via GitHub Actions.

---

## Option 1 — True Standalone `.apk` (No Server Needed, Uses Phone Internet Only)

Using **Capacitor** (`capacitor.config.ts` is already included with `CapacitorHttp` enabled so Android bypasses WebView CORS for Binance, Yahoo Finance `DXY/US10Y/GC=F`, and RSS feeds):

```bash
# 1. Install Capacitor packages
npm install @capacitor/core @capacitor/cli @capacitor/android

# 2. Build the production web bundle
npm run build

# 3. Create the Android project (first time only)
npx cap add android

# 4. Sync web assets & config into Android
npx cap sync android

# 5. Build the debug APK (requires Android Studio / JDK 17+)
cd android
./gradlew assembleDebug
```

Your installable `.apk` will be at:
`android/app/build/outputs/apk/debug/app-debug.apk`

*(Or run `npx cap open android` to open in Android Studio and generate a signed release `.apk`.)*

---

## Option 2 — Quick `.apk` via PWABuilder (Zero Local Setup)

1. Deploy this app to a public HTTPS URL (or use the shared HTTPS URL).
2. Open [https://www.pwabuilder.com](https://www.pwabuilder.com) and paste the HTTPS URL.
3. Click **Package for stores → Android → Download `.apk` / `.aab`**.
4. Install the downloaded `.apk` on your Android phone.
