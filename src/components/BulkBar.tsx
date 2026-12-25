import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CalendarClock, Check, Signal, Trash2, Undo2, User, X, type LucideIcon } from 'lucide-react';
import { deleteTask, updateTask, type Me, type Space, type Task } from '../lib/data';
import { forEachLimited, undoPatch, type BulkPatch } from '../lib/bulk';
import { addDays, dayLabel, isoDate } from '../lib/dates';
import { memberName } from '../lib/people';
import { PRIORITIES } from '../lib/priority';
import { PriorityIcon } from './Priority';

interface Props {
  picked: Task[];
  allPicked: boolean;
  onPickAll: () => void;
  onClose: () => void;
  space: Space;
  me: Me;
  onError: (m: string) => void;
}

type MenuName = 'due' | 'priority' | 'who';

const plural = (n: number) => `${n} task${n === 1 ? '' : 's'}`;

/** Floating bar above the tabs while tasks are being selected. Changes every selected task at once. */
export function BulkBar({ picked, allPicked, onPickAll, onClose, space, me, onError }: Props) {
  const [menu, setMenu] = useState<MenuName | null>(null);
  const [busy, setBusy] = useState(false);
  const [date, setDate] = useState('');
  const [undo, setUndo] = useState<{ id: string; patch: BulkPatch }[] | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const away = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) setMenu(null);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (menu) setMenu(null);
      else onClose();
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [menu, onClose]);

  async function apply(patch: BulkPatch) {
    setMenu(null);
    const changes = picked.flatMap((t) => {
      const back = undoPatch(t, patch);
      return back ? [{ id: t.id, patch: back }] : [];
    });
    if (!changes.length) return;
    setBusy(true);
    const failed = await forEachLimited(changes, (c) => updateTask(c.id, patch));
    setBusy(false);
    const saved = changes.filter((c) => !failed.includes(c));
    setUndo(saved.length ? saved : null);
    if (failed.length) onError(`${plural(failed.length)} couldn't be updated. Try again.`);
  }

  async function undoLast() {
    if (!undo) return;
    setBusy(true);
    const failed = await forEachLimited(undo, (c) => updateTask(c.id, c.patch));
    setBusy(false);
    setUndo(failed.length ? failed : null);
    if (failed.length) onError(`${plural(failed.length)} couldn't be changed back. Try again.`);
  }

  async function remove() {
    setMenu(null);
    if (!confirm(`Delete ${plural(picked.length)}, including any subtasks?`)) return;
    setBusy(true);
    const failed = await forEachLimited(picked, (t) => deleteTask(t.id, me.email), 3);
    setBusy(false);
    if (failed.length) onError(`${plural(failed.length)} couldn't be deleted. Try again.`);
    else onClose();
  }

  const none = picked.length === 0;
  const allDone = !none && picked.every((t) => t.done);
  const members = (space.memberEmails ?? []).filter((m): m is string => !!m);
  const now = new Date();
  const days: [string, Date][] = [
    ['Today', now],
    ['Tomorrow', addDays(now, 1)],
    ['In a week', addDays(now, 7)],
  ];

  const menuButton = (name: MenuName, Icon: LucideIcon, label: string, items: ReactNode) => (
    <div className="menu-wrap">
      <button type="button" disabled={none || busy} aria-haspopup="menu" aria-expanded={menu === name} onClick={() => setMenu(menu === name ? null : name)}>
        <Icon size={18} />
        {label}
      </button>
      {menu === name && !none && (
        <div className="menu" role="menu">
          {items}
        </div>
      )}
    </div>
  );

  return (
    <div className="bulk-bar" ref={ref} role="toolbar" aria-label="Change selected tasks">
      <div className="bulk-head">
        <button type="button" className="icon" aria-label="Stop selecting" onClick={onClose}>
          <X size={17} />
        </button>
        <span className="bulk-count" aria-live="polite">
          {busy ? 'Saving…' : none ? 'Tap tasks to select them' : `${picked.length} selected`}
        </span>
        {undo && !busy && (
          <button type="button" className="link" title={`Undo the last change (${plural(undo.length)})`} onClick={() => void undoLast()}>
            <Undo2 size={14} /> Undo
          </button>
        )}
        <button type="button" className="link bulk-all" disabled={busy} onClick={onPickAll}>
          {allPicked ? 'Select none' : 'Select all'}
        </button>
      </div>
      <div className="bulk-actions">
        {menuButton(
          'due',
          CalendarClock,
          'Due',
          <>
            {days.map(([label, d]) => (
              <button key={label} type="button" role="menuitem" onClick={() => void apply({ due: isoDate(d) })}>
                {label}
                <span className="bulk-hint">{dayLabel(d)}</span>
              </button>
            ))}
            <button type="button" role="menuitem" onClick={() => void apply({ due: null })}>
              No date
            </button>
            <form
              className="bulk-date"
              onSubmit={(e) => {
                e.preventDefault();
                if (date) void apply({ due: date });
              }}
            >
              <input type="date" aria-label="Pick a date" value={date} onChange={(e) => setDate(e.target.value)} />
              <button className="primary" disabled={!date}>
                Set
              </button>
            </form>
          </>,
        )}
        {menuButton(
          'priority',
          Signal,
          'Priority',
          PRIORITIES.map((p) => (
            <button key={p.level} type="button" role="menuitem" onClick={() => void apply({ priority: p.level })}>
              <PriorityIcon level={p.level} />
              {p.label}
            </button>
          )),
        )}
        {menuButton(
          'who',
          User,
          'Who',
          <>
            <button type="button" role="menuitem" onClick={() => void apply({ assignee: null })}>
              Anyone
            </button>
            {members.map((m) => (
              <button key={m} type="button" role="menuitem" onClick={() => void apply({ assignee: m })}>
                {memberName(space, m)}
              </button>
            ))}
          </>,
        )}
        <button
          type="button"
          disabled={none || busy}
          onClick={() => void apply(allDone ? { done: false, doneAt: null } : { done: true, doneAt: new Date().toISOString() })}
        >
          <Check size={18} />
          {allDone ? 'Not done' : 'Done'}
        </button>
        <button type="button" className="danger" disabled={none || busy} onClick={() => void remove()}>
          <Trash2 size={18} />
          Delete
        </button>
      </div>
    </div>
  );
}
