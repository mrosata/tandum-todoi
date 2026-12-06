import { useSyncExternalStore } from 'react';
import type { Comment } from './data';

/**
 * Tracks, per device, what the user has read: when they last looked at the Feed (per space)
 * and when they last opened each task. A comment is unread when someone else wrote it after
 * both of those moments.
 */
interface SeenState {
  feed: Record<string, string>;
  tasks: Record<string, string>;
}

const KEY = 'tandem.seen.v1';
const listeners = new Set<() => void>();
let state: SeenState = load();

function load(): SeenState {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<SeenState>;
    return { feed: raw.feed ?? {}, tasks: raw.tasks ?? {} };
  } catch {
    return { feed: {}, tasks: {} };
  }
}

function commit(next: SeenState) {
  state = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage full or blocked: keep it in memory */
  }
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useSeen(): SeenState {
  return useSyncExternalStore(subscribe, () => state);
}

/** First time on a device, start from "now" so old history isn't all flagged as new. */
export function ensureFeedBaseline(spaceId: string) {
  if (!state.feed[spaceId]) commit({ ...state, feed: { ...state.feed, [spaceId]: new Date().toISOString() } });
}

export function markFeedSeen(spaceId: string) {
  commit({ ...state, feed: { ...state.feed, [spaceId]: new Date().toISOString() } });
}

export function markTaskSeen(taskId: string) {
  // Keep the map small: drop entries older than 60 days.
  const cutoff = new Date(Date.now() - 60 * 86_400_000).toISOString();
  const tasks = Object.fromEntries(Object.entries(state.tasks).filter(([, v]) => v > cutoff));
  commit({ ...state, tasks: { ...tasks, [taskId]: new Date().toISOString() } });
}

export function isUnread(c: Comment, seen: SeenState, myEmail: string): boolean {
  if (!c.createdAt || (c.authorEmail ?? '').toLowerCase() === myEmail) return false;
  const feed = seen.feed[c.spaceId] ?? '';
  const task = seen.tasks[c.taskId] ?? '';
  return c.createdAt > feed && c.createdAt > task;
}
