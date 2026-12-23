import { randomBytes } from 'node:crypto';

export const ROBLOX_OAUTH_REDIRECT_URI_DEFAULT =
  'https://eomupoxepblzxpuydips.supabase.co/functions/v1/roblox-callback';

export interface RobloxOAuthConfig {
  clientId: string;
  redirectUri: string;
}

export interface RobloxOAuthAttempt {
  url: string;
  state: string;
}

export interface RobloxAccount {
  robloxId: string;
  username: string;
}

export function getRobloxOAuthConfig(): RobloxOAuthConfig | null {
  const clientId = process.env.ROBLOX_OAUTH_CLIENT_ID;
  if (!clientId) return null;
  const redirectUri = process.env.ROBLOX_OAUTH_REDIRECT_URI ?? ROBLOX_OAUTH_REDIRECT_URI_DEFAULT;

  let parsedRedirect: URL;
  try {
    parsedRedirect = new URL(redirectUri);
  } catch {
    throw new Error('ROBLOX_OAUTH_REDIRECT_URI must be a valid URL');
  }
  const localHttp = parsedRedirect.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(parsedRedirect.hostname);
  if ((parsedRedirect.protocol !== 'https:' && !localHttp) || parsedRedirect.search || parsedRedirect.hash) {
    throw new Error('ROBLOX_OAUTH_REDIRECT_URI must use HTTPS and cannot include a query or fragment');
  }

  return { clientId, redirectUri };
}

export function createRobloxOAuthAttempt(config: RobloxOAuthConfig): RobloxOAuthAttempt {
  const state = randomBytes(32).toString('base64url');
  const url = new URL('https://apis.roblox.com/oauth/v1/authorize');
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    scope: 'openid profile',
    response_type: 'code',
    state,
  }).toString();
  return { url: url.toString(), state };
}
