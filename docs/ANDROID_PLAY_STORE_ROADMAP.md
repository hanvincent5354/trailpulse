# Android App & Google Play Store Deployment Plan

**Why a Web App Alone Fails in the Jungle:**
In a mobile browser, an accidental pull-to-refresh, switching to the camera app, or Android's Doze/RAM killer can unload the tab. If you have zero cell signal in the middle of Gunung Nuang or Lake Toba, a browser reload without native persistence means **your map, active navigation, and recorded track vanish at the worst possible moment**.

This plan takes TrailPulse from today's codebase to a **permanent, eviction-proof Android app** that you can sideload immediately (never expires) and publish to the Google Play Store.

---

## Stage 1: Permanent Android APK Today (Zero Cost, Never Expires)

Unlike iOS free developer builds (which Apple revokes after 7 days), a **self-signed Android APK installed on your phone NEVER expires and NEVER gets removed**.

### 1. Initialize the Capacitor Android Project
```bash
cd trailpulse
npm run build
npm install -D @capacitor/cli @capacitor/android
npx cap add android
npx cap sync android
```

### 2. Add Jungle-Proof Native Plugins
```bash
npm install @capacitor-community/background-geolocation @capacitor/haptics @capacitor/keep-awake
npx cap sync android
```
- **`@capacitor-community/background-geolocation`:** Runs an Android **Foreground Service** (`FOREGROUND_SERVICE_LOCATION`) with a persistent status-bar notification (`"TrailPulse Navigating · 12.4 km · On Trail"`). Android's battery manager will **not** kill GPS recording while the phone is locked in your running vest.
- **`@capacitor/filesystem` (already integrated):** Stores GPX routes, offline topo tiles, PMTiles packs, and 5-second GPS breadcrumb checkpoints in `Directory.Data` (app-private internal storage—zero OS cache eviction).
- **`@capacitor/haptics`:** Strong native vibration patterns for wrong-turn alerts even when the phone is in a waterproof pouch.

### 3. Configure `android/app/src/main/AndroidManifest.xml`
Add these permissions inside `<manifest>`:
```xml
<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />
<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
<uses-permission android:name="android.permission.ACCESS_BACKGROUND_LOCATION" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE_LOCATION" />
<uses-permission android:name="android.permission.WAKE_LOCK" />
<uses-permission android:name="android.permission.VIBRATE" />
```

### 4. Disable Aggressive OEM Battery Killers (Xiaomi / Samsung / Oppo / Vivo)
In the app's first-run onboarding on Android, direct the hiker to:
`Settings → Apps → TrailPulse → Battery → Unrestricted`
This ensures Chinese OEM ROMs (MIUI/HyperOS, ColorOS, OneUI) do not throttle GPS polling during a 12-hour ultra.

### 5. Build a Signed Release APK for Immediate Trail Use
```bash
# Generate your permanent release keystore once (BACK THIS FILE UP!)
keytool -genkey -v -keystore trailpulse-release.jks -keyalg RSA -keysize 2048 -validity 10000 -alias trailpulse

# Build release APK
cd android
./gradlew assembleRelease
# Output: android/app/build/outputs/apk/release/app-release.apk
```
Transfer `app-release.apk` to your Android phone and install. It will live permanently on your phone with full offline storage and zero browser chrome.

---

## Stage 2: Crash & Reboot Survival Guarantees (Already Wired in Code)

Even inside a native Android app, a phone can overheat or run out of battery mid-race. TrailPulse protects against this at the data layer:
1. **Auto-Checkpointed Active Session (`src/core/navigation/liveTracker.ts`):** Every GPS fix and navigation state update is persisted to `TrailStorageAdapter` (`Directory.Data` on Android, IndexedDB on Web). Reopening the app after a crash, refresh, or battery swap **automatically restores your active hike, recorded breadcrumb track, elapsed time, and off-course monitor**.
2. **Offline-First Tile Storage (`src/core/map/offlineTiles.ts`):** Downloaded topo tiles and local PMTiles archives live in persistent storage, never in the volatile browser Cache API.
3. **Offline-First Safety Queue (`src/core/safety/offlineQueue.ts`):** Unsent check-ins and SOS alerts survive app restarts and auto-flush the instant cell signal returns on a ridge.

---

## Stage 3: Publishing to Google Play Store (Public Release Checklist)

When you are ready to share TrailPulse publicly on Google Play:

1. **Google Play Developer Account:** One-time \$25 USD registration at `play.google.com/console`.
2. **Build Signed Android App Bundle (`.aab`):**
   ```bash
   npm run build
   npx cap sync android
   cd android
   ./gradlew bundleRelease
   # Output: android/app/build/outputs/bundle/release/app-release.aab
   ```
   Ensure `android/variables.gradle` targets `targetSdkVersion = 35` (Google Play API level requirement).
3. **Play Console Mandatory Declarations (Location Apps):**
   - **Prominent In-App Disclosure:** Before requesting `ACCESS_BACKGROUND_LOCATION`, display a full-screen explanation: *"TrailPulse collects location data to track your trail route, trigger wrong-turn alerts, and attach GPS coordinates to safety check-ins even when the screen is locked."*
   - **30-Second Screencast Video:** Google Play requires a short unlisted YouTube video demonstrating the prominent disclosure dialog and foreground notification during active trail tracking.
   - **Privacy Policy URL:** Host a simple static page explaining that GPS tracks stay locally on-device and are only transmitted to user-configured emergency contacts when the user triggers a check-in or arms the watchdog.
   - **Data Safety Form:** Declare `Location (Precise)` — collected only for app functionality & user-initiated safety alerts; not shared with third-party advertisers.
4. **Google Play Personal Account Closed Testing Gate:**
   - Recruit **12 testers** (e.g., your trail running / MYULTRA / CULTRA crew) opted into the Closed Testing track for **14 consecutive days**.
   - After 14 days, submit for Production Review (typically approved in 2–5 days).

---

## Stage 4: Optional Future iOS App Store Path
Because the entire app is built on Capacitor + React/TypeScript, publishing to iOS later requires **zero rewrite**:
```bash
npm install -D @capacitor/ios
npx cap add ios
npx cap sync ios
npx cap open ios   # Archive & upload to App Store Connect via Xcode ($99/yr Apple Developer account)
```
