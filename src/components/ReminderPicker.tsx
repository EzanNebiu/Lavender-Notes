import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Minus, Plus, X } from 'lucide-react';
import type { Reminder, Repeat } from '../lib/types';
import { REPEAT_LABEL } from '../lib/notes';

interface Props {
  reminder: Reminder | null;
  onChange(r: Reminder | null): void;
  onClose(): void;
}

function at(daysFromToday: number, hour: number) {
  const d = new Date();
  d.setDate(d.getDate() + daysFromToday);
  d.setHours(hour, 0, 0, 0);
  return d.getTime();
}

export default function ReminderPicker({ reminder, onChange, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [repeat, setRepeat] = useState<Repeat>(reminder?.repeat ?? 'none');
  const [custom, setCustom] = useState(() => {
    const d = new Date(reminder?.at ?? Date.now() + 3600_000);
    if (!reminder) d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5, 0, 0);
    return d.getTime();
  });

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    setTimeout(() => document.addEventListener('pointerdown', onDown), 0);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const hour = new Date().getHours();
  const quick = [
    hour < 18 ? { label: 'This evening', sub: '18:00', at: at(0, 18) } : null,
    { label: 'Tomorrow morning', sub: '09:00', at: at(1, 9) },
    { label: 'Tomorrow evening', sub: '18:00', at: at(1, 18) },
    { label: 'Next week', sub: new Date(at(7, 9)).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }) + ' 09:00', at: at(7, 9) },
  ].filter(Boolean) as { label: string; sub: string; at: number }[];

  return (
    <div className="popover reminder-picker" ref={ref} role="dialog" aria-label="Reminder">
      <div className="popover-head">
        <span>Remind me</span>
        <button className="icon-btn small" onClick={onClose} aria-label="Close">
          <X size={16} />
        </button>
      </div>
      {quick.map((q) => (
        <button key={q.label} className="menu-item" onClick={() => onChange({ at: q.at, repeat })}>
          <span>{q.label}</span>
          <span className="muted">{q.sub}</span>
        </button>
      ))}
      <div className="divider" />
      <div className="field">
        <span>Pick date & time</span>
        <DateTime value={custom} onChange={setCustom} />
      </div>
      <div className="field">
        <span>Repeat</span>
        <div className="seg">
          {(Object.keys(REPEAT_LABEL) as Repeat[]).map((r) => (
            <button key={r} type="button" className={`seg-btn ${repeat === r ? 'on' : ''}`} onClick={() => setRepeat(r)}>
              {r === 'none' ? 'Once' : r === 'daily' ? 'Daily' : r === 'weekly' ? 'Weekly' : 'Monthly'}
            </button>
          ))}
        </div>
      </div>
      <div className="row">
        {reminder && (
          <button className="btn ghost danger" onClick={() => onChange(null)}>
            Remove
          </button>
        )}
        <div className="spacer" />
        <button
          className="btn primary"
          onClick={() => {
            onChange({ at: custom, repeat });
          }}
        >
          Save
        </button>
      </div>
    </div>
  );
}

const WEEK = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

/** In-app date and time picker (no system dialogs). */
function DateTime({ value, onChange }: { value: number; onChange(ms: number): void }) {
  const v = new Date(value);
  const [month, setMonth] = useState(() => new Date(v.getFullYear(), v.getMonth(), 1));
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const first = (month.getDay() + 6) % 7; // Monday first
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells: (number | null)[] = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];

  const set = (patch: (d: Date) => void) => {
    const d = new Date(value);
    patch(d);
    onChange(d.getTime());
  };
  const shiftMonth = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));
  const pad = (n: number) => String(n).padStart(2, '0');

  return (
    <div className="dt">
      <div className="cal-head">
        <button type="button" className="icon-btn small" onClick={() => shiftMonth(-1)} aria-label="Previous month">
          <ChevronLeft size={16} />
        </button>
        <span>{month.toLocaleDateString([], { month: 'long', year: 'numeric' })}</span>
        <button type="button" className="icon-btn small" onClick={() => shiftMonth(1)} aria-label="Next month">
          <ChevronRight size={16} />
        </button>
      </div>
      <div className="cal">
        {WEEK.map((w) => (
          <span key={w} className="cal-w">
            {w}
          </span>
        ))}
        {cells.map((d, i) => {
          if (d == null) return <span key={i} />;
          const date = new Date(month.getFullYear(), month.getMonth(), d);
          const selected = date.getFullYear() === v.getFullYear() && date.getMonth() === v.getMonth() && d === v.getDate();
          const isToday = date.getTime() === today.getTime();
          const past = date < today;
          return (
            <button
              type="button"
              key={i}
              disabled={past}
              className={`cal-d ${selected ? 'on' : ''} ${isToday ? 'today' : ''}`}
              onClick={() => set((x) => x.setFullYear(month.getFullYear(), month.getMonth(), d))}
            >
              {d}
            </button>
          );
        })}
      </div>
      <div className="time">
        <div className="stepper">
          <button type="button" onClick={() => set((x) => x.setHours((x.getHours() + 23) % 24))} aria-label="Hour down">
            <Minus size={15} />
          </button>
          <span>{pad(v.getHours())}</span>
          <button type="button" onClick={() => set((x) => x.setHours((x.getHours() + 1) % 24))} aria-label="Hour up">
            <Plus size={15} />
          </button>
        </div>
        <span className="colon">:</span>
        <div className="stepper">
          <button type="button" onClick={() => set((x) => x.setMinutes((Math.floor(x.getMinutes() / 5) * 5 + 55) % 60))} aria-label="Minutes down">
            <Minus size={15} />
          </button>
          <span>{pad(v.getMinutes())}</span>
          <button type="button" onClick={() => set((x) => x.setMinutes((Math.floor(x.getMinutes() / 5) * 5 + 5) % 60))} aria-label="Minutes up">
            <Plus size={15} />
          </button>
        </div>
      </div>
    </div>
  );
}
