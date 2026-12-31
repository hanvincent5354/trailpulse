# TrailPulse — Business Requirements Document (BRD) & User Stories

See also:
- `docs/ARCHITECTURE_DECISION.md`
- `docs/ALLTRAILS_SCREEN_AUDIT.md`
- `docs/ANDROID_PLAY_STORE_ROADMAP.md`

---

## 1. Executive Summary & Problem Statement

TrailPulse is a **phone-first, eviction-proof offline hiking & ultra-trail app** built for everyday hikers and trail runners (Lake Toba 60K, CULTRA, MYULTRA, Malaysian jungle trails) who do not own a smartwatch.

Core objectives:
1. Unlock every safety- and navigation-critical feature that AllTrails locks behind AllTrails+ (MYR 49.90/yr) and Peak (MYR 109.90/yr) for free, with zero login wall.
2. Deliver an **Apple Maps / iOS HIG-caliber interface** (SF Pro typography, tabular numerals, frosted glass bottom sheets, grouped inset lists—zero "AI-slop" text bubbles).
3. Support **Email + Telegram + WhatsApp** safety check-ins and server-side Overdue Hiker Watchdog alerts with offline queuing and auto-flush on reconnect.
4. Provide a clear, permanent **Android APK + Google Play Store** path so a browser refresh or OS cache eviction never leaves a hiker stranded in the jungle.

## 2. Safety Messaging Requirements (What Is Needed From You)

- **Telegram Bot API (Free, Automated):** Create a bot via `@BotFather` (`TELEGRAM_BOT_TOKEN`) and add it to your family/crew group (`TELEGRAM_CHAT_ID`). Supports automated Overdue Watchdog alerts + native interactive Telegram map pins (`sendLocation`).
- **WhatsApp Tier A (Free, Zero Setup):** 1-tap `wa.me` deep link pre-filled with GPS pin, trail name, km remaining, battery %, and ETA. Requires no business account; hiker taps Send.
- **WhatsApp Tier B (Automated Cloud API — Optional):** Requires a Meta Developer account + WhatsApp Business Cloud API app, a dedicated phone number not registered on personal WhatsApp, a Meta-approved utility message template, and `WHATSAPP_PHONE_NUMBER_ID` + `WHATSAPP_ACCESS_TOKEN`.
- **Email (Resend / SMTP / Dev Outbox):** Automated check-ins and overdue watchdog alerts.

## 3. User Stories Summary
- `US-01`: Apple-like Map-First Experience (SF Pro, frosted sheets, OLED dark/daylight, tabular numerals)
- `US-02`: AllTrails+ & Peak Unlocked Free (Offline maps, wrong-turn alerts, slope-grade coloring, flythrough preview, printable topo sheet, GPX export, custom routes, hourly weather)
- `US-03`: Phone-Only Live GPS, Free Wrong-Turn Alert & Crash/Refresh Recovery
- `US-04`: Multi-Channel Offline-Queued Safety Check-In (Email + Telegram + WhatsApp)
- `US-05`: Zero-Setup 1-Tap WhatsApp Share (`wa.me`)
- `US-06`: Server-Side Overdue Hiker Watchdog across Email, Telegram, and WhatsApp
