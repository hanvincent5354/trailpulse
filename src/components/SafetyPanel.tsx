import React, { useEffect, useState } from 'react';
import {
  AlertOctagon,
  CheckCircle2,
  Clock,
  Mail,
  MessageCircle,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type {
  QueuedSafetyItem,
  SafetyCheckInPayload,
  SafetyStatusType,
  TrailRoute,
  WatchdogSession,
} from '../types';
import { captureDeviceTelemetry } from '../core/safety/offlineQueue';
import { buildWhatsAppShareUrl } from '../core/safety/whatsapp';

interface SafetyPanelProps {
  route: TrailRoute;
  isOnline: boolean;
  liveCompletedKm?: number;
  queueItems: QueuedSafetyItem[];
  onEnqueueCheckIn: (payload: SafetyCheckInPayload) => Promise<void>;
  onFlushQueue: () => Promise<void>;
  onNotify: (msg: string) => void;
}

interface OutboxEmailPreview {
  id: string;
  sentAt: string;
  provider: string;
  to: string[];
  subject: string;
  text: string;
}

interface OutboxTelegramPreview {
  id: string;
  sentAt: string;
  provider: string;
  chatId: string;
  text: string;
  locationPinSent: boolean;
}

export const SafetyPanel: React.FC<SafetyPanelProps> = ({
  route,
  isOnline,
  liveCompletedKm,
  queueItems,
  onEnqueueCheckIn,
  onFlushQueue,
  onNotify,
}) => {
  const [hikerName, setHikerName] = useState(() => localStorage.getItem('tp_hiker') || 'Trail Runner');
  const [contactsRaw, setContactsRaw] = useState(
    () => localStorage.getItem('tp_contacts') || 'crew@example.com'
  );
  const [telegramRaw, setTelegramRaw] = useState(
    () => localStorage.getItem('tp_telegram') || ''
  );
  const [whatsappPhone, setWhatsappPhone] = useState(
    () => localStorage.getItem('tp_whatsapp') || ''
  );
  const [completedKm, setCompletedKm] = useState(
    () => (liveCompletedKm !== undefined ? liveCompletedKm.toFixed(1) : '0')
  );
  const [customMessage, setCustomMessage] = useState('');
  const [confirmEmergency, setConfirmEmergency] = useState(false);
  const [sending, setSending] = useState(false);

  const [watchdogHours, setWatchdogHours] = useState('2');
  const [graceMin, setGraceMin] = useState('15');
  const [activeWatchdog, setActiveWatchdog] = useState<WatchdogSession | null>(null);
  const [outboxEmails, setOutboxEmails] = useState<OutboxEmailPreview[]>([]);
  const [outboxTelegram, setOutboxTelegram] = useState<OutboxTelegramPreview[]>([]);

  useEffect(() => {
    if (liveCompletedKm !== undefined && liveCompletedKm > 0) {
      setCompletedKm(liveCompletedKm.toFixed(1));
    }
  }, [liveCompletedKm]);

  useEffect(() => {
    localStorage.setItem('tp_hiker', hikerName);
  }, [hikerName]);

  useEffect(() => {
    localStorage.setItem('tp_contacts', contactsRaw);
  }, [contactsRaw]);

  useEffect(() => {
    localStorage.setItem('tp_telegram', telegramRaw);
  }, [telegramRaw]);

  useEffect(() => {
    localStorage.setItem('tp_whatsapp', whatsappPhone);
  }, [whatsappPhone]);

  const parseEmails = () =>
    contactsRaw
      .split(/[,;\s]+/)
      .map((s) => s.trim())
      .filter((s) => s.includes('@'));

  const parseTelegramIds = () =>
    telegramRaw
      .split(/[,;\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);

  const refreshServerOutbox = async () => {
    try {
      const res = await fetch('/api/outbox');
      if (res.ok) {
        const data = (await res.json()) as {
          emails?: OutboxEmailPreview[];
          telegram?: OutboxTelegramPreview[];
        };
        setOutboxEmails(data.emails || []);
        setOutboxTelegram(data.telegram || []);
      }
    } catch {
      // server may be offline
    }
  };

  useEffect(() => {
    if (isOnline) refreshServerOutbox();
  }, [isOnline, queueItems.length]);

  const triggerCheckIn = async (type: SafetyStatusType, delayMinutes?: number) => {
    const emails = parseEmails();
    const tgIds = parseTelegramIds();
    if (emails.length === 0 && tgIds.length === 0) {
      onNotify('Add at least one Email or Telegram Chat ID first.');
      return;
    }

    setSending(true);
    try {
      const telemetry = await captureDeviceTelemetry();
      const done = Math.max(0, Number.parseFloat(completedKm) || 0);
      const remaining = Math.max(0, Number((route.smoothedStats.distanceKm - done).toFixed(2)));
      const newEtaIso = delayMinutes
        ? new Date(Date.now() + delayMinutes * 60_000).toISOString()
        : undefined;

      const payload: SafetyCheckInPayload = {
        id: `chk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type,
        hikerName: hikerName.trim() || 'Trail Runner',
        trailName: route.name,
        timestamp: new Date().toISOString(),
        lat: telemetry.lat ?? route.points[0]?.lat ?? null,
        lon: telemetry.lon ?? route.points[0]?.lon ?? null,
        accuracyM: telemetry.accuracyM,
        batteryPct: telemetry.batteryPct,
        completedKm: done,
        remainingKm: remaining,
        newEtaIso,
        message: customMessage.trim() || undefined,
        emergencyContacts: emails,
        telegramChatIds: tgIds,
        whatsappPhone: whatsappPhone.trim() || undefined,
        watchdogSessionId: activeWatchdog?.id,
      };

      await onEnqueueCheckIn(payload);
      setConfirmEmergency(false);
      setCustomMessage('');
      if (isOnline) {
        await refreshServerOutbox();
        onNotify(`${type.toUpperCase()} alert dispatched via Email${tgIds.length ? ' + Telegram' : ''}.`);
      } else {
        onNotify('Offline: alert queued locally and will auto-send when signal returns.');
      }
    } finally {
      setSending(false);
    }
  };

  const handleWhatsAppTierAShare = async (type: SafetyStatusType = 'safe') => {
    const telemetry = await captureDeviceTelemetry();
    const done = Math.max(0, Number.parseFloat(completedKm) || 0);
    const remaining = Math.max(0, Number((route.smoothedStats.distanceKm - done).toFixed(2)));
    const url = buildWhatsAppShareUrl({
      phone: whatsappPhone.trim() || undefined,
      type,
      hikerName: hikerName.trim() || 'Trail Runner',
      trailName: route.name,
      lat: telemetry.lat ?? route.points[0]?.lat ?? null,
      lon: telemetry.lon ?? route.points[0]?.lon ?? null,
      batteryPct: telemetry.batteryPct,
      completedKm: done,
      remainingKm: remaining,
      message: customMessage.trim() || undefined,
    });
    window.open(url, '_blank', 'noopener,noreferrer');
    onNotify('Opened WhatsApp with GPS pin, battery %, and trail progress.');
  };

  const handleArmWatchdog = async () => {
    const emails = parseEmails();
    const tgIds = parseTelegramIds();
    if (emails.length === 0 && tgIds.length === 0) {
      onNotify('Add an Email or Telegram Chat ID before arming the watchdog.');
      return;
    }
    const hrs = Math.max(0.1, Number.parseFloat(watchdogHours) || 2);
    const grace = Math.max(1, Number.parseInt(graceMin, 10) || 15);
    const telemetry = await captureDeviceTelemetry();
    const expectedCheckInAt = new Date(Date.now() + hrs * 3600_000).toISOString();

    try {
      const res = await fetch('/api/safety/watchdog/arm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hikerName: hikerName.trim() || 'Trail Runner',
          trailName: route.name,
          emergencyContacts: emails,
          telegramChatIds: tgIds,
          expectedCheckInAt,
          graceMinutes: grace,
          lastLat: telemetry.lat ?? route.points[0]?.lat ?? null,
          lastLon: telemetry.lon ?? route.points[0]?.lon ?? null,
          lastBatteryPct: telemetry.batteryPct,
          remainingKm: route.smoothedStats.distanceKm,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { session: WatchdogSession };
      setActiveWatchdog(data.session);
      onNotify(
        `Overdue Watchdog armed. Auto-alerts at ${new Date(expectedCheckInAt).toLocaleTimeString()} (+${grace}m grace).`
      );
    } catch {
      onNotify('Safety server unreachable. Start `npm run dev:server` to arm server watchdog.');
    }
  };

  const handleDisarmWatchdog = async () => {
    if (!activeWatchdog) return;
    try {
      await fetch('/api/safety/watchdog/disarm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: activeWatchdog.id }),
      });
      setActiveWatchdog(null);
      onNotify('Overdue Watchdog disarmed safely.');
    } catch {
      onNotify('Could not reach safety server to disarm.');
    }
  };

  const pendingCount = queueItems.filter((q) => q.status === 'pending' || q.status === 'sending').length;

  return (
    <div className="scroll-panel">
      {/* Contacts & Channels */}
      <div>
        <div className="section-header">Emergency Contacts & Channels</div>
        <div className="card">
          <div className="grid-2" style={{ marginBottom: 10 }}>
            <div>
              <label className="muted" style={{ fontWeight: 600, display: 'block', marginBottom: 4 }}>
                Your Name
              </label>
              <input
                className="input"
                value={hikerName}
                onChange={(e) => setHikerName(e.target.value)}
              />
            </div>
            <div>
              <label className="muted" style={{ fontWeight: 600, display: 'block', marginBottom: 4 }}>
                Progress (km of {route.smoothedStats.distanceKm})
              </label>
              <input
                className="input tabular"
                type="number"
                step="0.5"
                value={completedKm}
                onChange={(e) => setCompletedKm(e.target.value)}
              />
            </div>
          </div>

          <div style={{ marginBottom: 10 }}>
            <label className="muted" style={{ fontWeight: 600, display: 'block', marginBottom: 4 }}>
              Email Contacts (Automated + Overdue Watchdog)
            </label>
            <input
              className="input"
              placeholder="family@email.com, crew@email.com"
              value={contactsRaw}
              onChange={(e) => setContactsRaw(e.target.value)}
            />
          </div>

          <div className="grid-2" style={{ marginBottom: 10 }}>
            <div>
              <label className="muted" style={{ fontWeight: 600, display: 'block', marginBottom: 4 }}>
                Telegram Chat IDs (Free Bot · Native Pin)
              </label>
              <input
                className="input tabular"
                placeholder="e.g. -1001234567890"
                value={telegramRaw}
                onChange={(e) => setTelegramRaw(e.target.value)}
              />
            </div>
            <div>
              <label className="muted" style={{ fontWeight: 600, display: 'block', marginBottom: 4 }}>
                WhatsApp Phone (1-Tap Share, optional)
              </label>
              <input
                className="input tabular"
                placeholder="e.g. 60123456789"
                value={whatsappPhone}
                onChange={(e) => setWhatsappPhone(e.target.value)}
              />
            </div>
          </div>

          <input
            className="input"
            placeholder="Optional note (e.g. Passed Kem Lolo, water topped up)"
            value={customMessage}
            onChange={(e) => setCustomMessage(e.target.value)}
          />
        </div>
      </div>

      {/* Instant Check-In Buttons */}
      <div>
        <div className="section-header">Instant Trail Check-In (Offline-Queued)</div>
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <button
            className="btn btn-safe btn-block"
            style={{ minHeight: 54, fontSize: 16 }}
            disabled={sending}
            onClick={() => triggerCheckIn('safe')}
          >
            <CheckCircle2 size={20} />
            I&apos;m Safe — Send Check-In
          </button>

          <button
            className="btn btn-whatsapp btn-block"
            style={{ minHeight: 50 }}
            onClick={() => handleWhatsAppTierAShare('safe')}
          >
            <MessageCircle size={19} />
            Share Live Pin via WhatsApp (1-Tap)
          </button>

          <div className="grid-3">
            <button
              className="btn btn-warn"
              disabled={sending}
              onClick={() => triggerCheckIn('delayed', 30)}
            >
              <Clock size={16} /> +30m
            </button>
            <button
              className="btn btn-warn"
              disabled={sending}
              onClick={() => triggerCheckIn('delayed', 60)}
            >
              <Clock size={16} /> +1 hr
            </button>
            <button
              className="btn btn-warn"
              disabled={sending}
              onClick={() => triggerCheckIn('delayed', 120)}
            >
              <Clock size={16} /> +2 hr
            </button>
          </div>

          {!confirmEmergency ? (
            <button
              className="btn btn-danger btn-block"
              style={{ minHeight: 54, fontSize: 16 }}
              onClick={() => setConfirmEmergency(true)}
            >
              <AlertOctagon size={20} />
              Emergency — Need Help
            </button>
          ) : (
            <div className="hazard-banner danger">
              <div style={{ fontWeight: 700, fontSize: 15 }}>Confirm Emergency Dispatch</div>
              <div className="muted">
                Sends urgent GPS pin, battery %, and remaining distance to Email & Telegram
                immediately (or auto-flushes when signal returns).
              </div>
              <div className="grid-2" style={{ marginTop: 10 }}>
                <button
                  className="btn btn-danger"
                  disabled={sending}
                  onClick={() => triggerCheckIn('emergency')}
                >
                  Send SOS Now
                </button>
                <button
                  className="btn btn-secondary"
                  onClick={() => setConfirmEmergency(false)}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Server-Side Overdue Watchdog */}
      <div>
        <div className="section-header">Overdue Hiker Watchdog (Dead-Man Switch)</div>
        <div className="card">
          <div className="card-title">
            <span style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              {activeWatchdog ? <ShieldCheck size={19} color="var(--safe)" /> : <ShieldAlert size={19} />}
              Automatic Overdue Alert
            </span>
            <span className="pill">{activeWatchdog ? 'Armed' : 'Idle'}</span>
          </div>
          <div className="muted" style={{ marginBottom: 12 }}>
            Arm before entering a dead zone. If you miss your check-in window plus grace period, the
            server automatically alerts your Email and Telegram contacts with your last known GPS pin.
          </div>

          {!activeWatchdog ? (
            <>
              <div className="grid-2" style={{ marginBottom: 12 }}>
                <div>
                  <label className="muted" style={{ fontWeight: 600, display: 'block', marginBottom: 4 }}>
                    Check-In Window (hours)
                  </label>
                  <input
                    className="input tabular"
                    type="number"
                    step="0.5"
                    value={watchdogHours}
                    onChange={(e) => setWatchdogHours(e.target.value)}
                  />
                </div>
                <div>
                  <label className="muted" style={{ fontWeight: 600, display: 'block', marginBottom: 4 }}>
                    Grace Period (minutes)
                  </label>
                  <input
                    className="input tabular"
                    type="number"
                    value={graceMin}
                    onChange={(e) => setGraceMin(e.target.value)}
                  />
                </div>
              </div>
              <button className="btn btn-primary btn-block" onClick={handleArmWatchdog}>
                Arm Overdue Watchdog
              </button>
            </>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="ios-list">
                <div className="list-item">
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14 }} className="tabular">
                      Deadline: {new Date(activeWatchdog.expectedCheckInAt).toLocaleTimeString()} (+
                      {activeWatchdog.graceMinutes}m grace)
                    </div>
                    <div className="muted">
                      Session {activeWatchdog.id} · {activeWatchdog.emergencyContacts.length} email(s),{' '}
                      {activeWatchdog.telegramChatIds?.length ?? 0} Telegram chat(s)
                    </div>
                  </div>
                </div>
              </div>
              <button className="btn btn-safe btn-block" onClick={handleDisarmWatchdog}>
                Finished Safely — Disarm Watchdog
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Offline Queue */}
      <div>
        <div className="section-header">Offline Dispatch Queue</div>
        <div className="card">
          <div className="card-title">
            <span>{pendingCount} Pending</span>
            <button className="btn btn-secondary btn-sm" onClick={onFlushQueue}>
              <RefreshCw size={14} /> Flush Now
            </button>
          </div>
          {queueItems.length === 0 ? (
            <div className="muted">No check-ins queued yet.</div>
          ) : (
            <div className="ios-list">
              {queueItems.slice(0, 8).map((item) => (
                <div className="list-item" key={item.payload.id}>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>
                      {item.payload.type.toUpperCase()} · {item.payload.trailName}
                    </div>
                    <div className="muted tabular">
                      {new Date(item.queuedAt).toLocaleTimeString()} · Attempts: {item.attempts}
                      {item.lastError ? ` · ${item.lastError}` : ''}
                    </div>
                  </div>
                  <span
                    className="pill"
                    style={{
                      color: item.status === 'sent' ? 'var(--safe)' : 'var(--warn)',
                    }}
                  >
                    {item.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Multi-Channel Dev Outbox Verification */}
      {(outboxEmails.length > 0 || outboxTelegram.length > 0) && (
        <div>
          <div className="section-header">Server Dispatch Log (Email & Telegram)</div>
          <div className="card">
            <div className="ios-list">
              {outboxTelegram.slice(0, 4).map((t) => (
                <div className="list-item" key={t.id} style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontWeight: 600, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Send size={14} color="var(--accent)" /> Telegram · Chat {t.chatId}
                    </span>
                    <span className="pill">
                      {t.provider} {t.locationPinSent ? '· Pin Sent' : ''}
                    </span>
                  </div>
                  <pre style={{ margin: '6px 0 0', whiteSpace: 'pre-wrap', fontSize: 12, fontFamily: 'inherit', color: 'var(--text-secondary)' }}>
                    {t.text}
                  </pre>
                </div>
              ))}

              {outboxEmails.slice(0, 4).map((m) => (
                <div className="list-item" key={m.id} style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontWeight: 600, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Mail size={14} color="var(--safe)" /> {m.subject}
                    </span>
                    <span className="pill">{m.provider}</span>
                  </div>
                  <div className="muted">To: {m.to.join(', ')}</div>
                  <pre style={{ margin: '6px 0 0', whiteSpace: 'pre-wrap', fontSize: 12, fontFamily: 'inherit', color: 'var(--text-secondary)' }}>
                    {m.text}
                  </pre>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
