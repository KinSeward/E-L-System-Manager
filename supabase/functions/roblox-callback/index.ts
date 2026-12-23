import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const REDIRECT_URI = 'https://eomupoxepblzxpuydips.supabase.co/functions/v1/roblox-callback';
const GITHUB_PAGES_BASE = 'https://kinseward.github.io/E-L-System-Manager';

function successPage(status: string, username?: string, robloxId?: string) {
  const target = new URL(`${GITHUB_PAGES_BASE}/success.html`);
  target.searchParams.set('status', status);
  if (username) target.searchParams.set('username', username);
  if (robloxId) target.searchParams.set('id', robloxId);
  return Response.redirect(target, 302);
}

async function clearPendingVerification(state: string | null) {
  if (!state || state === 'web_preview') return;

  try {
    const supabase = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
    const { error } = await supabase.from('pending_verifications').delete().eq('state', state);
    if (error) throw error;
  } catch (error) {
    console.error('Failed to clear pending Roblox verification', error);
  }
}

Deno.serve(async (req) => {
  if (req.method !== 'GET') return new Response('Method not allowed', { status: 405 });

  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const oauthError = url.searchParams.get('error');

  if (oauthError || !code) {
    await clearPendingVerification(state);
    return successPage('cancelled');
  }

  try {
    const clientId = Deno.env.get('ROBLOX_CLIENT_ID') ?? '';
    const clientSecret = Deno.env.get('ROBLOX_CLIENT_SECRET') ?? '';
    if (!clientId || !clientSecret) throw new Error('Roblox OAuth credentials are not configured');

    const tokenRes = await fetch('https://apis.roblox.com/oauth/v1/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT_URI,
      }),
    });
    const tokenData = await tokenRes.json();
    if (!tokenRes.ok || !tokenData.access_token) {
      throw new Error(tokenData.error_description || 'Token exchange failed');
    }

    const userRes = await fetch('https://apis.roblox.com/oauth/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const robloxUser = await userRes.json();
    if (
      !userRes.ok ||
      typeof robloxUser.sub !== 'string' ||
      !/^\d+$/.test(robloxUser.sub) ||
      typeof robloxUser.preferred_username !== 'string' ||
      !robloxUser.preferred_username
    ) {
      throw new Error('Roblox user information request failed');
    }

    if (!state || state === 'web_preview') {
      return successPage('preview', robloxUser.preferred_username, robloxUser.sub);
    }

    const supabase = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
    const { data: pending, error: lookupError } = await supabase
      .from('pending_verifications')
      .select('discord_id, expires_at')
      .eq('state', state)
      .single();

    if (lookupError || !pending) return successPage('expired');
    const expiresAt = Date.parse(pending.expires_at);
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      await clearPendingVerification(state);
      return successPage('expired');
    }

    const { error: saveError } = await supabase.from('verified_users').upsert({
      discord_id: pending.discord_id,
      roblox_id: robloxUser.sub,
      roblox_username: robloxUser.preferred_username,
      oauth_state: state,
    });
    if (saveError) throw saveError;

    const { error: deleteError } = await supabase.from('pending_verifications').delete().eq('state', state);
    if (deleteError) console.error('Could not delete completed Roblox verification state', deleteError);

    return successPage('linked', robloxUser.preferred_username, robloxUser.sub);
  } catch (error) {
    console.error('OAuth error:', error);
    await clearPendingVerification(state);
    return successPage('error');
  }
});
