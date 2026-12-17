// Watch Hub: a Cloudflare Worker with a D1 database. One sign-in and prepaid, at-cost credit for the
// AdaptiveInfo watchface, Billy and Pebble Maps; the developer API keys stay here.
//
//   /p/<service>/<path>   the proxy to Google (proxy.js), device token
//   /v1/...               accounts, devices, billing, admin (api.js), session or device token
//   /stripe/webhook       Stripe events (billing.js)
//   /link/<token>         one-time sign-in link for the website
//   everything else       the website (public/)
//
// Nothing here logs request or response bodies, tokens or email addresses.

import { fail } from './util.js';
import * as proxy from './proxy.js';
import * as api from './api.js';
import * as billing from './billing.js';

function withCors(res) {
  var h = new Headers(res.headers);
  Object.keys(proxy.CORS).forEach(function (k) { h.set(k, proxy.CORS[k]); });
  return new Response(res.body, { status: res.status, headers: h });
}

export default {
  async fetch(req, env, ctx) {
    var url = new URL(req.url), path = url.pathname, m;
    try {
      if (req.method === 'OPTIONS' && (path.indexOf('/p/') === 0 || path.indexOf('/v1/') === 0)) return proxy.preflight();
      if ((m = /^\/p\/([a-z]+)\/(.+)$/.exec(path))) {
        return await proxy.handle(req, env, ctx, m[1], m[2].replace(/%3A/gi, ':'));
      }
      if (path.indexOf('/v1/') === 0) return withCors(await api.route(req, env, ctx, path));
      if (path === '/stripe/webhook' && req.method === 'POST') return await billing.webhook(req, env);
      if ((m = /^\/link\/(hl_[A-Za-z0-9_-]{20,80})$/.exec(path))) {
        if (req.method === 'GET') return api.linkPage(m[1]);
        if (req.method === 'POST') return await api.useLink(req, env, m[1]);
      }
      if (env.ASSETS) return env.ASSETS.fetch(req);
      return fail(404, 'Not found.');
    } catch (e) {
      console.error('watch-hub error:', e && e.name, e && e.message ? String(e.message).slice(0, 200) : '');
      return fail(500, 'Something went wrong. Try again.');
    }
  }
};
