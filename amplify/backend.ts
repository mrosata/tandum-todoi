import { defineBackend } from '@aws-amplify/backend';
import { Duration, Stack } from 'aws-cdk-lib';
import { OAuthScope, UserPoolClient, UserPoolClientIdentityProvider, UserPoolDomain } from 'aws-cdk-lib/aws-cognito';
import { Policy, PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { EventSourceMapping, FunctionUrlAuthType, StartingPosition } from 'aws-cdk-lib/aws-lambda';
import { CfnDomain } from 'aws-cdk-lib/aws-amplify';
import { defaultUrl, environmentFor, LOCAL_URL } from '../config/environments';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { aiFn } from './functions/ai/resource';
import { joinSpace } from './functions/join-space/resource';
import { notify } from './functions/notify/resource';
import { leaveSpace } from './functions/leave-space/resource';
import { trash } from './functions/trash/resource';
import { adminClaims } from './functions/admin-claims/resource';
import { connector } from './functions/connector/resource';
import { CALLBACK_URLS } from './functions/connector/http';

const backend = defineBackend({ auth, data, aiFn, joinSpace, leaveSpace, notify, trash, adminClaims, connector });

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

// Set in Amplify's build, never in a local sandbox.
const appId = process.env.AWS_APP_ID;
const branch = process.env.AWS_BRANCH;
const env = environmentFor(branch);

// Claude connector (functions/connector): a public address that only answers people who sign in, and a
// sign-in client of its own that can only return to Claude.
const { userPool } = backend.auth.resources;
const signInDomain = userPool.node.findAll().find((c): c is UserPoolDomain => c instanceof UserPoolDomain);
if (!signInDomain) throw new Error('The connector needs the Cognito sign-in domain that Google sign-in sets up.');
const connectorLambda = backend.connector.resources.lambda;
const connectorClient = new UserPoolClient(Stack.of(connectorLambda), 'ConnectorClient', {
  userPool,
  generateSecret: false,
  preventUserExistenceErrors: true,
  supportedIdentityProviders: [UserPoolClientIdentityProvider.COGNITO, UserPoolClientIdentityProvider.GOOGLE],
  oAuth: {
    flows: { authorizationCodeGrant: true },
    scopes: [OAuthScope.OPENID, OAuthScope.EMAIL],
    callbackUrls: CALLBACK_URLS,
  },
  accessTokenValidity: Duration.hours(1),
  idTokenValidity: Duration.hours(1),
  // People sign in again after this long.
  refreshTokenValidity: Duration.days(90),
  refreshTokenRotationGracePeriod: Duration.seconds(60),
});
backend.connector.addEnvironment('USER_POOL_ID', userPool.userPoolId);
backend.connector.addEnvironment('CONNECTOR_CLIENT_ID', connectorClient.userPoolClientId);
backend.connector.addEnvironment('SIGN_IN_URL', signInDomain.baseUrl());
backend.connector.addEnvironment('GRAPHQL_URL', backend.data.resources.cfnResources.cfnGraphqlApi.attrGraphQlUrl);
backend.connector.addEnvironment('APP_URL', env.domain ? `https://${env.domain}/` : appId && branch ? defaultUrl(appId, branch) : LOCAL_URL);
const connectorUrl = connectorLambda.addFunctionUrl({ authType: FunctionUrlAuthType.NONE });
// The app shows this under Settings → Connect Claude.
backend.addOutput({ custom: { connectorUrl: `${connectorUrl.url}mcp` } });

// Custom domain for this environment (config/environments.ts). Only in Amplify's build, where
// AWS_APP_ID/AWS_BRANCH are set, never in a local sandbox. With the Route 53 zone in this account,
// Amplify issues the certificate and creates the DNS records itself.
if (appId && branch && env.domain && env.manageDomain) {
  new CfnDomain(backend.createStack('hosting'), 'CustomDomain', {
    appId,
    domainName: env.domain,
    subDomainSettings: [{ prefix: '', branchName: branch }],
    enableAutoSubDomain: false,
    certificateSettings: { certificateType: 'AMPLIFY_MANAGED' },
  });
}
