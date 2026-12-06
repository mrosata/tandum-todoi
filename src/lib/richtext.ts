/**
 * Notes are stored as HTML produced by the editor. Older notes were plain text, so
 * anything that doesn't look like HTML is converted to paragraphs first.
 * Notes are only ever rendered through the editor (which keeps only its own schema),
 * never injected with innerHTML.
 */
export function looksLikeHtml(s: string): boolean {
  return /^\s*<(p|h[1-6]|ul|ol|blockquote|pre)[\s>]/i.test(s);
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function toEditorHtml(notes: string | null | undefined): string {
  if (!notes) return '';
  if (looksLikeHtml(notes)) return notes;
  return notes
    .split('\n')
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join('');
}

/** Plain-text version for previews and for sending to the AI (fewer tokens). */
export function htmlToText(html: string | null | undefined): string {
  if (!html) return '';
  if (!looksLikeHtml(html)) return html;
  return html
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<\/(p|h[1-6]|li|blockquote|pre)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** The editor reports "<p></p>" for an empty document. */
export function isEmptyHtml(html: string): boolean {
  return htmlToText(html).trim() === '';
}
