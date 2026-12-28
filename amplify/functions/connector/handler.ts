import { CognitoJwtVerifier } from 'aws-jwt-verify';
import type { APIGatewayProxyResultV2, LambdaFunctionURLEvent } from 'aws-lambda';
import { handleHttp, type Config } from './http';

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

const config: Config = {
  clientId: need('CONNECTOR_CLIENT_ID'),
  signInUrl: need('SIGN_IN_URL'),
  graphqlUrl: need('GRAPHQL_URL'),
  appUrl: need('APP_URL'),
};

// Only access tokens issued to the connector's own client are accepted, not the web app's.
const verifier = CognitoJwtVerifier.create({ userPoolId: need('USER_POOL_ID'), clientId: config.clientId, tokenUse: 'access' });

export const handler = async (event: LambdaFunctionURLEvent): Promise<APIGatewayProxyResultV2> => {
  const response = await handleHttp(
    {
      method: event.requestContext.http.method,
      origin: `https://${event.requestContext.domainName}`,
      path: event.rawPath,
      query: new URLSearchParams(event.rawQueryString),
      headers: event.headers,
      body: event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString('utf8') : (event.body ?? ''),
    },
    config,
    async (token) => {
      const claims = await verifier.verify(token);
      return { sub: claims.sub, username: claims.username, token };
    },
  );
  return { statusCode: response.status, headers: response.headers, body: response.body };
};
