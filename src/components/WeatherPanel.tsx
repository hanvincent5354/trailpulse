import React, { useState } from 'react';
import {
  AlertTriangle,
  CloudRain,
  RefreshCw,
  Thermometer,
  Wind,
} from 'lucide-react';
import type { RouteWeatherCache, TrailRoute } from '../types';
import { fetchRouteWeather, getWeatherStaleness } from '../core/weather/openMeteo';

interface WeatherPanelProps {
  route: TrailRoute;
  weatherCache: RouteWeatherCache | null;
  isOnline: boolean;
  onUpdateWeather: (cache: RouteWeatherCache) => void;
  onNotify: (msg: string) => void;
}

export const WeatherPanel: React.FC<WeatherPanelProps> = ({
  route,
  weatherCache,
  isOnline,
  onUpdateWeather,
  onNotify,
}) => {
  const [loading, setLoading] = useState(false);

  const handleRefresh = async () => {
    setLoading(true);
    try {
      const fresh = await fetchRouteWeather(route);
      onUpdateWeather(fresh);
      onNotify(`Weather refreshed & cached offline for ${fresh.points.length} trail zones.`);
    } catch (err) {
      onNotify(
        `Weather refresh failed (${err instanceof Error ? err.message : 'offline'}). Showing cached forecast.`
      );
    } finally {
      setLoading(false);
    }
  };

  const staleness = weatherCache ? getWeatherStaleness(weatherCache.fetchedAt) : null;

  return (
    <div className="scroll-panel">
      <div className="card">
        <div className="card-title">
          <span>Hyperlocal Ridge & Trail Weather</span>
          {staleness && (
            <span
              className="pill"
              style={{
                borderColor:
                  staleness.level === 'fresh'
                    ? 'var(--safe)'
                    : staleness.level === 'aging'
                      ? 'var(--warn)'
                      : 'var(--danger)',
                color:
                  staleness.level === 'fresh'
                    ? 'var(--safe)'
                    : staleness.level === 'aging'
                      ? 'var(--warn)'
                      : 'var(--danger)',
              }}
            >
              {staleness.label}
            </span>
          )}
        </div>
        <div className="muted" style={{ marginBottom: 12 }}>
          Powered by Open-Meteo (elevation-adjusted for Start, Summit & Checkpoints). Automatically
          cached offline for zero-signal ridges.
        </div>
        <button
          className="btn btn-primary btn-block"
          onClick={handleRefresh}
          disabled={loading || !isOnline}
        >
          <RefreshCw size={18} />
          {loading
            ? 'Fetching Elevation-Adjusted Forecast...'
            : isOnline
              ? 'Refresh Live Trail Weather'
              : 'Offline — Showing Last Cached Forecast'}
        </button>
      </div>

      {/* Hazard Alerts */}
      {weatherCache && weatherCache.hazards.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {weatherCache.hazards.map((h) => (
            <div
              key={h.id}
              className={`hazard-banner ${h.severity === 'danger' ? 'danger' : 'warning'}`}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800 }}>
                <AlertTriangle size={18} />
                {h.title}
              </div>
              <div style={{ fontSize: 13 }}>{h.detail}</div>
            </div>
          ))}
        </div>
      )}

      {weatherCache && weatherCache.hazards.length === 0 && (
        <div className="card" style={{ borderColor: 'var(--safe)' }}>
          <strong style={{ color: 'var(--safe)' }}>No active severe weather hazards detected</strong>
          <div className="muted" style={{ marginTop: 4 }}>
            Thunderstorm, heavy rain (≥5mm/h), high ridge wind (≥45km/h), and heat index (≥35°C)
            monitors are clear.
          </div>
        </div>
      )}

      {/* Per-Zone Forecasts */}
      {weatherCache ? (
        weatherCache.points.map((pt) => (
          <div className="card" key={pt.label}>
            <div className="card-title">
              <span>{pt.label}</span>
              <span className="pill">{Math.round(pt.elevationM)}m ASL</span>
            </div>
            <div style={{ fontWeight: 700, marginBottom: 10, color: 'var(--accent)' }}>
              {pt.weatherSummary}
            </div>
            <div className="grid-3">
              <div className="list-item" style={{ flexDirection: 'column', gap: 2 }}>
                <span className="muted" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <Thermometer size={14} /> Temp / Feels
                </span>
                <strong>
                  {pt.temperatureC.toFixed(1)}°C / {pt.apparentTempC.toFixed(1)}°C
                </strong>
              </div>
              <div className="list-item" style={{ flexDirection: 'column', gap: 2 }}>
                <span className="muted" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <Wind size={14} /> Wind / Gust
                </span>
                <strong>
                  {Math.round(pt.windSpeedKmh)} / {Math.round(pt.windGustKmh)} km/h
                </strong>
              </div>
              <div className="list-item" style={{ flexDirection: 'column', gap: 2 }}>
                <span className="muted" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <CloudRain size={14} /> Rain / Prob
                </span>
                <strong>
                  {pt.precipitationMm.toFixed(1)}mm ({pt.precipitationProbPct}%)
                </strong>
              </div>
            </div>

            {pt.hourlyNext6h.length > 0 && (
              <div style={{ marginTop: 12, overflowX: 'auto' }}>
                <div className="muted" style={{ fontWeight: 700, marginBottom: 6 }}>
                  Next 6 Hours:
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  {pt.hourlyNext6h.map((h) => (
                    <div
                      key={h.time}
                      style={{
                        minWidth: 74,
                        padding: 8,
                        borderRadius: 8,
                        background: 'var(--surface-alt)',
                        border: '1px solid var(--border)',
                        textAlign: 'center',
                        fontSize: 12,
                      }}
                    >
                      <div className="muted">{h.time.slice(11, 16)}</div>
                      <div style={{ fontWeight: 800, margin: '2px 0' }}>{Math.round(h.tempC)}°C</div>
                      <div>{h.precipMm.toFixed(1)}mm</div>
                      <div className="muted">{Math.round(h.windGustKmh)}km/h</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ))
      ) : (
        <div className="card">
          <div className="muted">
            No forecast cached for this route yet. Tap <strong>Refresh Live Trail Weather</strong>{' '}
            before heading into the jungle dead zone.
          </div>
        </div>
      )}
    </div>
  );
};
