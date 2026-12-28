import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { CONNECTION_STATE_CHANGE, ConnectionState } from 'aws-amplify/api';
import { generateClient } from 'aws-amplify/data';
import { Hub } from 'aws-amplify/utils';
import type { Schema } from '../../amplify/data/resource';
import { clearCache, readCache, removeCache, writeCache } from './cache';
import { inOrder, LiveStore, Refused, retryNow, type Change, type Row, type Snapshot, type Source } from './live';
import { note, settled, unsent, type Unsent } from './outbox';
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
    retryNow();
    for (const s of stores.values()) if (s.active) void s.load();
  }
});

/** Forget the lists kept on this device and in memory. Call when nobody is signed in. */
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

/** Fail on an error response, telling "the server said no" from "it never got there". */
function check(errors?: { message: string; errorType?: string; path?: unknown }[]): void {
  const e = errors?.[0];
  if (!e) return;
  // Errors from the server carry a type. Lost connections, and sign-ins that need renewing, don't count as a no.
  const answered = !!e.errorType && e.errorType !== 'UnauthorizedException';
  throw answered ? new Refused(e.message) : new Error(e.message);
}

/** The saved row from a response, as a list; nothing if the server didn't send it back. */
function saved<T>({ data, errors }: { data: T | null; errors?: { message: string }[] }): T[] | undefined {
  check(errors);
  return data ? [data] : undefined;
}

const newId = () => crypto.randomUUID();
const stamps = () => {
  const now = new Date().toISOString();
  return { createdAt: now, updatedAt: '' }; // no updatedAt yet, so any version from the server replaces it
};
const membersOf = (space: Space) => (space.members ?? []).filter((m): m is string => !!m);

// Each delete runs a server function that makes several changes, so send at most three at a time.
let nextLane = 0;
const trashLane = () => `trash:${nextLane++ % 3}`;

const storeOf = (model: Unsent['model'], spaceId: string) =>
  (model === 'Task' ? taskStore(spaceId) : model === 'Comment' ? commentStore(spaceId) : momentStore(spaceId)) as unknown as LiveStore<Row>;

/** Saves being sent by this copy of the app, so reopening a screen doesn't send them twice. */
const sending = new Set<string>();

/** Show a change, and send it until the server has it. It's already in the outbox, so closing the app doesn't lose it. */
async function submit(e: Unsent): Promise<void> {
  if (sending.has(e.id)) return;
  sending.add(e.id);
  const stamp = new Date(e.at).toISOString();
  const input = { ...e.input, id: e.rowId };
  let changes: Change<Row>[];
  let keys = [e.rowId];
  let send: () => Promise<Row[] | void>;
  if (e.op === 'trash') {
    const all = [e.rowId, ...(e.alsoHide ?? [])];
    // The server stamps rows itself; this stamp only hides them until its version arrives.
    changes = all.map((id) => ({ id, patch: { deletedAt: stamp } }));
    // Wait for any of their changes still being saved, so nothing is left behind.
    keys = [...all, trashLane()];
    const kind = e.model.toLowerCase() as 'task' | 'comment' | 'moment';
    send = async () => check((await client.mutations.softDelete({ kind, id: e.rowId, email: e.email ?? '' })).errors);
  } else if (e.op === 'update') {
    changes = [{ id: e.rowId, patch: e.input as Partial<Row> }];
    send = async () => saved(await client.models.Task.update(input as Parameters<typeof client.models.Task.update>[0])) as Row[] | undefined;
  } else {
    // No updatedAt yet, so any version from the server replaces it.
    changes = [{ add: { ...input, createdAt: stamp, updatedAt: '' } as Row }];
    // Subtasks are listed in the order they were created, so save a task's subtasks one after another.
    const parent = e.input?.parentId ?? e.input?.taskId;
    if (typeof parent === 'string') keys.push(parent);
    send = async () => {
      const r =
        e.model === 'Task'
          ? await client.models.Task.create(input as unknown as Parameters<typeof client.models.Task.create>[0])
          : await client.models.Comment.create(input as unknown as Parameters<typeof client.models.Comment.create>[0]);
      // Already there: an earlier try worked, but its answer never arrived.
      if (/conditional request failed/i.test(r.errors?.[0]?.message ?? '')) return;
      return saved<Row>(r as { data: Row | null; errors?: { message: string }[] });
    };
  }
  try {
    await storeOf(e.model, e.spaceId).change(changes, () => inOrder(keys, send, true));
    settled(e);
  } catch (err) {
    settled(e); // refused, so it would be refused next time too
    throw err;
  } finally {
    sending.delete(e.id);
  }
}

/** Send what was left over from last time. Resolves to how many the server refused. */
export async function sendUnsent(owner: string): Promise<number> {
  const results = await Promise.allSettled(unsent(owner).map(submit));
  return results.filter((r) => r.status === 'rejected').length;
}

const currentOwner = () => rememberedMe()?.owner ?? '';

/** The family whose open list has this row. */
function spaceHolding(model: Unsent['model'], id: string): string {
  for (const [key, s] of stores) if (key.startsWith(`${model}.`) && s.has(id)) return key.slice(model.length + 1);
  throw new Error("That's no longer in your list.");
}

function trashRow(model: Unsent['model'], id: string, email: string, alsoHide: string[] = []): Promise<void> {
  return submit(note({ owner: currentOwner(), op: 'trash', model, spaceId: spaceHolding(model, id), rowId: id, email, alsoHide }));
}

// Coming back to the app or the network: send what's waiting straight away. Leaving: save what's on screen.
if (typeof window !== 'undefined') {
  window.addEventListener('online', retryNow);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') retryNow();
    else for (const s of stores.values()) s.flush();
  });
  window.addEventListener('pagehide', () => stores.forEach((s) => s.flush()));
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
  return momentStore(spaceHolding('Moment', id)).change([{ id, patch: fields }], () =>
    inOrder([id], async () => saved(await client.models.Moment.update({ id, ...fields }))),
  );
}

/** Moves a moment to the trash. Only an admin can bring it back. */
export function deleteMoment(id: string, email: string): Promise<void> {
  return trashRow('Moment', id, email);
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
  const input = { spaceId: space.id, taskId, body: text, authorEmail, mentions, members: membersOf(space) };
  await submit(note({ owner: currentOwner(), op: 'create', model: 'Comment', spaceId: space.id, rowId: newId(), input }));
}

/** Moves a comment to the trash. Only an admin can bring it back. */
export function deleteComment(id: string, email: string): Promise<void> {
  return trashRow('Comment', id, email);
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
  const input = { priority: DEFAULT_PRIORITY, ...fields, spaceId: space.id, done: false, members: membersOf(space) };
  return submit(note({ owner: currentOwner(), op: 'create', model: 'Task', spaceId: space.id, rowId: newId(), input }));
}

export async function updateTask(id: string, patch: TaskPatch): Promise<void> {
  await submit(note({ owner: currentOwner(), op: 'update', model: 'Task', spaceId: spaceHolding('Task', id), rowId: id, input: patch }));
}

/** Moves a task, with its subtasks and comments, to the trash. Only an admin can bring it back. */
export function deleteTask(id: string, email: string): Promise<void> {
  const rows = storeHolding<Task>('Task', id)?.getSnapshot().rows ?? [];
  return trashRow('Task', id, email, rows.filter((t) => t.parentId === id).map((t) => t.id));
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
