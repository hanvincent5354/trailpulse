# TrailPulse — BRD v3.0: End-to-End User Journeys & Execution Plan

See also:
- `docs/ARCHITECTURE_DECISION.md`
- `docs/ALLTRAILS_SCREEN_AUDIT.md`
- `docs/ANDROID_PLAY_STORE_ROADMAP.md`

---

## 1. Core App Modes
TrailPulse separates **Planning a Hike** from **Being On the Hike**:
1. **New User Onboarding (First Open):** Zero-login 3-step sheet (Name + Safety Channels [WhatsApp / Telegram / Email] → GPS & Persistent Offline Storage → First Trail / Online Search / Import GPX).
2. **Existing User — Pre-Hike Planning ("Going to the Hike"):**
   - Search local trails **or search online OSM hiking trails** (free Overpass API + DEM elevation enrichment) and import in 1 tap.
   - Trail Detail includes a **Pre-Hike Readiness Bar**: (1) Offline Topo Map cached, (2) Summit Weather & Hazards fetched/cached offline, (3) Safety Channels ready.
   - Tapping **Start Hike** opens a sleek **Pre-Start Safety Gate**: choose channels (WhatsApp / Telegram / Email), optionally send "Starting Hike" check-in, and optionally arm the Overdue Watchdog (pre-filled with Naismith ETA) before stepping past the last bar of signal.
3. **Existing User — Active Hike ("On the Hike"):**
   - Opening the app while a hike is active drops straight into **Full-Screen Active Navigation** (auto-recovered across refreshes/reboots).
   - Includes free **Wrong-Turn Alerts** (vibration + beep), **Pocket OLED HUD**, and a floating **Quick SOS / Check-In** button right on the map.
   - Tapping **End** opens the **Post-Hike Safe-Finish Sheet** with actual distance/time and 1-tap **"Finished Safely & Disarm Watchdog"**.
4. **Power User — Ultra-Trail & Crew Prep:**
   - Race GPX import → Raw vs COROS-smoothed D+ & DEM check → Split/Merge aid-station legs → Custom Waypoints & Cutoffs → Offline Topo / Local PMTiles → Print Topo Sheet → 1-Tap `#bundle=` Crew Share Link.
