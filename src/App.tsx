import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CloudSun, Compass, Map as MapIcon, Shield } from 'lucide-react';
import type {
  QueuedSafetyItem,
  RouteWeatherCache,
  SafetyCheckInPayload,
  SafetyStatusType,
  StorageDiagnostics,
  TrailRoute,
} from './types';
import { createSampleRoutes } from './core/gpx/sampleRoutes';
import { getTrailStorage } from './core/storage/storageAdapter';
import { decodeRouteFromShareHash } from './core/bundle/shareBundle';
import { captureDeviceTelemetry, SafetyOfflineQueue } from './core/safety/offlineQueue';
import { buildWhatsAppShareUrl } from './core/safety/whatsapp';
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
import { OnboardingSheet } from './components/OnboardingSheet';
import {
  PostHikeFinishSheet,
  PreStartSafetySheet,
  type PreStartSafetyConfig,
} from './components/PreStartSafetySheet';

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

  // User journey lifecycle sheets
  const [onboardingOpen, setOnboardingOpen] = useState<boolean>(
    () => typeof localStorage !== 'undefined' && localStorage.getItem('tp_onboarded_v1') !== 'true'
  );
  const [preStartOpen, setPreStartOpen] = useState(false);
  const [postHikeOpen, setPostHikeOpen] = useState(false);
  const [activeWatchdogId, setActiveWatchdogId] = useState<string | null>(null);
  const [activeSafetyConfig, setActiveSafetyConfig] = useState<PreStartSafetyConfig | null>(null);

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
    if (autoStart) {
      setPreStartOpen(true);
    }
  };

  const getConfiguredContacts = () => {
    const emails = (localStorage.getItem('tp_contacts') || '')
      .split(/[,;\s]+/)
      .map((s) => s.trim())
      .filter((s) => s.includes('@'));
    const telegramChatIds = (localStorage.getItem('tp_telegram') || '')
      .split(/[,;\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const whatsappPhone = (localStorage.getItem('tp_whatsapp') || '').trim() || undefined;
    const hikerName = (localStorage.getItem('tp_hiker') || 'Trail Runner').trim() || 'Trail Runner';
    return { emails, telegramChatIds, whatsappPhone, hikerName };
  };

  const dispatchSafetyMessage = async (
    targetRoute: TrailRoute,
    type: SafetyStatusType,
    opts: {
      note?: string;
      delayMinutes?: number;
      viaWhatsAppOnly?: boolean;
      useWhatsApp?: boolean;
      useTelegram?: boolean;
      useEmail?: boolean;
      watchdogId?: string | null;
    } = {}
  ) => {
    const { emails, telegramChatIds, whatsappPhone, hikerName } = getConfiguredContacts();
    const telemetry = await captureDeviceTelemetry();
    const done = navState?.completedKm ?? 0;
    const remaining = Math.max(0, Number((targetRoute.smoothedStats.distanceKm - done).toFixed(2)));
    const newEtaIso = opts.delayMinutes
      ? new Date(Date.now() + opts.delayMinutes * 60_000).toISOString()
      : undefined;

    if (opts.viaWhatsAppOnly || opts.useWhatsApp) {
      const url = buildWhatsAppShareUrl({
        phone: whatsappPhone,
        type,
        hikerName,
        trailName: targetRoute.name,
        lat: telemetry.lat ?? targetRoute.points[0]?.lat ?? null,
        lon: telemetry.lon ?? targetRoute.points[0]?.lon ?? null,
        batteryPct: telemetry.batteryPct,
        completedKm: done,
        remainingKm: remaining,
        newEtaIso,
        message: opts.note,
      });
      window.open(url, '_blank', 'noopener,noreferrer');
      if (opts.viaWhatsAppOnly) {
        notify('Opened WhatsApp with GPS pin & battery %.');
        return;
      }
    }

    const selectedEmails = opts.useEmail === false ? [] : emails;
    const selectedTelegram = opts.useTelegram === false ? [] : telegramChatIds;
    if (selectedEmails.length === 0 && selectedTelegram.length === 0) {
      if (!opts.useWhatsApp) {
        notify('No Email or Telegram contact configured — add in Safety.');
      }
      return;
    }

    const payload: SafetyCheckInPayload = {
      id: `chk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      type,
      hikerName,
      trailName: targetRoute.name,
      timestamp: new Date().toISOString(),
      lat: telemetry.lat ?? targetRoute.points[0]?.lat ?? null,
      lon: telemetry.lon ?? targetRoute.points[0]?.lon ?? null,
      accuracyM: telemetry.accuracyM,
      batteryPct: telemetry.batteryPct,
      completedKm: done,
      remainingKm: remaining,
      newEtaIso,
      message: opts.note,
      emergencyContacts: selectedEmails,
      telegramChatIds: selectedTelegram,
      whatsappPhone,
      watchdogSessionId: opts.watchdogId ?? activeWatchdogId ?? undefined,
    };

    await safetyQueueRef.current?.enqueue(payload);
    notify(
      isOnline
        ? `${type.toUpperCase()} alert dispatched.`
        : 'Offline: queued locally, will auto-send when signal returns.'
    );
  };

  const handleConfirmPreStart = async (config: PreStartSafetyConfig) => {
    if (!activeRoute) return;
    setActiveSafetyConfig(config);
    setPreStartOpen(false);

    const { emails, telegramChatIds, hikerName } = getConfiguredContacts();
    let armedId: string | null = null;

    if (config.armWatchdog && ((config.useEmail && emails.length > 0) || (config.useTelegram && telegramChatIds.length > 0))) {
      try {
        const telemetry = await captureDeviceTelemetry();
        const expectedCheckInAt = new Date(
          Date.now() + config.watchdogHours * 3600_000
        ).toISOString();
        const res = await fetch('/api/safety/watchdog/arm', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            hikerName,
            trailName: activeRoute.name,
            emergencyContacts: config.useEmail ? emails : [],
            telegramChatIds: config.useTelegram ? telegramChatIds : [],
            expectedCheckInAt,
            graceMinutes: config.graceMinutes,
            lastLat: telemetry.lat ?? activeRoute.points[0]?.lat ?? null,
            lastLon: telemetry.lon ?? activeRoute.points[0]?.lon ?? null,
            lastBatteryPct: telemetry.batteryPct,
            remainingKm: activeRoute.smoothedStats.distanceKm,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as { session?: { id: string } };
          if (data.session?.id) {
            armedId = data.session.id;
            setActiveWatchdogId(armedId);
          }
        }
      } catch {
        // Static hosting or offline — do not block starting the hike
      }
    }

    if (config.sendStartingCheckIn) {
      await dispatchSafetyMessage(activeRoute, 'safe', {
        note: `Starting hike (est. ${config.watchdogHours}h)`,
        useWhatsApp: config.useWhatsApp,
        useTelegram: config.useTelegram,
        useEmail: config.useEmail,
        watchdogId: armedId,
      });
    }

    startTrackingForRoute(activeRoute);
  };

  const handleQuickSafetyAction = async (
    type: SafetyStatusType,
    delayMinutes?: number,
    viaWhatsApp?: boolean
  ) => {
    if (!activeRoute) return;
    await dispatchSafetyMessage(activeRoute, type, {
      viaWhatsAppOnly: viaWhatsApp,
      useWhatsApp: viaWhatsApp ?? false,
      useTelegram: activeSafetyConfig?.useTelegram ?? true,
      useEmail: activeSafetyConfig?.useEmail ?? true,
      delayMinutes,
      note:
        type === 'emergency'
          ? 'In-hike Emergency SOS triggered'
          : delayMinutes
            ? `Running ${delayMinutes}m behind schedule`
            : 'Mid-hike check-in',
    });
  };

  const handleSendFinishedSafely = async () => {
    if (!activeRoute) return;
    if (activeWatchdogId) {
      try {
        await fetch('/api/safety/watchdog/disarm', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: activeWatchdogId }),
        });
      } catch {
        // ignore if server unreachable
      }
      setActiveWatchdogId(null);
    }

    await dispatchSafetyMessage(activeRoute, 'safe', {
      note: `Finished hike safely (${(navState?.recordedDistanceKm ?? 0).toFixed(2)} km recorded)`,
      useWhatsApp: activeSafetyConfig?.useWhatsApp ?? false,
      useTelegram: activeSafetyConfig?.useTelegram ?? true,
      useEmail: activeSafetyConfig?.useEmail ?? true,
    });

    setPostHikeOpen(false);
    setActiveSafetyConfig(null);
    await handleStopTracking();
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
          weatherCache={weatherCache}
          isOnline={isOnline}
          pmtilesUrl={pmtilesUrl}
          onChangePmtilesUrl={setPmtilesUrl}
          onSelectRoute={setActiveRouteId}
          onNavigateRoute={handleNavigateRoute}
          onAddRoute={handleAddRoute}
          onUpdateRoute={handleUpdateRoute}
          onUpdateWeather={async (cache) => {
            await storage.saveWeatherCache(cache);
            setWeatherCache(cache);
          }}
          onOpenWeatherTab={() => setActiveTab('weather')}
          onOpenSafetyTab={() => setActiveTab('safety')}
          onOpenOnboarding={() => setOnboardingOpen(true)}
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
          onRequestStart={() => setPreStartOpen(true)}
          onPauseTracking={handlePauseTracking}
          onRequestEnd={() => setPostHikeOpen(true)}
          onQuickSafetyAction={handleQuickSafetyAction}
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

      <OnboardingSheet
        open={onboardingOpen}
        onComplete={() => setOnboardingOpen(false)}
        onNotify={notify}
      />

      {activeRoute && (
        <PreStartSafetySheet
          open={preStartOpen}
          route={activeRoute}
          onClose={() => setPreStartOpen(false)}
          onConfirmStart={handleConfirmPreStart}
          onSkipStart={() => {
            setPreStartOpen(false);
            startTrackingForRoute(activeRoute);
          }}
        />
      )}

      {activeRoute && (
        <PostHikeFinishSheet
          open={postHikeOpen}
          route={activeRoute}
          recordedKm={navState?.recordedDistanceKm ?? 0}
          elapsedSec={elapsedSec}
          breadcrumbsCount={breadcrumbs.length}
          hasActiveWatchdog={Boolean(activeWatchdogId)}
          onSendFinishedSafely={handleSendFinishedSafely}
          onFinishSilent={() => {
            setPostHikeOpen(false);
            setActiveSafetyConfig(null);
            handleStopTracking();
          }}
          onClose={() => setPostHikeOpen(false)}
        />
      )}

      {toast && <div className="toast-pill">{toast}</div>}
    </div>
  );
};
