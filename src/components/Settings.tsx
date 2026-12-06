import { useEffect, useState } from 'react';
import { ArrowLeft, FolderOpen, Laptop, RefreshCw, Smartphone, X } from 'lucide-react';
import type { DesktopSyncInfo, UpdateInfo } from '../lib/types';
import { platform } from '../lib/platform';
import { useStore } from '../lib/store';
import { formatEdited } from '../lib/notes';
import { ReminderStatus } from './Notifications';
import { UpdateSettings } from './Updates';

export default function Settings({ mobile, onClose, onUpdate }: { mobile: boolean; onClose(): void; onUpdate(info: UpdateInfo): void }) {
  return (
    <div className={`settings ${mobile ? 'mobile' : ''}`}>
      <header className="settings-head">
        <button className="icon-btn" onClick={onClose} aria-label="Close settings">
          {mobile ? <ArrowLeft size={20} /> : <X size={18} />}
        </button>
        <h2>Settings</h2>
      </header>
      <div className="settings-body">
        {platform === 'desktop' && <DesktopSettings />}
        {platform === 'android' && (
          <>
            <ReminderStatus />
            <AndroidSettings />
          </>
        )}
        {platform === 'web' && <p className="muted">Browser preview. Sync works in the desktop and Android apps.</p>}
        {platform !== 'web' && <UpdateSettings onFound={onUpdate} />}
        <p className="about">Lavender · your notes stay on your phone and laptop only.</p>
      </div>
    </div>
  );
}

function DesktopSettings() {
  const api = window.lavender!;
  const [info, setInfo] = useState<DesktopSyncInfo | null>(null);
  useEffect(() => {
    void api.syncInfo().then(setInfo);
    return api.onSynced(setInfo);
  }, [api]);
  if (!info) return null;
  return (
    <>
      <section className="panel">
        <h3>
          <Smartphone size={16} /> Pair your phone
        </h3>
        <p className="muted">
          In Lavender on your phone, open Settings and enter this address and code. Both devices need to be on the same Wi-Fi.
        </p>
        <div className="pair-grid">
          <span className="muted">Address</span>
          <span className="mono big">{info.addresses[0] ?? 'No Wi-Fi connection'}</span>
          {info.addresses.length > 1 && (
            <>
              <span className="muted">Also</span>
              <span className="mono">{info.addresses.slice(1).join(', ')}</span>
            </>
          )}
          <span className="muted">Pair code</span>
          <span className="mono big accent">{info.code}</span>
        </div>
        <div className="row">
          <span className="muted">
            {info.lastSync ? `Last sync with ${info.lastSync.device}: ${formatEdited(info.lastSync.at)}` : 'No phone has synced yet'}
          </span>
          <div className="spacer" />
          <button className="btn ghost" onClick={() => void api.newCode().then(setInfo)}>
            New code
          </button>
        </div>
      </section>
      <section className="panel">
        <h3>
          <Laptop size={16} /> This laptop
        </h3>
        <label className="toggle">
          <input type="checkbox" checked={info.openAtLogin} onChange={(e) => void api.setOpenAtLogin(e.target.checked).then(setInfo)} />
          <span>Start with Windows (in the tray), so reminders and phone sync work all the time</span>
        </label>
        <div className="row">
          <span className="muted mono small">{info.dataDir}</span>
          <div className="spacer" />
          <button className="btn ghost" onClick={() => void api.openDataFolder()}>
            <FolderOpen size={15} /> Open backup folder
          </button>
        </div>
        <p className="muted small">notes.json is the main copy. A dated copy goes into backups/ every day; the last 60 days are kept.</p>
      </section>
    </>
  );
}

function AndroidSettings() {
  const sync = useStore((s) => s.sync);
  const [mod, setMod] = useState<typeof import('../lib/android') | null>(null);
  const [host, setHost] = useState('');
  const [code, setCode] = useState('');
  const [finding, setFinding] = useState(false);
  const [note, setNote] = useState('');

  useEffect(() => {
    void import('../lib/android').then((m) => {
      setMod(m);
      const p = m.getPairing();
      if (p) {
        setHost(p.host);
        setCode(p.code);
      }
    });
  }, []);
  if (!mod) return null;
  const paired = mod.getPairing();

  const find = async () => {
    setFinding(true);
    setNote('Looking for your laptop on this Wi-Fi…');
    const h = await mod.discover(host || undefined);
    setFinding(false);
    if (h) {
      setHost(h);
      setNote(`Found it at ${h}`);
    } else {
      setNote('Not found. Make sure Lavender is running on the laptop, then type the address it shows.');
    }
  };

  const statusText: Record<string, string> = {
    idle: 'Not synced yet',
    syncing: 'Syncing…',
    ok: `Synced ${sync.lastSync ? formatEdited(sync.lastSync) : ''}`,
    offline: sync.message ?? 'Laptop not reachable',
    unpaired: 'Not paired',
    error: sync.message ?? 'Sync failed',
  };

  return (
    <section className="panel">
      <h3>
        <Laptop size={16} /> Sync with your laptop
      </h3>
      <p className="muted">
        Open Lavender on the laptop → Settings to see its address and pair code. Notes sync on their own whenever the phone and laptop are on the same Wi-Fi.
      </p>
      <label className="field">
        <span>Laptop address</span>
        <div className="row tight">
          <input inputMode="decimal" value={host} onChange={(e) => setHost(e.target.value.trim())} placeholder="192.168.0.106" />
          <button className="btn ghost" disabled={finding} onClick={() => void find()}>
            {finding ? 'Searching…' : 'Find'}
          </button>
        </div>
      </label>
      <label className="field">
        <span>Pair code</span>
        <input inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value.trim())} placeholder="6 digits" maxLength={6} />
      </label>
      {note && <p className="muted small">{note}</p>}
      <div className="row">
        <span className={`status-dot ${sync.status}`} />
        <span className="muted">{statusText[sync.status]}</span>
        <div className="spacer" />
        {paired && (
          <button
            className="btn ghost danger"
            onClick={() => {
              mod.setPairing(null);
              setNote('Unpaired.');
              void mod.syncNow();
            }}
          >
            Unpair
          </button>
        )}
        <button
          className="btn primary"
          disabled={!host || code.length < 6}
          onClick={() => {
            setNote('');
            void mod.pairAndSync({ host, code });
          }}
        >
          <RefreshCw size={15} /> {paired ? 'Sync now' : 'Pair & sync'}
        </button>
      </div>
    </section>
  );
}
