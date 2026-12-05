import { addDays, fromIsoDate, startOfDay } from './dates';

export interface Interval {
  start: number; // epoch ms
  end: number;
}

export interface SchedulableTask {
  id: string;
  title: string;
  durationMin?: number | null;
  due?: string | null;
  score: number;
}

export interface WorkSettings {
  startHour: number; // e.g. 9
  endHour: number; // e.g. 17
  workDays: number[]; // 0 = Sunday
  horizonDays: number;
  defaultDurationMin: number;
  bufferMin: number;
}

export interface Proposal {
  taskId: string;
  title: string;
  start: number;
  end: number;
  late: boolean; // could not fit before its due date
}

export interface ScheduleResult {
  proposals: Proposal[];
  unplaced: SchedulableTask[];
}

const SLOT_MS = 15 * 60_000;

function roundUp(ms: number): number {
  return Math.ceil(ms / SLOT_MS) * SLOT_MS;
}

/** Free windows inside working hours over the horizon, minus busy intervals. */
export function freeWindows(now: Date, busy: Interval[], s: WorkSettings): Interval[] {
  const windows: Interval[] = [];
  const day0 = startOfDay(now);
  for (let i = 0; i < s.horizonDays; i++) {
    const day = addDays(day0, i);
    if (!s.workDays.includes(day.getDay())) continue;
    const ws = new Date(day);
    ws.setHours(s.startHour, 0, 0, 0);
    const we = new Date(day);
    we.setHours(s.endHour, 0, 0, 0);
    const start = Math.max(ws.getTime(), roundUp(now.getTime()));
    if (start < we.getTime()) windows.push({ start, end: we.getTime() });
  }
  return subtract(windows, busy);
}

/** Remove busy intervals from windows. */
export function subtract(windows: Interval[], busy: Interval[]): Interval[] {
  const sorted = [...busy].sort((a, b) => a.start - b.start);
  let result = windows;
  for (const b of sorted) {
    const next: Interval[] = [];
    for (const w of result) {
      if (b.end <= w.start || b.start >= w.end) {
        next.push(w);
        continue;
      }
      if (b.start > w.start) next.push({ start: w.start, end: b.start });
      if (b.end < w.end) next.push({ start: b.end, end: w.end });
    }
    result = next;
  }
  return result.filter((w) => w.end - w.start >= SLOT_MS);
}

/**
 * Greedy scheduler: most urgent task first, earliest slot that fits.
 * Prefers slots that finish before the due date; falls back to the earliest slot otherwise.
 */
export function schedule(
  tasks: SchedulableTask[],
  busy: Interval[],
  s: WorkSettings,
  now = new Date(),
): ScheduleResult {
  let free = freeWindows(now, busy, s);
  const proposals: Proposal[] = [];
  const unplaced: SchedulableTask[] = [];
  const buffer = s.bufferMin * 60_000;

  const ordered = [...tasks].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (a.due ?? '9999').localeCompare(b.due ?? '9999');
  });

  for (const t of ordered) {
    const len = Math.max(15, t.durationMin || s.defaultDurationMin) * 60_000;
    const deadline = t.due ? addDays(fromIsoDate(t.due), 1).getTime() : Infinity;
    const fits = free.filter((w) => w.end - w.start >= len);
    let slot = fits.find((w) => w.start + len <= deadline);
    const late = !slot && fits.length > 0;
    slot = slot ?? fits[0];
    if (!slot) {
      unplaced.push(t);
      continue;
    }
    const p: Proposal = { taskId: t.id, title: t.title, start: slot.start, end: slot.start + len, late };
    proposals.push(p);
    free = subtract(free, [{ start: p.start, end: p.end + buffer }]);
  }

  proposals.sort((a, b) => a.start - b.start);
  return { proposals, unplaced };
}
