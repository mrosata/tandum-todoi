/**
 * Scheduling conflicts: a Tandem task block that overlaps an event already in someone's calendar,
 * or another scheduled task. Calendar events are fixed (Tandem never moves them); task blocks can move.
 */

export interface TimeBlock {
  id: string;
  title: string;
  start: number; // epoch ms
  end: number;
}

/** Half-open overlap: a block ending at 10:00 doesn't clash with one starting at 10:00. */
export function overlaps(a: { start: number; end: number }, b: { start: number; end: number }): boolean {
  return a.start < b.end && b.start < a.end;
}

/** What one task block clashes with: calendar events first, then other task blocks. */
export function conflictsFor(block: TimeBlock, events: TimeBlock[], tasks: TimeBlock[]): TimeBlock[] {
  return [
    ...events.filter((e) => overlaps(block, e)),
    ...tasks.filter((t) => t.id !== block.id && overlaps(block, t)),
  ];
}

/** For every task block, what it clashes with. Blocks with no conflicts are left out. */
export function findConflicts(tasks: TimeBlock[], events: TimeBlock[]): Map<string, TimeBlock[]> {
  const out = new Map<string, TimeBlock[]>();
  for (const t of tasks) {
    const c = conflictsFor(t, events, tasks);
    if (c.length) out.set(t.id, c);
  }
  return out;
}
