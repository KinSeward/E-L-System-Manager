import { createHash, randomBytes } from 'node:crypto';

export const ROBLOX_OAUTH_CALLBACK_PATH = '/oauth/roblox/callback';

const AUTHORIZE_URL = 'https://apis.roblox.com/oauth/v1/authorize';
const TOKEN_URL = 'https://apis.roblox.com/oauth/v1/token';
const USERINFO_URL = 'https://apis.roblox.com/oauth/v1/userinfo';
const REQUEST_TIMEOUT_MS = 10_000;

export interface RobloxOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export interface RobloxOAuthAttempt {
  url: string;
  state: string;
  codeVerifier: string;
}

export interface RobloxAccount {
  robloxId: string;
  username: string;
}

export function getRobloxOAuthConfig(): RobloxOAuthConfig | null {
  const clientId = process.env.ROBLOX_OAUTH_CLIENT_ID;
  const clientSecret = process.env.ROBLOX_OAUTH_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  const legalHost = (process.env.LEGAL_HOST ?? 'el.callistoinnovations.com').toLowerCase();
  const redirectUri = process.env.ROBLOX_OAUTH_REDIRECT_URI ?? `https://${legalHost}${ROBLOX_OAUTH_CALLBACK_PATH}`;

  let parsedRedirect: URL;
  try {
    parsedRedirect = new URL(redirectUri);
  } catch {
    throw new Error('ROBLOX_OAUTH_REDIRECT_URI must be a valid URL');
  }
  const localHttp = parsedRedirect.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(parsedRedirect.hostname);
  if (
    (parsedRedirect.protocol !== 'https:' && !localHttp) ||
    parsedRedirect.pathname !== ROBLOX_OAUTH_CALLBACK_PATH ||
    parsedRedirect.search ||
    parsedRedirect.hash
  ) {
    throw new Error(`ROBLOX_OAUTH_REDIRECT_URI must use HTTPS and end with ${ROBLOX_OAUTH_CALLBACK_PATH}`);
  }

  return { clientId, clientSecret, redirectUri };
}

export function createRobloxOAuthAttempt(config: RobloxOAuthConfig): RobloxOAuthAttempt {
  const state = randomBytes(32).toString('base64url');
  const codeVerifier = randomBytes(32).toString('base64url');
  const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
  const url = new URL(AUTHORIZE_URL);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    scope: 'openid profile',
    response_type: 'code',
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  }).toString();
  return { url: url.toString(), state, codeVerifier };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function readJsonObject(response: Response, description: string): Promise<Record<string, unknown>> {
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    throw new Error(`${description} returned invalid JSON`);
  }
  if (!isRecord(value)) throw new Error(`${description} returned an invalid response`);
  return value;
}

export async function exchangeRobloxAuthorizationCode(
  config: RobloxOAuthConfig,
  code: string,
  codeVerifier: string,
): Promise<RobloxAccount> {
  const tokenResponse = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      code_verifier: codeVerifier,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: config.redirectUri,
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!tokenResponse.ok) throw new Error(`Roblox OAuth token exchange failed with status ${tokenResponse.status}`);
  const token = await readJsonObject(tokenResponse, 'Roblox OAuth token endpoint');
  if (typeof token.access_token !== 'string' || token.access_token.length === 0) {
    throw new Error('Roblox OAuth token endpoint did not return an access token');
  }

  const userResponse = await fetch(USERINFO_URL, {
    headers: { Authorization: `Bearer ${token.access_token}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!userResponse.ok) throw new Error(`Roblox user information request failed with status ${userResponse.status}`);
  const user = await readJsonObject(userResponse, 'Roblox user information endpoint');
  if (typeof user.sub !== 'string' || !/^\d+$/.test(user.sub) || typeof user.preferred_username !== 'string' || !user.preferred_username) {
    throw new Error('Roblox user information endpoint returned an invalid account');
  }

  return {
    robloxId: user.sub,
    username: user.preferred_username,
  };
}
