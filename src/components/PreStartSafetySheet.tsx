import React, { useEffect, useState } from 'react';
import { CheckCircle2, Mail, MessageCircle, Navigation, Send, ShieldCheck } from 'lucide-react';
import type { TrailRoute } from '../types';
import { computeNaismithTimeHours } from '../core/navigation/liveTracker';
import { ModalSheet } from './ModalSheet';

export interface PreStartSafetyConfig {
  useWhatsApp: boolean;
  useTelegram: boolean;
  useEmail: boolean;
  sendStartingCheckIn: boolean;
  armWatchdog: boolean;
  watchdogHours: number;
  graceMinutes: number;
}

/**
 * Computes a sensible default Overdue Watchdog window (hours) from Naismith's Rule,
 * rounded up to the nearest 0.5 hour (minimum 1 hour).
 */
export function suggestWatchdogHours(distanceKm: number, elevationGainM: number): number {
  const est = computeNaismithTimeHours(distanceKm, elevationGainM);
  return Math.max(1, Math.ceil(est * 2) / 2);
}

interface PreStartSafetySheetProps {
  open: boolean;
  route: TrailRoute;
  onClose: () => void;
  onConfirmStart: (config: PreStartSafetyConfig) => Promise<void>;
  onSkipStart: () => void;
}

/**
 * 5-Second Pre-Start Safety Gate:
 * Lets the hiker pick which medium (WhatsApp / Telegram / Email) to notify
 * and optionally arm the Overdue Watchdog before stepping into a zero-signal dead zone.
 */
export const PreStartSafetySheet: React.FC<PreStartSafetySheetProps> = ({
  open,
  route,
  onClose,
  onConfirmStart,
  onSkipStart,
}) => {
  const estHours = suggestWatchdogHours(
    route.smoothedStats.distanceKm,
    route.smoothedStats.elevationGainM
  );

  const hasWhatsApp = Boolean((localStorage.getItem('tp_whatsapp') || '').trim());
  const hasTelegram = Boolean((localStorage.getItem('tp_telegram') || '').trim());
  const hasEmail = Boolean((localStorage.getItem('tp_contacts') || '').includes('@'));

  const [useWhatsApp, setUseWhatsApp] = useState(hasWhatsApp || (!hasTelegram && !hasEmail));
  const [useTelegram, setUseTelegram] = useState(hasTelegram);
  const [useEmail, setUseEmail] = useState(hasEmail);
  const [sendStartingCheckIn, setSendStartingCheckIn] = useState(true);
  const [armWatchdog, setArmWatchdog] = useState(hasTelegram || hasEmail);
  const [watchdogHours, setWatchdogHours] = useState(String(estHours));
  const [starting, setStarting] = useState(false);

  // Sync suggested duration when route changes or sheet re-opens
  useEffect(() => {
    if (open) {
      setWatchdogHours(String(estHours));
      setUseWhatsApp(hasWhatsApp || (!hasTelegram && !hasEmail));
      setUseTelegram(hasTelegram);
      setUseEmail(hasEmail);
      setArmWatchdog(hasTelegram || hasEmail);
    }
  }, [open, estHours, hasWhatsApp, hasTelegram, hasEmail]);

  const handleGo = async () => {
    setStarting(true);
    try {
      await onConfirmStart({
        useWhatsApp,
        useTelegram,
        useEmail,
        sendStartingCheckIn,
        armWatchdog,
        watchdogHours: Math.max(0.5, Number.parseFloat(watchdogHours) || estHours),
        graceMinutes: 30,
      });
    } finally {
      setStarting(false);
    }
  };

  return (
    <ModalSheet open={open} title="Pre-Hike Safety Check" onClose={onClose}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="muted">
          Choose which channels receive your check-ins & SOS for <strong>{route.name}</strong>{' '}
          before leaving cell coverage.
        </div>

        <div className="ios-group">
          <button
            className="ios-row clickable"
            onClick={() => setUseWhatsApp((v) => !v)}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <MessageCircle size={18} color="#25d366" />
              <span>
                <strong>WhatsApp</strong>{' '}
                <span className="muted">(1-Tap Share)</span>
              </span>
            </span>
            <span className="pill" style={{ color: useWhatsApp ? 'var(--safe)' : undefined }}>
              {useWhatsApp ? 'Selected' : 'Off'}
            </span>
          </button>

          <button
            className="ios-row clickable"
            onClick={() => setUseTelegram((v) => !v)}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Send size={18} color="var(--accent)" />
              <span>
                <strong>Telegram Bot</strong>{' '}
                <span className="muted">{hasTelegram ? 'Configured' : 'Set Chat ID in Safety'}</span>
              </span>
            </span>
            <span className="pill" style={{ color: useTelegram ? 'var(--safe)' : undefined }}>
              {useTelegram ? 'Selected' : 'Off'}
            </span>
          </button>

          <button
            className="ios-row clickable"
            onClick={() => setUseEmail((v) => !v)}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Mail size={18} color="var(--trail)" />
              <span>
                <strong>Email</strong>{' '}
                <span className="muted">{hasEmail ? 'Configured' : 'Set Email in Safety'}</span>
              </span>
            </span>
            <span className="pill" style={{ color: useEmail ? 'var(--safe)' : undefined }}>
              {useEmail ? 'Selected' : 'Off'}
            </span>
          </button>
        </div>

        <div className="ios-group">
          <button
            className="ios-row clickable"
            onClick={() => setSendStartingCheckIn((v) => !v)}
          >
            <div>
              <div style={{ fontWeight: 600 }}>Send &ldquo;Starting Hike&rdquo; Pin Now</div>
              <div className="muted">Notifies contacts while you still have signal.</div>
            </div>
            <span className="pill" style={{ color: sendStartingCheckIn ? 'var(--safe)' : undefined }}>
              {sendStartingCheckIn ? 'On' : 'Off'}
            </span>
          </button>

          <button
            className="ios-row clickable"
            onClick={() => setArmWatchdog((v) => !v)}
          >
            <div>
              <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                <ShieldCheck size={16} color="var(--safe)" /> Arm Overdue Watchdog
              </div>
              <div className="muted">Auto-alerts Telegram & Email if overdue (+30m grace).</div>
            </div>
            <span className="pill" style={{ color: armWatchdog ? 'var(--safe)' : undefined }}>
              {armWatchdog ? 'On' : 'Off'}
            </span>
          </button>

          {armWatchdog && (
            <div className="ios-row">
              <span className="muted">Expected Duration (hours)</span>
              <input
                className="input tabular"
                type="number"
                step="0.5"
                style={{ width: 92, minHeight: 36 }}
                value={watchdogHours}
                onChange={(e) => setWatchdogHours(e.target.value)}
              />
            </div>
          )}
        </div>

        <button
          className="btn btn-trail btn-block"
          style={{ minHeight: 54 }}
          disabled={starting}
          onClick={handleGo}
        >
          <Navigation size={18} />
          {starting ? 'Starting Hike...' : 'Begin Navigation'}
        </button>

        <button className="btn btn-secondary btn-sm btn-block" onClick={onSkipStart}>
          Start without safety alert
        </button>
      </div>
    </ModalSheet>
  );
};

interface PostHikeFinishSheetProps {
  open: boolean;
  route: TrailRoute;
  recordedKm: number;
  elapsedSec: number;
  breadcrumbsCount: number;
  hasActiveWatchdog: boolean;
  onSendFinishedSafely: () => Promise<void>;
  onFinishSilent: () => void;
  onClose: () => void;
}

export function formatPostHikeDuration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/**
 * Post-Hike Safe-Finish Sheet:
 * Summarizes the hike and gives a 1-tap "Finished Safely & Disarm Watchdog" CTA
 * so hikers never trigger a false overdue rescue alert after finishing.
 */
export const PostHikeFinishSheet: React.FC<PostHikeFinishSheetProps> = ({
  open,
  route,
  recordedKm,
  elapsedSec,
  breadcrumbsCount,
  hasActiveWatchdog,
  onSendFinishedSafely,
  onFinishSilent,
  onClose,
}) => {
  const [sending, setSending] = useState(false);

  return (
    <ModalSheet open={open} title="Finish Hike" onClose={onClose}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div className="muted">
          Great work on <strong>{route.name}</strong>.
        </div>

        <div className="ios-group" style={{ padding: '14px 10px' }}>
          <div className="grid-3" style={{ textAlign: 'center' }}>
            <div>
              <div className="muted" style={{ fontSize: 11 }}>Recorded</div>
              <div className="tabular" style={{ fontWeight: 800, fontSize: 18 }}>
                {recordedKm.toFixed(2)} km
              </div>
            </div>
            <div>
              <div className="muted" style={{ fontSize: 11 }}>Time</div>
              <div className="tabular" style={{ fontWeight: 800, fontSize: 18 }}>
                {formatPostHikeDuration(elapsedSec)}
              </div>
            </div>
            <div>
              <div className="muted" style={{ fontSize: 11 }}>GPS Points</div>
              <div className="tabular" style={{ fontWeight: 800, fontSize: 18 }}>
                {breadcrumbsCount}
              </div>
            </div>
          </div>
        </div>

        <button
          className="btn btn-trail btn-block"
          style={{ minHeight: 54 }}
          disabled={sending}
          onClick={async () => {
            setSending(true);
            try {
              await onSendFinishedSafely();
            } finally {
              setSending(false);
            }
          }}
        >
          <CheckCircle2 size={20} />
          {hasActiveWatchdog
            ? 'Send "Finished Safely" & Disarm Watchdog'
            : 'Send "Finished Safely" Check-In'}
        </button>

        <button className="btn btn-secondary btn-sm btn-block" onClick={onFinishSilent}>
          End Hike Without Sending
        </button>
      </div>
    </ModalSheet>
  );
};
