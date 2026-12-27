import { beforeEach, describe, expect, it, vi } from 'vitest';

interface Row {
  id: string;
  members: string[];
  spaceId?: string;
  parentId?: string;
  taskId?: string;
  deletedAt?: string | null;
  deletedBy?: string | null;
}
const { db, state, model } = vi.hoisted(() => {
  const db: Record<string, Map<string, Row>> = { Task: new Map(), Comment: new Map(), Moment: new Map() };
  const state = { failUpdates: false };
  const model = (name: string) => ({
    get: async ({ id }: { id: string }) => ({ data: db[name].get(id) ?? null }),
    update: async (patch: Partial<Row> & { id: string }) => {
      if (state.failUpdates) return { data: null, errors: [{ message: 'Not Authorized' }] };
      db[name].set(patch.id, { ...db[name].get(patch.id)!, ...patch });
      return { data: db[name].get(patch.id) };
    },
    listTaskBySpaceId: async ({ spaceId }: { spaceId: string }) => ({ data: [...db[name].values()].filter((r) => r.spaceId === spaceId) }),
    listCommentByTaskId: async ({ taskId }: { taskId: string }) => ({ data: [...db[name].values()].filter((r) => r.taskId === taskId) }),
  });
  return { db, state, model };
});
vi.mock('aws-amplify', () => ({ Amplify: { configure: () => {} } }));
vi.mock('aws-amplify/data', () => ({ generateClient: () => ({ models: { Task: model('Task'), Comment: model('Comment'), Moment: model('Moment') } }) }));
vi.mock('@aws-amplify/backend/function/runtime', () => ({ getAmplifyDataClientConfig: async () => ({}) }));
vi.mock('$amplify/env/trash', () => ({ env: {} }));

/** The exact shape Amplify's function resolver sends: no `info`. */
const event = (fieldName: string, kind: string, id: string, who = 'me', groups: string[] = []) => ({
  typeName: 'Mutation',
  fieldName,
  arguments: { kind, id, email: `${who}@example.com` },
  identity: { sub: who, username: who, groups },
  source: null,
  request: {},
  prev: null,
});
const { handler } = await import('../../amplify/functions/trash/handler');

beforeEach(() => {
  state.failUpdates = false;
  const members = ['me::me'];
  db.Task = new Map([
    ['t', { id: 't', spaceId: 's', members }],
    ['sub', { id: 'sub', spaceId: 's', parentId: 't', members }],
    ['other', { id: 'other', spaceId: 's', members }],
  ]);
  db.Comment = new Map([['c', { id: 'c', taskId: 'sub', members }]]);
  db.Moment = new Map([['m', { id: 'm', members }]]);
});
const gone = (name: string, id: string) => !!db[name].get(id)!.deletedAt;

describe('trash function', () => {
  it('deletes just a subtask (and its comments)', async () => {
    expect(await handler(event('softDelete', 'task', 'sub'))).toBe('sub');
    expect([gone('Task', 'sub'), gone('Comment', 'c'), gone('Task', 't'), gone('Task', 'other')]).toEqual([true, true, false, false]);
    expect(db.Task.get('sub')!.deletedBy).toBe('me@example.com');
  });
  it('deletes a task with its subtasks, a comment, and a moment', async () => {
    await handler(event('softDelete', 'comment', 'c'));
    await handler(event('softDelete', 'moment', 'm'));
    await handler(event('softDelete', 'task', 't'));
    expect([gone('Task', 't'), gone('Task', 'sub'), gone('Task', 'other'), gone('Comment', 'c'), gone('Moment', 'm')]).toEqual([true, true, false, true, true]);
  });
  it('lets only admins restore', async () => {
    await handler(event('softDelete', 'task', 't'));
    await expect(handler(event('restore', 'task', 't'))).rejects.toThrow('Only admins');
    await handler(event('restore', 'task', 't', 'boss', ['admins']));
    expect([gone('Task', 't'), gone('Task', 'sub'), gone('Comment', 'c')]).toEqual([false, false, false]);
  });
  it('refuses people outside the family', async () => {
    await expect(handler(event('softDelete', 'task', 't', 'stranger'))).rejects.toThrow('Task not found');
    expect(gone('Task', 't')).toBe(false);
  });
  it('reports a failure instead of pretending it worked', async () => {
    state.failUpdates = true;
    await expect(handler(event('softDelete', 'task', 'sub'))).rejects.toThrow('Not Authorized');
  });
});
