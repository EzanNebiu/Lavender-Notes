import { useSyncExternalStore } from 'react';
import type { Note, SyncState } from './types';
import { mergeNotes, tombstone } from './notes';

interface State {
  ready: boolean;
  notes: Note[];
  sync: SyncState;
}

let state: State = { ready: false, notes: [], sync: { status: 'idle', lastSync: null } };
const listeners = new Set<() => void>();

function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function getState() {
  return state;
}

export function useStore<T>(select: (s: State) => T): T {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => select(state),
  );
}

/** Set by the platform: saves changed notes and reacts to the new list. */
type Persist = (all: Note[], changed: Note[]) => void;
let persist: Persist = () => {};

export function init(notes: Note[], p: Persist) {
  persist = p;
  set({ ready: true, notes });
}

export function setSync(sync: SyncState) {
  set({ sync });
}

/** Saves a note. `keepTime` keeps the given updatedAt (used when it was assigned before encrypting). */
export function saveNote(note: Note, keepTime = false) {
  const updated = keepTime ? note : { ...note, updatedAt: Math.max(Date.now(), note.updatedAt + 1) };
  const notes = state.notes.some((n) => n.id === note.id)
    ? state.notes.map((n) => (n.id === note.id ? updated : n))
    : [updated, ...state.notes];
  set({ notes });
  persist(notes, [updated]);
  return updated;
}

export function trashNote(id: string) {
  const n = state.notes.find((x) => x.id === id);
  if (n) saveNote({ ...n, trashedAt: Date.now(), pinned: false });
}

export function restoreNote(id: string) {
  const n = state.notes.find((x) => x.id === id);
  if (n) saveNote({ ...n, trashedAt: null });
}

/** Removes trashed notes older than 30 days. */
export function purgeTrash() {
  const cutoff = Date.now() - 30 * 86_400_000;
  for (const n of state.notes) if (!n.deleted && n.trashedAt && n.trashedAt < cutoff) deleteNote(n.id);
}

/** Deletes for good (leaves a tombstone so the other device deletes it too). */
export function deleteNote(id: string) {
  const n = state.notes.find((x) => x.id === id);
  if (!n) return;
  const t = tombstone(n);
  const notes = state.notes.map((x) => (x.id === id ? t : x));
  set({ notes });
  persist(notes, [t]);
}

/** Notes that arrived from the other device (or the desktop backend). Does not persist again. */
export function applyExternal(incoming: Note[]) {
  const { notes, changed } = mergeNotes(state.notes, incoming);
  if (changed) set({ notes });
  return changed;
}
