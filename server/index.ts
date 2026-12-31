import cors from 'cors';
import express from 'express';
import {
  EmailDispatcher,
  formatCheckInEmail,
  type CheckInEmailInput,
} from './emailDispatcher.js';
import { formatInstantAlertText, TelegramDispatcher } from './channelDispatchers.js';
import { OverdueWatchdogService } from './watchdog.js';

export function createSafetyServer() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  const dispatcher = new EmailDispatcher();
  const telegram = new TelegramDispatcher();
  const watchdog = new OverdueWatchdogService(dispatcher, () => Date.now(), telegram);
  watchdog.start(15_000);

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'trailpulse-safety-server',
      mailProvider: process.env.RESEND_API_KEY
        ? 'resend'
        : process.env.SMTP_HOST
          ? 'smtp'
          : process.env.USE_ETHEREAL === 'true'
            ? 'ethereal'
            : 'dev-outbox',
      telegramProvider: process.env.TELEGRAM_BOT_TOKEN ? 'telegram-bot-api' : 'dev-outbox',
      activeWatchdogs: watchdog.listSessions().filter((s) => s.status === 'armed').length,
    });
  });

  app.post('/api/safety/checkin', async (req, res) => {
    try {
      const body = req.body as CheckInEmailInput & {
        watchdogSessionId?: string;
        telegramChatIds?: string[];
      };

      const emails = Array.isArray(body.emergencyContacts) ? body.emergencyContacts : [];
      const tgChats = Array.isArray(body.telegramChatIds) ? body.telegramChatIds : [];

      if (!body.hikerName || !body.trailName || (emails.length === 0 && tgChats.length === 0)) {
        res.status(400).json({
          error: 'hikerName, trailName, and at least one Email or Telegram Chat ID are required.',
        });
        return;
      }

      let emailResult = null;
      if (emails.length > 0) {
        const email = formatCheckInEmail({ ...body, emergencyContacts: emails });
        const dispatched = await dispatcher.send(email);
        emailResult = {
          id: dispatched.id,
          provider: dispatched.provider,
          sentAt: dispatched.sentAt,
          previewUrl: dispatched.previewUrl,
        };
      }

      let telegramResults: unknown[] = [];
      if (tgChats.length > 0) {
        const textBody = formatInstantAlertText({
          kind: body.type,
          hikerName: body.hikerName,
          trailName: body.trailName,
          timestamp: body.timestamp,
          lat: body.lat,
          lon: body.lon,
          batteryPct: body.batteryPct,
          completedKm: body.completedKm,
          remainingKm: body.remainingKm,
          newEtaIso: body.newEtaIso,
          message: body.message,
        });
        telegramResults = await telegram.send({
          chatIds: tgChats,
          title: `${body.type.toUpperCase()} — ${body.hikerName}`,
          body: textBody,
          lat: body.lat,
          lon: body.lon,
        });
      }

      let updatedWatchdog = null;
      if (body.watchdogSessionId) {
        updatedWatchdog = watchdog.recordCheckIn(body.watchdogSessionId, {
          lat: body.lat,
          lon: body.lon,
          batteryPct: body.batteryPct,
          remainingKm: body.remainingKm,
          newExpectedCheckInAt: body.newEtaIso,
        });
      }

      res.json({
        ok: true,
        dispatched: {
          email: emailResult,
          telegram: telegramResults,
        },
        watchdog: updatedWatchdog,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to dispatch alert' });
    }
  });

  app.post('/api/safety/watchdog/arm', (req, res) => {
    const body = req.body;
    const emails = Array.isArray(body?.emergencyContacts) ? body.emergencyContacts : [];
    const tgChats = Array.isArray(body?.telegramChatIds) ? body.telegramChatIds : [];
    if (!body?.hikerName || !body?.trailName || !body?.expectedCheckInAt || (emails.length === 0 && tgChats.length === 0)) {
      res.status(400).json({ error: 'Missing required fields (need Email or Telegram Chat ID) to arm watchdog.' });
      return;
    }
    const session = watchdog.arm({ ...body, emergencyContacts: emails, telegramChatIds: tgChats });
    res.json({ ok: true, session });
  });

  app.post('/api/safety/watchdog/disarm', (req, res) => {
    const { sessionId } = req.body || {};
    const session = watchdog.disarm(sessionId);
    if (!session) {
      res.status(404).json({ error: 'Watchdog session not found.' });
      return;
    }
    res.json({ ok: true, session });
  });

  app.get('/api/safety/watchdog/status', (_req, res) => {
    res.json({ sessions: watchdog.listSessions() });
  });

  app.get('/api/outbox', (_req, res) => {
    res.json({
      emails: dispatcher.getOutbox().slice(0, 25),
      telegram: telegram.getOutbox().slice(0, 25),
    });
  });

  return { app, dispatcher, telegram, watchdog };
}

const isDirectRun =
  process.argv[1]?.endsWith('index.ts') || process.argv[1]?.endsWith('index.js');

if (isDirectRun) {
  const port = Number(process.env.PORT || 8787);
  const { app } = createSafetyServer();
  app.listen(port, () => {
    console.log(`[TrailPulse Safety Server] listening on http://localhost:${port}`);
  });
}
