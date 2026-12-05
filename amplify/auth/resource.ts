import { defineAuth, secret } from '@aws-amplify/backend';

/**
 * Email + password, or "Sign in with Google" (Cognito federation).
 * Secrets GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set in the Amplify console
 * (Hosting → Secrets) before deploying.
 *
 * Callback URLs must match where the app is served. Add a custom domain here if you add one.
 */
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
      callbackUrls: ['http://localhost:5173/', 'https://main.diiq2fksfv83c.amplifyapp.com/'],
      logoutUrls: ['http://localhost:5173/', 'https://main.diiq2fksfv83c.amplifyapp.com/'],
    },
  },
});
