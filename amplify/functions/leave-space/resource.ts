import { defineFunction } from '@aws-amplify/backend';

/** Removes the caller from a family and revokes their access to its tasks and comments. */
export const leaveSpace = defineFunction({
  name: 'leave-space',
  entry: './handler.ts',
  timeoutSeconds: 30,
});
