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
import * as site from './site.js';

function withCors(res) {
  var h = new Headers(res.headers);
  Object.keys(proxy.CORS).forEach(function (k) { h.set(k, proxy.CORS[k]); });
  return new Response(res.body, { status: res.status, headers: h });
}

// The website, bundled from public/ (src/site.js): "/" is index.html, "/pricing" is pricing.html.
function page(req, path) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405, 'Method not allowed.');
  var clean = path.replace(/\/+$/, '') || '/index';
  var file = site.FILES[clean] || site.FILES[clean + '.html'];
  if (!file || clean.endsWith('.html') && clean !== path) file = null;
  if (!file) {
    var nf = new Headers(site.HEADERS);
    nf.set('content-type', 'text/html; charset=utf-8');
    return new Response('<!doctype html><title>Not found</title><p>Not found. <a href="/">Home</a></p>', { status: 404, headers: nf });
  }
  var h = new Headers(site.HEADERS);
  h.set('content-type', file.type);
  h.set('cache-control', /\.(css|js|svg)$/.test(clean) ? 'public, max-age=300' : 'no-cache');
  return new Response(req.method === 'HEAD' ? null : file.body, { status: 200, headers: h });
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
      return page(req, path);
    } catch (e) {
      console.error('watch-hub error:', e && e.name, e && e.message ? String(e.message).slice(0, 200) : '');
      return fail(500, 'Something went wrong. Try again.');
    }
  }
};
