// Google sign-in for the face, through the relay's Google Cloud OAuth client (Gmail, Calendar and Tasks,
// read-only). The client secret lives here as a Worker secret (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET),
// never in the face. The sign-in itself stays on the phone:
//
//   GET  /google/config     the client id and redirect address the phone builds its sign-in link from
//   GET  /google/callback   Google sends the browser here after you approve; the one-time code is held
//                           for ten minutes under a hash of the phone's random `state`
//   POST /google/claim      the phone: {state, verifier} -> takes the code and trades it (with its PKCE
//                           verifier) for tokens, which go straight back to the phone
//   POST /google/refresh    the phone: {refresh_token} -> a fresh access token
//
// Tokens pass through on their way to the phone and are never stored here; the held code is useless
// without the verifier, which only the phone has.

var TOKEN_URL = 'https://oauth2.googleapis.com/token';
var HOLD_MS = 10 * 60000;

function json(data, status) {
  return new Response(JSON.stringify(data), { status: status || 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}

function page(title, text) {
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  return new Response('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + '</title>' +
    '<body style="font:17px/1.5 system-ui,sans-serif;background:#101317;color:#e8eaed;padding:32px 24px;max-width:520px;margin:auto">' +
    '<h2 style="margin:0 0 12px">' + esc(title) + '</h2><p>' + esc(text) + '</p></body>',
    { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
}

function okState(s) { return typeof s === 'string' && /^[a-f0-9]{32,64}$/.test(s); }
function okVerifier(v) { return typeof v === 'string' && /^[A-Za-z0-9._~-]{43,128}$/.test(v); }

// The signed-in address, from the id token Google sent with the tokens (read, not trusted for anything
// but showing it in settings).
function emailOf(idToken) {
  try {
    var part = String(idToken || '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    while (part.length % 4) part += '=';
    return String(JSON.parse(atob(part)).email || '').slice(0, 120);
  } catch (e) { return ''; }
}

async function token(env, fields, doFetch) {
  var form = new URLSearchParams(Object.assign({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET }, fields));
  var r = await doFetch(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() });
  var j = {};
  try { j = await r.json(); } catch (e) { j = {}; }
  return { status: r.status, body: j };
}

// hold(stateHash, value) / take(stateHash) keep the one-time code in a Durable Object of its own.
async function route(req, env, path, ctx) {
  var url = new URL(req.url), doFetch = ctx.fetch || fetch;
  var configured = !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
  var redirect = url.origin + '/google/callback';

  if (path === '/google/config') {
    return json({ configured: configured, client_id: configured ? env.GOOGLE_CLIENT_ID : null, redirect_uri: redirect });
  }

  if (path === '/google/callback') {
    var state = url.searchParams.get('state'), code = url.searchParams.get('code'), error = url.searchParams.get('error');
    if (!okState(state)) return page('That link didn\'t come from the watchface', 'Start again from the AdaptiveInfo settings: Your AI, Google account.');
    await ctx.hold(await ctx.hash(state), { code: code ? String(code).slice(0, 512) : null, error: error ? String(error).slice(0, 80) : null, at: Date.now() });
    if (!code) return page('Not signed in', error === 'access_denied' ? 'You said no, so the watchface won\'t read your Google account. Go back to the AdaptiveInfo settings to try again.'
                                                                   : 'Google said: ' + (error || 'no code') + '. Go back to the AdaptiveInfo settings to try again.');
    return page('Signed in', 'Go back to the AdaptiveInfo settings: they finish signing in by themselves in a few seconds. You can close this page.');
  }

  if (path === '/google/claim' && req.method === 'POST') {
    if (!configured) return json({ error: 'This relay has no Google sign-in set up.' }, 501);
    var input = await req.json().catch(function () { return {}; });
    if (!okState(input.state) || !okVerifier(input.verifier)) return json({ error: 'bad request' }, 400);
    var held = await ctx.take(await ctx.hash(input.state));
    if (!held || Date.now() - held.at > HOLD_MS) return json({ waiting: true });
    if (!held.code) return json({ error: held.error === 'access_denied' ? 'You didn\'t allow it.' : 'Google said: ' + (held.error || 'no code') }, 400);
    var t = await token(env, { grant_type: 'authorization_code', code: held.code, code_verifier: input.verifier, redirect_uri: redirect }, doFetch);
    if (t.status !== 200 || !t.body.access_token) return json({ error: 'Google refused the sign-in: ' + (t.body.error_description || t.body.error || t.status) }, 400);
    return json({ access_token: t.body.access_token, expires_in: t.body.expires_in || 3600, refresh_token: t.body.refresh_token || null,
                  scope: t.body.scope || '', email: emailOf(t.body.id_token) });
  }

  if (path === '/google/refresh' && req.method === 'POST') {
    if (!configured) return json({ error: 'This relay has no Google sign-in set up.' }, 501);
    var inp = await req.json().catch(function () { return {}; });
    if (typeof inp.refresh_token !== 'string' || inp.refresh_token.length < 20 || inp.refresh_token.length > 512) return json({ error: 'bad request' }, 400);
    var r = await token(env, { grant_type: 'refresh_token', refresh_token: inp.refresh_token }, doFetch);
    if (r.status === 400 && /invalid_grant/.test(r.body.error || '')) return json({ error: 'expired' }, 401);
    if (r.status !== 200 || !r.body.access_token) return json({ error: 'Google: ' + (r.body.error_description || r.body.error || r.status) }, 502);
    return json({ access_token: r.body.access_token, expires_in: r.body.expires_in || 3600, scope: r.body.scope || '' });
  }
  return null;
}

export { route, emailOf, HOLD_MS };
