import { describe, expect, it, vi } from 'vitest';
import { MemoryStorageAdapter } from '../src/core/storage/storageAdapter';
import { SafetyOfflineQueue } from '../src/core/safety/offlineQueue';
import { evaluateWeatherHazards, getWeatherStaleness } from '../src/core/weather/openMeteo';
import { buildWhatsAppShareUrl } from '../src/core/safety/whatsapp';
import { EmailDispatcher } from '../server/emailDispatcher';
import { TelegramDispatcher } from '../server/channelDispatchers';
import { OverdueWatchdogService } from '../server/watchdog';
import type { SafetyCheckInPayload, WeatherPointForecast } from '../src/types';

describe('Offline Safety Queue Retry & Auto-Flush', () => {
  const samplePayload: SafetyCheckInPayload = {
    id: 'chk-1',
    type: 'safe',
    hikerName: 'Aiman',
    trailName: 'Lake Toba 60K',
    timestamp: '2026-12-31T03:00:00.000Z',
    lat: 2.6048,
    lon: 98.6472,
    batteryPct: 62,
    completedKm: 28.4,
    remainingKm: 31.6,
    emergencyContacts: ['crew@example.com'],
  };

  it('queues offline, applies exponential backoff on failure, and flushes on reconnect', async () => {
    const storage = new MemoryStorageAdapter();
    let online = false;
    let now = 1_700_000_000_000;

    const mockFetch = vi.fn<typeof fetch>();

    const queue = new SafetyOfflineQueue({
      storage,
      endpointUrl: '/api/safety/checkin',
      fetchFn: mockFetch,
      isOnlineFn: () => online,
      nowFn: () => now,
      baseBackoffMs: 2000,
    });

    // 1. Enqueue while in a 0-signal jungle valley
    await queue.enqueue(samplePayload);
    expect(mockFetch).not.toHaveBeenCalled();
    expect(queue.getPendingCount()).toBe(1);

    // Confirm persisted in storage
    const stored = await storage.getSafetyQueue();
    expect(stored.length).toBe(1);
    expect(stored[0].status).toBe('pending');

    // 2. Signal returns briefly, but server returns 503
    online = true;
    mockFetch.mockResolvedValueOnce(new Response('Unavailable', { status: 503 }));
    const res1 = await queue.flush(true);
    expect(res1.sent).toBe(0);
    expect(res1.remaining).toBe(1);

    const afterFail = queue.getItems()[0];
    expect(afterFail.attempts).toBe(1);
    expect(afterFail.nextRetryAt).toBe(now + 2000);

    // 3. Before backoff expires, non-forced flush skips
    now += 1000;
    const resEarly = await queue.flush(false);
    expect(resEarly.sent).toBe(0);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // 4. After backoff expires, server responds 200 OK
    now += 1500;
    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const res2 = await queue.flush(false);
    expect(res2.sent).toBe(1);
    expect(res2.remaining).toBe(0);
    expect(queue.getItems()[0].status).toBe('sent');
  });
});

describe('Server-Side Overdue Hiker Watchdog Timer', () => {
  it('fires overdue email with Google Maps pin when deadline + grace passes', async () => {
    let now = Date.parse('2026-12-31T08:00:00.000Z');
    const dispatcher = new EmailDispatcher();
    const watchdog = new OverdueWatchdogService(dispatcher, () => now);

    const session = watchdog.arm({
      hikerName: 'Farah',
      trailName: 'CULTRA 50K',
      emergencyContacts: ['family@example.com', 'crew@example.com'],
      expectedCheckInAt: '2026-12-31T10:00:00.000Z',
      graceMinutes: 15,
      lastLat: 4.4696,
      lastLon: 101.3767,
      lastBatteryPct: 41,
      remainingKm: 14.5,
    });

    // At 10:10 (inside 15m grace window) -> should NOT fire
    now = Date.parse('2026-12-31T10:10:00.000Z');
    expect((await watchdog.tick()).length).toBe(0);
    expect(dispatcher.getOutbox().length).toBe(0);

    // At 10:16 (past 15m grace window) -> MUST fire overdue alert
    now = Date.parse('2026-12-31T10:16:00.000Z');
    const triggered = await watchdog.tick();
    expect(triggered.length).toBe(1);
    expect(triggered[0].id).toBe(session.id);
    expect(triggered[0].status).toBe('overdue_notified');

    const outbox = dispatcher.getOutbox();
    expect(outbox.length).toBe(1);
    expect(outbox[0].subject).toContain('OVERDUE HIKER ALERT');
    expect(outbox[0].text).toContain('https://maps.google.com/?q=4.469600,101.376700');
    expect(outbox[0].text).toContain('41%');
    expect(outbox[0].to).toEqual(['family@example.com', 'crew@example.com']);

    // Subsequent tick must NOT spam duplicate emails
    now = Date.parse('2026-12-31T10:30:00.000Z');
    expect((await watchdog.tick()).length).toBe(0);
    expect(dispatcher.getOutbox().length).toBe(1);
  });

  it('does not fire when hiker checks in with extended ETA or disarms', async () => {
    let now = Date.parse('2026-12-31T08:00:00.000Z');
    const dispatcher = new EmailDispatcher();
    const watchdog = new OverdueWatchdogService(dispatcher, () => now);

    const session = watchdog.arm({
      hikerName: 'Hafiz',
      trailName: 'MYULTRA 100K',
      emergencyContacts: ['crew@example.com'],
      expectedCheckInAt: '2026-12-31T09:00:00.000Z',
      graceMinutes: 10,
    });

    // Hiker extends ETA at 08:55
    now = Date.parse('2026-12-31T08:55:00.000Z');
    watchdog.recordCheckIn(session.id, {
      newExpectedCheckInAt: '2026-12-31T11:00:00.000Z',
      remainingKm: 22,
    });

    // At 09:20 (past original deadline, before new deadline) -> no alert
    now = Date.parse('2026-12-31T09:20:00.000Z');
    expect((await watchdog.tick()).length).toBe(0);

    // Hiker finishes & disarms at 10:45
    now = Date.parse('2026-12-31T10:45:00.000Z');
    watchdog.disarm(session.id);

    now = Date.parse('2026-12-31T12:00:00.000Z');
    expect((await watchdog.tick()).length).toBe(0);
    expect(dispatcher.getOutbox().length).toBe(0);
  });
});

describe('Hyperlocal Weather Hazards & Staleness Badge', () => {
  it('flags thunderstorm, heavy rain, wind gusts, and tropical heat index', () => {
    const forecast: WeatherPointForecast = {
      label: 'Pusuk Buhit Summit',
      lat: 2.6048,
      lon: 98.6472,
      elevationM: 1982,
      temperatureC: 31,
      apparentTempC: 37,
      windSpeedKmh: 38,
      windGustKmh: 68,
      precipitationMm: 14,
      precipitationProbPct: 85,
      weatherCode: 95,
      weatherSummary: 'Thunderstorm',
      capeJkg: 1600,
      hourlyNext6h: [],
    };

    const hazards = evaluateWeatherHazards([forecast]);
    const types = hazards.map((h) => h.type);
    expect(types).toContain('thunderstorm');
    expect(types).toContain('heavy_rain');
    expect(types).toContain('high_wind');
    expect(types).toContain('heat_index');
  });

  it('computes accurate offline weather staleness levels', () => {
    const now = Date.parse('2026-12-31T10:00:00.000Z');
    expect(getWeatherStaleness('2026-12-31T09:50:00.000Z', now).level).toBe('fresh');
    expect(getWeatherStaleness('2026-12-31T08:30:00.000Z', now).level).toBe('aging');
    expect(getWeatherStaleness('2026-12-31T05:00:00.000Z', now).level).toBe('stale');
  });
});

describe('Telegram Bot & WhatsApp Tier A Multi-Channel Safety', () => {
  it('sends Telegram text + native map pin via Bot API and fires on Overdue Watchdog', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200 })
    );
    const emailDisp = new EmailDispatcher();
    const tgDisp = new TelegramDispatcher({ botToken: 'test-bot-token', fetchFn: mockFetch });
    let now = Date.parse('2026-12-31T08:00:00.000Z');
    const watchdog = new OverdueWatchdogService(emailDisp, () => now, tgDisp);

    watchdog.arm({
      hikerName: 'Nadia',
      trailName: 'Lake Toba 60K',
      emergencyContacts: ['crew@example.com'],
      telegramChatIds: ['-10099887766'],
      expectedCheckInAt: '2026-12-31T09:00:00.000Z',
      graceMinutes: 10,
      lastLat: 2.6048,
      lastLon: 98.6472,
      lastBatteryPct: 33,
      remainingKm: 18.2,
    });

    now = Date.parse('2026-12-31T09:12:00.000Z');
    const triggered = await watchdog.tick();
    expect(triggered.length).toBe(1);
    expect(emailDisp.getOutbox().length).toBe(1);

    const tgOutbox = tgDisp.getOutbox();
    expect(tgOutbox.length).toBe(1);
    expect(tgOutbox[0].provider).toBe('telegram-bot-api');
    expect(tgOutbox[0].locationPinSent).toBe(true);
    // Called both sendMessage and sendLocation
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(String(mockFetch.mock.calls[0][0])).toContain('/sendMessage');
    expect(String(mockFetch.mock.calls[1][0])).toContain('/sendLocation');
  });

  it('builds valid Tier A WhatsApp wa.me deep link with GPS pin and battery %', () => {
    const url = buildWhatsAppShareUrl({
      phone: '+60 12-345 6789',
      type: 'safe',
      hikerName: 'Aiman',
      trailName: 'Gunung Nuang',
      lat: 3.2375,
      lon: 101.8915,
      batteryPct: 74,
      completedKm: 6.4,
      remainingKm: 4.1,
    });

    expect(url.startsWith('https://wa.me/60123456789?text=')).toBe(true);
    const decoded = decodeURIComponent(url.split('?text=')[1]);
    expect(decoded).toContain('TrailPulse SAFE CHECK-IN');
    expect(decoded).toContain('https://maps.google.com/?q=3.237500,101.891500');
    expect(decoded).toContain('74%');
  });
});
