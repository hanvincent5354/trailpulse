import type { TrackPoint, TrailRoute } from '../../types';
import { analyzeTrack, computeOfflineManifest, haversineDistance } from './math';

export interface OnlineTrailCandidate {
  id: string;
  name: string;
  region: string;
  source: 'osm-overpass';
  approxDistanceKm: number;
  points: Array<{ lat: number; lon: number }>;
  surface?: string;
}

export interface OverpassElement {
  type: 'way' | 'relation' | 'node';
  id: number;
  tags?: Record<string, string>;
  geometry?: Array<{ lat: number; lon: number }>;
  members?: Array<{
    type: string;
    geometry?: Array<{ lat: number; lon: number }>;
  }>;
}

/**
 * Pure parser that extracts clean trail candidates from an OpenStreetMap Overpass JSON response.
 */
export function parseOverpassTrails(
  elements: OverpassElement[],
  regionLabel: string
): OnlineTrailCandidate[] {
  const seenNames = new Set<string>();
  const results: OnlineTrailCandidate[] = [];

  for (const el of elements) {
    const name = el.tags?.name?.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seenNames.has(key)) continue;

    let coords: Array<{ lat: number; lon: number }> = [];
    if (el.type === 'way' && Array.isArray(el.geometry)) {
      coords = el.geometry;
    } else if (el.type === 'relation' && Array.isArray(el.members)) {
      for (const m of el.members) {
        if (Array.isArray(m.geometry)) {
          coords.push(...m.geometry);
        }
      }
    }

    if (coords.length < 4) continue;

    let distM = 0;
    for (let i = 1; i < coords.length; i++) {
      distM += haversineDistance(
        coords[i - 1].lat,
        coords[i - 1].lon,
        coords[i].lat,
        coords[i].lon
      );
    }

    // Ignore tiny sidewalk fragments under 300m
    if (distM < 300) continue;

    seenNames.add(key);
    results.push({
      id: `osm-${el.type}-${el.id}`,
      name,
      region: regionLabel,
      source: 'osm-overpass',
      approxDistanceKm: Number((distM / 1000).toFixed(2)),
      points: coords,
      surface: el.tags?.surface || el.tags?.sac_scale || 'Natural trail',
    });
  }

  return results
    .sort((a, b) => b.approxDistanceKm - a.approxDistanceKm)
    .slice(0, 12);
}

/**
 * Search real hiking trails online using free, zero-API-key OpenStreetMap Nominatim + Overpass API.
 * Pass either a text query (e.g. "Bukit Gasing", "Broga Hill", "Lake Toba") OR `nearCoords`.
 */
export async function searchOnlineTrails(
  query: string,
  nearCoords?: { lat: number; lon: number },
  fetchFn: typeof fetch = fetch
): Promise<OnlineTrailCandidate[]> {
  let south: number;
  let west: number;
  let north: number;
  let east: number;
  let regionLabel = query.trim() || 'Nearby Trails';

  if (nearCoords) {
    const pad = 0.06;
    south = nearCoords.lat - pad;
    north = nearCoords.lat + pad;
    west = nearCoords.lon - pad;
    east = nearCoords.lon + pad;
    regionLabel = 'Near Your Location';
  } else {
    const q = query.trim();
    if (!q) return [];
    const nomUrl = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`;
    const nomRes = await fetchFn(nomUrl, {
      headers: { Accept: 'application/json' },
    });
    if (!nomRes.ok) throw new Error(`Location lookup failed (${nomRes.status})`);
    const nomData = (await nomRes.json()) as Array<{
      display_name: string;
      lat: string;
      lon: string;
      boundingbox?: [string, string, string, string];
    }>;
    if (!nomData.length) return [];

    const hit = nomData[0];
    regionLabel = hit.display_name.split(',').slice(0, 2).join(', ');
    const lat = Number.parseFloat(hit.lat);
    const lon = Number.parseFloat(hit.lon);
    const pad = 0.055;
    south = lat - pad;
    north = lat + pad;
    west = lon - pad;
    east = lon + pad;
  }

  const bbox = `${south.toFixed(5)},${west.toFixed(5)},${north.toFixed(5)},${east.toFixed(5)}`;
  const overpassQuery = `
    [out:json][timeout:18];
    (
      relation["route"="hiking"]["name"](${bbox});
      way["highway"~"path|track|footway"]["name"](${bbox});
    );
    out geom 40;
  `;

  const ovRes = await fetchFn('https://overpass-api.de/api/interpreter', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: `data=${encodeURIComponent(overpassQuery)}`,
  });
  if (!ovRes.ok) throw new Error(`OSM Overpass query failed (${ovRes.status})`);
  const ovData = (await ovRes.json()) as { elements?: OverpassElement[] };
  return parseOverpassTrails(ovData.elements || [], regionLabel);
}

/**
 * Enriches an online OSM trail candidate with Copernicus DEM elevation via Open-Meteo
 * (free, no API key), runs our Savitzky-Golay + COROS hysteresis smoother, and returns
 * a full offline-ready TrailRoute.
 */
export async function importOnlineTrailToRoute(
  candidate: OnlineTrailCandidate,
  fetchFn: typeof fetch = fetch
): Promise<TrailRoute> {
  const rawCoords = candidate.points;
  const step = Math.max(1, Math.floor(rawCoords.length / 90));
  const sampled: Array<{ lat: number; lon: number }> = [];
  for (let i = 0; i < rawCoords.length; i += step) sampled.push(rawCoords[i]);
  if (sampled[sampled.length - 1] !== rawCoords[rawCoords.length - 1]) {
    sampled.push(rawCoords[rawCoords.length - 1]);
  }

  let elevations: number[] = sampled.map(() => 0);
  try {
    const lats = sampled.map((p) => p.lat.toFixed(5)).join(',');
    const lons = sampled.map((p) => p.lon.toFixed(5)).join(',');
    const res = await fetchFn(
      `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`
    );
    if (res.ok) {
      const data = (await res.json()) as { elevation?: number[] };
      if (Array.isArray(data.elevation) && data.elevation.length === sampled.length) {
        elevations = data.elevation;
      }
    }
  } catch {
    // Graceful fallback to 0m if elevation API unreachable
  }

  const pts: TrackPoint[] = sampled.map((p, idx) => ({
    lat: p.lat,
    lon: p.lon,
    ele: Number.isFinite(elevations[idx]) ? elevations[idx] : 0,
  }));

  const analysis = analyzeTrack(pts);
  const id = `${candidate.id}-${Date.now()}`;

  return {
    id,
    name: candidate.name,
    description: `Imported from OpenStreetMap (${candidate.region}) with Copernicus DEM elevation & COROS-calibrated smoothing.`,
    region: candidate.region,
    difficulty:
      analysis.smoothedStats.distanceKm >= 35 || analysis.smoothedStats.elevationGainM >= 1800
        ? 'ultra'
        : analysis.smoothedStats.elevationGainM >= 750
          ? 'hard'
          : analysis.smoothedStats.elevationGainM >= 250
            ? 'moderate'
            : 'easy',
    surface: candidate.surface,
    createdAt: new Date().toISOString(),
    points: analysis.points,
    waypoints: [],
    notes: [],
    photos: [],
    rawStats: analysis.rawStats,
    smoothedStats: analysis.smoothedStats,
    smoothingOptions: analysis.appliedOptions,
    offlineManifest: computeOfflineManifest(analysis.points),
  };
}
