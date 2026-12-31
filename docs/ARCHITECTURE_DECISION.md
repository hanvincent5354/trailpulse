# Architecture Decision Record: TrailPulse Offline Trail Engine

**Status:** Accepted  
**Target Use Case:** Multi-hour to multi-day mountain ultra-trails and jungle routes in zero-signal dead zones (Lake Toba 60K, CULTRA, MYULTRA, Titiwangsa / Malaysian jungle trails).

---

## 1. Post-Mortem: Why the Previous Offline GPX PWA Failed on Real Trails

Browser-only PWAs consistently break in mountain and tropical jungle conditions for five structural reasons:

1. **OS Cache Eviction (Especially iOS Safari & WebView):**
   - Safari/WebKit enforces a **7-day ITP (Intelligent Tracking Prevention) script-writable storage eviction** policy for sites not opened as an installed Home Screen PWA—and even installed PWAs face silent eviction of Cache API & IndexedDB under iOS low-storage pressure (common when hikers record 4K trail videos/photos).
   - Android Chrome can also evict non-persistent origin storage (`navigator.storage.persist()` is silently denied on many mobile browsers unless heuristics are met).
2. **Fragile Raster Tile Caching via Service Worker Cache API:**
   - Caching thousands of individual 256×256 PNG tiles in the Service Worker Cache API creates massive I/O overhead, partial-region gaps ("checkerboard tiles" at zoom 15–16), and opaque response quota inflation (a 20 KB opaque tile can consume 7 MB of counted browser quota).
3. **No Reliable Background GPS:**
   - Mobile browsers suspend JavaScript execution and geolocation callbacks within seconds of locking the screen or switching to the camera app, causing fragmented tracks, missed off-course alerts, and inability to capture live coordinates for dead-man check-ins.
4. **Weak Trail UX:**
   - Generic web map wrappers lack readable outdoor topo hierarchy (clear dotted trails vs. paved roads, contour lines, water/aid POIs), suffer from uncalibrated GPS elevation inflation (raw GPS D+ is routinely 25%–55% too high compared to barometric watches like COROS), and have tiny touch targets unusable with sweaty hands or rain on the screen.
5. **No Offline-Resilient Safety Loop:**
   - A safety button that fails with `TypeError: Failed to fetch` in a valley dead zone—and never retries when you crest a ridge with 1 bar of 4G—is worse than useless.

---

## 2. Architecture Options Evaluated

| Criterion | Option A: Hardened Offline-First PWA (PMTiles in OPFS/IDB + Service Worker) | Option B: Capacitor-Wrapped Native Shell + Shared Offline-First Web Core |
|---|---|---|
| **Tile & GPX Persistence** | Good on Android Chrome with `storage.persist()`, **still vulnerable** to iOS storage pressure & 7-day Safari eviction if not pinned. | **Rock-solid.** Files stored in native app sandbox (`Documents` / `Library/NoCloud`) via `@capacitor/filesystem`. Zero Safari ITP eviction. |
| **Offline Map Format** | PMTiles in OPFS (single-file HTTP range emulation). Limited by browser quota (~60% disk or 1–2 GB cap on iOS). | PMTiles / MBTiles stored directly on native filesystem. Multi-gigabyte regional packs (e.g., all of Peninsular Malaysia + Sumatra) supported cleanly. |
| **Background GPS Tracking** | **Broken when screen locked.** Browser suspends `watchPosition`. | **Full native background GPS** via `@capacitor-community/background-geolocation` with foreground service notification on Android & location background mode on iOS. |
| **Battery & Offline Queue** | Web Background Sync unsupported on iOS Safari; requires app foreground to flush. | Native network listener + background fetch / foreground service reliably flushes queued safety check-ins the instant signal returns on a ridge. |
| **Map Rendering Quality** | MapLibre GL JS (WebGL) — crisp vector/topo styling, custom dotted trails, contours. | Same MapLibre GL JS engine inside Capacitor WebView (WKWebView / Android WebView), hardware-accelerated. |
| **Development Velocity** | Fast (100% React/TypeScript/Vite). | **Identical velocity** (100% React/TypeScript/Vite) + thin Capacitor native bridge (`npx cap sync`). Runs in browser for instant dev/testing and builds to `.ipa`/`.apk` for race day. |
| **Distribution / Friction** | Zero install friction for sharing links with friends. | Web build serves as instant zero-friction route viewer/sharer; Capacitor native build is the race-day mountain workhorse. |

---

## 3. Decision: ONE Clear Path

> **Recommendation: Capacitor-Wrapped Native Shell backed by a Unified Offline-First Web Core (React + TypeScript + Vite + MapLibre GL + PMTiles).**

Do **not** waste another cycle relying purely on browser Cache API / Safari PWA storage for mountain races. Instead, we build a **single TypeScript/React codebase** with a clean `StorageAdapter` abstraction:

- **On Native (iOS / Android via Capacitor):** Automatically writes GPX tracks, PMTiles/tile packs, weather cache, and the safety check-in queue to the **native local filesystem** (`@capacitor/filesystem` / `Directory.Data`), uses native Geolocation & Network listeners, and is completely immune to browser cache eviction.
- **On Web (Desktop/Mobile Browser):** Falls back seamlessly to **OPFS (Origin Private File System) + IndexedDB** with `navigator.storage.persist()` requested at startup and a Service Worker strictly for app-shell assets—so you can test locally, edit routes on desktop, and share one-tap route links with friends without forcing an app-store install.

---

## 4. Core Technical Pillars Implemented

1. **Unified Storage Abstraction (`src/core/storage/`):**
   - `StorageAdapter` interface with `CapacitorFsAdapter` (native) and `IndexedDbOpfsAdapter` (web), plus storage quota & persistence diagnostics surfaced directly in the UI.
2. **AllTrails-Grade Open Topo Map (`src/core/map/`):**
   - MapLibre GL JS with open, non-paywalled sources: OpenTopoMap / OSM raster-topo + Protomaps/PMTiles local archive protocol (`pmtiles://`), plus custom trail styling (**crisp dotted lines for hikeable trails**, high-contrast route overlay, contour cues, peaks, water/aid/bailout markers, and Daylight/Night outdoor themes).
   - Built-in **Offline Region Downloader** that caches map tiles for the exact route bounding box + buffer into persistent storage (not volatile Cache API), with progress tracking and MB budget display.
3. **COROS-Calibrated GPX Math Engine (`src/core/gpx/`):**
   - Outlier spike rejection (vertical velocity & median filter) → Savitzky-Golay elevation smoothing → Haversine 2D/3D distance → Hysteresis deadband elevation gain/loss (configurable 3–5m threshold) → optional Open-Meteo DEM cross-check.
   - Drag-and-drop import/export (COROS-compatible GPX 1.1), instant track merge & split, and checkpoint/aid-station editor.
4. **Self-Contained Shareable Route Bundles (`src/core/bundle/`):**
   - Single `.trailpulse.json` file or compressed URL hash link containing GPX geometry, waypoints, trail condition notes (mud, leeches, water flow), photo metadata, and offline region manifest.
5. **Workable Weather + Safety Signal + Server-Side Overdue Watchdog (`src/core/weather/`, `src/core/safety/`, `server/`):**
   - Live hyperlocal ridge/summit/start weather via Open-Meteo (free, no key) cached offline with staleness badge and thunderstorm/rain/wind/heat alerts.
   - Offline-queued check-ins ("I'm Safe", "Delayed + New ETA", "Emergency") that auto-flush on reconnect.
   - Lightweight Node.js email dispatcher (Resend API, SMTP/Nodemailer, or zero-config local Dev Outbox) with a **server-side overdue-hiker watchdog timer** that emails emergency contacts automatically if the hiker misses their scheduled check-in window.
