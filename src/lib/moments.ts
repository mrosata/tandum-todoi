import { addDays, fromIsoDate, isoDate, startOfDay, daysUntil } from './dates';
import { memberName, familyMembers } from './people';

/** Pure helpers for the Moments tab: kinds, people, search, and when yearly moments come round. */

export type MomentKind = 'milestone' | 'achievement' | 'note';

export const KINDS: { id: MomentKind; label: string }[] = [
  { id: 'milestone', label: 'Milestone' },
  { id: 'achievement', label: 'Achievement' },
  { id: 'note', label: 'Note' },
];

export interface MomentLike {
  title: string;
  date: string;
  kind: string;
  repeats?: string | null;
  details?: string | null;
  people?: (string | null)[] | null;
  tags?: (string | null)[] | null;
}

type SpaceLike = Parameters<typeof memberName>[0];

export function kindLabel(kind: string): string {
  return KINDS.find((k) => k.id === kind)?.label ?? 'Note';
}

export function longDate(date: string): string {
  return fromIsoDate(date).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
}

/* ---------- people ---------- */

/** People are stored as a member's email, or as a plain name for anyone without an account. */
export function personName(space: SpaceLike, person: string): string {
  return person.includes('@') ? memberName(space, person) : person;
}

const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' }) === 0;

export function uniquePeople(people: (string | null | undefined)[]): string[] {
  const out: string[] = [];
  for (const p of people) {
    const name = p?.trim();
    if (name && !out.some((x) => same(x, name))) out.push(name);
  }
  return out;
}

/** Everyone to offer: family members first, then names already used on moments, alphabetically. */
export function knownPeople(space: SpaceLike, moments: MomentLike[]): string[] {
  const members = familyMembers(space).map((m) => m.email);
  const used = uniquePeople(moments.flatMap((m) => m.people ?? [])).sort((a, b) =>
    personName(space, a).localeCompare(personName(space, b)),
  );
  return uniquePeople([...members, ...used]);
}

/** Turns typed text into a person, reusing a known one ("enzo" → "Enzo", "Jess" → her account). */
export function resolvePerson(space: SpaceLike, raw: string, known: string[]): string {
  const name = raw.trim().replace(/\s+/g, ' ').slice(0, 60);
  return known.find((p) => same(p, name) || same(personName(space, p), name)) ?? name;
}

/* ---------- search ---------- */

/** Every word must appear somewhere: title, details, kind, people, #tags or the written-out date. */
export function matchesSearch(m: MomentLike, query: string, space: SpaceLike): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = [
    m.title,
    m.details ?? '',
    kindLabel(m.kind),
    ...(m.people ?? []).map((p) => (p ? personName(space, p) : '')),
    ...(m.tags ?? []).map((t) => `#${t}`),
    longDate(m.date),
    m.date,
  ]
    .join('\n')
    .toLowerCase();
  return words.every((w) => text.includes(w));
}

/* ---------- dates ---------- */

/**
 * The next time a moment comes round, today included: every year for yearly ones (Feb 29 falls on
 * Feb 28 in other years), or its own date for a one-off. Null once a one-off has passed.
 * `years` is how many years it will have been, 0 for the first time.
 */
export function nextOccurrence(m: MomentLike, now = new Date()): { date: string; years: number } | null {
  const today = isoDate(startOfDay(now));
  if (m.date >= today) return { date: m.date, years: 0 };
  if (m.repeats !== 'yearly') return null;
  const [y, mo, d] = m.date.split('-').map(Number);
  const inYear = (year: number) => {
    const lastDay = new Date(year, mo, 0).getDate();
    return isoDate(new Date(year, mo - 1, Math.min(d, lastDay)));
  };
  const thisYear = now.getFullYear();
  const date = inYear(thisYear) >= today ? inYear(thisYear) : inYear(thisYear + 1);
  return { date, years: Number(date.slice(0, 4)) - y };
}

export const COMING_UP_DAYS = 45;

export interface Upcoming<T> {
  moment: T;
  date: string;
  years: number;
}

/** Moments in the next few weeks, soonest first. */
export function comingUp<T extends MomentLike>(moments: T[], now = new Date(), days = COMING_UP_DAYS): Upcoming<T>[] {
  const limit = isoDate(addDays(startOfDay(now), days));
  return moments
    .flatMap((moment) => {
      const next = nextOccurrence(moment, now);
      // A one-off dated today has just been logged, not something to look forward to.
      const justLogged = moment.repeats !== 'yearly' && next?.date === isoDate(now);
      return next && next.date <= limit && !justLogged ? [{ moment, ...next }] : [];
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.moment.title.localeCompare(b.moment.title));
}

/** "Today", "Tomorrow", "In 8 days" */
export function inDays(date: string, now = new Date()): string {
  const n = daysUntil(date, now);
  return n <= 0 ? 'Today' : n === 1 ? 'Tomorrow' : `In ${n} days`;
}

/** Newest first, grouped by year. */
export function byYear<T extends MomentLike & { createdAt?: string | null }>(moments: T[]): { year: string; items: T[] }[] {
  const out: { year: string; items: T[] }[] = [];
  const sorted = [...moments].sort(
    (a, b) => b.date.localeCompare(a.date) || (b.createdAt ?? '').localeCompare(a.createdAt ?? ''),
  );
  for (const m of sorted) {
    const year = m.date.slice(0, 4);
    if (out.at(-1)?.year !== year) out.push({ year, items: [] });
    out.at(-1)!.items.push(m);
  }
  return out;
}
