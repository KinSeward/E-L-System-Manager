import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const REDIRECT_URI = 'https://eomupoxepblzxpuydips.supabase.co/functions/v1/roblox-callback';
const GITHUB_PAGES_BASE = 'https://kinseward.github.io/E-L-System-Manager';

function successPage(
  status: string,
  username?: string,
  robloxId?: string,
  failureStage?: string,
  diagnosticCode?: string,
  diagnosticHint?: string,
) {
  const target = new URL(`${GITHUB_PAGES_BASE}/success.html`);
  target.searchParams.set('status', status);
  if (username) target.searchParams.set('username', username);
  if (robloxId) target.searchParams.set('id', robloxId);
  if (failureStage) target.searchParams.set('stage', failureStage);
  if (diagnosticCode) target.searchParams.set('diagnostic_code', diagnosticCode);
  if (diagnosticHint) target.searchParams.set('diagnostic_hint', diagnosticHint);
  return Response.redirect(target, 302);
}

function getDiagnosticHint(message: string) {
  const normalized = message.toLowerCase();
  if (/invalid.*api key|unauthorized|\b401\b|jwt/.test(normalized)) return 'auth';
  if (/permission|forbidden|row.level security|\b403\b/.test(normalized)) return 'permissions';
  if (/schema cache|does not exist|not found|pgrst20[56]/.test(normalized)) return 'schema';
  if (/fetch failed|network|timeout|connection/.test(normalized)) return 'network';
  return 'unknown';
}

function getSupabaseClient() {
  const url = Deno.env.get('SUPABASE_URL');
  const legacyServiceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const secretKeysJson = Deno.env.get('SUPABASE_SECRET_KEYS');
  if (!url) {
    throw new Error('Supabase URL is not available in the Edge Function environment');
  }

  if (secretKeysJson) {
    let secretKeys: unknown;
    try {
      secretKeys = JSON.parse(secretKeysJson);
    } catch {
      throw new Error('Supabase secret keys are not valid JSON');
    }

    if (typeof secretKeys !== 'object' || secretKeys === null || !('default' in secretKeys)) {
      throw new Error('Supabase secret key named "default" is not available');
    }
    const secretKey = secretKeys.default;
    if (typeof secretKey !== 'string' || !secretKey) {
      throw new Error('Supabase secret key named "default" is not available');
    }
    return createClient(url, secretKey);
  }

  if (legacyServiceRoleKey) return createClient(url, legacyServiceRoleKey);
  throw new Error('Supabase secret key is not available in the Edge Function environment');
}

async function clearPendingVerification(state: string | null) {
  if (!state || state === 'web_preview') return;

  try {
    const supabase = getSupabaseClient();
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

  let failureStage = 'oauth_configuration';
  try {
    const clientId = Deno.env.get('ROBLOX_CLIENT_ID') ?? '';
    const clientSecret = Deno.env.get('ROBLOX_CLIENT_SECRET') ?? '';
    if (!clientId || !clientSecret) throw new Error('Roblox OAuth credentials are not configured');

    failureStage = 'token_exchange';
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

    failureStage = 'roblox_userinfo';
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

    failureStage = 'supabase_client_config';
    const supabase = getSupabaseClient();
    failureStage = 'pending_lookup';
    const { data: pending, error: lookupError } = await supabase
      .from('pending_verifications')
      .select('discord_id, expires_at')
      .eq('state', state)
      .maybeSingle();

    if (lookupError) {
      console.error('Pending verification lookup failed', {
        code: lookupError.code,
        message: lookupError.message,
      });
      return successPage(
        'error',
        undefined,
        undefined,
        failureStage,
        lookupError.code || 'no_code',
        getDiagnosticHint(lookupError.message),
      );
    }
    if (!pending) {
      console.warn('No pending verification row matched the callback state');
      return successPage('expired');
    }

    const expiresAt = Date.parse(pending.expires_at);
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      console.warn('Pending verification row has no valid future expiry');
      await clearPendingVerification(state);
      return successPage('expired');
    }

    failureStage = 'verified_user_save';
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
    const errorName = error instanceof Error ? error.name : 'unknown_error';
    const errorMessage = error instanceof Error ? error.message : '';
    return successPage(
      'error',
      undefined,
      undefined,
      failureStage,
      errorName,
      getDiagnosticHint(errorMessage),
    );
  }
});
