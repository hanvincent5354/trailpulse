import { describe, expect, it, vi } from 'vitest';
import {
  importOnlineTrailToRoute,
  parseOverpassTrails,
  type OverpassElement,
} from '../src/core/gpx/onlineSearch';
import {
  formatPostHikeDuration,
  suggestWatchdogHours,
} from '../src/components/PreStartSafetySheet';

describe('Online OSM Trail Search & DEM Enrichment', () => {
  it('filters tiny fragments, deduplicates names, and parses way + relation geometries', () => {
    const elements: OverpassElement[] = [
      // Tiny <300m fragment -> should be dropped
      {
        type: 'way',
        id: 1,
        tags: { name: 'Short Park Walk' },
        geometry: [
          { lat: 3.1200, lon: 101.6500 },
          { lat: 3.1203, lon: 101.6500 },
          { lat: 3.1206, lon: 101.6500 },
          { lat: 3.1209, lon: 101.6500 },
        ],
      },
      // Valid ~1.1 km hiking way
      {
        type: 'way',
        id: 2,
        tags: { name: 'Bukit Gasing Loop', surface: 'dirt' },
        geometry: [
          { lat: 3.1200, lon: 101.6500 },
          { lat: 3.1235, lon: 101.6510 },
          { lat: 3.1270, lon: 101.6520 },
          { lat: 3.1300, lon: 101.6530 },
        ],
      },
      // Duplicate name (case-insensitive) -> should be ignored
      {
        type: 'way',
        id: 3,
        tags: { name: 'bukit gasing loop' },
        geometry: [
          { lat: 3.1200, lon: 101.6500 },
          { lat: 3.1235, lon: 101.6510 },
          { lat: 3.1270, lon: 101.6520 },
          { lat: 3.1300, lon: 101.6530 },
        ],
      },
      // Valid ~2.2 km hiking relation spanning multiple members
      {
        type: 'relation',
        id: 4,
        tags: { name: 'Gunung Nuang Summit Trail', sac_scale: 'mountain_hiking' },
        members: [
          {
            type: 'way',
            geometry: [
              { lat: 3.2100, lon: 101.8800 },
              { lat: 3.2200, lon: 101.8820 },
            ],
          },
          {
            type: 'way',
            geometry: [
              { lat: 3.2200, lon: 101.8820 },
              { lat: 3.2300, lon: 101.8840 },
            ],
          },
        ],
      },
    ];

    const parsed = parseOverpassTrails(elements, 'Selangor, Malaysia');
    expect(parsed.length).toBe(2);
    // Sorted descending by distance
    expect(parsed[0].name).toBe('Gunung Nuang Summit Trail');
    expect(parsed[0].approxDistanceKm).toBeGreaterThan(2);
    expect(parsed[1].name).toBe('Bukit Gasing Loop');
    expect(parsed[1].approxDistanceKm).toBeGreaterThan(1);
    expect(parsed[1].surface).toBe('dirt');
  });

  it('enriches imported OSM candidate with Open-Meteo DEM elevations and offline manifest', async () => {
    const candidate = {
      id: 'osm-way-99',
      name: 'Broga Hill Ridge',
      region: 'Semenyih, Malaysia',
      source: 'osm-overpass' as const,
      approxDistanceKm: 1.8,
      points: [
        { lat: 2.936, lon: 101.901 },
        { lat: 2.940, lon: 101.904 },
        { lat: 2.944, lon: 101.907 },
        { lat: 2.948, lon: 101.910 },
        { lat: 2.952, lon: 101.913 },
      ],
      surface: 'dirt',
    };

    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ elevation: [120, 210, 315, 390, 410] }), { status: 200 })
    );

    const route = await importOnlineTrailToRoute(candidate, mockFetch);
    expect(route.name).toBe('Broga Hill Ridge');
    expect(route.points.length).toBe(5);
    expect(route.smoothedStats.elevationGainM).toBeGreaterThan(250);
    expect(route.offlineManifest.estimatedTiles).toBeGreaterThan(0);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(String(mockFetch.mock.calls[0][0])).toContain('api.open-meteo.com/v1/elevation');
  });
});

describe('Pre-Start Watchdog ETA & Post-Hike Summary Helpers', () => {
  it('suggests sensible watchdog duration rounded to 0.5h (min 1h)', () => {
    // Short flat walk (1.5 km, 20m gain) -> min 1h
    expect(suggestWatchdogHours(1.5, 20)).toBe(1);
    // Tough day hike (12 km, 1100m gain => 2.67 + 2.0 = 4.67h -> 5h)
    expect(suggestWatchdogHours(12, 1100)).toBe(5);
    // Lake Toba 60K ultra (60 km, 2800m gain => 13.33 + 5.09 = 18.42h -> 18.5h)
    expect(suggestWatchdogHours(60, 2800)).toBe(18.5);
  });

  it('formats post-hike elapsed duration cleanly', () => {
    expect(formatPostHikeDuration(1800)).toBe('30m');
    expect(formatPostHikeDuration(5400)).toBe('1h 30m');
    expect(formatPostHikeDuration(12900)).toBe('3h 35m');
  });
});
