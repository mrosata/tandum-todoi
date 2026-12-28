import { defineBackend } from '@aws-amplify/backend';
import { Duration, Stack } from 'aws-cdk-lib';
import { CfnUserPoolIdentityProvider, OAuthScope, UserPoolClient, UserPoolClientIdentityProvider, UserPoolDomain } from 'aws-cdk-lib/aws-cognito';
import { Policy, PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { EventSourceMapping, StartingPosition } from 'aws-cdk-lib/aws-lambda';
import { CfnDomain } from 'aws-cdk-lib/aws-amplify';
import { environmentFor } from '../config/environments';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { aiFn } from './functions/ai/resource';
import { joinSpace } from './functions/join-space/resource';
import { notify } from './functions/notify/resource';
import { leaveSpace } from './functions/leave-space/resource';
import { trash } from './functions/trash/resource';
import { adminClaims } from './functions/admin-claims/resource';

const backend = defineBackend({ auth, data, aiFn, joinSpace, leaveSpace, notify, trash, adminClaims });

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

// Android widget (android/): a sign-in client that can only return to that app. No secret, since anything
// shipped in an app can be read out of it; PKCE protects the exchange instead.
const { userPool } = backend.auth.resources;
const signInDomain = userPool.node.findAll().find((c): c is UserPoolDomain => c instanceof UserPoolDomain);
if (!signInDomain) throw new Error('The Android app needs the Cognito sign-in domain that Google sign-in sets up.');
const androidClient = new UserPoolClient(Stack.of(userPool), 'AndroidClient', {
  userPool,
  generateSecret: false,
  preventUserExistenceErrors: true,
  supportedIdentityProviders: [UserPoolClientIdentityProvider.COGNITO, UserPoolClientIdentityProvider.GOOGLE],
  oAuth: {
    flows: { authorizationCodeGrant: true },
    scopes: [OAuthScope.OPENID, OAuthScope.EMAIL],
    callbackUrls: ['com.rosatapanchanan.tandem://signed-in'],
  },
  accessTokenValidity: Duration.hours(1),
  idTokenValidity: Duration.hours(1),
  // The widget asks people to sign in again after this long.
  refreshTokenValidity: Duration.days(180),
});
// Google has to exist in the user pool before a client can offer it.
for (const c of userPool.node.root.node.findAll()) {
  if (c instanceof CfnUserPoolIdentityProvider) androidClient.node.addDependency(c);
}
// Public settings the app reads from /app-config.json (written by vite.config.ts).
backend.addOutput({
  custom: {
    android: {
      clientId: androidClient.userPoolClientId,
      signInUrl: signInDomain.baseUrl(),
      graphqlUrl: backend.data.resources.cfnResources.cfnGraphqlApi.attrGraphQlUrl,
    },
  },
});

// Custom domain for this environment (config/environments.ts). Only in Amplify's build, where
// AWS_APP_ID/AWS_BRANCH are set, never in a local sandbox. With the Route 53 zone in this account,
// Amplify issues the certificate and creates the DNS records itself.
const appId = process.env.AWS_APP_ID;
const branch = process.env.AWS_BRANCH;
const env = environmentFor(branch);
if (appId && branch && env.domain && env.manageDomain) {
  new CfnDomain(backend.createStack('hosting'), 'CustomDomain', {
    appId,
    domainName: env.domain,
    subDomainSettings: [{ prefix: '', branchName: branch }],
    enableAutoSubDomain: false,
    certificateSettings: { certificateType: 'AMPLIFY_MANAGED' },
  });
}
