import type { TrackPoint, TrailRoute, Waypoint } from '../../types';
import { haversineDistance } from '../gpx/math';
import type { TrailStorageAdapter } from '../storage/storageAdapter';

export interface RecordedBreadcrumb {
  lat: number;
  lon: number;
  ele: number | null;
  accuracyM: number | null;
  timestamp: number;
}

export interface LiveNavigationState {
  isTracking: boolean;
  isOffCourse: boolean;
  offCourseDistanceM: number;
  nearestRouteIndex: number;
  completedKm: number;
  remainingKm: number;
  recordedDistanceKm: number;
  dPlusClimbedM: number;
  dPlusRemainingM: number;
  currentEleM: number | null;
  paceMinPerKm: number | null;
  estimatedRemainingMinutes: number;
  nextWaypoint: {
    waypoint: Waypoint;
    distanceAheadKm: number;
  } | null;
}

export interface PersistedHikeSession {
  routeId: string;
  startedAt: number;
  elapsedSec: number;
  breadcrumbs: RecordedBreadcrumb[];
  isActive: boolean;
  lastSavedAt: number;
}

export const ACTIVE_SESSION_STORAGE_KEY = 'active_hike_session_v1';

/**
 * Naismith's Rule (adjusted for tropical mountain trails):
 * Base 4.5 km/h flat + 1 hour per 550m of elevation gain.
 * Returns estimated time in hours.
 */
export function computeNaismithTimeHours(distanceKm: number, elevationGainM: number): number {
  if (distanceKm <= 0 && elevationGainM <= 0) return 0;
  const flatHours = distanceKm / 4.5;
  const climbHours = elevationGainM / 550;
  return Number((flatHours + climbHours).toFixed(2));
}

export function formatDurationRange(hours: number): string {
  if (hours <= 0.25) return '< 20 min';
  const low = Math.max(0.5, Math.floor(hours * 2) / 2);
  const high = low + (hours >= 4 ? 1 : 0.5);
  return `${low}–${high} hr`;
}

/**
 * Evaluates live phone GPS position against the active route.
 * Designed for 100% phone-only hiking (no smartwatch required):
 * - Cross-track distance & wrong-turn detection (default 35m threshold)
 * - Distance completed & remaining
 * - D+ remaining to finish
 * - Next upcoming Water / Aid Station / Bailout / Peak
 * - Live pace & Naismith ETA
 */
export function evaluateNavigationState(
  lat: number,
  lon: number,
  ele: number | null,
  route: TrailRoute,
  breadcrumbs: RecordedBreadcrumb[],
  elapsedSec: number,
  offCourseThresholdM = 35
): LiveNavigationState {
  const pts = route.points;
  let nearestIdx = 0;
  let minDistM = Infinity;

  for (let i = 0; i < pts.length; i++) {
    const d = haversineDistance(lat, lon, pts[i].lat, pts[i].lon);
    if (d < minDistM) {
      minDistM = d;
      nearestIdx = i;
    }
  }

  const totalDistM = pts.length > 0 ? pts[pts.length - 1].distM ?? route.smoothedStats.distanceKm * 1000 : 0;
  const alongDistM = pts[nearestIdx]?.distM ?? 0;
  const completedKm = Number((alongDistM / 1000).toFixed(2));
  const remainingKm = Number((Math.max(0, totalDistM - alongDistM) / 1000).toFixed(2));

  // Compute remaining elevation gain from nearestIdx -> finish using smoothed elevations
  let dPlusRemainingM = 0;
  for (let i = nearestIdx + 1; i < pts.length; i++) {
    const prevE = pts[i - 1].smoothEle ?? pts[i - 1].ele;
    const currE = pts[i].smoothEle ?? pts[i].ele;
    if (currE > prevE) dPlusRemainingM += currE - prevE;
  }
  dPlusRemainingM = Math.round(dPlusRemainingM);

  // Recorded phone breadcrumb distance & D+ climbed
  let recordedDistM = 0;
  let dPlusClimbedM = 0;
  for (let i = 1; i < breadcrumbs.length; i++) {
    recordedDistM += haversineDistance(
      breadcrumbs[i - 1].lat,
      breadcrumbs[i - 1].lon,
      breadcrumbs[i].lat,
      breadcrumbs[i].lon
    );
    const prevE = breadcrumbs[i - 1].ele;
    const currE = breadcrumbs[i].ele;
    if (prevE !== null && currE !== null && currE - prevE >= 3) {
      dPlusClimbedM += currE - prevE;
    }
  }

  const recordedDistanceKm = Number((recordedDistM / 1000).toFixed(2));
  const paceMinPerKm =
    recordedDistanceKm >= 0.05 && elapsedSec >= 15
      ? Number((elapsedSec / 60 / recordedDistanceKm).toFixed(1))
      : null;

  // Next upcoming waypoint ahead of current route progress
  let nextWaypoint: LiveNavigationState['nextWaypoint'] = null;
  for (const w of route.waypoints) {
    const wKm = w.distanceKm ?? 0;
    if (wKm > completedKm + 0.05) {
      nextWaypoint = {
        waypoint: w,
        distanceAheadKm: Number((wKm - completedKm).toFixed(2)),
      };
      break;
    }
  }

  const estimatedRemainingMinutes = Math.round(
    computeNaismithTimeHours(remainingKm, dPlusRemainingM) * 60
  );

  return {
    isTracking: true,
    isOffCourse: minDistM > offCourseThresholdM,
    offCourseDistanceM: Math.round(minDistM),
    nearestRouteIndex: nearestIdx,
    completedKm,
    remainingKm,
    recordedDistanceKm,
    dPlusClimbedM: Math.round(dPlusClimbedM),
    dPlusRemainingM,
    currentEleM: ele !== null ? Math.round(ele) : Math.round(pts[nearestIdx]?.smoothEle ?? 0),
    paceMinPerKm,
    estimatedRemainingMinutes,
    nextWaypoint,
  };
}

/**
 * Fires a phone-only wrong-turn alert (vibration + sharp dual-tone audio beep)
 * so hikers without a smartwatch get immediate feedback even in a vest pocket.
 */
export function triggerWrongTurnAlert(): void {
  // 1. Tactile vibration pattern
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate([260, 120, 260, 120, 420]);
    } catch {
      // ignore
    }
  }

  // 2. Audible Web Audio dual-tone beep
  if (typeof window !== 'undefined') {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;

      [880, 660].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + idx * 0.22);
        gain.gain.setValueAtTime(0.25, now + idx * 0.22);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.22 + 0.18);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.22);
        osc.stop(now + idx * 0.22 + 0.19);
      });
    } catch {
      // audio may be blocked until user gesture
    }
  }
}

export async function saveActiveSession(
  storage: TrailStorageAdapter,
  session: PersistedHikeSession
): Promise<void> {
  await storage.setSetting(ACTIVE_SESSION_STORAGE_KEY, session);
}

export async function loadActiveSession(
  storage: TrailStorageAdapter
): Promise<PersistedHikeSession | null> {
  return storage.getSetting<PersistedHikeSession | null>(ACTIVE_SESSION_STORAGE_KEY, null);
}

export async function clearActiveSession(storage: TrailStorageAdapter): Promise<void> {
  await storage.setSetting(ACTIVE_SESSION_STORAGE_KEY, null);
}

/**
 * Helper to derive route type (`Loop`, `Out & back`, or `Point to point`) like AllTrails.
 */
export function inferRouteType(points: TrackPoint[]): 'Loop' | 'Out & back' | 'Point to point' {
  if (points.length < 3) return 'Point to point';
  const start = points[0];
  const end = points[points.length - 1];
  const startEndDist = haversineDistance(start.lat, start.lon, end.lat, end.lon);
  if (startEndDist <= 250) {
    // Check if midpoint is far from start/end (loop vs out-and-back)
    const q1 = points[Math.floor(points.length * 0.25)];
    const q3 = points[Math.floor(points.length * 0.75)];
    const symmetryDist = haversineDistance(q1.lat, q1.lon, q3.lat, q3.lon);
    return symmetryDist <= 120 ? 'Out & back' : 'Loop';
  }
  return 'Point to point';
}
