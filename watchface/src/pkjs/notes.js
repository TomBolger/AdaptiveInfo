// What the agent has learned about you from your answers and the settings chat ("Lunch is usually
// at Burger Barn", "No news cards at work"): short notes, kept on the phone, read into every prompt
// that writes or picks cards. You can read and delete them in settings.
var store = require('./store');

var KEY = 'ai.notes';
var MAX = 30;

function all() { return store.getJson(KEY, []); }

function add(text) {
  text = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  if (!text) return null;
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
function prompt() {
  var list = all();
  return list.length ? ' Notes about me (from my answers): ' + list.map(function (n) { return n.text; }).join('; ') + '.' : '';
}

module.exports = { all: all, add: add, remove: remove, prompt: prompt };
