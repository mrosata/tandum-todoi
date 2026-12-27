import type { Task } from './data';

/** The fields that can be changed on several tasks at once. */
export type BulkPatch = Partial<Pick<Task, 'due' | 'priority' | 'assignee' | 'done' | 'doneAt'>>;

/** The patch that would put a task back as it was, or null if the change does nothing to it. */
export function undoPatch(task: Task, patch: BulkPatch): BulkPatch | null {
  const keys = Object.keys(patch) as (keyof BulkPatch)[];
  // doneAt always differs (it's "now"), so it doesn't count as a change by itself.
  if (keys.every((k) => k === 'doneAt' || (task[k] || null) === (patch[k] || null))) return null;
  return Object.fromEntries(keys.map((k) => [k, task[k] ?? null]));
}

/**
 * Run a change on every item at once, so they all show right away. Returns the items that failed.
 * How many are sent to the server together is limited where they're saved (see live.ts).
 */
export async function forEachItem<T>(items: T[], run: (item: T) => Promise<unknown>): Promise<T[]> {
  const results = await Promise.allSettled(items.map(run));
  return items.filter((_, i) => results[i].status === 'rejected');
}
