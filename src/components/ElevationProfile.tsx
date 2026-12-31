import React, { useMemo, useState } from 'react';
import { Activity, Mountain } from 'lucide-react';
import type { TrackPoint, TrailRoute } from '../types';
import { crossCheckElevationWithDEM } from '../core/gpx/math';

interface ElevationProfileProps {
  route: TrailRoute;
  onHoverPoint: (pt: TrackPoint | null) => void;
}

export const ElevationProfile: React.FC<ElevationProfileProps> = ({ route, onHoverPoint }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [demResult, setDemResult] = useState<string | null>(null);
  const [checkingDem, setCheckingDem] = useState(false);

  const width = 600;
  const height = 104;
  const padX = 8;
  const padY = 12;

  const { smoothPath, rawPath, minE, maxE, totalDistM } = useMemo(() => {
    const pts = route.points;
    if (pts.length < 2) {
      return { smoothPath: '', rawPath: '', minE: 0, maxE: 100, totalDistM: 1 };
    }
    const maxDist = Math.max(1, pts[pts.length - 1].distM ?? 1);
    let minVal = Infinity;
    let maxVal = -Infinity;
    for (const p of pts) {
      const e = p.smoothEle ?? p.ele;
      if (e < minVal) minVal = e;
      if (e > maxVal) maxVal = e;
    }
    const span = Math.max(20, maxVal - minVal);
    const toX = (d: number) => padX + (d / maxDist) * (width - padX * 2);
    const toY = (e: number) => height - padY - ((e - minVal) / span) * (height - padY * 2);

    const smoothCoords = pts.map((p) => `${toX(p.distM ?? 0).toFixed(1)},${toY(p.smoothEle ?? p.ele).toFixed(1)}`);
    const rawCoords = pts.map((p) => `${toX(p.distM ?? 0).toFixed(1)},${toY(p.ele).toFixed(1)}`);

    const areaPath = `M ${smoothCoords[0]} L ${smoothCoords.join(' L ')} L ${toX(maxDist).toFixed(1)},${height - padY} L ${padX},${height - padY} Z`;

    return {
      smoothPath: areaPath,
      rawPath: `M ${rawCoords.join(' L ')}`,
      minE: minVal,
      maxE: maxVal,
      totalDistM: maxDist,
    };
  }, [route.points]);

  const handlePointer = (clientX: number, rect: DOMRect) => {
    if (route.points.length < 2) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const targetDist = ratio * totalDistM;
    let closest = 0;
    let best = Infinity;
    for (let i = 0; i < route.points.length; i++) {
      const diff = Math.abs((route.points[i].distM ?? 0) - targetDist);
      if (diff < best) {
        best = diff;
        closest = i;
      }
    }
    setHoverIdx(closest);
    onHoverPoint(route.points[closest]);
  };

  const activePt = hoverIdx !== null ? route.points[hoverIdx] : null;
  const noiseSavedPct =
    route.rawStats.elevationGainM > 0
      ? Math.round(
          ((route.rawStats.elevationGainM - route.smoothedStats.elevationGainM) /
            route.rawStats.elevationGainM) *
            100
        )
      : 0;

  const runDemCheck = async () => {
    setCheckingDem(true);
    try {
      const res = await crossCheckElevationWithDEM(route.points);
      setDemResult(
        `DEM bias: ${res.meanBiasM > 0 ? '+' : ''}${res.meanBiasM}m (max Δ ${res.maxDiffM}m across ${res.sampledCount} pts)`
      );
    } catch {
      setDemResult('DEM cross-check requires internet (cached stats unaffected).');
    } finally {
      setCheckingDem(false);
    }
  };

  return (
    <div className="elevation-drawer">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          marginBottom: 6,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className="pill" style={{ borderColor: 'var(--safe)', color: 'var(--safe)' }}>
            <Mountain size={13} />
            Smoothed D+: +{route.smoothedStats.elevationGainM}m / -{route.smoothedStats.elevationLossM}m
          </span>
          <span className="pill" title="What uncalibrated GPS / AllTrails-style raw sums report">
            Raw GPS: +{route.rawStats.elevationGainM}m
            {noiseSavedPct > 0 ? ` (${noiseSavedPct}% jitter removed)` : ''}
          </span>
          {activePt && (
            <span className="pill" style={{ background: 'var(--accent)', color: 'var(--accent-contrast)' }}>
              Km {((activePt.distM ?? 0) / 1000).toFixed(2)} · {Math.round(activePt.smoothEle ?? activePt.ele)}m ·{' '}
              {(activePt.gradePct ?? 0) > 0 ? '+' : ''}
              {activePt.gradePct ?? 0}%
            </span>
          )}
        </div>
        <button className="btn btn-secondary btn-sm" onClick={runDemCheck} disabled={checkingDem}>
          <Activity size={14} />
          {checkingDem ? 'Checking DEM...' : 'DEM Cross-Check'}
        </button>
      </div>

      {demResult && (
        <div className="muted" style={{ marginBottom: 4, fontSize: 12 }}>
          {demResult}
        </div>
      )}

      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: '100%', height: 92, display: 'block', touchAction: 'none', cursor: 'crosshair' }}
        onMouseMove={(e) => handlePointer(e.clientX, e.currentTarget.getBoundingClientRect())}
        onTouchMove={(e) => {
          if (e.touches[0]) handlePointer(e.touches[0].clientX, e.currentTarget.getBoundingClientRect());
        }}
        onMouseLeave={() => {
          setHoverIdx(null);
          onHoverPoint(null);
        }}
      >
        {/* Raw GPS elevation ghost line */}
        <path d={rawPath} fill="none" stroke="var(--text-muted)" strokeWidth="1" strokeDasharray="3,3" opacity="0.45" />
        {/* Smoothed COROS-calibrated elevation fill */}
        <path d={smoothPath} fill="var(--accent)" fillOpacity="0.22" stroke="var(--accent)" strokeWidth="2.5" />

        {/* Active hover hairline */}
        {activePt && (
          <line
            x1={padX + ((activePt.distM ?? 0) / totalDistM) * (width - padX * 2)}
            x2={padX + ((activePt.distM ?? 0) / totalDistM) * (width - padX * 2)}
            y1={padY}
            y2={height - padY}
            stroke="var(--text)"
            strokeWidth="1.5"
            strokeDasharray="2,2"
          />
        )}

        {/* Min / Max labels */}
        <text x={padX + 4} y={padY + 8} fontSize="10" fontWeight="700" fill="var(--text-muted)">
          {Math.round(maxE)}m
        </text>
        <text x={padX + 4} y={height - padY - 3} fontSize="10" fontWeight="700" fill="var(--text-muted)">
          {Math.round(minE)}m
        </text>
      </svg>
    </div>
  );
};
