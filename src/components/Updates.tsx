import { useEffect, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import type { UpdateInfo } from '../lib/types';
import { platform } from '../lib/platform';
import { formatEdited } from '../lib/notes';
import {
  appVersion, autoCheckEnabled, canInstall, checkForUpdate, installUpdate, lastChecked, openInstallSettings, setAutoCheck, skipVersion,
} from '../lib/updater';

/** "Lavender x.y is available" dialog: Later, Skip this version, or Update. */
export function UpdatePrompt({ info, onClose }: { info: UpdateInfo; onClose(): void }) {
  const [state, setState] = useState<'ask' | 'permission' | 'working' | 'error'>('ask');
  const [error, setError] = useState('');
  const [pct, setPct] = useState(-1);

  useEffect(() => {
    if (platform !== 'desktop') return;
    return window.lavender!.onUpdateProgress(setPct);
  }, []);

  // Coming back from Android's "Install unknown apps" screen: carry on.
  useEffect(() => {
    if (state !== 'permission') return;
    const onVisible = async () => {
      if (document.visibilityState === 'visible' && (await canInstall())) void start();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const start = async () => {
    if (!(await canInstall())) return setState('permission');
    setState('working');
    const r = await installUpdate(info);
    if (r === 'started') {
      if (platform === 'android') onClose(); // Android's installer takes over
      return;
    }
    setError(r);
    setState('error');
  };

  // Release notes are Markdown; show them as plain text.
  const notes = info.notes
    .replace(/^#+\s*/gm, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim();

  return (
    <div className="scrim">
      <div className="dialog passcode update" role="dialog">
        <div className="lock-badge">
          <Download size={22} />
        </div>
        <h3>Lavender {info.version} is available</h3>
        {state === 'ask' && (
          <>
            {notes && <div className="release-notes">{notes}</div>}
            <p className="muted small">
              {platform === 'android'
                ? 'It downloads from GitHub, is checked against GitHub’s checksum, then Android asks you to confirm. Your notes stay as they are.'
                : 'It downloads from GitHub, is checked against GitHub’s checksum, installs and restarts Lavender. Your notes stay as they are.'}
            </p>
          </>
        )}
        {state === 'permission' && (
          <p className="muted">
            Android needs your OK to let Lavender install its own updates. Turn on <b>Allow from this source</b>, then come back here.
          </p>
        )}
        {state === 'working' && (
          <div className="update-progress">
            <div className="bar">
              <span style={{ width: pct >= 0 ? `${pct}%` : '35%' }} className={pct < 0 ? 'indeterminate' : ''} />
            </div>
            <span className="muted small">
              {platform === 'desktop' ? (pct >= 100 ? 'Installing… Lavender will restart.' : `Downloading… ${pct >= 0 ? pct + '%' : ''}`) : 'Downloading…'}
            </span>
          </div>
        )}
        {state === 'error' && <p className="error">{error}</p>}
        <div className="row">
          {state === 'ask' && (
            <button
              className="btn ghost"
              onClick={() => {
                skipVersion(info.version);
                onClose();
              }}
            >
              Skip this version
            </button>
          )}
          <div className="spacer" />
          {state !== 'working' && (
            <button className="btn ghost" onClick={onClose}>
              Later
            </button>
          )}
          {state === 'ask' && (
            <button className="btn primary" onClick={() => void start()}>
              Update
            </button>
          )}
          {state === 'permission' && (
            <button className="btn primary" onClick={() => void openInstallSettings()}>
              Open settings
            </button>
          )}
          {state === 'error' && (
            <button className="btn primary" onClick={() => void start()}>
              Try again
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Settings panel: current version, automatic checks, and "Check now". */
export function UpdateSettings({ onFound }: { onFound(info: UpdateInfo): void }) {
  const [version, setVersion] = useState('');
  const [auto, setAuto] = useState(autoCheckEnabled());
  const [status, setStatus] = useState('');
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    void appVersion().then(setVersion);
  }, []);

  const check = async () => {
    setChecking(true);
    setStatus('');
    try {
      const info = await checkForUpdate({ force: true });
      if (info) onFound(info);
      else setStatus('You have the latest version.');
    } catch {
      setStatus("Couldn't reach GitHub. Check your internet connection.");
    }
    setChecking(false);
  };

  const last = lastChecked();
  return (
    <section className="panel">
      <h3>
        <RefreshCw size={16} /> Updates
      </h3>
      <div className="row">
        <span>
          Lavender <span className="accent">{version}</span>
        </span>
        <div className="spacer" />
        <button className="btn ghost" disabled={checking} onClick={() => void check()}>
          {checking ? 'Checking…' : 'Check now'}
        </button>
      </div>
      <label className="toggle">
        <input
          type="checkbox"
          checked={auto}
          onChange={(e) => {
            setAuto(e.target.checked);
            setAutoCheck(e.target.checked);
          }}
        />
        <span>Check for updates once a day. Lavender always asks before updating.</span>
      </label>
      <p className="muted small">{status || (last ? `Last checked ${formatEdited(last)}.` : 'Not checked yet.')}</p>
    </section>
  );
}
