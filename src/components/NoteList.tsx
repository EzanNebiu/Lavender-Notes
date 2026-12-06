import { useEffect, useRef, useState } from 'react';
import { ArrowDownUp, BellRing, Check, ListChecks, Lock, Pin, Search, X } from 'lucide-react';
import type { Note } from '../lib/types';
import { checklistStats, formatEdited, formatWhen, nextOccurrence } from '../lib/notes';

export type SortBy = 'edited' | 'edited-old' | 'created' | 'created-old' | 'title';

export const SORT_LABEL: Record<SortBy, string> = {
  edited: 'Last edited',
  'edited-old': 'Oldest edited',
  created: 'Newest created',
  'created-old': 'Oldest created',
  title: 'Title A–Z',
};

interface Props {
  notes: Note[];
  selectedId: string | null;
  query: string;
  onQuery(q: string): void;
  onSelect(id: string): void;
  emptyText: string;
  sort: SortBy;
  onSort(s: SortBy): void;
  showSort: boolean;
  trash: boolean;
}

export default function NoteList({ notes, selectedId, query, onQuery, onSelect, emptyText, sort, onSort, showSort, trash }: Props) {
  return (
    <div className="note-list">
      <div className="list-tools">
        <div className="search">
          <Search size={16} />
          <input value={query} onChange={(e) => onQuery(e.target.value)} placeholder="Search notes" />
          {query && (
            <button className="icon-btn small" onClick={() => onQuery('')} aria-label="Clear search">
              <X size={14} />
            </button>
          )}
        </div>
        {showSort && <SortMenu sort={sort} onSort={onSort} />}
      </div>
      <div className="cards">
        {notes.length === 0 && <div className="empty">{emptyText}</div>}
        {notes.map((n) => (
          <Card key={n.id} note={n} active={n.id === selectedId} onClick={() => onSelect(n.id)} sort={sort} trash={trash} />
        ))}
      </div>
    </div>
  );
}

function dateLabel(n: Note, sort: SortBy, trash: boolean) {
  if (trash && n.trashedAt) return `Deleted ${formatEdited(n.trashedAt)}`;
  if (sort === 'created' || sort === 'created-old') return `Created ${formatDay(n.createdAt)}`;
  return formatEdited(n.updatedAt);
}

function formatDay(ms: number) {
  const d = new Date(ms);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
}

function Card({ note, active, onClick, sort, trash }: { note: Note; active: boolean; onClick(): void; sort: SortBy; trash: boolean }) {
  const stats = checklistStats(note.content);
  const lines = note.text.split('\n').map((l) => l.trim()).filter(Boolean);
  const title = note.title.trim() || lines.shift() || (note.locked ? 'Locked note' : 'Untitled');
  const preview = lines.join(' · ').slice(0, 160);
  const next = note.reminder ? nextOccurrence(note.reminder) : null;
  return (
    <button className={`card ${active ? 'active' : ''} ${trash ? 'in-trash' : ''}`} onClick={onClick}>
      <div className="card-top">
        <span className="card-title">{title}</span>
        {note.locked && <Lock size={13} className="pin" />}
        {note.pinned && <Pin size={13} className="pin" />}
      </div>
      {note.locked ? (
        <div className="card-preview locked">
          <Lock size={12} /> Locked
        </div>
      ) : (
        preview && <div className="card-preview">{preview}</div>
      )}
      {stats.total > 0 && (
        <div className="progress" aria-label={`${stats.done} of ${stats.total} done`}>
          <div className="bar">
            <span style={{ width: `${(stats.done / stats.total) * 100}%` }} />
          </div>
          <span className="muted">
            <ListChecks size={12} /> {stats.done}/{stats.total}
          </span>
        </div>
      )}
      <div className="card-meta">
        {note.reminder && !trash && (
          <span className={`chip ${next == null ? 'past' : ''}`}>
            <BellRing size={11} /> {formatWhen(next ?? note.reminder.at)}
          </span>
        )}
        <span className="muted">{dateLabel(note, sort, trash)}</span>
      </div>
    </button>
  );
}

function SortMenu({ sort, onSort }: { sort: SortBy; onSort(s: SortBy): void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <div className="sort-wrap" ref={ref}>
      <button className={`sort ${open ? 'open' : ''}`} onClick={() => setOpen((o) => !o)} aria-label="Sort notes" title="Sort notes">
        <ArrowDownUp size={15} />
      </button>
      {open && (
        <div className="menu sort-menu" role="menu">
          <div className="menu-label">Sort by</div>
          {(Object.keys(SORT_LABEL) as SortBy[]).map((s) => (
            <button
              key={s}
              role="menuitemradio"
              aria-checked={s === sort}
              className={`menu-item ${s === sort ? 'on' : ''}`}
              onClick={() => {
                onSort(s);
                setOpen(false);
              }}
            >
              <span>{SORT_LABEL[s]}</span>
              {s === sort && <Check size={16} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
