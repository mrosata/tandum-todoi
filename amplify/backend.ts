import { defineBackend } from '@aws-amplify/backend';
import { Stack } from 'aws-cdk-lib';
import { Policy, PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { EventSourceMapping, StartingPosition } from 'aws-cdk-lib/aws-lambda';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { aiFn } from './functions/ai/resource';
import { joinSpace } from './functions/join-space/resource';
import { notify } from './functions/notify/resource';
import { leaveSpace } from './functions/leave-space/resource';

const backend = defineBackend({ auth, data, aiFn, joinSpace, leaveSpace, notify });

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

// Run the notify function whenever a row is written to the Comment table.
const commentTable = backend.data.resources.tables['Comment'];
const stack = Stack.of(commentTable);
const streamPolicy = new Policy(stack, 'NotifyCommentStreamPolicy', {
  statements: [
    new PolicyStatement({
      actions: ['dynamodb:DescribeStream', 'dynamodb:GetRecords', 'dynamodb:GetShardIterator', 'dynamodb:ListStreams'],
      resources: [commentTable.tableStreamArn!],
    }),
  ],
});
backend.notify.resources.lambda.role?.attachInlinePolicy(streamPolicy);
const mapping = new EventSourceMapping(stack, 'NotifyCommentMapping', {
  target: backend.notify.resources.lambda,
  eventSourceArn: commentTable.tableStreamArn,
  startingPosition: StartingPosition.LATEST,
  batchSize: 10,
  retryAttempts: 2,
});
mapping.node.addDependency(streamPolicy);
