import type { Note, Reminder, Repeat } from './types';

export function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

const CHECKLIST_DOC = {
  type: 'doc',
  content: [{ type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph' }] }] }],
};

export function newNote(kind: 'note' | 'checklist' = 'note'): Note {
  const now = Date.now();
  return {
    id: uid(),
    title: '',
    content: kind === 'checklist' ? CHECKLIST_DOC : { type: 'doc', content: [{ type: 'paragraph' }] },
    text: '',
    pinned: false,
    reminder: null,
    createdAt: now,
    updatedAt: now,
    deleted: false,
  };
}

export function tombstone(n: Note): Note {
  return {
    ...n,
    title: '',
    content: null,
    text: '',
    reminder: null,
    pinned: false,
    locked: false,
    cipher: null,
    trashedAt: null,
    deleted: true,
    updatedAt: Math.max(Date.now(), n.updatedAt + 1),
  };
}

/** Newer copy of each note wins. Returns the merged list and whether `base` changed. */
export function mergeNotes(base: Note[], incoming: Note[]): { notes: Note[]; changed: boolean } {
  const map = new Map(base.map((n) => [n.id, n]));
  let changed = false;
  for (const n of incoming) {
    if (!n || typeof n.id !== 'string') continue;
    const cur = map.get(n.id);
    if (!cur || n.updatedAt > cur.updatedAt) {
      map.set(n.id, n);
      changed = true;
    }
  }
  return { notes: changed ? [...map.values()] : base, changed };
}

export function isEmpty(n: Note): boolean {
  return !n.locked && !n.title.trim() && !n.text.trim() && !n.reminder;
}

interface DocNode {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: DocNode[];
}

export function checklistStats(content: unknown): { done: number; total: number } {
  let done = 0;
  let total = 0;
  const walk = (node: DocNode | undefined) => {
    if (!node) return;
    if (node.type === 'taskItem') {
      total++;
      if (node.attrs?.checked) done++;
    }
    node.content?.forEach(walk);
  };
  walk(content as DocNode);
  return { done, total };
}

const STEP: Record<Exclude<Repeat, 'none'>, (d: Date) => void> = {
  daily: (d) => d.setDate(d.getDate() + 1),
  weekly: (d) => d.setDate(d.getDate() + 7),
  monthly: (d) => d.setMonth(d.getMonth() + 1),
};

/** Next time the reminder goes off at or after `from`; null if a one-off reminder has passed. */
export function nextOccurrence(r: Reminder, from = Date.now()): number | null {
  if (r.repeat === 'none') return r.at >= from ? r.at : null;
  const d = new Date(r.at);
  let guard = 0;
  while (d.getTime() < from && guard++ < 5000) STEP[r.repeat](d);
  return d.getTime();
}

export function formatWhen(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const diffDays = Math.round((day - today) / 86400000);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (diffDays === 0) return `Today ${time}`;
  if (diffDays === 1) return `Tomorrow ${time}`;
  if (diffDays === -1) return `Yesterday ${time}`;
  if (diffDays > 1 && diffDays < 7) return `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`;
  const sameYear = d.getFullYear() === now.getFullYear();
  return `${d.toLocaleDateString([], { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })} ${time}`;
}

export function formatEdited(ms: number): string {
  const diff = Date.now() - ms;
  if (diff < 60_000) return 'just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return new Date(ms).toLocaleDateString([], { day: 'numeric', month: 'short' });
}

export const REPEAT_LABEL: Record<Repeat, string> = {
  none: 'Once',
  daily: 'Every day',
  weekly: 'Every week',
  monthly: 'Every month',
};

/** Stable 31-bit id for a note's notification. */
export function notificationId(noteId: string): number {
  let h = 0;
  for (let i = 0; i < noteId.length; i++) h = (Math.imul(31, h) + noteId.charCodeAt(i)) | 0;
  return (h & 0x7fffffff) || 1;
}
