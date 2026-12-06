import { useMemo, useState, type ReactNode } from 'react';
import { updateTask, type Me, type Task } from '../lib/data';
import { localScore } from '../lib/priority';
import { schedule, type Interval, type ScheduleResult } from '../lib/scheduler';
import type { Settings } from '../lib/settings';
import { addDays, dayLabel, friendlyDue, isoDate, startOfDay, timeLabel } from '../lib/dates';
import {
  connectGoogle,
  deleteEvent,
  disconnectGoogle,
  getBusy,
  googleConfigured,
  hasGoogleToken,
  upsertEvent,
} from '../lib/google';

interface Props {
  tasks: Task[];
  me: Me;
  settings: Settings;
  onError: (m: string) => void;
}

function inScope(t: Task, me: Me, scope: Settings['scheduleScope']): boolean {
  if (scope === 'all') return true;
  if (scope === 'mine') return t.assignee === me.email;
  return !t.assignee || t.assignee === me.email;
}

export function PlanView({ tasks, me, settings, onError }: Props) {
  const [connected, setConnected] = useState(hasGoogleToken());
  const [reschedule, setReschedule] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [plan, setPlan] = useState<ScheduleResult | null>(null);

  const scoped = useMemo(() => tasks.filter((t) => !t.done && inScope(t, me, settings.scheduleScope)), [tasks, me, settings.scheduleScope]);
  const scheduled = useMemo(
    () =>
      scoped
        .filter((t) => t.scheduledStart && Date.parse(t.scheduledEnd ?? t.scheduledStart) > Date.now())
        .sort((a, b) => (a.scheduledStart ?? '').localeCompare(b.scheduledStart ?? '')),
    [scoped],
  );

  async function connect() {
    try {
      await connectGoogle();
      setConnected(true);
    } catch (e) {
      onError((e as Error).message);
    }
  }

  async function buildPlan() {
    setBusy('Planning…');
    try {
      const now = new Date();
      const horizonEnd = addDays(startOfDay(now), settings.horizonDays + 1);
      let busyBlocks: Interval[] = [];
      if (connected) {
        const token = await connectGoogle();
        busyBlocks = await getBusy(token, now, horizonEnd);
      }
      // Subtasks with a time estimate (e.g. from AI breakdown) get their own calendar blocks
      // instead of their parent. Plain checklist subtasks stay part of the parent's block.
      const timed = (t: (typeof tasks)[number]) => !!t.parentId && !t.done && !!t.durationMin;
      const parents = new Set(tasks.filter(timed).map((t) => t.parentId!));
      const candidates = scoped.filter((t) => {
        if (parents.has(t.id)) return false; // schedule its timed subtasks instead
        if (t.parentId && !timed(t)) return false;
        const future = t.scheduledStart && Date.parse(t.scheduledStart) > now.getTime();
        return reschedule || !future;
      });
      const ids = new Set(candidates.map((t) => t.id));
      // Keep existing future task blocks we're not moving.
      for (const t of scheduled) {
        if (!ids.has(t.id)) busyBlocks.push({ start: Date.parse(t.scheduledStart!), end: Date.parse(t.scheduledEnd ?? t.scheduledStart!) });
      }
      const result = schedule(
        candidates.map((t) => ({
          id: t.id,
          title: t.title,
          durationMin: t.durationMin,
          due: t.due,
          score: t.aiScore ?? localScore(t, now),
        })),
        busyBlocks,
        settings,
        now,
      );
      setPlan(result);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function applyPlan() {
    if (!plan) return;
    setBusy('Saving…');
    try {
      const token = connected ? await connectGoogle() : null;
      const byId = new Map(tasks.map((t) => [t.id, t]));
      for (const p of plan.proposals) {
        const t = byId.get(p.taskId);
        if (!t) continue;
        let eventId = t.calendarEventId ?? null;
        if (token) {
          eventId = await upsertEvent(token, {
            taskId: t.id,
            title: t.title,
            notes: t.notes,
            start: p.start,
            end: p.end,
            existingEventId: t.calendarEventId,
          });
        }
        await updateTask(t.id, {
          scheduledStart: new Date(p.start).toISOString(),
          scheduledEnd: new Date(p.end).toISOString(),
          calendarEventId: eventId,
        });
      }
      setPlan(null);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function clearAll() {
    if (!confirm(`Unschedule ${scheduled.length} task(s)${connected ? ' and remove their calendar events' : ''}?`)) return;
    setBusy('Clearing…');
    try {
      const token = connected ? await connectGoogle() : null;
      for (const t of scheduled) {
        if (token && t.calendarEventId) await deleteEvent(token, t.calendarEventId);
        await updateTask(t.id, { scheduledStart: null, scheduledEnd: null, calendarEventId: null });
      }
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const groups = (items: { start: number; node: ReactNode }[]) => {
    const map = new Map<string, { label: string; nodes: ReactNode[] }>();
    for (const i of items) {
      const d = new Date(i.start);
      const k = isoDate(d);
      if (!map.has(k)) map.set(k, { label: dayLabel(d), nodes: [] });
      map.get(k)!.nodes.push(i.node);
    }
    return [...map.entries()].map(([k, g]) => (
      <div key={k} className="day">
        <h4>{g.label}</h4>
        {g.nodes}
      </div>
    ));
  };

  return (
    <section className="plan">
      <div className="card">
        <h3>Auto-schedule</h3>
        <p className="muted">
          Fits open tasks into your free time ({settings.startHour}:00–{settings.endHour}:00 on work days, next{' '}
          {settings.horizonDays} days), most urgent first. No AI involved, so it's free.
        </p>
        {googleConfigured() ? (
          connected ? (
            <p className="ok">
              Google Calendar connected (this browser session).{' '}
              <button className="link" onClick={() => { disconnectGoogle(); setConnected(false); }}>
                Disconnect
              </button>
            </p>
          ) : (
            <button onClick={() => void connect()}>Connect Google Calendar</button>
          )
        ) : (
          <p className="muted">Google Calendar isn't configured yet (set VITE_GOOGLE_CLIENT_ID). Planning uses work hours only.</p>
        )}
        <label className="inline">
          <input type="checkbox" checked={reschedule} onChange={(e) => setReschedule(e.target.checked)} /> Also move tasks
          that are already scheduled
        </label>
        <div className="task-actions">
          <button className="primary" disabled={!!busy} onClick={() => void buildPlan()}>
            {busy ?? 'Plan my week'}
          </button>
          {scheduled.length > 0 && (
            <button disabled={!!busy} onClick={() => void clearAll()}>
              Clear schedule
            </button>
          )}
        </div>
      </div>

      {plan && (
        <div className="card">
          <h3>Proposed plan</h3>
          {plan.proposals.length === 0 && <p className="muted">Nothing to schedule.</p>}
          {groups(
            plan.proposals.map((p) => ({
              start: p.start,
              node: (
                <div key={p.taskId} className={`slot ${p.late ? 'late' : ''}`}>
                  <span className="time">{timeLabel(new Date(p.start).toISOString())}</span>
                  <span>{p.title}</span>
                  {p.late && <span className="chip overdue">after due date</span>}
                </div>
              ),
            })),
          )}
          {plan.unplaced.length > 0 && (
            <p className="muted">
              No room for: {plan.unplaced.map((t) => t.title).join(', ')}. Try a longer horizon or longer work hours in Settings.
            </p>
          )}
          <div className="task-actions">
            <button className="primary" disabled={!!busy || !plan.proposals.length} onClick={() => void applyPlan()}>
              {busy ?? (connected ? 'Apply & add to Google Calendar' : 'Apply')}
            </button>
            <button onClick={() => setPlan(null)}>Discard</button>
          </div>
        </div>
      )}

      <div className="card">
        <h3>Coming up</h3>
        {scheduled.length === 0 ? (
          <p className="muted">Nothing scheduled yet.</p>
        ) : (
          groups(
            scheduled.map((t) => ({
              start: Date.parse(t.scheduledStart!),
              node: (
                <div key={t.id} className="slot">
                  <span className="time">{timeLabel(t.scheduledStart!)}</span>
                  <span>{t.title}</span>
                  {t.due && <span className="chip">due {friendlyDue(t.due)}</span>}
                </div>
              ),
            })),
          )
        )}
      </div>
    </section>
  );
}
