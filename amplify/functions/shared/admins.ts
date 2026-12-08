/** The Cognito group that AppSync rules and the app treat as administrators. */
export const ADMIN_GROUP = 'admins';

/**
 * "a@x.com, B@y.com" → ["a@x.com", "b@y.com"]. Forgiving about how the secret was typed: commas,
 * semicolons, spaces or new lines between addresses, and stray quotes or brackets (e.g. a JSON array).
 */
export function parseAdminEmails(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(/[,;\s]+/)
    .map((e) => e.replace(/["'`\[\]<>]/g, '').trim().toLowerCase())
    .filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
}

export function isAdminEmail(email: string | undefined, admins: string[]): boolean {
  return !!email && admins.includes(email.trim().toLowerCase());
}
