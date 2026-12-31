import type { TrackPoint, TrailRoute } from '../../types';
import { analyzeTrack, computeOfflineManifest, projectWaypointDistanceKm } from './math';

/**
 * Generates a realistic synthetic mountain trail along anchor coordinates
 * with micro-elevation undulation so the app is immediately rich on first launch.
 */
function interpolateAnchors(
  anchors: Array<{ lat: number; lon: number; ele: number }>,
  stepsPerLeg = 18
): TrackPoint[] {
  const pts: TrackPoint[] = [];
  for (let i = 0; i < anchors.length - 1; i++) {
    const a = anchors[i];
    const b = anchors[i + 1];
    for (let s = 0; s < stepsPerLeg; s++) {
      const t = s / stepsPerLeg;
      // Add subtle realistic trail switchback & GPS elevation jitter (~2m)
      const jitter = Math.sin((i * stepsPerLeg + s) * 1.9) * 2.1;
      pts.push({
        lat: a.lat + (b.lat - a.lat) * t + Math.sin(t * Math.PI) * 0.0006,
        lon: a.lon + (b.lon - a.lon) * t + Math.cos(t * Math.PI) * 0.0004,
        ele: a.ele + (b.ele - a.ele) * t + jitter,
      });
    }
  }
  const last = anchors[anchors.length - 1];
  pts.push({ lat: last.lat, lon: last.lon, ele: last.ele });
  return pts;
}

export function createSampleRoutes(): TrailRoute[] {
  // 1. Lake Toba 60K — Samosir & Pusuk Buhit Ridge Section (North Sumatra)
  const tobaAnchors = [
    { lat: 2.6125, lon: 98.6885, ele: 915 }, // Pangururan Start (Lake level)
    { lat: 2.6085, lon: 98.6740, ele: 1180 }, // Lower Pine Ridge
    { lat: 2.6012, lon: 98.6595, ele: 1520 }, // Limbong Saddle (AS1)
    { lat: 2.6048, lon: 98.6472, ele: 1982 }, // Pusuk Buhit Summit
    { lat: 2.5920, lon: 98.6410, ele: 1640 }, // Caldera Rim Traverse
    { lat: 2.5785, lon: 98.6525, ele: 1390 }, // Sianjur Mula-Mula Creek (Water)
    { lat: 2.5690, lon: 98.6710, ele: 1485 }, // Tele Ridge Overlook (AS2 / Bailout)
    { lat: 2.5840, lon: 98.6890, ele: 1120 }, // Forest Switchbacks
    { lat: 2.6020, lon: 98.6935, ele: 930 }, // Lakeside Finish Approach
  ];
  const tobaRaw = interpolateAnchors(tobaAnchors, 22);
  const tobaAnalyzed = analyzeTrack(tobaRaw);

  const tobaWaypoints = [
    {
      id: 'toba-w1',
      name: 'AS1 — Limbong Saddle',
      lat: 2.6012,
      lon: 98.6595,
      ele: 1520,
      type: 'aid_station' as const,
      notes: 'Isotonic, bananas, hot soup. Cutoff 11:30.',
    },
    {
      id: 'toba-w2',
      name: 'Pusuk Buhit Summit',
      lat: 2.6048,
      lon: 98.6472,
      ele: 1982,
      type: 'peak' as const,
      notes: 'Exposed volcanic ridge — strong gusts & afternoon lightning risk.',
    },
    {
      id: 'toba-w3',
      name: 'Sianjur Spring Water',
      lat: 2.5785,
      lon: 98.6525,
      ele: 1390,
      type: 'water' as const,
      notes: 'Reliable mountain stream; filter recommended.',
    },
    {
      id: 'toba-w4',
      name: 'AS2 / Bailout — Tele Road',
      lat: 2.5690,
      lon: 98.6710,
      ele: 1485,
      type: 'bailout' as const,
      notes: 'Paved road access for sweep vehicle / DNF extraction.',
    },
  ].map((w) => ({
    ...w,
    distanceKm: projectWaypointDistanceKm(w.lat, w.lon, tobaAnalyzed.points),
  }));

  const lakeTobaRoute: TrailRoute = {
    id: 'sample-lake-toba-ridge',
    name: 'Lake Toba Ultra — Pusuk Buhit Ridge Loop',
    description:
      'Caldera rim & volcanic ridge training loop modeled on Lake Toba ultra terrain. Exposed climbs, steep clay descents, and zero-signal valleys.',
    region: 'North Sumatra, Indonesia',
    difficulty: 'ultra',
    surface: 'Volcanic singletrack, clay switchbacks, grassy ridge',
    createdAt: new Date().toISOString(),
    points: tobaAnalyzed.points,
    waypoints: tobaWaypoints,
    notes: [
      {
        id: 'note-t1',
        author: 'Race Recon',
        createdAt: new Date(Date.now() - 3600 * 1000 * 18).toISOString(),
        category: 'mud',
        severity: 'caution',
        message: 'Km 11–14 clay descent is extremely slick after afternoon rain. Poles recommended.',
        distanceKm: 12.5,
      },
      {
        id: 'note-t2',
        author: 'Trail Sweep',
        createdAt: new Date(Date.now() - 3600 * 1000 * 6).toISOString(),
        category: 'water',
        severity: 'info',
        message: 'Sianjur stream flowing strong; 1.5L carry sufficient between AS1 and AS2.',
        distanceKm: 15.2,
      },
    ],
    photos: [
      {
        id: 'ph-t1',
        caption: 'Pusuk Buhit exposed ridgeline junction',
        lat: 2.6048,
        lon: 98.6472,
        takenAt: new Date(Date.now() - 86400000 * 2).toISOString(),
        distanceKm: 8.6,
      },
    ],
    rawStats: tobaAnalyzed.rawStats,
    smoothedStats: tobaAnalyzed.smoothedStats,
    smoothingOptions: tobaAnalyzed.appliedOptions,
    offlineManifest: computeOfflineManifest(tobaAnalyzed.points),
  };

  // 2. Gunung Nuang via Pangsoon (Hulu Langat, Selangor, Malaysia)
  const nuangAnchors = [
    { lat: 3.2145, lon: 101.8832, ele: 240 }, // Pangsoon Trailhead
    { lat: 3.2255, lon: 101.8870, ele: 460 }, // Never-Ending Bamboo Road
    { lat: 3.2375, lon: 101.8915, ele: 625 }, // Kem Lolo (River Crossing / Water)
    { lat: 3.2495, lon: 101.8950, ele: 1040 }, // Kem Pacat (Shelter)
    { lat: 3.2580, lon: 101.8980, ele: 1345 }, // Pengasih False Peak
    { lat: 3.2665, lon: 101.9005, ele: 1493 }, // Gunung Nuang Summit
  ];
  const nuangRaw = interpolateAnchors(nuangAnchors, 16);
  const nuangAnalyzed = analyzeTrack(nuangRaw);

  const nuangWaypoints = [
    {
      id: 'nuang-w1',
      name: 'Kem Lolo — River Crossing',
      lat: 3.2375,
      lon: 101.8915,
      ele: 625,
      type: 'water' as const,
      notes: 'Last reliable river refill before steep jungle ascent.',
    },
    {
      id: 'nuang-w2',
      name: 'Kem Pacat',
      lat: 3.2495,
      lon: 101.8950,
      ele: 1040,
      type: 'shelter' as const,
      notes: 'Heavy leech zone after rain. Good regroup point.',
    },
    {
      id: 'nuang-w3',
      name: 'Gunung Nuang Summit (1,493m)',
      lat: 3.2665,
      lon: 101.9005,
      ele: 1493,
      type: 'peak' as const,
      notes: 'Intermittent 4G signal on Pahang side of summit.',
    },
  ].map((w) => ({
    ...w,
    distanceKm: projectWaypointDistanceKm(w.lat, w.lon, nuangAnalyzed.points),
  }));

  const nuangRoute: TrailRoute = {
    id: 'sample-gunung-nuang',
    name: 'Gunung Nuang via Pangsoon (Malaysia)',
    description:
      'Classic Titiwangsa jungle ultra-training climb. Bamboo logging track, river crossings, steep rooty jungle ascent, zero cell coverage.',
    region: 'Selangor, Malaysia',
    difficulty: 'hard',
    surface: 'Laterite track, wet jungle roots, mud',
    createdAt: new Date().toISOString(),
    points: nuangAnalyzed.points,
    waypoints: nuangWaypoints,
    notes: [
      {
        id: 'note-n1',
        author: 'MYULTRA Crew',
        createdAt: new Date(Date.now() - 3600 * 1000 * 12).toISOString(),
        category: 'leeches',
        severity: 'caution',
        message: 'Active tiger leeches between Kem Lolo and Kem Pacat. Bring salt/leech socks.',
        distanceKm: 5.2,
      },
    ],
    photos: [],
    rawStats: nuangAnalyzed.rawStats,
    smoothedStats: nuangAnalyzed.smoothedStats,
    smoothingOptions: nuangAnalyzed.appliedOptions,
    offlineManifest: computeOfflineManifest(nuangAnalyzed.points),
  };

  return [lakeTobaRoute, nuangRoute];
}
