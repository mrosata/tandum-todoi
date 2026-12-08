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
    const groups = tokens?.accessToken.payload['cognito:groups'];
    return Array.isArray(groups) && groups.includes(ADMIN_GROUP);
  } catch {
    return false;
  }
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
