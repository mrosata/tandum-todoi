import { useEffect, useState } from 'react';
import { fetchAuthSession } from 'aws-amplify/auth';

/** Must match ADMIN_GROUP in amplify/functions/shared/admins.ts. */
export const ADMIN_GROUP = 'admins';

/**
 * Whether the signed-in person's token carries the admins group (added at sign-in by the
 * admin-claims trigger). This only decides what the app shows; the server checks the same token.
 */
export async function isAdmin(): Promise<boolean> {
  try {
    const { tokens } = await fetchAuthSession();
    return groupsOf(tokens?.accessToken.payload).includes(ADMIN_GROUP);
  } catch {
    return false;
  }
}

function groupsOf(payload: Record<string, unknown> | undefined): string[] {
  const g = payload?.['cognito:groups'];
  return Array.isArray(g) ? g.map(String) : [];
}

export interface AdminCheck {
  email: string;
  emailVerified: boolean;
  /** What AppSync and the app go by. */
  accessGroups: string[];
  /** Set right away by the sign-in trigger; reaches the access token at the next refresh. */
  idGroups: string[];
}

/**
 * What the tokens say, for the /admin page to explain why someone isn't an admin yet.
 * `refresh` gets new tokens from Cognito, which also runs the admin-claims trigger again.
 */
export async function checkAdmin(refresh = false): Promise<AdminCheck> {
  const { tokens } = await fetchAuthSession({ forceRefresh: refresh });
  const id = tokens?.idToken?.payload;
  return {
    email: String(id?.email ?? ''),
    emailVerified: id?.email_verified === true || id?.email_verified === 'true',
    accessGroups: groupsOf(tokens?.accessToken.payload),
    idGroups: groupsOf(id),
  };
}

/** null while checking. */
export function useIsAdmin(): boolean | null {
  const [admin, setAdmin] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void isAdmin().then((a) => live && setAdmin(a));
    return () => {
      live = false;
    };
  }, []);
  return admin;
}
