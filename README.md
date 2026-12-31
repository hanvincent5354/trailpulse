# TrailPulse Offline — Mountain & Ultra-Trail GPS

Rock-solid offline-first hiking & ultra-trail app built for real dead-zone trails (Lake Toba 60K, CULTRA, MYULTRA, Titiwangsa / Malaysian jungle trails).

Read the full architectural audit and PWA vs. Capacitor decision in [`docs/ARCHITECTURE_DECISION.md`](./docs/ARCHITECTURE_DECISION.md).

---

## Quick Start (Dev Mode)

Run both the frontend and the lightweight safety/watchdog email server:

```bash
npm install

# Terminal 1: Safety & Overdue-Watchdog Email Server (http://localhost:8787)
npm run dev:server

# Terminal 2: TrailPulse Offline UI (http://localhost:5173)
npm run dev
```

In dev mode with no email API keys configured, the safety server uses a zero-config **Dev Outbox** (`GET /api/outbox`) so you can test instant check-ins, emergency emails, and overdue watchdog alerts right inside the **Safety** tab.

---

## Building for Production & Native iOS/Android (Capacitor)

To avoid Safari 7-day cache eviction and get true native filesystem storage (`Directory.Data`) + background GPS:

```bash
# 1. Build web bundle & server
npm run build
npm run build:server

# 2. Add iOS / Android native shells (first time only)
npm install -D @capacitor/cli @capacitor/android @capacitor/ios
npx cap add android
npx cap add ios

# 3. Sync built web assets into native shells
npm run cap:sync
npm run cap:android   # or npm run cap:ios
```

### Required Native Permissions
- **Android (`android/app/src/main/AndroidManifest.xml`):**
  - `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `ACCESS_BACKGROUND_LOCATION`, `FOREGROUND_SERVICE_LOCATION`
- **iOS (`ios/App/App/Info.plist`):**
  - `NSLocationWhenInUseUsageDescription`, `NSLocationAlwaysAndWhenInUseUsageDescription`
  - `UIBackgroundModes`: `location`

---

## Setting Up Local Offline Tile Packs (PMTiles)

TrailPulse supports **two** eviction-proof offline map modes:

### Option 1: Built-in Route Region Downloader (Zero Setup)
Open the **GPX & Cache** tab and tap **Download Offline Topo Pack for This Trail**. Tiles from OpenTopoMap are saved directly into Capacitor Native Filesystem (on mobile) or persistent IndexedDB (on web)—never the volatile Service Worker Cache API.

### Option 2: Self-Hosted / Local Regional PMTiles Archive (Recommended for 60K–100K Ultras)
For an entire mountain range (e.g., all of Peninsular Malaysia or Lake Toba / North Sumatra) in a single offline file with crisp vector **dotted hikeable trails**:

1. Install the open-source `pmtiles` CLI from [protomaps/go-pmtiles](https://github.com/protomaps/go-pmtiles/releases).
2. Extract your race region from a Protomaps daily build (no API key or paywall):
   ```bash
   # Example: Lake Toba / Samosir bounding box
   pmtiles extract https://build.protomaps.com/20261201.pmtiles public/tiles/lake-toba.pmtiles \
     --bbox=98.40,2.20,99.20,2.95 --maxzoom=15

   # Example: Peninsular Malaysia (Titiwangsa / Selangor / Cameron Highlands)
   pmtiles extract https://build.protomaps.com/20261201.pmtiles public/tiles/peninsular-my.pmtiles \
     --bbox=100.0,1.2,104.5,6.8 --maxzoom=14
   ```
3. In the app's **GPX & Cache** tab, enter `/tiles/lake-toba.pmtiles` in the **PMTiles Archive URL** field, then switch the map layer toggle (`TOPO` → `OSM` → `PMTILES`).

---

## Configuring Real Email Dispatch (Safety Signal & Overdue Watchdog)

The safety server (`server/index.ts`) automatically picks the configured provider via environment variables:

### Option A: Resend API (Recommended — simplest for production)
```bash
RESEND_API_KEY=re_xxxxxxxxxxxxx
MAIL_FROM="TrailPulse Safety <safety@yourdomain.com>"
PORT=8787
npm run start:server
```

### Option B: Standard SMTP (Gmail App Password, Postmark, AWS SES, Fastmail)
```bash
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=youraddress@gmail.com
SMTP_PASS=your-16-char-app-password
MAIL_FROM="TrailPulse Safety <youraddress@gmail.com>"
npm run start:server
```

### Option C: Live Ethereal Test Inbox (No real emails sent, gives clickable preview URL)
```bash
USE_ETHEREAL=true npm run dev:server
```

### Option D: Zero-Config Dev Outbox (Default)
Leave all mail env vars unset; every check-in and overdue watchdog email is rendered in full and viewable at `GET http://localhost:8787/api/outbox` and inside the **Safety** tab.

---

## Configuring Free Telegram Bot & WhatsApp Safety Alerts

### Telegram Bot (Free, 100% Automated — Includes Native Map Pin)
1. Open Telegram, message **`@BotFather`**, send `/newbot`, and copy your `TELEGRAM_BOT_TOKEN`.
2. Add the bot to your family/crew group (or DM it) and get the chat ID (e.g. `-1001234567890`).
3. Start the safety server with your token:
   ```bash
   TELEGRAM_BOT_TOKEN=123456:ABC-DEF... npm run start:server
   ```
4. Enter your Chat ID(s) in the **Safety** tab. Both instant check-ins and automatic Overdue Watchdog alerts will deliver a formatted status message **and** a native interactive Telegram map pin.

### WhatsApp Tier A (Zero Setup — Works Immediately)
In the **Safety** tab, optionally enter a WhatsApp phone number (e.g. `60123456789`) and tap **Share Live Pin via WhatsApp (1-Tap)** — opens WhatsApp pre-filled with your Google Maps pin, trail progress, and battery %. No WhatsApp Business account required.

---

## Running Tests

```bash
npm test
```

Covers:
- GPX 1.1 parser & COROS exporter roundtrip
- Synthetic noisy mountain GPX smoothing accuracy (outlier spike rejection + Savitzky-Golay + COROS hysteresis D+/D-)
- Route merge/split and self-contained `#bundle=` share links
- Offline safety queue persistence, exponential backoff retry, and reconnect flush
- Server-side overdue-hiker watchdog timer (deadline + grace trigger, ETA extension, disarm)
- Hyperlocal Open-Meteo hazard evaluation & staleness badges
