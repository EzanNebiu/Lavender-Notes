import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ArrowLeft, Lock } from 'lucide-react';
import type { Note } from '../lib/types';
import { getState, saveNote } from '../lib/store';
import { currentPasscode, encrypt, isUnlocked, passcodeExists, readLocked, remember, subscribeLock, touch, unlock, type Plain } from '../lib/lock';

export function useUnlocked() {
  return useSyncExternalStore(subscribeLock, isUnlocked);
}

/** Asks for the passcode, or has the user create one if no note is locked yet. */
export function PasscodeDialog({ reason, onDone, onCancel }: { reason: string; onDone(): void; onCancel(): void }) {
  const creating = !passcodeExists(getState().notes);
  const [pass, setPass] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError('');
    if (!/^\d{4,12}$/.test(pass)) return setError('Use 4 to 12 digits.');
    if (creating && pass !== again) return setError("The two passcodes don't match.");
    setBusy(true);
    const ok = await unlock(pass, getState().notes);
    setBusy(false);
    if (!ok) {
      setPass('');
      return setError('Wrong passcode.');
    }
    onDone();
  };

  return (
    <div className="scrim" onClick={onCancel}>
      <form
        className="dialog passcode"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="lock-badge">
          <Lock size={22} />
        </div>
        <h3>{creating ? 'Create a passcode' : 'Enter passcode'}</h3>
        <p className="muted">
          {creating
            ? 'One passcode for all locked notes, on your phone and laptop. There is no way to recover it, so pick one you will remember.'
            : reason}
        </p>
        <input
          className="pin-input"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          autoFocus
          placeholder="Passcode"
          value={pass}
          onChange={(e) => setPass(e.target.value.replace(/\D/g, ''))}
          maxLength={12}
        />
        {creating && (
          <input
            className="pin-input"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            placeholder="Repeat passcode"
            value={again}
            onChange={(e) => setAgain(e.target.value.replace(/\D/g, ''))}
            maxLength={12}
          />
        )}
        {error && <p className="error">{error}</p>}
        <div className="row">
          <div className="spacer" />
          <button type="button" className="btn ghost" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? 'Checking…' : creating ? 'Create & lock' : 'Unlock'}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Shown in place of a locked note until the passcode is entered. */
export function LockedCover({ note, mobile, onBack, onUnlock }: { note: Note; mobile: boolean; onBack(): void; onUnlock(): void }) {
  // Ask for the passcode straight away when the note is opened.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => onUnlock(), [note.id]);
  return (
    <div className={`editor-pane ${mobile ? 'mobile' : ''}`}>
      <header className="editor-head">
        {mobile && (
          <button className="icon-btn" onClick={onBack} aria-label="Back">
            <ArrowLeft size={20} />
          </button>
        )}
      </header>
      <div className="locked-cover">
        <div className="lock-badge big">
          <Lock size={30} />
        </div>
        <h2>{note.title.trim() || 'Locked note'}</h2>
        <p className="muted">This note is locked.</p>
        <button className="btn primary" onClick={onUnlock}>
          Unlock
        </button>
      </div>
    </div>
  );
}

/** Decrypts a locked note and gives the editor a plain view that re-encrypts on save. */
export function DecryptedNote({ note, children }: { note: Note; children(view: Note, persist: (n: Note) => Note): ReactNode }) {
  const [plain, setPlain] = useState<{ at: number; value: Plain } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    void readLocked(note).then((value) => {
      if (!live) return;
      if (value) setPlain({ at: note.updatedAt, value });
      else setFailed(true);
    });
    return () => {
      live = false;
    };
  }, [note]);

  if (failed) return <div className="locked-cover"><p className="muted">This note couldn't be opened with the current passcode.</p></div>;
  if (!plain) return null;

  const view: Note = { ...note, content: plain.value.content, text: plain.value.text, updatedAt: plain.at };
  return <>{children(view, persistLocked)}</>;
}

let chain = Promise.resolve();

/** Saves a locked note: assigns the time now, encrypts, then stores only the ciphertext. */
export function persistLocked(n: Note): Note {
  touch();
  const prev = getState().notes.find((x) => x.id === n.id);
  const updatedAt = Math.max(Date.now(), (prev?.updatedAt ?? 0) + 1, n.updatedAt + 1);
  const value: Plain = { content: n.content, text: n.text };
  const saved: Note = { ...n, updatedAt };
  const pass = currentPasscode(); // captured now: the note may be closed (and locked) before encryption runs
  remember(saved, value);
  chain = chain
    .then(async () => {
      const cipher = await encrypt(value, pass);
      saveNote({ ...n, content: null, text: '', locked: true, cipher, updatedAt }, true);
    })
    .catch((e) => console.error('encrypt failed', e));
  return saved;
}

/** Locks a plain note with the current passcode. */
export async function lockNote(n: Note) {
  const value: Plain = { content: n.content, text: n.text };
  const cipher = await encrypt(value);
  const updatedAt = Math.max(Date.now(), n.updatedAt + 1);
  remember({ ...n, updatedAt }, value);
  saveNote({ ...n, content: null, text: '', locked: true, cipher, updatedAt }, true);
}

/** Removes the lock: stores the note in plain text again. */
export async function unlockNote(n: Note) {
  const value = await readLocked(n);
  if (!value) return;
  saveNote({ ...n, content: value.content, text: value.text, locked: false, cipher: null });
}
