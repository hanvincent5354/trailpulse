import React, { useEffect, useState } from 'react';
import {
  AlertOctagon,
  CheckCircle2,
  ChevronRight,
  Clock,
  Mail,
  MessageCircle,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Users,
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
import { ModalSheet } from './ModalSheet';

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
  const [telegramRaw, setTelegramRaw] = useState(() => localStorage.getItem('tp_telegram') || '');
  const [whatsappPhone, setWhatsappPhone] = useState(() => localStorage.getItem('tp_whatsapp') || '');
  const [customMessage, setCustomMessage] = useState('');
  const [sending, setSending] = useState(false);

  // Clean iOS Modal Sheets (keeps main Safety screen uncluttered!)
  const [contactsOpen, setContactsOpen] = useState(false);
  const [delaySheetOpen, setDelaySheetOpen] = useState(false);
  const [sosSheetOpen, setSosSheetOpen] = useState(false);
  const [watchdogSheetOpen, setWatchdogSheetOpen] = useState(false);
  const [queueSheetOpen, setQueueSheetOpen] = useState(false);

  const [watchdogHours, setWatchdogHours] = useState('2');
  const [graceMin, setGraceMin] = useState('15');
  const [activeWatchdog, setActiveWatchdog] = useState<WatchdogSession | null>(null);
  const [outboxEmails, setOutboxEmails] = useState<OutboxEmailPreview[]>([]);
  const [outboxTelegram, setOutboxTelegram] = useState<OutboxTelegramPreview[]>([]);

  useEffect(() => { localStorage.setItem('tp_hiker', hikerName); }, [hikerName]);
  useEffect(() => { localStorage.setItem('tp_contacts', contactsRaw); }, [contactsRaw]);
  useEffect(() => { localStorage.setItem('tp_telegram', telegramRaw); }, [telegramRaw]);
  useEffect(() => { localStorage.setItem('tp_whatsapp', whatsappPhone); }, [whatsappPhone]);

  const parseEmails = () =>
    contactsRaw.split(/[,;\s]+/).map((s) => s.trim()).filter((s) => s.includes('@'));
  const parseTelegramIds = () =>
    telegramRaw.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);

  const refreshOutbox = async () => {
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
      // ignore if static GitHub Pages
    }
  };

  useEffect(() => {
    if (isOnline) refreshOutbox();
  }, [isOnline, queueItems.length]);

  const completedKm = liveCompletedKm ?? 0;

  const triggerCheckIn = async (type: SafetyStatusType, delayMinutes?: number) => {
    const emails = parseEmails();
    const tgIds = parseTelegramIds();
    if (emails.length === 0 && tgIds.length === 0) {
      setContactsOpen(true);
      onNotify('Add an Email or Telegram Chat ID first.');
      return;
    }

    setSending(true);
    try {
      const telemetry = await captureDeviceTelemetry();
      const remaining = Math.max(0, Number((route.smoothedStats.distanceKm - completedKm).toFixed(2)));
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
        completedKm,
        remainingKm: remaining,
        newEtaIso,
        message: customMessage.trim() || undefined,
        emergencyContacts: emails,
        telegramChatIds: tgIds,
        whatsappPhone: whatsappPhone.trim() || undefined,
        watchdogSessionId: activeWatchdog?.id,
      };

      await onEnqueueCheckIn(payload);
      setDelaySheetOpen(false);
      setSosSheetOpen(false);
      setCustomMessage('');
      if (isOnline) {
        await refreshOutbox();
        onNotify(`${type.toUpperCase()} check-in sent.`);
      } else {
        onNotify('Offline: saved to queue, will auto-send on signal.');
      }
    } finally {
      setSending(false);
    }
  };

  const handleWhatsAppShare = async (type: SafetyStatusType = 'safe') => {
    const telemetry = await captureDeviceTelemetry();
    const remaining = Math.max(0, Number((route.smoothedStats.distanceKm - completedKm).toFixed(2)));
    const url = buildWhatsAppShareUrl({
      phone: whatsappPhone.trim() || undefined,
      type,
      hikerName: hikerName.trim() || 'Trail Runner',
      trailName: route.name,
      lat: telemetry.lat ?? route.points[0]?.lat ?? null,
      lon: telemetry.lon ?? route.points[0]?.lon ?? null,
      batteryPct: telemetry.batteryPct,
      completedKm,
      remainingKm: remaining,
      message: customMessage.trim() || undefined,
    });
    window.open(url, '_blank', 'noopener,noreferrer');
    onNotify('Opened WhatsApp with GPS pin & battery %.');
  };

  const handleArmWatchdog = async () => {
    const emails = parseEmails();
    const tgIds = parseTelegramIds();
    if (emails.length === 0 && tgIds.length === 0) {
      setWatchdogSheetOpen(false);
      setContactsOpen(true);
      onNotify('Add an Email or Telegram Chat ID first.');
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
      setWatchdogSheetOpen(false);
      onNotify(`Watchdog armed until ${new Date(expectedCheckInAt).toLocaleTimeString()}.`);
    } catch {
      onNotify('Connect safety server (`npm run dev:server`) to arm server watchdog.');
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
      setWatchdogSheetOpen(false);
      onNotify('Overdue Watchdog disarmed.');
    } catch {
      onNotify('Could not reach safety server.');
    }
  };

  const pendingCount = queueItems.filter((q) => q.status === 'pending' || q.status === 'sending').length;
  const contactCount = parseEmails().length + parseTelegramIds().length + (whatsappPhone.trim() ? 1 : 0);

  return (
    <div className="screen">
      <div className="ios-header">
        <h1 className="ios-large-title">Safety</h1>
        <button
          className="btn btn-secondary btn-sm"
          style={{ borderRadius: 999 }}
          onClick={() => setContactsOpen(true)}
        >
          <Users size={15} /> Contacts ({contactCount})
        </button>
      </div>

      <div className="screen-scroll">
        {/* Active Trail Context Strip */}
        <div className="muted" style={{ marginBottom: 14 }}>
          {route.name} · {completedKm.toFixed(1)} of {route.smoothedStats.distanceKm} km
        </div>

        {/* Clean Tactile Safety Action Stack (Apple Emergency SOS Feel) */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <button
            className="btn btn-trail btn-block"
            style={{ minHeight: 58, fontSize: 17 }}
            disabled={sending}
            onClick={() => triggerCheckIn('safe')}
          >
            <CheckCircle2 size={21} /> I&apos;m Safe — Check In
          </button>

          <button
            className="btn btn-whatsapp btn-block"
            style={{ minHeight: 52 }}
            onClick={() => handleWhatsAppShare('safe')}
          >
            <MessageCircle size={19} /> Share Live Pin on WhatsApp
          </button>

          <div className="grid-2">
            <button
              className="btn btn-warn"
              style={{ minHeight: 52 }}
              onClick={() => setDelaySheetOpen(true)}
            >
              <Clock size={18} /> Running Late
            </button>
            <button
              className="btn btn-danger"
              style={{ minHeight: 52 }}
              onClick={() => setSosSheetOpen(true)}
            >
              <AlertOctagon size={18} /> Emergency SOS
            </button>
          </div>
        </div>

        {/* Clean iOS Grouped Settings & Status Rows */}
        <div className="section-label">Automated Protection</div>
        <div className="ios-group">
          <button className="ios-row clickable" onClick={() => setWatchdogSheetOpen(true)}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              {activeWatchdog ? (
                <ShieldCheck size={22} color="var(--safe)" />
              ) : (
                <ShieldAlert size={22} color="var(--warn)" />
              )}
              <div>
                <div style={{ fontWeight: 600 }}>Overdue Hiker Watchdog</div>
                <div className="muted">
                  {activeWatchdog
                    ? `Armed until ${new Date(activeWatchdog.expectedCheckInAt).toLocaleTimeString()}`
                    : 'Auto-alerts Email & Telegram if you miss check-in'}
                </div>
              </div>
            </div>
            <ChevronRight size={18} color="var(--text-muted)" />
          </button>

          <button className="ios-row clickable" onClick={() => setQueueSheetOpen(true)}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <RefreshCw size={20} color="var(--accent)" />
              <div>
                <div style={{ fontWeight: 600 }}>Offline Queue & Dispatch Log</div>
                <div className="muted tabular">
                  {pendingCount} pending · {queueItems.length} total check-ins
                </div>
              </div>
            </div>
            <ChevronRight size={18} color="var(--text-muted)" />
          </button>

          <button className="ios-row clickable" onClick={() => setContactsOpen(true)}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <Users size={20} color="var(--text-secondary)" />
              <div>
                <div style={{ fontWeight: 600 }}>Emergency Contacts & Channels</div>
                <div className="muted">
                  Email ({parseEmails().length}) · Telegram ({parseTelegramIds().length}) · WhatsApp{' '}
                  {whatsappPhone ? 'Set' : '1-Tap'}
                </div>
              </div>
            </div>
            <ChevronRight size={18} color="var(--text-muted)" />
          </button>
        </div>
      </div>

      {/* Contacts & Channels Modal Sheet */}
      <ModalSheet open={contactsOpen} title="Emergency Contacts" onClose={() => setContactsOpen(false)}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <label className="muted" style={{ display: 'block', marginBottom: 4 }}>Your Name</label>
            <input className="input" value={hikerName} onChange={(e) => setHikerName(e.target.value)} />
          </div>
          <div>
            <label className="muted" style={{ display: 'block', marginBottom: 4 }}>
              Email Contacts (Automated + Overdue Watchdog)
            </label>
            <input className="input" placeholder="family@email.com, crew@email.com" value={contactsRaw} onChange={(e) => setContactsRaw(e.target.value)} />
          </div>
          <div>
            <label className="muted" style={{ display: 'block', marginBottom: 4 }}>
              Telegram Chat IDs (Free Bot · Sends Native Map Pin)
            </label>
            <input className="input tabular" placeholder="-1001234567890" value={telegramRaw} onChange={(e) => setTelegramRaw(e.target.value)} />
          </div>
          <div>
            <label className="muted" style={{ display: 'block', marginBottom: 4 }}>
              WhatsApp Phone (Optional · Tier A 1-Tap Deep Link)
            </label>
            <input className="input tabular" placeholder="60123456789" value={whatsappPhone} onChange={(e) => setWhatsappPhone(e.target.value)} />
          </div>
          <button className="btn btn-primary btn-block" onClick={() => setContactsOpen(false)}>
            Done
          </button>
        </div>
      </ModalSheet>

      {/* Delayed Action Sheet */}
      <ModalSheet open={delaySheetOpen} title="Send Delayed ETA" onClose={() => setDelaySheetOpen(false)}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <input className="input" placeholder="Optional note (e.g. Heavy mud, slowing pace)" value={customMessage} onChange={(e) => setCustomMessage(e.target.value)} />
          <button className="btn btn-warn btn-block" disabled={sending} onClick={() => triggerCheckIn('delayed', 30)}>
            Delayed +30 minutes
          </button>
          <button className="btn btn-warn btn-block" disabled={sending} onClick={() => triggerCheckIn('delayed', 60)}>
            Delayed +1 hour
          </button>
          <button className="btn btn-warn btn-block" disabled={sending} onClick={() => triggerCheckIn('delayed', 120)}>
            Delayed +2 hours
          </button>
        </div>
      </ModalSheet>

      {/* Emergency SOS Confirmation Sheet */}
      <ModalSheet open={sosSheetOpen} title="Confirm Emergency SOS" onClose={() => setSosSheetOpen(false)}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="muted">
            Dispatches an urgent SOS with your live GPS pin, battery %, and remaining trail distance
            to Email & Telegram immediately (or auto-flushes when signal returns).
          </div>
          <input className="input" placeholder="Optional injury/situation note" value={customMessage} onChange={(e) => setCustomMessage(e.target.value)} />
          <button className="btn btn-danger btn-block" style={{ minHeight: 54 }} disabled={sending} onClick={() => triggerCheckIn('emergency')}>
            Send SOS Now
          </button>
          <button className="btn btn-whatsapp btn-block" onClick={() => handleWhatsAppShare('emergency')}>
            Also Open Emergency Pin in WhatsApp
          </button>
        </div>
      </ModalSheet>

      {/* Watchdog Sheet */}
      <ModalSheet open={watchdogSheetOpen} title="Overdue Hiker Watchdog" onClose={() => setWatchdogSheetOpen(false)}>
        {!activeWatchdog ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="muted">
              If you do not check in before your deadline plus grace window, the server automatically
              alerts your Email & Telegram contacts with your last known GPS pin.
            </div>
            <div className="grid-2">
              <div>
                <label className="muted" style={{ display: 'block', marginBottom: 4 }}>Window (hours)</label>
                <input className="input tabular" type="number" step="0.5" value={watchdogHours} onChange={(e) => setWatchdogHours(e.target.value)} />
              </div>
              <div>
                <label className="muted" style={{ display: 'block', marginBottom: 4 }}>Grace (min)</label>
                <input className="input tabular" type="number" value={graceMin} onChange={(e) => setGraceMin(e.target.value)} />
              </div>
            </div>
            <button className="btn btn-primary btn-block" onClick={handleArmWatchdog}>
              Arm Overdue Watchdog
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ fontWeight: 700 }} className="tabular">
              Armed until {new Date(activeWatchdog.expectedCheckInAt).toLocaleTimeString()} (+{activeWatchdog.graceMinutes}m grace)
            </div>
            <button className="btn btn-trail btn-block" onClick={handleDisarmWatchdog}>
              Finished Safely — Disarm Watchdog
            </button>
          </div>
        )}
      </ModalSheet>

      {/* Queue & Outbox Sheet */}
      <ModalSheet open={queueSheetOpen} title="Dispatch Queue & Log" onClose={() => setQueueSheetOpen(false)}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <button className="btn btn-secondary btn-sm" onClick={onFlushQueue}>
            <RefreshCw size={14} /> Flush Pending Queue Now
          </button>
          <div className="ios-group">
            {queueItems.length === 0 ? (
              <div className="ios-row muted">No check-ins queued yet.</div>
            ) : (
              queueItems.slice(0, 8).map((item) => (
                <div className="ios-row" key={item.payload.id}>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>
                      {item.payload.type.toUpperCase()} · {item.payload.trailName}
                    </div>
                    <div className="muted tabular">
                      {new Date(item.queuedAt).toLocaleTimeString()} · Attempts: {item.attempts}
                    </div>
                  </div>
                  <span className="pill">{item.status}</span>
                </div>
              ))
            )}
          </div>

          {(outboxTelegram.length > 0 || outboxEmails.length > 0) && (
            <div className="ios-group">
              {outboxTelegram.slice(0, 3).map((t) => (
                <div className="ios-row" key={t.id} style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
                  <div style={{ fontWeight: 600, fontSize: 13, display: 'flex', alignItems: 'center', gap: 5 }}>
                    <Send size={13} color="var(--accent)" /> Telegram · {t.chatId} ({t.provider})
                  </div>
                  <div className="muted" style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>{t.text}</div>
                </div>
              ))}
              {outboxEmails.slice(0, 3).map((e) => (
                <div className="ios-row" key={e.id} style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
                  <div style={{ fontWeight: 600, fontSize: 13, display: 'flex', alignItems: 'center', gap: 5 }}>
                    <Mail size={13} color="var(--safe)" /> {e.subject}
                  </div>
                  <div className="muted" style={{ fontSize: 12 }}>To: {e.to.join(', ')}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </ModalSheet>
    </div>
  );
};
