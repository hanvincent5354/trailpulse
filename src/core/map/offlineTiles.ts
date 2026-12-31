import maplibregl from 'maplibre-gl';
import { Protocol } from 'pmtiles';
import type { OfflineRegionManifest } from '../../types';
import { lat2tile, lon2tile } from '../gpx/math';
import { getTrailStorage } from '../storage/storageAdapter';

let protocolsRegistered = false;

export type BaseLayerMode = 'opentopomap' | 'osm' | 'pmtiles';

function remoteTileUrl(source: 'opentopomap' | 'osm', z: number, x: number, y: number): string {
  if (source === 'opentopomap') {
    const sub = ['a', 'b', 'c'][(x + y) % 3];
    return `https://${sub}.tile.opentopomap.org/${z}/${x}/${y}.png`;
  }
  return `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
}

/**
 * Registers both `pmtiles://` (local/self-hosted vector/raster PMTiles archives)
 * and `offline-tile://` (persistent Native FS / IndexedDB tile cache with automatic online fallback).
 */
export function registerOfflineProtocols(): void {
  if (protocolsRegistered) return;
  protocolsRegistered = true;

  // 1. PMTiles protocol for single-file regional offline vector/topo archives
  const pmtilesProtocol = new Protocol();
  maplibregl.addProtocol('pmtiles', pmtilesProtocol.tile);

  // 2. Persistent offline-first raster topo protocol (OpenTopoMap / OSM)
  maplibregl.addProtocol('offline-tile', async (params) => {
    // URL format: offline-tile://{source}/{z}/{x}/{y}
    const clean = params.url.replace('offline-tile://', '');
    const [source, zStr, xStr, yStr] = clean.split('/');
    const z = Number(zStr);
    const x = Number(xStr);
    const y = Number(yStr);
    const tileKey = `${source}/${z}/${x}/${y}`;
    const storage = getTrailStorage();

    // Always read persistent offline storage first
    const cached = await storage.getTile(tileKey);
    if (cached) {
      return { data: cached };
    }

    // If offline and not cached, return empty transparent PNG cleanly instead of hanging
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      throw new Error('Tile not cached offline');
    }

    const url = remoteTileUrl(source === 'osm' ? 'osm' : 'opentopomap', z, x, y);
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Tile fetch failed: ${res.status}`);
    }
    const buf = await res.arrayBuffer();
    // Opportunistically cache every viewed tile into persistent storage
    storage.putTile(tileKey, buf.slice(0)).catch(() => {});
    return { data: buf };
  });
}

/**
 * Builds a MapLibre GL style specification using open, self-hostable sources.
 * Includes high-contrast outdoor topo styling, clear dotted trail line styling,
 * and Daylight/Night readability tuning.
 */
export function buildOutdoorMapStyle(
  baseLayer: BaseLayerMode,
  theme: 'daylight' | 'night',
  pmtilesUrl?: string
): maplibregl.StyleSpecification {
  if (baseLayer === 'pmtiles' && pmtilesUrl) {
    // Vector PMTiles style (Protomaps / OpenMapTiles compatible) with explicit dotted hikeable trails
    const isNight = theme === 'night';
    return {
      version: 8,
      sources: {
        protomaps: {
          type: 'vector',
          url: pmtilesUrl.startsWith('pmtiles://') ? pmtilesUrl : `pmtiles://${pmtilesUrl}`,
          attribution: '© OpenStreetMap contributors · Protomaps',
        },
      },
      layers: [
        {
          id: 'bg',
          type: 'background',
          paint: { 'background-color': isNight ? '#0b1320' : '#f3f1e7' },
        },
        {
          id: 'landuse-forest',
          type: 'fill',
          source: 'protomaps',
          'source-layer': 'landuse',
          paint: {
            'fill-color': isNight ? '#13261d' : '#d8e7c9',
            'fill-opacity': 0.75,
          },
        },
        {
          id: 'water',
          type: 'fill',
          source: 'protomaps',
          'source-layer': 'water',
          paint: { 'fill-color': isNight ? '#0d2b45' : '#8ecae6' },
        },
        {
          id: 'roads',
          type: 'line',
          source: 'protomaps',
          'source-layer': 'roads',
          filter: ['!=', ['get', 'pmap:kind'], 'path'],
          paint: {
            'line-color': isNight ? '#475569' : '#ffffff',
            'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1, 15, 3.5],
          },
        },
        // AllTrails-style crisp dotted lines for hikeable trails & tracks
        {
          id: 'hikeable-trails-dotted',
          type: 'line',
          source: 'protomaps',
          'source-layer': 'roads',
          filter: ['in', ['get', 'pmap:kind'], ['literal', ['path', 'track', 'footway']]],
          paint: {
            'line-color': isNight ? '#fbbf24' : '#7c2d12',
            'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.5, 15, 3],
            'line-dasharray': [2, 2],
          },
        },
      ],
    };
  }

  const sourceKey = baseLayer === 'osm' ? 'osm' : 'opentopomap';
  return {
    version: 8,
    sources: {
      topo: {
        type: 'raster',
        tiles: [`offline-tile://${sourceKey}/{z}/{x}/{y}`],
        tileSize: 256,
        maxzoom: sourceKey === 'opentopomap' ? 17 : 19,
        attribution:
          sourceKey === 'opentopomap'
            ? '© OpenStreetMap contributors, SRTM | Map style: © OpenTopoMap (CC-BY-SA)'
            : '© OpenStreetMap contributors',
      },
    },
    layers: [
      {
        id: 'topo-base',
        type: 'raster',
        source: 'topo',
        paint:
          theme === 'night'
            ? {
                'raster-brightness-max': 0.72,
                'raster-contrast': 0.18,
                'raster-saturation': -0.25,
              }
            : {
                'raster-contrast': 0.08,
                'raster-saturation': 0.06,
              },
      },
    ],
  };
}

export interface TileDownloadProgress {
  completed: number;
  total: number;
  failed: number;
  skippedCached: number;
}

/**
 * Downloads all map tiles for a route's offline manifest bounding box
 * into persistent storage (Native FS on Capacitor, IndexedDB on Web).
 */
export async function downloadRegionTiles(
  manifest: OfflineRegionManifest,
  source: 'opentopomap' | 'osm' = 'opentopomap',
  onProgress?: (p: TileDownloadProgress) => void,
  signal?: AbortSignal
): Promise<TileDownloadProgress> {
  const storage = getTrailStorage();
  const [minLon, minLat, maxLon, maxLat] = manifest.bbox;
  const jobs: Array<{ z: number; x: number; y: number }> = [];

  for (let z = manifest.minZoom; z <= manifest.maxZoom; z++) {
    const xMin = lon2tile(minLon, z);
    const xMax = lon2tile(maxLon, z);
    const yMin = lat2tile(maxLat, z);
    const yMax = lat2tile(minLat, z);
    for (let x = Math.min(xMin, xMax); x <= Math.max(xMin, xMax); x++) {
      for (let y = Math.min(yMin, yMax); y <= Math.max(yMin, yMax); y++) {
        jobs.push({ z, x, y });
      }
    }
  }

  // Cap single batch to 450 tiles in demo/web mode to respect OpenTopoMap fair-use policy
  const cappedJobs = jobs.slice(0, 450);
  const progress: TileDownloadProgress = {
    completed: 0,
    total: cappedJobs.length,
    failed: 0,
    skippedCached: 0,
  };
  onProgress?.({ ...progress });

  let cursor = 0;
  const concurrency = 4;

  async function worker() {
    while (cursor < cappedJobs.length) {
      if (signal?.aborted) return;
      const job = cappedJobs[cursor++];
      const key = `${source}/${job.z}/${job.x}/${job.y}`;

      const existing = await storage.getTile(key);
      if (existing) {
        progress.skippedCached++;
        progress.completed++;
        onProgress?.({ ...progress });
        continue;
      }

      try {
        const res = await fetch(remoteTileUrl(source, job.z, job.x, job.y), { signal });
        if (res.ok) {
          const buf = await res.arrayBuffer();
          await storage.putTile(key, buf);
        } else {
          progress.failed++;
        }
      } catch {
        progress.failed++;
      } finally {
        progress.completed++;
        onProgress?.({ ...progress });
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return progress;
}
