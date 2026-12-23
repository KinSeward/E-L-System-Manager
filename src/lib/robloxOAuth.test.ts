import { describe, expect, test } from 'bun:test';
import { createRobloxOAuthAttempt, getRobloxOAuthConfig, ROBLOX_OAUTH_REDIRECT_URI_DEFAULT, type RobloxOAuthConfig } from './robloxOAuth';

const config: RobloxOAuthConfig = {
  clientId: 'test-client',
  redirectUri: 'https://eomupoxepblzxpuydips.supabase.co/functions/v1/roblox-callback',
};

describe('createRobloxOAuthAttempt', () => {
  test('creates an authorization URL for the Supabase callback with state and no PKCE challenge', () => {
    const attempt = createRobloxOAuthAttempt(config);
    const url = new URL(attempt.url);

    expect(url.origin + url.pathname).toBe('https://apis.roblox.com/oauth/v1/authorize');
    expect(url.searchParams.get('client_id')).toBe(config.clientId);
    expect(url.searchParams.get('redirect_uri')).toBe(config.redirectUri);
    expect(url.searchParams.get('scope')).toBe('openid profile');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('state')).toBe(attempt.state);
    expect(url.searchParams.has('code_challenge_method')).toBe(false);
    expect(url.searchParams.has('code_challenge')).toBe(false);
  });
});

describe('getRobloxOAuthConfig', () => {
  test('uses the Supabase callback by default and does not require the client secret in the bot', () => {
    const previousClientId = process.env.ROBLOX_OAUTH_CLIENT_ID;
    const previousRedirectUri = process.env.ROBLOX_OAUTH_REDIRECT_URI;
    const previousClientSecret = process.env.ROBLOX_OAUTH_CLIENT_SECRET;
    process.env.ROBLOX_OAUTH_CLIENT_ID = 'test-client';
    delete process.env.ROBLOX_OAUTH_REDIRECT_URI;
    delete process.env.ROBLOX_OAUTH_CLIENT_SECRET;

    try {
      expect(getRobloxOAuthConfig()).toEqual({
        clientId: 'test-client',
        redirectUri: ROBLOX_OAUTH_REDIRECT_URI_DEFAULT,
      });
    } finally {
      if (previousClientId === undefined) delete process.env.ROBLOX_OAUTH_CLIENT_ID;
      else process.env.ROBLOX_OAUTH_CLIENT_ID = previousClientId;
      if (previousRedirectUri === undefined) delete process.env.ROBLOX_OAUTH_REDIRECT_URI;
      else process.env.ROBLOX_OAUTH_REDIRECT_URI = previousRedirectUri;
      if (previousClientSecret === undefined) delete process.env.ROBLOX_OAUTH_CLIENT_SECRET;
      else process.env.ROBLOX_OAUTH_CLIENT_SECRET = previousClientSecret;
    }
  });
});
