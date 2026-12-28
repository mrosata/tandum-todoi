import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CALLBACK_URLS, handleHttp, type Config, type Request } from '../../amplify/functions/connector/http';
import { nowIn } from '../../amplify/functions/connector/tools';

const config: Config = { clientId: 'cid', signInUrl: 'https://signin.test', graphqlUrl: 'https://api.test/graphql', appUrl: 'https://app.test/' };
const ME = 's1::u1';
const verify = async (token: string) => {
  if (token !== 'good') throw new Error('bad token');
  return { sub: 's1', username: 'u1', token };
};
const http = (path: string, o: Partial<Request> = {}) => {
  const [p, q] = path.split('?');
  return handleHttp({ method: 'GET', origin: 'https://c.test', path: p, query: new URLSearchParams(q), headers: {}, body: '', ...o }, config, verify);
};

describe('connector sign-in', () => {
  it('points Claude to sign-in when there is no valid token', async () => {
    for (const authorization of [undefined, 'Bearer nope']) {
      const r = await http('/mcp', { method: 'POST', headers: { authorization }, body: '{}' });
      expect(r.status).toBe(401);
      expect(r.headers['www-authenticate']).toContain('resource_metadata="https://c.test/.well-known/oauth-protected-resource"');
    }
    expect(JSON.parse((await http('/.well-known/oauth-protected-resource')).body).resource).toBe('https://c.test/mcp');
  });
  it('sends people to Cognito without the resource parameter, and only back to Claude', async () => {
    const q = (redirect: string) =>
      `/authorize?client_id=cid&response_type=code&code_challenge=abc&code_challenge_method=S256&state=s&scope=aws.cognito.signin.user.admin&resource=x&redirect_uri=${encodeURIComponent(redirect)}`;
    const to = new URL((await http(q(CALLBACK_URLS[0]))).headers.location);
    expect(to.origin).toBe('https://signin.test');
    expect(to.searchParams.has('resource')).toBe(false);
    expect(to.searchParams.get('scope')).toBe('openid email');
    for (const bad of ['https://evil.test/', `${CALLBACK_URLS[0]}/x`, 'https://claude.ai.evil.test/api/mcp/auth_callback']) {
      const r = await http(q(bad));
      expect(r.status).toBe(400);
      expect(r.headers.location).toBeUndefined();
    }
    expect((await http('/register', { method: 'POST', body: '{"redirect_uris":["https://evil.test/"]}' })).status).toBe(400);
  });
});

describe('connector tools', () => {
  let sent: { query: string; variables: Record<string, unknown> }[];
  const spaces = [
    { id: 'f1', name: 'Home', members: [ME], memberEmails: ['me@x.com'] },
    { id: 'f2', name: 'Not mine', members: ['x::x'], memberEmails: [] }, // an admin can read this one
  ];
  const task = (o: object) => ({ spaceId: 'f1', members: [ME], done: false, createdAt: '2026-12-01T00:00:00Z', ...o });
  const rows = [
    task({ id: 'a', title: 'Later', due: '2027-06-01' }),
    task({ id: 'b', title: 'Overdue', due: '2026-01-01' }),
    task({ id: 'c', title: 'Trashed', deletedAt: 'x' }),
    task({ id: 'x', title: 'Not mine', spaceId: 'f2', members: ['x::x'] }),
  ];
  beforeEach(() => {
    sent = [];
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      const r = JSON.parse(init.body) as (typeof sent)[number];
      sent.push(r);
      const v = r.variables as { spaceId?: string; id?: string; input?: object };
      const data = r.query.includes('listSpaces')
        ? { listSpaces: { items: spaces } }
        : r.query.includes('listTaskBySpaceId')
          ? { listTaskBySpaceId: { items: rows.filter((t) => t.spaceId === v.spaceId) } }
          : r.query.includes('getTask')
            ? { getTask: rows.find((t) => (t as { id?: string }).id === v.id) ?? null }
            : r.query.includes('createTask')
              ? { createTask: { id: 'new', ...v.input } }
              : { updateTask: { id: 'a', title: 'Later', ...v.input } };
      return new Response(JSON.stringify({ data }));
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const call = async (name: string, args: object = {}) => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
    const r = await http('/mcp', { method: 'POST', headers: { authorization: 'Bearer good' }, body });
    return JSON.parse(r.body).result;
  };

  it("lists only the person's own open tasks, most urgent first", async () => {
    const { structuredContent: r } = await call('list_tasks');
    expect(r.tasks.map((t: { title: string }) => t.title)).toEqual(['Overdue', 'Later']);
    expect(r.families).toEqual([{ id: 'f1', name: 'Home' }]);
  });
  it('adds a task with the family members copied onto it', async () => {
    const r = await call('add_task', { title: 'Milk', no_due_date: true });
    expect(r.structuredContent.task).toMatchObject({ title: 'Milk', due: null, priority: 'medium' });
    expect(sent.at(-1)!.variables.input).toMatchObject({ spaceId: 'f1', members: [ME], done: false });
    expect((await call('add_task', { title: 'Milk', family_id: 'f2' })).isError).toBe(true);
    expect((await call('add_task', { title: 'Milk', due: '2026-02-31' })).isError).toBe(true);
  });
  it("won't touch another family's or a deleted task", async () => {
    for (const task_id of ['x', 'c', 'missing']) expect((await call('complete_task', { task_id })).isError).toBe(true);
    expect(sent.some((s) => s.query.includes('mutation'))).toBe(false);
    expect((await call('complete_task', { task_id: 'a' })).structuredContent.task.done).toBe(true);
  });
  it('works out today in the given time zone', () => {
    const late = new Date('2026-12-28T20:00:00Z'); // already the 29th in India
    expect(nowIn('Asia/Kolkata', late).getDate()).toBe(29);
    expect(nowIn('America/New_York', late).getDate()).toBe(28);
    expect(() => nowIn('Mars/Base')).toThrow('Unknown time zone');
  });
});
