import { handleMessage } from './mcp';
import type { Caller } from './tools';

export interface Config {
  /** Cognito app client used only by the connector. Public: it has no secret. */
  clientId: string;
  /** Cognito's sign-in domain, e.g. https://xyz.auth.us-east-1.amazoncognito.com */
  signInUrl: string;
  graphqlUrl: string;
  /** Where the web app lives, for links back to it. */
  appUrl: string;
}

export interface Request {
  method: string;
  origin: string;
  path: string;
  query: URLSearchParams;
  headers: Record<string, string | undefined>;
  body: string;
}

export interface Response {
  status: number;
  headers: Record<string, string>;
  body: string;
}

/** Where Claude may send people back to after signing in. Cognito enforces the same list. */
export const CALLBACK_URLS = ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback'];
/** Enough to know who someone is. Leaves out the scope that can change their account. */
export const SCOPES = ['openid', 'email'];

const MAX_BODY = 100_000;

const json = (status: number, value: unknown, headers: Record<string, string> = {}): Response => ({
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  body: JSON.stringify(value),
});
const oauthError = (error: string, error_description: string) => json(400, { error, error_description });

/**
 * Cognito can sign people in, but it doesn't publish the metadata or the client registration that
 * connectors expect, and it's strict about a `resource` parameter that they send. So this server acts as
 * the sign-in service: it describes itself, hands out the one fixed client, and passes the rest to Cognito.
 */
export async function handleHttp(req: Request, config: Config, verify: (token: string) => Promise<Caller>): Promise<Response> {
  if (req.body.length > MAX_BODY) return json(413, { error: 'Too large' });
  const path = req.path.replace(/\/+$/, '') || '/';
  const get = req.method === 'GET';
  const post = req.method === 'POST';

  if (get && (path === '/.well-known/oauth-protected-resource' || path === '/.well-known/oauth-protected-resource/mcp')) {
    return json(200, {
      resource: `${req.origin}/mcp`,
      resource_name: 'Tandem',
      authorization_servers: [req.origin],
      scopes_supported: SCOPES,
      bearer_methods_supported: ['header'],
    });
  }
  if (get && (path === '/.well-known/oauth-authorization-server' || path === '/.well-known/openid-configuration')) {
    return json(200, {
      issuer: req.origin,
      authorization_endpoint: `${req.origin}/authorize`,
      token_endpoint: `${req.origin}/token`,
      registration_endpoint: `${req.origin}/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none'],
      code_challenge_methods_supported: ['S256'],
      scopes_supported: SCOPES,
    });
  }
  if (post && path === '/register') return register(req, config);
  if (get && path === '/authorize') return authorize(req, config);
  if (post && path === '/token') return token(req, config);

  if (path === '/mcp') {
    const bearer = /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1];
    const caller = bearer ? await verify(bearer).catch(() => null) : null;
    if (!caller) {
      const pointer = `resource_metadata="${req.origin}/.well-known/oauth-protected-resource", scope="${SCOPES.join(' ')}"`;
      return json(401, { error: 'Sign in to Tandem' }, { 'www-authenticate': `Bearer ${bearer ? 'error="invalid_token", ' : ''}${pointer}` });
    }
    // No server-sent stream: every answer is a plain reply to its request.
    if (!post) return json(405, { error: 'Use POST' }, { allow: 'POST' });
    let message: unknown;
    try {
      message = JSON.parse(req.body);
    } catch {
      return json(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Not valid JSON' } });
    }
    const reply = await handleMessage(message, caller, config);
    return reply ? json(200, reply) : { status: 202, headers: {}, body: '' };
  }
  return json(404, { error: 'Not found' });
}

/** Every caller gets the same client, which can only return to Claude. */
function register(req: Request, config: Config): Response {
  let uris: unknown;
  try {
    uris = (JSON.parse(req.body) as { redirect_uris?: unknown }).redirect_uris;
  } catch {
    return oauthError('invalid_client_metadata', 'Not valid JSON');
  }
  if (!Array.isArray(uris) || !uris.length || !uris.every((u) => CALLBACK_URLS.includes(u as string))) {
    return oauthError('invalid_redirect_uri', 'Only Claude can connect to Tandem');
  }
  return json(201, {
    client_id: config.clientId,
    client_name: 'Claude',
    redirect_uris: uris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  });
}

function authorize(req: Request, config: Config): Response {
  const q = req.query;
  // Never redirect anywhere until the client and return address are known to be right.
  if (q.get('client_id') !== config.clientId) return oauthError('invalid_client', 'Unknown client');
  if (!CALLBACK_URLS.includes(q.get('redirect_uri') ?? '')) return oauthError('invalid_request', 'Unknown redirect_uri');
  if (q.get('response_type') !== 'code') return oauthError('unsupported_response_type', 'Only "code" is supported');
  if (!q.get('code_challenge') || q.get('code_challenge_method') !== 'S256') return oauthError('invalid_request', 'PKCE with S256 is required');
  const to = new URL('/oauth2/authorize', config.signInUrl);
  for (const k of ['client_id', 'redirect_uri', 'response_type', 'code_challenge', 'code_challenge_method', 'state']) {
    const v = q.get(k);
    if (v) to.searchParams.set(k, v);
  }
  to.searchParams.set('scope', SCOPES.join(' '));
  return { status: 302, headers: { location: to.href, 'cache-control': 'no-store' }, body: '' };
}

async function token(req: Request, config: Config): Promise<Response> {
  const given = new URLSearchParams(req.body);
  const grant = given.get('grant_type');
  if (grant !== 'authorization_code' && grant !== 'refresh_token') return oauthError('unsupported_grant_type', 'Unsupported grant_type');
  if ((given.get('client_id') ?? config.clientId) !== config.clientId) return oauthError('invalid_client', 'Unknown client');
  const send = new URLSearchParams({ grant_type: grant, client_id: config.clientId });
  for (const k of grant === 'refresh_token' ? ['refresh_token'] : ['code', 'redirect_uri', 'code_verifier']) {
    const v = given.get(k);
    if (v) send.set(k, v);
  }
  const res = await fetch(new URL('/oauth2/token', config.signInUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: send.toString(),
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  if (!res) return json(503, { error: 'temporarily_unavailable' });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) return json(res.status, { error: data.error ?? 'server_error' });
  // Leave out the ID token: Claude has no use for it.
  const { access_token, refresh_token, expires_in, token_type } = data;
  return json(200, { access_token, refresh_token, expires_in, token_type, scope: SCOPES.join(' ') });
}
