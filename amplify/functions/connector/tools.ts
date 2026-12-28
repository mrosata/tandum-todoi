import { isoDate } from '../../../src/lib/dates';
import { resolveDue } from '../../../src/lib/due';
import { DEFAULT_PRIORITY, localScore, priorityOf } from '../../../src/lib/priority';
import { quickParse } from '../../../src/lib/quickParse';
import type { Config } from './http';

export interface Caller {
  sub: string;
  username: string;
  token: string;
}

/** A problem worth explaining to whoever asked. Anything else is reported without details. */
export class ToolError extends Error {}

type Args = Record<string, unknown>;
interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: object;
  annotations: object;
  run: (args: Args, caller: Caller, config: Config) => Promise<Record<string, unknown>>;
}

interface Family {
  id: string;
  name: string;
  members: string[] | null;
  memberEmails: string[] | null;
}
interface Row {
  id: string;
  spaceId: string;
  parentId?: string | null;
  title: string;
  done?: boolean | null;
  priority?: number | null;
  due?: string | null;
  assignee?: string | null;
  scheduledStart?: string | null;
  createdAt?: string | null;
  deletedAt?: string | null;
  members?: string[] | null;
}

const TASK_FIELDS = 'id spaceId parentId title done priority due assignee scheduledStart createdAt deletedAt members';
/**
 * Every field, for changes: open apps are told about a change with exactly the fields asked for here,
 * so leaving one out would blank it on their screens.
 */
const ROW_ALL = `${TASK_FIELDS} notes tags doneAt durationMin scheduledEnd calendarEventId aiScore aiReason deletedBy updatedAt`;
const PRIORITY_NAMES = ['high', 'medium', 'low', 'very low'];
const MAX_PAGES = 10;

/* ---------- talking to Tandem's API, always as the signed-in person ---------- */

async function gql<T>(query: string, variables: object, caller: Caller, config: Config): Promise<T> {
  const res = await fetch(config.graphqlUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: caller.token },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await res.json()) as { data?: T; errors?: { message: string }[] };
  if (!res.ok || body.errors?.length || !body.data) throw new Error(body.errors?.[0]?.message ?? `HTTP ${res.status}`);
  return body.data;
}

const ownerId = (c: Caller) => `${c.sub}::${c.username}`;

/** The person's own families. Admins can read every family, so this narrows it to the ones they're in. */
async function families(caller: Caller, config: Config): Promise<Family[]> {
  const all: Family[] = [];
  let next: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const { listSpaces }: { listSpaces: { items: (Family | null)[]; nextToken: string | null } } = await gql(
      'query($next: String) { listSpaces(limit: 1000, nextToken: $next) { items { id name members memberEmails } nextToken } }',
      { next },
      caller,
      config,
    );
    all.push(...listSpaces.items.filter((f): f is Family => !!f?.members?.includes(ownerId(caller))));
    next = listSpaces.nextToken;
    if (!next) break;
  }
  return all.sort((a, b) => a.name.localeCompare(b.name));
}

function pickFamily(all: Family[], id: unknown): Family {
  if (!all.length) throw new ToolError('You are not in a family yet. Open Tandem once to set one up.');
  if (id) {
    const f = all.find((x) => x.id === id);
    if (!f) throw new ToolError('That family was not found.');
    return f;
  }
  if (all.length > 1) throw new ToolError(`Say which family_id: ${all.map((f) => `${f.name} (${f.id})`).join(', ')}`);
  return all[0];
}

async function tasksIn(family: Family, caller: Caller, config: Config): Promise<Row[]> {
  const rows: Row[] = [];
  let next: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const { listTaskBySpaceId: r }: { listTaskBySpaceId: { items: (Row | null)[]; nextToken: string | null } } = await gql(
      `query($spaceId: ID!, $next: String) { listTaskBySpaceId(spaceId: $spaceId, limit: 1000, nextToken: $next) { items { ${TASK_FIELDS} } nextToken } }`,
      { spaceId: family.id, next },
      caller,
      config,
    );
    rows.push(...r.items.filter((t): t is Row => !!t && !t.deletedAt));
    next = r.nextToken;
    if (!next) break;
  }
  return rows;
}

const emails = new Map<string, string>();
async function emailOf(caller: Caller, config: Config): Promise<string> {
  const known = emails.get(caller.sub);
  if (known) return known;
  const res = await fetch(new URL('/oauth2/userInfo', config.signInUrl), {
    headers: { authorization: `Bearer ${caller.token}` },
    signal: AbortSignal.timeout(5000),
  });
  const email = res.ok ? ((await res.json()) as { email?: string }).email?.toLowerCase() : undefined;
  if (!email) throw new Error(`userInfo: HTTP ${res.status}`);
  emails.set(caller.sub, email);
  return email;
}

/* ---------- helpers ---------- */

/** The wall-clock time in a time zone, as a Date whose local fields read that time. */
export function nowIn(timeZone: unknown, now = new Date()): Date {
  if (!timeZone) return now;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: String(timeZone), hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
    }).formatToParts(now);
    const n = (type: string) => Number(parts.find((p) => p.type === type)!.value);
    return new Date(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'));
  } catch {
    throw new ToolError(`Unknown time zone: ${String(timeZone)}. Use a name like Asia/Kolkata.`);
  }
}

const summary = (t: Row, family: Family | undefined) => ({
  id: t.id,
  title: t.title,
  done: !!t.done,
  due: t.due ?? null,
  priority: PRIORITY_NAMES[priorityOf(t.priority) - 1],
  assignee: t.assignee || null,
  family: family?.name ?? null,
});

const TIME_ZONE = { type: 'string', description: 'IANA time zone such as Asia/Kolkata, used to work out "today". Defaults to UTC.' };
const FAMILY = { type: 'string', description: 'A family ID from list_tasks.' };

/* ---------- tools ---------- */

export const TOOLS: Tool[] = [
  {
    name: 'list_tasks',
    title: 'List to-dos',
    description:
      "Lists the person's open Tandem to-dos, most urgent first, with their families. Covers all their families unless family_id is given. Subtasks are only counted.",
    inputSchema: {
      type: 'object',
      properties: {
        view: {
          type: 'string',
          enum: ['all', 'today', 'mine'],
          description: 'all: every open task (default). today: due today, overdue, scheduled today or high priority. mine: assigned to the person or to nobody.',
        },
        family_id: FAMILY,
        limit: { type: 'integer', minimum: 1, maximum: 100, description: 'How many to return. Default 50.' },
        time_zone: TIME_ZONE,
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    async run(args, caller, config) {
      const now = nowIn(args.time_zone ?? 'UTC');
      const today = isoDate(now);
      const mine = await families(caller, config);
      const chosen = args.family_id ? [pickFamily(mine, args.family_id)] : mine;
      const email = args.view === 'mine' ? await emailOf(caller, config) : '';
      const rows = (await Promise.all(chosen.map((f) => tasksIn(f, caller, config)))).flat();
      const open = rows
        .filter((t) => !t.parentId && !t.done)
        .filter((t) => {
          if (args.view === 'mine') return !t.assignee || t.assignee === email;
          if (args.view !== 'today') return true;
          const planned = t.scheduledStart && isoDate(nowIn(args.time_zone ?? 'UTC', new Date(t.scheduledStart))) === today;
          return (!!t.due && t.due <= today) || planned || t.priority === 1;
        })
        .sort((a, b) => localScore(b, now) - localScore(a, now));
      const limit = Math.min(100, Math.max(1, Math.floor(Number(args.limit)) || 50));
      return {
        today,
        total: open.length,
        tasks: open.slice(0, limit).map((t) => {
          const subtasks = rows.filter((s) => s.parentId === t.id);
          return {
            ...summary(t, chosen.find((f) => f.id === t.spaceId)),
            subtasks: { done: subtasks.filter((s) => s.done).length, total: subtasks.length },
          };
        }),
        families: mine.map((f) => ({ id: f.id, name: f.name })),
        app_url: config.appUrl,
      };
    },
  },
  {
    name: 'add_task',
    title: 'Add a to-do',
    description:
      'Adds a to-do to Tandem, where everyone in the family sees it. With no due date given it is due in a week, unless no_due_date is true.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', minLength: 1, maxLength: 500 },
        due: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'YYYY-MM-DD' },
        no_due_date: { type: 'boolean', description: 'True for something with no deadline.' },
        priority: { type: 'string', enum: PRIORITY_NAMES, description: 'Default medium.' },
        assignee: { type: 'string', description: "A family member's email. Leave out for anyone." },
        family_id: { ...FAMILY, description: 'Needed only if the person is in more than one family.' },
        shorthand: {
          type: 'boolean',
          description: 'True to read typed shortcuts in the title, as in Tandem itself: "call plumber tmrw !high 30m #home".',
        },
        time_zone: TIME_ZONE,
      },
      required: ['title'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(args, caller, config) {
      const text = String(args.title ?? '').replace(/\s+/g, ' ').trim();
      if (text.length > 500) throw new ToolError('That title is too long (500 characters at most).');
      const now = nowIn(args.time_zone ?? 'UTC');
      const { someday, ...typed } = args.shorthand ? quickParse(text, now) : { title: text, someday: false };
      if (!typed.title) throw new ToolError('A to-do needs a title.');
      const due = args.due === undefined ? undefined : String(args.due);
      if (due !== undefined && (!/^\d{4}-\d{2}-\d{2}$/.test(due) || new Date(`${due}T00:00:00Z`).toJSON()?.slice(0, 10) !== due)) {
        throw new ToolError('due must be a real date, as YYYY-MM-DD.');
      }
      const level = args.priority === undefined ? 0 : PRIORITY_NAMES.indexOf(String(args.priority)) + 1;
      if (args.priority !== undefined && !level) throw new ToolError(`priority must be one of: ${PRIORITY_NAMES.join(', ')}.`);
      const family = pickFamily(await families(caller, config), args.family_id);
      const assignee = args.assignee ? String(args.assignee).trim().toLowerCase() : undefined;
      if (assignee && !family.memberEmails?.includes(assignee)) throw new ToolError(`${assignee} is not in ${family.name}.`);
      const input = {
        priority: DEFAULT_PRIORITY,
        ...typed,
        ...(level ? { priority: level } : {}),
        due: due ?? resolveDue('due' in typed ? typed.due : undefined, !!args.no_due_date || someday, now),
        assignee,
        spaceId: family.id,
        done: false,
        members: family.members,
      };
      const { createTask } = await gql<{ createTask: Row }>(
        `mutation($input: CreateTaskInput!) { createTask(input: $input) { ${ROW_ALL} } }`,
        { input },
        caller,
        config,
      );
      return { task: summary(createTask, family) };
    },
  },
  {
    name: 'complete_task',
    title: 'Check off a to-do',
    description: 'Marks a Tandem to-do as done, or as not done again with done: false.',
    inputSchema: {
      type: 'object',
      properties: {
        task_id: { type: 'string', description: 'An id from list_tasks.' },
        done: { type: 'boolean', description: 'Default true.' },
      },
      required: ['task_id'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async run(args, caller, config) {
      const id = String(args.task_id ?? '');
      const { getTask } = await gql<{ getTask: Row | null }>(`query($id: ID!) { getTask(id: $id) { ${TASK_FIELDS} } }`, { id }, caller, config);
      // Checked here too, so an admin can't change another family's task by its ID.
      if (!getTask || getTask.deletedAt || !getTask.members?.includes(ownerId(caller))) throw new ToolError('That to-do was not found.');
      const done = args.done !== false;
      if (!!getTask.done === done) return { task: summary(getTask, undefined) };
      const { updateTask } = await gql<{ updateTask: Row }>(
        `mutation($input: UpdateTaskInput!) { updateTask(input: $input) { ${ROW_ALL} } }`,
        { input: { id, done, doneAt: done ? new Date().toISOString() : null } },
        caller,
        config,
      );
      return { task: summary(updateTask, undefined) };
    },
  },
];
