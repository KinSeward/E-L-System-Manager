// Health checks for Grafana's alerts. Each check upserts its latest result into health_checks; Grafana posts to the
// staff channel when one is not ok, or when the heartbeat goes stale (the bot is down).
import { HealthCheck } from './database/models';
import { checkCloudKey } from './roblox';

const INTERVAL_MS = 5 * 60 * 1000;
const TUNNEL_TIMEOUT_MS = 15 * 1000;

type Check = () => Promise<string | null>;

async function expectOk(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(TUNNEL_TIMEOUT_MS) });
  const body = await response.text();
  if (!response.ok || body.trim() !== 'ok') throw new Error(`GET ${url} returned ${response.status}`);
}

const checks: Record<string, Check> = {
  heartbeat: async () => null,

  roblox_key: async () => {
    await checkCloudKey();
    return null;
  },

  // Goes out through Cloudflare and back to this bot's /health route on LEGAL_HOST, so a failure means the tunnel (run
  // by the admin user, not this bot) is down or misrouted.
  tunnel: async () => {
    const host = process.env.LEGAL_HOST ?? 'el.callistoinnovations.com';
    await expectOk(`https://${host}/health`);
    return null;
  },

  // Callisto Verify (a separate process on this machine, also behind the tunnel). /logging verify needs it.
  verify_service: async () => {
    const apiUrl = process.env.VERIFY_API_URL?.replace(/\/+$/, '');
    if (!apiUrl) return 'skipped: VERIFY_API_URL is not set';
    await expectOk(`${apiUrl}/health`);
    return null;
  },
};

async function runCheck(name: string, check: Check) {
  let ok = true;
  let detail: string | null;
  try {
    detail = await check();
  } catch (error) {
    ok = false;
    detail = (error instanceof Error ? error.message : String(error)).slice(0, 1000);
  }
  await HealthCheck.upsert({ name, ok, detail, checkedAt: new Date() }).catch((error) =>
    console.error(`Failed to record health check ${name}`, error),
  );
  if (!ok) console.log(`Health check ${name} failed: ${detail}`);
}

async function runAll() {
  await Promise.all(Object.entries(checks).map(([name, check]) => runCheck(name, check)));
}

let started = false;

/** Runs every check now and then every 5 minutes. Safe to call more than once. */
export function startHealthChecks() {
  if (started) return;
  started = true;
  void runAll();
  setInterval(() => void runAll(), INTERVAL_MS);
}
