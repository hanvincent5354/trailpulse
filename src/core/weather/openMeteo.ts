import type {
  RouteWeatherCache,
  TrailRoute,
  WeatherHazard,
  WeatherPointForecast,
} from '../../types';

const WMO_DESCRIPTIONS: Record<number, string> = {
  0: 'Clear sky',
  1: 'Mainly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Fog / Ridge mist',
  48: 'Rime fog',
  51: 'Light drizzle',
  53: 'Moderate drizzle',
  55: 'Dense drizzle',
  61: 'Light rain',
  63: 'Moderate rain',
  65: 'Heavy rain',
  80: 'Rain showers',
  81: 'Heavy showers',
  82: 'Violent rain showers',
  95: 'Thunderstorm',
  96: 'Thunderstorm w/ hail',
  99: 'Severe thunderstorm',
};

export function describeWmoCode(code: number): string {
  return WMO_DESCRIPTIONS[code] ?? `Weather code ${code}`;
}

export function evaluateWeatherHazards(points: WeatherPointForecast[]): WeatherHazard[] {
  const hazards: WeatherHazard[] = [];

  for (const pt of points) {
    const next6hStorm = pt.hourlyNext6h.some((h) => h.weatherCode >= 95);
    const maxNext6hPrecip = Math.max(pt.precipitationMm, ...pt.hourlyNext6h.map((h) => h.precipMm));
    const maxNext6hGust = Math.max(pt.windGustKmh, ...pt.hourlyNext6h.map((h) => h.windGustKmh));

    // 1. Thunderstorm / Lightning
    if (pt.weatherCode >= 95 || next6hStorm || ((pt.capeJkg ?? 0) >= 1200 && pt.precipitationProbPct >= 50)) {
      hazards.push({
        id: `storm-${pt.label}`,
        severity: 'danger',
        type: 'thunderstorm',
        location: pt.label,
        title: `Lightning & Thunderstorm Risk at ${pt.label}`,
        detail: `Storm cells detected (WMO ${pt.weatherCode}, ${pt.precipitationProbPct}% precip prob). Avoid exposed ridges & summits.`,
      });
    }

    // 2. Heavy Rain (Flash flood / river crossing / slick clay)
    if (maxNext6hPrecip >= 5) {
      hazards.push({
        id: `rain-${pt.label}`,
        severity: maxNext6hPrecip >= 12 ? 'danger' : 'warning',
        type: 'heavy_rain',
        location: pt.label,
        title: `${maxNext6hPrecip >= 12 ? 'Torrential' : 'Heavy'} Rain (${maxNext6hPrecip.toFixed(1)} mm/h)`,
        detail: `Expect rising river crossings (kepala air risk), mud, and reduced visibility near ${pt.label}.`,
      });
    }

    // 3. Ridge Wind Gusts
    if (maxNext6hGust >= 45) {
      hazards.push({
        id: `wind-${pt.label}`,
        severity: maxNext6hGust >= 65 ? 'danger' : 'warning',
        type: 'high_wind',
        location: pt.label,
        title: `High Ridge Gusts (${Math.round(maxNext6hGust)} km/h)`,
        detail: `Strong wind gusts forecast at ${pt.label} (${Math.round(pt.elevationM)}m). Pack wind shell & secure poles.`,
      });
    }

    // 4. Tropical Heat Index
    if (pt.apparentTempC >= 35) {
      hazards.push({
        id: `heat-${pt.label}`,
        severity: pt.apparentTempC >= 40 ? 'danger' : 'warning',
        type: 'heat_index',
        location: pt.label,
        title: `High Heat Index (${Math.round(pt.apparentTempC)}°C feels-like)`,
        detail: `Elevated dehydration & heatstroke risk at ${pt.label}. Increase electrolytes & sodium intake.`,
      });
    }
  }

  return hazards;
}

interface OpenMeteoResponse {
  current?: {
    temperature_2m: number;
    apparent_temperature: number;
    wind_speed_10m: number;
    wind_gusts_10m: number;
    precipitation: number;
    weather_code: number;
  };
  hourly?: {
    time: string[];
    temperature_2m: number[];
    precipitation: number[];
    precipitation_probability: number[];
    wind_gusts_10m: number[];
    weather_code: number[];
    cape?: number[];
  };
}

async function fetchPointForecast(
  label: string,
  lat: number,
  lon: number,
  elevationM: number,
  fetchFn: typeof fetch = fetch
): Promise<WeatherPointForecast> {
  const params = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lon.toFixed(4),
    elevation: Math.round(elevationM).toString(),
    current:
      'temperature_2m,apparent_temperature,wind_speed_10m,wind_gusts_10m,precipitation,weather_code',
    hourly:
      'temperature_2m,precipitation,precipitation_probability,wind_gusts_10m,weather_code,cape',
    forecast_days: '1',
    timezone: 'auto',
  });

  const res = await fetchFn(`https://api.open-meteo.com/v1/forecast?${params.toString()}`);
  if (!res.ok) {
    throw new Error(`Open-Meteo HTTP ${res.status}`);
  }
  const data = (await res.json()) as OpenMeteoResponse;
  const curr = data.current;
  const hourly = data.hourly;

  const nowIdx = 0;
  const next6h = [];
  if (hourly?.time) {
    for (let i = nowIdx; i < Math.min(hourly.time.length, nowIdx + 6); i++) {
      next6h.push({
        time: hourly.time[i],
        tempC: hourly.temperature_2m[i] ?? 0,
        precipMm: hourly.precipitation[i] ?? 0,
        precipProbPct: hourly.precipitation_probability[i] ?? 0,
        windGustKmh: hourly.wind_gusts_10m[i] ?? 0,
        weatherCode: hourly.weather_code[i] ?? 0,
      });
    }
  }

  const weatherCode = curr?.weather_code ?? next6h[0]?.weatherCode ?? 0;

  return {
    label,
    lat,
    lon,
    elevationM,
    temperatureC: curr?.temperature_2m ?? next6h[0]?.tempC ?? 24,
    apparentTempC: curr?.apparent_temperature ?? curr?.temperature_2m ?? 26,
    windSpeedKmh: curr?.wind_speed_10m ?? 8,
    windGustKmh: curr?.wind_gusts_10m ?? next6h[0]?.windGustKmh ?? 12,
    precipitationMm: curr?.precipitation ?? 0,
    precipitationProbPct: next6h[0]?.precipProbPct ?? 0,
    weatherCode,
    weatherSummary: describeWmoCode(weatherCode),
    capeJkg: hourly?.cape?.[0],
    hourlyNext6h: next6h,
  };
}

/**
 * Fetches hyperlocal weather for Start, Summit/High-Point, and a key Checkpoint along the route.
 */
export async function fetchRouteWeather(
  route: TrailRoute,
  fetchFn: typeof fetch = fetch
): Promise<RouteWeatherCache> {
  if (route.points.length === 0) {
    throw new Error('Route has no points for weather lookup');
  }

  const startPt = route.points[0];
  let summitPt = route.points[0];
  for (const p of route.points) {
    if ((p.smoothEle ?? p.ele) > (summitPt.smoothEle ?? summitPt.ele)) {
      summitPt = p;
    }
  }

  const targets: Array<{ label: string; lat: number; lon: number; ele: number }> = [
    {
      label: 'Trailhead / Start',
      lat: startPt.lat,
      lon: startPt.lon,
      ele: startPt.smoothEle ?? startPt.ele,
    },
    {
      label: `High Point (${Math.round(summitPt.smoothEle ?? summitPt.ele)}m)`,
      lat: summitPt.lat,
      lon: summitPt.lon,
      ele: summitPt.smoothEle ?? summitPt.ele,
    },
  ];

  // Add first Aid Station or Midpoint if distinct
  const keyWpt = route.waypoints.find((w) => w.type === 'aid_station' || w.type === 'bailout');
  if (keyWpt) {
    targets.push({
      label: keyWpt.name,
      lat: keyWpt.lat,
      lon: keyWpt.lon,
      ele: keyWpt.ele ?? summitPt.ele,
    });
  }

  const points = await Promise.all(
    targets.map((t) => fetchPointForecast(t.label, t.lat, t.lon, t.ele, fetchFn))
  );

  return {
    routeId: route.id,
    fetchedAt: new Date().toISOString(),
    points,
    hazards: evaluateWeatherHazards(points),
  };
}

/**
 * Human-readable staleness badge info for cached offline weather.
 */
export function getWeatherStaleness(
  fetchedAtIso: string,
  nowMs = Date.now()
): { label: string; minutesAgo: number; level: 'fresh' | 'aging' | 'stale' } {
  const diffMin = Math.max(0, Math.floor((nowMs - new Date(fetchedAtIso).getTime()) / 60000));
  const label =
    diffMin < 1
      ? 'Updated just now'
      : diffMin < 60
        ? `Updated ${diffMin} min ago`
        : `Updated ${(diffMin / 60).toFixed(1)} hr ago`;

  const level = diffMin <= 30 ? 'fresh' : diffMin <= 180 ? 'aging' : 'stale';
  return { label, minutesAgo: diffMin, level };
}
