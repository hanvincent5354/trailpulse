import { EmailDispatcher, formatOverdueEmail } from './emailDispatcher.js';
import { formatInstantAlertText, TelegramDispatcher } from './channelDispatchers.js';

export interface ServerWatchdogSession {
  id: string;
  hikerName: string;
  trailName: string;
  emergencyContacts: string[];
  telegramChatIds: string[];
  armedAt: string;
  expectedCheckInAt: string;
  graceMinutes: number;
  lastCheckInAt: string;
  lastLat: number | null;
  lastLon: number | null;
  lastBatteryPct: number | null;
  remainingKm: number;
  status: 'armed' | 'overdue_notified' | 'disarmed';
  overdueTriggeredAt?: string;
}

export interface ArmWatchdogInput {
  hikerName: string;
  trailName: string;
  emergencyContacts?: string[];
  telegramChatIds?: string[];
  expectedCheckInAt: string;
  graceMinutes?: number;
  lastLat?: number | null;
  lastLon?: number | null;
  lastBatteryPct?: number | null;
  remainingKm?: number;
}

/**
 * Server-side dead-man switch / overdue-hiker watchdog timer.
 * Automatically dispatches overdue alerts to Email + Telegram Bot if a hiker
 * fails to check in before `expectedCheckInAt + graceMinutes`.
 */
export class OverdueWatchdogService {
  private sessions = new Map<string, ServerWatchdogSession>();
  private dispatcher: EmailDispatcher;
  private telegramDispatcher?: TelegramDispatcher;
  private nowFn: () => number;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    dispatcher: EmailDispatcher,
    nowFn: () => number = () => Date.now(),
    telegramDispatcher?: TelegramDispatcher
  ) {
    this.dispatcher = dispatcher;
    this.nowFn = nowFn;
    this.telegramDispatcher = telegramDispatcher;
  }

  arm(input: ArmWatchdogInput): ServerWatchdogSession {
    const nowIso = new Date(this.nowFn()).toISOString();
    const id = `wd-${this.nowFn()}-${Math.random().toString(36).slice(2, 6)}`;
    const session: ServerWatchdogSession = {
      id,
      hikerName: input.hikerName,
      trailName: input.trailName,
      emergencyContacts: input.emergencyContacts ?? [],
      telegramChatIds: input.telegramChatIds ?? [],
      armedAt: nowIso,
      expectedCheckInAt: input.expectedCheckInAt,
      graceMinutes: input.graceMinutes ?? 15,
      lastCheckInAt: nowIso,
      lastLat: input.lastLat ?? null,
      lastLon: input.lastLon ?? null,
      lastBatteryPct: input.lastBatteryPct ?? null,
      remainingKm: input.remainingKm ?? 0,
      status: 'armed',
    };
    this.sessions.set(id, session);
    return session;
  }

  recordCheckIn(
    sessionId: string,
    update: {
      lat?: number | null;
      lon?: number | null;
      batteryPct?: number | null;
      remainingKm?: number;
      newExpectedCheckInAt?: string;
    }
  ): ServerWatchdogSession | null {
    const s = this.sessions.get(sessionId);
    if (!s || s.status === 'disarmed') return null;
    s.lastCheckInAt = new Date(this.nowFn()).toISOString();
    if (update.lat !== undefined) s.lastLat = update.lat;
    if (update.lon !== undefined) s.lastLon = update.lon;
    if (update.batteryPct !== undefined) s.lastBatteryPct = update.batteryPct;
    if (update.remainingKm !== undefined) s.remainingKm = update.remainingKm;
    if (update.newExpectedCheckInAt) {
      s.expectedCheckInAt = update.newExpectedCheckInAt;
      s.status = 'armed';
    }
    return s;
  }

  disarm(sessionId: string): ServerWatchdogSession | null {
    const s = this.sessions.get(sessionId);
    if (!s) return null;
    s.status = 'disarmed';
    return s;
  }

  listSessions(): ServerWatchdogSession[] {
    return Array.from(this.sessions.values());
  }

  /**
   * Evaluates all armed sessions and fires overdue emails for any past deadline + grace.
   */
  async tick(): Promise<ServerWatchdogSession[]> {
    const now = this.nowFn();
    const triggered: ServerWatchdogSession[] = [];

    for (const s of this.sessions.values()) {
      if (s.status !== 'armed') continue;
      const deadlineMs =
        new Date(s.expectedCheckInAt).getTime() + s.graceMinutes * 60_000;

      if (now >= deadlineMs) {
        s.status = 'overdue_notified';
        s.overdueTriggeredAt = new Date(now).toISOString();
        if (s.emergencyContacts.length > 0) {
          const email = formatOverdueEmail({
            hikerName: s.hikerName,
            trailName: s.trailName,
            expectedCheckInAt: s.expectedCheckInAt,
            graceMinutes: s.graceMinutes,
            lastCheckInAt: s.lastCheckInAt,
            lastLat: s.lastLat,
            lastLon: s.lastLon,
            lastBatteryPct: s.lastBatteryPct,
            remainingKm: s.remainingKm,
            emergencyContacts: s.emergencyContacts,
          });
          await this.dispatcher.send(email);
        }

        if (this.telegramDispatcher && s.telegramChatIds.length > 0) {
          const body = formatInstantAlertText({
            kind: 'overdue',
            hikerName: s.hikerName,
            trailName: s.trailName,
            timestamp: s.overdueTriggeredAt,
            lat: s.lastLat,
            lon: s.lastLon,
            batteryPct: s.lastBatteryPct,
            remainingKm: s.remainingKm,
            message: `Missed check-in window (${s.expectedCheckInAt} + ${s.graceMinutes}m grace).`,
          });
          await this.telegramDispatcher.send({
            chatIds: s.telegramChatIds,
            title: `OVERDUE HIKER ALERT — ${s.hikerName}`,
            body,
            lat: s.lastLat,
            lon: s.lastLon,
          });
        }
        triggered.push(s);
      }
    }

    return triggered;
  }

  start(intervalMs = 15_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tick().catch((err) => console.error('[Watchdog] tick error:', err));
    }, intervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
