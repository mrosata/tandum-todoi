import { defineAuth } from '@aws-amplify/backend';

/** Email + password sign-in via Cognito. */
export const auth = defineAuth({
  loginWith: {
    email: true,
  },
});
