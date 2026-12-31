import React, { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  AlertOctagon,
  AlertTriangle,
  BatteryCharging,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Compass,
  Layers,
  LocateFixed,
  Maximize2,
  MessageCircle,
  Moon,
  MoreHorizontal,
  Mountain,
  Navigation,
  Pause,
  Play,
  ShieldAlert,
  Smartphone,
  Square,
  Sun,
} from 'lucide-react';
import type { SafetyStatusType, TrackPoint, TrailRoute, WaypointType } from '../types';
import {
  buildOutdoorMapStyle,
  registerOfflineProtocols,
  type BaseLayerMode,
} from '../core/map/offlineTiles';
import {
  computeNaismithTimeHours,
  formatDurationRange,
  type LiveNavigationState,
  type RecordedBreadcrumb,
} from '../core/navigation/liveTracker';
import { ElevationProfile } from './ElevationProfile';
import { ModalSheet } from './ModalSheet';

interface NavigateScreenProps {
  routes: TrailRoute[];
  route: TrailRoute;
  isOnline: boolean;
  theme: 'daylight' | 'night';
  batterySaver: boolean;
  pmtilesUrl: string;
  isTracking: boolean;
  elapsedSec: number;
  breadcrumbs: RecordedBreadcrumb[];
  navState: LiveNavigationState | null;
  onSelectRoute: (id: string) => void;
  onToggleTheme: () => void;
  onToggleBatterySaver: () => void;
  onRequestStart: () => void;
  onPauseTracking: () => void;
  onRequestEnd: () => void;
  onQuickSafetyAction: (
    type: SafetyStatusType,
    delayMinutes?: number,
    viaWhatsApp?: boolean
  ) => Promise<void>;
  onSimulateStep: (offCourse: boolean) => void;
}

const WPT_COLOR: Record<WaypointType, string> = {
  aid_station: '#1f8a4c',
  water: '#007aff',
  checkpoint: '#5856d6',
  bailout: '#ff3b30',
  shelter: '#c96a00',
  peak: '#1c1c1e',
  junction: '#636366',
  hazard: '#ff9500',
};

const WPT_CODE: Record<WaypointType, string> = {
  aid_station: 'AS',
  water: 'H2O',
  checkpoint: 'CP',
  bailout: 'EXIT',
  shelter: 'CAMP',
  peak: 'PEAK',
  junction: 'JCT',
  hazard: 'WARN',
};

function fmtTimer(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const NavigateScreen: React.FC<NavigateScreenProps> = ({
  routes,
  route,
  isOnline,
  theme,
  batterySaver,
  pmtilesUrl,
  isTracking,
  elapsedSec,
  breadcrumbs,
  navState,
  onSelectRoute,
  onToggleTheme,
  onToggleBatterySaver,
  onRequestStart,
  onPauseTracking,
  onRequestEnd,
  onQuickSafetyAction,
  onSimulateStep,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const hoverMarkerRef = useRef<maplibregl.Marker | null>(null);
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const flyTimerRef = useRef<number | null>(null);

  const [baseLayer, setBaseLayer] = useState<BaseLayerMode>('opentopomap');
  const [slopeMode, setSlopeMode] = useState(false);
  const [flythrough, setFlythrough] = useState(false);
  const [hoveredPoint, setHoveredPoint] = useState<TrackPoint | null>(null);
  const [sheetDetent, setSheetDetent] = useState<'peek' | 'half' | 'expanded'>('peek');
  const [layersOpen, setLayersOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [simMenuOpen, setSimMenuOpen] = useState(false);
  const [quickSosOpen, setQuickSosOpen] = useState(false);
  const [pocketMode, setPocketMode] = useState(false);
  const dragStartY = useRef<number | null>(null);

  // Initialize MapLibre once
  useEffect(() => {
    if (!containerRef.current) return;
    registerOfflineProtocols();

    const first = route.points[0] ?? { lat: 2.6048, lon: 98.6472 };
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: buildOutdoorMapStyle(baseLayer, theme, pmtilesUrl || undefined),
      center: [first.lon, first.lat],
      zoom: 13,
      attributionControl: { compact: true },
      pitchWithRotate: !batterySaver,
    });
    mapRef.current = map;

    return () => {
      markersRef.current.forEach((m) => m.remove());
      hoverMarkerRef.current?.remove();
      userMarkerRef.current?.remove();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    mapRef.current?.setStyle(buildOutdoorMapStyle(baseLayer, theme, pmtilesUrl || undefined));
  }, [baseLayer, theme, pmtilesUrl]);

  // Draw Route + Slope Overlay + Breadcrumbs + Waypoints
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const render = () => {
      const coords = route.points.map((p) => [p.lon, p.lat]);
      const routeGeo: GeoJSON.Feature<GeoJSON.LineString> = {
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: coords },
      };

      if (map.getSource('active-route')) {
        (map.getSource('active-route') as maplibregl.GeoJSONSource).setData(routeGeo);
      } else {
        map.addSource('active-route', { type: 'geojson', data: routeGeo });
        map.addLayer({
          id: 'active-route-casing',
          type: 'line',
          source: 'active-route',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: { 'line-color': theme === 'night' ? '#000000' : '#ffffff', 'line-width': 8, 'line-opacity': 0.9 },
        });
        map.addLayer({
          id: 'active-route-solid',
          type: 'line',
          source: 'active-route',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: { 'line-color': theme === 'night' ? '#30d158' : '#1f8a4c', 'line-width': 5 },
        });
        map.addLayer({
          id: 'active-route-dots',
          type: 'line',
          source: 'active-route',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: { 'line-color': '#ffffff', 'line-width': 2, 'line-dasharray': [1.5, 3.2] },
        });
      }

      // Slope steepness overlay
      const slopeFeatures: GeoJSON.Feature<GeoJSON.LineString>[] = [];
      for (let i = 1; i < route.points.length; i++) {
        const a = route.points[i - 1];
        const b = route.points[i];
        const g = Math.abs(b.gradePct ?? 0);
        slopeFeatures.push({
          type: 'Feature',
          properties: { color: g >= 15 ? '#ff3b30' : g >= 8 ? '#ff9500' : '#1f8a4c' },
          geometry: { type: 'LineString', coordinates: [[a.lon, a.lat], [b.lon, b.lat]] },
        });
      }
      const slopeCol: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: slopeFeatures };
      if (map.getSource('slope-grade')) {
        (map.getSource('slope-grade') as maplibregl.GeoJSONSource).setData(slopeCol);
      } else {
        map.addSource('slope-grade', { type: 'geojson', data: slopeCol });
        map.addLayer({
          id: 'slope-grade-line',
          type: 'line',
          source: 'slope-grade',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: { 'line-color': ['get', 'color'], 'line-width': 5.5 },
        });
      }
      if (map.getLayer('slope-grade-line')) {
        map.setLayoutProperty('slope-grade-line', 'visibility', slopeMode ? 'visible' : 'none');
      }

      // Breadcrumbs
      const crumbGeo: GeoJSON.Feature<GeoJSON.LineString> = {
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: breadcrumbs.map((b) => [b.lon, b.lat]) },
      };
      if (map.getSource('crumbs')) {
        (map.getSource('crumbs') as maplibregl.GeoJSONSource).setData(crumbGeo);
      } else {
        map.addSource('crumbs', { type: 'geojson', data: crumbGeo });
        map.addLayer({
          id: 'crumbs-line',
          type: 'line',
          source: 'crumbs',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: { 'line-color': '#007aff', 'line-width': 4 },
        });
      }

      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];

      if (route.points.length > 0) {
        const startEl = document.createElement('div');
        startEl.style.cssText = `
          width:18px;height:18px;border-radius:50%;
          background:linear-gradient(90deg,#1f8a4c 50%,#000 50%);
          border:2.5px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.4);
        `;
        markersRef.current.push(
          new maplibregl.Marker({ element: startEl })
            .setLngLat([route.points[0].lon, route.points[0].lat])
            .addTo(map)
        );
      }

      for (const w of route.waypoints) {
        const el = document.createElement('div');
        el.style.cssText = `
          background:${WPT_COLOR[w.type]};color:#fff;font-weight:700;font-size:10px;
          padding:3px 7px;border-radius:999px;border:2px solid #fff;
          box-shadow:0 2px 6px rgba(0,0,0,0.35);cursor:pointer;
        `;
        el.textContent = WPT_CODE[w.type];
        markersRef.current.push(
          new maplibregl.Marker({ element: el })
            .setLngLat([w.lon, w.lat])
            .setPopup(
              new maplibregl.Popup({ offset: 14 }).setHTML(
                `<div style="color:#000;font-family:-apple-system,sans-serif;max-width:200px;">
                  <strong>${w.name}</strong><div style="font-size:12px;color:#555;margin-top:2px;">Km ${(w.distanceKm ?? 0).toFixed(1)}</div>
                  ${w.notes ? `<div style="font-size:12px;margin-top:4px;">${w.notes}</div>` : ''}
                </div>`
              )
            )
            .addTo(map)
        );
      }

      if (coords.length >= 2 && !isTracking) {
        const bounds = new maplibregl.LngLatBounds(coords[0] as [number, number], coords[0] as [number, number]);
        for (const c of coords) bounds.extend(c as [number, number]);
        map.fitBounds(bounds, { padding: { top: 80, bottom: 200, left: 36, right: 64 }, duration: batterySaver ? 0 : 400 });
      }
    };

    if (map.isStyleLoaded()) render();
    else map.once('style.load', render);
  }, [route, theme, batterySaver, baseLayer, breadcrumbs, slopeMode, isTracking]);

  // Hover point marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!hoveredPoint) {
      hoverMarkerRef.current?.remove();
      hoverMarkerRef.current = null;
      return;
    }
    if (!hoverMarkerRef.current) {
      const dot = document.createElement('div');
      dot.style.cssText = 'width:14px;height:14px;border-radius:50%;background:#007aff;border:3px solid #fff;box-shadow:0 0 0 2px rgba(0,0,0,0.4);';
      hoverMarkerRef.current = new maplibregl.Marker({ element: dot }).setLngLat([hoveredPoint.lon, hoveredPoint.lat]).addTo(map);
    } else {
      hoverMarkerRef.current.setLngLat([hoveredPoint.lon, hoveredPoint.lat]);
    }
  }, [hoveredPoint]);

  // Flythrough preview
  useEffect(() => {
    if (!flythrough) {
      if (flyTimerRef.current !== null) window.clearInterval(flyTimerRef.current);
      flyTimerRef.current = null;
      return;
    }
    const map = mapRef.current;
    if (!map || route.points.length < 2) return;
    let i = 0;
    const step = Math.max(1, Math.floor(route.points.length / 40));
    flyTimerRef.current = window.setInterval(() => {
      if (i >= route.points.length) {
        setFlythrough(false);
        return;
      }
      map.easeTo({ center: [route.points[i].lon, route.points[i].lat], zoom: 14.5, duration: 280 });
      i += step;
    }, 300);
    return () => {
      if (flyTimerRef.current !== null) window.clearInterval(flyTimerRef.current);
    };
  }, [flythrough, route.points]);

  const fitRoute = () => {
    const map = mapRef.current;
    if (!map || route.points.length < 2) return;
    const b = new maplibregl.LngLatBounds([route.points[0].lon, route.points[0].lat], [route.points[0].lon, route.points[0].lat]);
    for (const p of route.points) b.extend([p.lon, p.lat]);
    map.fitBounds(b, { padding: { top: 80, bottom: 200, left: 36, right: 64 }, duration: 400 });
  };

  const locateMe = () => {
    if (!navigator.geolocation || !mapRef.current) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lngLat: [number, number] = [pos.coords.longitude, pos.coords.latitude];
        if (!userMarkerRef.current && mapRef.current) {
          const el = document.createElement('div');
          el.style.cssText = 'width:16px;height:16px;border-radius:50%;background:#007aff;border:3px solid #fff;box-shadow:0 0 0 5px rgba(0,122,255,0.3);';
          userMarkerRef.current = new maplibregl.Marker({ element: el }).setLngLat(lngLat).addTo(mapRef.current);
        } else {
          userMarkerRef.current?.setLngLat(lngLat);
        }
        mapRef.current?.flyTo({ center: lngLat, zoom: 15, duration: 450 });
      },
      () => {},
      { enableHighAccuracy: true, timeout: 6000 }
    );
  };

  const cycleDetent = () => {
    setSheetDetent((d) => (d === 'peek' ? 'half' : d === 'half' ? 'expanded' : 'peek'));
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    dragStartY.current = e.touches[0].clientY;
  };
  const handleTouchEnd = (e: React.TouchEvent) => {
    if (dragStartY.current === null) return;
    const dy = e.changedTouches[0].clientY - dragStartY.current;
    dragStartY.current = null;
    if (dy < -36) setSheetDetent((d) => (d === 'peek' ? 'half' : 'expanded'));
    else if (dy > 36) setSheetDetent((d) => (d === 'expanded' ? 'half' : 'peek'));
  };

  const sheetHeight = isTracking
    ? '172px'
    : sheetDetent === 'peek'
      ? '138px'
      : sheetDetent === 'half'
        ? '44dvh'
        : '74dvh';

  const estTime = formatDurationRange(
    computeNaismithTimeHours(route.smoothedStats.distanceKm, route.smoothedStats.elevationGainM)
  );

  // Full-Screen OLED Pocket Battery-Saver HUD
  if (pocketMode && navState) {
    return (
      <div
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 95,
          background: '#000000',
          color: '#ffffff',
          padding: 'max(22px, env(safe-area-inset-top)) 20px max(24px, env(safe-area-inset-bottom))',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
        }}
      >
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', color: '#8e8e93', fontSize: 13, fontWeight: 600 }}>
            <span>POCKET OLED HUD</span>
            <span className="tabular">{fmtTimer(elapsedSec)}</span>
          </div>

          <div
            style={{
              marginTop: 18,
              padding: '22px 16px',
              borderRadius: 20,
              textAlign: 'center',
              background: navState.isOffCourse ? '#ff3b30' : '#1f8a4c',
            }}
          >
            <div style={{ fontSize: 28, fontWeight: 800, letterSpacing: '-0.02em' }}>
              {navState.isOffCourse ? `WRONG TURN · ${navState.offCourseDistanceM}m` : 'ON TRAIL'}
            </div>
            <div style={{ fontSize: 14, opacity: 0.9, marginTop: 4 }}>
              {navState.isOffCourse ? 'Return to the green trail line' : route.name}
            </div>
          </div>

          <div className="grid-2" style={{ marginTop: 16, gap: 12 }}>
            <div style={{ background: '#1c1c1e', padding: 18, borderRadius: 18 }}>
              <div style={{ fontSize: 12, color: '#8e8e93', fontWeight: 600 }}>REMAINING</div>
              <div className="tabular" style={{ fontSize: 34, fontWeight: 800, marginTop: 4 }}>
                {navState.remainingKm} km
              </div>
            </div>
            <div style={{ background: '#1c1c1e', padding: 18, borderRadius: 18 }}>
              <div style={{ fontSize: 12, color: '#8e8e93', fontWeight: 600 }}>CLIMB LEFT</div>
              <div className="tabular" style={{ fontSize: 34, fontWeight: 800, color: '#ff9f0a', marginTop: 4 }}>
                +{navState.dPlusRemainingM}m
              </div>
            </div>
          </div>

          {navState.nextWaypoint && (
            <div style={{ marginTop: 12, background: '#1c1c1e', padding: 18, borderRadius: 18 }}>
              <div style={{ fontSize: 12, color: '#64d2ff', fontWeight: 700 }}>
                NEXT {navState.nextWaypoint.waypoint.type.replace('_', ' ').toUpperCase()}
              </div>
              <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
                {navState.nextWaypoint.waypoint.name} · {navState.nextWaypoint.distanceAheadKm} km
              </div>
            </div>
          )}
        </div>

        <button className="btn btn-secondary btn-block" style={{ minHeight: 56 }} onClick={() => setPocketMode(false)}>
          Return to Map
        </button>
      </div>
    );
  }

  return (
    <div className="map-fullscreen">
      <div ref={containerRef} className="map-canvas" />

      {/* Top Floating Chrome: Active Nav Banner OR Apple Maps Route Pill */}
      {isTracking && navState ? (
        <div className={`nav-banner ${navState.isOffCourse ? 'off-course' : 'on-trail'}`}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {navState.isOffCourse ? <AlertTriangle size={24} /> : <CheckCircle2 size={24} />}
            <div>
              <div style={{ fontWeight: 800, fontSize: 16, letterSpacing: '-0.02em' }}>
                {navState.isOffCourse ? `Wrong Turn · ${navState.offCourseDistanceM}m Off` : 'On Trail'}
              </div>
              <div style={{ fontSize: 13, opacity: 0.9 }}>
                {navState.nextWaypoint
                  ? `Next: ${navState.nextWaypoint.waypoint.name} (${navState.nextWaypoint.distanceAheadKm} km)`
                  : `${navState.remainingKm} km to finish`}
              </div>
            </div>
          </div>
          <button
            className="round-icon-btn"
            style={{ background: 'rgba(255,255,255,0.2)', color: '#fff' }}
            onClick={() => setSimMenuOpen(true)}
            aria-label="Navigation options"
          >
            <MoreHorizontal size={18} />
          </button>
        </div>
      ) : (
        <div className="map-top-float">
          <button className="map-route-pill" onClick={() => setSwitcherOpen(true)}>
            <span className={`status-dot ${isOnline ? 'online' : 'offline'}`} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{route.name}</span>
            <ChevronDown size={15} color="var(--text-muted)" />
          </button>
        </div>
      )}

      {/* Compact Apple Maps Floating Right Control Stack */}
      <div className="map-right-stack">
        {isTracking && (
          <button
            className="map-stack-btn"
            style={{ background: 'var(--danger)', color: '#ffffff' }}
            onClick={() => setQuickSosOpen(true)}
            aria-label="Quick SOS & Safety Check-In"
          >
            <ShieldAlert size={19} />
          </button>
        )}
        <button className={`map-stack-btn ${layersOpen || slopeMode ? 'active' : ''}`} onClick={() => setLayersOpen(true)} aria-label="Map layers">
          <Layers size={19} />
        </button>
        <button className="map-stack-btn" onClick={locateMe} aria-label="My location">
          <LocateFixed size={19} />
        </button>
        <button className="map-stack-btn" onClick={fitRoute} aria-label="Fit route">
          <Maximize2 size={18} />
        </button>
        <button className="map-stack-btn" onClick={() => mapRef.current?.resetNorth({ duration: 250 })} aria-label="Compass north">
          <Compass size={19} />
        </button>
      </div>

      {/* Apple Maps Multi-Detent Draggable Bottom Sheet */}
      <div
        className={`apple-sheet ${isTracking ? 'nav-active' : ''}`}
        style={{ height: sheetHeight }}
      >
        <div
          className="sheet-handle-zone"
          onClick={() => !isTracking && cycleDetent()}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
          <div className="sheet-grabber" />
        </div>

        <div className="sheet-content">
          {!isTracking ? (
            <>
              {/* Peek Row: Trail Title + Thumb-Zone Start Button */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 17, letterSpacing: '-0.02em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {route.name}
                  </div>
                  <div className="muted tabular" style={{ marginTop: 2 }}>
                    {route.smoothedStats.distanceKm} km ·{' '}
                    <span style={{ color: 'var(--trail)', fontWeight: 600 }}>+{route.smoothedStats.elevationGainM}m</span> · {estTime}
                  </div>
                </div>
                <button
                  className="btn btn-trail"
                  style={{ minHeight: 44, padding: '0 20px', borderRadius: 999, flexShrink: 0 }}
                  onClick={onRequestStart}
                >
                  <Navigation size={16} /> Start
                </button>
              </div>

              {/* Half & Expanded Detent Content */}
              {sheetDetent !== 'peek' && (
                <div style={{ marginTop: 14 }}>
                  <ElevationProfile route={route} onHoverPoint={setHoveredPoint} />
                  {sheetDetent === 'expanded' && route.waypoints.length > 0 && (
                    <div style={{ marginTop: 12 }}>
                      <div className="section-label" style={{ marginLeft: 0 }}>Waypoints</div>
                      <div className="ios-group">
                        {route.waypoints.map((w) => (
                          <div className="ios-row" key={w.id}>
                            <div>
                              <div style={{ fontWeight: 600, fontSize: 14 }}>{w.name}</div>
                              <div className="muted tabular">Km {(w.distanceKm ?? 0).toFixed(1)}</div>
                            </div>
                            <span className="pill">{w.type.replace('_', ' ')}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            /* Active Full-Screen Navigation Telemetry Dock */
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="grid-3" style={{ textAlign: 'center' }}>
                <div>
                  <div className="muted" style={{ fontSize: 11 }}>Left</div>
                  <div className="tabular" style={{ fontWeight: 800, fontSize: 20 }}>
                    {navState?.remainingKm ?? route.smoothedStats.distanceKm} km
                  </div>
                </div>
                <div>
                  <div className="muted" style={{ fontSize: 11 }}>Climb Left</div>
                  <div className="tabular" style={{ fontWeight: 800, fontSize: 20, color: 'var(--trail)' }}>
                    +{navState?.dPlusRemainingM ?? route.smoothedStats.elevationGainM}m
                  </div>
                </div>
                <div>
                  <div className="muted" style={{ fontSize: 11 }}>Elapsed</div>
                  <div className="tabular" style={{ fontWeight: 800, fontSize: 20 }}>
                    {fmtTimer(elapsedSec)}
                  </div>
                </div>
              </div>

              <div className="grid-3">
                <button className="btn btn-secondary btn-sm" style={{ minHeight: 44 }} onClick={onPauseTracking}>
                  <Pause size={16} /> Pause
                </button>
                <button className="btn btn-primary btn-sm" style={{ minHeight: 44 }} onClick={() => setPocketMode(true)}>
                  <Smartphone size={16} /> Pocket
                </button>
                <button className="btn btn-danger btn-sm" style={{ minHeight: 44 }} onClick={onRequestEnd}>
                  <Square size={15} /> End
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Map Layers Sheet (Apple Maps Progressive Disclosure) */}
      <ModalSheet open={layersOpen} title="Map Layers" onClose={() => setLayersOpen(false)}>
        <div className="section-label" style={{ marginTop: 0 }}>Base Map</div>
        <div className="grid-3" style={{ marginBottom: 16 }}>
          {(
            [
              ['opentopomap', 'Topo'],
              ['osm', 'Street'],
              ['pmtiles', 'PMTiles'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              className={`btn btn-sm ${baseLayer === id ? 'btn-primary' : 'btn-secondary'}`}
              disabled={id === 'pmtiles' && !pmtilesUrl}
              onClick={() => setBaseLayer(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="ios-group">
          <button className="ios-row clickable" onClick={() => setSlopeMode((s) => !s)}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Mountain size={18} color="var(--trail)" /> Slope Steepness Overlay
            </span>
            <span className="pill">{slopeMode ? 'On' : 'Off'}</span>
          </button>
          <button className="ios-row clickable" onClick={() => { setFlythrough((f) => !f); setLayersOpen(false); }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Play size={18} color="var(--accent)" /> Trail Flythrough Preview
            </span>
            <span className="pill">{flythrough ? 'Playing' : 'Start'}</span>
          </button>
          <button className="ios-row clickable" onClick={onToggleTheme}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              {theme === 'daylight' ? <Moon size={18} /> : <Sun size={18} />} Appearance
            </span>
            <span className="pill">{theme === 'daylight' ? 'Daylight' : 'OLED Dark'}</span>
          </button>
          <button className="ios-row clickable" onClick={onToggleBatterySaver}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <BatteryCharging size={18} /> Battery Saver Mode
            </span>
            <span className="pill">{batterySaver ? 'On' : 'Off'}</span>
          </button>
        </div>
      </ModalSheet>

      {/* Quick Trail Switcher Sheet */}
      <ModalSheet open={switcherOpen} title="Switch Trail" onClose={() => setSwitcherOpen(false)}>
        <div className="ios-group">
          {routes.map((r) => (
            <button
              key={r.id}
              className="ios-row clickable"
              onClick={() => {
                onSelectRoute(r.id);
                setSwitcherOpen(false);
              }}
            >
              <div>
                <div style={{ fontWeight: 600 }}>{r.name}</div>
                <div className="muted tabular">
                  {r.smoothedStats.distanceKm} km · +{r.smoothedStats.elevationGainM}m
                </div>
              </div>
              {r.id === route.id && <Check size={18} color="var(--accent)" />}
            </button>
          ))}
        </div>
      </ModalSheet>

      {/* In-Hike Quick Safety / SOS Modal Sheet (no need to leave the map!) */}
      <ModalSheet open={quickSosOpen} title="In-Hike Safety" onClose={() => setQuickSosOpen(false)}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <button
            className="btn btn-trail btn-block"
            style={{ minHeight: 52 }}
            onClick={async () => {
              await onQuickSafetyAction('safe');
              setQuickSosOpen(false);
            }}
          >
            <CheckCircle2 size={19} /> I&apos;m Safe — Check In
          </button>
          <button
            className="btn btn-whatsapp btn-block"
            style={{ minHeight: 48 }}
            onClick={async () => {
              await onQuickSafetyAction('safe', undefined, true);
              setQuickSosOpen(false);
            }}
          >
            <MessageCircle size={18} /> WhatsApp 1-Tap Pin
          </button>
          <div className="grid-2">
            <button
              className="btn btn-warn"
              onClick={async () => {
                await onQuickSafetyAction('delayed', 30);
                setQuickSosOpen(false);
              }}
            >
              <Clock size={16} /> Delayed +30m
            </button>
            <button
              className="btn btn-warn"
              onClick={async () => {
                await onQuickSafetyAction('delayed', 60);
                setQuickSosOpen(false);
              }}
            >
              <Clock size={16} /> Delayed +1 hr
            </button>
          </div>
          <button
            className="btn btn-danger btn-block"
            style={{ minHeight: 54 }}
            onClick={async () => {
              await onQuickSafetyAction('emergency');
              setQuickSosOpen(false);
            }}
          >
            <AlertOctagon size={20} /> Emergency SOS
          </button>
        </div>
      </ModalSheet>

      {/* Indoor GPS Simulator Sheet (tucked cleanly out of the way) */}
      <ModalSheet open={simMenuOpen} title="Navigation Options" onClose={() => setSimMenuOpen(false)}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="muted">Test phone GPS & wrong-turn vibration alerts indoors:</div>
          <button className="btn btn-secondary btn-block" onClick={() => { onSimulateStep(false); setSimMenuOpen(false); }}>
            Simulate Step Along Trail
          </button>
          <button className="btn btn-danger btn-block" onClick={() => { onSimulateStep(true); setSimMenuOpen(false); }}>
            Simulate Wrong Turn (Off-Course Alert)
          </button>
        </div>
      </ModalSheet>
    </div>
  );
};
