import nodemailer from 'nodemailer';

export interface EmailMessage {
  to: string[];
  subject: string;
  text: string;
  html: string;
}

export interface DispatchedEmailRecord {
  id: string;
  sentAt: string;
  provider: 'resend' | 'smtp' | 'ethereal' | 'dev-outbox';
  to: string[];
  subject: string;
  text: string;
  html: string;
  previewUrl?: string;
}

export interface CheckInEmailInput {
  type: 'safe' | 'delayed' | 'emergency';
  hikerName: string;
  trailName: string;
  timestamp: string;
  lat: number | null;
  lon: number | null;
  batteryPct: number | null;
  completedKm: number;
  remainingKm: number;
  newEtaIso?: string;
  message?: string;
  emergencyContacts: string[];
}

export interface OverdueEmailInput {
  hikerName: string;
  trailName: string;
  expectedCheckInAt: string;
  graceMinutes: number;
  lastCheckInAt: string;
  lastLat: number | null;
  lastLon: number | null;
  lastBatteryPct: number | null;
  remainingKm: number;
  emergencyContacts: string[];
}

export function buildGoogleMapsLink(lat: number | null, lon: number | null): string | null {
  if (lat === null || lon === null) return null;
  return `https://maps.google.com/?q=${lat.toFixed(6)},${lon.toFixed(6)}`;
}

export function formatCheckInEmail(input: CheckInEmailInput): EmailMessage {
  const badge =
    input.type === 'emergency'
      ? '🚨 EMERGENCY — NEED HELP'
      : input.type === 'delayed'
        ? '⏱️ DELAYED — NEW ETA'
        : '✅ SAFE CHECK-IN';

  const mapsLink = buildGoogleMapsLink(input.lat, input.lon);
  const coordsStr =
    input.lat !== null && input.lon !== null
      ? `${input.lat.toFixed(6)}, ${input.lon.toFixed(6)}`
      : 'GPS unavailable';

  const subject = `[TrailPulse ${input.type.toUpperCase()}] ${input.hikerName} — ${input.trailName}`;

  const textLines = [
    `${badge}`,
    `Hiker: ${input.hikerName}`,
    `Trail: ${input.trailName}`,
    `Time: ${input.timestamp}`,
    `Location: ${coordsStr}`,
    mapsLink ? `Google Maps Pin: ${mapsLink}` : 'Google Maps Pin: Unavailable',
    `Progress: ${input.completedKm.toFixed(1)} km done / ${input.remainingKm.toFixed(1)} km remaining`,
    `Battery: ${input.batteryPct !== null ? `${input.batteryPct}%` : 'Unknown'}`,
    input.newEtaIso ? `Updated ETA: ${input.newEtaIso}` : '',
    input.message ? `Note: ${input.message}` : '',
  ].filter(Boolean);

  const accent =
    input.type === 'emergency' ? '#dc2626' : input.type === 'delayed' ? '#d97706' : '#16a34a';

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 560px; margin: 0 auto; border: 2px solid ${accent}; border-radius: 12px; overflow: hidden;">
      <div style="background: ${accent}; color: #fff; padding: 16px 20px;">
        <h2 style="margin: 0; font-size: 18px;">${badge}</h2>
        <div style="font-size: 13px; opacity: 0.92; margin-top: 4px;">${input.hikerName} · ${input.trailName}</div>
      </div>
      <div style="padding: 18px 20px; background: #ffffff; color: #111827; line-height: 1.55;">
        <p style="margin: 0 0 12px;"><strong>Timestamp:</strong> ${input.timestamp}</p>
        <p style="margin: 0 0 12px;"><strong>Trail Progress:</strong> ${input.completedKm.toFixed(1)} km completed · <strong>${input.remainingKm.toFixed(1)} km remaining</strong></p>
        <p style="margin: 0 0 12px;"><strong>Phone Battery:</strong> ${input.batteryPct !== null ? `${input.batteryPct}%` : 'Unknown'}</p>
        ${input.newEtaIso ? `<p style="margin: 0 0 12px;"><strong>New ETA:</strong> ${input.newEtaIso}</p>` : ''}
        ${input.message ? `<p style="margin: 0 0 12px; padding: 10px 12px; background: #f3f4f6; border-radius: 8px;"><strong>Message:</strong> ${input.message}</p>` : ''}
        <p style="margin: 14px 0 0;">
          <strong>Last GPS:</strong> ${coordsStr}<br/>
          ${
            mapsLink
              ? `<a href="${mapsLink}" style="display:inline-block;margin-top:8px;padding:10px 16px;background:#0f172a;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;">Open Pin in Google Maps</a>`
              : ''
          }
        </p>
      </div>
    </div>
  `.trim();

  return {
    to: input.emergencyContacts,
    subject,
    text: textLines.join('\n'),
    html,
  };
}

export function formatOverdueEmail(input: OverdueEmailInput): EmailMessage {
  const mapsLink = buildGoogleMapsLink(input.lastLat, input.lastLon);
  const coordsStr =
    input.lastLat !== null && input.lastLon !== null
      ? `${input.lastLat.toFixed(6)}, ${input.lastLon.toFixed(6)}`
      : 'No GPS recorded yet';

  const subject = `🚨 [OVERDUE HIKER ALERT] ${input.hikerName} missed check-in on ${input.trailName}`;

  const text = [
    'OVERDUE HIKER WATCHDOG ALERT',
    `Hiker: ${input.hikerName}`,
    `Trail: ${input.trailName}`,
    `Scheduled Check-In Window: ${input.expectedCheckInAt} (+${input.graceMinutes} min grace expired)`,
    `Last Confirmed Activity: ${input.lastCheckInAt}`,
    `Last Known GPS: ${coordsStr}`,
    mapsLink ? `Google Maps Pin: ${mapsLink}` : '',
    `Remaining Distance: ${input.remainingKm.toFixed(1)} km`,
    `Last Known Battery: ${input.lastBatteryPct !== null ? `${input.lastBatteryPct}%` : 'Unknown'}`,
    '',
    'Action: Attempt to call/SMS the hiker. Note that mountain trails frequently have zero cell signal — if unreachable after reasonable time, contact race HQ or local mountain rescue with the GPS coordinates above.',
  ]
    .filter(Boolean)
    .join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 560px; margin: 0 auto; border: 3px solid #b91c1c; border-radius: 12px; overflow: hidden;">
      <div style="background: #b91c1c; color: #fff; padding: 16px 20px;">
        <h2 style="margin: 0; font-size: 18px;">🚨 OVERDUE HIKER WATCHDOG ALERT</h2>
        <div style="font-size: 13px; margin-top: 4px;">${input.hikerName} missed their scheduled check-in on ${input.trailName}</div>
      </div>
      <div style="padding: 18px 20px; background: #fff; color: #111827; line-height: 1.55;">
        <p><strong>Expected Check-In:</strong> ${input.expectedCheckInAt} (+${input.graceMinutes}m grace expired)</p>
        <p><strong>Last Confirmed Check-In:</strong> ${input.lastCheckInAt}</p>
        <p><strong>Remaining Distance:</strong> ${input.remainingKm.toFixed(1)} km · <strong>Battery:</strong> ${input.lastBatteryPct !== null ? `${input.lastBatteryPct}%` : 'Unknown'}</p>
        <p><strong>Last Known GPS:</strong> ${coordsStr}</p>
        ${
          mapsLink
            ? `<p><a href="${mapsLink}" style="display:inline-block;padding:10px 16px;background:#b91c1c;color:#fff;text-decoration:none;border-radius:8px;font-weight:700;">View Last Known Location on Google Maps</a></p>`
            : ''
        }
      </div>
    </div>
  `.trim();

  return { to: input.emergencyContacts, subject, text, html };
}

export class EmailDispatcher {
  private outbox: DispatchedEmailRecord[] = [];
  private fromAddress: string;

  constructor(fromAddress = process.env.MAIL_FROM || 'TrailPulse Safety <safety@trailpulse.local>') {
    this.fromAddress = fromAddress;
  }

  getOutbox(): DispatchedEmailRecord[] {
    return [...this.outbox];
  }

  async send(msg: EmailMessage): Promise<DispatchedEmailRecord> {
    const id = `mail-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const sentAt = new Date().toISOString();

    // 1. Resend API Adapter
    if (process.env.RESEND_API_KEY) {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: this.fromAddress,
          to: msg.to,
          subject: msg.subject,
          text: msg.text,
          html: msg.html,
        }),
      });
      if (!res.ok) {
        const body = await res.text();
        throw new Error(`Resend API error (${res.status}): ${body}`);
      }
      const record: DispatchedEmailRecord = {
        id,
        sentAt,
        provider: 'resend',
        ...msg,
      };
      this.outbox.unshift(record);
      return record;
    }

    // 2. SMTP / Nodemailer Adapter
    if (process.env.SMTP_HOST) {
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: process.env.SMTP_SECURE === 'true',
        auth: process.env.SMTP_USER
          ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
          : undefined,
      });
      await transporter.sendMail({
        from: this.fromAddress,
        to: msg.to.join(', '),
        subject: msg.subject,
        text: msg.text,
        html: msg.html,
      });
      const record: DispatchedEmailRecord = {
        id,
        sentAt,
        provider: 'smtp',
        ...msg,
      };
      this.outbox.unshift(record);
      return record;
    }

    // 3. Optional live Ethereal test account
    if (process.env.USE_ETHEREAL === 'true') {
      const testAcct = await nodemailer.createTestAccount();
      const transporter = nodemailer.createTransport({
        host: testAcct.smtp.host,
        port: testAcct.smtp.port,
        secure: testAcct.smtp.secure,
        auth: { user: testAcct.user, pass: testAcct.pass },
      });
      const info = await transporter.sendMail({
        from: this.fromAddress,
        to: msg.to.join(', '),
        subject: msg.subject,
        text: msg.text,
        html: msg.html,
      });
      const previewUrl = nodemailer.getTestMessageUrl(info) || undefined;
      const record: DispatchedEmailRecord = {
        id,
        sentAt,
        provider: 'ethereal',
        previewUrl,
        ...msg,
      };
      this.outbox.unshift(record);
      return record;
    }

    // 4. Zero-config Local Dev Outbox (works 100% offline & in tests)
    const record: DispatchedEmailRecord = {
      id,
      sentAt,
      provider: 'dev-outbox',
      ...msg,
    };
    this.outbox.unshift(record);
    return record;
  }
}
