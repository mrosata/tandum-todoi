/** A #hashtag: letters (any language), digits, - and _, not starting with a digit-only run like "#1". */
export const HASHTAG = /(^|[^\p{L}\p{N}_&/])#([\p{L}_][\p{L}\p{N}_-]{0,39})/gu;

export function normalizeTag(raw: string): string {
  return raw.trim().replace(/^#+/, '').toLowerCase().replace(/\s+/g, '-').slice(0, 40);
}

/** Pulls #hashtags out of a title. Returns the cleaned title and the tags found. */
export function extractTags(text: string): { text: string; tags: string[] } {
  const tags: string[] = [];
  const cleaned = text.replace(HASHTAG, (_, lead: string, tag: string) => {
    tags.push(normalizeTag(tag));
    return lead;
  });
  return { text: cleaned.replace(/\s+/g, ' ').trim(), tags: uniqueTags(tags) };
}

/** Finds #hashtags in free text (e.g. notes) without changing it. */
export function findTags(text: string): string[] {
  return uniqueTags([...text.matchAll(HASHTAG)].map((m) => normalizeTag(m[2])));
}

export function uniqueTags(tags: (string | null | undefined)[]): string[] {
  const out: string[] = [];
  for (const t of tags) {
    const n = t ? normalizeTag(t) : '';
    if (n && !out.includes(n)) out.push(n);
  }
  return out;
}

export function sameTags(a: (string | null)[] | null | undefined, b: string[]): boolean {
  const x = uniqueTags(a ?? []);
  return x.length === b.length && x.every((t, i) => t === b[i]);
}

/** Stable hue per tag so the same tag always gets the same color. */
export function tagHue(tag: string): number {
  let h = 0;
  for (const ch of tag) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return h % 360;
}
