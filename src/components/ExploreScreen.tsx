import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  CloudSun,
  Download,
  FileUp,
  GitMerge,
  Link2,
  LocateFixed,
  MoreHorizontal,
  Navigation,
  Plus,
  Printer,
  Scissors,
  Search,
  Share2,
  Shield,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import type {
  RouteWeatherCache,
  StorageDiagnostics,
  TrailConditionNote,
  TrailRoute,
  Waypoint,
  WaypointType,
} from '../types';
import {
  computeNaismithTimeHours,
  formatDurationRange,
  inferRouteType,
} from '../core/navigation/liveTracker';
import { exportCorosGpx, mergeRoutes, parseGpx, splitRouteAtDistance } from '../core/gpx/parser';
import {
  encodeRouteToShareHash,
  exportBundleJson,
  importBundleJson,
} from '../core/bundle/shareBundle';
import { downloadRegionTiles, type TileDownloadProgress } from '../core/map/offlineTiles';
import { projectWaypointDistanceKm } from '../core/gpx/math';
import {
  importOnlineTrailToRoute,
  searchOnlineTrails,
  type OnlineTrailCandidate,
} from '../core/gpx/onlineSearch';
import { fetchRouteWeather } from '../core/weather/openMeteo';
import { RouteThumbnail } from './RouteThumbnail';
import { ElevationProfile } from './ElevationProfile';
import { ModalSheet } from './ModalSheet';

interface ExploreScreenProps {
  routes: TrailRoute[];
  activeRouteId: string;
  diagnostics: StorageDiagnostics | null;
  weatherCache: RouteWeatherCache | null;
  isOnline: boolean;
  pmtilesUrl: string;
  onChangePmtilesUrl: (url: string) => void;
  onSelectRoute: (id: string) => void;
  onNavigateRoute: (id: string, autoStart: boolean) => void;
  onAddRoute: (route: TrailRoute) => void;
  onUpdateRoute: (route: TrailRoute) => void;
  onUpdateWeather: (cache: RouteWeatherCache) => void;
  onOpenWeatherTab: () => void;
  onOpenSafetyTab: () => void;
  onOpenOnboarding: () => void;
  onRefreshDiagnostics: () => void;
  onNotify: (msg: string) => void;
}

function downloadFile(filename: string, content: string, mime = 'application/octet-stream') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const ExploreScreen: React.FC<ExploreScreenProps> = ({
  routes,
  diagnostics,
  weatherCache,
  isOnline,
  pmtilesUrl,
  onChangePmtilesUrl,
  onSelectRoute,
  onNavigateRoute,
  onAddRoute,
  onUpdateRoute,
  onUpdateWeather,
  onOpenWeatherTab,
  onOpenSafetyTab,
  onOpenOnboarding,
  onRefreshDiagnostics,
  onNotify,
}) => {
  const [feedMode, setFeedMode] = useState<'local' | 'online'>('local');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'ultra' | 'hard' | 'offline'>('all');
  const [onlineQuery, setOnlineQuery] = useState('');
  const [onlineSearching, setOnlineSearching] = useState(false);
  const [onlineResults, setOnlineResults] = useState<OnlineTrailCandidate[]>([]);
  const [onlineSearched, setOnlineSearched] = useState(false);
  const [importingOnlineId, setImportingOnlineId] = useState<string | null>(null);
  const [checkingWeather, setCheckingWeather] = useState(false);
  const [detailRouteId, setDetailRouteId] = useState<string | null>(null);
  const [detailSegment, setDetailSegment] = useState<'overview' | 'waypoints' | 'notes'>('overview');

  // Modal sheets (keeps screens ultra-clean!)
  const [importOpen, setImportOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [addWptOpen, setAddWptOpen] = useState(false);
  const [addNoteOpen, setAddNoteOpen] = useState(false);

  // Form states inside modal sheets
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [splitKm, setSplitKm] = useState('5.0');
  const [wptName, setWptName] = useState('');
  const [wptType, setWptType] = useState<WaypointType>('aid_station');
  const [wptKm, setWptKm] = useState('5.0');
  const [wptNotes, setWptNotes] = useState('');
  const [noteCat, setNoteCat] = useState<TrailConditionNote['category']>('mud');
  const [noteSev, setNoteSev] = useState<TrailConditionNote['severity']>('caution');
  const [noteMsg, setNoteMsg] = useState('');

  const [downloading, setDownloading] = useState(false);
  const [tileProgress, setTileProgress] = useState<TileDownloadProgress | null>(null);

  const detailRoute = useMemo(
    () => (detailRouteId ? routes.find((r) => r.id === detailRouteId) ?? null : null),
    [routes, detailRouteId]
  );

  const filteredRoutes = useMemo(() => {
    return routes.filter((r) => {
      if (filter === 'ultra' && r.difficulty !== 'ultra') return false;
      if (filter === 'hard' && r.difficulty !== 'hard') return false;
      if (filter === 'offline' && !r.offlineManifest.cachedAt) return false;
      if (query.trim()) {
        const q = query.toLowerCase();
        return (
          r.name.toLowerCase().includes(q) ||
          (r.region || '').toLowerCase().includes(q) ||
          (r.description || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [routes, filter, query]);

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    for (const file of Array.from(files)) {
      const text = await file.text();
      try {
        if (file.name.endsWith('.json')) {
          const imported = importBundleJson(text);
          onAddRoute(imported);
          setDetailRouteId(imported.id);
          onNotify(`Imported bundle: ${imported.name}`);
        } else {
          const parsed = parseGpx(text, file.name.replace(/\.gpx$/i, ''));
          onAddRoute(parsed);
          setDetailRouteId(parsed.id);
          onNotify(`Imported ${parsed.name} (${parsed.smoothedStats.distanceKm} km)`);
        }
        setImportOpen(false);
      } catch (err) {
        onNotify(`Import failed: ${err instanceof Error ? err.message : 'Invalid file'}`);
      }
    }
  };

  // --- PUSHED TRAIL DETAIL SCREEN (Native App Flow) ---
  if (detailRoute) {
    const estHours = computeNaismithTimeHours(
      detailRoute.smoothedStats.distanceKm,
      detailRoute.smoothedStats.elevationGainM
    );
    const routeType = inferRouteType(detailRoute.points);
    const cautionNotes = detailRoute.notes.filter((n) => n.severity !== 'info').length;
    const otherRoutes = routes.filter((r) => r.id !== detailRoute.id);

    const handleDownloadOffline = async () => {
      setDownloading(true);
      try {
        const res = await downloadRegionTiles(detailRoute.offlineManifest, 'opentopomap', (p) =>
          setTileProgress(p)
        );
        onUpdateRoute({
          ...detailRoute,
          offlineManifest: { ...detailRoute.offlineManifest, cachedAt: new Date().toISOString() },
        });
        onRefreshDiagnostics();
        onNotify(`Offline topo saved (${res.completed - res.failed}/${res.total} tiles).`);
      } catch {
        onNotify('Offline download paused — check connection.');
      } finally {
        setDownloading(false);
      }
    };

    const handleShareLink = async () => {
      try {
        const hash = encodeRouteToShareHash(detailRoute);
        await navigator.clipboard.writeText(`${window.location.origin}${window.location.pathname}${hash}`);
        onNotify('1-tap trail link copied to clipboard.');
      } catch {
        onNotify('Clipboard unavailable — export Bundle from More menu.');
      }
    };

    const handleExportGpx = () => {
      const xml = exportCorosGpx(detailRoute, true);
      const slug = detailRoute.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      downloadFile(`${slug}.gpx`, xml, 'application/gpx+xml');
      onNotify('Exported smoothed GPX 1.1 file.');
    };

    const handleAddWpt = () => {
      if (!wptName.trim() || detailRoute.points.length === 0) return;
      const targetM = Math.max(0, Number.parseFloat(wptKm) || 0) * 1000;
      const pt =
        detailRoute.points.find((p) => (p.distM ?? 0) >= targetM) ??
        detailRoute.points[detailRoute.points.length - 1];
      const newWpt: Waypoint = {
        id: `wpt-${Date.now()}`,
        name: wptName.trim(),
        type: wptType,
        lat: pt.lat,
        lon: pt.lon,
        ele: pt.smoothEle ?? pt.ele,
        notes: wptNotes.trim() || undefined,
        distanceKm: projectWaypointDistanceKm(pt.lat, pt.lon, detailRoute.points),
      };
      onUpdateRoute({
        ...detailRoute,
        waypoints: [...detailRoute.waypoints, newWpt].sort(
          (a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0)
        ),
      });
      setWptName('');
      setWptNotes('');
      setAddWptOpen(false);
      onNotify(`Added waypoint: ${newWpt.name}`);
    };

    const handleAddNote = () => {
      if (!noteMsg.trim()) return;
      const note: TrailConditionNote = {
        id: `note-${Date.now()}`,
        author: 'You',
        createdAt: new Date().toISOString(),
        category: noteCat,
        severity: noteSev,
        message: noteMsg.trim(),
      };
      onUpdateRoute({ ...detailRoute, notes: [note, ...detailRoute.notes] });
      setNoteMsg('');
      setAddNoteOpen(false);
      onNotify('Trail condition report saved.');
    };

    return (
      <div className="screen">
        <div className="ios-back-bar">
          <button className="back-btn" onClick={() => setDetailRouteId(null)}>
            <ChevronLeft size={22} /> Trails
          </button>
          <span style={{ fontWeight: 700, fontSize: 15, maxWidth: '52%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {detailRoute.name}
          </span>
          <button
            className="round-icon-btn"
            onClick={() => {
              setSplitKm((detailRoute.smoothedStats.distanceKm / 2).toFixed(1));
              setMoreOpen(true);
            }}
            aria-label="More route actions"
          >
            <MoreHorizontal size={18} />
          </button>
        </div>

        <div className="screen-scroll" style={{ paddingTop: 14 }}>
          {/* Visual Topo Hero */}
          <div style={{ borderRadius: 20, overflow: 'hidden', position: 'relative', marginBottom: 14 }}>
            <RouteThumbnail route={detailRoute} height={175} />
            <div className="trail-card-badges">
              <span className="hero-badge">{(detailRoute.difficulty || 'trail').toUpperCase()}</span>
              {detailRoute.offlineManifest.cachedAt && (
                <span className="hero-badge offline-ok">
                  <Check size={12} /> Offline Ready
                </span>
              )}
            </div>
          </div>

          <h1 style={{ margin: 0, fontSize: 24, fontWeight: 800, letterSpacing: '-0.025em' }}>
            {detailRoute.name}
          </h1>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
            <span className="muted">{detailRoute.region || 'Custom GPX Trail'}</span>
            {cautionNotes > 0 && (
              <span className="pill" style={{ color: 'var(--warn)' }}>
                <AlertTriangle size={12} /> {cautionNotes} Trail Caution
              </span>
            )}
          </div>

          {/* 4-Column Apple Stats Strip */}
          <div className="ios-group" style={{ marginTop: 14, padding: '14px 10px' }}>
            <div className="grid-4" style={{ textAlign: 'center' }}>
              <div>
                <div className="muted" style={{ fontSize: 11 }}>Distance</div>
                <div className="tabular" style={{ fontWeight: 700, fontSize: 16 }}>
                  {detailRoute.smoothedStats.distanceKm} km
                </div>
              </div>
              <div>
                <div className="muted" style={{ fontSize: 11 }}>Gain</div>
                <div className="tabular" style={{ fontWeight: 700, fontSize: 16, color: 'var(--trail)' }}>
                  +{detailRoute.smoothedStats.elevationGainM}m
                </div>
              </div>
              <div>
                <div className="muted" style={{ fontSize: 11 }}>Est. Time</div>
                <div className="tabular" style={{ fontWeight: 700, fontSize: 15 }}>
                  {formatDurationRange(estHours)}
                </div>
              </div>
              <div>
                <div className="muted" style={{ fontSize: 11 }}>Route</div>
                <div style={{ fontWeight: 700, fontSize: 14 }}>{routeType}</div>
              </div>
            </div>
          </div>

          {/* Pre-Hike Readiness Bar (Offline Map · Summit Weather · Safety) */}
          {(() => {
            const offlineReady = Boolean(detailRoute.offlineManifest.cachedAt);
            const routeWeather =
              weatherCache && weatherCache.routeId === detailRoute.id ? weatherCache : null;
            const summitPoint = routeWeather?.points[1] ?? routeWeather?.points[0];
            const hazardCount = routeWeather?.hazards.length ?? 0;
            const safetyReady = Boolean(
              (localStorage.getItem('tp_whatsapp') || '').trim() ||
                (localStorage.getItem('tp_telegram') || '').trim() ||
                (localStorage.getItem('tp_contacts') || '').includes('@')
            );

            const handleCheckWeatherInline = async () => {
              if (routeWeather) {
                onOpenWeatherTab();
                return;
              }
              if (!isOnline) {
                onNotify('Offline — connect briefly to cache summit weather.');
                return;
              }
              setCheckingWeather(true);
              try {
                const fresh = await fetchRouteWeather(detailRoute);
                onUpdateWeather(fresh);
                onNotify(
                  fresh.hazards.length > 0
                    ? `Weather cached · ${fresh.hazards.length} advisory alert(s)!`
                    : 'Summit weather cached offline.'
                );
              } catch {
                onNotify('Weather fetch failed — check connection.');
              } finally {
                setCheckingWeather(false);
              }
            };

            return (
              <div className="ios-group" style={{ marginTop: 12, padding: '10px 8px' }}>
                <div className="grid-3" style={{ gap: 6 }}>
                  <button
                    className="btn btn-sm"
                    style={{
                      flexDirection: 'column',
                      gap: 2,
                      minHeight: 54,
                      background: offlineReady ? 'rgba(36, 138, 61, 0.12)' : 'var(--surface-alt)',
                      color: offlineReady ? 'var(--safe)' : 'var(--text)',
                    }}
                    disabled={downloading}
                    onClick={handleDownloadOffline}
                  >
                    <Download size={15} />
                    <span style={{ fontSize: 11, fontWeight: 700 }}>
                      {downloading ? 'Saving...' : offlineReady ? 'Map Ready' : 'Cache Map'}
                    </span>
                  </button>

                  <button
                    className="btn btn-sm"
                    style={{
                      flexDirection: 'column',
                      gap: 2,
                      minHeight: 54,
                      background: hazardCount > 0
                        ? 'rgba(217, 119, 6, 0.14)'
                        : routeWeather
                          ? 'rgba(36, 138, 61, 0.12)'
                          : 'var(--surface-alt)',
                      color: hazardCount > 0 ? 'var(--warn)' : routeWeather ? 'var(--safe)' : 'var(--text)',
                    }}
                    disabled={checkingWeather}
                    onClick={handleCheckWeatherInline}
                  >
                    <CloudSun size={15} />
                    <span style={{ fontSize: 11, fontWeight: 700 }}>
                      {checkingWeather
                        ? 'Checking...'
                        : summitPoint
                          ? `${Math.round(summitPoint.temperatureC)}°${hazardCount > 0 ? ' !' : ''}`
                          : 'Weather'}
                    </span>
                  </button>

                  <button
                    className="btn btn-sm"
                    style={{
                      flexDirection: 'column',
                      gap: 2,
                      minHeight: 54,
                      background: safetyReady ? 'rgba(36, 138, 61, 0.12)' : 'var(--surface-alt)',
                      color: safetyReady ? 'var(--safe)' : 'var(--warn)',
                    }}
                    onClick={onOpenSafetyTab}
                  >
                    <Shield size={15} />
                    <span style={{ fontSize: 11, fontWeight: 700 }}>
                      {safetyReady ? 'Safety OK' : 'Set Safety'}
                    </span>
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Primary CTA: Navigate (opens Pre-Start Safety Gate) */}
          <button
            className="btn btn-trail btn-block"
            style={{ marginTop: 12, minHeight: 54 }}
            onClick={() => onNavigateRoute(detailRoute.id, true)}
          >
            <Navigation size={19} />
            Start Hike
          </button>

          {/* 4 Circular iOS Quick Actions */}
          <div className="circle-action-row">
            <button className="circle-action" onClick={handleDownloadOffline} disabled={downloading}>
              <span className="circle-action-icon">
                <Download size={20} />
              </span>
              <span>{downloading ? 'Saving...' : 'Offline'}</span>
            </button>
            <button className="circle-action" onClick={handleExportGpx}>
              <span className="circle-action-icon">
                <FileUp size={20} />
              </span>
              <span>GPX</span>
            </button>
            <button className="circle-action" onClick={handleShareLink}>
              <span className="circle-action-icon">
                <Link2 size={20} />
              </span>
              <span>Share</span>
            </button>
            <button
              className="circle-action"
              onClick={() => onNavigateRoute(detailRoute.id, false)}
            >
              <span className="circle-action-icon">
                <Navigation size={20} />
              </span>
              <span>View Map</span>
            </button>
          </div>

          {tileProgress && downloading && (
            <div className="ios-group" style={{ padding: 12, marginBottom: 14 }}>
              <div className="progress-track">
                <div
                  className="progress-fill"
                  style={{
                    width: `${tileProgress.total ? Math.round((tileProgress.completed / tileProgress.total) * 100) : 0}%`,
                  }}
                />
              </div>
              <div className="muted tabular" style={{ marginTop: 6, fontSize: 12 }}>
                Caching topo tiles: {tileProgress.completed} / {tileProgress.total}
              </div>
            </div>
          )}

          {/* Segmented Detail Tabs */}
          <div className="segmented">
            <button
              className={`segmented-btn ${detailSegment === 'overview' ? 'active' : ''}`}
              onClick={() => setDetailSegment('overview')}
            >
              Overview
            </button>
            <button
              className={`segmented-btn ${detailSegment === 'waypoints' ? 'active' : ''}`}
              onClick={() => setDetailSegment('waypoints')}
            >
              Waypoints ({detailRoute.waypoints.length})
            </button>
            <button
              className={`segmented-btn ${detailSegment === 'notes' ? 'active' : ''}`}
              onClick={() => setDetailSegment('notes')}
            >
              Conditions ({detailRoute.notes.length})
            </button>
          </div>

          {detailSegment === 'overview' && (
            <>
              <div className="ios-group" style={{ marginBottom: 14 }}>
                <ElevationProfile route={detailRoute} onHoverPoint={() => {}} />
              </div>
              {detailRoute.description && (
                <div className="ios-group" style={{ padding: 16, marginBottom: 14 }}>
                  <div style={{ fontSize: 15, lineHeight: 1.5 }}>{detailRoute.description}</div>
                  {detailRoute.surface && (
                    <div className="muted" style={{ marginTop: 8 }}>
                      Surface: {detailRoute.surface}
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {detailSegment === 'waypoints' && (
            <>
              <div className="ios-group">
                {detailRoute.waypoints.length === 0 ? (
                  <div className="ios-row muted">No waypoints added yet.</div>
                ) : (
                  detailRoute.waypoints.map((w) => (
                    <div className="ios-row" key={w.id}>
                      <div>
                        <div style={{ fontWeight: 600 }}>{w.name}</div>
                        <div className="muted tabular">
                          Km {(w.distanceKm ?? 0).toFixed(1)}
                          {w.ele ? ` · ${Math.round(w.ele)}m` : ''}
                          {w.notes ? ` · ${w.notes}` : ''}
                        </div>
                      </div>
                      <button
                        className="round-icon-btn"
                        onClick={() =>
                          onUpdateRoute({
                            ...detailRoute,
                            waypoints: detailRoute.waypoints.filter((x) => x.id !== w.id),
                          })
                        }
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  ))
                )}
              </div>
              <button
                className="btn btn-secondary btn-block"
                style={{ marginTop: 12 }}
                onClick={() => setAddWptOpen(true)}
              >
                <Plus size={18} /> Add Waypoint / Aid Station
              </button>
            </>
          )}

          {detailSegment === 'notes' && (
            <>
              <div className="ios-group">
                {detailRoute.notes.length === 0 ? (
                  <div className="ios-row muted">No condition reports yet.</div>
                ) : (
                  detailRoute.notes.map((n) => (
                    <div className="ios-row" key={n.id} style={{ alignItems: 'flex-start' }}>
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 14 }}>
                          {n.category.replace('_', ' ').toUpperCase()} · {n.author}
                        </div>
                        <div style={{ fontSize: 14, marginTop: 2 }}>{n.message}</div>
                      </div>
                      <span className="pill">{n.severity}</span>
                    </div>
                  ))
                )}
              </div>
              <button
                className="btn btn-secondary btn-block"
                style={{ marginTop: 12 }}
                onClick={() => setAddNoteOpen(true)}
              >
                <Plus size={18} /> Add Trail Condition Note
              </button>
            </>
          )}
        </div>

        {/* More Route Tools Modal Sheet (Split, Merge, Bundle, Print, PMTiles) */}
        <ModalSheet open={moreOpen} title="Route Tools & Offline Storage" onClose={() => setMoreOpen(false)}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="muted">
              Storage: <strong>{diagnostics?.backend === 'capacitor-native-fs' ? 'Native FS' : 'IndexedDB'}</strong> ·{' '}
              {diagnostics?.cachedTileCount ?? 0} cached tiles
            </div>
            <div className="grid-2">
              <button
                className="btn btn-secondary"
                onClick={() => {
                  const json = exportBundleJson(detailRoute);
                  const slug = detailRoute.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
                  downloadFile(`${slug}.trailpulse.json`, json, 'application/json');
                  onNotify('Exported .trailpulse.json bundle.');
                }}
              >
                <Share2 size={17} /> Export Bundle
              </button>
              <button
                className="btn btn-secondary"
                onClick={() => {
                  setMoreOpen(false);
                  window.setTimeout(() => window.print(), 200);
                }}
              >
                <Printer size={17} /> Print Sheet
              </button>
            </div>

            <div className="grid-2" style={{ alignItems: 'end' }}>
              <div>
                <label className="muted" style={{ display: 'block', marginBottom: 4 }}>Split at km</label>
                <input className="input tabular" type="number" step="0.5" value={splitKm} onChange={(e) => setSplitKm(e.target.value)} />
              </div>
              <button
                className="btn btn-secondary"
                onClick={() => {
                  const km = Number.parseFloat(splitKm);
                  if (!Number.isFinite(km) || km <= 0 || km >= detailRoute.smoothedStats.distanceKm) {
                    onNotify('Enter a valid split km.');
                    return;
                  }
                  const [leg1, leg2] = splitRouteAtDistance(detailRoute, km);
                  onAddRoute(leg1);
                  onAddRoute(leg2);
                  setDetailRouteId(leg1.id);
                  setMoreOpen(false);
                  onNotify('Route split into Leg 1 & Leg 2.');
                }}
              >
                <Scissors size={16} /> Split
              </button>
            </div>

            {otherRoutes.length > 0 && (
              <div className="grid-2" style={{ alignItems: 'end' }}>
                <div>
                  <label className="muted" style={{ display: 'block', marginBottom: 4 }}>Merge with</label>
                  <select className="select" value={mergeTargetId} onChange={(e) => setMergeTargetId(e.target.value)}>
                    <option value="">Select route...</option>
                    {otherRoutes.map((r) => (
                      <option key={r.id} value={r.id}>{r.name}</option>
                    ))}
                  </select>
                </div>
                <button
                  className="btn btn-secondary"
                  disabled={!mergeTargetId}
                  onClick={() => {
                    const other = routes.find((r) => r.id === mergeTargetId);
                    if (!other) return;
                    const merged = mergeRoutes([detailRoute, other]);
                    onAddRoute(merged);
                    setDetailRouteId(merged.id);
                    setMoreOpen(false);
                    onNotify(`Merged: ${merged.smoothedStats.distanceKm} km`);
                  }}
                >
                  <GitMerge size={16} /> Merge
                </button>
              </div>
            )}

            <div>
              <label className="muted" style={{ display: 'block', marginBottom: 4 }}>
                Optional Local PMTiles Archive URL
              </label>
              <input
                className="input"
                placeholder="/tiles/lake-toba.pmtiles"
                value={pmtilesUrl}
                onChange={(e) => onChangePmtilesUrl(e.target.value)}
              />
            </div>
          </div>
        </ModalSheet>

        {/* Add Waypoint Sheet */}
        <ModalSheet open={addWptOpen} title="Add Waypoint" onClose={() => setAddWptOpen(false)}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <input className="input" placeholder="Name (e.g. AS2 Water Refill)" value={wptName} onChange={(e) => setWptName(e.target.value)} />
            <div className="grid-2">
              <select className="select" value={wptType} onChange={(e) => setWptType(e.target.value as WaypointType)}>
                <option value="aid_station">Aid Station</option>
                <option value="water">Water Source</option>
                <option value="checkpoint">Checkpoint</option>
                <option value="bailout">Bailout / Exit</option>
                <option value="shelter">Shelter</option>
                <option value="peak">Peak</option>
                <option value="hazard">Hazard</option>
              </select>
              <input className="input tabular" type="number" step="0.5" placeholder="Km" value={wptKm} onChange={(e) => setWptKm(e.target.value)} />
            </div>
            <input className="input" placeholder="Notes (optional)" value={wptNotes} onChange={(e) => setWptNotes(e.target.value)} />
            <button className="btn btn-primary btn-block" onClick={handleAddWpt}>Save Waypoint</button>
          </div>
        </ModalSheet>

        {/* Add Condition Note Sheet */}
        <ModalSheet open={addNoteOpen} title="Report Trail Condition" onClose={() => setAddNoteOpen(false)}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="grid-2">
              <select className="select" value={noteCat} onChange={(e) => setNoteCat(e.target.value as TrailConditionNote['category'])}>
                <option value="mud">Mud / Slippery</option>
                <option value="leeches">Leeches</option>
                <option value="water">Water Flow</option>
                <option value="river_crossing">River Crossing</option>
                <option value="fallen_tree">Fallen Tree</option>
                <option value="general">General</option>
              </select>
              <select className="select" value={noteSev} onChange={(e) => setNoteSev(e.target.value as TrailConditionNote['severity'])}>
                <option value="info">Info</option>
                <option value="caution">Caution</option>
                <option value="warning">Warning</option>
              </select>
            </div>
            <input className="input" placeholder="What should hikers know?" value={noteMsg} onChange={(e) => setNoteMsg(e.target.value)} />
            <button className="btn btn-primary btn-block" onClick={handleAddNote}>Post Note</button>
          </div>
        </ModalSheet>
      </div>
    );
  }

  const handleOnlineSearch = async (useNearMe = false) => {
    if (!isOnline) {
      onNotify('Online trail search requires internet access.');
      return;
    }
    setOnlineSearching(true);
    setOnlineSearched(true);
    try {
      let nearCoords: { lat: number; lon: number } | undefined;
      if (useNearMe) {
        if (!navigator.geolocation) {
          onNotify('Geolocation unavailable on this device.');
          setOnlineSearching(false);
          return;
        }
        nearCoords = await new Promise<{ lat: number; lon: number }>((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(
            (pos) => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
            (err) => reject(err),
            { enableHighAccuracy: true, timeout: 8000 }
          );
        });
      } else if (!onlineQuery.trim()) {
        onNotify('Enter a mountain, hill, or trail name.');
        setOnlineSearching(false);
        return;
      }

      const hits = await searchOnlineTrails(onlineQuery, nearCoords);
      setOnlineResults(hits);
      if (hits.length === 0) {
        onNotify('No named OSM hiking trails found there — try a broader area.');
      }
    } catch (err) {
      onNotify(`Search failed: ${err instanceof Error ? err.message : 'OSM unavailable'}`);
    } finally {
      setOnlineSearching(false);
    }
  };

  const handleImportOnline = async (candidate: OnlineTrailCandidate) => {
    setImportingOnlineId(candidate.id);
    try {
      const route = await importOnlineTrailToRoute(candidate);
      onAddRoute(route);
      setFeedMode('local');
      setDetailRouteId(route.id);
      onNotify(`Imported ${route.name} (${route.smoothedStats.distanceKm} km, +${route.smoothedStats.elevationGainM}m)`);
    } catch (err) {
      onNotify(`Import failed: ${err instanceof Error ? err.message : 'Network error'}`);
    } finally {
      setImportingOnlineId(null);
    }
  };

  // --- EXPLORE / DISCOVER FEED SCREEN ---
  return (
    <div className="screen">
      <div className="ios-header">
        <h1 className="ios-large-title">Trails</h1>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            className="round-icon-btn"
            onClick={onOpenOnboarding}
            aria-label="Setup & onboarding"
            title="Setup & Onboarding"
          >
            <SlidersHorizontal size={17} />
          </button>
          <button
            className="round-icon-btn"
            style={{ background: 'var(--accent)', color: '#ffffff' }}
            onClick={() => setImportOpen(true)}
            aria-label="Import GPX"
          >
            <Plus size={20} />
          </button>
        </div>
      </div>

      <div className="screen-scroll">
        {/* Segmented Switch: Saved Local Library vs Online OSM Search */}
        <div className="segmented">
          <button
            className={`segmented-btn ${feedMode === 'local' ? 'active' : ''}`}
            onClick={() => setFeedMode('local')}
          >
            My Trails ({routes.length})
          </button>
          <button
            className={`segmented-btn ${feedMode === 'online' ? 'active' : ''}`}
            onClick={() => setFeedMode('online')}
          >
            Search Online
          </button>
        </div>

        {feedMode === 'local' ? (
          <>
            <div className="search-pill">
              <Search size={17} color="var(--text-muted)" />
              <input
                placeholder="Search saved trails..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>

            <div className="chip-row">
              {(
                [
                  ['all', 'All Trails'],
                  ['ultra', 'Ultra'],
                  ['hard', 'Hard'],
                  ['offline', 'Offline Ready'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  className={`chip ${filter === id ? 'active' : ''}`}
                  onClick={() => setFilter(id)}
                >
                  {label}
                </button>
              ))}
            </div>

            {filteredRoutes.map((route) => {
              const est = formatDurationRange(
                computeNaismithTimeHours(
                  route.smoothedStats.distanceKm,
                  route.smoothedStats.elevationGainM
                )
              );
              return (
                <div
                  key={route.id}
                  className="trail-card"
                  onClick={() => {
                    onSelectRoute(route.id);
                    setDetailRouteId(route.id);
                  }}
                >
                  <div className="trail-card-hero">
                    <RouteThumbnail route={route} height={154} />
                    <div className="trail-card-badges">
                      <span className="hero-badge">{(route.difficulty || 'trail').toUpperCase()}</span>
                      {route.offlineManifest.cachedAt && (
                        <span className="hero-badge offline-ok">
                          <Check size={12} /> Offline
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="trail-card-body">
                    <h2 className="trail-card-title">{route.name}</h2>
                    <div className="trail-card-sub">{route.region || 'Imported GPX Route'}</div>
                    <div className="trail-card-metrics">
                      <span>{route.smoothedStats.distanceKm} km</span>
                      <span className="metric-dot">·</span>
                      <span style={{ color: 'var(--trail)' }}>+{route.smoothedStats.elevationGainM}m</span>
                      <span className="metric-dot">·</span>
                      <span>{est}</span>
                    </div>
                  </div>
                </div>
              );
            })}

            {filteredRoutes.length === 0 && (
              <div className="ios-group" style={{ padding: 24, textAlign: 'center' }}>
                <div style={{ fontWeight: 700, marginBottom: 6 }}>No trails match this filter</div>
                <div className="muted">Tap + to import GPX or switch to Search Online.</div>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="search-pill">
              <Search size={17} color="var(--text-muted)" />
              <input
                placeholder="Try Bukit Gasing, Broga Hill, Lake Toba..."
                value={onlineQuery}
                onChange={(e) => setOnlineQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleOnlineSearch(false);
                }}
              />
            </div>

            <div className="grid-2" style={{ marginBottom: 14 }}>
              <button
                className="btn btn-primary btn-sm"
                style={{ minHeight: 42 }}
                disabled={onlineSearching || !isOnline}
                onClick={() => handleOnlineSearch(false)}
              >
                <Search size={15} />
                {onlineSearching ? 'Searching...' : 'Search'}
              </button>
              <button
                className="btn btn-secondary btn-sm"
                style={{ minHeight: 42 }}
                disabled={onlineSearching || !isOnline}
                onClick={() => handleOnlineSearch(true)}
              >
                <LocateFixed size={15} /> Near Me
              </button>
            </div>

            {!isOnline && (
              <div className="ios-group" style={{ padding: 18, textAlign: 'center' }}>
                <div className="muted">Connect to internet to search OpenStreetMap hiking trails.</div>
              </div>
            )}

            {onlineResults.length > 0 && (
              <div className="ios-group">
                {onlineResults.map((cand) => (
                  <div className="ios-row" key={cand.id}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 15 }}>{cand.name}</div>
                      <div className="muted tabular">
                        {cand.approxDistanceKm} km · {cand.surface || 'Trail'} · {cand.region}
                      </div>
                    </div>
                    <button
                      className="btn btn-trail btn-sm"
                      disabled={importingOnlineId === cand.id}
                      onClick={() => handleImportOnline(cand)}
                    >
                      {importingOnlineId === cand.id ? 'Importing...' : 'Import'}
                    </button>
                  </div>
                ))}
              </div>
            )}

            {onlineSearched && !onlineSearching && onlineResults.length === 0 && isOnline && (
              <div className="ios-group" style={{ padding: 20, textAlign: 'center' }}>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>No matching trails found</div>
                <div className="muted">Try a broader location like &ldquo;Hulu Langat&rdquo; or &ldquo;Samosir&rdquo;.</div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Import GPX Modal Sheet */}
      <ModalSheet open={importOpen} title="Import Trail" onClose={() => setImportOpen(false)}>
        <div
          style={{
            border: '1.5px dashed var(--separator)',
            borderRadius: 16,
            padding: 28,
            textAlign: 'center',
            background: 'var(--surface-alt)',
            cursor: 'pointer',
          }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            handleFiles(e.dataTransfer.files);
          }}
          onClick={() => fileInputRef.current?.click()}
        >
          <FileUp size={28} color="var(--accent)" style={{ marginBottom: 8 }} />
          <div style={{ fontWeight: 700, fontSize: 16 }}>Select .GPX or .trailpulse.json</div>
          <div className="muted" style={{ marginTop: 4 }}>
            Automatically runs spike rejection + Savitzky-Golay + COROS hysteresis D+ smoothing
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".gpx,.json"
            multiple
            style={{ display: 'none' }}
            onChange={(e) => handleFiles(e.target.files)}
          />
        </div>
      </ModalSheet>
    </div>
  );
};
