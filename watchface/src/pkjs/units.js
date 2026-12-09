// The user's units from the built-in preferences/units source, with a settings override.
var store = require('./store');
var prefs = { temperature: null, distance: null, clock: null };

function start() {
  if (typeof Pebble === 'undefined' || typeof Pebble.subscribeToSource !== 'function') return;
  try {
    Pebble.subscribeToSource({
      category: 'preferences', item: 'units',
      onData: function (env) {
        var p = (env.instances && env.instances[0] && env.instances[0].properties) || {};
        function t(k) { return p[k] && p[k].shortText && p[k].shortText.text; }
        prefs.temperature = t('temperature');
        prefs.distance = t('distance');
        prefs.clock = t('clock');
      },
      onError: function () {}
    });
  } catch (e) {}
}

function imperial() {
  var s = store.get().units;
  if (s === 'metric') return false;
  if (s === 'imperial') return true;
  if (prefs.distance) return prefs.distance === 'mi';
  if (prefs.temperature) return prefs.temperature.indexOf('F') !== -1;
  var lang = (typeof navigator !== 'undefined' && navigator.language) || 'en-US';
  return /^en-(US|LR|MM)/.test(lang);
}

module.exports = { start: start, imperial: imperial };
