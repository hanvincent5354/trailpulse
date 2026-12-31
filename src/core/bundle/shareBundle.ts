import type { TrailBundle, TrailRoute } from '../../types';
import { douglasPeuckerSimplify } from '../gpx/math';
import { exportCorosGpx, parseGpx } from '../gpx/parser';

/**
 * Create a self-contained shareable bundle containing GPX, checkpoints,
 * trail condition notes, photo metadata, and offline region manifest.
 */
export function createRouteBundle(route: TrailRoute): TrailBundle {
  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    app: 'TrailPulse',
    route: {
      id: route.id,
      name: route.name,
      description: route.description,
      region: route.region,
      difficulty: route.difficulty,
      surface: route.surface,
      gpxXml: exportCorosGpx(route, true),
      waypoints: route.waypoints,
      notes: route.notes,
      photos: route.photos,
      offlineManifest: route.offlineManifest,
    },
  };
}

export function exportBundleJson(route: TrailRoute): string {
  return JSON.stringify(createRouteBundle(route), null, 2);
}

export function importBundleJson(jsonText: string): TrailRoute {
  const parsed = JSON.parse(jsonText) as TrailBundle;
  if (!parsed || parsed.schemaVersion !== 1 || !parsed.route?.gpxXml) {
    throw new Error('Invalid TrailPulse bundle format.');
  }

  const base = parseGpx(parsed.route.gpxXml, parsed.route.name);
  return {
    ...base,
    id: parsed.route.id || base.id,
    name: parsed.route.name || base.name,
    description: parsed.route.description ?? base.description,
    region: parsed.route.region,
    difficulty: parsed.route.difficulty ?? base.difficulty,
    surface: parsed.route.surface,
    waypoints: parsed.route.waypoints?.length ? parsed.route.waypoints : base.waypoints,
    notes: parsed.route.notes || [],
    photos: parsed.route.photos || [],
    offlineManifest: parsed.route.offlineManifest || base.offlineManifest,
  };
}

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(b64: string): string {
  const padded = b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Encode a route into a compact URL hash (`#bundle=...`) so friends can open
 * and cache the exact route + checkpoints + notes in one tap.
 * Simplifies track slightly if huge so the URL stays browser-safe (< 32 KB).
 */
export function encodeRouteToShareHash(route: TrailRoute): string {
  const compactPoints =
    route.points.length > 250
      ? douglasPeuckerSimplify(route.points, 25)
      : route.points;

  const compactRoute: TrailRoute = {
    ...route,
    points: compactPoints,
  };

  const bundle = createRouteBundle(compactRoute);
  return `#bundle=${toBase64Url(JSON.stringify(bundle))}`;
}

export function decodeRouteFromShareHash(hash: string): TrailRoute | null {
  const prefix = '#bundle=';
  const idx = hash.indexOf(prefix);
  if (idx === -1) return null;
  const encoded = hash.slice(idx + prefix.length).trim();
  if (!encoded) return null;
  const json = fromBase64Url(encoded);
  return importBundleJson(json);
}
