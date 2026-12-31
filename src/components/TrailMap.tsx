import React, { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Compass, Layers, LocateFixed, Maximize2, Mountain, Play, Square } from 'lucide-react';
import type { TrackPoint, TrailRoute, WaypointType } from '../types';
import type { RecordedBreadcrumb } from '../core/navigation/liveTracker';
import {
  buildOutdoorMapStyle,
  registerOfflineProtocols,
  type BaseLayerMode,
} from '../core/map/offlineTiles';

interface TrailMapProps {
  route: TrailRoute;
  theme: 'daylight' | 'night';
  batterySaver: boolean;
  pmtilesUrl: string;
  hoveredPoint: TrackPoint | null;
  breadcrumbs?: RecordedBreadcrumb[];
}

const WAYPOINT_COLORS: Record<WaypointType, string> = {
  aid_station: '#16a34a',
  water: '#0284c7',
  checkpoint: '#7c3aed',
  bailout: '#dc2626',
  shelter: '#b45309',
  peak: '#0f172a',
  junction: '#475569',
  hazard: '#ea580c',
};

const WAYPOINT_LABELS: Record<WaypointType, string> = {
  aid_station: 'AS',
  water: 'H2O',
  checkpoint: 'CP',
  bailout: 'EXIT',
  shelter: 'CAMP',
  peak: 'PEAK',
  junction: 'JCT',
  hazard: 'WARN',
};

export const TrailMap: React.FC<TrailMapProps> = ({
  route,
  theme,
  batterySaver,
  pmtilesUrl,
  hoveredPoint,
  breadcrumbs = [],
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const hoverMarkerRef = useRef<maplibregl.Marker | null>(null);
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const [baseLayer, setBaseLayer] = useState<BaseLayerMode>('opentopomap');
  const [slopeMode, setSlopeMode] = useState(false);
  const [flythroughActive, setFlythroughActive] = useState(false);
  const [locating, setLocating] = useState(false);
  const flyTimerRef = useRef<number | null>(null);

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
      preserveDrawingBuffer: false,
      pitchWithRotate: !batterySaver,
    });

    map.addControl(new maplibregl.ScaleControl({ maxWidth: 100, unit: 'metric' }), 'bottom-left');
    mapRef.current = map;

    return () => {
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      hoverMarkerRef.current?.remove();
      userMarkerRef.current?.remove();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update map style when baseLayer, theme, or pmtilesUrl changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.setStyle(buildOutdoorMapStyle(baseLayer, theme, pmtilesUrl || undefined));
  }, [baseLayer, theme, pmtilesUrl]);

  // Render route polyline (crisp dotted outdoor trail style) & waypoint markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const renderOverlay = () => {
      const coords = route.points.map((p) => [p.lon, p.lat]);
      const geojson: GeoJSON.Feature<GeoJSON.LineString> = {
        type: 'Feature',
        properties: { name: route.name },
        geometry: { type: 'LineString', coordinates: coords },
      };

      if (map.getSource('active-route')) {
        (map.getSource('active-route') as maplibregl.GeoJSONSource).setData(geojson);
      } else {
        map.addSource('active-route', { type: 'geojson', data: geojson });
        // High-contrast casing for sun glare readability
        map.addLayer({
          id: 'active-route-casing',
          type: 'line',
          source: 'active-route',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': theme === 'night' ? '#080d17' : '#ffffff',
            'line-width': 8,
            'line-opacity': 0.92,
          },
        });
        // AllTrails-benchmarked high-visibility emerald green route line + dotted overlay
        map.addLayer({
          id: 'active-route-solid',
          type: 'line',
          source: 'active-route',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': theme === 'night' ? '#30d158' : '#1f8a4c',
            'line-width': 5,
            'line-opacity': 0.94,
          },
        });
        map.addLayer({
          id: 'active-route-dotted',
          type: 'line',
          source: 'active-route',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': theme === 'night' ? '#fef08a' : '#ffffff',
            'line-width': 2,
            'line-dasharray': [1.5, 3.2],
          },
        });
      }

      // Unlocked AllTrails Peak Feature: Slope / Grade Steepness Color-Coded Overlay
      const slopeFeatures: GeoJSON.Feature<GeoJSON.LineString>[] = [];
      for (let i = 1; i < route.points.length; i++) {
        const prev = route.points[i - 1];
        const curr = route.points[i];
        const g = Math.abs(curr.gradePct ?? 0);
        const color = g >= 15 ? '#ff3b30' : g >= 8 ? '#ff9500' : '#1f8a4c';
        slopeFeatures.push({
          type: 'Feature',
          properties: { color },
          geometry: {
            type: 'LineString',
            coordinates: [
              [prev.lon, prev.lat],
              [curr.lon, curr.lat],
            ],
          },
        });
      }
      const slopeCollection: GeoJSON.FeatureCollection = {
        type: 'FeatureCollection',
        features: slopeFeatures,
      };
      if (map.getSource('slope-grade')) {
        (map.getSource('slope-grade') as maplibregl.GeoJSONSource).setData(slopeCollection);
      } else {
        map.addSource('slope-grade', { type: 'geojson', data: slopeCollection });
        map.addLayer({
          id: 'slope-grade-line',
          type: 'line',
          source: 'slope-grade',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': ['get', 'color'],
            'line-width': 5.5,
          },
        });
      }
      if (map.getLayer('slope-grade-line')) {
        map.setLayoutProperty('slope-grade-line', 'visibility', slopeMode ? 'visible' : 'none');
      }

      // Live phone-only recorded breadcrumb trail (vivid cyan)
      const crumbCoords = breadcrumbs.map((b) => [b.lon, b.lat]);
      const crumbGeoJson: GeoJSON.Feature<GeoJSON.LineString> = {
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: crumbCoords },
      };
      if (map.getSource('recorded-breadcrumbs')) {
        (map.getSource('recorded-breadcrumbs') as maplibregl.GeoJSONSource).setData(crumbGeoJson);
      } else {
        map.addSource('recorded-breadcrumbs', { type: 'geojson', data: crumbGeoJson });
        map.addLayer({
          id: 'recorded-breadcrumbs-line',
          type: 'line',
          source: 'recorded-breadcrumbs',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': '#0ea5e9',
            'line-width': 4,
          },
        });
      }

      // Clear & rebuild waypoint markers
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];

      // AllTrails-style half-black / half-green Start/End Trailhead marker
      if (route.points.length > 0) {
        const startEl = document.createElement('div');
        startEl.title = 'Start / Trailhead';
        startEl.style.cssText = `
          width: 18px; height: 18px; border-radius: 50%;
          background: linear-gradient(90deg, #16a34a 50%, #0f172a 50%);
          border: 2.5px solid #ffffff;
          box-shadow: 0 2px 6px rgba(0,0,0,0.45);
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
          background: ${WAYPOINT_COLORS[w.type]};
          color: #ffffff;
          font-weight: 800;
          font-size: 10px;
          padding: 3px 6px;
          border-radius: 999px;
          border: 2px solid #ffffff;
          box-shadow: 0 2px 6px rgba(0,0,0,0.35);
          cursor: pointer;
          white-space: nowrap;
        `;
        el.textContent = WAYPOINT_LABELS[w.type];

        const popupHtml = `
          <div style="color:#0f172a;font-family:sans-serif;max-width:210px;">
            <div style="font-weight:800;font-size:13px;">${w.name}</div>
            <div style="font-size:11px;color:#475569;margin-top:2px;">
              Km ${(w.distanceKm ?? 0).toFixed(1)}${w.ele ? ` · ${Math.round(w.ele)}m` : ''}
            </div>
            ${w.notes ? `<div style="font-size:12px;margin-top:5px;">${w.notes}</div>` : ''}
          </div>
        `;

        const marker = new maplibregl.Marker({ element: el })
          .setLngLat([w.lon, w.lat])
          .setPopup(new maplibregl.Popup({ offset: 14 }).setHTML(popupHtml))
          .addTo(map);
        markersRef.current.push(marker);
      }

      // Fit bounds cleanly
      if (coords.length >= 2) {
        const bounds = new maplibregl.LngLatBounds(
          coords[0] as [number, number],
          coords[0] as [number, number]
        );
        for (const c of coords) bounds.extend(c as [number, number]);
        map.fitBounds(bounds, {
          padding: { top: 64, bottom: 48, left: 36, right: 64 },
          duration: batterySaver ? 0 : 450,
        });
      }
    };

    if (map.isStyleLoaded()) {
      renderOverlay();
    } else {
      map.once('style.load', renderOverlay);
    }
  }, [route, theme, batterySaver, baseLayer, breadcrumbs, slopeMode]);

  // Animated Trail Flythrough Preview (Unlocked AllTrails+ Feature)
  useEffect(() => {
    if (!flythroughActive) {
      if (flyTimerRef.current !== null) {
        window.clearInterval(flyTimerRef.current);
        flyTimerRef.current = null;
      }
      return;
    }
    const map = mapRef.current;
    if (!map || route.points.length < 2) return;

    let idx = 0;
    const step = Math.max(1, Math.floor(route.points.length / 40));
    flyTimerRef.current = window.setInterval(() => {
      if (idx >= route.points.length) {
        setFlythroughActive(false);
        return;
      }
      const p = route.points[idx];
      map.easeTo({ center: [p.lon, p.lat], zoom: 14.5, duration: 280 });
      idx += step;
    }, 300);

    return () => {
      if (flyTimerRef.current !== null) {
        window.clearInterval(flyTimerRef.current);
        flyTimerRef.current = null;
      }
    };
  }, [flythroughActive, route.points]);

  // Sync hovered elevation profile point onto the map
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
      dot.style.cssText = `
        width: 16px; height: 16px; border-radius: 50%;
        background: #2563eb; border: 3px solid #ffffff;
        box-shadow: 0 0 0 2px #0f172a;
      `;
      hoverMarkerRef.current = new maplibregl.Marker({ element: dot })
        .setLngLat([hoveredPoint.lon, hoveredPoint.lat])
        .addTo(map);
    } else {
      hoverMarkerRef.current.setLngLat([hoveredPoint.lon, hoveredPoint.lat]);
    }
  }, [hoveredPoint]);

  const handleFitRoute = () => {
    const map = mapRef.current;
    if (!map || route.points.length < 2) return;
    const bounds = new maplibregl.LngLatBounds(
      [route.points[0].lon, route.points[0].lat],
      [route.points[0].lon, route.points[0].lat]
    );
    for (const p of route.points) bounds.extend([p.lon, p.lat]);
    map.fitBounds(bounds, { padding: 52, duration: batterySaver ? 0 : 400 });
  };

  const handleLocateMe = () => {
    if (!navigator.geolocation || !mapRef.current) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const map = mapRef.current;
        if (!map) return;
        const lngLat: [number, number] = [pos.coords.longitude, pos.coords.latitude];
        if (!userMarkerRef.current) {
          const el = document.createElement('div');
          el.style.cssText = `
            width: 18px; height: 18px; border-radius: 50%;
            background: #0ea5e9; border: 3px solid #fff;
            box-shadow: 0 0 0 4px rgba(14,165,233,0.35);
          `;
          userMarkerRef.current = new maplibregl.Marker({ element: el })
            .setLngLat(lngLat)
            .addTo(map);
        } else {
          userMarkerRef.current.setLngLat(lngLat);
        }
        map.flyTo({ center: lngLat, zoom: 15, duration: batterySaver ? 0 : 500 });
      },
      () => setLocating(false),
      { enableHighAccuracy: true, timeout: 6000 }
    );
  };

  const cycleBaseLayer = () => {
    setBaseLayer((prev) => {
      if (prev === 'opentopomap') return 'osm';
      if (prev === 'osm' && pmtilesUrl) return 'pmtiles';
      return 'opentopomap';
    });
  };

  return (
    <div className="map-pane">
      <div ref={containerRef} className="map-container" />

      {/* Glanceable Trail HUD */}
      <div className="map-stats-hud">
        <div className="hud-stat">
          <span className="hud-stat-label">Dist</span>
          <span className="hud-stat-val">{route.smoothedStats.distanceKm} km</span>
        </div>
        <div className="hud-stat">
          <span className="hud-stat-label">COROS D+</span>
          <span className="hud-stat-val" style={{ color: 'var(--safe)' }}>
            +{route.smoothedStats.elevationGainM}m
          </span>
        </div>
        <div className="hud-stat">
          <span className="hud-stat-label">Peak</span>
          <span className="hud-stat-val">{route.smoothedStats.maxEleM}m</span>
        </div>
      </div>

      {/* Apple Maps-style Floating Controls */}
      <div className="map-floating-controls">
        <button
          className="icon-btn"
          onClick={cycleBaseLayer}
          title="Switch map layer (OpenTopoMap / OSM / PMTiles)"
        >
          <Layers size={17} />
          <span style={{ fontSize: 11 }}>{baseLayer === 'opentopomap' ? 'Topo' : baseLayer.toUpperCase()}</span>
        </button>
        <button
          className={`icon-btn ${slopeMode ? 'active' : ''}`}
          onClick={() => setSlopeMode((s) => !s)}
          title="Toggle Slope Angle steepness coloring (<8% green, 8-15% amber, >15% red)"
        >
          <Mountain size={17} />
          <span style={{ fontSize: 11 }}>Slope</span>
        </button>
        <button
          className={`icon-btn ${flythroughActive ? 'active' : ''}`}
          onClick={() => setFlythroughActive((f) => !f)}
          title="Animated Trail Flythrough Preview"
        >
          {flythroughActive ? <Square size={16} /> : <Play size={16} />}
        </button>
        <button className="icon-btn" onClick={handleFitRoute} title="Fit trail to screen">
          <Maximize2 size={17} />
        </button>
        <button
          className={`icon-btn ${locating ? 'active' : ''}`}
          onClick={handleLocateMe}
          title="Center on my GPS location"
        >
          <LocateFixed size={17} />
        </button>
        <button
          className="icon-btn"
          onClick={() => mapRef.current?.resetNorth({ duration: batterySaver ? 0 : 250 })}
          title="Reset compass north"
        >
          <Compass size={17} />
        </button>
      </div>
    </div>
  );
};
