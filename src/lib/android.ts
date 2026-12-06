import { CapacitorHttp } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { LocalNotifications, type LocalNotificationSchema } from '@capacitor/local-notifications';
import { App } from '@capacitor/app';
import { Network } from '@capacitor/network';
import type { Note } from './types';
import { applyExternal, getState, init, setSync } from './store';
import { nextOccurrence, notificationId } from './notes';

export const SYNC_PORT = 47321;
const FILE = 'lavender/notes.json';
const PAIR_KEY = 'lavender-pairing';

export interface Pairing {
  host: string;
  code: string;
}

export function getPairing(): Pairing | null {
  try {
    const p = JSON.parse(localStorage.getItem(PAIR_KEY) || 'null');
    return p && p.host && p.code ? p : null;
  } catch {
    return null;
  }
}

export function setPairing(p: Pairing | null) {
  if (p) localStorage.setItem(PAIR_KEY, JSON.stringify(p));
  else localStorage.removeItem(PAIR_KEY);
}

/* ---------- storage ---------- */

async function readNotes(): Promise<Note[]> {
  try {
    const r = await Filesystem.readFile({ path: FILE, directory: Directory.Data, encoding: Encoding.UTF8 });
    const parsed = JSON.parse(r.data as string);
    return Array.isArray(parsed.notes) ? parsed.notes : [];
  } catch {
    return [];
  }
}

let writing = Promise.resolve();
function writeNotes(notes: Note[]) {
  const data = JSON.stringify({ version: 1, notes });
  writing = writing
    .then(() =>
      Filesystem.writeFile({ path: FILE, directory: Directory.Data, encoding: Encoding.UTF8, data, recursive: true }),
    )
    .then(() => undefined)
    .catch((e) => console.error('save failed', e));
  return writing;
}

/* ---------- reminders ---------- */

const UPCOMING: Record<string, number> = { none: 1, daily: 30, weekly: 12, monthly: 6 };

function preview(n: Note) {
  return n.text.replace(/\s+/g, ' ').trim().slice(0, 120) || 'Reminder';
}

let scheduling: ReturnType<typeof setTimeout> | undefined;
function rescheduleSoon() {
  clearTimeout(scheduling);
  scheduling = setTimeout(() => void reschedule(), 800);
}

async function reschedule() {
  try {
    const pending = await LocalNotifications.getPending();
    if (pending.notifications.length) {
      const ours = pending.notifications.filter((n) => n.id !== 999_001);
      if (ours.length) await LocalNotifications.cancel({ notifications: ours.map((n) => ({ id: n.id })) });
    }
    const list: LocalNotificationSchema[] = [];
    const now = Date.now();
    for (const n of getState().notes) {
      if (n.deleted || n.trashedAt || !n.reminder) continue;
      let from = now;
      for (let k = 0; k < UPCOMING[n.reminder.repeat]; k++) {
        const at = nextOccurrence(n.reminder, from);
        if (at == null) break;
        list.push({
          id: notificationId(`${n.id}:${k}`),
          title: n.title.trim() || 'Reminder',
          body: n.title.trim() ? preview(n) : n.text.slice(0, 120) || 'Reminder',
          channelId: 'reminders',
          schedule: { at: new Date(at), allowWhileIdle: true },
          extra: { noteId: n.id },
        });
        from = at + 1000;
      }
    }
    if (list.length) await LocalNotifications.schedule({ notifications: list });
  } catch (e) {
    console.error('reminders', e);
  }
}

/* ---------- sync with the laptop ---------- */

async function ping(host: string, timeout = 2500): Promise<boolean> {
  try {
    const r = await CapacitorHttp.get({
      url: `http://${host}:${SYNC_PORT}/ping`,
      connectTimeout: timeout,
      readTimeout: timeout,
    });
    const data = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
    return r.status === 200 && data?.app === 'lavender';
  } catch {
    return false;
  }
}

const COMMON_SUBNETS = ['192.168.0', '192.168.1', '192.168.2', '192.168.100', '192.168.178', '192.168.8', '10.0.0', '10.0.1', '172.20.10'];

/** Looks for the laptop on the Wi-Fi. Tries the last known subnet first. */
export async function discover(hint?: string): Promise<string | null> {
  const subnets = [...COMMON_SUBNETS];
  const m = hint?.match(/^(\d+\.\d+\.\d+)\.\d+$/);
  if (m) subnets.unshift(m[1]);
  const seen = new Set<string>();
  for (const s of subnets) {
    if (seen.has(s)) continue;
    seen.add(s);
    const hosts = Array.from({ length: 254 }, (_, i) => `${s}.${i + 1}`);
    for (let i = 0; i < hosts.length; i += 64) {
      const batch = hosts.slice(i, i + 64);
      const found = await Promise.all(batch.map(async (h) => ((await ping(h, 700)) ? h : null)));
      const hit = found.find(Boolean);
      if (hit) return hit;
    }
  }
  return null;
}

let syncing: Promise<void> | null = null;

export function syncNow(): Promise<void> {
  if (!syncing) syncing = doSync().finally(() => (syncing = null));
  return syncing;
}

async function doSync() {
  const pairing = getPairing();
  const lastSync = getState().sync.lastSync;
  if (!pairing) {
    setSync({ status: 'unpaired', lastSync });
    return;
  }
  const status = await Network.getStatus().catch(() => null);
  if (status && (!status.connected || status.connectionType === 'cellular')) {
    setSync({ status: 'offline', lastSync, message: 'Not on Wi-Fi' });
    return;
  }
  setSync({ status: 'syncing', lastSync });
  let host = pairing.host;
  if (!(await ping(host))) {
    const found = await discover(host);
    if (!found) {
      setSync({ status: 'offline', lastSync, message: 'Laptop not found on this Wi-Fi' });
      return;
    }
    host = found;
    setPairing({ ...pairing, host });
  }
  try {
    const sent = getState().notes;
    const r = await CapacitorHttp.post({
      url: `http://${host}:${SYNC_PORT}/sync`,
      headers: { 'Content-Type': 'application/json', 'X-Lavender-Key': pairing.code },
      data: { device: 'Phone', notes: sent },
      connectTimeout: 4000,
      readTimeout: 20000,
    });
    if (r.status === 401) {
      setSync({ status: 'error', lastSync, message: 'Pair code is wrong. Check it on the laptop.' });
      return;
    }
    if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
    const data = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
    const incoming: Note[] = Array.isArray(data?.notes) ? data.notes : [];
    if (applyExternal(incoming)) {
      await writeNotes(getState().notes);
      rescheduleSoon();
    }
    setSync({ status: 'ok', lastSync: Date.now() });
  } catch (e) {
    setSync({ status: 'error', lastSync, message: 'Sync failed. Will retry.' });
    console.error('sync', e);
  }
}

let syncTimer: ReturnType<typeof setTimeout> | undefined;
function syncSoon(delay = 2500) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => void syncNow(), delay);
}

/* ---------- start ---------- */

export async function startAndroid(openNote: (id: string) => void) {
  const stored = await readNotes();
  init(stored, (all) => {
    void writeNotes(all);
    rescheduleSoon();
    if (getPairing()) syncSoon();
  });

  try {
    await LocalNotifications.createChannel({
      id: 'reminders',
      name: 'Reminders',
      description: 'Note reminders',
      importance: 5,
      visibility: 1,
      vibration: true,
    });
  } catch {
    /* channel exists */
  }
  LocalNotifications.addListener('localNotificationActionPerformed', (e) => {
    const id = e.notification.extra?.noteId;
    if (id) openNote(id);
  });
  rescheduleSoon();

  App.addListener('appStateChange', ({ isActive }) => {
    if (isActive) {
      void syncNow();
      rescheduleSoon();
    }
  });
  Network.addListener('networkStatusChange', (s) => {
    if (s.connected && s.connectionType === 'wifi') syncSoon(1500);
  });
  setInterval(() => {
    if (document.visibilityState === 'visible') void syncNow();
  }, 120_000);

  void syncNow();
}

/** Used by settings after pairing, so a fresh phone pulls everything at once. */
export async function pairAndSync(p: Pairing) {
  setPairing(p);
  await syncNow();
}


/* ---------- notification permission ---------- */

export type PermState = 'granted' | 'denied' | 'prompt';

function norm(s: string | undefined): PermState {
  return s === 'granted' ? 'granted' : s === 'denied' ? 'denied' : 'prompt';
}

export async function notificationState(): Promise<{ display: PermState; exact: PermState }> {
  const p = await LocalNotifications.checkPermissions().catch(() => null);
  const e = await LocalNotifications.checkExactNotificationSetting().catch(() => null);
  return { display: norm(p?.display), exact: e ? norm(e.exact_alarm) : 'granted' };
}

/** Shows Android's own "Allow notifications?" dialog. */
export async function requestNotifications(): Promise<PermState> {
  const p = await LocalNotifications.requestPermissions().catch(() => null);
  const state = norm(p?.display);
  if (state === 'granted') rescheduleSoon();
  return state;
}

export async function openExactAlarmSettings() {
  await LocalNotifications.changeExactNotificationSetting().catch(() => null);
  rescheduleSoon();
}

/** Fires a notification in 5 seconds so you can see reminders really arrive. */
export async function testNotification() {
  await LocalNotifications.schedule({
    notifications: [
      {
        id: 999_001,
        title: 'Lavender reminders work',
        body: 'This is how your reminders will look.',
        channelId: 'reminders',
        schedule: { at: new Date(Date.now() + 5000), allowWhileIdle: true },
      },
    ],
  });
}
