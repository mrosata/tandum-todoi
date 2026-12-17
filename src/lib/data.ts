import { useEffect, useState } from 'react';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '../../amplify/data/resource';
import { isoDate, weekdayName } from './dates';
import { DEFAULT_PRIORITY } from './priority';
import { htmlToText } from './richtext';
import { isMember } from '../../amplify/functions/trash/plan';

export const client = generateClient<Schema>();

export type Task = Schema['Task']['type'];
export type Space = Schema['Space']['type'];
export type Comment = Schema['Comment']['type'];
export type Moment = Schema['Moment']['type'];
export type TaskPatch = Partial<Omit<Task, 'id' | 'createdAt' | 'updatedAt'>>;

export interface Me {
  owner: string; // "<sub>::<username>" — matches Amplify owner fields
  email: string;
  name: string; // from the Google profile, or what they set in Settings
}

/** Whether a family lists this person, by account ID (either stored form) or by verified email. */
export function belongsTo(space: Pick<Space, 'members' | 'memberEmails'>, owner: string, email: string): boolean {
  return isMember(space.members, owner) || (!!email && (space.memberEmails ?? []).includes(email));
}

/**
 * Live list of the spaces the user belongs to. Admins can read every family, so the list is
 * narrowed to the ones this person is in; until `owner` is known it stays empty.
 */
export function useSpaces(owner: string | undefined, email: string | undefined): { spaces: Space[]; loaded: boolean } {
  const [state, setState] = useState<{ spaces: Space[]; loaded: boolean }>({ spaces: [], loaded: false });
  useEffect(() => {
    if (!owner) return;
    const sub = client.models.Space.observeQuery().subscribe({
      next: ({ items, isSynced }) => {
        const mine = items.filter((s) => belongsTo(s, owner, email ?? ''));
        setState({ spaces: mine, loaded: isSynced || mine.length > 0 });
      },
      error: (e) => console.error(e),
    });
    return () => sub.unsubscribe();
  }, [owner, email]);
  return state;
}

/** Live list of tasks in a space. Changes from other members show up in real time. */
export function useTasks(spaceId: string | undefined): Task[] {
  const [tasks, setTasks] = useState<Task[]>([]);
  useEffect(() => {
    if (!spaceId) return;
    const sub = client.models.Task.observeQuery({ filter: { spaceId: { eq: spaceId } } }).subscribe({
      // Tasks in the trash stay in the database (admins can see and restore them) but not in the app.
      next: ({ items }) => setTasks(items.filter((t) => !t.deletedAt)),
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
      next: ({ items }) => setComments(items.filter((c) => !c.deletedAt).sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''))),
      error: (e) => console.error(e),
    });
    return () => sub.unsubscribe();
  }, [spaceId]);
  return comments;
}

/** Live list of a family's moments. `loaded` tells "none yet" from "still loading". */
export function useMoments(spaceId: string): { moments: Moment[]; loaded: boolean } {
  const [state, setState] = useState<{ moments: Moment[]; loaded: boolean }>({ moments: [], loaded: false });
  useEffect(() => {
    setState({ moments: [], loaded: false });
    const sub = client.models.Moment.observeQuery({ filter: { spaceId: { eq: spaceId } } }).subscribe({
      next: ({ items, isSynced }) => {
        const moments = items.filter((m) => !m.deletedAt);
        setState({ moments, loaded: isSynced || moments.length > 0 });
      },
      error: (e) => console.error(e),
    });
    return () => sub.unsubscribe();
  }, [spaceId]);
  return state;
}

export interface MomentFields {
  title: string;
  date: string;
  kind: string;
  repeats: string | null;
  details: string | null;
  people: string[];
  tags: string[];
}

export async function createMoment(space: Space, fields: MomentFields, authorEmail: string): Promise<void> {
  const { errors } = await client.models.Moment.create({
    ...fields,
    spaceId: space.id,
    authorEmail,
    members: (space.members ?? []).filter((m): m is string => !!m),
  });
  if (errors?.length) throw new Error(errors[0].message);
}

export async function updateMoment(id: string, fields: MomentFields): Promise<void> {
  const { errors } = await client.models.Moment.update({ id, ...fields });
  if (errors?.length) throw new Error(errors[0].message);
}

/** Moves a moment to the trash. Only an admin can bring it back. */
export async function deleteMoment(id: string, email: string): Promise<void> {
  const { errors } = await client.mutations.softDelete({ kind: 'moment', id, email });
  if (errors?.length) throw new Error(errors[0].message);
}

export async function addComment(
  space: Space,
  taskId: string,
  body: string,
  authorEmail: string,
  mentions: string[] = [],
): Promise<void> {
  const text = body.trim().slice(0, 2000);
  if (!text) return;
  const { errors } = await client.models.Comment.create({
    spaceId: space.id,
    taskId,
    body: text,
    authorEmail,
    mentions,
    members: (space.members ?? []).filter((m): m is string => !!m),
  });
  if (errors?.length) throw new Error(errors[0].message);
}

/** Moves a comment to the trash. Only an admin can bring it back. */
export async function deleteComment(id: string, email: string): Promise<void> {
  const { errors } = await client.mutations.softDelete({ kind: 'comment', id, email });
  if (errors?.length) throw new Error(errors[0].message);
}

/** Saves the user's display name on a family so others see "Jess" rather than an email. */
export async function setMyProfile(space: Space, email: string, name: string): Promise<void> {
  let profiles: Record<string, { name?: string }> = {};
  try {
    const raw = space.profiles;
    profiles = (typeof raw === 'string' ? JSON.parse(raw) : raw) ?? {};
  } catch {
    /* start fresh */
  }
  profiles[email] = { ...profiles[email], name: name.trim().slice(0, 60) };
  const { errors } = await client.models.Space.update({ id: space.id, profiles: JSON.stringify(profiles) });
  if (errors?.length) throw new Error(errors[0].message);
}

export async function createFamily(me: Me, name: string): Promise<string> {
  const { data, errors } = await client.models.Space.create({
    name: name.trim().slice(0, 60) || 'Family',
    members: [me.owner],
    memberEmails: [me.email],
    profiles: JSON.stringify(me.name ? { [me.email]: { name: me.name } } : {}),
  });
  if (errors?.length || !data) throw new Error(errors?.[0]?.message ?? 'Could not create the family');
  return data.id;
}

export async function joinFamily(code: string, email: string): Promise<string> {
  const { data, errors } = await client.mutations.joinSpace({ code: code.trim().toUpperCase(), email });
  if (errors?.length) throw new Error(errors[0].message);
  if (!data) throw new Error('That invite code did not work');
  return data;
}

export async function leaveFamily(spaceId: string, email: string): Promise<void> {
  const { errors } = await client.mutations.leaveSpace({ spaceId, email });
  if (errors?.length) throw new Error(errors[0].message);
}

export function inviteLink(code: string): string {
  return `${location.origin}/?join=${encodeURIComponent(code)}`;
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

/** Moves a task, with its subtasks and comments, to the trash. Only an admin can bring it back. */
export async function deleteTask(id: string, email: string): Promise<void> {
  const { errors } = await client.mutations.softDelete({ kind: 'task', id, email });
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
