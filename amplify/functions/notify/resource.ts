import { defineFunction, secret } from '@aws-amplify/backend';

/** Public half of the VAPID key pair. The browser needs the same value (src/lib/push.ts). */
export const VAPID_PUBLIC_KEY =
  'BENTQ2RYnSux3wjeXA-nxZld_ksXZMrkEQ83_5NZ1d6BVNbipIJ5GjRNb83WX1Q4ehhQZTNRjHvS1nWUlzMkrP8';

/** Sends a push notification to the other members when a comment is added. */
export const notify = defineFunction({
  name: 'notify',
  entry: './handler.ts',
  timeoutSeconds: 30,
  // Triggered by the data stack's Comment table and reads data, so it lives in that stack.
  resourceGroupName: 'data',
  environment: {
    VAPID_PUBLIC_KEY,
    VAPID_PRIVATE_KEY: secret('VAPID_PRIVATE_KEY'),
    VAPID_SUBJECT: 'https://github.com/mrosata/tandum-todoi',
  },
});
