import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import type {
  QueuedSafetyItem,
  RouteWeatherCache,
  StorageDiagnostics,
  TrailRoute,
} from '../../types';

export interface TrailStorageAdapter {
  readonly backend: StorageDiagnostics['backend'];
  init(): Promise<void>;
  getRoutes(): Promise<TrailRoute[]>;
  saveRoute(route: TrailRoute): Promise<void>;
  deleteRoute(id: string): Promise<void>;
  getWeatherCache(routeId: string): Promise<RouteWeatherCache | null>;
  saveWeatherCache(cache: RouteWeatherCache): Promise<void>;
  getSafetyQueue(): Promise<QueuedSafetyItem[]>;
  saveSafetyQueue(items: QueuedSafetyItem[]): Promise<void>;
  getSetting<T>(key: string, fallback: T): Promise<T>;
  setSetting<T>(key: string, value: T): Promise<void>;
  putTile(tileKey: string, data: ArrayBuffer): Promise<void>;
  getTile(tileKey: string): Promise<ArrayBuffer | null>;
  countTiles(): Promise<number>;
  clearTiles(): Promise<void>;
  getDiagnostics(): Promise<StorageDiagnostics>;
}

/**
 * In-memory adapter (used automatically in Node/Vitest tests or restricted sandboxes).
 */
export class MemoryStorageAdapter implements TrailStorageAdapter {
  readonly backend: StorageDiagnostics['backend'] = 'memory-fallback';
  private routes = new Map<string, TrailRoute>();
  private weather = new Map<string, RouteWeatherCache>();
  private safetyQueue: QueuedSafetyItem[] = [];
  private settings = new Map<string, unknown>();
  private tiles = new Map<string, ArrayBuffer>();

  async init(): Promise<void> {}
  async getRoutes(): Promise<TrailRoute[]> {
    return Array.from(this.routes.values());
  }
  async saveRoute(route: TrailRoute): Promise<void> {
    this.routes.set(route.id, route);
  }
  async deleteRoute(id: string): Promise<void> {
    this.routes.delete(id);
  }
  async getWeatherCache(routeId: string): Promise<RouteWeatherCache | null> {
    return this.weather.get(routeId) ?? null;
  }
  async saveWeatherCache(cache: RouteWeatherCache): Promise<void> {
    this.weather.set(cache.routeId, cache);
  }
  async getSafetyQueue(): Promise<QueuedSafetyItem[]> {
    return [...this.safetyQueue];
  }
  async saveSafetyQueue(items: QueuedSafetyItem[]): Promise<void> {
    this.safetyQueue = [...items];
  }
  async getSetting<T>(key: string, fallback: T): Promise<T> {
    return this.settings.has(key) ? (this.settings.get(key) as T) : fallback;
  }
  async setSetting<T>(key: string, value: T): Promise<void> {
    this.settings.set(key, value);
  }
  async putTile(tileKey: string, data: ArrayBuffer): Promise<void> {
    this.tiles.set(tileKey, data);
  }
  async getTile(tileKey: string): Promise<ArrayBuffer | null> {
    return this.tiles.get(tileKey) ?? null;
  }
  async countTiles(): Promise<number> {
    return this.tiles.size;
  }
  async clearTiles(): Promise<void> {
    this.tiles.clear();
  }
  async getDiagnostics(): Promise<StorageDiagnostics> {
    return {
      backend: this.backend,
      persisted: false,
      usageMb: 0,
      quotaMb: 0,
      cachedTileCount: this.tiles.size,
      cachedRouteCount: this.routes.size,
    };
  }
}

/**
 * Web IndexedDB + Storage Persistence adapter.
 * Stores tiles and routes in IndexedDB (NOT volatile Service Worker Cache API)
 * and requests `navigator.storage.persist()` on initialization.
 */
export class IndexedDbStorageAdapter implements TrailStorageAdapter {
  readonly backend: StorageDiagnostics['backend'] = 'indexeddb-opfs';
  private db: IDBDatabase | null = null;
  private persisted = false;
  private readonly dbName = 'trailpulse_offline_v1';

  async init(): Promise<void> {
    if (this.db) return;

    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      try {
        this.persisted = await navigator.storage.persist();
      } catch {
        this.persisted = false;
      }
    }

    this.db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(this.dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('routes')) db.createObjectStore('routes', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('weather')) db.createObjectStore('weather', { keyPath: 'routeId' });
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
        if (!db.objectStoreNames.contains('tiles')) db.createObjectStore('tiles');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  private tx<T>(
    storeName: string,
    mode: IDBTransactionMode,
    fn: (store: IDBObjectStore) => IDBRequest<T>
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (!this.db) return reject(new Error('IndexedDB not initialized'));
      const t = this.db.transaction(storeName, mode);
      const store = t.objectStore(storeName);
      const req = fn(store);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async getRoutes(): Promise<TrailRoute[]> {
    await this.init();
    return this.tx<TrailRoute[]>('routes', 'readonly', (s) => s.getAll());
  }

  async saveRoute(route: TrailRoute): Promise<void> {
    await this.init();
    await this.tx('routes', 'readwrite', (s) => s.put(route));
  }

  async deleteRoute(id: string): Promise<void> {
    await this.init();
    await this.tx('routes', 'readwrite', (s) => s.delete(id));
  }

  async getWeatherCache(routeId: string): Promise<RouteWeatherCache | null> {
    await this.init();
    const res = await this.tx<RouteWeatherCache | undefined>('weather', 'readonly', (s) =>
      s.get(routeId)
    );
    return res ?? null;
  }

  async saveWeatherCache(cache: RouteWeatherCache): Promise<void> {
    await this.init();
    await this.tx('weather', 'readwrite', (s) => s.put(cache));
  }

  async getSafetyQueue(): Promise<QueuedSafetyItem[]> {
    return this.getSetting<QueuedSafetyItem[]>('safety_queue', []);
  }

  async saveSafetyQueue(items: QueuedSafetyItem[]): Promise<void> {
    await this.setSetting('safety_queue', items);
  }

  async getSetting<T>(key: string, fallback: T): Promise<T> {
    await this.init();
    const val = await this.tx<T | undefined>('kv', 'readonly', (s) => s.get(key));
    return val !== undefined ? val : fallback;
  }

  async setSetting<T>(key: string, value: T): Promise<void> {
    await this.init();
    await this.tx('kv', 'readwrite', (s) => s.put(value, key));
  }

  async putTile(tileKey: string, data: ArrayBuffer): Promise<void> {
    await this.init();
    await this.tx('tiles', 'readwrite', (s) => s.put(data, tileKey));
  }

  async getTile(tileKey: string): Promise<ArrayBuffer | null> {
    await this.init();
    const res = await this.tx<ArrayBuffer | undefined>('tiles', 'readonly', (s) => s.get(tileKey));
    return res ?? null;
  }

  async countTiles(): Promise<number> {
    await this.init();
    return this.tx<number>('tiles', 'readonly', (s) => s.count());
  }

  async clearTiles(): Promise<void> {
    await this.init();
    await this.tx('tiles', 'readwrite', (s) => s.clear());
  }

  async getDiagnostics(): Promise<StorageDiagnostics> {
    await this.init();
    let usageMb = 0;
    let quotaMb = 0;
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      try {
        const est = await navigator.storage.estimate();
        usageMb = Number(((est.usage ?? 0) / (1024 * 1024)).toFixed(2));
        quotaMb = Number(((est.quota ?? 0) / (1024 * 1024)).toFixed(1));
      } catch {
        // ignore
      }
    }
    const [cachedTileCount, routes] = await Promise.all([this.countTiles(), this.getRoutes()]);
    return {
      backend: this.backend,
      persisted: this.persisted,
      usageMb,
      quotaMb,
      cachedTileCount,
      cachedRouteCount: routes.length,
    };
  }
}

/**
 * Native Capacitor Filesystem Adapter (iOS / Android).
 * Writes directly to `Directory.Data` (immune to Safari 7-day ITP eviction and WebView cache purging).
 */
export class CapacitorFsStorageAdapter implements TrailStorageAdapter {
  readonly backend: StorageDiagnostics['backend'] = 'capacitor-native-fs';
  private tileCountCache = 0;

  async init(): Promise<void> {
    for (const dir of ['trailpulse/routes', 'trailpulse/weather', 'trailpulse/tiles', 'trailpulse/kv']) {
      try {
        await Filesystem.mkdir({ path: dir, directory: Directory.Data, recursive: true });
      } catch {
        // already exists
      }
    }
  }

  private async readJson<T>(path: string, fallback: T): Promise<T> {
    try {
      const res = await Filesystem.readFile({
        path,
        directory: Directory.Data,
        encoding: Encoding.UTF8,
      });
      return JSON.parse(typeof res.data === 'string' ? res.data : await res.data.text()) as T;
    } catch {
      return fallback;
    }
  }

  private async writeJson(path: string, value: unknown): Promise<void> {
    await Filesystem.writeFile({
      path,
      directory: Directory.Data,
      encoding: Encoding.UTF8,
      data: JSON.stringify(value),
      recursive: true,
    });
  }

  async getRoutes(): Promise<TrailRoute[]> {
    return this.readJson<TrailRoute[]>('trailpulse/routes/index.json', []);
  }

  async saveRoute(route: TrailRoute): Promise<void> {
    const routes = await this.getRoutes();
    const next = routes.filter((r) => r.id !== route.id);
    next.unshift(route);
    await this.writeJson('trailpulse/routes/index.json', next);
  }

  async deleteRoute(id: string): Promise<void> {
    const routes = await this.getRoutes();
    await this.writeJson('trailpulse/routes/index.json', routes.filter((r) => r.id !== id));
  }

  async getWeatherCache(routeId: string): Promise<RouteWeatherCache | null> {
    return this.readJson<RouteWeatherCache | null>(`trailpulse/weather/${routeId}.json`, null);
  }

  async saveWeatherCache(cache: RouteWeatherCache): Promise<void> {
    await this.writeJson(`trailpulse/weather/${cache.routeId}.json`, cache);
  }

  async getSafetyQueue(): Promise<QueuedSafetyItem[]> {
    return this.readJson<QueuedSafetyItem[]>('trailpulse/kv/safety_queue.json', []);
  }

  async saveSafetyQueue(items: QueuedSafetyItem[]): Promise<void> {
    await this.writeJson('trailpulse/kv/safety_queue.json', items);
  }

  async getSetting<T>(key: string, fallback: T): Promise<T> {
    return this.readJson<T>(`trailpulse/kv/${key}.json`, fallback);
  }

  async setSetting<T>(key: string, value: T): Promise<void> {
    await this.writeJson(`trailpulse/kv/${key}.json`, value);
  }

  async putTile(tileKey: string, data: ArrayBuffer): Promise<void> {
    const safeKey = tileKey.replace(/[^a-zA-Z0-9_-]/g, '_');
    const bytes = new Uint8Array(data);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    await Filesystem.writeFile({
      path: `trailpulse/tiles/${safeKey}.bin`,
      directory: Directory.Data,
      data: btoa(binary),
      recursive: true,
    });
    this.tileCountCache++;
  }

  async getTile(tileKey: string): Promise<ArrayBuffer | null> {
    const safeKey = tileKey.replace(/[^a-zA-Z0-9_-]/g, '_');
    try {
      const res = await Filesystem.readFile({
        path: `trailpulse/tiles/${safeKey}.bin`,
        directory: Directory.Data,
      });
      const b64 = typeof res.data === 'string' ? res.data : await res.data.text();
      const binary = atob(b64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return bytes.buffer;
    } catch {
      return null;
    }
  }

  async countTiles(): Promise<number> {
    try {
      const list = await Filesystem.readdir({
        path: 'trailpulse/tiles',
        directory: Directory.Data,
      });
      this.tileCountCache = list.files.length;
      return this.tileCountCache;
    } catch {
      return this.tileCountCache;
    }
  }

  async clearTiles(): Promise<void> {
    try {
      await Filesystem.rmdir({
        path: 'trailpulse/tiles',
        directory: Directory.Data,
        recursive: true,
      });
      await Filesystem.mkdir({
        path: 'trailpulse/tiles',
        directory: Directory.Data,
        recursive: true,
      });
    } catch {
      // ignore
    }
    this.tileCountCache = 0;
  }

  async getDiagnostics(): Promise<StorageDiagnostics> {
    const [tiles, routes] = await Promise.all([this.countTiles(), this.getRoutes()]);
    return {
      backend: this.backend,
      persisted: true,
      usageMb: Number(((tiles * 28) / 1024).toFixed(2)),
      quotaMb: 10240,
      cachedTileCount: tiles,
      cachedRouteCount: routes.length,
    };
  }
}

let singletonStorage: TrailStorageAdapter | null = null;

export function getTrailStorage(): TrailStorageAdapter {
  if (singletonStorage) return singletonStorage;
  if (typeof window !== 'undefined' && Capacitor.isNativePlatform()) {
    singletonStorage = new CapacitorFsStorageAdapter();
  } else if (typeof indexedDB !== 'undefined') {
    singletonStorage = new IndexedDbStorageAdapter();
  } else {
    singletonStorage = new MemoryStorageAdapter();
  }
  return singletonStorage;
}
