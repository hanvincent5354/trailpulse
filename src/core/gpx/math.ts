import type {
  ElevationStats,
  OfflineRegionManifest,
  SmoothingOptions,
  TrackPoint,
} from '../../types';

const EARTH_RADIUS_M = 6371008.8;

export const DEFAULT_SMOOTHING_OPTIONS: SmoothingOptions = {
  sgWindow: 7,
  hysteresisThresholdM: 4.0,
  maxSingleJumpM: 25.0,
  simplifyEpsilonM: 0,
};

/**
 * Great-circle Haversine distance in meters between two WGS84 coordinates.
 */
export function haversineDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_M * c;
}

/**
 * 3D slope-adjusted distance in meters.
 */
export function distance3D(p1: TrackPoint, p2: TrackPoint, ele1: number, ele2: number): number {
  const horiz = haversineDistance(p1.lat, p1.lon, p2.lat, p2.lon);
  const dz = ele2 - ele1;
  return Math.sqrt(horiz * horiz + dz * dz);
}

/**
 * Reject impossible elevation spikes (GPS satellite drop / barometric glitches)
 * using a single-step jump threshold and a 3-point local median check.
 */
export function rejectElevationOutliers(
  points: TrackPoint[],
  maxSingleJumpM = 25
): { cleaned: number[]; outliersRejected: number } {
  if (points.length === 0) return { cleaned: [], outliersRejected: 0 };
  if (points.length < 3) {
    return { cleaned: points.map((p) => p.ele), outliersRejected: 0 };
  }

  const raw = points.map((p) => p.ele);
  const cleaned = [...raw];
  let outliersRejected = 0;

  for (let i = 1; i < raw.length - 1; i++) {
    const prev = cleaned[i - 1];
    const curr = raw[i];
    const next = raw[i + 1];

    const horizPrev = Math.max(1, haversineDistance(points[i - 1].lat, points[i - 1].lon, points[i].lat, points[i].lon));
    const jumpPrev = Math.abs(curr - prev);
    const jumpNext = Math.abs(curr - next);
    const neighborDiff = Math.abs(next - prev);

    // Impossible grade (> 120% over >= 5m) or isolated spike relative to neighbors
    const isIsolatedSpike =
      jumpPrev > maxSingleJumpM &&
      jumpNext > maxSingleJumpM &&
      neighborDiff < maxSingleJumpM;

    const isImpossibleVerticalJump =
      jumpPrev > Math.max(maxSingleJumpM, horizPrev * 1.2) &&
      Math.abs(curr - (prev + next) / 2) > maxSingleJumpM * 0.6;

    if (isIsolatedSpike || isImpossibleVerticalJump) {
      cleaned[i] = (prev + next) / 2;
      outliersRejected++;
    }
  }

  return { cleaned, outliersRejected };
}

/**
 * Savitzky-Golay 2nd-order polynomial smoothing coefficients for odd window sizes 5, 7, 9, 11.
 */
const SG_COEFFS: Record<number, { coeffs: number[]; norm: number }> = {
  5: { coeffs: [-3, 12, 17, 12, -3], norm: 35 },
  7: { coeffs: [-2, 3, 6, 7, 6, 3, -2], norm: 21 },
  9: { coeffs: [-21, 14, 39, 54, 59, 54, 39, 14, -21], norm: 231 },
  11: { coeffs: [-36, 9, 44, 69, 84, 89, 84, 69, 44, 9, -36], norm: 429 },
};

/**
 * Apply Savitzky-Golay smoothing to an elevation array.
 * Preserves peaks and valleys far better than a naive moving average while stripping GPS noise.
 */
export function savitzkyGolaySmooth(values: number[], windowSize = 7): number[] {
  if (values.length === 0) return [];
  const validWindow = SG_COEFFS[windowSize] ? windowSize : 7;
  if (values.length < validWindow) return [...values];

  const { coeffs, norm } = SG_COEFFS[validWindow];
  const half = Math.floor(validWindow / 2);
  const out = new Array<number>(values.length);

  for (let i = 0; i < values.length; i++) {
    let acc = 0;
    for (let k = -half; k <= half; k++) {
      // Mirror-clamp boundaries to avoid edge drop-off
      const idx = Math.max(0, Math.min(values.length - 1, i + k));
      acc += values[idx] * coeffs[k + half];
    }
    out[i] = acc / norm;
  }

  return out;
}

/**
 * Hysteresis-based elevation gain/loss (deadband filter).
 * Matches COROS / Garmin barometric altimeter accumulation:
 * micro-oscillations smaller than `thresholdM` are ignored instead of inflating D+.
 */
export function computeHysteresisElevation(
  elevations: number[],
  thresholdM = 4.0
): { gainM: number; lossM: number } {
  if (elevations.length < 2) return { gainM: 0, lossM: 0 };

  let gainM = 0;
  let lossM = 0;
  let anchor = elevations[0];
  let extreme = elevations[0];
  let direction: 0 | 1 | -1 = 0; // 1 climbing, -1 descending

  for (let i = 1; i < elevations.length; i++) {
    const e = elevations[i];

    if (direction === 0) {
      if (e - anchor >= thresholdM) {
        direction = 1;
        extreme = e;
      } else if (anchor - e >= thresholdM) {
        direction = -1;
        extreme = e;
      }
    } else if (direction === 1) {
      if (e > extreme) {
        extreme = e;
      } else if (extreme - e >= thresholdM) {
        // Reversed down past deadband: commit climb from anchor -> extreme
        gainM += extreme - anchor;
        anchor = extreme;
        extreme = e;
        direction = -1;
      }
    } else if (direction === -1) {
      if (e < extreme) {
        extreme = e;
      } else if (e - extreme >= thresholdM) {
        // Reversed up past deadband: commit descent from anchor -> extreme
        lossM += anchor - extreme;
        anchor = extreme;
        extreme = e;
        direction = 1;
      }
    }
  }

  // Commit final active leg
  if (direction === 1 && extreme > anchor) {
    gainM += extreme - anchor;
  } else if (direction === -1 && anchor > extreme) {
    lossM += anchor - extreme;
  }

  return {
    gainM: Math.round(gainM),
    lossM: Math.round(lossM),
  };
}

/**
 * Perpendicular distance in meters from point P to segment AB (local equirectangular projection).
 */
function pointToSegmentDistanceM(p: TrackPoint, a: TrackPoint, b: TrackPoint): number {
  const latRad = ((a.lat + b.lat) / 2) * (Math.PI / 180);
  const mPerDegLat = 111132.954;
  const mPerDegLon = 111319.491 * Math.cos(latRad);

  const px = (p.lon - a.lon) * mPerDegLon;
  const py = (p.lat - a.lat) * mPerDegLat;
  const bx = (b.lon - a.lon) * mPerDegLon;
  const by = (b.lat - a.lat) * mPerDegLat;

  const lenSq = bx * bx + by * by;
  if (lenSq === 0) return Math.hypot(px, py);

  const t = Math.max(0, Math.min(1, (px * bx + py * by) / lenSq));
  const projX = t * bx;
  const projY = t * by;
  return Math.hypot(px - projX, py - projY);
}

/**
 * Douglas-Peucker track simplification in meters.
 */
export function douglasPeuckerSimplify(
  points: TrackPoint[],
  epsilonMeters: number
): TrackPoint[] {
  if (epsilonMeters <= 0 || points.length <= 2) return points;

  let maxDist = 0;
  let index = 0;
  const end = points.length - 1;

  for (let i = 1; i < end; i++) {
    const d = pointToSegmentDistanceM(points[i], points[0], points[end]);
    if (d > maxDist) {
      maxDist = d;
      index = i;
    }
  }

  if (maxDist > epsilonMeters) {
    const left = douglasPeuckerSimplify(points.slice(0, index + 1), epsilonMeters);
    const right = douglasPeuckerSimplify(points.slice(index), epsilonMeters);
    return [...left.slice(0, -1), ...right];
  }

  return [points[0], points[end]];
}

/**
 * Full GPX analysis pipeline: computes BOTH naive raw stats (for transparency)
 * and COROS-calibrated smoothed stats.
 */
export function analyzeTrack(
  rawPoints: TrackPoint[],
  options: Partial<SmoothingOptions> = {}
): {
  points: TrackPoint[];
  rawStats: ElevationStats;
  smoothedStats: ElevationStats;
  appliedOptions: SmoothingOptions;
} {
  const opts: SmoothingOptions = { ...DEFAULT_SMOOTHING_OPTIONS, ...options };

  if (rawPoints.length === 0) {
    const empty: ElevationStats = {
      distanceKm: 0,
      distance2DKm: 0,
      elevationGainM: 0,
      elevationLossM: 0,
      minEleM: 0,
      maxEleM: 0,
      maxGradePct: 0,
      outliersRejected: 0,
    };
    return { points: [], rawStats: empty, smoothedStats: empty, appliedOptions: opts };
  }

  // 1. Compute naive raw stats (what uncalibrated apps report)
  let rawDist2D = 0;
  let rawDist3D = 0;
  let rawGain = 0;
  let rawLoss = 0;
  let rawMin = rawPoints[0].ele;
  let rawMax = rawPoints[0].ele;
  let rawMaxGrade = 0;

  for (let i = 1; i < rawPoints.length; i++) {
    const d2 = haversineDistance(
      rawPoints[i - 1].lat,
      rawPoints[i - 1].lon,
      rawPoints[i].lat,
      rawPoints[i].lon
    );
    const dz = rawPoints[i].ele - rawPoints[i - 1].ele;
    rawDist2D += d2;
    rawDist3D += Math.sqrt(d2 * d2 + dz * dz);
    if (dz > 0) rawGain += dz;
    else rawLoss += -dz;
    if (rawPoints[i].ele < rawMin) rawMin = rawPoints[i].ele;
    if (rawPoints[i].ele > rawMax) rawMax = rawPoints[i].ele;
    if (d2 >= 5) {
      const g = Math.abs((dz / d2) * 100);
      if (g > rawMaxGrade) rawMaxGrade = g;
    }
  }

  const rawStats: ElevationStats = {
    distanceKm: Number((rawDist3D / 1000).toFixed(2)),
    distance2DKm: Number((rawDist2D / 1000).toFixed(2)),
    elevationGainM: Math.round(rawGain),
    elevationLossM: Math.round(rawLoss),
    minEleM: Math.round(rawMin),
    maxEleM: Math.round(rawMax),
    maxGradePct: Number(rawMaxGrade.toFixed(1)),
    outliersRejected: 0,
  };

  // 2. Optional path simplification
  const workingPoints =
    opts.simplifyEpsilonM > 0
      ? douglasPeuckerSimplify(rawPoints, opts.simplifyEpsilonM)
      : rawPoints;

  // 3. Outlier spike rejection
  const { cleaned, outliersRejected } = rejectElevationOutliers(
    workingPoints,
    opts.maxSingleJumpM
  );

  // 4. Savitzky-Golay elevation smoothing
  const smoothedElevs = savitzkyGolaySmooth(cleaned, opts.sgWindow);

  // 5. Hysteresis deadband D+ / D-
  const { gainM, lossM } = computeHysteresisElevation(
    smoothedElevs,
    opts.hysteresisThresholdM
  );

  // 6. Compute enriched points with cumulative 3D distance & smoothed grade
  let dist2D = 0;
  let dist3D = 0;
  let minEle = smoothedElevs[0];
  let maxEle = smoothedElevs[0];
  let maxGrade = 0;

  const enriched: TrackPoint[] = workingPoints.map((pt, i) => {
    const sEle = smoothedElevs[i];
    if (sEle < minEle) minEle = sEle;
    if (sEle > maxEle) maxEle = sEle;

    let gradePct = 0;
    if (i > 0) {
      const d2 = haversineDistance(
        workingPoints[i - 1].lat,
        workingPoints[i - 1].lon,
        pt.lat,
        pt.lon
      );
      const d3 = distance3D(workingPoints[i - 1], pt, smoothedElevs[i - 1], sEle);
      dist2D += d2;
      dist3D += d3;
      if (d2 >= 8) {
        gradePct = ((sEle - smoothedElevs[i - 1]) / d2) * 100;
        if (Math.abs(gradePct) > maxGrade) {
          maxGrade = Math.abs(gradePct);
        }
      }
    }

    return {
      ...pt,
      distM: dist3D,
      smoothEle: Number(sEle.toFixed(1)),
      gradePct: Number(gradePct.toFixed(1)),
    };
  });

  const smoothedStats: ElevationStats = {
    distanceKm: Number((dist3D / 1000).toFixed(2)),
    distance2DKm: Number((dist2D / 1000).toFixed(2)),
    elevationGainM: gainM,
    elevationLossM: lossM,
    minEleM: Math.round(minEle),
    maxEleM: Math.round(maxEle),
    maxGradePct: Number(Math.min(95, maxGrade).toFixed(1)),
    outliersRejected,
  };

  return {
    points: enriched,
    rawStats,
    smoothedStats,
    appliedOptions: opts,
  };
}

/**
 * Compute bounding box + estimated offline tile count for a route.
 */
export function computeOfflineManifest(
  points: TrackPoint[],
  minZoom = 12,
  maxZoom = 15,
  bufferDeg = 0.015
): OfflineRegionManifest {
  if (points.length === 0) {
    return {
      bbox: [0, 0, 0, 0],
      minZoom,
      maxZoom,
      estimatedTiles: 0,
      estimatedSizeMb: 0,
      tileSourceId: 'opentopomap',
    };
  }

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;

  for (const p of points) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lon < minLon) minLon = p.lon;
    if (p.lon > maxLon) maxLon = p.lon;
  }

  const bbox: [number, number, number, number] = [
    Number((minLon - bufferDeg).toFixed(5)),
    Number((minLat - bufferDeg).toFixed(5)),
    Number((maxLon + bufferDeg).toFixed(5)),
    Number((maxLat + bufferDeg).toFixed(5)),
  ];

  let totalTiles = 0;
  for (let z = minZoom; z <= maxZoom; z++) {
    const xMin = lon2tile(bbox[0], z);
    const xMax = lon2tile(bbox[2], z);
    const yMin = lat2tile(bbox[3], z);
    const yMax = lat2tile(bbox[1], z);
    totalTiles += (Math.abs(xMax - xMin) + 1) * (Math.abs(yMax - yMin) + 1);
  }

  // Avg OpenTopoMap PNG tile ~28 KB
  const estimatedSizeMb = Number(((totalTiles * 28) / 1024).toFixed(1));

  return {
    bbox,
    minZoom,
    maxZoom,
    estimatedTiles: totalTiles,
    estimatedSizeMb,
    tileSourceId: 'opentopomap',
  };
}

export function lon2tile(lon: number, zoom: number): number {
  return Math.floor(((lon + 180) / 360) * Math.pow(2, zoom));
}

export function lat2tile(lat: number, zoom: number): number {
  const rad = (lat * Math.PI) / 180;
  return Math.floor(
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) *
      Math.pow(2, zoom)
  );
}

/**
 * Find the distance along a route (in km) for a given lat/lon waypoint.
 */
export function projectWaypointDistanceKm(
  lat: number,
  lon: number,
  points: TrackPoint[]
): number {
  if (points.length === 0) return 0;
  let bestDist = Infinity;
  let bestAlongM = 0;
  for (const p of points) {
    const d = haversineDistance(lat, lon, p.lat, p.lon);
    if (d < bestDist) {
      bestDist = d;
      bestAlongM = p.distM ?? 0;
    }
  }
  return Number((bestAlongM / 1000).toFixed(2));
}

/**
 * Optional DEM cross-check using Open-Meteo Elevation API (Copernicus 90m/30m DEM, free, no key).
 * Samples up to 40 evenly-spaced points to compare GPS elevation vs DEM elevation.
 */
export async function crossCheckElevationWithDEM(
  points: TrackPoint[]
): Promise<{
  meanBiasM: number;
  maxDiffM: number;
  sampledCount: number;
  demElevations: number[];
}> {
  if (points.length === 0) {
    return { meanBiasM: 0, maxDiffM: 0, sampledCount: 0, demElevations: [] };
  }
  const step = Math.max(1, Math.floor(points.length / 40));
  const sampled: TrackPoint[] = [];
  for (let i = 0; i < points.length && sampled.length < 40; i += step) {
    sampled.push(points[i]);
  }

  const lats = sampled.map((p) => p.lat.toFixed(5)).join(',');
  const lons = sampled.map((p) => p.lon.toFixed(5)).join(',');
  const url = `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`;

  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`DEM cross-check failed (${res.status})`);
  }
  const data = (await res.json()) as { elevation: number[] };
  const dem = data.elevation || [];

  let sumDiff = 0;
  let maxDiff = 0;
  const count = Math.min(sampled.length, dem.length);
  for (let i = 0; i < count; i++) {
    const diff = (sampled[i].smoothEle ?? sampled[i].ele) - dem[i];
    sumDiff += diff;
    if (Math.abs(diff) > maxDiff) maxDiff = Math.abs(diff);
  }

  return {
    meanBiasM: count > 0 ? Number((sumDiff / count).toFixed(1)) : 0,
    maxDiffM: Number(maxDiff.toFixed(1)),
    sampledCount: count,
    demElevations: dem,
  };
}
