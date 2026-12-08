/** The Cognito group that AppSync rules and the app treat as administrators. */
export const ADMIN_GROUP = 'admins';

/** "a@x.com, B@y.com" → ["a@x.com", "b@y.com"]. */
export function parseAdminEmails(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(/[,\s]+/)
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.includes('@'));
}

export function isAdminEmail(email: string | undefined, admins: string[]): boolean {
  return !!email && admins.includes(email.trim().toLowerCase());
}
