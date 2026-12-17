// Conversations with the agent, kept on the phone for the settings page: what you typed in the
// settings chat, the yes/no questions from the shake menu, and what the face did about them.
// Each: { id, at, kind: 'chat'|'shake'|'drive', title, msgs: [{ who: 'you'|'agent'|'face', text, at }] }.
var store = require('./store');

var KEY = 'ai.chats';
var MAX = 40, MAX_MSGS = 60;

function all() { return store.getJson(KEY, []); }
function save(list) { store.setJson(KEY, list.slice(0, MAX)); }

function start(kind, title) {
  var list = all(), c = { id: Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36), at: Date.now(), kind: kind, title: title || '', msgs: [] };
  list.unshift(c);
  save(list);
  return c.id;
}

function get(id) { return all().filter(function (c) { return c.id === id; })[0] || null; }

// hub: an answer from Watch Hub's AI as it wrote it (place tokens, no names put back): what it hears
// again on the next turn (talk.js).
function add(id, who, text, hub) {
  var list = all(), c = list.filter(function (x) { return x.id === id; })[0];
  if (!c) return;
  var m = { who: who, text: String(text).slice(0, 2000), at: Date.now() };
  if (typeof hub === 'string') m.hub = hub.slice(0, 2000);
  c.msgs.push(m);
  if (c.msgs.length > MAX_MSGS) c.msgs.shift();
  c.at = Date.now();
  if (!c.title && who === 'you') c.title = String(text).slice(0, 60);
  // most recent first
  list.sort(function (a, b) { return b.at - a.at; });
  save(list);
}

// Something the face did on its own that you'd want to see later (e.g. dropping a driving guess):
// added to the latest conversation of that kind within half an hour, else a new one.
function note(kind, text) {
  var c = all().filter(function (x) { return x.kind === kind && Date.now() - x.at < 30 * 60000; })[0];
  var id = c ? c.id : start(kind, kind === 'drive' ? 'Driving' : '');
  add(id, 'face', text);
  return id;
}

// The last few exchanges, as text for the agent's prompt.
function recent(n) {
  var out = [];
  all().slice(0, 6).forEach(function (c) {
    c.msgs.slice(-6).forEach(function (m) { out.push({ at: m.at, line: '[' + c.kind + '] ' + m.who + ': ' + m.text }); });
  });
  out.sort(function (a, b) { return b.at - a.at; });
  return out.slice(0, n || 12).reverse().map(function (x) { return x.line; });
}

module.exports = { all: all, start: start, get: get, add: add, note: note, recent: recent };
