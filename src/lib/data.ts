import { useEffect, useState } from 'react';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '../../amplify/data/resource';
import { isoDate, weekdayName } from './dates';
import { DEFAULT_PRIORITY } from './priority';
import { htmlToText } from './richtext';

export const client = generateClient<Schema>();

export type Task = Schema['Task']['type'];
export type Space = Schema['Space']['type'];
export type Comment = Schema['Comment']['type'];
export type TaskPatch = Partial<Omit<Task, 'id' | 'createdAt' | 'updatedAt'>>;

export interface Me {
  owner: string; // "<sub>::<username>" — matches Amplify owner fields
  email: string;
}

/** Live list of the spaces the user belongs to. */
export function useSpaces(): { spaces: Space[]; loaded: boolean } {
  const [state, setState] = useState<{ spaces: Space[]; loaded: boolean }>({ spaces: [], loaded: false });
  useEffect(() => {
    const sub = client.models.Space.observeQuery().subscribe({
      next: ({ items, isSynced }) => setState({ spaces: [...items], loaded: isSynced || items.length > 0 }),
      error: (e) => console.error(e),
    });
    return () => sub.unsubscribe();
  }, []);
  return state;
}

/** Live list of tasks in a space. Changes from other members show up in real time. */
export function useTasks(spaceId: string | undefined): Task[] {
  const [tasks, setTasks] = useState<Task[]>([]);
  useEffect(() => {
    if (!spaceId) return;
    const sub = client.models.Task.observeQuery({ filter: { spaceId: { eq: spaceId } } }).subscribe({
      next: ({ items }) => setTasks([...items]),
      error: (e) => console.error(e),
    });
    return () => sub.unsubscribe();
  }, [spaceId]);
  return tasks;
}

/** Live list of comments in a space, oldest first. */
export function useComments(spaceId: string | undefined): Comment[] {
  const [comments, setComments] = useState<Comment[]>([]);
  useEffect(() => {
    if (!spaceId) return;
    const sub = client.models.Comment.observeQuery({ filter: { spaceId: { eq: spaceId } } }).subscribe({
      next: ({ items }) => setComments([...items].sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''))),
      error: (e) => console.error(e),
    });
    return () => sub.unsubscribe();
  }, [spaceId]);
  return comments;
}

export async function addComment(space: Space, taskId: string, body: string, authorEmail: string): Promise<void> {
  const text = body.trim().slice(0, 2000);
  if (!text) return;
  const { errors } = await client.models.Comment.create({
    spaceId: space.id,
    taskId,
    body: text,
    authorEmail,
    members: (space.members ?? []).filter((m): m is string => !!m),
  });
  if (errors?.length) throw new Error(errors[0].message);
}

export async function deleteComment(id: string): Promise<void> {
  const { errors } = await client.models.Comment.delete({ id });
  if (errors?.length) throw new Error(errors[0].message);
}

export function displayName(email: string | null | undefined): string {
  const name = (email ?? '').split('@')[0] || 'someone';
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export async function createTask(space: Space, fields: TaskPatch & { title: string }): Promise<void> {
  const { errors } = await client.models.Task.create({
    priority: DEFAULT_PRIORITY,
    ...fields,
    spaceId: space.id,
    done: false,
    members: (space.members ?? []).filter((m): m is string => !!m),
  });
  if (errors?.length) throw new Error(errors[0].message);
}

export async function updateTask(id: string, patch: TaskPatch): Promise<void> {
  const { errors } = await client.models.Task.update({ id, ...patch });
  if (errors?.length) throw new Error(errors[0].message);
}

export async function deleteTask(id: string): Promise<void> {
  const { errors } = await client.models.Task.delete({ id });
  if (errors?.length) throw new Error(errors[0].message);
}

export function newInviteCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
}

/* ---------- AI (only ever called from an explicit button press) ---------- */

export type AiMode = 'parse' | 'breakdown' | 'prioritize' | 'ask';

export async function callAi<T>(mode: AiMode, payload: Record<string, unknown>): Promise<T> {
  const now = new Date();
  const input = JSON.stringify({ today: isoDate(now), weekday: weekdayName(now), ...payload });
  const { data, errors } = await client.queries.ai({ mode, input });
  if (errors?.length) throw new Error(errors[0].message);
  if (!data) throw new Error('No response from AI');
  return JSON.parse(data) as T;
}

/** Compact task view sent to the model, to keep tokens (and cost) low. */
export function compactTask(t: Task) {
  return {
    id: t.id,
    title: t.title,
    done: !!t.done,
    due: t.due ?? undefined,
    priority: t.priority ?? undefined,
    durationMin: t.durationMin ?? undefined,
    assignee: t.assignee ?? undefined,
    scheduled: t.scheduledStart ?? undefined,
    sub: t.parentId ? true : undefined,
    tags: t.tags?.length ? t.tags : undefined,
    notes: t.notes ? htmlToText(t.notes).slice(0, 200) || undefined : undefined,
  };
}
