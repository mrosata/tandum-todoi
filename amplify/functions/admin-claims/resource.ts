import { defineFunction, secret } from '@aws-amplify/backend';

/**
 * Cognito "pre token generation" trigger. At sign-in and token refresh, adds the people listed in the
 * ADMIN_EMAILS secret to the `admins` Cognito group (and removes anyone no longer listed), so AppSync's
 * `allow.group('admins')` rules let them in.
 *
 * ADMIN_EMAILS is an Amplify secret (comma-separated emails), not a value in this public repo, so the
 * admins' addresses aren't published. A change reaches the access token at the next sign-in or token
 * refresh after the trigger runs: sign out and in twice to apply it at once.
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
