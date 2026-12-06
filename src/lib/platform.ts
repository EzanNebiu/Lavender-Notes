import { Capacitor } from '@capacitor/core';
import type { Note } from './types';
import { applyExternal, init, setSync } from './store';

export type PlatformKind = 'desktop' | 'android' | 'web';

export const platform: PlatformKind = window.lavender
  ? 'desktop'
  : Capacitor.isNativePlatform()
    ? 'android'
    : 'web';

type OpenNote = (id: string) => void;

export async function startPlatform(openNote: OpenNote) {
  if (platform === 'desktop') return startDesktop(openNote);
  if (platform === 'android') {
    const m = await import('./android');
    return m.startAndroid(openNote);
  }
  return startWeb();
}

async function startDesktop(openNote: OpenNote) {
  const api = window.lavender!;
  const notes = await api.load();
  init(notes, (_all, changed) => {
    void api.put(changed);
  });
  api.onChanged((incoming) => applyExternal(incoming));
  api.onOpenNote(openNote);
  const showSynced = (info: { lastSync: { at: number } | null }) =>
    setSync({ status: info.lastSync ? 'ok' : 'idle', lastSync: info.lastSync?.at ?? null });
  api.onSynced(showSynced);
  showSynced(await api.syncInfo());
}

/** Plain browser, for development only. */
function startWeb() {
  const KEY = 'lavender-notes';
  let notes: Note[] = [];
  try {
    notes = JSON.parse(localStorage.getItem(KEY) || '[]');
  } catch {
    notes = [];
  }
  init(notes, (all) => localStorage.setItem(KEY, JSON.stringify(all)));
  setSync({ status: 'idle', lastSync: null });
}
