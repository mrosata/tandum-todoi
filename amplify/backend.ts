import { defineBackend } from '@aws-amplify/backend';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { aiFn } from './functions/ai/resource';
import { joinSpace } from './functions/join-space/resource';

const backend = defineBackend({ auth, data, aiFn, joinSpace });

// Let the AI function call Bedrock models (directly or through cross-region inference profiles).
backend.aiFn.resources.lambda.addToRolePolicy(
  new PolicyStatement({
    actions: ['bedrock:InvokeModel'],
    resources: [
      'arn:aws:bedrock:*::foundation-model/*',
      'arn:aws:bedrock:*:*:inference-profile/*',
    ],
  }),
);
