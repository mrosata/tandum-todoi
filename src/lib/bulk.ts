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

/** Run a change on each item, a few at a time. Returns the items that failed. */
export async function forEachLimited<T>(items: T[], run: (item: T) => Promise<unknown>, limit = 6): Promise<T[]> {
  const failed: T[] = [];
  for (let i = 0; i < items.length; i += limit) {
    const batch = items.slice(i, i + limit);
    const results = await Promise.allSettled(batch.map(run));
    results.forEach((r, j) => r.status === 'rejected' && failed.push(batch[j]));
  }
  return failed;
}
