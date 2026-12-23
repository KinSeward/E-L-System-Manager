// Settings for the public token API, shared by the web server, the routes, the docs and /admin api-key.

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/** Largest award in one request, so a leaked key or a buggy game script cannot mint a fortune in one call. */
export const MAX_AMOUNT = positiveInt(process.env.API_MAX_AMOUNT, 1000);
/** Requests per minute per key. One key is shared by every server of a game, so this is generous. */
export const RATE_LIMIT_PER_MINUTE = positiveInt(process.env.API_RATE_LIMIT_PER_MINUTE, 600);
/**
 * Set API_AWARDS_ENABLED=false (and restart the bot) to pause awards without revoking the key: balance lookups keep
 * working and awards return 503 awards_disabled.
 */
export const AWARDS_ENABLED = process.env.API_AWARDS_ENABLED !== 'false';
/** Post API awards to the transactions channel. */
export const LOG_TRANSACTIONS = process.env.API_LOG_TRANSACTIONS !== 'false';
/** Same balance cap as /mod change-tokens. */
export const MAX_BALANCE = 1_000_000;
/** Most Roblox IDs in one batch lookup, and the longest leaderboard. */
export const MAX_BATCH = 50;

/**
 * Hostnames that serve the API (comma-separated in API_HOST); the first is the public one shown in the docs. localhost
 * always works, for testing on this machine.
 */
export const API_HOSTS = (process.env.API_HOST || 'el.callistoinnovations.com')
  .split(',')
  .map((host) => host.trim().toLowerCase())
  .filter(Boolean);

export const API_DOCS_URL = `https://${API_HOSTS[0]}/api/docs`;

export function isApiHost(host: string): boolean {
  return API_HOSTS.includes(host) || host === 'localhost' || host === '127.0.0.1';
}
