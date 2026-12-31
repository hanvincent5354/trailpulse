# AllTrails Live Screen-by-Screen Audit & TrailPulse Counter-Design

**Audit Method:** Direct live inspection of `https://www.alltrails.com` on Malaysian trails (*Bukit Gasing Loop*, *Broga Hill Peak 3 via MPKJ Trail*, *Taman Gunung Nuang*) without logging in or bypassing paywalls.

---

## 1. Screen-by-Screen Findings on AllTrails

### Screen A: Explore & Search (`/explore`)
- **What works well (KEEP / STEAL):**
  - Split-pane map + trail card sidebar with instant distance pills (`4.5 km`, `4.0 km`) on the map.
  - Clear visual hierarchy on trail cards: colored difficulty shape (`Easy` / `Moderate` / `Hard` / `Strenuous`), distance, estimated time (`Est. 1.5–2 hr`), and inline access warnings directly in trail titles (e.g., `[PRIVATE PROPERTY]`).
  - Fast top filter pills (`Difficulty`, `Length`, `Elevation`, `Activity`, `Features`).
- **What's broken / frustrating (FIX):**
  - Compact explore cards omit elevation gain (`D+`) and route type until you click in.
  - Clicking `3D` or browsing >2 trails triggers a hard login modal (`"To keep exploring trails, log in or sign up for free"`)—and closing it redirects you back to `/explore`.

### Screen B: Trail Detail Page (`/trail/malaysia/selangor/bukit-gasing-loop`)
- **What works well (KEEP / STEAL):**
  - **5-Column Glanceable Stats Bar:** `Length` | `Elevation gain` | `Elevation loss` | `Estimated time` | `Route type` (`Loop` / `Out & back` / `Point to point`).
  - **Top Caution Badge:** `Caution [1 alert]` directly under the title so hazards are impossible to miss.
  - **Structured Trail Summary:** Grouped into **Highlights**, **Challenges** (e.g., *muddy sections, steep climbs, navigation difficulties*), and **Recommended Gear** (*sturdy footwear, insect repellent, poles*).
- **What's broken / paywalled (FIX):**
  - **Reviews Login Wall:** Individual hiker condition reports are hidden behind sign-up.
  - **Aggressive AllTrails+ Paywall (MYR 49.90/yr) & Peak Paywall (MYR 109.90/yr):**
    - `Unlimited Map Downloads` (offline maps) -> **Paywalled**
    - `Wrong-Turn Alerts` -> **Paywalled**
    - `Export GPX` / `Print Map` -> **Paywalled**
    - `Hourly Weather / Trail Conditions` -> **Paywalled**
    - `Live Share` -> **Paywalled**
    - `Custom Routes` -> **Paywalled (Peak MYR 109.90/yr)**
  - **No interactive elevation profile** on anonymous trail detail view; clicking `Expand map` hits the login wall.

### Screen C: Interactive Map & Layer Picker (`/explore/trail/...`)
- **What works well (KEEP / STEAL):**
  - **Primary Route Styling:** Bright, high-contrast **green solid line with directional arrows** along the track + **half-black/half-green start/end trailhead marker**.
  - **Secondary Trails:** Thin **dark dashed/dotted lines** for intersecting hikeable paths.
  - **Topo Context:** Contour lines with elevation numbers, peak elevation labels, green forest shading, and circular brown/tan POI pins (Trailheads, Viewpoints, Restrooms).
  - **Clean Layer Drawer:** Base map selector + quick detail toggles (`Your waypoints`, `Waymarked hiking trails`).
- **What's broken / missing for phone-only hikers (FIX):**
  - Assumes either paid AllTrails+ or a connected Garmin/COROS watch (`Send to Garmin [Plus]`). Everyday hikers who cannot afford a RM 1,500–3,000 GPS watch are left without free wrong-turn alerts, free offline maps, or a battery-saving phone-only navigation HUD.

---

## 2. How TrailPulse Beats AllTrails (100% Free, Phone-Only, Zero Login Wall)

| Capability | AllTrails (Free) | AllTrails+ / Peak | TrailPulse Offline |
|---|---|---|---|
| **Offline Topo Maps** | Blocked | MYR 49.90/yr | **Free** (Native FS / IDB + PMTiles) |
| **Wrong-Turn / Off-Course Alerts** | Blocked | MYR 49.90/yr | **Free** (Phone GPS + Vibration + Audio Beep) |
| **Phone-Only Live GPS Computer** | Limited | Requires sub | **Free** (Dist left, D+ left, Pace, Next Water/Aid, Pocket Mode) |
| **GPX Import / Export / Merge / Split** | Blocked | MYR 49.90–109.90/yr | **Free**, zero login |
| **Elevation Accuracy** | Inflated raw GPS | Inflated raw GPS | **Savitzky-Golay + Hysteresis D+** (shows Raw vs Smoothed) |
| **Hourly Ridge Weather & Hazards** | Blocked | MYR 49.90/yr | **Free** (Open-Meteo cached offline + Storm/Rain/Heat alerts) |
| **Safety Check-In + Overdue Watchdog** | Blocked | Live Share (online only) | **Free** (Offline-queued + Auto-flush + Server Overdue Email) |
| **Trail Condition Notes & Alerts** | Behind login wall | Behind login wall | **Free**, bundled inside 1-tap share links |
