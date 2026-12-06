// Lavender desktop: window, tray, notes storage + backups, Wi-Fi sync server, reminders.
const { app, BrowserWindow, Tray, Menu, ipcMain, Notification, nativeImage, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');

const PORT = 47321;
const DEV = !!process.env.LAVENDER_DEV;
const START_HIDDEN = process.argv.includes('--hidden');
const ASSETS = path.join(__dirname, 'assets');

app.setAppUserModelId('com.ezan.lavender');

// LAVENDER_DATA_DIR is only for testing; normally everything lives in Documents\Lavender.
if (process.env.LAVENDER_DATA_DIR) app.setPath('userData', path.join(process.env.LAVENDER_DATA_DIR, 'appdata'));
const DATA_DIR = process.env.LAVENDER_DATA_DIR || path.join(app.getPath('documents'), 'Lavender');
if (!app.requestSingleInstanceLock()) {
  app.quit();
  return;
}

const NOTES_FILE = path.join(DATA_DIR, 'notes.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const SETTINGS_FILE = path.join(app.getPath('userData'), 'settings.json');
const KEEP_BACKUPS = 60;

let win = null;
let tray = null;
let quitting = false;

/* ---------------- files ---------------- */

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/* ---------------- settings ---------------- */

const settings = Object.assign(
  { code: null, fired: {}, lastSync: null, firstRunDone: false },
  readJson(SETTINGS_FILE, {}),
);
if (!settings.code) settings.code = newCode();
function newCode() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}
function saveSettings() {
  try {
    writeJsonAtomic(SETTINGS_FILE, settings);
  } catch (e) {
    console.error('settings', e);
  }
}
saveSettings();

/* ---------------- notes ---------------- */

/** @type {Map<string, any>} */
const notes = new Map();

function loadNotes() {
  let data = readJson(NOTES_FILE, null);
  if (!data || !Array.isArray(data.notes)) {
    // Main file missing or damaged: fall back to the newest backup.
    const backups = fs.existsSync(BACKUP_DIR) ? fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.json')).sort() : [];
    for (let i = backups.length - 1; i >= 0 && (!data || !Array.isArray(data.notes)); i--) {
      data = readJson(path.join(BACKUP_DIR, backups[i]), null);
    }
  }
  for (const n of data?.notes ?? []) if (n && n.id) notes.set(n.id, n);
}

function merge(incoming) {
  let changed = false;
  for (const n of incoming || []) {
    if (!n || typeof n.id !== 'string' || typeof n.updatedAt !== 'number') continue;
    const cur = notes.get(n.id);
    if (!cur || n.updatedAt > cur.updatedAt) {
      notes.set(n.id, n);
      changed = true;
    }
  }
  return changed;
}

let saveTimer = null;
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 300);
}
function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  const data = { version: 1, savedAt: Date.now(), notes: [...notes.values()] };
  try {
    writeJsonAtomic(NOTES_FILE, data);
    const daily = path.join(BACKUP_DIR, `notes-${today()}.json`);
    writeJsonAtomic(daily, data); // today's backup holds the latest state of the day
    const old = fs.readdirSync(BACKUP_DIR).filter((f) => /^notes-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
    for (const f of old.slice(0, Math.max(0, old.length - KEEP_BACKUPS))) fs.unlinkSync(path.join(BACKUP_DIR, f));
  } catch (e) {
    console.error('save failed', e);
  }
  scheduleReminderCheck();
}

/* ---------------- window + tray ---------------- */

function icon(name) {
  const p = path.join(ASSETS, name);
  return fs.existsSync(p) ? nativeImage.createFromPath(p) : nativeImage.createEmpty();
}

function createWindow(show = true) {
  win = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 760,
    minHeight: 480,
    show: false,
    backgroundColor: '#121019',
    icon: icon('icon.png'),
    title: 'Lavender',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#121019', symbolColor: '#b9a2ff', height: 40 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });
  Menu.setApplicationMenu(null);

  if (DEV) win.loadURL('http://localhost:5173');
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));

  win.once('ready-to-show', () => show && win.show());
  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      win.hide();
    }
  });
  // Links open in the normal browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:|^mailto:/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('http://localhost:5173') && !url.startsWith('file:')) {
      e.preventDefault();
      if (/^https?:|^mailto:/.test(url)) void shell.openExternal(url);
    }
  });
  if (DEV) win.webContents.on('before-input-event', (_e, input) => {
    if (input.key === 'F12') win.webContents.toggleDevTools();
  });
}

function showWindow() {
  if (!win || win.isDestroyed()) createWindow(true);
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function openAtLogin() {
  return app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin;
}
function setOpenAtLogin(on) {
  app.setLoginItemSettings({ openAtLogin: on, args: ['--hidden'] });
  buildTrayMenu();
}

function buildTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Lavender', click: showWindow },
      { type: 'separator' },
      { label: `Phone pair code: ${settings.code}`, enabled: false },
      { label: 'Start with Windows', type: 'checkbox', checked: openAtLogin(), click: (m) => setOpenAtLogin(m.checked) },
      { label: 'Open backup folder', click: () => void shell.openPath(DATA_DIR) },
      { type: 'separator' },
      {
        label: 'Quit (stops sync and reminders)',
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]),
  );
}

function createTray() {
  tray = new Tray(icon('tray.png'));
  tray.setToolTip('Lavender');
  tray.on('click', showWindow);
  buildTrayMenu();
}

/* ---------------- sync server ---------------- */

function addresses() {
  const out = [];
  const nets = os.networkInterfaces();
  for (const [name, list] of Object.entries(nets)) {
    if (/vEthernet|VirtualBox|VMware|WSL|Hyper-V|Loopback|Bluetooth|Tailscale|ZeroTier/i.test(name)) continue;
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal || a.address.startsWith('169.254.')) continue;
      out.push({ name, address: a.address });
    }
  }
  out.sort((a, b) => Number(/wi-?fi|wlan|wireless/i.test(b.name)) - Number(/wi-?fi|wlan|wireless/i.test(a.name)));
  return out.map((a) => a.address);
}

function syncInfo() {
  return {
    addresses: addresses(),
    port: PORT,
    code: settings.code,
    lastSync: settings.lastSync,
    dataDir: DATA_DIR,
    openAtLogin: openAtLogin(),
  };
}

const failures = [];
function lockedOut() {
  const cutoff = Date.now() - 10 * 60_000;
  while (failures.length && failures[0] < cutoff) failures.shift();
  return failures.length >= 10;
}

function codeMatches(given) {
  const a = Buffer.from(String(given || ''));
  const b = Buffer.from(settings.code);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function startServer() {
  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/ping') {
      return json(res, 200, { app: 'lavender', name: os.hostname(), version: app.getVersion() });
    }
    if (req.method === 'POST' && req.url === '/sync') {
      if (lockedOut()) return json(res, 429, { error: 'Too many wrong codes. Try again in 10 minutes.' });
      if (!codeMatches(req.headers['x-lavender-key'])) {
        failures.push(Date.now());
        return json(res, 401, { error: 'Wrong pair code' });
      }
      const chunks = [];
      let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size > 64 * 1024 * 1024) req.destroy();
        else chunks.push(c);
      });
      req.on('end', () => {
        let body;
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          return json(res, 400, { error: 'Bad JSON' });
        }
        if (merge(Array.isArray(body.notes) ? body.notes : [])) {
          saveNow();
          send('notes:changed', [...notes.values()]);
        }
        settings.lastSync = { at: Date.now(), device: String(body.device || 'Phone').slice(0, 40) };
        saveSettings();
        send('sync:info', syncInfo());
        json(res, 200, { notes: [...notes.values()] });
      });
      return;
    }
    json(res, 404, { error: 'Not found' });
  });
  server.on('error', (e) => console.error('sync server', e.message));
  server.listen(PORT, '0.0.0.0');
}

/* ---------------- reminders ---------------- */

function step(d, repeat) {
  if (repeat === 'daily') d.setDate(d.getDate() + 1);
  else if (repeat === 'weekly') d.setDate(d.getDate() + 7);
  else if (repeat === 'monthly') d.setMonth(d.getMonth() + 1);
}

/** Latest time the reminder went off at or before `now`, or null. */
function lastOccurrence(r, now) {
  if (!r || typeof r.at !== 'number' || r.at > now) return null;
  if (r.repeat === 'none' || !r.repeat) return r.at;
  const d = new Date(r.at);
  let prev = r.at;
  let guard = 0;
  while (d.getTime() <= now && guard++ < 20000) {
    prev = d.getTime();
    step(d, r.repeat);
  }
  return prev;
}

function nextOccurrence(r, now) {
  if (!r || typeof r.at !== 'number') return null;
  if (r.repeat === 'none' || !r.repeat) return r.at > now ? r.at : null;
  const d = new Date(r.at);
  let guard = 0;
  while (d.getTime() <= now && guard++ < 20000) step(d, r.repeat);
  return d.getTime();
}

function plain(n) {
  return String(n.text || '').replace(/\s+/g, ' ').trim().slice(0, 140);
}

function checkReminders() {
  const now = Date.now();
  let dirty = false;
  for (const n of notes.values()) {
    if (n.deleted || n.trashedAt || !n.reminder) continue;
    const last = lastOccurrence(n.reminder, now);
    if (last == null) continue;
    if ((settings.fired[n.id] || 0) >= last) continue;
    settings.fired[n.id] = last;
    dirty = true;
    if (now - last > 12 * 3600_000) continue; // too old to be useful
    if (!Notification.isSupported()) continue;
    const notif = new Notification({
      title: n.title?.trim() || 'Reminder',
      body: plain(n) || (n.title?.trim() ? '' : 'Reminder'),
      icon: path.join(ASSETS, 'icon.png'),
      silent: false,
    });
    notif.on('click', () => {
      showWindow();
      send('note:open', n.id);
    });
    notif.show();
  }
  // Forget reminders of notes that no longer exist.
  for (const id of Object.keys(settings.fired)) {
    if (!notes.has(id) || notes.get(id).deleted) {
      delete settings.fired[id];
      dirty = true;
    }
  }
  if (dirty) saveSettings();
}

let reminderTimer = null;
function scheduleReminderCheck() {
  clearTimeout(reminderTimer);
  const now = Date.now();
  let soonest = now + 60_000;
  for (const n of notes.values()) {
    if (n.deleted || n.trashedAt || !n.reminder) continue;
    const next = nextOccurrence(n.reminder, now);
    if (next != null && next < soonest) soonest = next;
  }
  reminderTimer = setTimeout(() => {
    checkReminders();
    scheduleReminderCheck();
  }, Math.max(500, soonest - now + 200));
}

/* ---------------- IPC ---------------- */

ipcMain.handle('notes:load', () => [...notes.values()]);
ipcMain.handle('notes:put', (_e, incoming) => {
  if (merge(incoming)) saveSoon();
});
ipcMain.handle('sync:info', () => syncInfo());
ipcMain.handle('sync:newCode', () => {
  settings.code = newCode();
  saveSettings();
  buildTrayMenu();
  return syncInfo();
});
ipcMain.handle('app:openAtLogin', (_e, on) => {
  setOpenAtLogin(!!on);
  return syncInfo();
});
ipcMain.handle('app:openDataFolder', () => shell.openPath(DATA_DIR));

/* ---------------- updates (GitHub Releases) ---------------- */

const REPO = 'EzanNebiu/Lavender-Notes';

function compareVersions(a, b) {
  const pa = String(a).replace(/^v/i, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b).replace(/^v/i, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

/** Asks GitHub for the latest release; returns it only if it is newer than this app. Sends nothing about you. */
ipcMain.handle('update:check', async () => {
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Lavender-Desktop' },
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const rel = await res.json();
  const version = String(rel.tag_name || '').replace(/^v/i, '');
  if (compareVersions(version, app.getVersion()) <= 0) return null;
  const exe = (rel.assets || []).find((a) => /setup.*\.exe$/i.test(a.name));
  if (!exe) return null;
  return {
    version,
    notes: String(rel.body || '').trim(),
    url: exe.browser_download_url,
    sha256: exe.digest || null,
    size: exe.size,
    pageUrl: rel.html_url,
  };
});

ipcMain.handle('app:version', () => app.getVersion());

/** Downloads the installer, verifies it, runs it silently and quits; the installer restarts Lavender. */
ipcMain.handle('update:install', async (_e, info) => {
  try {
    const u = new URL(info.url);
    if (u.protocol !== 'https:' || u.hostname !== 'github.com') return "Update link isn't from GitHub, so it wasn't downloaded.";
    const res = await fetch(info.url, { headers: { 'User-Agent': 'Lavender-Desktop' } });
    if (!res.ok || !res.body) return `Download failed (HTTP ${res.status}).`;
    if (!res.url.startsWith('https:')) return 'Download was redirected to an insecure address.';
    const dir = path.join(os.tmpdir(), 'lavender-update');
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `Lavender-Setup-${String(info.version).replace(/[^\w.-]/g, '')}.exe`);
    const hash = crypto.createHash('sha256');
    const out = fs.createWriteStream(file);
    let total = 0;
    let lastPct = -1;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      hash.update(value);
      total += value.length;
      if (!out.write(value)) await new Promise((r) => out.once('drain', r));
      const pct = info.size ? Math.floor((total / info.size) * 100) : -1;
      if (pct !== lastPct) send('update:progress', (lastPct = pct));
    }
    await new Promise((r, j) => out.end((err) => (err ? j(err) : r())));
    if (info.size && total !== info.size) return 'Download was incomplete. Try again.';
    if (info.sha256 && hash.digest('hex').toLowerCase() !== String(info.sha256).replace(/^sha256:/, '').toLowerCase()) {
      fs.rmSync(file, { force: true });
      return "The download didn't match GitHub's checksum, so it wasn't installed.";
    }
    if (saveTimer) saveNow();
    spawn(file, ['/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
    setTimeout(() => {
      quitting = true;
      app.quit();
    }, 400);
    return 'started';
  } catch (e) {
    return `Update failed: ${e.message || e}`;
  }
});

/* ---------------- start ---------------- */

app.on('second-instance', showWindow);
app.on('before-quit', () => {
  quitting = true;
  if (saveTimer) saveNow();
});
app.on('window-all-closed', () => {
  /* keep running in the tray */
});

app.whenReady().then(() => {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  loadNotes();
  if (!settings.firstRunDone) {
    settings.firstRunDone = true;
    if (app.isPackaged) setOpenAtLogin(true);
    saveSettings();
  }
  createTray();
  createWindow(!START_HIDDEN);
  startServer();
  checkReminders();
  scheduleReminderCheck();
});
