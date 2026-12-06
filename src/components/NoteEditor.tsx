import { useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { TaskList } from '@tiptap/extension-task-list';
import { TaskItem } from '@tiptap/extension-task-item';
import { Highlight } from '@tiptap/extension-highlight';
import { Placeholder } from '@tiptap/extension-placeholder';
import {
  ArrowLeft, Bell, BellRing, Bold, Code, Heading1, Heading2, Heading3, Highlighter, Italic, List, ListOrdered,
  ListTodo, Lock, LockOpen, Minus, Pin, PinOff, Quote, Redo2, RotateCcw, Strikethrough, Trash2, Underline, Undo2,
} from 'lucide-react';
import type { Note } from '../lib/types';
import { saveNote } from '../lib/store';
import { checklistStats, formatEdited, formatWhen, nextOccurrence, REPEAT_LABEL } from '../lib/notes';
import ReminderPicker from './ReminderPicker';

interface Props {
  note: Note;
  mobile: boolean;
  /** Saves the note and returns what was saved; locked notes pass an encrypting version. */
  persist?(n: Note): Note;
  onBack(): void;
  onTrash(): void;
  onToggleLock(): void;
  onRestore(): void;
  onDeleteForever(): void;
}

export default function NoteEditor({ note, mobile, persist = saveNote, onBack, onTrash, onToggleLock, onRestore, onDeleteForever }: Props) {
  const trashed = !!note.trashedAt;
  const noteRef = useRef(note);
  noteRef.current = note;
  const lastSaved = useRef(note.updatedAt);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [reminderOpen, setReminderOpen] = useState(false);
  const [title, setTitle] = useState(note.title);

  const pending = useRef<Partial<Note>>({});

  const save = (patch: Partial<Note>) => {
    const saved = persist({ ...noteRef.current, ...patch });
    lastSaved.current = saved.updatedAt;
    noteRef.current = saved;
  };
  const flush = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    const p = pending.current;
    pending.current = {};
    if (Object.keys(p).length) save(p);
  };
  const queue = (patch: Partial<Note>) => {
    pending.current = { ...pending.current, ...patch };
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 350);
  };

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        link: { openOnClick: true, autolink: true, linkOnPaste: true },
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Highlight,
      Placeholder.configure({ placeholder: 'Start writing…  (# heading, - list, [] checklist)' }),
    ],
    content: (note.content as object) ?? '',
    editable: !trashed,
    autofocus: false,
    onUpdate: ({ editor }) => queue({ content: editor.getJSON(), text: editor.getText({ blockSeparator: '\n' }) }),
  });

  // Checkbox taps: toggle the item directly (reliable on touch screens, and no keyboard pop-up).
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const dom = editor.view.dom;
    const onClick = (e: MouseEvent) => {
      const box = (e.target as HTMLElement).closest?.('li[data-checked] > label');
      if (!box) return;
      e.preventDefault();
      e.stopPropagation();
      if (!editor.isEditable) return;
      const li = box.parentElement!;
      const view = editor.view;
      let found = -1;
      view.state.doc.descendants((node, pos) => {
        if (found >= 0) return false;
        if (node.type.name === 'taskItem' && view.nodeDOM(pos) === li) {
          found = pos;
          return false;
        }
        return true;
      });
      if (found < 0) return;
      const node = view.state.doc.nodeAt(found)!;
      view.dispatch(view.state.tr.setNodeMarkup(found, undefined, { ...node.attrs, checked: !node.attrs.checked }));
    };
    dom.addEventListener('click', onClick, true);
    return () => dom.removeEventListener('click', onClick, true);
  }, [editor]);

  // Save pending edits when leaving the note.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => flush(), []);

  // The note changed elsewhere (other device): show the new version unless we're mid-edit.
  useEffect(() => {
    if (note.updatedAt === lastSaved.current || timer.current) return;
    lastSaved.current = note.updatedAt;
    if (!editor || editor.isDestroyed) return;
    if (document.activeElement?.closest('.note-title')) {
      /* keep typing */
    } else {
      setTitle(note.title);
    }
    if (!editor.isFocused) editor.commands.setContent((note.content as object) ?? '', { emitUpdate: false });
  }, [note.updatedAt, note.title, note.content, editor]);

  const onTitle = (v: string) => {
    setTitle(v);
    queue({ title: v });
  };

  const stats = checklistStats(note.content);
  const next = note.reminder ? nextOccurrence(note.reminder) : null;

  return (
    <div className={`editor-pane ${mobile ? 'mobile' : ''}`}>
      <header className="editor-head">
        {mobile && (
          <button className="icon-btn" onClick={onBack} aria-label="Back">
            <ArrowLeft size={20} />
          </button>
        )}
        <span className="edited">
          Edited {formatEdited(note.updatedAt)}
          {stats.total > 0 && ` · ${stats.done}/${stats.total} done`}
        </span>
        <div className="spacer" />
        {trashed ? (
          <>
            <button className="btn ghost" onClick={onRestore}>
              <RotateCcw size={15} /> Restore
            </button>
            <button className="btn ghost danger" onClick={onDeleteForever}>
              Delete forever
            </button>
          </>
        ) : (
          <>
        <button
          className={`icon-btn ${note.reminder ? 'on' : ''}`}
          onClick={() => setReminderOpen((o) => !o)}
          aria-label="Reminder"
          title="Reminder"
        >
          {note.reminder ? <BellRing size={18} /> : <Bell size={18} />}
        </button>
        <button
          className={`icon-btn ${note.pinned ? 'on' : ''}`}
          onClick={() => {
            flush();
            save({ pinned: !note.pinned });
          }}
          aria-label={note.pinned ? 'Unpin' : 'Pin'}
          title={note.pinned ? 'Unpin' : 'Pin'}
        >
          {note.pinned ? <PinOff size={18} /> : <Pin size={18} />}
        </button>
        <button
          className={`icon-btn ${note.locked ? 'on' : ''}`}
          onClick={() => {
            flush();
            onToggleLock();
          }}
          aria-label={note.locked ? 'Remove lock' : 'Lock with passcode'}
          title={note.locked ? 'Remove lock' : 'Lock with passcode'}
        >
          {note.locked ? <Lock size={18} /> : <LockOpen size={18} />}
        </button>
        <button
          className="icon-btn danger"
          onClick={() => {
            flush();
            onTrash();
          }}
          aria-label="Move to trash"
          title="Move to trash"
        >
          <Trash2 size={18} />
        </button>
          </>
        )}
        {reminderOpen && (
          <ReminderPicker
            reminder={note.reminder}
            onChange={(reminder) => {
              flush();
              save({ reminder });
              if (reminder) window.dispatchEvent(new Event('lavender:reminder-set'));
              setReminderOpen(false);
            }}
            onClose={() => setReminderOpen(false)}
          />
        )}
      </header>

      <div className="editor-scroll">
        <div className="editor-inner">
          {trashed && <div className="trash-banner">This note is in the trash. Restore it to edit.</div>}
          {note.reminder && !trashed && (
            <button className={`reminder-chip ${next == null ? 'past' : ''}`} onClick={() => setReminderOpen(true)}>
              <BellRing size={14} />
              {next == null ? `Was ${formatWhen(note.reminder.at)}` : formatWhen(next)}
              {note.reminder.repeat !== 'none' && <span className="muted"> · {REPEAT_LABEL[note.reminder.repeat]}</span>}
            </button>
          )}
          <input
            className="note-title"
            value={title}
            readOnly={trashed}
            placeholder="Title"
            onChange={(e) => onTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                editor?.commands.focus('start');
              }
            }}
          />
          <EditorContent editor={editor} className="note-body" />
        </div>
      </div>

      {editor && !trashed && <Toolbar editor={editor} />}
    </div>
  );
}

function Toolbar({ editor }: { editor: Editor }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      h1: e.isActive('heading', { level: 1 }),
      h2: e.isActive('heading', { level: 2 }),
      h3: e.isActive('heading', { level: 3 }),
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      underline: e.isActive('underline'),
      strike: e.isActive('strike'),
      highlight: e.isActive('highlight'),
      bullet: e.isActive('bulletList'),
      ordered: e.isActive('orderedList'),
      task: e.isActive('taskList'),
      quote: e.isActive('blockquote'),
      code: e.isActive('codeBlock'),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  });
  const c = () => editor.chain().focus();
  type Btn = { icon: typeof Bold; label: string; on?: boolean; run(): void; disabled?: boolean } | 'sep';
  const buttons: Btn[] = [
    { icon: Heading1, label: 'Heading 1', on: s.h1, run: () => c().toggleHeading({ level: 1 }).run() },
    { icon: Heading2, label: 'Heading 2', on: s.h2, run: () => c().toggleHeading({ level: 2 }).run() },
    { icon: Heading3, label: 'Heading 3', on: s.h3, run: () => c().toggleHeading({ level: 3 }).run() },
    'sep',
    { icon: ListTodo, label: 'Checklist', on: s.task, run: () => c().toggleTaskList().run() },
    { icon: List, label: 'Bullets', on: s.bullet, run: () => c().toggleBulletList().run() },
    { icon: ListOrdered, label: 'Numbered list', on: s.ordered, run: () => c().toggleOrderedList().run() },
    'sep',
    { icon: Bold, label: 'Bold (Ctrl+B)', on: s.bold, run: () => c().toggleBold().run() },
    { icon: Italic, label: 'Italic (Ctrl+I)', on: s.italic, run: () => c().toggleItalic().run() },
    { icon: Underline, label: 'Underline (Ctrl+U)', on: s.underline, run: () => c().toggleUnderline().run() },
    { icon: Strikethrough, label: 'Strikethrough', on: s.strike, run: () => c().toggleStrike().run() },
    { icon: Highlighter, label: 'Highlight', on: s.highlight, run: () => c().toggleHighlight().run() },
    'sep',
    { icon: Quote, label: 'Quote', on: s.quote, run: () => c().toggleBlockquote().run() },
    { icon: Code, label: 'Code block', on: s.code, run: () => c().toggleCodeBlock().run() },
    { icon: Minus, label: 'Divider', run: () => c().setHorizontalRule().run() },
    'sep',
    { icon: Undo2, label: 'Undo', run: () => c().undo().run(), disabled: !s.canUndo },
    { icon: Redo2, label: 'Redo', run: () => c().redo().run(), disabled: !s.canRedo },
  ];
  return (
    <div className="toolbar" onMouseDown={(e) => e.preventDefault()}>
      {buttons.map((b, i) =>
        b === 'sep' ? (
          <span key={i} className="sep" />
        ) : (
          <button
            key={b.label}
            className={`tb ${b.on ? 'on' : ''}`}
            title={b.label}
            aria-label={b.label}
            disabled={b.disabled}
            onClick={b.run}
          >
            <b.icon size={17} strokeWidth={2} />
          </button>
        ),
      )}
    </div>
  );
}
