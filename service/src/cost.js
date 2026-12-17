// What one proxied request cost us, from prices.js, in integer micro-dollars (rounded up).
//
// Gemini: tokens from usageMetadata (generateContent, also the last one in a stream) or `usage`
// (interactions), plus one grounding charge when Google Search was used. Maps: the SKU the request
// could trigger, judged from its field mask (and, for Routes, its options), always the highest
// possible. Text-to-Speech: characters sent, at the voice type's price.

import { GEMINI, SEARCH, MAPS, TTS, PLACES_FIELDS, ROUTES_ENTERPRISE_FIELDS } from './prices.js';

export function modelId(m) { return String(m || '').replace(/^models\//, '').trim(); }

export function geminiOffered(model) { return Object.prototype.hasOwnProperty.call(GEMINI, modelId(model)); }

export function geminiRates(model, at) {
  var m = GEMINI[modelId(model)];
  if (!m) return null;
  var day = new Date(at).toISOString().slice(0, 10);
  for (var i = 0; i < m.periods.length; i++) {
    var p = m.periods[i];
    if ((!p.from || day >= p.from) && (!p.until || day < p.until)) return p;
  }
  return m.periods[m.periods.length - 1];
}

// Up to a whole micro-dollar (a hair of float noise doesn't round up).
function up(x) { return x > 1e-9 ? Math.ceil(x - 1e-9) : 0; }

function n(v) { var x = Number(v); return isFinite(x) && x > 0 ? x : 0; }

function sumModality(list, modality, key) {
  var t = 0;
  (Array.isArray(list) ? list : []).forEach(function (d) {
    if (d && String(d.modality || '').toUpperCase() === modality) t += n(d[key]);
  });
  return t;
}

// usageMetadata (generateContent) -> common token counts.
export function fromUsageMetadata(u) {
  u = u || {};
  return {
    prompt: n(u.promptTokenCount), cached: n(u.cachedContentTokenCount), toolUse: n(u.toolUsePromptTokenCount),
    audio: sumModality(u.promptTokensDetails, 'AUDIO', 'tokenCount'),
    output: n(u.candidatesTokenCount), thoughts: n(u.thoughtsTokenCount)
  };
}

// usage (interactions) -> common token counts.
export function fromInteractionUsage(u) {
  u = u || {};
  return {
    prompt: n(u.total_input_tokens), cached: n(u.total_cached_tokens), toolUse: n(u.total_tool_use_tokens),
    audio: sumModality(u.input_tokens_by_modality, 'AUDIO', 'tokens'),
    output: n(u.total_output_tokens), thoughts: n(u.total_thought_tokens)
  };
}

// Did a generateContent response (or stream chunk) use Google Search?
export function chunkGrounded(obj) {
  var c = obj && obj.candidates;
  if (!Array.isArray(c)) return false;
  return c.some(function (x) {
    var g = x && x.groundingMetadata;
    return !!(g && ((Array.isArray(g.webSearchQueries) && g.webSearchQueries.length) ||
                    (Array.isArray(g.groundingChunks) && g.groundingChunks.length) || g.searchEntryPoint));
  });
}

export function interactionGrounded(obj) {
  var g = obj && obj.usage && obj.usage.grounding_tool_count;
  return Array.isArray(g) && g.some(function (x) { return x && /search/i.test(String(x.type)) && n(x.count) > 0; });
}

// -> {micros, sku, units}
export function geminiCost(model, tokens, grounded, at) {
  var r = geminiRates(model, at);
  if (!r) return { micros: 0, sku: 'gemini:' + modelId(model), units: 0 };
  var t = tokens || {};
  var fresh = Math.max(0, t.prompt - t.cached);
  var audio = Math.min(t.audio, fresh);
  // $ per 1M tokens is exactly micro-dollars per token.
  var micros = (fresh - audio) * r.input + audio * (r.audio || r.input) + t.toolUse * r.input +
               t.cached * r.cache + (t.output + t.thoughts) * r.output;
  if (grounded) micros += SEARCH[GEMINI[modelId(model)].search].perThousand * 1000;
  return { micros: up(micros), sku: 'gemini:' + modelId(model) + (grounded ? '+search' : ''),
           units: t.prompt + t.toolUse + t.output + t.thoughts };
}

export function mapsCost(sku) {
  var p = MAPS[sku];
  return { micros: p ? up(p.perThousand * 1000) : 0, sku: sku, units: 1 };
}

function maskFields(mask) {
  return String(mask || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
}

// Places SKU for text|nearby|details from the field mask; the highest tier any field can trigger.
export function placesSku(kind, mask) {
  var spec = PLACES_FIELDS[kind], fields = maskFields(mask), top = spec.order[spec.order.length - 1];
  var rank = -1;
  fields.forEach(function (f) {
    if (kind !== 'details') f = f.replace(/^places\./, '');
    var head = f.split('.')[0];
    var tier = spec.fields[head] || top;          // unknown fields and "*" bill at the top tier
    rank = Math.max(rank, spec.order.indexOf(tier));
  });
  if (rank < 0) rank = spec.order.length - 1;      // no mask: Google refuses it, but never under-charge
  return 'places.' + kind + '.' + spec.order[rank];
}

// A mask field could return an Enterprise-only field if it names one, or any parent of one.
function routesMaskEnterprise(mask) {
  return maskFields(mask).some(function (f) {
    if (f === '*' || f === 'routes' || f === 'routes.*') return true;
    var g = f.replace(/\.\*$/, '');
    return ROUTES_ENTERPRISE_FIELDS.some(function (e) { return e === g || e.indexOf(g + '.') === 0 || g.indexOf(e + '.') === 0; });
  });
}

function hasModifier(w) {
  return !!(w && typeof w === 'object' && (w.sideOfRoad || w.vehicleStopover ||
            (w.location && w.location.heading != null)));
}

// Routes computeRoutes SKU from its options and field mask (Routes SKU details page).
export function routesSku(mask, body) {
  var b = body && typeof body === 'object' ? body : {};
  var extra = Array.isArray(b.extraComputations) ? b.extraComputations : [];
  var vehicle = b.routeModifiers && b.routeModifiers.vehicleInfo;
  if (routesMaskEnterprise(mask) || extra.indexOf('TRAFFIC_ON_POLYLINE') >= 0 || extra.indexOf('TOLLS') >= 0 ||
      b.travelMode === 'TWO_WHEELER' || (vehicle && vehicle.vehicleType && /TRUCK|LARGE|BUS/i.test(vehicle.vehicleType)) ||
      (b.routeModifiers && Array.isArray(b.routeModifiers.tollPasses) && b.routeModifiers.tollPasses.length)) {
    return 'routes.enterprise';
  }
  var mids = Array.isArray(b.intermediates) ? b.intermediates : [];
  if (b.routingPreference === 'TRAFFIC_AWARE' || b.routingPreference === 'TRAFFIC_AWARE_OPTIMAL' ||
      b.optimizeWaypointOrder === true || b.optimizeWaypointOrder === 'true' || mids.length > 10 ||
      hasModifier(b.origin) || hasModifier(b.destination) || mids.some(hasModifier)) {
    return 'routes.pro';
  }
  return 'routes.essentials';
}

// Text-to-Speech: characters (code points, SSML tags count except <mark>) at the voice type's price.
// -> {micros, sku, units} or {error}
export function ttsCost(body) {
  var b = body && typeof body === 'object' ? body : {};
  var input = b.input || {}, voice = b.voice || {};
  if (voice.modelName || voice.model_name || voice.customVoice || voice.custom_voice || voice.voiceClone || voice.voice_clone) {
    return { error: 'This voice type is not offered.' };
  }
  var text;
  if (typeof input.text === 'string') text = input.text;
  else if (typeof input.ssml === 'string') text = input.ssml.replace(/<mark\b[^>]*\/?>(\s*<\/mark>)?/gi, '');
  else if (typeof input.markup === 'string') text = input.markup;
  else return { error: 'Send input.text or input.ssml.' };
  var name = String(voice.name || '');
  var type = /Studio/i.test(name) ? 'studio'
    : /Chirp3?-HD|Chirp|Journey/i.test(name) ? 'chirp3hd'
    : /Polyglot/i.test(name) ? 'polyglot'
    : /Neural2|News|Casual/i.test(name) ? 'neural2'
    : /Wavenet/i.test(name) ? 'wavenet'
    : /Standard/i.test(name) ? 'standard'
    : 'chirp3hd';
  var chars = Array.from(text).length;
  return { micros: up(chars * TTS[type].perMillion), sku: 'tts.' + type, units: chars };
}

// Pull complete top-level JSON objects out of a stream of text, whatever surrounds them: SSE
// ("data: {...}\n\n") and the streamed JSON array ("[{...},\n{...}]") alike. feed() returns the
// objects completed by this piece of text.
export function objectScanner() {
  var depth = 0, inStr = false, escp = false, buf = '';
  return function feed(text) {
    var out = [];
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (depth > 0) buf += ch;
      if (inStr) {
        if (escp) escp = false;
        else if (ch === '\\') escp = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"' && depth > 0) { inStr = true; continue; }
      if (ch === '{') {
        if (depth === 0) buf = '{';
        depth++;
      } else if (ch === '}' && depth > 0) {
        depth--;
        if (depth === 0) {
          try { out.push(JSON.parse(buf)); } catch (e) { /* not JSON: skip */ }
          buf = '';
        }
      }
    }
    return out;
  };
}
