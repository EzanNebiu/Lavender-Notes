import { useEffect, useState } from 'react';
import { Bell, BellOff, Check } from 'lucide-react';
import type { PermState } from '../lib/android';

type Mod = typeof import('../lib/android');
const load = () => import('../lib/android');
const DISMISS_KEY = 'lavender-notif-asked';

/** Asks for notification permission on first start (Android), in the app's own style first. */
export function NotificationPrompt({ force, onClose }: { force?: boolean; onClose(): void }) {
  const [state, setState] = useState<PermState | null>(null);
  const [mod, setMod] = useState<Mod | null>(null);

  useEffect(() => {
    void load().then(async (m) => {
      setMod(m);
      const s = await m.notificationState();
      if (s.display === 'granted' && s.exact === 'granted') onClose();
      else if (!force && localStorage.getItem(DISMISS_KEY) && s.display !== 'granted') onClose();
      else setState(s.display);
    });
  }, [force, onClose]);

  if (!mod || !state) return null;

  const allow = async () => {
    localStorage.setItem(DISMISS_KEY, '1');
    const r = await mod.requestNotifications();
    const s = await mod.notificationState();
    if (r === 'granted' && s.exact !== 'granted') await mod.openExactAlarmSettings();
    setState(r);
    if (r === 'granted') {
      void mod.testNotification();
      onClose();
    }
  };

  return (
    <div className="scrim">
      <div className="dialog passcode" role="dialog">
        <div className="lock-badge">{state === 'denied' ? <BellOff size={22} /> : <Bell size={22} />}</div>
        <h3>{state === 'denied' ? 'Notifications are off' : 'Get your reminders'}</h3>
        {state === 'denied' ? (
          <p className="muted">
            Android is blocking Lavender's notifications, so reminders can't reach you. Open <b>Settings → Apps → Lavender → Notifications</b>{' '}
            and turn them on.
          </p>
        ) : (
          <p className="muted">
            Lavender needs permission to show notifications so your reminders pop up on time, even when the app is closed. You'll get a
            test notification right after.
          </p>
        )}
        <div className="row">
          <div className="spacer" />
          <button
            className="btn ghost"
            onClick={() => {
              localStorage.setItem(DISMISS_KEY, '1');
              onClose();
            }}
          >
            {state === 'denied' ? 'OK' : 'Not now'}
          </button>
          {state !== 'denied' && (
            <button className="btn primary" onClick={() => void allow()}>
              Allow notifications
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Settings panel: shows whether reminders can reach you, with fixes and a test button. */
export function ReminderStatus() {
  const [mod, setMod] = useState<Mod | null>(null);
  const [s, setS] = useState<{ display: PermState; exact: PermState } | null>(null);
  const [sent, setSent] = useState(false);

  const refresh = async (m: Mod) => setS(await m.notificationState());
  useEffect(() => {
    void load().then((m) => {
      setMod(m);
      void refresh(m);
    });
    const onFocus = () => document.visibilityState === 'visible' && mod && void refresh(mod);
    document.addEventListener('visibilitychange', onFocus);
    return () => document.removeEventListener('visibilitychange', onFocus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mod === null]);

  if (!mod || !s) return null;
  const ok = s.display === 'granted' && s.exact === 'granted';
  return (
    <section className="panel">
      <h3>
        <Bell size={16} /> Reminders
      </h3>
      <div className="status-row">
        <span className={`status-dot ${s.display === 'granted' ? 'ok' : 'error'}`} />
        <span>Notifications</span>
        <div className="spacer" />
        {s.display === 'granted' ? (
          <span className="accent">
            <Check size={14} /> Allowed
          </span>
        ) : (
          <button className="btn primary small-btn" onClick={() => void mod.requestNotifications().then(() => refresh(mod))}>
            Allow
          </button>
        )}
      </div>
      <div className="status-row">
        <span className={`status-dot ${s.exact === 'granted' ? 'ok' : 'error'}`} />
        <span>On-time alarms</span>
        <div className="spacer" />
        {s.exact === 'granted' ? (
          <span className="accent">
            <Check size={14} /> Allowed
          </span>
        ) : (
          <button className="btn primary small-btn" onClick={() => void mod.openExactAlarmSettings().then(() => refresh(mod))}>
            Allow
          </button>
        )}
      </div>
      {s.display === 'denied' && (
        <p className="muted small">Blocked by Android. Open Settings → Apps → Lavender → Notifications and turn them on.</p>
      )}
      <div className="row">
        <span className="muted small">{ok ? 'Reminders will reach you, even with the app closed.' : 'Reminders may not show until this is fixed.'}</span>
        <div className="spacer" />
        <button
          className="btn ghost"
          disabled={s.display !== 'granted'}
          onClick={() => {
            void mod.testNotification();
            setSent(true);
          }}
        >
          {sent ? 'Sent, arrives in 5 s' : 'Send test'}
        </button>
      </div>
    </section>
  );
}
