import { createHash } from 'node:crypto';
import { describe, expect, test } from 'bun:test';
import { createRobloxOAuthAttempt, exchangeRobloxAuthorizationCode, type RobloxOAuthConfig } from './robloxOAuth';

const config: RobloxOAuthConfig = {
  clientId: 'test-client',
  clientSecret: 'test-secret',
  redirectUri: 'https://example.com/oauth/roblox/callback',
};

describe('createRobloxOAuthAttempt', () => {
  test('creates an authorization URL with a state and S256 PKCE challenge', () => {
    const attempt = createRobloxOAuthAttempt(config);
    const url = new URL(attempt.url);
    const expectedChallenge = createHash('sha256').update(attempt.codeVerifier).digest('base64url');

    expect(url.origin + url.pathname).toBe('https://apis.roblox.com/oauth/v1/authorize');
    expect(url.searchParams.get('client_id')).toBe(config.clientId);
    expect(url.searchParams.get('redirect_uri')).toBe(config.redirectUri);
    expect(url.searchParams.get('scope')).toBe('openid profile');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('state')).toBe(attempt.state);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toBe(expectedChallenge);
    expect(attempt.url).not.toContain(attempt.codeVerifier);
  });
});

describe('exchangeRobloxAuthorizationCode', () => {
  test('uses the authorization code and PKCE verifier to retrieve the verified Roblox identity', async () => {
    const originalFetch = globalThis.fetch;
    const requests: RequestInit[] = [];
    const responses = [
      Response.json({ access_token: 'short-lived-token', token_type: 'Bearer' }),
      Response.json({ sub: '123456', preferred_username: 'Engineer' }),
    ];
    globalThis.fetch = Object.assign(
      async (_input: string | URL | Request, init?: RequestInit) => {
        requests.push(init ?? {});
        const response = responses.shift();
        if (!response) throw new Error('Unexpected request');
        return response;
      },
      { preconnect: originalFetch.preconnect },
    );

    try {
      const account = await exchangeRobloxAuthorizationCode(config, 'one-time-code', 'pkce-verifier');
      const tokenForm = new URLSearchParams(String(requests[0].body));

      expect(account).toEqual({ robloxId: '123456', username: 'Engineer' });
      expect(tokenForm.get('code')).toBe('one-time-code');
      expect(tokenForm.get('code_verifier')).toBe('pkce-verifier');
      expect(tokenForm.get('client_secret')).toBe(config.clientSecret);
      expect(requests[1].headers).toEqual({ Authorization: 'Bearer short-lived-token' });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('rejects a userinfo response without a numeric Roblox subject', async () => {
    const originalFetch = globalThis.fetch;
    const responses = [
      Response.json({ access_token: 'short-lived-token' }),
      Response.json({ sub: 'not-a-roblox-id', preferred_username: 'Engineer' }),
    ];
    globalThis.fetch = Object.assign(
      async () => {
        const response = responses.shift();
        if (!response) throw new Error('Unexpected request');
        return response;
      },
      { preconnect: originalFetch.preconnect },
    );

    try {
      await expect(exchangeRobloxAuthorizationCode(config, 'one-time-code', 'pkce-verifier')).rejects.toThrow(
        'Roblox user information endpoint returned an invalid account',
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
