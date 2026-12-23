import { describe, expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';
import { isValidWebhook } from './verifyService';

const secret = 'whsec_test';
const body = JSON.stringify({ type: 'link.created', discordId: '1' });
const sign = (timestamp: string, text = body) => `sha256=${createHmac('sha256', secret).update(`${timestamp}.${text}`).digest('hex')}`;

describe('isValidWebhook', () => {
  const now = 1_800_000_000_000;
  const ts = String(now / 1000);

  test('accepts a correctly signed, fresh request', () => {
    expect(isValidWebhook(secret, body, ts, sign(ts), now)).toBe(true);
  });

  test('rejects a wrong secret, a changed body, a stale timestamp or missing headers', () => {
    expect(isValidWebhook('other', body, ts, sign(ts), now)).toBe(false);
    expect(isValidWebhook(secret, body + ' ', ts, sign(ts), now)).toBe(false);
    const old = String(now / 1000 - 301);
    expect(isValidWebhook(secret, body, old, sign(old), now)).toBe(false);
    expect(isValidWebhook(secret, body, null, sign(ts), now)).toBe(false);
    expect(isValidWebhook(secret, body, ts, null, now)).toBe(false);
    expect(isValidWebhook(secret, body, 'abc', sign('abc'), now)).toBe(false);
  });
});
