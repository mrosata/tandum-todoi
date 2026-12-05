import { defineFunction } from '@aws-amplify/backend';

/** Adds the caller to a shared space when they enter its invite code. */
export const joinSpace = defineFunction({
  name: 'join-space',
  entry: './handler.ts',
  timeoutSeconds: 30,
});
