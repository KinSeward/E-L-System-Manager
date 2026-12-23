// Small web server for the legal pages, the public token API (src/lib/api) and the Callisto Verify webhook. The legal
// pages and the API are reached through the Cloudflare Tunnel (LEGAL_HOST / API_HOST pointing at this port).
// Roblox verification itself lives in Callisto Verify (verify.callistoinnovations.com), a separate service.
import { applyVerifyEvent } from '../../features/logging/applyLink';
import { apiApp } from '../api/app';
import { API_DOCS_URL, isApiHost } from '../api/limits';
import { type VerifyEvent, getVerifyConfig, isValidWebhook } from '../verifyService';

const DISCORD_INVITE = 'https://discord.gg/altezpi';
const POLICY_UPDATED = '13 November 2026';

function htmlResponse(html: string, status: number): Response {
  return new Response(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

const PRIVACY_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Privacy Policy</title>
<style>
  body { margin: 0; background: #14110d; color: #f1ebe1; font-family: system-ui, sans-serif; line-height: 1.6; }
  main { max-width: 42rem; margin: 0 auto; padding: 3rem 1rem 4rem; }
  h1 { color: #a77a2a; font-size: 1.75rem; margin-bottom: 0.25rem; }
  h2 { color: #a77a2a; font-size: 1.15rem; margin-top: 2rem; }
  .updated { color: #a89f92; font-size: 0.9rem; margin-top: 0; }
  a { color: #d4a24c; }
  li { margin-bottom: 0.35rem; }
</style>
</head>
<body><main>
<h1>Privacy Policy</h1>
<p class="updated">Last updated ${POLICY_UPDATED}</p>

<p>This policy explains what the Engineering Logistics Discord bot (“the bot”) collects, why, and what you can do about it. The bot is run for members of our <a href="https://discord.gg/altezpi">Discord community</a>.</p>

<h2>What we collect</h2>
<ul>
  <li><strong>Discord account information:</strong> your Discord user ID, and the server roles needed to run commands and assign ranks.</li>
  <li><strong>Roblox account information:</strong> if you link an account with <code>/logging verify</code>, your Roblox user ID and username, confirmed through Roblox's official sign-in (OAuth). We never see your Roblox password, and we do not keep the access token Roblox returns once the check is done.</li>
  <li><strong>Activity records:</strong> tokens, job and log counts, medals, exam and trainee progress, temporary roles, suspensions, shop purchases and casino balances and history.</li>
  <li><strong>Messages in log channels:</strong> the bot reads messages posted in designated logging channels (for example “Token Log” and “Build Log” posts) to record the activity they describe. It does not store the content of other messages.</li>
</ul>

<h2>How we use it</h2>
<p>We use this information only to run the bot's features: tracking activity and rewards, managing ranks and roles, moderation, and linking your Discord and Roblox accounts. We do not sell your data, share it with advertisers, or use it for anything unrelated to the community.</p>

<h2>Who can see it</h2>
<p>Your records are stored in a private database that only the bot's operators can access. Some information, such as token totals, ranks or leaderboards, may be shown to other members inside the Discord server. Data passes through Discord and Roblox when the bot talks to them, and their own privacy policies apply to that.</p>

<h2>How long we keep it</h2>
<p>We keep your records while you are part of the community. Unfinished Roblox verifications are held in memory only and are discarded after 10 minutes.</p>

<h2>Your choices</h2>
<p>You can ask us to show you, correct, or delete the data held about you, or to unlink your Roblox account. Contact the staff team through our <a href="https://discord.gg/altezpi">Discord server</a>. Deleting your data may reset your progress, tokens and balances.</p>

<h2>Changes</h2>
<p>If this policy changes, we will update the date at the top of this page.</p>
<p>See also our <a href="/terms">Terms of Service</a>.</p>
</main></body>
</html>`;

const TERMS_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Terms of Service</title>
<style>
  body { margin: 0; background: #14110d; color: #f1ebe1; font-family: system-ui, sans-serif; line-height: 1.6; }
  main { max-width: 42rem; margin: 0 auto; padding: 3rem 1rem 4rem; }
  h1 { color: #a77a2a; font-size: 1.75rem; margin-bottom: 0.25rem; }
  h2 { color: #a77a2a; font-size: 1.15rem; margin-top: 2rem; }
  .updated { color: #a89f92; font-size: 0.9rem; margin-top: 0; }
  a { color: #d4a24c; }
  li { margin-bottom: 0.35rem; }
</style>
</head>
<body><main>
<h1>Terms of Service</h1>
<p class="updated">Last updated ${POLICY_UPDATED}</p>

<p>These terms apply when you use the Engineering Logistics Discord bot (“the bot”) in our <a href="${DISCORD_INVITE}">Discord community</a>. By using the bot, you agree to them.</p>

<h2>Eligibility</h2>
<p>You must follow <a href="https://discord.com/terms">Discord's Terms of Service</a> and, if you link a Roblox account, <a href="https://en.help.roblox.com/hc/articles/115004647846">Roblox's Terms of Use</a>, including their minimum age requirements.</p>

<h2>Acceptable use</h2>
<ul>
  <li>Use the bot only as intended. Don't exploit bugs, automate commands, or try to get tokens, ranks, medals or balances you didn't earn.</li>
  <li>Only link a Roblox account that belongs to you.</li>
  <li>Don't submit false or misleading logs.</li>
  <li>Don't try to disrupt, overload or gain unauthorised access to the bot or its systems.</li>
</ul>
<p>Report bugs to the staff team instead of using them.</p>

<h2>Tokens, shop and casino</h2>
<p>Tokens, credits, casino balances and shop items are virtual and exist only within this community. They have no real-world monetary value and can't be sold, traded for money, or exchanged for Robux. The casino is a game played only with these virtual balances. Staff may adjust, reset or remove balances and items, for example to fix errors or reverse abuse.</p>

<h2>Moderation</h2>
<p>Staff may limit or remove your access to the bot, remove roles, suspend you or reset your records if you break these terms or the server's rules.</p>

<h2>No guarantees</h2>
<p>The bot is provided “as is” by community volunteers. We don't promise it will always be available or free of errors, and data may be lost. To the extent the law allows, we are not responsible for any loss that comes from using the bot.</p>

<h2>Privacy</h2>
<p>Our <a href="/privacy">Privacy Policy</a> explains what data the bot collects and how it is used.</p>

<h2>Changes</h2>
<p>We may update these terms. If we do, we will change the date at the top of this page. If you keep using the bot after a change, you accept the new terms.</p>

<h2>Contact</h2>
<p>Questions? Reach the staff team through our <a href="${DISCORD_INVITE}">Discord server</a>.</p>
</main></body>
</html>`;

const LEGAL_HOST = (process.env.LEGAL_HOST ?? 'el.callistoinnovations.com').toLowerCase();

/**
 * POST /hooks/verify: link events from Callisto Verify, signed with VERIFY_WEBHOOK_SECRET. The reply's `message` is
 * shown to the member on the verify site when they started from Discord.
 */
export async function handleVerifyWebhook(request: Request): Promise<Response> {
  const config = getVerifyConfig();
  if (!config) return Response.json({ error: 'not_configured' }, { status: 503 });
  const body = await request.text();
  if (!isValidWebhook(config.webhookSecret, body, request.headers.get('x-verify-timestamp'), request.headers.get('x-verify-signature'))) {
    return Response.json({ error: 'bad_signature' }, { status: 401 });
  }
  let event: VerifyEvent;
  try {
    event = JSON.parse(body) as VerifyEvent;
  } catch {
    return Response.json({ error: 'bad_body' }, { status: 400 });
  }
  try {
    return Response.json(await applyVerifyEvent(event));
  } catch (err) {
    console.error(`Failed to apply Callisto Verify ${event.type} for ${event.discordId}: ${err}`);
    return Response.json({ error: 'failed' }, { status: 500 }); // the service retries
  }
}

/**
 * Starts the web server: the token API (/api on API_HOST), the Callisto Verify webhook and the legal pages.
 * Returns whether verification through Callisto Verify is available.
 */
export function startWebServer(): boolean {
  const verifyConfigured = getVerifyConfig() !== null;
  if (!verifyConfigured) {
    console.log('Callisto Verify is not configured (VERIFY_API_URL, VERIFY_API_KEY, VERIFY_WEBHOOK_SECRET): /logging verify is unavailable.');
  }
  const port = Number(process.env.PORT) || 3000;
  Bun.serve({
    port,
    async fetch(request) {
      const url = new URL(request.url);
      const host = (request.headers.get('host') ?? url.hostname).split(':')[0].toLowerCase();
      // The token API lives at API_HOST/api (el.callistoinnovations.com/api by default), next to the legal pages.
      if (isApiHost(host) && (url.pathname === '/api' || url.pathname.startsWith('/api/'))) return apiApp.fetch(request);
      // Callisto Verify runs on this machine and calls http://127.0.0.1:PORT/hooks/verify. Requests are signed, so the
      // route is safe on any host.
      if (url.pathname === '/hooks/verify') {
        return request.method === 'POST' ? handleVerifyWebhook(request) : new Response('Method not allowed', { status: 405 });
      }
      if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 });
      // Checked through the tunnel by src/lib/health.ts.
      if (url.pathname === '/health') return new Response('ok');
      // The legal pages live on their own hostname (e.g. el.callistoinnovations.com).
      if (host === LEGAL_HOST) {
        if (url.pathname === '/privacy' || url.pathname === '/privacy-policy') return htmlResponse(PRIVACY_HTML, 200);
        if (url.pathname === '/terms' || url.pathname === '/tos') return htmlResponse(TERMS_HTML, 200);
        if (url.pathname === '/') return Response.redirect(DISCORD_INVITE, 302);
        return new Response('Not found', { status: 404 });
      }
      if (url.pathname === '/') return Response.redirect(DISCORD_INVITE, 302);
      return new Response('Not found', { status: 404 });
    },
  });
  console.log(`Web server listening on port ${port}; token API docs at ${API_DOCS_URL}`);
  return verifyConfigured;
}
