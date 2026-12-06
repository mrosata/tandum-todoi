import changelog from './changelog.md?raw';

/** Date of the newest changelog entry, e.g. "December 6, 2026" (first "## " heading). */
export function latestChange(): string | null {
  const m = /^##\s+(.+)$/m.exec(changelog);
  return m ? m[1].trim() : null;
}
