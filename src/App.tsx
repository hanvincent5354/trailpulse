import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CloudSun, Compass, Map as MapIcon, Shield } from 'lucide-react';
import type {
  QueuedSafetyItem,
  RouteWeatherCache,
  SafetyCheckInPayload,
  StorageDiagnostics,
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
import { ExploreScreen } from './components/ExploreScreen';
import { NavigateScreen } from './components/NavigateScreen';
import { WeatherPanel } from './components/WeatherPanel';
import { SafetyPanel } from './components/SafetyPanel';

type TabId = 'explore' | 'map' | 'weather' | 'safety';

export const App: React.FC = () => {
  const storage = useMemo(() => getTrailStorage(), []);
  const [routes, setRoutes] = useState<TrailRoute[]>(() => createSampleRoutes());
  const [activeRouteId, setActiveRouteId] = useState<string>(() => createSampleRoutes()[0].id);
  const [activeTab, setActiveTab] = useState<TabId>('explore');
  const [theme, setTheme] = useState<'daylight' | 'night'>('daylight');
  const [batterySaver, setBatterySaver] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [weatherCache, setWeatherCache] = useState<RouteWeatherCache | null>(null);
  const [queueItems, setQueueItems] = useState<QueuedSafetyItem[]>([]);
  const [diagnostics, setDiagnostics] = useState<StorageDiagnostics | null>(null);
  const [pmtilesUrl, setPmtilesUrl] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [pendingSharedRoute, setPendingSharedRoute] = useState<TrailRoute | null>(null);

  // Phone-only live GPS tracking & crash-proof session state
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
    }, 3200);
  };

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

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

      // Recover active phone GPS hike after refresh/crash
      const recovered = await loadActiveSession(storage);
      if (recovered && recovered.isActive) {
        const matching = loadedRoutes.find((r) => r.id === recovered.routeId) ?? loadedRoutes[0];
        if (matching) {
          setActiveRouteId(matching.id);
          setBreadcrumbs(recovered.breadcrumbs);
          setElapsedSec(recovered.elapsedSec);
          setIsTracking(true);
          setActiveTab('map');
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
          notify(`Recovered active hike (${recovered.breadcrumbs.length} GPS points).`);
        }
      }

      if (window.location.hash.includes('#bundle=')) {
        try {
          const decoded = decodeRouteFromShareHash(window.location.hash);
          if (decoded) setPendingSharedRoute(decoded);
        } catch {
          // ignore
        }
      }

      setDiagnostics(await storage.getDiagnostics());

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

  useEffect(() => {
    if (!activeRoute) return;
    storage.getWeatherCache(activeRoute.id).then((c) => setWeatherCache(c));
  }, [activeRoute, storage]);

  useEffect(() => {
    if (!isTracking) return;
    const id = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [isTracking]);

  const recordPositionFix = (
    targetRoute: TrailRoute,
    lat: number,
    lon: number,
    ele: number | null,
    accuracyM: number | null
  ) => {
    const fix: RecordedBreadcrumb = { lat, lon, ele, accuracyM, timestamp: Date.now() };
    setBreadcrumbs((prev) => {
      const next = [...prev, fix];
      const evaluated = evaluateNavigationState(lat, lon, ele, targetRoute, next, elapsedSec);
      setNavState(evaluated);

      if (evaluated.isOffCourse && Date.now() - lastAlertAtRef.current > 12_000) {
        lastAlertAtRef.current = Date.now();
        triggerWrongTurnAlert();
      }

      saveActiveSession(storage, {
        routeId: targetRoute.id,
        startedAt: Date.now() - elapsedSec * 1000,
        elapsedSec,
        breadcrumbs: next,
        isActive: true,
        lastSavedAt: Date.now(),
      }).catch(() => {});

      return next;
    });
  };

  const startTrackingForRoute = (targetRoute: TrailRoute) => {
    setIsTracking(true);
    if (targetRoute.points.length > 0 && breadcrumbs.length === 0) {
      const p0 = targetRoute.points[0];
      recordPositionFix(targetRoute, p0.lat, p0.lon, p0.smoothEle ?? p0.ele, 10);
    }
    if (navigator.geolocation && geoWatchIdRef.current === null) {
      geoWatchIdRef.current = navigator.geolocation.watchPosition(
        (pos) => {
          recordPositionFix(
            targetRoute,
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
    notify('Phone GPS navigation active.');
  };

  const handlePauseTracking = () => {
    if (geoWatchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(geoWatchIdRef.current);
      geoWatchIdRef.current = null;
    }
    setIsTracking(false);
    notify('Navigation paused.');
  };

  const handleStopTracking = async () => {
    handlePauseTracking();
    setBreadcrumbs([]);
    setNavState(null);
    setElapsedSec(0);
    simIdxRef.current = 0;
    await clearActiveSession(storage);
    notify('Hike finished.');
  };

  const handleSimulateStep = (offCourse: boolean) => {
    if (!activeRoute || activeRoute.points.length === 0) return;
    simIdxRef.current = Math.min(activeRoute.points.length - 1, simIdxRef.current + 5);
    const pt = activeRoute.points[simIdxRef.current];
    recordPositionFix(
      activeRoute,
      offCourse ? pt.lat + 0.0009 : pt.lat,
      pt.lon,
      pt.smoothEle ?? pt.ele,
      6
    );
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

  const handleNavigateRoute = (id: string, autoStart: boolean) => {
    setActiveRouteId(id);
    setActiveTab('map');
    const target = routes.find((r) => r.id === id);
    if (autoStart && target) {
      startTrackingForRoute(target);
    }
  };

  const handleAcceptSharedRoute = async () => {
    if (!pendingSharedRoute) return;
    await handleAddRoute(pendingSharedRoute);
    setPendingSharedRoute(null);
    window.history.replaceState(null, '', window.location.pathname);
    notify(`Imported shared trail: ${pendingSharedRoute.name}`);
  };

  const pendingSafetyCount = queueItems.filter(
    (q) => q.status === 'pending' || q.status === 'sending'
  ).length;
  const hazardCount = weatherCache?.hazards.length ?? 0;

  return (
    <div className="app-viewport">
      {pendingSharedRoute && (
        <div
          style={{
            background: 'var(--trail)',
            color: '#ffffff',
            padding: '12px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            zIndex: 50,
            fontSize: 14,
            fontWeight: 600,
          }}
        >
          <span>Shared trail: {pendingSharedRoute.name}</span>
          <button
            className="btn btn-sm"
            style={{ background: '#ffffff', color: '#000000' }}
            onClick={handleAcceptSharedRoute}
          >
            Save Offline
          </button>
        </div>
      )}

      {activeTab === 'explore' && activeRoute && (
        <ExploreScreen
          routes={routes}
          activeRouteId={activeRoute.id}
          diagnostics={diagnostics}
          pmtilesUrl={pmtilesUrl}
          onChangePmtilesUrl={setPmtilesUrl}
          onSelectRoute={setActiveRouteId}
          onNavigateRoute={handleNavigateRoute}
          onAddRoute={handleAddRoute}
          onUpdateRoute={handleUpdateRoute}
          onRefreshDiagnostics={async () => setDiagnostics(await storage.getDiagnostics())}
          onNotify={notify}
        />
      )}

      {activeTab === 'map' && activeRoute && (
        <NavigateScreen
          routes={routes}
          route={activeRoute}
          isOnline={isOnline}
          theme={theme}
          batterySaver={batterySaver}
          pmtilesUrl={pmtilesUrl}
          isTracking={isTracking}
          elapsedSec={elapsedSec}
          breadcrumbs={breadcrumbs}
          navState={navState}
          onSelectRoute={setActiveRouteId}
          onToggleTheme={() => setTheme((t) => (t === 'daylight' ? 'night' : 'daylight'))}
          onToggleBatterySaver={() => setBatterySaver((b) => !b)}
          onStartTracking={() => startTrackingForRoute(activeRoute)}
          onPauseTracking={handlePauseTracking}
          onStopTracking={handleStopTracking}
          onSimulateStep={handleSimulateStep}
        />
      )}

      {activeTab === 'weather' && activeRoute && (
        <WeatherPanel
          route={activeRoute}
          weatherCache={weatherCache}
          isOnline={isOnline}
          onUpdateWeather={async (cache) => {
            await storage.saveWeatherCache(cache);
            setWeatherCache(cache);
          }}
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
            notify(res ? `Flushed ${res.sent} check-in(s).` : 'Queue checked.');
          }}
          onNotify={notify}
        />
      )}

      {/* Hide Bottom Tab Bar during Full-Screen Active Navigation (Native App Flow!) */}
      {!(activeTab === 'map' && isTracking) && (
        <nav className="tabbar">
          <button
            className={`tab-btn ${activeTab === 'explore' ? 'active' : ''}`}
            onClick={() => setActiveTab('explore')}
          >
            <Compass size={22} />
            <span>Explore</span>
          </button>
          <button
            className={`tab-btn ${activeTab === 'map' ? 'active' : ''}`}
            onClick={() => setActiveTab('map')}
          >
            <MapIcon size={22} />
            <span>Map</span>
          </button>
          <button
            className={`tab-btn ${activeTab === 'weather' ? 'active' : ''}`}
            onClick={() => setActiveTab('weather')}
          >
            <CloudSun size={22} />
            <span>Weather</span>
            {hazardCount > 0 && <span className="tab-badge">{hazardCount}</span>}
          </button>
          <button
            className={`tab-btn ${activeTab === 'safety' ? 'active' : ''}`}
            onClick={() => setActiveTab('safety')}
          >
            <Shield size={22} />
            <span>Safety</span>
            {pendingSafetyCount > 0 && <span className="tab-badge">{pendingSafetyCount}</span>}
          </button>
        </nav>
      )}

      {toast && <div className="toast-pill">{toast}</div>}
    </div>
  );
};
