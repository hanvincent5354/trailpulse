import { Capacitor } from '@capacitor/core';
import { Network } from '@capacitor/network';
import type { QueuedSafetyItem, SafetyCheckInPayload } from '../../types';
import type { TrailStorageAdapter } from '../storage/storageAdapter';

export interface SafetyQueueOptions {
  storage: TrailStorageAdapter;
  endpointUrl: string;
  fetchFn?: typeof fetch;
  isOnlineFn?: () => boolean;
  nowFn?: () => number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  onChange?: (items: QueuedSafetyItem[]) => void;
}

/**
 * Offline-first safety check-in queue.
 * - Persists check-ins immediately to Native FS / IndexedDB before attempting network send.
 * - Retries with exponential backoff when cell signal is spotty.
 * - Auto-flushes immediately when connectivity returns (`online` event or Capacitor Network).
 */
export class SafetyOfflineQueue {
  private storage: TrailStorageAdapter;
  private endpointUrl: string;
  private fetchFn: typeof fetch;
  private isOnlineFn: () => boolean;
  private nowFn: () => number;
  private baseBackoffMs: number;
  private maxBackoffMs: number;
  private onChange?: (items: QueuedSafetyItem[]) => void;
  private flushing = false;
  private items: QueuedSafetyItem[] = [];

  constructor(opts: SafetyQueueOptions) {
    this.storage = opts.storage;
    this.endpointUrl = opts.endpointUrl;
    this.fetchFn = opts.fetchFn ?? fetch.bind(globalThis);
    this.isOnlineFn =
      opts.isOnlineFn ?? (() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
    this.nowFn = opts.nowFn ?? (() => Date.now());
    this.baseBackoffMs = opts.baseBackoffMs ?? 2000;
    this.maxBackoffMs = opts.maxBackoffMs ?? 60000;
    this.onChange = opts.onChange;
  }

  async load(): Promise<QueuedSafetyItem[]> {
    this.items = await this.storage.getSafetyQueue();
    this.onChange?.([...this.items]);
    return [...this.items];
  }

  getItems(): QueuedSafetyItem[] {
    return [...this.items];
  }

  getPendingCount(): number {
    return this.items.filter((i) => i.status === 'pending' || i.status === 'sending').length;
  }

  async enqueue(payload: SafetyCheckInPayload): Promise<QueuedSafetyItem> {
    const item: QueuedSafetyItem = {
      payload,
      queuedAt: new Date(this.nowFn()).toISOString(),
      attempts: 0,
      nextRetryAt: this.nowFn(),
      status: 'pending',
    };
    this.items = [item, ...this.items];
    await this.storage.saveSafetyQueue(this.items);
    this.onChange?.([...this.items]);

    // Try flushing right away if online
    if (this.isOnlineFn()) {
      await this.flush(true);
    }
    return this.items.find((x) => x.payload.id === payload.id) ?? item;
  }

  /**
   * Flush all pending items whose `nextRetryAt <= now` (or all pending if `force = true`, e.g., on reconnect).
   */
  async flush(force = false): Promise<{ sent: number; remaining: number }> {
    if (this.flushing) {
      return { sent: 0, remaining: this.getPendingCount() };
    }
    if (!this.isOnlineFn()) {
      return { sent: 0, remaining: this.getPendingCount() };
    }

    this.flushing = true;
    let sent = 0;
    try {
      const now = this.nowFn();
      // Process oldest first (FIFO)
      const ordered = [...this.items].reverse();

      for (const item of ordered) {
        if (item.status !== 'pending') continue;
        if (!force && item.nextRetryAt > now) continue;

        item.status = 'sending';
        item.attempts += 1;
        this.onChange?.([...this.items]);

        try {
          const res = await this.fetchFn(this.endpointUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(item.payload),
          });
          if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
          }
          item.status = 'sent';
          item.lastError = undefined;
          sent += 1;
        } catch (err) {
          item.status = 'pending';
          item.lastError = err instanceof Error ? err.message : 'Network error';
          const delay = Math.min(
            this.maxBackoffMs,
            this.baseBackoffMs * Math.pow(2, Math.max(0, item.attempts - 1))
          );
          item.nextRetryAt = this.nowFn() + delay;
        }
      }

      await this.storage.saveSafetyQueue(this.items);
      this.onChange?.([...this.items]);
    } finally {
      this.flushing = false;
    }

    return { sent, remaining: this.getPendingCount() };
  }

  /**
   * Attach browser `online` and Capacitor native Network listeners to auto-flush immediately on reconnect.
   */
  attachConnectivityListeners(): () => void {
    const cleanups: Array<() => void> = [];

    if (typeof window !== 'undefined') {
      const onOnline = () => {
        this.flush(true).catch(() => {});
      };
      window.addEventListener('online', onOnline);
      cleanups.push(() => window.removeEventListener('online', onOnline));
    }

    if (typeof window !== 'undefined' && Capacitor.isNativePlatform()) {
      let handlePromise = Network.addListener('networkStatusChange', (status) => {
        if (status.connected) {
          this.flush(true).catch(() => {});
        }
      });
      cleanups.push(() => {
        handlePromise.then((h) => h.remove()).catch(() => {});
      });
    }

    return () => {
      for (const fn of cleanups) fn();
    };
  }
}

/**
 * Capture live device GPS coordinates and Battery % (with graceful fallback on unsupported browsers).
 */
export async function captureDeviceTelemetry(): Promise<{
  lat: number | null;
  lon: number | null;
  accuracyM: number | null;
  batteryPct: number | null;
}> {
  let lat: number | null = null;
  let lon: number | null = null;
  let accuracyM: number | null = null;
  let batteryPct: number | null = null;

  // Battery Status API (Chrome/Android WebView)
  try {
    const nav = navigator as Navigator & {
      getBattery?: () => Promise<{ level: number }>;
    };
    if (nav.getBattery) {
      const batt = await nav.getBattery();
      batteryPct = Math.round(batt.level * 100);
    }
  } catch {
    batteryPct = null;
  }

  // Geolocation with 6s timeout so sweaty trail check-ins never hang forever
  if (typeof navigator !== 'undefined' && navigator.geolocation) {
    await new Promise<void>((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          lat = Number(pos.coords.latitude.toFixed(6));
          lon = Number(pos.coords.longitude.toFixed(6));
          accuracyM = Math.round(pos.coords.accuracy);
          resolve();
        },
        () => resolve(),
        { enableHighAccuracy: true, timeout: 6000, maximumAge: 30000 }
      );
    });
  }

  return { lat, lon, accuracyM, batteryPct };
}
