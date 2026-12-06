import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bell, ListChecks, Lock, Notebook, Pin, Plus, Settings as SettingsIcon, SquarePen, Trash2 } from 'lucide-react';
import { deleteNote, getState, purgeTrash, restoreNote, saveNote, trashNote, useStore } from './lib/store';
import { checklistStats, isEmpty, newNote, nextOccurrence, formatEdited } from './lib/notes';
import { platform, startPlatform } from './lib/platform';
import { lockNow, touch } from './lib/lock';
import type { Note, SyncState, UpdateInfo } from './lib/types';
import NoteList, { type SortBy } from './components/NoteList';
import NoteEditor from './components/NoteEditor';
import Settings from './components/Settings';
import { NotificationPrompt } from './components/Notifications';
import { UpdatePrompt } from './components/Updates';
import { autoCheckEnabled, checkForUpdate, updatesSupported } from './lib/updater';
import { DecryptedNote, LockedCover, PasscodeDialog, lockNote, unlockNote, useUnlocked } from './components/Lock';

type Filter = 'all' | 'pinned' | 'checklists' | 'reminders' | 'trash';

const FILTERS: { id: Filter; label: string; icon: typeof Notebook }[] = [
  { id: 'all', label: 'All notes', icon: Notebook },
  { id: 'pinned', label: 'Pinned', icon: Pin },
  { id: 'checklists', label: 'Checklists', icon: ListChecks },
  { id: 'reminders', label: 'Reminders', icon: Bell },
  { id: 'trash', label: 'Trash', icon: Trash2 },
];

const EMPTY: Record<Filter, string> = {
  all: 'No notes yet. Make your first one.',
  pinned: 'Pin a note to keep it on top.',
  checklists: 'Notes with checkboxes show up here.',
  reminders: 'Notes with a reminder show up here.',
  trash: 'Trash is empty. Deleted notes stay here for 30 days.',
};

function useMobile() {
  const q = '(max-width: 760px)';
  const [m, setM] = useState(() => platform === 'android' || window.matchMedia(q).matches);
  useEffect(() => {
    if (platform === 'android') return;
    const mq = window.matchMedia(q);
    const on = () => setM(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return m;
}

function matches(n: Note, f: Filter) {
  if (f === 'trash') return !!n.trashedAt;
  if (n.trashedAt) return false;
  if (f === 'pinned') return n.pinned;
  if (f === 'checklists') return checklistStats(n.content).total > 0;
  if (f === 'reminders') return !!n.reminder;
  return true;
}

function sortNotes(list: Note[], filter: Filter, sort: SortBy) {
  if (filter === 'trash') return list.sort((a, b) => (b.trashedAt ?? 0) - (a.trashedAt ?? 0));
  if (filter === 'reminders') {
    const key = (n: Note) => nextOccurrence(n.reminder!) ?? Number.MAX_SAFE_INTEGER;
    return list.sort((a, b) => key(a) - key(b));
  }
  const by: Record<SortBy, (a: Note, b: Note) => number> = {
    edited: (a, b) => b.updatedAt - a.updatedAt,
    'edited-old': (a, b) => a.updatedAt - b.updatedAt,
    created: (a, b) => b.createdAt - a.createdAt,
    'created-old': (a, b) => a.createdAt - b.createdAt,
    title: (a, b) => (a.title.trim() || a.text.trim()).localeCompare(b.title.trim() || b.text.trim(), undefined, { sensitivity: 'base' }),
  };
  return list.sort((a, b) => Number(b.pinned) - Number(a.pinned) || by[sort](a, b));
}

type Pending = { reason: string; then(): void } | null;

export default function App() {
  const ready = useStore((s) => s.ready);
  const all = useStore((s) => s.notes);
  const sync = useStore((s) => s.sync);
  const unlocked = useUnlocked();
  const mobile = useMobile();
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<SortBy>(() => (localStorage.getItem('lavender-sort') as SortBy) || 'edited');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<'list' | 'editor' | 'settings'>('list');
  const [confirm, setConfirm] = useState<{ title: string; body: string; action: string; run(): void } | null>(null);
  const [passcode, setPasscode] = useState<Pending>(null);
  const [notifPrompt, setNotifPrompt] = useState<'auto' | 'force' | null>(platform === 'android' ? 'auto' : null);
  const closeNotif = useCallback(() => setNotifPrompt(null), []);
  useEffect(() => {
    if (platform !== 'android') return;
    const on = () => setNotifPrompt('force');
    window.addEventListener('lavender:reminder-set', on);
    return () => window.removeEventListener('lavender:reminder-set', on);
  }, []);
  const [toast, setToast] = useState<{ text: string; undo?(): void } | null>(null);
  const [update, setUpdate] = useState<UpdateInfo | null>(null);

  // Look for a new version on start and then daily (only if enabled); always ask before installing.
  useEffect(() => {
    if (!updatesSupported) return;
    const run = () => {
      if (autoCheckEnabled()) void checkForUpdate().then((u) => u && setUpdate(u)).catch(() => {});
    };
    const first = setTimeout(run, 8000);
    const every = setInterval(run, 3 * 3_600_000);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, []);
  const fresh = useRef<string | null>(null);
  const searchRef = useRef<HTMLDivElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const showToast = (text: string, undo?: () => void) => {
    clearTimeout(toastTimer.current);
    setToast({ text, undo });
    toastTimer.current = setTimeout(() => setToast(null), 5000);
  };

  const chooseSort = (s: SortBy) => {
    setSort(s);
    localStorage.setItem('lavender-sort', s);
  };

  /** Leave the current note; drop it if it was just created and is still empty. */
  const leave = useCallback(() => {
    const id = fresh.current;
    fresh.current = null;
    if (!id) return;
    const n = getState().notes.find((x) => x.id === id);
    if (n && !n.deleted && isEmpty(n)) deleteNote(id);
  }, []);

  const open = useCallback(
    (id: string) => {
      if (id !== fresh.current) leave();
      setSelectedId(id);
      setView('editor');
    },
    [leave],
  );

  useEffect(() => {
    void startPlatform(open);
  }, [open]);

  useEffect(() => {
    if (ready) purgeTrash();
  }, [ready]);

  // A locked note asks for the passcode every time it is opened: leaving it locks again.
  useEffect(() => () => void setTimeout(lockNow, 0), [selectedId, view]);

  // Locked notes close again when the app goes to the background, and after 5 idle minutes.
  useEffect(() => {
    const onHide = () => document.visibilityState === 'hidden' && platform === 'android' && lockNow();
    const onActive = () => touch();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pointerdown', onActive);
    window.addEventListener('keydown', onActive);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pointerdown', onActive);
      window.removeEventListener('keydown', onActive);
    };
  }, []);

  const create = useCallback(
    (kind: 'note' | 'checklist') => {
      leave();
      const n = saveNote(newNote(kind));
      fresh.current = n.id;
      setFilter((f) => (f === 'all' || f === 'checklists' ? f : 'all'));
      setQuery('');
      setSelectedId(n.id);
      setView('editor');
      setTimeout(() => {
        const sel = kind === 'checklist' ? '.note-body .ProseMirror' : '.note-title';
        (document.querySelector(sel) as HTMLElement | null)?.focus();
      }, 60);
    },
    [leave],
  );

  // Desktop shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'n') {
        e.preventDefault();
        create(e.shiftKey ? 'checklist' : 'note');
      } else if (k === 'f' && !(document.activeElement as HTMLElement)?.closest('.ProseMirror')) {
        e.preventDefault();
        searchRef.current?.querySelector('input')?.focus();
      } else if (k === 'l' && e.shiftKey) {
        e.preventDefault();
        lockNow();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [create]);

  // Android back button
  const backRef = useRef<() => boolean>(() => false);
  backRef.current = () => {
    if (passcode) return setPasscode(null), true;
    if (confirm) return setConfirm(null), true;
    if (view !== 'list') {
      leave();
      setView('list');
      return true;
    }
    return false;
  };
  useEffect(() => {
    if (platform !== 'android') return;
    let remove: (() => void) | undefined;
    void import('@capacitor/app').then(({ App: CapApp }) => {
      const h = CapApp.addListener('backButton', () => {
        if (!backRef.current()) void CapApp.minimizeApp();
      });
      remove = () => void h.then((x) => x.remove());
    });
    return () => remove?.();
  }, []);

  const notes = useMemo(() => all.filter((n) => !n.deleted), [all]);
  const counts = useMemo(
    () => Object.fromEntries(FILTERS.map((f) => [f.id, notes.filter((n) => matches(n, f.id)).length])) as Record<Filter, number>,
    [notes],
  );
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = notes.filter((n) => matches(n, filter) && (!q || n.title.toLowerCase().includes(q) || n.text.toLowerCase().includes(q)));
    return sortNotes(list, filter, sort);
  }, [notes, filter, query, sort]);

  const selected = notes.find((n) => n.id === selectedId) ?? null;

  if (!ready) return <div className="boot" />;

  const close = () => {
    setSelectedId(null);
    setView('list');
  };

  const moveToTrash = (n: Note) => {
    if (fresh.current === n.id) fresh.current = null;
    if (isEmpty(n)) {
      deleteNote(n.id);
      close();
      return;
    }
    trashNote(n.id);
    close();
    showToast('Moved to trash', () => restoreNote(n.id));
  };

  const askDeleteForever = (n: Note) =>
    setConfirm({
      title: 'Delete forever?',
      body: 'This removes the note from your phone and laptop. Older daily backups on the laptop still have it.',
      action: 'Delete forever',
      run: () => {
        deleteNote(n.id);
        close();
      },
    });

  const toggleLock = (n: Note) => {
    if (n.locked) {
      void unlockNote(n).then(() => showToast('Lock removed'));
      return;
    }
    const doLock = () => {
      const current = getState().notes.find((x) => x.id === n.id);
      if (current) void lockNote(current).then(() => showToast('Note locked'));
    };
    if (unlocked) doLock();
    else setPasscode({ reason: 'Enter your passcode to lock this note.', then: doLock });
  };

  const editorFor = (n: Note) => {
    const common = {
      mobile,
      onBack: () => {
        leave();
        setView('list');
      },
      onTrash: () => moveToTrash(n),
      onToggleLock: () => toggleLock(n),
      onRestore: () => {
        restoreNote(n.id);
        showToast('Note restored');
      },
      onDeleteForever: () => askDeleteForever(n),
    };
    if (n.locked && !unlocked) {
      return (
        <LockedCover
          key={n.id}
          note={n}
          mobile={mobile}
          onBack={common.onBack}
          onUnlock={() => setPasscode({ reason: 'Enter your passcode to open this note.', then: () => {} })}
        />
      );
    }
    if (n.locked) {
      return (
        <DecryptedNote key={n.id} note={n}>
          {(view, persist) => <NoteEditor key={n.id} note={view} persist={persist} {...common} />}
        </DecryptedNote>
      );
    }
    return <NoteEditor key={n.id} note={n} {...common} />;
  };

  const editor = selected ? editorFor(selected) : null;

  const overlays = (
    <>
      {confirm && (
        <div className="scrim" onClick={() => setConfirm(null)}>
          <div className="dialog" onClick={(e) => e.stopPropagation()} role="alertdialog">
            <h3>{confirm.title}</h3>
            <p className="muted">{confirm.body}</p>
            <div className="row">
              <div className="spacer" />
              <button className="btn ghost" onClick={() => setConfirm(null)}>
                Cancel
              </button>
              <button
                className="btn danger-fill"
                autoFocus
                onClick={() => {
                  confirm.run();
                  setConfirm(null);
                }}
              >
                {confirm.action}
              </button>
            </div>
          </div>
        </div>
      )}
      {update && !passcode && !notifPrompt && <UpdatePrompt info={update} onClose={() => setUpdate(null)} />}
      {notifPrompt && !passcode && <NotificationPrompt force={notifPrompt === 'force'} onClose={closeNotif} />}
      {passcode && (
        <PasscodeDialog
          reason={passcode.reason}
          onCancel={() => setPasscode(null)}
          onDone={() => {
            const then = passcode.then;
            setPasscode(null);
            then();
          }}
        />
      )}
      {toast && (
        <div className={`toast ${mobile ? 'mobile' : ''}`}>
          <span>{toast.text}</span>
          {toast.undo && (
            <button
              onClick={() => {
                toast.undo!();
                setToast(null);
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}
    </>
  );

  const emptyTrash =
    filter === 'trash' && counts.trash > 0 ? (
      <button
        className="btn ghost danger small-btn"
        onClick={() =>
          setConfirm({
            title: 'Empty the trash?',
            body: `${counts.trash} note${counts.trash === 1 ? '' : 's'} will be deleted forever on both devices.`,
            action: 'Empty trash',
            run: () => notes.filter((n) => n.trashedAt).forEach((n) => deleteNote(n.id)),
          })
        }
      >
        Empty
      </button>
    ) : null;

  const lockButton = unlocked && (
    <button className="icon-btn on" onClick={lockNow} title="Lock notes again (Ctrl+Shift+L)" aria-label="Lock notes again">
      <Lock size={17} />
    </button>
  );

  const list = (
    <NoteList
      notes={visible}
      selectedId={view === 'settings' || mobile ? null : selectedId}
      query={query}
      onQuery={setQuery}
      onSelect={open}
      emptyText={query ? 'No notes match your search.' : EMPTY[filter]}
      sort={sort}
      onSort={chooseSort}
      showSort={filter !== 'trash' && filter !== 'reminders'}
      trash={filter === 'trash'}
    />
  );

  if (mobile) {
    return (
      <div className="app mobile">
        {view === 'list' && (
          <div className="mobile-list">
            <header className="mobile-head">
              <h1>Lavender</h1>
              <SyncBadge sync={sync} />
              <div className="spacer" />
              {lockButton}
              <button className="icon-btn" onClick={() => setView('settings')} aria-label="Settings">
                <SettingsIcon size={20} />
              </button>
            </header>
            <div className="chips">
              {FILTERS.map((f) => (
                <button key={f.id} className={`filter-chip ${filter === f.id ? 'on' : ''}`} onClick={() => setFilter(f.id)}>
                  {f.label}
                  {counts[f.id] > 0 && <span className="count">{counts[f.id]}</span>}
                </button>
              ))}
            </div>
            {emptyTrash && <div className="trash-bar">{emptyTrash}</div>}
            {list}
            {filter !== 'trash' && (
              <div className="fabs">
                <button className="fab small" onClick={() => create('checklist')} aria-label="New checklist">
                  <ListChecks size={20} />
                </button>
                <button className="fab" onClick={() => create('note')} aria-label="New note">
                  <Plus size={26} />
                </button>
              </div>
            )}
          </div>
        )}
        {view === 'editor' && editor}
        {view === 'settings' && <Settings mobile onClose={() => setView('list')} onUpdate={setUpdate} />}
        {overlays}
      </div>
    );
  }

  return (
    <div className="app desktop">
      <aside className="sidebar">
        <div className="drag brand">
          <span className="logo" />
          Lavender
        </div>
        <div className="new-buttons">
          <button className="btn primary wide" onClick={() => create('note')} title="Ctrl+N">
            <SquarePen size={16} /> New note
          </button>
          <button className="btn ghost wide" onClick={() => create('checklist')} title="Ctrl+Shift+N">
            <ListChecks size={16} /> New checklist
          </button>
        </div>
        <nav>
          {FILTERS.map((f) => (
            <button
              key={f.id}
              className={`nav-item ${f.id === 'trash' ? 'trash-item' : ''} ${filter === f.id && view !== 'settings' ? 'on' : ''}`}
              onClick={() => {
                setFilter(f.id);
                if (view === 'settings') setView('editor');
              }}
            >
              <f.icon size={16} />
              <span>{f.label}</span>
              <span className="count">{counts[f.id] || ''}</span>
            </button>
          ))}
        </nav>
        <div className="spacer" />
        <div className="sidebar-foot">
          <div className="row tight">
            <SyncBadge sync={sync} long />
            <div className="spacer" />
            {lockButton}
          </div>
          <button className={`nav-item ${view === 'settings' ? 'on' : ''}`} onClick={() => setView(view === 'settings' ? 'editor' : 'settings')}>
            <SettingsIcon size={16} />
            <span>Settings</span>
          </button>
        </div>
      </aside>
      <section className="list-col">
        <div className="drag list-head">
          <h2>{FILTERS.find((f) => f.id === filter)!.label}</h2>
          <span className="muted">{visible.length}</span>
          <div className="spacer" />
          {emptyTrash}
        </div>
        <div ref={searchRef} className="list-wrap">
          {list}
        </div>
      </section>
      <main className="editor-col">
        <div className="drag editor-drag" />
        {view === 'settings' ? (
          <Settings mobile={false} onClose={() => setView('editor')} onUpdate={setUpdate} />
        ) : (
          editor ?? (
            <div className="placeholder">
              <span className="logo big" />
              <p>Select a note, or press Ctrl+N to start one.</p>
            </div>
          )
        )}
      </main>
      {overlays}
    </div>
  );
}


function SyncBadge({ sync, long }: { sync: SyncState; long?: boolean }) {
  const text =
    platform === 'desktop'
      ? sync.lastSync
        ? `Phone synced ${formatEdited(sync.lastSync)}`
        : 'Waiting for phone'
      : sync.status === 'syncing'
        ? 'Syncing'
        : sync.status === 'ok'
          ? 'Synced'
          : sync.status === 'unpaired'
            ? 'Not paired'
            : sync.status === 'offline'
              ? 'Offline'
              : sync.status === 'error'
                ? 'Sync issue'
                : '';
  if (platform === 'web') return null;
  const status = platform === 'desktop' ? (sync.lastSync ? 'ok' : 'idle') : sync.status;
  return (
    <span className={`sync-badge ${long ? 'long' : ''}`} title={sync.message ?? text}>
      <span className={`status-dot ${status}`} />
      {text}
    </span>
  );
}
