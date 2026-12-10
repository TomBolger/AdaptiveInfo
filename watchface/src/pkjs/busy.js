// "The agent is thinking": counts asks in flight (your Gemini account or your API key) so the
// watch can show bouncing dots while cards are on their way.
var n = 0, listener = null;

function set(k) {
  var was = n > 0;
  n = Math.max(0, k);
  if (listener && was !== n > 0) listener(n > 0);
}

// Wraps a promise: busy until it settles, whatever the outcome.
function track(p) {
  set(n + 1);
  return p.then(function (v) { set(n - 1); return v; }, function (e) { set(n - 1); throw e; });
}

module.exports = {
  track: track,
  busy: function () { return n > 0; },
  onChange: function (fn) { listener = fn; },
  _reset: function () { n = 0; listener = null; }
};
