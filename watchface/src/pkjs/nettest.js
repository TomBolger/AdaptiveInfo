// "Test connections" in settings: one small request to each service the face uses, so a failure
// says which: the phone's internet, a host it can't reach, or a key Google or the AI company refuses.
// Keys go only to their own service, and are cut out of anything shown.
var net = require('./net');
var store = require('./store');

function check(name, method, url, opts, secret) {
  var t0 = Date.now();
  opts = Object.assign({ timeoutMs: 15000, full: true, retry: 0 }, opts);
  return net.request(method, url, opts).then(function (r) {
    var ms = Date.now() - t0, ok = r.status >= 200 && r.status < 300, why = '';
    if (!ok) {
      var j = null;
      try { j = JSON.parse(r.text); } catch (e) {}
      why = (j && j.error && (j.error.message || j.error.type)) || String(r.text || '').replace(/<[^>]*>/g, ' ').trim();
      why = 'HTTP ' + r.status + (why ? ': ' + String(why).slice(0, 140) : '');
    }
    return { name: name, ok: ok, ms: ms, detail: ok ? 'OK' : why };
  }, function (e) {
    return { name: name, ok: false, ms: Date.now() - t0, detail: e.message.replace(/ https?:\/\/\S+/, '') };
  }).then(function (r) {
    if (secret) r.detail = r.detail.split(secret).join('…');
    return r;
  });
}

function run() {
  var s = store.get(), q = [];
  q.push(check('Internet (google.com)', 'GET', 'https://www.google.com/generate_204'));
  q.push(check('OpenStreetMap router', 'GET', 'https://router.project-osrm.org/route/v1/driving/-0.1276,51.5072;-0.1200,51.5100?overview=false'));
  if (s.geminiKey)
    q.push(check('Gemini API key', 'GET', 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1&key=' + encodeURIComponent(s.geminiKey), {}, s.geminiKey));
  if (s.claudeKey)
    q.push(check('Claude API key', 'GET', 'https://api.anthropic.com/v1/models?limit=1',
                 { headers: { 'x-api-key': s.claudeKey, 'anthropic-version': '2026-10-21' } }, s.claudeKey));
  if (s.openaiKey)
    q.push(check('ChatGPT API key', 'GET', 'https://api.openai.com/v1/models', { headers: { Authorization: 'Bearer ' + s.openaiKey } }, s.openaiKey));
  if (s.mapsKey) {
    q.push(check('Maps Static API', 'GET', 'https://maps.googleapis.com/maps/api/staticmap?center=0,0&zoom=1&size=1x1&key=' +
                 encodeURIComponent(s.mapsKey), {}, s.mapsKey));
    q.push(check('Routes API', 'POST', 'https://routes.googleapis.com/directions/v2:computeRoutes', {
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': s.mapsKey, 'X-Goog-FieldMask': 'routes.duration' },
      body: JSON.stringify({ origin: { location: { latLng: { latitude: 51.5072, longitude: -0.1276 } } },
                             destination: { location: { latLng: { latitude: 51.5100, longitude: -0.1200 } } }, travelMode: 'DRIVE' })
    }, s.mapsKey));
  }
  return Promise.all(q);
}

module.exports = { run: run };
