import { displayName } from './data';

export interface Profile {
  name?: string;
}

export interface Member {
  email: string;
  name: string;
  /** What follows "@" in a mention, e.g. "Jess". Unique within the family. */
  handle: string;
}

interface HasProfiles {
  memberEmails?: (string | null)[] | null;
  profiles?: unknown;
}

export function parseProfiles(space: HasProfiles | null | undefined): Record<string, Profile> {
  const raw = space?.profiles;
  if (!raw) return {};
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return v && typeof v === 'object' ? (v as Record<string, Profile>) : {};
  } catch {
    return {};
  }
}

export function memberName(space: HasProfiles | null | undefined, email: string | null | undefined): string {
  const e = (email ?? '').toLowerCase();
  const name = parseProfiles(space)[e]?.name?.trim();
  return name || displayName(e);
}

const handleOf = (name: string) => name.split(/\s+/)[0].replace(/[^\p{L}\p{N}._-]/gu, '') || 'member';

/** Everyone in the family, with unique @handles (first name, or full name squashed if two share one). */
export function familyMembers(space: HasProfiles | null | undefined): Member[] {
  const emails = (space?.memberEmails ?? []).filter((e): e is string => !!e).map((e) => e.toLowerCase());
  const list = emails.map((email) => ({ email, name: memberName(space, email) }));
  const firstCounts = new Map<string, number>();
  for (const m of list) firstCounts.set(handleOf(m.name).toLowerCase(), (firstCounts.get(handleOf(m.name).toLowerCase()) ?? 0) + 1);
  return list.map((m) => {
    const first = handleOf(m.name);
    const handle = (firstCounts.get(first.toLowerCase()) ?? 0) > 1 ? m.name.replace(/[^\p{L}\p{N}._-]/gu, '') : first;
    return { ...m, handle };
  });
}

/** The partial "@que" right before the caret, if the user is typing a mention. */
export function mentionQuery(textBeforeCaret: string): { query: string; start: number } | null {
  const m = /(^|\s)@([\p{L}\p{N}._-]{0,30})$/u.exec(textBeforeCaret);
  if (!m) return null;
  return { query: m[2], start: m.index + m[1].length };
}

export function matchMembers(members: Member[], query: string, excludeEmail?: string): Member[] {
  const q = query.toLowerCase();
  return members
    .filter((m) => m.email !== excludeEmail)
    .filter((m) => !q || m.handle.toLowerCase().startsWith(q) || m.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || m.email.startsWith(q))
    .slice(0, 6);
}

/** Emails of members whose @handle appears in the text. */
export function findMentions(text: string, members: Member[]): string[] {
  return members.filter((m) => new RegExp(`(^|\\s)@${escapeRe(m.handle)}(?![\\p{L}\\p{N}_-])`, 'iu').test(text)).map((m) => m.email);
}

/** Splits comment text into plain parts and mention parts for display. */
export function splitMentions(text: string, members: Member[]): { text: string; member?: Member }[] {
  if (!members.length) return [{ text }];
  const handles = [...members].sort((a, b) => b.handle.length - a.handle.length);
  const re = new RegExp(`(^|\\s)@(${handles.map((m) => escapeRe(m.handle)).join('|')})(?![\\p{L}\\p{N}_-])`, 'giu');
  const out: { text: string; member?: Member }[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    const at = m.index! + m[1].length;
    if (at > last) out.push({ text: text.slice(last, at) });
    const member = handles.find((h) => h.handle.toLowerCase() === m[2].toLowerCase());
    out.push({ text: `@${member?.handle ?? m[2]}`, member });
    last = at + 1 + m[2].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
