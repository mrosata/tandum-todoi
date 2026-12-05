import { daysUntil } from './dates';

export interface Scorable {
  priority?: number | null;
  due?: string | null;
  createdAt?: string | null;
}

const PRIORITY_POINTS: Record<number, number> = { 1: 40, 2: 25, 3: 10, 4: 0 };

/** Free, deterministic urgency score (0-100). Used for default ordering and scheduling. */
export function localScore(t: Scorable, now = new Date()): number {
  let s = PRIORITY_POINTS[t.priority ?? 4] ?? 0;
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
