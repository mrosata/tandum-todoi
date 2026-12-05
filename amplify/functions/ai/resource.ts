import { defineFunction } from '@aws-amplify/backend';

/**
 * The only place the app calls a model. It runs only when a user presses an AI button.
 * Models default to Amazon Nova (cheap). Override with env vars in backend.ts if you like.
 */
export const aiFn = defineFunction({
  name: 'ai',
  entry: './handler.ts',
  timeoutSeconds: 30,
  memoryMB: 256,
  environment: {
    // Cross-region inference profiles work in us-east-1 / us-east-2 / us-west-2.
    MODEL_FAST: 'us.amazon.nova-micro-v1:0',
    MODEL_SMART: 'us.amazon.nova-lite-v1:0',
  },
});
