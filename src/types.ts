export type WaypointType =
  | 'aid_station'
  | 'water'
  | 'checkpoint'
  | 'bailout'
  | 'shelter'
  | 'peak'
  | 'junction'
  | 'hazard';

export interface TrackPoint {
  lat: number;
  lon: number;
  ele: number;
  time?: string;
  /** Cumulative 3D distance from start in meters (populated by analyzer) */
  distM?: number;
  /** Smoothed elevation in meters */
  smoothEle?: number;
  /** Local grade percentage */
  gradePct?: number;
}

export interface Waypoint {
  id: string;
  name: string;
  lat: number;
  lon: number;
  ele?: number;
  type: WaypointType;
  notes?: string;
  /** Computed distance along route in km */
  distanceKm?: number;
}

export interface TrailConditionNote {
  id: string;
  author: string;
  createdAt: string;
  category: 'mud' | 'water' | 'leeches' | 'fallen_tree' | 'river_crossing' | 'surface' | 'general';
  severity: 'info' | 'caution' | 'warning';
  message: string;
  distanceKm?: number;
}

export interface PhotoMeta {
  id: string;
  caption: string;
  lat: number;
  lon: number;
  takenAt: string;
  distanceKm?: number;
  /** Optional small inline data URL or external URL */
  thumbnailUrl?: string;
}

export interface OfflineRegionManifest {
  bbox: [number, number, number, number]; // [minLon, minLat, maxLon, maxLat]
  minZoom: number;
  maxZoom: number;
  estimatedTiles: number;
  estimatedSizeMb: number;
  tileSourceId: 'opentopomap' | 'osm' | 'pmtiles_local';
  cachedAt?: string;
}

export interface ElevationStats {
  distanceKm: number;
  distance2DKm: number;
  elevationGainM: number;
  elevationLossM: number;
  minEleM: number;
  maxEleM: number;
  maxGradePct: number;
  outliersRejected: number;
}

export interface SmoothingOptions {
  /** Window size for Savitzky-Golay filter (odd: 5, 7, 9, 11) */
  sgWindow: number;
  /** Hysteresis deadband threshold in meters (COROS-like: 3m-5m) */
  hysteresisThresholdM: number;
  /** Max allowed vertical jump between adjacent points in meters */
  maxSingleJumpM: number;
  /** Optional Douglas-Peucker epsilon in meters (0 = disabled) */
  simplifyEpsilonM: number;
}

export interface TrailRoute {
  id: string;
  name: string;
  description?: string;
  region?: string;
  difficulty?: 'easy' | 'moderate' | 'hard' | 'ultra';
  surface?: string;
  createdAt: string;
  points: TrackPoint[];
  waypoints: Waypoint[];
  notes: TrailConditionNote[];
  photos: PhotoMeta[];
  rawStats: ElevationStats;
  smoothedStats: ElevationStats;
  smoothingOptions: SmoothingOptions;
  offlineManifest: OfflineRegionManifest;
}

export interface TrailBundle {
  schemaVersion: 1;
  exportedAt: string;
  app: 'TrailPulse';
  route: {
    id: string;
    name: string;
    description?: string;
    region?: string;
    difficulty?: TrailRoute['difficulty'];
    surface?: string;
    gpxXml: string;
    waypoints: Waypoint[];
    notes: TrailConditionNote[];
    photos: PhotoMeta[];
    offlineManifest: OfflineRegionManifest;
  };
}

export interface WeatherPointForecast {
  label: string;
  lat: number;
  lon: number;
  elevationM: number;
  temperatureC: number;
  apparentTempC: number;
  windSpeedKmh: number;
  windGustKmh: number;
  precipitationMm: number;
  precipitationProbPct: number;
  weatherCode: number;
  weatherSummary: string;
  capeJkg?: number;
  hourlyNext6h: Array<{
    time: string;
    tempC: number;
    precipMm: number;
    precipProbPct: number;
    windGustKmh: number;
    weatherCode: number;
  }>;
}

export interface WeatherHazard {
  id: string;
  severity: 'advisory' | 'warning' | 'danger';
  type: 'thunderstorm' | 'heavy_rain' | 'high_wind' | 'heat_index';
  location: string;
  title: string;
  detail: string;
}

export interface RouteWeatherCache {
  routeId: string;
  fetchedAt: string;
  points: WeatherPointForecast[];
  hazards: WeatherHazard[];
}

export type SafetyStatusType = 'safe' | 'delayed' | 'emergency';

export interface SafetyCheckInPayload {
  id: string;
  type: SafetyStatusType;
  hikerName: string;
  trailName: string;
  timestamp: string;
  lat: number | null;
  lon: number | null;
  accuracyM?: number | null;
  batteryPct: number | null;
  completedKm: number;
  remainingKm: number;
  newEtaIso?: string;
  message?: string;
  emergencyContacts: string[];
  telegramChatIds?: string[];
  whatsappPhone?: string;
  watchdogSessionId?: string;
}

export interface QueuedSafetyItem {
  payload: SafetyCheckInPayload;
  queuedAt: string;
  attempts: number;
  nextRetryAt: number;
  lastError?: string;
  status: 'pending' | 'sending' | 'sent' | 'failed';
}

export interface WatchdogSession {
  id: string;
  hikerName: string;
  trailName: string;
  emergencyContacts: string[];
  telegramChatIds?: string[];
  armedAt: string;
  expectedCheckInAt: string;
  graceMinutes: number;
  lastCheckInAt: string;
  lastLat: number | null;
  lastLon: number | null;
  lastBatteryPct: number | null;
  remainingKm: number;
  status: 'armed' | 'overdue_notified' | 'disarmed';
  overdueTriggeredAt?: string;
}

export interface StorageDiagnostics {
  backend: 'capacitor-native-fs' | 'indexeddb-opfs' | 'memory-fallback';
  persisted: boolean;
  usageMb: number;
  quotaMb: number;
  cachedTileCount: number;
  cachedRouteCount: number;
}
