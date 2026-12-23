// Client for Callisto Verify (verify.callistoinnovations.com), which owns the Discord <-> Roblox links for every
// Callisto app. The bot starts verifications there and is told about link changes through a signed webhook
// (POST /hooks/verify, see src/lib/web/server.ts). users.robloxId is the bot's local copy of the link.
import { createHmac, timingSafeEqual } from 'node:crypto';

export interface VerifyServiceConfig {
  /** Base URL without a trailing slash, e.g. https://verify.callistoinnovations.com */
  apiUrl: string;
  apiKey: string;
  webhookSecret: string;
}

/** The settings, or null when any is missing (verification is then unavailable). */
export function getVerifyConfig(): VerifyServiceConfig | null {
  const apiUrl = process.env.VERIFY_API_URL?.replace(/\/+$/, '');
  const apiKey = process.env.VERIFY_API_KEY;
  const webhookSecret = process.env.VERIFY_WEBHOOK_SECRET;
  if (!apiUrl || !apiKey || !webhookSecret) return null;
  return { apiUrl, apiKey, webhookSecret };
}

function requireConfig(): VerifyServiceConfig {
  const config = getVerifyConfig();
  if (!config) throw new Error('Callisto Verify is not configured (VERIFY_API_URL, VERIFY_API_KEY, VERIFY_WEBHOOK_SECRET)');
  return config;
}

async function call(method: string, path: string, body?: unknown): Promise<Response> {
  const config = requireConfig();
  return fetch(`${config.apiUrl}/v1${path}`, {
    method,
    headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
}

export interface LinkSession {
  /** The Roblox authorisation URL to send the member to. */
  url: string;
  state: string;
  expiresAt: string;
}

export async function createLinkSession(discordId: string, context?: Record<string, unknown>): Promise<LinkSession> {
  const response = await call('POST', '/link-sessions', { discordId, context });
  if (response.status !== 201) throw new Error(`Callisto Verify returned ${response.status} starting a link: ${await response.text()}`);
  return (await response.json()) as LinkSession;
}

export interface ServiceLink {
  discordId: string;
  robloxId: string;
  robloxUsername: string;
  robloxDisplayName: string | null;
}

export async function getServiceLink(discordId: string): Promise<ServiceLink | null> {
  const response = await call('GET', `/links/discord/${discordId}`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Callisto Verify returned ${response.status} reading a link`);
  return (await response.json()) as ServiceLink;
}

/** Removes the member's link everywhere. Returns false when there was none. */
export async function deleteServiceLink(discordId: string): Promise<boolean> {
  const response = await call('DELETE', `/links/discord/${discordId}`);
  if (response.status === 404) return false;
  if (!response.ok) throw new Error(`Callisto Verify returned ${response.status} removing a link`);
  return true;
}

interface LinkFields {
  discordId: string;
  robloxId: string;
  robloxUsername: string;
  robloxDisplayName: string | null;
  /** The state of the link session that produced this event, when it came from a flow. */
  state?: string;
}

/** Webhook events from Callisto Verify. */
export type VerifyEvent = { id: string; occurredAt: string } & (
  | ({ type: 'link.created' | 'link.confirmed' } & LinkFields)
  | ({ type: 'link.updated'; previousRobloxId: string } & LinkFields)
  | ({ type: 'link.deleted' } & LinkFields)
  | { type: 'link.failed'; discordId: string; reason: 'taken' | 'cancelled' | 'error'; state?: string }
);

const MAX_SKEW_SECONDS = 5 * 60;

/** Checks X-Verify-Signature over `${timestamp}.${body}` and rejects timestamps more than 5 minutes off. */
export function isValidWebhook(secret: string, rawBody: string, timestamp: string | null, signature: string | null, now = Date.now()): boolean {
  if (!timestamp || !signature || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > MAX_SKEW_SECONDS) return false;
  const expected = Buffer.from(`sha256=${createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex')}`);
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
