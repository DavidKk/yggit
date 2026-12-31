import { defineApiRoute } from '@/initializer/controller'
import { completePlatformOAuthCallback, type PlatformOAuthCallbackResult } from '@/services/git/platform-oauth'

export const runtime = 'nodejs'

export const GET = defineApiRoute('get:/api/git/mr/oauth/callback', async ({ request }) => {
  const url = new URL(request.url)
  const code = url.searchParams.get('code') || undefined
  const state = url.searchParams.get('state') || undefined
  const error = url.searchParams.get('error_description') || url.searchParams.get('error') || undefined

  const result: PlatformOAuthCallbackResult = await completePlatformOAuthCallback({ code, state, error }).catch((err): PlatformOAuthCallbackResult => ({
    ok: false,
    mode: 'local',
    error: err instanceof Error ? err.message : 'OAuth callback failed',
  }))

  const payload = {
    type: 'yggit:mr_oauth_done',
    state: state || '',
    ok: result.ok,
    mode: result.mode,
    provider: result.provider,
    host: result.host,
    origin: result.origin,
    ...(result.mode === 'edge' && result.accessToken ? { accessToken: result.accessToken } : {}),
    ...(result.username ? { username: result.username } : {}),
    ...(result.teamDelegated ? { teamDelegated: true, code: result.code, redirectUri: result.redirectUri, codeVerifier: result.codeVerifier } : {}),
    ...(result.returnTo ? { returnTo: result.returnTo } : {}),
    ...(result.error ? { error: result.error } : {}),
  }

  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c')
  const statusText = result.returnTo
    ? result.ok
      ? 'Authorization complete. Returning…'
      : 'Authorization failed. Returning…'
    : result.ok
      ? 'Authorization complete. Closing tab…'
      : 'Authorization failed. Closing tab…'
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Yggit OAuth</title>
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; font: 13px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #52525b; background: #fafafa; }
  @media (prefers-color-scheme: dark) { body { color: #a1a1aa; background: #18181b; } }
</style>
</head>
<body>
<p>${statusText}</p>
<script>
(function () {
  var data = ${safeJson};
  if (data.returnTo && typeof data.returnTo === 'string' && data.returnTo.charAt(0) === '/' && data.returnTo.charAt(1) !== '/') {
    try {
      window.sessionStorage.setItem('yggit:pending_oauth_return', JSON.stringify(data));
    } catch (e) {}
    window.location.replace(data.returnTo);
    return;
  }
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      var bc = new BroadcastChannel('yggit:mr_oauth_channel');
      bc.postMessage(data);
      bc.close();
    }
  } catch (e) {}
  try {
    window.localStorage.setItem('yggit:mr_oauth_result', JSON.stringify(data));
    window.localStorage.removeItem('yggit:mr_oauth_result');
  } catch (e) {}
  try {
    if (window.opener && !window.opener.closed) {
      window.opener.postMessage(data, window.location.origin);
    }
  } catch (e) {}
  try { window.close(); } catch (e) {}
  setTimeout(function () {
    try { window.close(); } catch (e) {}
  }, 120);
})();
</script>
</body>
</html>`

  return new Response(html, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
})
