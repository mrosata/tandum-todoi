import { defineAuth, secret } from '@aws-amplify/backend';
import { appUrls } from '../../config/environments';
import { adminClaims } from '../functions/admin-claims/resource';

/**
 * Email + password, or "Sign in with Google" (Cognito federation).
 * Secrets GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set in the Amplify console
 * (Hosting → Secrets) before deploying.
 *
 * Callback URLs come from config/environments.ts.
 */
// Sign-in may return to any address this environment is served from. Amplify's build sets
// AWS_APP_ID and AWS_BRANCH; in a local sandbox only localhost applies.
const APP_URLS = appUrls(process.env.AWS_APP_ID, process.env.AWS_BRANCH);

export const auth = defineAuth({
  loginWith: {
    email: true,
    externalProviders: {
      google: {
        clientId: secret('GOOGLE_CLIENT_ID'),
        clientSecret: secret('GOOGLE_CLIENT_SECRET'),
        scopes: ['openid', 'email', 'profile'],
        attributeMapping: {
          email: 'email',
          emailVerified: 'email_verified',
          fullname: 'name',
        },
      },
      callbackUrls: APP_URLS,
      logoutUrls: APP_URLS,
    },
  },
  // Admins are members of this group. The admin-claims trigger adds the emails in the ADMIN_EMAILS
  // secret at sign-in (and removes anyone taken off the list).
  groups: ['admins'],
  triggers: {
    preTokenGeneration: adminClaims,
  },
  access: (allow) => [allow.resource(adminClaims).to(['addUserToGroup', 'removeUserFromGroup'])],
});
