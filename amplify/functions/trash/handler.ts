import type { AppSyncIdentityCognito } from 'aws-lambda';
import { Amplify } from 'aws-amplify';
import { generateClient } from 'aws-amplify/data';
import { getAmplifyDataClientConfig } from '@aws-amplify/backend/function/runtime';
import { env } from '$amplify/env/trash';
import type { Schema } from '../../data/resource';
import { ADMIN_GROUP } from '../shared/admins';
import { canChange, toRestore, toTrash } from './plan';

const { resourceConfig, libraryOptions } = await getAmplifyDataClientConfig(env);
Amplify.configure(resourceConfig, libraryOptions);
const client = generateClient<Schema>();

type Task = Schema['Task']['type'];
type Comment = Schema['Comment']['type'];

interface Args {
  kind: string;
  id: string;
  email?: string | null;
}

/**
 * What Amplify sends a function behind a mutation. The mutation's name is at the top level, not under
 * `info` as in AppSync's own direct Lambda resolvers (and in the AppSyncResolverEvent type).
 */
export interface TrashEvent {
  fieldName: string;
  arguments: Args;
  identity?: unknown;
}

/** Fail on an error response, so a change that wasn't made is never reported as done. */
async function ok<T extends { errors?: { message: string }[] }>(request: Promise<T>): Promise<T> {
  const result = await request;
  if (result.errors?.length) throw new Error(result.errors[0].message);
  return result;
}

/** Serves both the softDelete and restore mutations (event.fieldName says which). */
export const handler = async (event: TrashEvent): Promise<string> => {
  const identity = event.identity as AppSyncIdentityCognito | undefined;
  if (!identity?.sub) throw new Error('Not signed in');
  const me = `${identity.sub}::${identity.username}`;
  const isAdmin = (identity.groups ?? []).includes(ADMIN_GROUP);
  const { kind, id } = event.arguments;
  if (kind !== 'task' && kind !== 'comment' && kind !== 'moment') throw new Error('kind must be "task", "comment" or "moment"');

  if (event.fieldName === 'restore') {
    if (!isAdmin) throw new Error('Only admins can restore deleted items');
    if (kind === 'moment') return restoreMoment(id);
    return kind === 'task' ? restoreTask(id) : restoreComment(id);
  }
  if (event.fieldName !== 'softDelete') throw new Error(`Unexpected operation: ${event.fieldName}`);
  // Who deleted it, for admins to see. The email comes from the app; fall back to the account ID.
  const by = String(event.arguments.email ?? '').trim().toLowerCase() || me;
  const stamp = new Date().toISOString();
  if (kind === 'moment') return trashMoment(id, me, isAdmin, by, stamp);
  return kind === 'task' ? trashTask(id, me, isAdmin, by, stamp) : trashComment(id, me, isAdmin, by, stamp);
};

/* ---------- trash ---------- */

async function trashTask(id: string, me: string, isAdmin: boolean, by: string, stamp: string): Promise<string> {
  const { data: task } = await ok(client.models.Task.get({ id }));
  if (!task || !canChange(task.members, me, isAdmin)) throw new Error('Task not found');
  if (task.deletedAt) return id;
  const { subtasks, comments } = await related(task);
  const patch = { deletedAt: stamp, deletedBy: by };
  await Promise.all([
    ...toTrash(comments).map((c) => ok(client.models.Comment.update({ id: c.id, ...patch }))),
    ...toTrash(subtasks).map((t) => ok(client.models.Task.update({ id: t.id, ...patch }))),
  ]);
  await ok(client.models.Task.update({ id, ...patch }));
  return id;
}

async function trashComment(id: string, me: string, isAdmin: boolean, by: string, stamp: string): Promise<string> {
  const { data: comment } = await ok(client.models.Comment.get({ id }));
  if (!comment || !canChange(comment.members, me, isAdmin)) throw new Error('Comment not found');
  if (!comment.deletedAt) await ok(client.models.Comment.update({ id, deletedAt: stamp, deletedBy: by }));
  return id;
}

async function trashMoment(id: string, me: string, isAdmin: boolean, by: string, stamp: string): Promise<string> {
  const { data: moment } = await ok(client.models.Moment.get({ id }));
  if (!moment || !canChange(moment.members, me, isAdmin)) throw new Error('Moment not found');
  if (!moment.deletedAt) await ok(client.models.Moment.update({ id, deletedAt: stamp, deletedBy: by }));
  return id;
}

/* ---------- restore (admins) ---------- */

async function restoreTask(id: string): Promise<string> {
  const { data: task } = await ok(client.models.Task.get({ id }));
  if (!task) throw new Error('Task not found');
  if (!task.deletedAt) return id;
  if (task.parentId) {
    const { data: parent } = await ok(client.models.Task.get({ id: task.parentId }));
    if (parent?.deletedAt) throw new Error('Its parent task is deleted. Restore the parent instead.');
  }
  const { subtasks, comments } = await related(task);
  const clear = { deletedAt: null, deletedBy: null };
  await ok(client.models.Task.update({ id, ...clear }));
  await Promise.all([
    ...toRestore(task.deletedAt, subtasks).map((t) => ok(client.models.Task.update({ id: t.id, ...clear }))),
    ...toRestore(task.deletedAt, comments).map((c) => ok(client.models.Comment.update({ id: c.id, ...clear }))),
  ]);
  return id;
}

async function restoreComment(id: string): Promise<string> {
  const { data: comment } = await ok(client.models.Comment.get({ id }));
  if (!comment) throw new Error('Comment not found');
  if (!comment.deletedAt) return id;
  const { data: task } = await ok(client.models.Task.get({ id: comment.taskId }));
  if (task?.deletedAt) throw new Error('Its task is deleted. Restore the task instead.');
  await ok(client.models.Comment.update({ id, deletedAt: null, deletedBy: null }));
  return id;
}

async function restoreMoment(id: string): Promise<string> {
  const { data: moment } = await ok(client.models.Moment.get({ id }));
  if (!moment) throw new Error('Moment not found');
  if (moment.deletedAt) await ok(client.models.Moment.update({ id, deletedAt: null, deletedBy: null }));
  return id;
}

/* ---------- helpers ---------- */

/** A task's subtasks, and the comments on it and on them. */
async function related(task: Task): Promise<{ subtasks: Task[]; comments: Comment[] }> {
  const subtasks: Task[] = [];
  let next: string | null | undefined;
  do {
    const page = await ok(client.models.Task.listTaskBySpaceId({ spaceId: task.spaceId }, { limit: 500, nextToken: next }));
    subtasks.push(...page.data.filter((t) => t.parentId === task.id));
    next = page.nextToken;
  } while (next);

  const comments: Comment[] = [];
  for (const taskId of [task.id, ...subtasks.map((s) => s.id)]) {
    let token: string | null | undefined;
    do {
      const page = await ok(client.models.Comment.listCommentByTaskId({ taskId }, { limit: 500, nextToken: token }));
      comments.push(...page.data);
      token = page.nextToken;
    } while (token);
  }
  return { subtasks, comments };
}
