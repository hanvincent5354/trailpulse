import type {
  SmoothingOptions,
  TrackPoint,
  TrailRoute,
  Waypoint,
  WaypointType,
} from '../../types';
import {
  analyzeTrack,
  computeOfflineManifest,
  DEFAULT_SMOOTHING_OPTIONS,
  projectWaypointDistanceKm,
} from './math';

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .trim();
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function extractTag(block: string, tag: string): string | undefined {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = re.exec(block);
  return m ? decodeXmlEntities(m[1]) : undefined;
}

function extractAttr(tagOpen: string, attr: string): string | undefined {
  const re = new RegExp(`${attr}\\s*=\\s*["']([^"']+)["']`, 'i');
  const m = re.exec(tagOpen);
  return m ? m[1] : undefined;
}

function inferWaypointType(sym?: string, type?: string, name?: string): WaypointType {
  const text = `${sym ?? ''} ${type ?? ''} ${name ?? ''}`.toLowerCase();
  if (text.includes('aid') || text.includes('food') || text.includes('as')) return 'aid_station';
  if (text.includes('water') || text.includes('spring') || text.includes('river') || text.includes('sungai')) return 'water';
  if (text.includes('bail') || text.includes('exit') || text.includes('evac')) return 'bailout';
  if (text.includes('shelter') || text.includes('camp') || text.includes('hut')) return 'shelter';
  if (text.includes('peak') || text.includes('summit') || text.includes('gunung') || text.includes('puncak')) return 'peak';
  if (text.includes('hazard') || text.includes('danger') || text.includes('slip')) return 'hazard';
  if (text.includes('jct') || text.includes('junction') || text.includes('simpang')) return 'junction';
  return 'checkpoint';
}

function waypointTypeToCorosSym(type: WaypointType): string {
  switch (type) {
    case 'aid_station':
      return 'Food';
    case 'water':
      return 'Water';
    case 'checkpoint':
      return 'Flag, Blue';
    case 'bailout':
      return 'Exit';
    case 'shelter':
      return 'Shelter';
    case 'peak':
      return 'Summit';
    case 'junction':
      return 'Crossing';
    case 'hazard':
      return 'Danger';
  }
}

/**
 * Parse a GPX 1.0 / 1.1 XML string into a fully analyzed TrailRoute.
 * Pure TypeScript (works identically in Browser, Capacitor WebView, and Node/Vitest).
 */
export function parseGpx(
  xml: string,
  fallbackName = 'Imported Trail',
  smoothingOptions: Partial<SmoothingOptions> = {}
): TrailRoute {
  const trkName =
    extractTag(xml, 'trk') && extractTag(extractTag(xml, 'trk')!, 'name')
      ? extractTag(extractTag(xml, 'trk')!, 'name')!
      : extractTag(xml, 'name') || fallbackName;

  const description = extractTag(xml, 'desc');

  // Parse trackpoints (<trkpt>) or fallback to route points (<rtept>)
  const points: TrackPoint[] = [];
  const ptRegex = /<(trkpt|rtept)\b([^>]*)(?:\/>|>([\s\S]*?)<\/\1>)/gi;
  let match: RegExpExecArray | null;

  while ((match = ptRegex.exec(xml)) !== null) {
    const attrs = match[2] || '';
    const inner = match[3] || '';
    const latStr = extractAttr(attrs, 'lat');
    const lonStr = extractAttr(attrs, 'lon');
    if (!latStr || !lonStr) continue;

    const lat = Number.parseFloat(latStr);
    const lon = Number.parseFloat(lonStr);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

    const eleStr = extractTag(inner, 'ele');
    const ele = eleStr !== undefined && Number.isFinite(Number.parseFloat(eleStr))
      ? Number.parseFloat(eleStr)
      : points.length > 0
        ? points[points.length - 1].ele
        : 0;
    const time = extractTag(inner, 'time');

    points.push({ lat, lon, ele, time });
  }

  if (points.length < 2) {
    throw new Error('GPX file must contain at least 2 valid track or route points.');
  }

  const analysis = analyzeTrack(points, smoothingOptions);

  // Parse waypoints (<wpt>)
  const waypoints: Waypoint[] = [];
  const wptRegex = /<wpt\b([^>]*)(?:\/>|>([\s\S]*?)<\/wpt>)/gi;
  let wptIdx = 0;

  while ((match = wptRegex.exec(xml)) !== null) {
    const attrs = match[1] || '';
    const inner = match[2] || '';
    const latStr = extractAttr(attrs, 'lat');
    const lonStr = extractAttr(attrs, 'lon');
    if (!latStr || !lonStr) continue;

    const lat = Number.parseFloat(latStr);
    const lon = Number.parseFloat(lonStr);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

    const name = extractTag(inner, 'name') || `Waypoint ${wptIdx + 1}`;
    const desc = extractTag(inner, 'desc') || extractTag(inner, 'cmt');
    const eleStr = extractTag(inner, 'ele');
    const sym = extractTag(inner, 'sym');
    const type = extractTag(inner, 'type');

    waypoints.push({
      id: `wpt-${Date.now()}-${wptIdx++}`,
      name,
      lat,
      lon,
      ele: eleStr ? Number.parseFloat(eleStr) : undefined,
      type: inferWaypointType(sym, type, name),
      notes: desc,
      distanceKm: projectWaypointDistanceKm(lat, lon, analysis.points),
    });
  }

  waypoints.sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0));

  const id = `route-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  return {
    id,
    name: trkName,
    description,
    difficulty:
      analysis.smoothedStats.distanceKm >= 42 || analysis.smoothedStats.elevationGainM >= 2000
        ? 'ultra'
        : analysis.smoothedStats.elevationGainM >= 900
          ? 'hard'
          : analysis.smoothedStats.elevationGainM >= 350
            ? 'moderate'
            : 'easy',
    createdAt: new Date().toISOString(),
    points: analysis.points,
    waypoints,
    notes: [],
    photos: [],
    rawStats: analysis.rawStats,
    smoothedStats: analysis.smoothedStats,
    smoothingOptions: analysis.appliedOptions,
    offlineManifest: computeOfflineManifest(analysis.points),
  };
}

/**
 * Export a TrailRoute to clean, COROS-compatible GPX 1.1 XML.
 * Uses smoothed elevations by default so COROS watch turn-by-turn & elevation profile are clean.
 */
export function exportCorosGpx(route: TrailRoute, useSmoothedElevation = true): string {
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="TrailPulse Offline" xmlns="http://www.topografix.com/GPX/1/1">',
    '  <metadata>',
    `    <name>${escapeXml(route.name)}</name>`,
    route.description ? `    <desc>${escapeXml(route.description)}</desc>` : '',
    `    <time>${route.createdAt}</time>`,
    '  </metadata>',
  ].filter(Boolean);

  for (const w of route.waypoints) {
    lines.push(`  <wpt lat="${w.lat.toFixed(6)}" lon="${w.lon.toFixed(6)}">`);
    if (w.ele !== undefined) {
      lines.push(`    <ele>${w.ele.toFixed(1)}</ele>`);
    }
    lines.push(`    <name>${escapeXml(w.name)}</name>`);
    if (w.notes) {
      lines.push(`    <desc>${escapeXml(w.notes)}</desc>`);
    }
    lines.push(`    <sym>${escapeXml(waypointTypeToCorosSym(w.type))}</sym>`);
    lines.push(`    <type>${escapeXml(w.type)}</type>`);
    lines.push('  </wpt>');
  }

  lines.push('  <trk>');
  lines.push(`    <name>${escapeXml(route.name)}</name>`);
  lines.push('    <trkseg>');

  for (const p of route.points) {
    const ele = useSmoothedElevation && p.smoothEle !== undefined ? p.smoothEle : p.ele;
    lines.push(`      <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}">`);
    lines.push(`        <ele>${ele.toFixed(1)}</ele>`);
    if (p.time) {
      lines.push(`        <time>${escapeXml(p.time)}</time>`);
    }
    lines.push('      </trkpt>');
  }

  lines.push('    </trkseg>');
  lines.push('  </trk>');
  lines.push('</gpx>');

  return lines.join('\n');
}

/**
 * Merge two or more TrailRoutes sequentially into one unified route.
 */
export function mergeRoutes(routes: TrailRoute[], mergedName?: string): TrailRoute {
  if (routes.length < 2) {
    throw new Error('Provide at least two routes to merge.');
  }

  const combinedPoints: TrackPoint[] = [];
  const combinedWaypoints: Waypoint[] = [];
  const combinedNotes = routes.flatMap((r) => r.notes);
  const combinedPhotos = routes.flatMap((r) => r.photos);

  for (const r of routes) {
    for (const p of r.points) {
      combinedPoints.push({ lat: p.lat, lon: p.lon, ele: p.ele, time: p.time });
    }
    for (const w of r.waypoints) {
      combinedWaypoints.push({ ...w, id: `${w.id}-m` });
    }
  }

  const analysis = analyzeTrack(combinedPoints, routes[0].smoothingOptions ?? DEFAULT_SMOOTHING_OPTIONS);
  const projectedWaypoints = combinedWaypoints
    .map((w) => ({
      ...w,
      distanceKm: projectWaypointDistanceKm(w.lat, w.lon, analysis.points),
    }))
    .sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0));

  return {
    id: `route-merged-${Date.now()}`,
    name: mergedName || routes.map((r) => r.name).join(' + '),
    description: `Merged from ${routes.length} routes`,
    region: routes[0].region,
    difficulty: analysis.smoothedStats.distanceKm >= 42 ? 'ultra' : 'hard',
    createdAt: new Date().toISOString(),
    points: analysis.points,
    waypoints: projectedWaypoints,
    notes: combinedNotes,
    photos: combinedPhotos,
    rawStats: analysis.rawStats,
    smoothedStats: analysis.smoothedStats,
    smoothingOptions: analysis.appliedOptions,
    offlineManifest: computeOfflineManifest(analysis.points),
  };
}

/**
 * Split a route at `splitKm` into two independent segments (e.g., Leg 1 & Leg 2).
 */
export function splitRouteAtDistance(
  route: TrailRoute,
  splitKm: number
): [TrailRoute, TrailRoute] {
  const splitM = splitKm * 1000;
  let splitIdx = route.points.findIndex((p) => (p.distM ?? 0) >= splitM);
  if (splitIdx <= 1 || splitIdx >= route.points.length - 1) {
    splitIdx = Math.floor(route.points.length / 2);
  }

  const part1Pts = route.points.slice(0, splitIdx + 1).map((p) => ({
    lat: p.lat,
    lon: p.lon,
    ele: p.ele,
    time: p.time,
  }));
  const part2Pts = route.points.slice(splitIdx).map((p) => ({
    lat: p.lat,
    lon: p.lon,
    ele: p.ele,
    time: p.time,
  }));

  const a1 = analyzeTrack(part1Pts, route.smoothingOptions);
  const a2 = analyzeTrack(part2Pts, route.smoothingOptions);

  const w1 = route.waypoints
    .filter((w) => (w.distanceKm ?? 0) <= splitKm)
    .map((w) => ({ ...w, distanceKm: projectWaypointDistanceKm(w.lat, w.lon, a1.points) }));
  const w2 = route.waypoints
    .filter((w) => (w.distanceKm ?? 0) > splitKm)
    .map((w) => ({ ...w, distanceKm: projectWaypointDistanceKm(w.lat, w.lon, a2.points) }));

  const leg1: TrailRoute = {
    ...route,
    id: `${route.id}-leg1`,
    name: `${route.name} (Leg 1: 0–${splitKm.toFixed(1)}km)`,
    points: a1.points,
    waypoints: w1,
    rawStats: a1.rawStats,
    smoothedStats: a1.smoothedStats,
    offlineManifest: computeOfflineManifest(a1.points),
  };

  const leg2: TrailRoute = {
    ...route,
    id: `${route.id}-leg2`,
    name: `${route.name} (Leg 2: ${splitKm.toFixed(1)}km–End)`,
    points: a2.points,
    waypoints: w2,
    rawStats: a2.rawStats,
    smoothedStats: a2.smoothedStats,
    offlineManifest: computeOfflineManifest(a2.points),
  };

  return [leg1, leg2];
}
