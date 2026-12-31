import { buildGoogleMapsLink } from './emailDispatcher.js';

export interface TelegramMessageInput {
  chatIds: string[];
  title: string;
  body: string;
  lat: number | null;
  lon: number | null;
}

export interface DispatchedTelegramRecord {
  id: string;
  sentAt: string;
  provider: 'telegram-bot-api' | 'dev-outbox';
  chatId: string;
  text: string;
  lat: number | null;
  lon: number | null;
  locationPinSent: boolean;
}

/**
 * Formats a clean, plain-text Telegram alert (also reusable for WhatsApp Tier A).
 */
export function formatInstantAlertText(input: {
  kind: 'safe' | 'delayed' | 'emergency' | 'overdue';
  hikerName: string;
  trailName: string;
  timestamp: string;
  lat: number | null;
  lon: number | null;
  batteryPct: number | null;
  completedKm?: number;
  remainingKm: number;
  newEtaIso?: string;
  message?: string;
}): string {
  const headerMap = {
    safe: 'TRAILPULSE · SAFE CHECK-IN',
    delayed: 'TRAILPULSE · DELAYED (NEW ETA)',
    emergency: 'TRAILPULSE · EMERGENCY — NEED HELP',
    overdue: 'TRAILPULSE · OVERDUE HIKER ALERT',
  };

  const mapsLink = buildGoogleMapsLink(input.lat, input.lon);
  const lines = [
    headerMap[input.kind],
    `Hiker: ${input.hikerName}`,
    `Trail: ${input.trailName}`,
    `Time: ${input.timestamp}`,
    input.completedKm !== undefined
      ? `Progress: ${input.completedKm.toFixed(1)} km done · ${input.remainingKm.toFixed(1)} km left`
      : `Remaining: ${input.remainingKm.toFixed(1)} km`,
    `Battery: ${input.batteryPct !== null ? `${input.batteryPct}%` : 'Unknown'}`,
    input.newEtaIso ? `Updated ETA: ${input.newEtaIso}` : '',
    input.message ? `Note: ${input.message}` : '',
    mapsLink ? `Location: ${mapsLink}` : 'Location: GPS unavailable',
  ].filter(Boolean);

  return lines.join('\n');
}

/**
 * Telegram Bot API dispatcher (100% free via @BotFather).
 * Sends BOTH a formatted status message (`sendMessage`) AND a native interactive
 * Telegram map pin (`sendLocation`) when GPS coordinates are available.
 * Falls back cleanly to a local Dev Outbox when `TELEGRAM_BOT_TOKEN` is unset.
 */
export class TelegramDispatcher {
  private outbox: DispatchedTelegramRecord[] = [];
  private fetchFn: typeof fetch;
  private botToken?: string;

  constructor(options?: { botToken?: string; fetchFn?: typeof fetch }) {
    this.botToken = options?.botToken ?? process.env.TELEGRAM_BOT_TOKEN;
    this.fetchFn = options?.fetchFn ?? fetch.bind(globalThis);
  }

  getOutbox(): DispatchedTelegramRecord[] {
    return [...this.outbox];
  }

  async send(input: TelegramMessageInput): Promise<DispatchedTelegramRecord[]> {
    const results: DispatchedTelegramRecord[] = [];
    const sentAt = new Date().toISOString();
    const token = this.botToken || process.env.TELEGRAM_BOT_TOKEN;

    for (const rawId of input.chatIds) {
      const chatId = rawId.trim();
      if (!chatId) continue;

      const id = `tg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const fullText = `${input.title}\n\n${input.body}`;

      if (token) {
        const base = `https://api.telegram.org/bot${token}`;
        const msgRes = await this.fetchFn(`${base}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            text: fullText,
            disable_web_page_preview: false,
          }),
        });
        if (!msgRes.ok) {
          const errText = await msgRes.text();
          throw new Error(`Telegram sendMessage failed (${msgRes.status}): ${errText}`);
        }

        let locationPinSent = false;
        if (input.lat !== null && input.lon !== null) {
          const locRes = await this.fetchFn(`${base}/sendLocation`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: chatId,
              latitude: input.lat,
              longitude: input.lon,
            }),
          });
          locationPinSent = locRes.ok;
        }

        const rec: DispatchedTelegramRecord = {
          id,
          sentAt,
          provider: 'telegram-bot-api',
          chatId,
          text: fullText,
          lat: input.lat,
          lon: input.lon,
          locationPinSent,
        };
        this.outbox.unshift(rec);
        results.push(rec);
      } else {
        // Zero-config local Dev Outbox mode
        const rec: DispatchedTelegramRecord = {
          id,
          sentAt,
          provider: 'dev-outbox',
          chatId,
          text: fullText,
          lat: input.lat,
          lon: input.lon,
          locationPinSent: input.lat !== null && input.lon !== null,
        };
        this.outbox.unshift(rec);
        results.push(rec);
      }
    }

    return results;
  }
}
