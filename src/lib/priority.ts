import { daysUntil } from './dates';

/** 1 = high, 2 = medium (the default), 3 = low, 4 = very low. Missing means medium. */
export type PriorityLevel = 1 | 2 | 3 | 4;
export const DEFAULT_PRIORITY: PriorityLevel = 2;

export const PRIORITIES: { level: PriorityLevel; label: string; short: string }[] = [
  { level: 1, label: 'High', short: 'High' },
  { level: 2, label: 'Medium', short: 'Med' },
  { level: 3, label: 'Low', short: 'Low' },
  { level: 4, label: 'Very low', short: 'V. low' },
];

export function priorityOf(p: number | null | undefined): PriorityLevel {
  return p === 1 || p === 2 || p === 3 || p === 4 ? p : DEFAULT_PRIORITY;
}

export function priorityLabel(p: number | null | undefined): string {
  return PRIORITIES.find((x) => x.level === priorityOf(p))!.label;
}

export interface Scorable {
  priority?: number | null;
  due?: string | null;
  createdAt?: string | null;
}

const PRIORITY_POINTS: Record<PriorityLevel, number> = { 1: 40, 2: 20, 3: 8, 4: 0 };

/** Free, deterministic urgency score (0-100). Used for default ordering and scheduling. */
export function localScore(t: Scorable, now = new Date()): number {
  let s = PRIORITY_POINTS[priorityOf(t.priority)];
  if (t.due) {
    const d = daysUntil(t.due, now);
    if (d < 0) s += 50;
    else if (d === 0) s += 40;
    else if (d === 1) s += 30;
    else if (d <= 3) s += 20;
    else if (d <= 7) s += 10;
  }
  if (t.createdAt) {
    const ageDays = (now.getTime() - new Date(t.createdAt).getTime()) / 86_400_000;
    s += Math.min(10, Math.max(0, ageDays / 3)); // old tasks drift up slowly
  }
  return Math.min(100, Math.round(s));
}
