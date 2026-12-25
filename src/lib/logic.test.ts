import { describe, expect, it } from 'vitest';
import { quickParse } from './quickParse';
import { localScore } from './priority';
import { ageLabel, defaultDue, lingeringDays, resolveDue } from './due';
import { findTags } from './tags';
import { isUnread } from './seen';
import type { Comment, Task } from './data';
import { undoPatch } from './bulk';
import { htmlToText, toEditorHtml } from './richtext';
import { schedule, subtract, type WorkSettings } from './scheduler';
import { applySharedDue, buildPrompt, extractJson } from '../../amplify/functions/ai/prompts';

// Saturday 2026-12-05, 10:07 local
const NOW = new Date(2026, 11, 5, 10, 7);

describe('quickParse', () => {
  it('pulls priority, date and duration', () => {
    expect(quickParse('Call plumber tomorrow p1 30m', NOW)).toEqual({
      title: 'Call plumber',
      due: '2026-12-06',
      priority: 1,
      durationMin: 30,
    });
  });
  it('handles weekdays and hours', () => {
    const r = quickParse('Renew registration by friday 1.5h', NOW);
    expect(r).toMatchObject({ title: 'Renew registration', due: '2026-12-11', durationMin: 90 });
  });
  it('handles a same-weekday as next week', () => {
    expect(quickParse('groceries sat', NOW).due).toBe('2026-12-12');
  });
  it('leaves plain text alone', () => {
    expect(quickParse('Wedding gift for Sam', NOW)).toEqual({ title: 'Wedding gift for Sam' });
  });
});

describe('due-date defaults', () => {
  it('reads someday / nodate / no date as "no due date"', () => {
    expect(quickParse('buy batteries someday', NOW)).toEqual({ title: 'buy batteries', someday: true });
    expect(quickParse('fix shelf nodate', NOW).someday).toBe(true);
    expect(quickParse('fix shelf no date #home', NOW)).toMatchObject({ title: 'fix shelf', someday: true, tags: ['home'] });
  });
  it('a typed date wins over someday', () => {
    expect(quickParse('call mom tomorrow someday', NOW)).toMatchObject({ due: '2026-12-06' });
  });
  it('gives undated new tasks a due date a week out', () => {
    expect(defaultDue(NOW)).toBe('2026-12-12');
    expect(resolveDue(undefined, false, NOW)).toBe('2026-12-12');
    expect(resolveDue('2026-12-08', false, NOW)).toBe('2026-12-08');
    expect(resolveDue(undefined, true, NOW)).toBeUndefined();
  });
});

describe('lingering', () => {
  const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
  it('flags open, undated tasks after two weeks', () => {
    expect(lingeringDays({ createdAt: daysAgo(13) }, NOW)).toBeNull();
    expect(lingeringDays({ createdAt: daysAgo(14) }, NOW)).toBe(14);
  });
  it('ignores dated or finished tasks', () => {
    expect(lingeringDays({ createdAt: daysAgo(40), due: '2026-12-20' }, NOW)).toBeNull();
    expect(lingeringDays({ createdAt: daysAgo(40), done: true }, NOW)).toBeNull();
  });
  it('labels ages briefly', () => {
    expect(ageLabel(16)).toBe('16d');
    expect(ageLabel(23)).toBe('3w');
    expect(ageLabel(75)).toBe('2mo');
  });
});

describe('localScore', () => {
  it('ranks overdue p1 above undated p4', () => {
    expect(localScore({ priority: 1, due: '2026-12-01' }, NOW)).toBeGreaterThan(
      localScore({ priority: 4 }, NOW),
    );
  });
});

const WORK: WorkSettings = {
  startHour: 9,
  endHour: 17,
  workDays: [1, 2, 3, 4, 5],
  horizonDays: 7,
  defaultDurationMin: 30,
  bufferMin: 0,
};

describe('scheduler', () => {
  it('subtracts busy time', () => {
    expect(subtract([{ start: 0, end: 100 * 60_000 }], [{ start: 30 * 60_000, end: 60 * 60_000 }])).toEqual([
      { start: 0, end: 30 * 60_000 },
      { start: 60 * 60_000, end: 100 * 60_000 },
    ]);
  });

  it('skips weekends, avoids busy blocks, and orders by score', () => {
    const mon9 = new Date(2026, 11, 7, 9, 0).getTime();
    const busy = [{ start: mon9, end: mon9 + 60 * 60_000 }]; // Mon 9-10 busy
    const r = schedule(
      [
        { id: 'a', title: 'low', score: 10, durationMin: 30 },
        { id: 'b', title: 'high', score: 90, durationMin: 60 },
      ],
      busy,
      WORK,
      NOW,
    );
    expect(r.unplaced).toEqual([]);
    const b = r.proposals.find((p) => p.taskId === 'b')!;
    const a = r.proposals.find((p) => p.taskId === 'a')!;
    expect(new Date(b.start)).toEqual(new Date(2026, 11, 7, 10, 0));
    expect(new Date(a.start)).toEqual(new Date(2026, 11, 7, 11, 0));
  });

  it('flags tasks that cannot fit before their due date', () => {
    const r = schedule([{ id: 'x', title: 'due today', score: 50, due: '2026-12-05' }], [], WORK, NOW);
    expect(r.proposals[0].late).toBe(true);
  });
});

describe('ai prompts', () => {
  it('builds a parse prompt with the date', () => {
    const p = buildPrompt('parse', JSON.stringify({ text: 'buy milk', today: '2026-12-05', weekday: 'Saturday' }));
    expect(p.system).toContain('2026-12-05');
    expect(p.smart).toBe(false);
  });
  it('rejects unknown modes', () => {
    expect(() => buildPrompt('hack', '{}')).toThrow();
  });
  it('extracts JSON wrapped in fences and prose', () => {
    expect(extractJson('Sure!\n```json\n{"tasks":[{"title":"x"}]}\n```')).toEqual({ tasks: [{ title: 'x' }] });
  });
});

describe('shared due date for a parsed list', () => {
  it('covers every task without its own date', () => {
    const r = applySharedDue({
      sharedDue: '2026-12-24',
      tasks: [{ title: 'Water the plants' }, { title: 'Call Mom', due: '2026-12-26' }, { title: 'Buy batteries', someday: true }, { title: 'Pack', due: null }],
    });
    expect(r).toEqual({
      tasks: [
        { title: 'Water the plants', due: '2026-12-24' },
        { title: 'Call Mom', due: '2026-12-26' },
        { title: 'Buy batteries', someday: true },
        { title: 'Pack', due: '2026-12-24' },
      ],
    });
  });
  it('leaves tasks undated when there is no usable shared date', () => {
    for (const sharedDue of [null, 'null', 'tonight', undefined]) {
      expect(applySharedDue({ sharedDue, tasks: [{ title: 'x' }] })).toEqual({ tasks: [{ title: 'x' }] });
    }
  });
});

describe('bulk edit', () => {
  const t = { id: '1', title: 'x', due: '2026-12-30', priority: 2 } as Task;
  it('remembers the old values of the fields being changed', () => {
    expect(undoPatch(t, { due: '2026-12-25' })).toEqual({ due: '2026-12-30' });
    expect(undoPatch(t, { assignee: 'a@b.c' })).toEqual({ assignee: null });
  });
  it('skips tasks that already match', () => {
    expect(undoPatch(t, { due: '2026-12-30' })).toBeNull();
    expect(undoPatch(t, { assignee: null })).toBeNull();
    expect(undoPatch({ ...t, done: true } as Task, { done: true, doneAt: 'later' })).toBeNull();
  });
});

describe('tags and priority words', () => {
  it('pulls #hashtags out of the title', () => {
    expect(quickParse('Buy paint #home #Weekend-Project tomorrow', NOW)).toEqual({
      title: 'Buy paint',
      tags: ['home', 'weekend-project'],
      due: '2026-12-06',
    });
  });
  it('ignores # in the middle of words and numbers like #1', () => {
    expect(quickParse('Fix C# build for issue #12', NOW)).toEqual({ title: 'Fix C# build for issue #12' });
  });
  it('accepts !high / !low', () => {
    expect(quickParse('Taxes !high', NOW)).toMatchObject({ title: 'Taxes', priority: 1 });
    expect(quickParse('Clean garage !low', NOW)).toMatchObject({ title: 'Clean garage', priority: 3 });
  });
  it('treats missing priority as medium', () => {
    expect(localScore({}, NOW)).toBe(localScore({ priority: 2 }, NOW));
  });
});

describe('notes text', () => {
  it('converts plain text to paragraphs and back', () => {
    const html = toEditorHtml('line one\n<b>two</b>');
    expect(html).toBe('<p>line one</p><p>&lt;b&gt;two&lt;/b&gt;</p>');
    expect(htmlToText(html)).toBe('line one\n<b>two</b>');
  });
  it('flattens lists', () => {
    expect(htmlToText('<ul><li><p>milk</p></li><li><p>eggs #food</p></li></ul>')).toBe('• milk\n• eggs #food');
    expect(findTags(htmlToText('<p>see #Vet and #vet</p>'))).toEqual(['vet']);
  });
});

describe('unread comments', () => {
  const c = (author: string, at: string) =>
    ({ id: at, spaceId: 's', taskId: 't', body: 'hi', authorEmail: author, createdAt: at }) as Comment;
  const seen = { feed: { s: '2026-12-06T10:00:00Z' }, tasks: { t: '2026-12-06T11:00:00Z' } };
  it('only counts other people’s comments after both the feed and the task were seen', () => {
    expect(isUnread(c('jess@x.com', '2026-12-06T12:00:00Z'), seen, 'me@x.com')).toBe(true);
    expect(isUnread(c('jess@x.com', '2026-12-06T10:30:00Z'), seen, 'me@x.com')).toBe(false);
    expect(isUnread(c('me@x.com', '2026-12-06T12:00:00Z'), seen, 'me@x.com')).toBe(false);
  });
});

describe('push setup', () => {
  it('uses the same public VAPID key in the app and the notify function', async () => {
    const app = await import('./push');
    const fn = await import('../../amplify/functions/notify/resource');
    expect(app.VAPID_PUBLIC_KEY).toBe(fn.VAPID_PUBLIC_KEY);
  });
  it('builds a short notification from a comment', async () => {
    const { buildPayload } = await import('../../amplify/functions/notify/payload');
    expect(buildPayload({ taskId: 'abc', spaceId: 's1', body: 'Booked\n it!', authorEmail: 'jess@x.com' }, 'Plan party')).toEqual({
      title: 'Jess on “Plan party”',
      body: 'Booked it!',
      tag: 'task-abc',
      url: '/?task=abc&space=s1',
      taskId: 'abc',
      spaceId: 's1',
    });
    expect(buildPayload({ taskId: 'abc', body: 'hi', authorEmail: 'jess@x.com' }, 'Plan party', true).title).toBe(
      'Jess mentioned you on “Plan party”',
    );
  });
});

describe('mentions', () => {
  const space = {
    memberEmails: ['michael@x.com', 'jess.r@x.com', 'sam@x.com'],
    profiles: JSON.stringify({ 'michael@x.com': { name: 'Michael Rosata' }, 'jess.r@x.com': { name: 'Jess' } }),
  };
  it('names members from profiles, falling back to the email', async () => {
    const { familyMembers } = await import('./people');
    expect(familyMembers(space).map((m) => [m.name, m.handle])).toEqual([
      ['Michael Rosata', 'Michael'],
      ['Jess', 'Jess'],
      ['Sam', 'Sam'],
    ]);
  });
  it('detects a mention being typed and suggests matches', async () => {
    const { familyMembers, matchMembers, mentionQuery } = await import('./people');
    expect(mentionQuery('hey @je')).toEqual({ query: 'je', start: 4 });
    expect(mentionQuery('email me@x.com')).toBeNull();
    expect(matchMembers(familyMembers(space), 'ros').map((m) => m.handle)).toEqual(['Michael']);
  });
  it('finds and splits mentions', async () => {
    const { familyMembers, findMentions, splitMentions } = await import('./people');
    const ms = familyMembers(space);
    expect(findMentions('@Jess can you call? cc @sam', ms)).toEqual(['jess.r@x.com', 'sam@x.com']);
    expect(findMentions('@Jessica', ms)).toEqual([]);
    expect(splitMentions('ok @jess thanks', ms).map((p) => p.text)).toEqual(['ok ', '@Jess', ' thanks']);
  });
});

describe('environments', () => {
  it('derives each environment’s sign-in URLs from config', async () => {
    const { appUrls, defaultUrl } = await import('../../config/environments');
    expect(defaultUrl('d123', 'feature/new-thing')).toBe('https://feature-new-thing.d123.amplifyapp.com/');
    expect(appUrls('diiq2fksfv83c', 'main')).toEqual([
      'http://localhost:5173/',
      'https://main.diiq2fksfv83c.amplifyapp.com/',
      'https://tandem.rosata-panchanan.com/',
    ]);
    expect(appUrls('diiq2fksfv83c', 'staging')).toEqual(['http://localhost:5173/', 'https://staging.diiq2fksfv83c.amplifyapp.com/']);
    expect(appUrls(undefined, undefined)).toEqual(['http://localhost:5173/']);
  });
});

describe('admins and soft deletes', () => {
  it('reads the admin list from the secret, case-insensitively', async () => {
    const { isAdminEmail, parseAdminEmails } = await import('../../amplify/functions/shared/admins');
    const admins = parseAdminEmails(' Michael@Example.com, jess@example.com ,,');
    expect(admins).toEqual(['michael@example.com', 'jess@example.com']);
    expect(isAdminEmail('MICHAEL@example.com', admins)).toBe(true);
    expect(isAdminEmail('someone@example.com', admins)).toBe(false);
    expect(isAdminEmail(undefined, admins)).toBe(false);
    expect(parseAdminEmails(undefined)).toEqual([]);
    expect(parseAdminEmails('["A@x.com", "b@y.com"]')).toEqual(['a@x.com', 'b@y.com']);
    expect(parseAdminEmails("'a@x.com';\nb@y.com")).toEqual(['a@x.com', 'b@y.com']);
  });
  it('keeps the app and the backend on the same admin group name', async () => {
    const app = await import('./admin');
    const fn = await import('../../amplify/functions/shared/admins');
    expect(app.ADMIN_GROUP).toBe(fn.ADMIN_GROUP);
  });
  it('trashes only what is not already deleted, and restores only what went with it', async () => {
    const { toRestore, toTrash } = await import('../../amplify/functions/trash/plan');
    const rows = [
      { id: 'a' },
      { id: 'b', deletedAt: '2026-12-01T10:00:00.000Z' },
      { id: 'c', deletedAt: null },
    ];
    expect(toTrash(rows).map((r) => r.id)).toEqual(['a', 'c']);
    const later = '2026-12-07T10:00:00.000Z';
    const after = [{ id: 'a', deletedAt: later }, rows[1], { id: 'c', deletedAt: later }];
    expect(toRestore(later, after).map((r) => r.id)).toEqual(['a', 'c']);
  });
  it('matches members saved as "<sub>::<username>" or as the bare username', async () => {
    const { isMember } = await import('../../amplify/functions/trash/plan');
    const me = 'abc-123::google_117';
    expect(isMember(['google_117'], me)).toBe(true);
    expect(isMember(['abc-123::google_117'], me)).toBe(true);
    expect(isMember(['google_999', null], me)).toBe(false);
  });
  it('finds your families by account ID or by email', async () => {
    const { belongsTo } = await import('./data');
    const me = 'abc-123::google_117';
    expect(belongsTo({ members: ['google_117'], memberEmails: [] }, me, 'm@x.com')).toBe(true);
    expect(belongsTo({ members: ['someone-else'], memberEmails: ['m@x.com'] }, me, 'm@x.com')).toBe(true);
    expect(belongsTo({ members: ['someone-else'], memberEmails: ['p@x.com'] }, me, 'm@x.com')).toBe(false);
    expect(belongsTo({ members: ['someone-else'], memberEmails: ['m@x.com'] }, me, '')).toBe(false);
  });
  it('lets members and admins change a row, and nobody else', async () => {
    const { canChange } = await import('../../amplify/functions/trash/plan');
    expect(canChange(['u1::x', 'u2::y'], 'u1::x', false)).toBe(true);
    expect(canChange(['u2::y'], 'u1::x', false)).toBe(false);
    expect(canChange(['u2::y'], 'u1::x', true)).toBe(true);
    expect(canChange(null, 'u1::x', false)).toBe(false);
  });
});

describe('scheduling conflicts', () => {
  const h = (n: number) => Date.UTC(2026, 11, 9, n);
  const block = (id: string, a: number, b: number) => ({ id, title: id, start: h(a), end: h(b) });
  it('treats back-to-back as fine and any overlap as a clash', async () => {
    const { overlaps } = await import('./conflicts');
    expect(overlaps(block('a', 9, 10), block('b', 10, 11))).toBe(false);
    expect(overlaps(block('a', 9, 11), block('b', 10, 12))).toBe(true);
    expect(overlaps(block('a', 9, 12), block('b', 10, 11))).toBe(true);
  });
  it('finds clashes with calendar events and with other tasks', async () => {
    const { findConflicts } = await import('./conflicts');
    const tasks = [block('t1', 9, 10), block('t2', 9.5 as number, 11), block('t3', 13, 14)];
    const events = [block('dentist', 10, 12)];
    const c = findConflicts(tasks, events);
    expect(c.get('t1')?.map((x) => x.id)).toEqual(['t2']);
    expect(c.get('t2')?.map((x) => x.id)).toEqual(['dentist', 't1']);
    expect(c.has('t3')).toBe(false);
  });
});

describe('moving a task to another family', () => {
  it('moves subtasks and comments too, with the new members, task last', async () => {
    const { planMove } = await import('./move');
    const target = { id: 'fam-b', members: ['u1', 'u3'], memberEmails: ['a@x.com', 'c@x.com'] };
    const plan = planMove({ id: 't', assignee: 'a@x.com' }, [{ id: 's1', assignee: 'b@x.com' }, { id: 's2' }], [{ id: 'c1' }], target);
    expect(plan.tasks.map((t) => t.id)).toEqual(['s1', 's2', 't']);
    expect(plan.tasks.every((t) => t.spaceId === 'fam-b' && t.members.join() === 'u1,u3')).toBe(true);
    expect(plan.comments).toEqual([{ id: 'c1', spaceId: 'fam-b', members: ['u1', 'u3'] }]);
  });
  it('unassigns people who are not in the new family, and keeps those who are', async () => {
    const { planMove } = await import('./move');
    const target = { id: 'fam-b', members: ['u1'], memberEmails: ['a@x.com'] };
    const plan = planMove({ id: 't', assignee: 'a@x.com' }, [{ id: 's1', assignee: 'b@x.com' }], [], target);
    expect(plan.tasks.find((t) => t.id === 't')).not.toHaveProperty('assignee');
    expect(plan.tasks.find((t) => t.id === 's1')?.assignee).toBeNull();
    expect(plan.unassigned).toEqual(['b@x.com']);
  });
});
