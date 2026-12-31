import type { SafetyStatusType } from '../../types';

export interface WhatsAppShareInput {
  phone?: string;
  type: SafetyStatusType;
  hikerName: string;
  trailName: string;
  lat: number | null;
  lon: number | null;
  batteryPct: number | null;
  completedKm: number;
  remainingKm: number;
  newEtaIso?: string;
  message?: string;
}

/**
 * Tier A WhatsApp integration (Zero API / Zero Business Account needed).
 * Generates a pre-filled `https://wa.me/...` deep link containing the hiker's
 * Google Maps pin, trail progress, battery %, and status message.
 */
export function buildWhatsAppShareUrl(input: WhatsAppShareInput): string {
  const label =
    input.type === 'emergency'
      ? 'EMERGENCY — NEED HELP'
      : input.type === 'delayed'
        ? 'DELAYED — NEW ETA'
        : 'SAFE CHECK-IN';

  const mapsLink =
    input.lat !== null && input.lon !== null
      ? `https://maps.google.com/?q=${input.lat.toFixed(6)},${input.lon.toFixed(6)}`
      : 'GPS unavailable';

  const lines = [
    `TrailPulse ${label}`,
    `Hiker: ${input.hikerName}`,
    `Trail: ${input.trailName}`,
    `Progress: ${input.completedKm.toFixed(1)} km done · ${input.remainingKm.toFixed(1)} km left`,
    `Battery: ${input.batteryPct !== null ? `${input.batteryPct}%` : 'Unknown'}`,
    input.newEtaIso ? `New ETA: ${new Date(input.newEtaIso).toLocaleTimeString()}` : '',
    input.message ? `Note: ${input.message}` : '',
    `Location: ${mapsLink}`,
  ].filter(Boolean);

  const digits = (input.phone || '').replace(/[^\d]/g, '');
  const text = encodeURIComponent(lines.join('\n'));
  return digits ? `https://wa.me/${digits}?text=${text}` : `https://wa.me/?text=${text}`;
}
