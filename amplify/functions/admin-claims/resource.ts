import { defineFunction, secret } from '@aws-amplify/backend';

/**
 * Cognito "pre token generation" trigger. Puts the `admins` group into the sign-in tokens of the
 * people listed in the ADMIN_EMAILS secret, so AppSync's `allow.group('admins')` rules let them in.
 *
 * ADMIN_EMAILS is an Amplify secret (comma-separated emails), not a value in this public repo, so the
 * admins' addresses aren't published. Changes apply the next time an admin's token refreshes
 * (sign out and back in to apply at once).
 */
export const adminClaims = defineFunction({
  name: 'admin-claims',
  entry: './handler.ts',
  timeoutSeconds: 10,
  // Auth triggers live in the auth stack, which avoids a circular dependency between stacks.
  resourceGroupName: 'auth',
  environment: {
    ADMIN_EMAILS: secret('ADMIN_EMAILS'),
  },
});
