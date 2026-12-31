import React, { useMemo } from 'react';
import type { TrailRoute } from '../types';

interface RouteThumbnailProps {
  route: TrailRoute;
  height?: number;
}

/**
 * Renders a crisp, custom topographic contour & route vector preview card
 * so Discover trail cards look like a real outdoor app (Komoot / AllTrails)
 * even when 100% offline with zero external image requests.
 */
export const RouteThumbnail: React.FC<RouteThumbnailProps> = ({ route, height = 154 }) => {
  const { pathD, startPt, endPt, palette } = useMemo(() => {
    const pts = route.points;
    const isUltra = route.difficulty === 'ultra';
    const pal = isUltra
      ? { bg1: '#14332a', bg2: '#1f4d3f', contour: 'rgba(255,255,255,0.11)', line: '#30d158' }
      : { bg1: '#19372a', bg2: '#295742', contour: 'rgba(255,255,255,0.12)', line: '#4ade80' };

    if (pts.length < 2) {
      return { pathD: '', startPt: [40, 80], endPt: [260, 80], palette: pal };
    }

    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLon = Infinity;
    let maxLon = -Infinity;
    for (const p of pts) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lon < minLon) minLon = p.lon;
      if (p.lon > maxLon) maxLon = p.lon;
    }

    const spanLon = Math.max(0.002, maxLon - minLon);
    const spanLat = Math.max(0.002, maxLat - minLat);
    const w = 360;
    const h = 160;
    const padX = 36;
    const padY = 26;

    const project = (lat: number, lon: number): [number, number] => [
      padX + ((lon - minLon) / spanLon) * (w - padX * 2),
      h - padY - ((lat - minLat) / spanLat) * (h - padY * 2),
    ];

    const step = Math.max(1, Math.floor(pts.length / 80));
    const coords: string[] = [];
    for (let i = 0; i < pts.length; i += step) {
      const [x, y] = project(pts[i].lat, pts[i].lon);
      coords.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }
    const last = project(pts[pts.length - 1].lat, pts[pts.length - 1].lon);
    coords.push(`${last[0].toFixed(1)},${last[1].toFixed(1)}`);

    return {
      pathD: `M ${coords.join(' L ')}`,
      startPt: project(pts[0].lat, pts[0].lon),
      endPt: last,
      palette: pal,
    };
  }, [route]);

  return (
    <svg
      viewBox="0 0 360 160"
      preserveAspectRatio="xMidYMid slice"
      style={{ width: '100%', height, display: 'block' }}
    >
      <defs>
        <linearGradient id={`bg-${route.id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={palette.bg1} />
          <stop offset="100%" stopColor={palette.bg2} />
        </linearGradient>
      </defs>
      <rect width="360" height="160" fill={`url(#bg-${route.id})`} />
      {/* Topographic contour lines */}
      <g fill="none" stroke={palette.contour} strokeWidth="1.2">
        <path d="M -20 135 Q 80 95, 180 118 T 380 80" />
        <path d="M -20 105 Q 95 60, 195 88 T 380 50" />
        <path d="M -20 75 Q 110 25, 210 56 T 380 22" />
        <path d="M 40 165 Q 150 120, 260 142 T 390 112" />
        <ellipse cx="265" cy="48" rx="64" ry="26" />
        <ellipse cx="265" cy="48" rx="34" ry="14" />
      </g>
      {/* Route glow + crisp trail line */}
      {pathD && (
        <>
          <path d={pathD} fill="none" stroke="rgba(0,0,0,0.45)" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
          <path d={pathD} fill="none" stroke={palette.line} strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
      {/* Start & End Pins */}
      <circle cx={startPt[0]} cy={startPt[1]} r="5" fill="#ffffff" stroke="#0f172a" strokeWidth="2" />
      <circle cx={endPt[0]} cy={endPt[1]} r="5" fill={palette.line} stroke="#ffffff" strokeWidth="2" />
    </svg>
  );
};
