import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { CONNECTION_STATE_CHANGE, ConnectionState } from 'aws-amplify/api';
import { generateClient } from 'aws-amplify/data';
import { Hub } from 'aws-amplify/utils';
import type { Schema } from '../../amplify/data/resource';
import { clearCache, readCache, removeCache, writeCache } from './cache';
import { inOrder, LiveStore, type Change, type Row, type Snapshot, type Source } from './live';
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

/** Who was last signed in on this device, so the app can open before the server confirms it. */
export const rememberedMe = (): Me | null => readCache<Me>('me');
export const rememberMe = (me: Me): void => writeCache('me', me);

/** Whether a family lists this person, by account ID (either stored form) or by verified email. */
export function belongsTo(space: Pick<Space, 'members' | 'memberEmails'>, owner: string, email: string): boolean {
  return isMember(space.members, owner) || (!!email && (space.memberEmails ?? []).includes(email));
}

/* ---------- live lists ---------- */

type ModelName = 'Space' | 'Task' | 'Comment' | 'Moment';
interface PageResult<T> {
  data: (T | null)[] | null;
  nextToken?: string | null;
  errors?: { message: string }[];
}
interface Watchable<T> {
  subscribe: (o: { next: (row: T) => void; error: (e: unknown) => void }) => { unsubscribe: () => void };
}

const PAGE = 1000;
const stores = new Map<string, LiveStore<Row>>();

/** The one shared list for a key, created (with whatever this device last saw) on first use. */
function store<T extends Row>(key: string, source: () => Source<T>, keep: (row: T) => boolean = () => true): LiveStore<T> {
  let s = stores.get(key) as unknown as LiveStore<T> | undefined;
  if (!s) {
    s = new LiveStore<T>(source(), {
      read: () => readCache<T[]>(key),
      write: (rows) => writeCache(key, rows.filter(keep)),
    });
    stores.set(key, s as unknown as LiveStore<Row>);
  }
  return s;
}

function sourceOf<T extends Row>(
  list: (page: { limit: number; nextToken: string | null }) => Promise<PageResult<T>>,
  watch: { created: () => Watchable<T>; updated: () => Watchable<T>; deleted: () => Watchable<T> },
): Source<T> {
  return {
    fetchPage: async (nextToken) => {
      const r = await list({ limit: PAGE, nextToken });
      return { rows: (r.data ?? []).filter((x): x is T => !!x), next: r.nextToken, failed: r.errors?.[0]?.message };
    },
    watch: ({ upsert, remove }) => {
      const error = (e: unknown) => console.error(e);
      const subs = [
        watch.created().subscribe({ next: (r) => r && upsert(r), error }),
        watch.updated().subscribe({ next: (r) => r && upsert(r), error }),
        watch.deleted().subscribe({ next: (r) => r && remove(r.id), error }),
      ];
      return () => subs.forEach((s) => s.unsubscribe());
    },
  };
}

const keyFor = (model: ModelName, scope: string) => `${model}.${scope}`;
const inSpace = (spaceId: string) => ({ filter: { spaceId: { eq: spaceId } } });

const spaceStore = (owner: string, email: string) =>
  store<Space>(
    keyFor('Space', owner),
    () =>
      sourceOf<Space>((page) => client.models.Space.list(page), {
        created: () => client.models.Space.onCreate(),
        updated: () => client.models.Space.onUpdate(),
        deleted: () => client.models.Space.onDelete(),
      }),
    // Admins can read every family; only keep a copy of their own.
    (s) => belongsTo(s, owner, email),
  );

// Rows are looked up by family (an index), so only this family's are read.
const taskStore = (spaceId: string) =>
  store<Task>(keyFor('Task', spaceId), () =>
    sourceOf<Task>((page) => client.models.Task.listTaskBySpaceId({ spaceId }, page), {
      created: () => client.models.Task.onCreate(inSpace(spaceId)),
      updated: () => client.models.Task.onUpdate(inSpace(spaceId)),
      deleted: () => client.models.Task.onDelete(inSpace(spaceId)),
    }),
  );

const commentStore = (spaceId: string) =>
  store<Comment>(keyFor('Comment', spaceId), () =>
    sourceOf<Comment>((page) => client.models.Comment.listCommentBySpaceId({ spaceId }, page), {
      created: () => client.models.Comment.onCreate(inSpace(spaceId)),
      updated: () => client.models.Comment.onUpdate(inSpace(spaceId)),
      deleted: () => client.models.Comment.onDelete(inSpace(spaceId)),
    }),
  );

const momentStore = (spaceId: string) =>
  store<Moment>(keyFor('Moment', spaceId), () =>
    sourceOf<Moment>((page) => client.models.Moment.listMomentBySpaceId({ spaceId }, page), {
      created: () => client.models.Moment.onCreate(inSpace(spaceId)),
      updated: () => client.models.Moment.onUpdate(inSpace(spaceId)),
      deleted: () => client.models.Moment.onDelete(inSpace(spaceId)),
    }),
  );

/** The list a row is in, if it's one that has been opened. */
function storeHolding<T extends Row>(model: ModelName, id: string): LiveStore<T> | undefined {
  for (const [key, s] of stores) if (key.startsWith(`${model}.`) && s.has(id)) return s as unknown as LiveStore<T>;
  return undefined;
}

// Live updates sent while the connection was down are missed, so catch up when it comes back.
let dropped = false;
Hub.listen('api', ({ payload }) => {
  if (payload.event !== CONNECTION_STATE_CHANGE) return;
  const state = (payload.data as { connectionState?: ConnectionState } | undefined)?.connectionState;
  if (state === ConnectionState.ConnectionDisrupted || state === ConnectionState.ConnectionDisruptedPendingNetwork) dropped = true;
  else if (state === ConnectionState.Connected && dropped) {
    dropped = false;
    for (const s of stores.values()) if (s.active) void s.load();
  }
});

/** Forget everything kept on this device and in memory. Call when nobody is signed in. */
export function forgetLocalData(): void {
  for (const s of stores.values()) s.close();
  stores.clear();
  clearCache();
}

const EMPTY: Snapshot<never> = { rows: [], synced: false };
const NO_STORE = { subscribe: () => () => {}, getSnapshot: () => EMPTY };

function useStore<T extends Row>(s: LiveStore<T> | null): Snapshot<T> {
  useEffect(() => s?.start(), [s]);
  return useSyncExternalStore<Snapshot<T>>(s?.subscribe ?? NO_STORE.subscribe, s?.getSnapshot ?? NO_STORE.getSnapshot);
}

/**
 * Live list of the spaces the user belongs to. Admins can read every family, so the list is
 * narrowed to the ones this person is in; until `owner` is known it stays empty.
 */
export function useSpaces(owner: string | undefined, email: string | undefined): { spaces: Space[]; loaded: boolean } {
  const s = useMemo(() => (owner ? spaceStore(owner, email ?? '') : null), [owner, email]);
  const { rows, synced } = useStore(s);
  return useMemo(() => {
    const spaces = owner ? rows.filter((r) => belongsTo(r, owner, email ?? '')) : [];
    return { spaces, loaded: synced || spaces.length > 0 };
  }, [rows, synced, owner, email]);
}

/** Live list of tasks in a space. Your own changes show at once; other members' arrive in real time. */
export function useTasks(spaceId: string | undefined): Task[] {
  return useStore(useMemo(() => (spaceId ? taskStore(spaceId) : null), [spaceId])).rows;
}

/** Live list of comments in a space, oldest first. `synced` is false while showing what this device last saw. */
export function useComments(spaceId: string | undefined): { comments: Comment[]; synced: boolean } {
  const { rows, synced } = useStore(useMemo(() => (spaceId ? commentStore(spaceId) : null), [spaceId]));
  return useMemo(
    () => ({ comments: [...rows].sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '')), synced }),
    [rows, synced],
  );
}

/** Live list of a family's moments. `loaded` tells "none yet" from "still loading". */
export function useMoments(spaceId: string): { moments: Moment[]; loaded: boolean } {
  const { rows, synced } = useStore(useMemo(() => momentStore(spaceId), [spaceId]));
  return { moments: rows, loaded: synced || rows.length > 0 };
}

/* ---------- saving ---------- */

/** The saved row from a response, as a list; nothing if the server didn't send it back. */
function saved<T>({ data, errors }: { data: T | null; errors?: { message: string }[] }): T[] | undefined {
  if (errors?.length) throw new Error(errors[0].message);
  return data ? [data] : undefined;
}

const newId = () => crypto.randomUUID();
const stamps = () => {
  const now = new Date().toISOString();
  return { createdAt: now, updatedAt: '' }; // no updatedAt yet, so any version from the server replaces it
};
const membersOf = (space: Space) => (space.members ?? []).filter((m): m is string => !!m);

/** Show changes in whichever open list has the row, and save. Without one, just save. */
function changeRow<T extends Row>(model: ModelName, id: string, changes: Change<T>[], send: () => Promise<T[] | void>, keys = [id]) {
  const run = () => inOrder(keys, send);
  const s = storeHolding<T>(model, id);
  return s ? s.change(changes, run) : run().then(() => {});
}

// Each delete runs a server function that makes several changes, so send at most three at a time.
let nextLane = 0;
const trashLane = () => `trash:${nextLane++ % 3}`;

/** Moves rows to the trash. The server stamps them itself; this stamp only hides them until its version arrives. */
function trashRows<T extends Row>(kind: 'task' | 'comment' | 'moment', model: ModelName, id: string, email: string, alsoHide: string[] = [], keys = [id]) {
  const deletedAt = new Date().toISOString();
  return changeRow<T>(
    model,
    id,
    [id, ...alsoHide].map((x) => ({ id: x, patch: { deletedAt } as Partial<T> })),
    async () => {
      const { errors } = await client.mutations.softDelete({ kind, id, email });
      if (errors?.length) throw new Error(errors[0].message);
    },
    [...keys, trashLane()],
  );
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

export function createMoment(space: Space, fields: MomentFields, authorEmail: string): Promise<void> {
  const row = { ...fields, id: newId(), spaceId: space.id, authorEmail, members: membersOf(space) };
  return momentStore(space.id).change([{ add: { ...row, ...stamps() } as Moment }], () =>
    inOrder([row.id], async () => saved(await client.models.Moment.create(row))),
  );
}

export function updateMoment(id: string, fields: MomentFields): Promise<void> {
  return changeRow<Moment>('Moment', id, [{ id, patch: fields }], async () => saved(await client.models.Moment.update({ id, ...fields })));
}

/** Moves a moment to the trash. Only an admin can bring it back. */
export function deleteMoment(id: string, email: string): Promise<void> {
  return trashRows<Moment>('moment', 'Moment', id, email);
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
  const row = { id: newId(), spaceId: space.id, taskId, body: text, authorEmail, mentions, members: membersOf(space) };
  await commentStore(space.id).change([{ add: { ...row, ...stamps() } as Comment }], () =>
    inOrder([row.id, taskId], async () => saved(await client.models.Comment.create(row))),
  );
}

/** Moves a comment to the trash. Only an admin can bring it back. */
export function deleteComment(id: string, email: string): Promise<void> {
  return trashRows<Comment>('comment', 'Comment', id, email);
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

async function reloadSpaces(): Promise<void> {
  await Promise.all([...stores].map(([key, s]) => (key.startsWith('Space.') ? s.load() : null)));
}

export async function createFamily(me: Me, name: string): Promise<string> {
  const { data, errors } = await client.models.Space.create({
    name: name.trim().slice(0, 60) || 'Family',
    members: [me.owner],
    memberEmails: [me.email],
    profiles: JSON.stringify(me.name ? { [me.email]: { name: me.name } } : {}),
  });
  if (errors?.length || !data) throw new Error(errors?.[0]?.message ?? 'Could not create the family');
  await reloadSpaces(); // so it's in the list before we switch to it
  return data.id;
}

export async function joinFamily(code: string, email: string): Promise<string> {
  const { data, errors } = await client.mutations.joinSpace({ code: code.trim().toUpperCase(), email });
  if (errors?.length) throw new Error(errors[0].message);
  if (!data) throw new Error('That invite code did not work');
  await reloadSpaces();
  return data;
}

export async function leaveFamily(spaceId: string, email: string): Promise<void> {
  const { errors } = await client.mutations.leaveSpace({ spaceId, email });
  if (errors?.length) throw new Error(errors[0].message);
  storeHolding('Space', spaceId)?.drop(spaceId);
  for (const model of ['Task', 'Comment', 'Moment'] as const) {
    const key = keyFor(model, spaceId);
    stores.get(key)?.close();
    stores.delete(key);
    removeCache(key);
  }
}

export function inviteLink(code: string): string {
  return `${location.origin}/?join=${encodeURIComponent(code)}`;
}

export function displayName(email: string | null | undefined): string {
  const name = (email ?? '').split('@')[0] || 'someone';
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export function createTask(space: Space, fields: TaskPatch & { title: string }): Promise<void> {
  const row = { priority: DEFAULT_PRIORITY, ...fields, id: newId(), spaceId: space.id, done: false, members: membersOf(space) };
  // Subtasks are listed in the order they were created, so save a task's subtasks one after another.
  const keys = row.parentId ? [row.id, row.parentId] : [row.id];
  return taskStore(space.id).change([{ add: { ...row, ...stamps() } as Task }], () =>
    inOrder(keys, async () => saved(await client.models.Task.create(row))),
  );
}

export function updateTask(id: string, patch: TaskPatch): Promise<void> {
  return changeRow<Task>('Task', id, [{ id, patch: patch as Partial<Task> }], async () =>
    saved(await client.models.Task.update({ id, ...patch })),
  );
}

/** Moves a task, with its subtasks and comments, to the trash. Only an admin can bring it back. */
export function deleteTask(id: string, email: string): Promise<void> {
  const rows = storeHolding<Task>('Task', id)?.getSnapshot().rows ?? [];
  const subtasks = rows.filter((t) => t.parentId === id).map((t) => t.id);
  // Wait for any of their changes still being saved, so nothing is left behind.
  return trashRows<Task>('task', 'Task', id, email, subtasks, [id, ...subtasks]);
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
