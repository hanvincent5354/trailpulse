import { describe, expect, it } from 'vitest';
import { createSampleRoutes } from '../src/core/gpx/sampleRoutes';
import { MemoryStorageAdapter } from '../src/core/storage/storageAdapter';
import {
  clearActiveSession,
  computeNaismithTimeHours,
  evaluateNavigationState,
  inferRouteType,
  loadActiveSession,
  saveActiveSession,
} from '../src/core/navigation/liveTracker';

describe('Phone-Only Live Navigation & Wrong-Turn Engine', () => {
  const [lakeTobaRoute] = createSampleRoutes();

  it('detects ON TRAIL vs WRONG TURN (>35m off-course) and computes next waypoint + D+ left', () => {
    const ptOnTrail = lakeTobaRoute.points[10];
    const onTrailState = evaluateNavigationState(
      ptOnTrail.lat,
      ptOnTrail.lon,
      ptOnTrail.smoothEle ?? ptOnTrail.ele,
      lakeTobaRoute,
      [
        {
          lat: lakeTobaRoute.points[0].lat,
          lon: lakeTobaRoute.points[0].lon,
          ele: lakeTobaRoute.points[0].ele,
          accuracyM: 8,
          timestamp: 1000,
        },
        {
          lat: ptOnTrail.lat,
          lon: ptOnTrail.lon,
          ele: ptOnTrail.ele,
          accuracyM: 8,
          timestamp: 601_000,
        },
      ],
      600,
      35
    );

    expect(onTrailState.isOffCourse).toBe(false);
    expect(onTrailState.offCourseDistanceM).toBeLessThanOrEqual(5);
    expect(onTrailState.remainingKm).toBeGreaterThan(0);
    expect(onTrailState.dPlusRemainingM).toBeGreaterThan(0);
    expect(onTrailState.nextWaypoint).not.toBeNull();
    expect(onTrailState.nextWaypoint!.distanceAheadKm).toBeGreaterThan(0);

    // Move ~110m perpendicular (north) off the trail -> must trigger wrong-turn alert
    const offTrailState = evaluateNavigationState(
      ptOnTrail.lat + 0.001,
      ptOnTrail.lon,
      ptOnTrail.ele,
      lakeTobaRoute,
      [],
      600,
      35
    );

    expect(offTrailState.isOffCourse).toBe(true);
    expect(offTrailState.offCourseDistanceM).toBeGreaterThan(60);
  });

  it('persists and recovers active hike session across crashes or refreshes', async () => {
    const storage = new MemoryStorageAdapter();
    await saveActiveSession(storage, {
      routeId: lakeTobaRoute.id,
      startedAt: 1_700_000_000_000,
      elapsedSec: 1840,
      breadcrumbs: [
        { lat: 2.6125, lon: 98.6885, ele: 915, accuracyM: 6, timestamp: 1_700_000_000_000 },
      ],
      isActive: true,
      lastSavedAt: 1_700_001_840_000,
    });

    const loaded = await loadActiveSession(storage);
    expect(loaded).not.toBeNull();
    expect(loaded!.isActive).toBe(true);
    expect(loaded!.elapsedSec).toBe(1840);
    expect(loaded!.breadcrumbs.length).toBe(1);

    await clearActiveSession(storage);
    expect(await loadActiveSession(storage)).toBeNull();
  });

  it('computes Naismith estimated trail time and infers route type', () => {
    // 10km + 1100m D+ => 10/4.5 (2.22h) + 1100/550 (2.0h) = ~4.22h
    const hrs = computeNaismithTimeHours(10, 1100);
    expect(hrs).toBeGreaterThan(4.0);
    expect(hrs).toBeLessThan(4.5);

    const routeType = inferRouteType(lakeTobaRoute.points);
    expect(['Loop', 'Out & back', 'Point to point']).toContain(routeType);
  });
});
