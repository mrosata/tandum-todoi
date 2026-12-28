import { defineFunction } from '@aws-amplify/backend';

/**
 * Tandem's connector for Claude: a small MCP server that lists, adds and completes tasks as the
 * signed-in person. It also fronts Cognito's sign-in with the few standard endpoints Claude needs.
 * Its public address, sign-in client and environment variables are set up in amplify/backend.ts.
 */
export const connector = defineFunction({
  name: 'connector',
  entry: './handler.ts',
  timeoutSeconds: 25,
  memoryMB: 512,
  // Uses both auth and data, so it sits in a stack of its own to avoid a circular dependency.
  resourceGroupName: 'connector',
});
