import React, { useState } from 'react';
import { CheckCircle2, Compass, HardDrive, Shield } from 'lucide-react';
import { ModalSheet } from './ModalSheet';

interface OnboardingSheetProps {
  open: boolean;
  onComplete: () => void;
  onNotify: (msg: string) => void;
}

/**
 * 3-Step New User Onboarding Sheet (Zero Login Wall).
 * Sets up Safety Channels & Offline/GPS readiness before the hiker hits the trail.
 */
export const OnboardingSheet: React.FC<OnboardingSheetProps> = ({
  open,
  onComplete,
  onNotify,
}) => {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [name, setName] = useState(() => localStorage.getItem('tp_hiker') || '');
  const [whatsapp, setWhatsapp] = useState(() => localStorage.getItem('tp_whatsapp') || '');
  const [telegram, setTelegram] = useState(() => localStorage.getItem('tp_telegram') || '');
  const [email, setEmail] = useState(() => localStorage.getItem('tp_contacts') || '');
  const [persistedOk, setPersistedOk] = useState<boolean | null>(null);
  const [gpsOk, setGpsOk] = useState<boolean | null>(null);

  const saveSafetyPrefs = () => {
    if (name.trim()) localStorage.setItem('tp_hiker', name.trim());
    if (whatsapp.trim()) localStorage.setItem('tp_whatsapp', whatsapp.trim());
    if (telegram.trim()) localStorage.setItem('tp_telegram', telegram.trim());
    if (email.trim()) localStorage.setItem('tp_contacts', email.trim());
  };

  const requestReadiness = async () => {
    if (navigator.storage?.persist) {
      try {
        setPersistedOk(await navigator.storage.persist());
      } catch {
        setPersistedOk(false);
      }
    } else {
      setPersistedOk(true);
    }

    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        () => setGpsOk(true),
        () => setGpsOk(false),
        { enableHighAccuracy: true, timeout: 6000 }
      );
    } else {
      setGpsOk(false);
    }
  };

  const finish = () => {
    saveSafetyPrefs();
    localStorage.setItem('tp_onboarded_v1', 'true');
    setStep(1);
    onComplete();
    onNotify('Ready for the trail. Zero login required.');
  };

  return (
    <ModalSheet
      open={open}
      title={
        step === 1
          ? 'Welcome to TrailPulse'
          : step === 2
            ? 'Emergency Safety Setup'
            : 'Offline & GPS Readiness'
      }
      onClose={finish}
    >
      <div style={{ display: 'flex', gap: 6, marginBottom: 18 }}>
        {[1, 2, 3].map((n) => (
          <div
            key={n}
            style={{
              flex: 1,
              height: 4,
              borderRadius: 999,
              background: n <= step ? 'var(--trail)' : 'var(--surface-alt)',
            }}
          />
        ))}
      </div>

      {step === 1 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="muted" style={{ fontSize: 15 }}>
            Built for mountain trails and jungle dead zones using only your phone—no smartwatch or
            annual subscription required.
          </div>

          <div className="ios-group">
            <div className="ios-row">
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <Compass size={20} color="var(--trail)" />
                <div>
                  <div style={{ fontWeight: 600 }}>Free Offline Maps & Wrong-Turn Alerts</div>
                  <div className="muted">Topo maps saved locally + vibration alert if you drift off trail.</div>
                </div>
              </div>
            </div>
            <div className="ios-row">
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <Shield size={20} color="var(--accent)" />
                <div>
                  <div style={{ fontWeight: 600 }}>WhatsApp, Telegram & Email Safety</div>
                  <div className="muted">Queues check-ins offline and auto-sends on the next ridge.</div>
                </div>
              </div>
            </div>
            <div className="ios-row">
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <HardDrive size={20} color="var(--warn)" />
                <div>
                  <div style={{ fontWeight: 600 }}>Crash & Refresh Survival</div>
                  <div className="muted">Active hikes auto-restore if your phone restarts mid-trail.</div>
                </div>
              </div>
            </div>
          </div>

          <button className="btn btn-trail btn-block" onClick={() => setStep(2)}>
            Get Started
          </button>
        </div>
      )}

      {step === 2 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
          <div className="muted">
            Set up who gets notified when you tap <strong>I&apos;m Safe</strong>,{' '}
            <strong>Delayed</strong>, or <strong>SOS</strong>. You can change this anytime.
          </div>
          <div>
            <label className="muted" style={{ display: 'block', marginBottom: 4 }}>Your Name</label>
            <input
              className="input"
              placeholder="e.g. Vincent"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div>
            <label className="muted" style={{ display: 'block', marginBottom: 4 }}>
              WhatsApp Number (Zero Setup · 1-Tap Live Pin)
            </label>
            <input
              className="input tabular"
              placeholder="e.g. 60123456789"
              value={whatsapp}
              onChange={(e) => setWhatsapp(e.target.value)}
            />
          </div>
          <div>
            <label className="muted" style={{ display: 'block', marginBottom: 4 }}>
              Telegram Chat ID (Optional · Automated Watchdog + Map Pin)
            </label>
            <input
              className="input tabular"
              placeholder="e.g. -1001234567890"
              value={telegram}
              onChange={(e) => setTelegram(e.target.value)}
            />
          </div>
          <div>
            <label className="muted" style={{ display: 'block', marginBottom: 4 }}>
              Emergency Email (Optional · Automated Watchdog)
            </label>
            <input
              className="input"
              placeholder="family@email.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          <button
            className="btn btn-primary btn-block"
            style={{ marginTop: 4 }}
            onClick={() => {
              saveSafetyPrefs();
              setStep(3);
            }}
          >
            Continue
          </button>
          <button
            className="btn btn-secondary btn-sm btn-block"
            onClick={() => setStep(3)}
          >
            Skip for now
          </button>
        </div>
      )}

      {step === 3 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="muted">
            Allow GPS location and persistent offline storage so your maps and breadcrumbs stay
            safe in zero-signal jungle valleys.
          </div>

          <div className="ios-group">
            <div className="ios-row">
              <span>Offline Storage Persistence</span>
              <span className="pill" style={{ color: persistedOk ? 'var(--safe)' : undefined }}>
                {persistedOk === null ? 'Pending' : persistedOk ? 'Granted' : 'Standard'}
              </span>
            </div>
            <div className="ios-row">
              <span>Phone GPS Access</span>
              <span className="pill" style={{ color: gpsOk ? 'var(--safe)' : undefined }}>
                {gpsOk === null ? 'Pending' : gpsOk ? 'Ready' : 'Prompt on Start'}
              </span>
            </div>
          </div>

          <button className="btn btn-secondary btn-block" onClick={requestReadiness}>
            <CheckCircle2 size={18} /> Enable GPS & Offline Storage
          </button>
          <button className="btn btn-trail btn-block" onClick={finish}>
            Start Exploring Trails
          </button>
        </div>
      )}
    </ModalSheet>
  );
};
