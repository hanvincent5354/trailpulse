import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Compass,
  Navigation,
  Pause,
  Play,
  Smartphone,
  Square,
  Volume2,
} from 'lucide-react';
import type { TrailRoute } from '../types';
import {
  computeNaismithTimeHours,
  formatDurationRange,
  inferRouteType,
  type LiveNavigationState,
} from '../core/navigation/liveTracker';

interface PhoneNavHudProps {
  route: TrailRoute;
  isTracking: boolean;
  elapsedSec: number;
  navState: LiveNavigationState | null;
  hazardCount: number;
  onStartTracking: () => void;
  onPauseTracking: () => void;
  onStopTracking: () => void;
  onSimulateStep: (offCourse: boolean) => void;
}

function formatTimer(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const PhoneNavHud: React.FC<PhoneNavHudProps> = ({
  route,
  isTracking,
  elapsedSec,
  navState,
  hazardCount,
  onStartTracking,
  onPauseTracking,
  onStopTracking,
  onSimulateStep,
}) => {
  const [pocketMode, setPocketMode] = useState(false);

  const estHours = computeNaismithTimeHours(
    route.smoothedStats.distanceKm,
    route.smoothedStats.elevationGainM
  );
  const routeType = inferRouteType(route.points);
  const cautionCount =
    hazardCount + route.notes.filter((n) => n.severity !== 'info').length;

  // Full-screen OLED Pocket-Lock / Ultra Battery Saver HUD (Zero Smartwatch Needed)
  if (pocketMode && navState) {
    return (
      <div
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 90,
          background: '#000000',
          color: '#f8fafc',
          padding: '20px 18px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
        }}
      >
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontWeight: 800, fontSize: 13, color: '#94a3b8' }}>
              POCKET BATTERY-SAVER HUD · {route.name}
            </span>
            <span style={{ fontWeight: 800, fontSize: 15 }}>{formatTimer(elapsedSec)}</span>
          </div>

          {/* Giant On-Trail / Wrong-Turn Banner */}
          <div
            style={{
              marginTop: 18,
              padding: '20px 16px',
              borderRadius: 16,
              textAlign: 'center',
              background: navState.isOffCourse ? '#dc2626' : '#15803d',
              color: '#ffffff',
            }}
          >
            <div style={{ fontSize: 28, fontWeight: 900, letterSpacing: '0.02em' }}>
              {navState.isOffCourse
                ? `WRONG TURN · ${navState.offCourseDistanceM}m OFF`
                : 'ON TRAIL'}
            </div>
            <div style={{ fontSize: 14, marginTop: 4, opacity: 0.92 }}>
              {navState.isOffCourse
                ? 'Stop and return toward the green trail line'
                : `Within ${navState.offCourseDistanceM}m of route · Phone GPS active`}
            </div>
          </div>

          {/* Giant Readable Numbers for Sweaty Pocket Glances */}
          <div className="grid-2" style={{ marginTop: 18, gap: 14 }}>
            <div style={{ background: '#111827', padding: 16, borderRadius: 14 }}>
              <div style={{ fontSize: 12, color: '#94a3b8', fontWeight: 700 }}>REMAINING</div>
              <div style={{ fontSize: 34, fontWeight: 900 }}>{navState.remainingKm} km</div>
            </div>
            <div style={{ background: '#111827', padding: 16, borderRadius: 14 }}>
              <div style={{ fontSize: 12, color: '#94a3b8', fontWeight: 700 }}>CLIMB LEFT</div>
              <div style={{ fontSize: 34, fontWeight: 900, color: '#fb923c' }}>
                +{navState.dPlusRemainingM}m
              </div>
            </div>
            <div style={{ background: '#111827', padding: 16, borderRadius: 14 }}>
              <div style={{ fontSize: 12, color: '#94a3b8', fontWeight: 700 }}>CURRENT ELE</div>
              <div style={{ fontSize: 28, fontWeight: 900 }}>{navState.currentEleM ?? '--'}m</div>
            </div>
            <div style={{ background: '#111827', padding: 16, borderRadius: 14 }}>
              <div style={{ fontSize: 12, color: '#94a3b8', fontWeight: 700 }}>EST. TIME LEFT</div>
              <div style={{ fontSize: 28, fontWeight: 900 }}>
                {(navState.estimatedRemainingMinutes / 60).toFixed(1)} hr
              </div>
            </div>
          </div>

          {navState.nextWaypoint && (
            <div
              style={{
                marginTop: 14,
                background: '#111827',
                padding: 16,
                borderRadius: 14,
                border: '1.5px solid #334155',
              }}
            >
              <div style={{ fontSize: 12, color: '#38bdf8', fontWeight: 800 }}>
                NEXT {navState.nextWaypoint.waypoint.type.replace('_', ' ').toUpperCase()}
              </div>
              <div style={{ fontSize: 20, fontWeight: 800, marginTop: 2 }}>
                {navState.nextWaypoint.waypoint.name} — in {navState.nextWaypoint.distanceAheadKm} km
              </div>
            </div>
          )}
        </div>

        <button
          className="btn btn-secondary btn-block"
          style={{ minHeight: 56, fontSize: 16 }}
          onClick={() => setPocketMode(false)}
        >
          Exit Pocket HUD — Return to Topo Map
        </button>
      </div>
    );
  }

  return (
    <div
      style={{
        padding: '6px 14px 8px',
        flexShrink: 0,
      }}
    >
      {/* AllTrails-inspired 5-column glanceable stats + Caution badge */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
          marginBottom: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12 }}>
          <span>
            <strong>{route.smoothedStats.distanceKm} km</strong>
          </span>
          <span style={{ color: 'var(--safe)' }}>
            <strong>+{route.smoothedStats.elevationGainM}m</strong> / -{route.smoothedStats.elevationLossM}m
          </span>
          <span>
            Est. <strong>{formatDurationRange(estHours)}</strong>
          </span>
          <span className="pill">{routeType}</span>
          {cautionCount > 0 && (
            <span
              className="pill"
              style={{ borderColor: 'var(--warn)', color: 'var(--warn)' }}
            >
              <AlertTriangle size={12} /> Caution ({cautionCount})
            </span>
          )}
        </div>

        {/* Phone-Only Tracking Controls (No Smartwatch Required) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {!isTracking ? (
            <button className="btn btn-safe btn-sm" onClick={onStartTracking}>
              <Play size={14} /> Start Phone GPS
            </button>
          ) : (
            <>
              <button className="btn btn-warn btn-sm" onClick={onPauseTracking}>
                <Pause size={14} /> Pause
              </button>
              <button className="btn btn-secondary btn-sm" onClick={onStopTracking}>
                <Square size={14} /> Finish
              </button>
              <button
                className="btn btn-primary btn-sm"
                onClick={() => setPocketMode(true)}
                title="Ultra battery-saving OLED Pocket HUD"
              >
                <Smartphone size={14} /> Pocket HUD
              </button>
            </>
          )}
        </div>
      </div>

      {/* Live Phone Navigation Strip (when tracking or testing) */}
      {navState && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexWrap: 'wrap',
            padding: '8px 10px',
            borderRadius: 10,
            border: `2px solid ${navState.isOffCourse ? 'var(--danger)' : 'var(--safe)'}`,
            background: navState.isOffCourse
              ? 'rgba(220, 38, 38, 0.14)'
              : 'rgba(21, 128, 61, 0.10)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 13 }}>
            {navState.isOffCourse ? (
              <strong style={{ color: 'var(--danger)', display: 'flex', alignItems: 'center', gap: 4 }}>
                <Volume2 size={16} /> WRONG TURN ({navState.offCourseDistanceM}m off trail!)
              </strong>
            ) : (
              <strong style={{ color: 'var(--safe)', display: 'flex', alignItems: 'center', gap: 4 }}>
                <CheckCircle2 size={16} /> ON TRAIL
              </strong>
            )}
            <span>
              <Navigation size={12} /> <strong>{navState.remainingKm} km</strong> left
            </span>
            <span>
              <strong>+{navState.dPlusRemainingM}m</strong> D+ left
            </span>
            <span>
              <Compass size={12} /> {formatTimer(elapsedSec)}
            </span>
            {navState.nextWaypoint && (
              <span className="pill">
                Next: {navState.nextWaypoint.waypoint.name} ({navState.nextWaypoint.distanceAheadKm} km)
              </span>
            )}
          </div>

          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className="btn btn-secondary btn-sm"
              style={{ minHeight: 30, fontSize: 11, padding: '2px 8px' }}
              onClick={() => onSimulateStep(false)}
              title="Test phone GPS moving along trail"
            >
              Test Step
            </button>
            <button
              className="btn btn-danger btn-sm"
              style={{ minHeight: 30, fontSize: 11, padding: '2px 8px' }}
              onClick={() => onSimulateStep(true)}
              title="Test free wrong-turn vibration & audio alert"
            >
              Test Wrong Turn
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
