// What the agent has learned about you from your answers and the settings chat ("Lunch is usually
// at Burger Barn", "No news cards at work"): short notes, kept on the phone, read into every prompt
// that writes or picks cards. You can read and delete them in settings.
var store = require('./store');

var KEY = 'ai.notes';
var MAX = 30;

// A note that names nothing ("a frequent stop at an unnamed location") teaches nothing, and an agent
// asked about it fills the gap with something made up. Never kept.
var VAGUE = /\b(unnamed|unknown|unidentified|unspecified|undisclosed|some|a certain)\s+(location|place|spot|address|stop|area)\b/i;
function vague(text) { return VAGUE.test(String(text || '')); }

function all() { return store.getJson(KEY, []).filter(function (n) { return !vague(n.text); }); }

function add(text) {
  text = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  if (!text || vague(text)) return null;
  var list = all().filter(function (n) { return n.text.toLowerCase() !== text.toLowerCase(); });
  list.unshift({ text: text, at: Date.now() });
  store.setJson(KEY, list.slice(0, MAX));
  return text;
}

// Removes the notes that contain these words (or the note at this 1-based position). Returns how many.
function remove(what) {
  var list = all(), before = list.length;
  if (typeof what === 'number') list.splice(what - 1, 1);
  else {
    var w = String(what || '').toLowerCase().trim();
    if (!w) return 0;
    list = list.filter(function (n) { return n.text.toLowerCase().indexOf(w) < 0; });
  }
  store.setJson(KEY, list);
  return before - list.length;
}

// For a prompt: "Notes about me: a; b; c" or ''.
// Your own answers, then what your assistant knows (knowledge.js): its notes about you, and what it
// says matters in the next day or two, which the face already shows as cards of its own.
function prompt() {
  var list = all(), out = '';
  if (list.length) out += ' Notes about me (from my answers): ' + list.map(function (n) { return n.text; }).join('; ') + '.';
  var k = require('./knowledge').kb();
  if (k.notes && k.notes.length) out += ' What my assistant knows about me: ' + k.notes.map(function (n) { return n.text; }).join('; ') + '.';
  if (k.items && k.items.length) out += ' Already on the face from my assistant (do not repeat): ' +
    k.items.slice(0, 12).map(function (it) { return it.title; }).join('; ') + '.';
  return out;
}

module.exports = { vague: vague, all: all, add: add, remove: remove, prompt: prompt };
