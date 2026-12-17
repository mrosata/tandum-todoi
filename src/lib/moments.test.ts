import { describe, expect, it } from 'vitest';
import { byYear, comingUp, inDays, knownPeople, matchesSearch, nextOccurrence, resolvePerson, uniquePeople, type MomentLike } from './moments';

// Wednesday 2026-12-16, 21:47 local
const NOW = new Date(2026, 11, 16, 21, 47);
const space = {
  memberEmails: ['jess@example.com', 'sam@example.com'],
  profiles: JSON.stringify({ 'jess@example.com': { name: 'Jess' }, 'sam@example.com': { name: 'Sam' } }),
};
const m = (p: Partial<MomentLike>): MomentLike => ({ title: 'x', date: '2026-01-01', kind: 'note', ...p });

describe('yearly moments', () => {
  const yearly = (date: string) => nextOccurrence(m({ date, repeats: 'yearly' }), NOW);
  it('counts years to the next one, including today and into next year', () => {
    expect(yearly('2020-12-24')).toEqual({ date: '2026-12-24', years: 6 });
    expect(yearly('2020-12-16')).toEqual({ date: '2026-12-16', years: 6 });
    expect(yearly('2020-12-15')).toEqual({ date: '2027-12-15', years: 7 });
    expect(yearly('2026-03-01')).toEqual({ date: '2027-03-01', years: 1 });
  });
  it('keeps the first date when it is still ahead', () => {
    expect(yearly('2027-06-01')).toEqual({ date: '2027-06-01', years: 0 });
  });
  it('puts Feb 29 on Feb 28 in other years, and on the 29th in leap years', () => {
    expect(yearly('2024-02-29')?.date).toBe('2027-02-28');
    expect(nextOccurrence(m({ date: '2024-02-29', repeats: 'yearly' }), new Date(2028, 1, 1))?.date).toBe('2028-02-29');
  });
  it('gives nothing for a one-off that has passed', () => {
    expect(nextOccurrence(m({ date: '2026-12-15' }), NOW)).toBeNull();
  });
});

describe('coming up', () => {
  it('lists the next few weeks, soonest first, across new year', () => {
    const list = comingUp(
      [
        m({ title: 'anniversary', date: '2018-01-10', repeats: 'yearly' }),
        m({ title: 'birthday', date: '2020-12-24', repeats: 'yearly' }),
        m({ title: 'far', date: '2020-06-01', repeats: 'yearly' }),
        m({ title: 'logged today', date: '2026-12-16' }),
        m({ title: 'recital', date: '2026-12-20' }),
      ],
      NOW,
    );
    expect(list.map((u) => [u.moment.title, u.years])).toEqual([['recital', 0], ['birthday', 6], ['anniversary', 9]]);
  });
  it('words the wait', () => {
    expect([inDays('2026-12-16', NOW), inDays('2026-12-17', NOW), inDays('2026-12-24', NOW)]).toEqual(['Today', 'Tomorrow', 'In 8 days']);
  });
});

describe('people on moments', () => {
  it('reuses known people whatever the case, and members by name', () => {
    const known = knownPeople(space, [m({ people: ['Enzo', 'Biscuit'] }), m({ people: ['Enzo', 'sam@example.com'] })]);
    expect(known).toEqual(['jess@example.com', 'sam@example.com', 'Biscuit', 'Enzo']);
    expect(resolvePerson(space, ' enzo ', known)).toBe('Enzo');
    expect(resolvePerson(space, 'jess', known)).toBe('jess@example.com');
    expect(resolvePerson(space, 'Grandma  Rose', known)).toBe('Grandma Rose');
    expect(uniquePeople(['Enzo', 'ENZO', '', null])).toEqual(['Enzo']);
  });
});

describe('searching moments', () => {
  const tooth = m({
    title: 'Lost first tooth', date: '2026-03-04', kind: 'milestone', people: ['Enzo', 'jess@example.com'], tags: ['teeth'], details: 'At breakfast',
  });
  it('needs every word, from any field', () => {
    for (const q of ['', 'TOOTH', 'enzo tooth', 'jess', '#teeth', 'breakfast', 'milestone enzo', 'march 2026', '2026-03']) {
      expect(matchesSearch(tooth, q, space), q).toBe(true);
    }
    expect(matchesSearch(tooth, 'enzo april', space)).toBe(false);
    expect(matchesSearch(tooth, 'sam', space)).toBe(false);
  });
});

describe('moments by year', () => {
  it('groups newest first', () => {
    const g = byYear([m({ date: '2025-05-01' }), m({ date: '2026-02-01' }), m({ date: '2026-11-01' })]);
    expect(g.map((y) => [y.year, y.items.map((i) => i.date)])).toEqual([['2026', ['2026-11-01', '2026-02-01']], ['2025', ['2025-05-01']]]);
  });
});
