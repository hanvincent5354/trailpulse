import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BatteryCharging,
  CloudSun,
  Map as MapIcon,
  Moon,
  Route,
  ShieldAlert,
  Sun,
} from 'lucide-react';
import type {
  QueuedSafetyItem,
  RouteWeatherCache,
  SafetyCheckInPayload,
  StorageDiagnostics,
  TrackPoint,
  TrailRoute,
} from './types';
import { createSampleRoutes } from './core/gpx/sampleRoutes';
import { getTrailStorage } from './core/storage/storageAdapter';
import { decodeRouteFromShareHash } from './core/bundle/shareBundle';
import { SafetyOfflineQueue } from './core/safety/offlineQueue';
import {
  clearActiveSession,
  evaluateNavigationState,
  loadActiveSession,
  saveActiveSession,
  triggerWrongTurnAlert,
  type LiveNavigationState,
  type RecordedBreadcrumb,
} from './core/navigation/liveTracker';
import { TrailMap } from './components/TrailMap';
import { ElevationProfile } from './components/ElevationProfile';
import { PhoneNavHud } from './components/PhoneNavHud';
import { GpxToolsPanel } from './components/GpxToolsPanel';
import { WeatherPanel } from './components/WeatherPanel';
import { SafetyPanel } from './components/SafetyPanel';

type TabId = 'map' | 'gpx' | 'weather' | 'safety';

export const App: React.FC = () => {
  const storage = useMemo(() => getTrailStorage(), []);
  const [routes, setRoutes] = useState<TrailRoute[]>(() => createSampleRoutes());
  const [activeRouteId, setActiveRouteId] = useState<string>(() => createSampleRoutes()[0].id);
  const [activeTab, setActiveTab] = useState<TabId>('map');
  const [theme, setTheme] = useState<'daylight' | 'night'>('daylight');
  const [batterySaver, setBatterySaver] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [hoveredPoint, setHoveredPoint] = useState<TrackPoint | null>(null);
  const [weatherCache, setWeatherCache] = useState<RouteWeatherCache | null>(null);
  const [queueItems, setQueueItems] = useState<QueuedSafetyItem[]>([]);
  const [diagnostics, setDiagnostics] = useState<StorageDiagnostics | null>(null);
  const [pmtilesUrl, setPmtilesUrl] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [pendingSharedRoute, setPendingSharedRoute] = useState<TrailRoute | null>(null);

  // Phone-Only Live GPS Navigation & Crash-Proof Breadcrumb Session (No Smartwatch Required)
  const [isTracking, setIsTracking] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [breadcrumbs, setBreadcrumbs] = useState<RecordedBreadcrumb[]>([]);
  const [navState, setNavState] = useState<LiveNavigationState | null>(null);
  const geoWatchIdRef = useRef<number | null>(null);
  const simIdxRef = useRef<number>(0);
  const lastAlertAtRef = useRef<number>(0);

  const safetyQueueRef = useRef<SafetyOfflineQueue | null>(null);

  const notify = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3600);
  };

  // Apply outdoor Daylight / Night theme to root
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  // Boot persistent storage, load saved routes, detect shared `#bundle=` link, attach safety queue
  useEffect(() => {
    let cleanupConnectivity: (() => void) | undefined;

    (async () => {
      await storage.init();

      const savedRoutes = await storage.getRoutes();
      let loadedRoutes = savedRoutes;
      if (savedRoutes.length > 0) {
        setRoutes(savedRoutes);
        setActiveRouteId(savedRoutes[0].id);
      } else {
        const samples = createSampleRoutes();
        for (const s of samples) await storage.saveRoute(s);
        loadedRoutes = samples;
        setRoutes(samples);
        setActiveRouteId(samples[0].id);
      }

      // Crash / Refresh Recovery: restore any active phone GPS hike session automatically
      const recovered = await loadActiveSession(storage);
      if (recovered && recovered.isActive) {
        const matching = loadedRoutes.find((r) => r.id === recovered.routeId) ?? loadedRoutes[0];
        if (matching) {
          setActiveRouteId(matching.id);
          setBreadcrumbs(recovered.breadcrumbs);
          setElapsedSec(recovered.elapsedSec);
          setIsTracking(true);
          if (recovered.breadcrumbs.length > 0) {
            const last = recovered.breadcrumbs[recovered.breadcrumbs.length - 1];
            setNavState(
              evaluateNavigationState(
                last.lat,
                last.lon,
                last.ele,
                matching,
                recovered.breadcrumbs,
                recovered.elapsedSec
              )
            );
          }
          notify(`Recovered active hike (${recovered.breadcrumbs.length} GPS breadcrumbs preserved).`);
        }
      }

      // Check for 1-tap share link in URL hash
      if (window.location.hash.includes('#bundle=')) {
        try {
          const decoded = decodeRouteFromShareHash(window.location.hash);
          if (decoded) setPendingSharedRoute(decoded);
        } catch {
          // ignore malformed hash
        }
      }

      const diag = await storage.getDiagnostics();
      setDiagnostics(diag);

      // Initialize offline-first safety queue
      const queue = new SafetyOfflineQueue({
        storage,
        endpointUrl: '/api/safety/checkin',
        onChange: (items) => setQueueItems(items),
      });
      safetyQueueRef.current = queue;
      await queue.load();
      cleanupConnectivity = queue.attachConnectivityListeners();
    })();

    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      cleanupConnectivity?.();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [storage]);

  const activeRoute = useMemo(
    () => routes.find((r) => r.id === activeRouteId) ?? routes[0],
    [routes, activeRouteId]
  );

  // Load cached weather for the active route whenever route changes
  useEffect(() => {
    if (!activeRoute) return;
    storage.getWeatherCache(activeRoute.id).then((c) => setWeatherCache(c));
  }, [activeRoute, storage]);

  // Elapsed timer while phone GPS tracking is active
  useEffect(() => {
    if (!isTracking) return;
    const id = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [isTracking]);

  const recordPositionFix = (lat: number, lon: number, ele: number | null, accuracyM: number | null) => {
    if (!activeRoute) return;
    const fix: RecordedBreadcrumb = { lat, lon, ele, accuracyM, timestamp: Date.now() };
    setBreadcrumbs((prev) => {
      const next = [...prev, fix];
      const evaluated = evaluateNavigationState(lat, lon, ele, activeRoute, next, elapsedSec);
      setNavState(evaluated);

      if (evaluated.isOffCourse && Date.now() - lastAlertAtRef.current > 12_000) {
        lastAlertAtRef.current = Date.now();
        triggerWrongTurnAlert();
      }

      saveActiveSession(storage, {
        routeId: activeRoute.id,
        startedAt: Date.now() - elapsedSec * 1000,
        elapsedSec,
        breadcrumbs: next,
        isActive: true,
        lastSavedAt: Date.now(),
      }).catch(() => {});

      return next;
    });
  };

  const handleStartTracking = () => {
    if (!activeRoute) return;
    setIsTracking(true);
    if (activeRoute.points.length > 0 && breadcrumbs.length === 0) {
      const p0 = activeRoute.points[0];
      recordPositionFix(p0.lat, p0.lon, p0.smoothEle ?? p0.ele, 10);
    }
    if (navigator.geolocation && geoWatchIdRef.current === null) {
      geoWatchIdRef.current = navigator.geolocation.watchPosition(
        (pos) => {
          recordPositionFix(
            pos.coords.latitude,
            pos.coords.longitude,
            pos.coords.altitude,
            pos.coords.accuracy
          );
        },
        () => {},
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
      );
    }
    notify('Phone GPS tracking started (auto-saved against crash/refresh).');
  };

  const handlePauseTracking = () => {
    if (geoWatchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(geoWatchIdRef.current);
      geoWatchIdRef.current = null;
    }
    setIsTracking(false);
    notify('Phone GPS paused.');
  };

  const handleStopTracking = async () => {
    handlePauseTracking();
    setBreadcrumbs([]);
    setNavState(null);
    setElapsedSec(0);
    simIdxRef.current = 0;
    await clearActiveSession(storage);
    notify('Hike session finished & cleared.');
  };

  const handleSimulateStep = (offCourse: boolean) => {
    if (!activeRoute || activeRoute.points.length === 0) return;
    simIdxRef.current = Math.min(activeRoute.points.length - 1, simIdxRef.current + 5);
    const pt = activeRoute.points[simIdxRef.current];
    // Offset ~65m east when testing wrong-turn alert
    const lat = pt.lat;
    const lon = offCourse ? pt.lon + 0.0006 : pt.lon;
    recordPositionFix(lat, lon, pt.smoothEle ?? pt.ele, 6);
  };

  const handleAddRoute = async (route: TrailRoute) => {
    await storage.saveRoute(route);
    setRoutes((prev) => [route, ...prev.filter((r) => r.id !== route.id)]);
    setActiveRouteId(route.id);
    setDiagnostics(await storage.getDiagnostics());
  };

  const handleUpdateRoute = async (route: TrailRoute) => {
    await storage.saveRoute(route);
    setRoutes((prev) => prev.map((r) => (r.id === route.id ? route : r)));
  };

  const handleUpdateWeather = async (cache: RouteWeatherCache) => {
    await storage.saveWeatherCache(cache);
    setWeatherCache(cache);
  };

  const handleAcceptSharedRoute = async () => {
    if (!pendingSharedRoute) return;
    await handleAddRoute(pendingSharedRoute);
    setPendingSharedRoute(null);
    window.history.replaceState(null, '', window.location.pathname);
    notify(`Imported & cached shared route: ${pendingSharedRoute.name}`);
  };

  const pendingSafetyCount = queueItems.filter(
    (q) => q.status === 'pending' || q.status === 'sending'
  ).length;
  const hazardCount = weatherCache?.hazards.length ?? 0;

  return (
    <div className="app-shell">
      {/* Apple-Style Translucent Navigation Bar */}
      <header className="top-bar">
        <div className="brand-group">
          <span className="brand-wordmark">TrailPulse</span>
          <select
            className="route-select"
            aria-label="Select trail route"
            value={activeRoute?.id ?? ''}
            onChange={(e) => setActiveRouteId(e.target.value)}
          >
            {routes.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </div>

        <div className="top-actions">
          <span className="status-dot-pill">
            <span className={`status-dot ${isOnline ? 'online' : 'offline'}`} />
            {isOnline ? 'Online' : 'Offline'}
          </span>

          <button
            className={`icon-btn ${batterySaver ? 'active' : ''}`}
            onClick={() => {
              setBatterySaver((b) => !b);
              notify(!batterySaver ? 'Battery Saver enabled' : 'Battery Saver off');
            }}
            title="Toggle Battery-Saver Map Mode"
          >
            <BatteryCharging size={17} />
          </button>

          <button
            className="icon-btn"
            onClick={() => setTheme((t) => (t === 'daylight' ? 'night' : 'daylight'))}
            title="Toggle Daylight / OLED Night Mode"
          >
            {theme === 'daylight' ? <Moon size={17} /> : <Sun size={17} />}
          </button>
        </div>
      </header>

      {/* One-Tap Shared Route Banner */}
      {pendingSharedRoute && (
        <div
          style={{
            background: 'var(--accent)',
            color: 'var(--accent-contrast)',
            padding: '10px 14px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            fontWeight: 700,
          }}
        >
          <span>
            Shared trail received: {pendingSharedRoute.name} ({pendingSharedRoute.smoothedStats.distanceKm}km)
          </span>
          <button className="btn btn-secondary btn-sm" onClick={handleAcceptSharedRoute}>
            Import & Cache Offline
          </button>
        </div>
      )}

      {/* Main Content Area */}
      <main className="main-area">
        {activeTab === 'map' && activeRoute && (
          <>
            <TrailMap
              route={activeRoute}
              theme={theme}
              batterySaver={batterySaver}
              pmtilesUrl={pmtilesUrl}
              hoveredPoint={hoveredPoint}
              breadcrumbs={breadcrumbs}
            />
            <div className="map-sheet">
              <div className="sheet-grabber" />
              <PhoneNavHud
                route={activeRoute}
                isTracking={isTracking}
                elapsedSec={elapsedSec}
                navState={navState}
                hazardCount={hazardCount}
                onStartTracking={handleStartTracking}
                onPauseTracking={handlePauseTracking}
                onStopTracking={handleStopTracking}
                onSimulateStep={handleSimulateStep}
              />
              <ElevationProfile route={activeRoute} onHoverPoint={setHoveredPoint} />
            </div>
          </>
        )}

        {activeTab === 'gpx' && activeRoute && (
          <GpxToolsPanel
            routes={routes}
            activeRoute={activeRoute}
            diagnostics={diagnostics}
            pmtilesUrl={pmtilesUrl}
            onChangePmtilesUrl={setPmtilesUrl}
            onSelectRoute={(id) => {
              setActiveRouteId(id);
              setActiveTab('map');
            }}
            onAddRoute={handleAddRoute}
            onUpdateRoute={handleUpdateRoute}
            onRefreshDiagnostics={async () => setDiagnostics(await storage.getDiagnostics())}
            onNotify={notify}
          />
        )}

        {activeTab === 'weather' && activeRoute && (
          <WeatherPanel
            route={activeRoute}
            weatherCache={weatherCache}
            isOnline={isOnline}
            onUpdateWeather={handleUpdateWeather}
            onNotify={notify}
          />
        )}

        {activeTab === 'safety' && activeRoute && (
          <SafetyPanel
            route={activeRoute}
            isOnline={isOnline}
            liveCompletedKm={navState?.completedKm}
            queueItems={queueItems}
            onEnqueueCheckIn={async (payload: SafetyCheckInPayload) => {
              await safetyQueueRef.current?.enqueue(payload);
            }}
            onFlushQueue={async () => {
              const res = await safetyQueueRef.current?.flush(true);
              notify(
                res
                  ? `Flushed ${res.sent} queued check-in(s). ${res.remaining} still pending.`
                  : 'Queue flush attempted.'
              );
            }}
            onNotify={notify}
          />
        )}
      </main>

      {/* Bottom Mobile-First Navigation */}
      <nav className="bottom-nav">
        <button
          className={`nav-tab ${activeTab === 'map' ? 'active' : ''}`}
          onClick={() => setActiveTab('map')}
        >
          <MapIcon size={22} />
          <span>Topo Map</span>
        </button>
        <button
          className={`nav-tab ${activeTab === 'gpx' ? 'active' : ''}`}
          onClick={() => setActiveTab('gpx')}
        >
          <Route size={22} />
          <span>GPX & Cache</span>
        </button>
        <button
          className={`nav-tab ${activeTab === 'weather' ? 'active' : ''}`}
          onClick={() => setActiveTab('weather')}
        >
          <CloudSun size={22} />
          <span>Weather</span>
          {hazardCount > 0 && <span className="nav-badge">{hazardCount}</span>}
        </button>
        <button
          className={`nav-tab ${activeTab === 'safety' ? 'active' : ''}`}
          onClick={() => setActiveTab('safety')}
        >
          <ShieldAlert size={22} />
          <span>Safety</span>
          {pendingSafetyCount > 0 && <span className="nav-badge">{pendingSafetyCount}</span>}
        </button>
      </nav>

      {toast && <div className="toast-banner">{toast}</div>}
    </div>
  );
};
