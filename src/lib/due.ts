import { addDays, isoDate } from './dates';

/**
 * Due-date defaults. New tasks should almost always have a date, or they linger. So a task added
 * without one is due this many days out, unless the person asked for no date ("someday").
 */
export const DEFAULT_DUE_DAYS = 7;

/** An open task with no due date counts as lingering once it's been around this many days. */
export const LINGER_DAYS = 14;

const DAY_MS = 86_400_000;

export function defaultDue(now = new Date()): string {
  return isoDate(addDays(now, DEFAULT_DUE_DAYS));
}

/** The due date to save for a new task: the one given, none if "someday" was asked for, else the default. */
export function resolveDue(due: string | null | undefined, someday: boolean | undefined, now = new Date()): string | undefined {
  if (due) return due;
  return someday ? undefined : defaultDue(now);
}

export interface Lingerable {
  done?: boolean | null;
  due?: string | null;
  createdAt?: string | null;
}

/** Whole days an open task with no due date has been waiting, or null if it isn't lingering. */
export function lingeringDays(t: Lingerable, now = new Date()): number | null {
  if (t.done || t.due || !t.createdAt) return null;
  const created = Date.parse(t.createdAt);
  if (Number.isNaN(created)) return null;
  const days = Math.floor((now.getTime() - created) / DAY_MS);
  return days >= LINGER_DAYS ? days : null;
}

/** Short age for a chip: "16d", "3w", "2mo". */
export function ageLabel(days: number): string {
  if (days < 21) return `${days}d`;
  if (days < 60) return `${Math.floor(days / 7)}w`;
  return `${Math.floor(days / 30)}mo`;
}
