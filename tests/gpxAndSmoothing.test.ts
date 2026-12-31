import { describe, expect, it } from 'vitest';
import { analyzeTrack, haversineDistance } from '../src/core/gpx/math';
import {
  exportCorosGpx,
  mergeRoutes,
  parseGpx,
  splitRouteAtDistance,
} from '../src/core/gpx/parser';
import {
  decodeRouteFromShareHash,
  encodeRouteToShareHash,
  exportBundleJson,
  importBundleJson,
} from '../src/core/bundle/shareBundle';
import type { TrackPoint } from '../src/types';

describe('GPX Smoothing & Elevation Accuracy', () => {
  it('computes accurate Haversine distance (~111.19 km per degree latitude)', () => {
    const d = haversineDistance(3.0, 101.5, 4.0, 101.5);
    expect(d).toBeGreaterThan(111_000);
    expect(d).toBeLessThan(111_400);
  });

  it('strips GPS jitter and outlier spikes to match true mountain D+ / D-', () => {
    // Construct a synthetic 10 km out-and-ridge profile at realistic 20m GPS sampling (500 pts):
    // True climb: 500m -> 1500m (+1000m) over 300 points (~3.33m/step)
    // True descent: 1500m -> 1000m (-500m) over 200 points (~-2.5m/step)
    const noisyPoints: TrackPoint[] = [];
    const baseLat = 2.6;
    const baseLon = 98.65;

    for (let i = 0; i <= 500; i++) {
      const trueEle =
        i <= 300 ? 500 + (i / 300) * 1000 : 1500 - ((i - 300) / 200) * 500;

      // Realistic oscillating GPS elevation jitter (+/- 3.8m)
      const jitter = (i % 2 === 0 ? 1 : -1) * 3.8 + Math.sin(i * 1.7) * 1.6;
      let ele = trueEle + jitter;

      // Inject 2 massive GPS satellite-drop elevation spikes
      if (i === 120) ele += 85;
      if (i === 380) ele -= 75;

      noisyPoints.push({
        lat: baseLat + i * 0.00018, // ~20m per step => ~10 km total
        lon: baseLon,
        ele,
      });
    }

    const result = analyzeTrack(noisyPoints);

    // Naive raw GPS sum is massively inflated by jitter + spikes
    expect(result.rawStats.elevationGainM).toBeGreaterThan(1500);

    // Outliers were detected & rejected
    expect(result.smoothedStats.outliersRejected).toBeGreaterThanOrEqual(2);

    // COROS-calibrated smoothed D+ should be tightly around true +1000m (within +/- 5%)
    expect(result.smoothedStats.elevationGainM).toBeGreaterThan(950);
    expect(result.smoothedStats.elevationGainM).toBeLessThan(1050);

    // Smoothed D- should be tightly around true 500m (within +/- 8%)
    expect(result.smoothedStats.elevationLossM).toBeGreaterThan(460);
    expect(result.smoothedStats.elevationLossM).toBeLessThan(540);
  });
});

describe('GPX Parser, COROS Export, Merge, Split & Share Bundles', () => {
  const sampleGpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Test">
  <wpt lat="3.2200" lon="101.8850">
    <ele>520</ele>
    <name>Kem Lolo Water</name>
    <desc>Reliable river refill</desc>
    <sym>Water</sym>
  </wpt>
  <trk>
    <name>Gunung Nuang Test</name>
    <trkseg>
      <trkpt lat="3.2100" lon="101.8800"><ele>250</ele></trkpt>
      <trkpt lat="3.2150" lon="101.8825"><ele>390</ele></trkpt>
      <trkpt lat="3.2200" lon="101.8850"><ele>520</ele></trkpt>
      <trkpt lat="3.2250" lon="101.8875"><ele>710</ele></trkpt>
      <trkpt lat="3.2300" lon="101.8900"><ele>920</ele></trkpt>
      <trkpt lat="3.2350" lon="101.8925"><ele>1150</ele></trkpt>
      <trkpt lat="3.2400" lon="101.8950"><ele>1420</ele></trkpt>
    </trkseg>
  </trk>
</gpx>`;

  it('parses GPX tracks and waypoints and exports valid COROS GPX', () => {
    const route = parseGpx(sampleGpx);
    expect(route.name).toBe('Gunung Nuang Test');
    expect(route.points.length).toBe(7);
    expect(route.waypoints.length).toBe(1);
    expect(route.waypoints[0].type).toBe('water');
    expect(route.smoothedStats.distanceKm).toBeGreaterThan(3);

    const exported = exportCorosGpx(route);
    expect(exported).toContain('<sym>Water</sym>');
    const reparsed = parseGpx(exported);
    expect(reparsed.points.length).toBe(7);
    expect(reparsed.waypoints.length).toBe(1);
  });

  it('splits and merges routes cleanly', () => {
    const route = parseGpx(sampleGpx);
    const midKm = route.smoothedStats.distanceKm / 2;
    const [leg1, leg2] = splitRouteAtDistance(route, midKm);

    expect(leg1.points.length).toBeGreaterThan(1);
    expect(leg2.points.length).toBeGreaterThan(1);
    expect(leg1.smoothedStats.distanceKm + leg2.smoothedStats.distanceKm).toBeCloseTo(
      route.smoothedStats.distanceKm,
      0
    );

    const merged = mergeRoutes([leg1, leg2], 'Re-merged Trail');
    expect(merged.name).toBe('Re-merged Trail');
    expect(merged.smoothedStats.distanceKm).toBeCloseTo(route.smoothedStats.distanceKm, 0);
  });

  it('roundtrips self-contained shareable bundles via JSON and URL hash', () => {
    const route = parseGpx(sampleGpx);
    route.notes.push({
      id: 'n1',
      author: 'Scout',
      createdAt: '2026-12-31T00:00:00.000Z',
      category: 'leeches',
      severity: 'caution',
      message: 'Heavy leeches after Kem Lolo',
    });

    const json = exportBundleJson(route);
    const fromJson = importBundleJson(json);
    expect(fromJson.notes.length).toBe(1);
    expect(fromJson.notes[0].message).toContain('leeches');

    const hash = encodeRouteToShareHash(route);
    expect(hash.startsWith('#bundle=')).toBe(true);
    const fromHash = decodeRouteFromShareHash(hash);
    expect(fromHash).not.toBeNull();
    expect(fromHash!.name).toBe(route.name);
    expect(fromHash!.waypoints.length).toBe(1);
    expect(fromHash!.notes.length).toBe(1);
  });
});
