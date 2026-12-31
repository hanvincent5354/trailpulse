import React, { useRef, useState } from 'react';
import {
  Download,
  FileUp,
  GitMerge,
  HardDrive,
  Link2,
  MapPinPlus,
  MessageSquarePlus,
  Printer,
  Scissors,
  Share2,
  Trash2,
} from 'lucide-react';
import type {
  StorageDiagnostics,
  TrailConditionNote,
  TrailRoute,
  Waypoint,
  WaypointType,
} from '../types';
import { exportCorosGpx, mergeRoutes, parseGpx, splitRouteAtDistance } from '../core/gpx/parser';
import {
  encodeRouteToShareHash,
  exportBundleJson,
  importBundleJson,
} from '../core/bundle/shareBundle';
import { downloadRegionTiles, type TileDownloadProgress } from '../core/map/offlineTiles';
import { projectWaypointDistanceKm } from '../core/gpx/math';

interface GpxToolsPanelProps {
  routes: TrailRoute[];
  activeRoute: TrailRoute;
  diagnostics: StorageDiagnostics | null;
  pmtilesUrl: string;
  onChangePmtilesUrl: (url: string) => void;
  onSelectRoute: (id: string) => void;
  onAddRoute: (route: TrailRoute) => void;
  onUpdateRoute: (route: TrailRoute) => void;
  onRefreshDiagnostics: () => void;
  onNotify: (msg: string) => void;
}

function downloadTextFile(filename: string, content: string, mime = 'application/octet-stream') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const GpxToolsPanel: React.FC<GpxToolsPanelProps> = ({
  routes,
  activeRoute,
  diagnostics,
  pmtilesUrl,
  onChangePmtilesUrl,
  onSelectRoute,
  onAddRoute,
  onUpdateRoute,
  onRefreshDiagnostics,
  onNotify,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [mergeTargetId, setMergeTargetId] = useState<string>('');
  const [splitKm, setSplitKm] = useState<string>(
    (activeRoute.smoothedStats.distanceKm / 2).toFixed(1)
  );

  // Waypoint editor state
  const [wptName, setWptName] = useState('');
  const [wptType, setWptType] = useState<WaypointType>('aid_station');
  const [wptKm, setWptKm] = useState('5.0');
  const [wptNotes, setWptNotes] = useState('');

  // Condition note state
  const [noteCategory, setNoteCategory] = useState<TrailConditionNote['category']>('mud');
  const [noteSeverity, setNoteSeverity] = useState<TrailConditionNote['severity']>('caution');
  const [noteMessage, setNoteMessage] = useState('');

  // Offline tile download state
  const [tileProgress, setTileProgress] = useState<TileDownloadProgress | null>(null);
  const [downloadingTiles, setDownloadingTiles] = useState(false);

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    for (const file of Array.from(files)) {
      const text = await file.text();
      try {
        if (file.name.endsWith('.json') || file.name.endsWith('.trailpulse.json')) {
          const imported = importBundleJson(text);
          onAddRoute(imported);
          onNotify(`Imported TrailPulse bundle: ${imported.name}`);
        } else {
          const parsed = parseGpx(text, file.name.replace(/\.gpx$/i, ''));
          onAddRoute(parsed);
          onNotify(
            `Imported GPX: ${parsed.name} (${parsed.smoothedStats.distanceKm}km, +${parsed.smoothedStats.elevationGainM}m)`
          );
        }
      } catch (err) {
        onNotify(`Import failed: ${err instanceof Error ? err.message : 'Invalid file'}`);
      }
    }
  };

  const handleExportCorosGpx = () => {
    const xml = exportCorosGpx(activeRoute, true);
    const safeName = activeRoute.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    downloadTextFile(`${safeName}-coros.gpx`, xml, 'application/gpx+xml');
    onNotify('Exported COROS-calibrated GPX 1.1 file.');
  };

  const handleExportBundle = () => {
    const json = exportBundleJson(activeRoute);
    const safeName = activeRoute.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    downloadTextFile(`${safeName}.trailpulse.json`, json, 'application/json');
    onNotify('Exported self-contained TrailPulse route bundle.');
  };

  const handleCopyShareLink = async () => {
    try {
      const hash = encodeRouteToShareHash(activeRoute);
      const url = `${window.location.origin}${window.location.pathname}${hash}`;
      await navigator.clipboard.writeText(url);
      onNotify('Copied 1-tap share link! Friends can open & cache in one tap.');
    } catch {
      onNotify('Could not access clipboard — use Export Bundle (.trailpulse.json) instead.');
    }
  };

  const handleMerge = () => {
    const other = routes.find((r) => r.id === mergeTargetId);
    if (!other) return;
    const merged = mergeRoutes([activeRoute, other]);
    onAddRoute(merged);
    onNotify(`Merged route created: ${merged.smoothedStats.distanceKm} km`);
  };

  const handleSplit = () => {
    const km = Number.parseFloat(splitKm);
    if (!Number.isFinite(km) || km <= 0 || km >= activeRoute.smoothedStats.distanceKm) {
      onNotify('Enter a split distance between 0 and total route distance.');
      return;
    }
    const [leg1, leg2] = splitRouteAtDistance(activeRoute, km);
    onAddRoute(leg1);
    onAddRoute(leg2);
    onSelectRoute(leg1.id);
    onNotify(`Split into Leg 1 (${leg1.smoothedStats.distanceKm}km) & Leg 2 (${leg2.smoothedStats.distanceKm}km).`);
  };

  const handleAddWaypoint = () => {
    if (!wptName.trim() || activeRoute.points.length === 0) return;
    const targetM = Math.max(0, Number.parseFloat(wptKm) || 0) * 1000;
    const pt =
      activeRoute.points.find((p) => (p.distM ?? 0) >= targetM) ??
      activeRoute.points[activeRoute.points.length - 1];

    const newWpt: Waypoint = {
      id: `wpt-${Date.now()}`,
      name: wptName.trim(),
      type: wptType,
      lat: pt.lat,
      lon: pt.lon,
      ele: pt.smoothEle ?? pt.ele,
      notes: wptNotes.trim() || undefined,
      distanceKm: projectWaypointDistanceKm(pt.lat, pt.lon, activeRoute.points),
    };

    const updated: TrailRoute = {
      ...activeRoute,
      waypoints: [...activeRoute.waypoints, newWpt].sort(
        (a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0)
      ),
    };
    onUpdateRoute(updated);
    setWptName('');
    setWptNotes('');
    onNotify(`Added waypoint: ${newWpt.name}`);
  };

  const handleDeleteWaypoint = (id: string) => {
    onUpdateRoute({
      ...activeRoute,
      waypoints: activeRoute.waypoints.filter((w) => w.id !== id),
    });
  };

  const handleAddConditionNote = () => {
    if (!noteMessage.trim()) return;
    const note: TrailConditionNote = {
      id: `note-${Date.now()}`,
      author: 'You',
      createdAt: new Date().toISOString(),
      category: noteCategory,
      severity: noteSeverity,
      message: noteMessage.trim(),
    };
    onUpdateRoute({
      ...activeRoute,
      notes: [note, ...activeRoute.notes],
    });
    setNoteMessage('');
    onNotify('Trail condition note saved offline.');
  };

  const handleDownloadOfflineTiles = async () => {
    setDownloadingTiles(true);
    try {
      const res = await downloadRegionTiles(activeRoute.offlineManifest, 'opentopomap', (p) =>
        setTileProgress(p)
      );
      onUpdateRoute({
        ...activeRoute,
        offlineManifest: {
          ...activeRoute.offlineManifest,
          cachedAt: new Date().toISOString(),
        },
      });
      onRefreshDiagnostics();
      onNotify(
        `Offline topo pack ready: ${res.completed - res.failed}/${res.total} tiles stored (${res.skippedCached} already cached).`
      );
    } catch {
      onNotify('Tile download interrupted (check internet connection).');
    } finally {
      setDownloadingTiles(false);
    }
  };

  const otherRoutes = routes.filter((r) => r.id !== activeRoute.id);

  return (
    <div className="scroll-panel">
      {/* 1. Drag & Drop GPX / Bundle Import + Export */}
      <div className="card">
        <h3 className="card-title">
          <span>GPX & Route Bundle Workflow</span>
          <span className="pill">Zero Account Wall</span>
        </h3>
        <div
          className="dropzone"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            handleFiles(e.dataTransfer.files);
          }}
          onClick={() => fileInputRef.current?.click()}
        >
          <FileUp size={26} style={{ marginBottom: 6, color: 'var(--accent)' }} />
          <div style={{ fontWeight: 800, fontSize: 15 }}>
            Drop `.gpx` or `.trailpulse.json` here — or tap to import
          </div>
          <div className="muted" style={{ marginTop: 4 }}>
            Auto-runs Savitzky-Golay smoothing + COROS hysteresis D+ math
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

        <div className="grid-2" style={{ marginTop: 12 }}>
          <button className="btn btn-primary" onClick={handleExportCorosGpx}>
            <Download size={17} />
            Export GPX 1.1
          </button>
          <button className="btn btn-secondary" onClick={() => window.print()}>
            <Printer size={17} />
            Print Topo Sheet
          </button>
          <button className="btn btn-secondary" onClick={handleCopyShareLink}>
            <Link2 size={17} />
            1-Tap Share Link
          </button>
          <button className="btn btn-secondary" onClick={handleExportBundle}>
            <Share2 size={17} />
            Export Bundle
          </button>
        </div>
      </div>

      {/* 2. Offline Region Cache & Storage Persistence */}
      <div className="card">
        <h3 className="card-title">
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <HardDrive size={18} /> Offline Topo Pack & Storage Health
          </span>
          <span
            className="pill"
            style={{
              borderColor: diagnostics?.persisted ? 'var(--safe)' : 'var(--warn)',
              color: diagnostics?.persisted ? 'var(--safe)' : 'var(--warn)',
            }}
          >
            {diagnostics?.backend === 'capacitor-native-fs'
              ? 'Native FS (Eviction-Proof)'
              : diagnostics?.persisted
                ? 'IDB Persisted'
                : 'IDB Web Storage'}
          </span>
        </h3>

        <div className="muted" style={{ marginBottom: 10 }}>
          Route region: z{activeRoute.offlineManifest.minZoom}–z{activeRoute.offlineManifest.maxZoom}{' '}
          (~{activeRoute.offlineManifest.estimatedTiles} tiles / ~{activeRoute.offlineManifest.estimatedSizeMb} MB) ·{' '}
          Cached tiles: <strong>{diagnostics?.cachedTileCount ?? 0}</strong>
          {activeRoute.offlineManifest.cachedAt
            ? ` · Last cached ${new Date(activeRoute.offlineManifest.cachedAt).toLocaleTimeString()}`
            : ''}
        </div>

        {tileProgress && (
          <div style={{ marginBottom: 10 }}>
            <div className="progress-track">
              <div
                className="progress-fill"
                style={{
                  width: `${tileProgress.total ? Math.round((tileProgress.completed / tileProgress.total) * 100) : 0}%`,
                }}
              />
            </div>
            <div className="muted" style={{ marginTop: 4, fontSize: 12 }}>
              {tileProgress.completed} / {tileProgress.total} tiles ({tileProgress.failed} failed)
            </div>
          </div>
        )}

        <button
          className="btn btn-safe btn-block"
          onClick={handleDownloadOfflineTiles}
          disabled={downloadingTiles}
        >
          <Download size={18} />
          {downloadingTiles ? 'Caching Topo Tiles to Persistent Storage...' : 'Download Offline Topo Pack for This Trail'}
        </button>

        <div style={{ marginTop: 12 }}>
          <label className="muted" style={{ display: 'block', marginBottom: 4, fontWeight: 700 }}>
            Optional Local / Self-Hosted PMTiles Archive URL (e.g. `/tiles/malaysia.pmtiles`):
          </label>
          <input
            className="input"
            placeholder="https://... or /tiles/sumatra-malaysia.pmtiles"
            value={pmtilesUrl}
            onChange={(e) => onChangePmtilesUrl(e.target.value)}
          />
        </div>
      </div>

      {/* 3. Instant Merge & Split */}
      <div className="card">
        <h3 className="card-title">Instant Route Merge & Split</h3>
        <div className="grid-2">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label className="muted" style={{ fontWeight: 700 }}>
              Split at distance (km):
            </label>
            <input
              className="input"
              type="number"
              step="0.5"
              value={splitKm}
              onChange={(e) => setSplitKm(e.target.value)}
            />
            <button className="btn btn-secondary" onClick={handleSplit}>
              <Scissors size={16} /> Split Route
            </button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label className="muted" style={{ fontWeight: 700 }}>
              Append another route:
            </label>
            <select
              className="select"
              value={mergeTargetId}
              onChange={(e) => setMergeTargetId(e.target.value)}
            >
              <option value="">Select route to append...</option>
              {otherRoutes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            <button className="btn btn-secondary" onClick={handleMerge} disabled={!mergeTargetId}>
              <GitMerge size={16} /> Merge Routes
            </button>
          </div>
        </div>
      </div>

      {/* 4. Waypoints & Checkpoints Editor */}
      <div className="card">
        <h3 className="card-title">
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <MapPinPlus size={18} /> Waypoints, Aid Stations & Bailouts ({activeRoute.waypoints.length})
          </span>
        </h3>

        <div className="grid-2" style={{ marginBottom: 8 }}>
          <input
            className="input"
            placeholder="Name (e.g. AS3 Water / Bailout)"
            value={wptName}
            onChange={(e) => setWptName(e.target.value)}
          />
          <select
            className="select"
            value={wptType}
            onChange={(e) => setWptType(e.target.value as WaypointType)}
          >
            <option value="aid_station">Aid Station</option>
            <option value="water">Water Source</option>
            <option value="checkpoint">Checkpoint</option>
            <option value="bailout">Bailout / Exit</option>
            <option value="shelter">Shelter / Camp</option>
            <option value="peak">Peak / Summit</option>
            <option value="junction">Junction</option>
            <option value="hazard">Hazard</option>
          </select>
        </div>
        <div className="grid-2" style={{ marginBottom: 10 }}>
          <input
            className="input"
            type="number"
            step="0.5"
            placeholder="Km along route"
            value={wptKm}
            onChange={(e) => setWptKm(e.target.value)}
          />
          <input
            className="input"
            placeholder="Notes (cutoff, filter needed...)"
            value={wptNotes}
            onChange={(e) => setWptNotes(e.target.value)}
          />
        </div>
        <button className="btn btn-primary btn-sm" onClick={handleAddWaypoint}>
          <MapPinPlus size={16} /> Add Waypoint on Route
        </button>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
          {activeRoute.waypoints.map((w) => (
            <div className="list-item" key={w.id}>
              <div>
                <div style={{ fontWeight: 800, fontSize: 14 }}>
                  {w.name}{' '}
                  <span className="pill" style={{ marginLeft: 4 }}>
                    {w.type.replace('_', ' ')}
                  </span>
                </div>
                <div className="muted">
                  Km {(w.distanceKm ?? 0).toFixed(1)}
                  {w.ele ? ` · ${Math.round(w.ele)}m` : ''}
                  {w.notes ? ` — ${w.notes}` : ''}
                </div>
              </div>
              <button
                className="icon-btn"
                onClick={() => handleDeleteWaypoint(w.id)}
                title="Delete waypoint"
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* 5. Community Trail Condition Notes */}
      <div className="card">
        <h3 className="card-title">
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <MessageSquarePlus size={18} /> Trail Condition Notes ({activeRoute.notes.length})
          </span>
        </h3>
        <div className="grid-2" style={{ marginBottom: 8 }}>
          <select
            className="select"
            value={noteCategory}
            onChange={(e) => setNoteCategory(e.target.value as TrailConditionNote['category'])}
          >
            <option value="mud">Mud / Slippery</option>
            <option value="leeches">Leeches</option>
            <option value="water">Water Source Flow</option>
            <option value="river_crossing">River Crossing</option>
            <option value="fallen_tree">Fallen Tree / Blocked</option>
            <option value="surface">Trail Surface</option>
            <option value="general">General</option>
          </select>
          <select
            className="select"
            value={noteSeverity}
            onChange={(e) => setNoteSeverity(e.target.value as TrailConditionNote['severity'])}
          >
            <option value="info">Info</option>
            <option value="caution">Caution</option>
            <option value="warning">Warning</option>
          </select>
        </div>
        <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
          <input
            className="input"
            placeholder="e.g. River knee-deep after rain, leeches active at Km 6..."
            value={noteMessage}
            onChange={(e) => setNoteMessage(e.target.value)}
          />
          <button className="btn btn-primary btn-sm" onClick={handleAddConditionNote}>
            Add
          </button>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {activeRoute.notes.map((n) => (
            <div className="list-item" key={n.id}>
              <div>
                <div style={{ fontWeight: 800, fontSize: 13 }}>
                  [{n.category.toUpperCase()}] {n.author}{' '}
                  <span className="muted">· {new Date(n.createdAt).toLocaleDateString()}</span>
                </div>
                <div style={{ fontSize: 14, marginTop: 2 }}>{n.message}</div>
              </div>
              <span className="pill">{n.severity}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
