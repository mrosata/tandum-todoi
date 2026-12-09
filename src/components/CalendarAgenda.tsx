import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CalendarClock, Lock, Pencil, RefreshCw } from 'lucide-react';
import { updateTask, type Task } from '../lib/data';
import { addDays, dayLabel, friendlyDue, isoDate, startOfDay } from '../lib/dates';
import { conflictsFor, findConflicts, type TimeBlock } from '../lib/conflicts';
import { connectGoogle, deleteEvent, getEvents, hasGoogleToken, upsertEvent, type CalendarEvent } from '../lib/google';

/**
 * The Plan tab's calendar: what's already in Google Calendar (read-only, Tandem never moves it)
 * next to the task blocks Tandem scheduled (which can be moved, resized or unscheduled).
 * A task block that overlaps an event or another task is flagged as a conflict.
 */
interface Props {
  /** Open tasks with a future scheduled time, sorted by start. */
  scheduled: Task[];
  connected: boolean;
  /** How many days ahead to show, at least. */
  horizonDays: number;
  /** Bumped by the parent after it changes the schedule, to reload calendar events. */
  reloadKey: number;
  onConnect: () => void;
  onError: (m: string) => void;
}

const MIN = 60_000;

function hhmm(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
function range(start: number, end: number): string {
  return `${clock(start)}–${clock(end)}`;
}
function blockOf(t: Task): TimeBlock {
  const start = Date.parse(t.scheduledStart!);
  return { id: t.id, title: t.title, start, end: t.scheduledEnd ? Date.parse(t.scheduledEnd) : start + 30 * MIN };
}

export function CalendarAgenda({ scheduled, connected, horizonDays, reloadKey, onConnect, onError }: Props) {
  const [events, setEvents] = useState<CalendarEvent[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);

  const blocks = useMemo(() => scheduled.map(blockOf), [scheduled]);
  const knownTasks = useMemo(() => new Set(scheduled.map((t) => t.id)), [scheduled]);
  const windowEnd = useMemo(() => {
    const horizon = addDays(startOfDay(new Date()), horizonDays + 1).getTime();
    return Math.max(horizon, ...blocks.map((b) => b.end));
  }, [blocks, horizonDays]);

  const load = useCallback(async () => {
    if (!hasGoogleToken()) return;
    setLoading(true);
    try {
      const token = await connectGoogle();
      setEvents(await getEvents(token, new Date(), new Date(windowEnd)));
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [windowEnd, onError]);

  useEffect(() => {
    if (connected) void load();
    else setEvents(null);
  }, [connected, reloadKey, load]);

  // Events Tandem made for tasks shown here appear as the task, not twice.
  const shown = useMemo(() => (events ?? []).filter((e) => !(e.tandemTaskId && knownTasks.has(e.tandemTaskId))), [events, knownTasks]);
  // Only timed, busy events can clash. All-day and "free" ones are shown but never block.
  const fixed: TimeBlock[] = useMemo(
    () => shown.filter((e) => !e.allDay && !e.free).map((e) => ({ id: e.id, title: e.title, start: e.start, end: e.end })),
    [shown],
  );
  const conflicts = useMemo(() => findConflicts(blocks, fixed), [blocks, fixed]);

  // One list per day: all-day events, then everything else by start time.
  type Row = { kind: 'event'; e: CalendarEvent } | { kind: 'task'; t: Task; b: TimeBlock };
  const days = useMemo(() => {
    const rows: Row[] = [
      ...shown.map((e) => ({ kind: 'event' as const, e })),
      ...scheduled.map((t) => ({ kind: 'task' as const, t, b: blockOf(t) })),
    ];
    // All-day events sort to the top of their day.
    const at = (r: Row) => (r.kind === 'event' ? (r.e.allDay ? Number.MIN_SAFE_INTEGER : r.e.start) : r.b.start);
    const today = startOfDay(new Date()).getTime();
    const map = new Map<string, { label: string; rows: Row[] }>();
    for (const r of rows) {
      // Something that started before today (an ongoing event) is listed under today.
      const d = new Date(Math.max(r.kind === 'event' ? r.e.start : r.b.start, today));
      const k = isoDate(d);
      if (!map.has(k)) map.set(k, { label: dayLabel(d), rows: [] });
      map.get(k)!.rows.push(r);
    }
    return [...map.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, g]) => ({ key, label: g.label, rows: g.rows.sort((x, y) => at(x) - at(y)) }));
  }, [shown, scheduled]);

  const clashCount = conflicts.size;

  return (
    <div className="card">
      <div className="agenda-head">
        <h3>Your calendar</h3>
        {connected && (
          <button className="ghost" disabled={loading} onClick={() => void load()} title="Reload calendar events">
            <RefreshCw size={14} /> {loading ? 'Loading…' : 'Refresh'}
          </button>
        )}
      </div>
      {!connected && (
        <p className="muted">
          Showing planned tasks only.{' '}
          <button className="link" onClick={onConnect}>
            Connect Google Calendar
          </button>{' '}
          to see your events here and catch clashes with them.
        </p>
      )}
      {clashCount > 0 && (
        <p className="conflict-banner">
          <AlertTriangle size={15} /> {clashCount === 1 ? '1 task clashes' : `${clashCount} tasks clash`} with something else on
          your calendar. Move {clashCount === 1 ? 'it' : 'them'} to a free time.
        </p>
      )}
      {days.length === 0 ? (
        <p className="muted">Nothing scheduled yet.</p>
      ) : (
        days.map((d) => (
          <div key={d.key} className="day">
            <h4>{d.label}</h4>
            {d.rows.map((r) =>
              r.kind === 'event' ? (
                <div key={`e-${r.e.id}`} className={`slot event ${r.e.free ? 'free' : ''}`} title="From your Google Calendar. Change it there.">
                  <span className="time">{r.e.allDay ? 'All day' : range(r.e.start, r.e.end)}</span>
                  <Lock size={12} className="event-lock" aria-label="Read-only" />
                  <span className="slot-title">{r.e.title}</span>
                  {r.e.free && <span className="chip">free</span>}
                </div>
              ) : (
                <TaskBlock
                  key={`t-${r.t.id}`}
                  task={r.t}
                  block={r.b}
                  clashes={conflicts.get(r.t.id) ?? []}
                  editing={editing === r.t.id}
                  onEdit={() => setEditing(editing === r.t.id ? null : r.t.id)}
                  onDone={() => {
                    setEditing(null);
                    void load();
                  }}
                  others={blocks}
                  fixed={fixed}
                  connected={connected}
                  onError={onError}
                />
              ),
            )}
          </div>
        ))
      )}
    </div>
  );
}

function TaskBlock({
  task,
  block,
  clashes,
  editing,
  onEdit,
  onDone,
  others,
  fixed,
  connected,
  onError,
}: {
  task: Task;
  block: TimeBlock;
  clashes: TimeBlock[];
  editing: boolean;
  onEdit: () => void;
  onDone: () => void;
  others: TimeBlock[];
  fixed: TimeBlock[];
  connected: boolean;
  onError: (m: string) => void;
}) {
  return (
    <div className={`slot-wrap ${clashes.length ? 'clash' : ''}`}>
      <div className="slot task-block">
        <span className="time">{range(block.start, block.end)}</span>
        <CalendarClock size={12} className="block-icon" aria-hidden />
        <span className="slot-title">{task.title}</span>
        {task.due && <span className="chip">due {friendlyDue(task.due)}</span>}
        <button className="ghost slot-edit" onClick={onEdit} aria-expanded={editing} title="Move or change this time">
          <Pencil size={13} /> {editing ? 'Close' : 'Move'}
        </button>
      </div>
      {clashes.length > 0 && (
        <p className="clash-note">
          <AlertTriangle size={13} /> Clashes with {clashes.map((c) => `${c.title} (${range(c.start, c.end)})`).join(', ')}
        </p>
      )}
      {editing && <MoveBlock task={task} block={block} others={others} fixed={fixed} connected={connected} onDone={onDone} onError={onError} />}
    </div>
  );
}

function MoveBlock({
  task,
  block,
  others,
  fixed,
  connected,
  onDone,
  onError,
}: {
  task: Task;
  block: TimeBlock;
  others: TimeBlock[];
  fixed: TimeBlock[];
  connected: boolean;
  onDone: () => void;
  onError: (m: string) => void;
}) {
  const [date, setDate] = useState(isoDate(new Date(block.start)));
  const [time, setTime] = useState(hhmm(block.start));
  const [minutes, setMinutes] = useState(Math.max(5, Math.round((block.end - block.start) / MIN)));
  const [saving, setSaving] = useState(false);

  const start = new Date(`${date}T${time || '00:00'}`).getTime();
  const valid = !Number.isNaN(start) && minutes > 0;
  const next: TimeBlock = { ...block, start, end: start + minutes * MIN };
  const clashes = valid ? conflictsFor(next, fixed, others) : [];

  // Calendar events need a Google token; getting one may show Google's popup, which is fine from a click.
  const needsGoogle = connected || !!task.calendarEventId;

  async function save() {
    if (!valid) return;
    setSaving(true);
    try {
      let eventId = task.calendarEventId ?? null;
      if (needsGoogle) {
        const token = await connectGoogle();
        eventId = await upsertEvent(token, {
          taskId: task.id,
          title: task.title,
          notes: task.notes,
          start: next.start,
          end: next.end,
          existingEventId: task.calendarEventId,
        });
      }
      await updateTask(task.id, {
        scheduledStart: new Date(next.start).toISOString(),
        scheduledEnd: new Date(next.end).toISOString(),
        calendarEventId: eventId,
        durationMin: minutes,
      });
      onDone();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function unschedule() {
    setSaving(true);
    try {
      if (task.calendarEventId) await deleteEvent(await connectGoogle(), task.calendarEventId);
      await updateTask(task.id, { scheduledStart: null, scheduledEnd: null, calendarEventId: null });
      onDone();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="move-block">
      <div className="fields">
        <label>
          Day
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label>
          Start
          <input type="time" step={900} value={time} onChange={(e) => setTime(e.target.value)} />
        </label>
        <label>
          Minutes
          <input type="number" min={5} step={5} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} />
        </label>
      </div>
      {valid && (
        <p className={clashes.length ? 'clash-note' : 'muted'}>
          {clashes.length ? (
            <>
              <AlertTriangle size={13} /> {range(next.start, next.end)} clashes with{' '}
              {clashes.map((c) => `${c.title} (${range(c.start, c.end)})`).join(', ')}
            </>
          ) : (
            `${range(next.start, next.end)} is free.`
          )}
        </p>
      )}
      <div className="task-actions">
        <button className={clashes.length ? '' : 'primary'} disabled={saving || !valid} onClick={() => void save()}>
          {saving ? 'Saving…' : clashes.length ? 'Save anyway' : 'Save'}
        </button>
        <button disabled={saving} onClick={() => void unschedule()}>
          Unschedule
        </button>
      </div>
    </div>
  );
}
