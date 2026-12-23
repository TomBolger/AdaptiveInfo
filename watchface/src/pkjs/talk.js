// Talking to the agent that runs the face.
//
// The shake menu is a chat (menu.c): replies are offered one at a time, a shake sends one, waiting
// moves to the next and never changes anything. A "no" can only lead to another question or end with
// nothing changed (clean() enforces it whatever the agent writes). When the menu opens, the agent is
// shown what's on the screen and writes a small tree of yes/no questions in one quick call ("Going out
// for lunch?" → "To Burger Barn?" → route there), and the chat starts with its first question. At most 3 questions on any path. With no AI key, or if it's slow, simple rules
// write the tree instead. Taking cards away has its own menu ("Dismiss a card?", on the watch).
//
// The settings chat (and dictation, where the watch can do it): plain English, answered by the same
// agent with tools that change what the face does: card scores, notes about you, hidden cards, the
// driving destination, saved places and a few settings.
//
// Both are kept in chats.js so you can read them back in settings. index.js supplies env:
//   screen() → { time, ctx, why, driving, dest, cards:[{n,title,body,rate}], places:[...], next, hidden:[...] }
//   act(action, cards) → a sentence saying what it did ('' if nothing); cards: what "card 2" means
//   send(msg)   → a CMD_ASK message to the watch: { qText, qId, qIcon } or { qSay }
//
// On Watch Hub's AI (agent.hosted()) the agent sees the screen through privacy.forHub('talk'):
// private cards as labels, saved places as tokens it answers in (put back here), the calendar as
// times, and nothing the face knows about you. What you say or dictate goes as you said it.
var agent = require('./agent');
var privacy = require('./privacy');
var chats = require('./chats');
var notes = require('./notes');
var ratings = require('./ratings');
var cats = require('./categories');
var store = require('./store');
var P = require('./protocol');

var env = null;
function init(e) { env = e; }

var MAX_QUESTIONS = 3;
var TREE_DEADLINE_MS = 9000;   // after this the rules' questions go up instead; you're waiting at the wrist
var ICONS = ['spark', 'car', 'fork', 'home', 'briefcase', 'calendar', 'pin', 'clock', 'sun', 'run', 'walk', 'alert', 'refresh'];

// ---- what the agent is shown ----------------------------------------------------------------------
function describe(sc) {
  var lines = ['Now: ' + sc.time + '. The face thinks I am: ' + sc.ctx + (sc.why ? ' (' + sc.why + ')' : '') + '.'];
  if (sc.driving) {
    lines.push(sc.dest ? 'Driving, routed to ' + sc.dest.name + (sc.dest.guess ? ' (only a guess: ' + sc.dest.why + ')' : ' (I chose it)') + '.'
                       : 'Driving with no destination: just the map.');
  }
  if (sc.cards.length) {
    lines.push('Cards on screen, in reading order: ' + sc.cards.map(function (c) {
      return c.n + '. "' + c.title + '"' + (c.rate ? ' [' + c.rate + ']' : '') + (c.pin ? ' (pinned)' : c.prio != null ? ' (usefulness ' + Math.round(c.prio * 10) / 10 + ')' : '') +
             (c.body ? ': ' + String(c.body).slice(0, 80) : '');
    }).join(' | '));
  } else lines.push('No cards on screen.');
  if (sc.places && sc.places.length) {
    lines.push('Places I might be going: ' + sc.places.map(function (p) {
      return p.name + ' (' + p.km + ' km' + (p.ahead ? ', ahead' : '') + (p.visits ? ', ' + p.visits + ' visits' : '') +
             (p.nearNow ? ', I often go around now' : '') + ')';
    }).join('; ') + '.');
  }
  if (sc.next) lines.push('Next on my calendar: ' + sc.next + '.');
  if (sc.today && sc.today.length) lines.push('The rest of my day: ' + sc.today.join('; ') + '.');
  if (sc.driving && sc.event) lines.push('Already asked: "Going to ' + sc.event.title + '?" (my calendar event at ' + sc.event.location +
    ', ' + sc.event.when + '). I said no, so don\'t ask about it again; ask about where else I might be going.');
  if (sc.hidden && sc.hidden.length) lines.push('Hidden for now: ' + sc.hidden.join(', ') + '.');
  if (sc.hub) {   // Watch Hub's AI: nothing of what's known about you (notes, profile, past chats)
    lines.push('Place names here are tokens like P1: use them as they are, in questions and in "go".');
    return lines.join('\n');
  }
  var n = notes.prompt().trim();
  if (n) lines.push(n);
  var s = store.get();
  if (s.profile) lines.push('About me: ' + String(s.profile).slice(0, 1500));
  var r = chats.recent(10);
  if (r.length) lines.push('Recent conversations with you:\n' + r.join('\n'));
  return lines.join('\n');
}

// ---- the shake menu's question tree -----------------------------------------------------------------
var TREE_SYSTEM = [
  'You run the shake menu of a smartwatch face that picks cards for its wearer and guesses where they drive.',
  'The wearer can only answer yes (a shake) or let the question time out, so every question is one that a yes acts on.',
  'A time-out is not an answer (they may not be looking): the "no" branch never acts. It only moves on to another question or ends with no actions.',
  'Ask the fewest questions that would make the face more useful right now: where I am driving; whether I want more cards like one on screen;',
  'something about me a yes would teach you (then remember it). Do not ask whether a card is useful or should go: the wearer has a "Dismiss a card?" menu for that.',
  'Driving with no confirmed destination: ask about the places I am most likely going, most likely first, up to 3 in a row (a "no" moves on to the next guess;',
  'give up only after your guesses). Pick from my places, my calendar, my notes and where I often go at this time; places ahead of me first.',
  'Home and Work are not automatic: ask about Work only when it fits (a weekday morning or a work event, and I am not coming from there),',
  'Home only when it fits (evening, the end of my day, nothing else on my calendar); never both by reflex. Never the place I just left.',
  'Reply with JSON only: one tree. A node is {"q":"question","icon":"<' + ICONS.join('|') + '>","yes":<node>,"no":<node>};',
  'an end is {"do":[actions],"say":"what you did"}; a node may also carry "do", done on reaching it, before its question.',
  'Rules: at most ' + MAX_QUESTIONS + ' questions on any path, usually 1 or 2. Each question at most 40 characters, plain words, answerable by yes or no,',
  'never "A or B?". "say" at most 30 characters. If you have no good guess, give up early: an end with no actions.',
  'Actions: {"go":"<a place name from my list>"} route there (now, or on my next drive); {"go":null} no route, just the map;',
  '{"more":"<key in brackets>"} show that kind of card more; {"less":"<key>"} show it less (only after a yes to a question that asks exactly that);',
  '{"remember":"<a short lasting fact about me>"} when an answer teaches one; {"newCards":true} pick different cards.',
  'Example while driving at noon: {"q":"Going out for lunch?","icon":"fork","yes":{"q":"To Burger Barn?","icon":"fork",',
  '"yes":{"do":[{"go":"Burger Barn"},{"remember":"Weekday lunch is often Burger Barn"}],"say":"Route to Burger Barn"},',
  '"no":{"say":"OK, no route"}},"no":{"say":"OK, nothing changed"}}'
].join(' ');

function validAction(a) {
  if (!a || typeof a !== 'object') return false;
  if ('go' in a) return a.go === null || typeof a.go === 'string';
  if (a.hide != null) return Number(a.hide) >= 1;
  return !!(a.less || a.more || a.remember || a.newCards);
}

function clean(node, depth, quiet) {
  if (!node || typeof node !== 'object') return { say: 'OK' };
  var out = {};
  if (Array.isArray(node.do) && !quiet) {   // a "no" (you waited) never does anything
    var acts = node.do.filter(validAction).slice(0, 4);
    if (acts.length) out.do = acts;
  }
  if (node.say) out.say = String(node.say).slice(0, 40);
  if (node.q && depth < MAX_QUESTIONS) {
    out.q = String(node.q).slice(0, 60);
    out.icon = ICONS.indexOf(String(node.icon || '').toLowerCase()) >= 0 ? String(node.icon).toLowerCase() : 'spark';
    out.yes = clean(node.yes, depth + 1, false);
    out.no = clean(node.no, depth + 1, true);
  }
  return out;
}

// Home and Work only when the time suits them (the rules' version of what the agent is told).
function fits(p, sc) {
  if (sc.hour == null) return true;
  if (p.name === 'Work') return sc.weekday && sc.hour >= 6 && sc.hour < 14;
  if (p.name === 'Home') return sc.hour >= 15 || sc.hour < 6 || !sc.weekday;
  return true;
}

// No AI, or it's slow: ask about the guess and the likely places, or about the cards.
function ruleTree(sc) {
  var qs = [], end;
  if (sc.driving) {
    var asked = sc.event ? sc.event.title : null;
    if (sc.dest && sc.dest.guess && sc.dest.name !== asked) qs.push({ q: 'Going to ' + sc.dest.name + '?', icon: 'car', go: sc.dest.name });
    (sc.places || []).filter(function (p) { return p.ahead !== false && (!sc.dest || p.name !== sc.dest.name) && fits(p, sc); })
      .sort(function (a, b) { return (b.nearNow ? 1 : 0) - (a.nearNow ? 1 : 0); })
      .slice(0, MAX_QUESTIONS - qs.length).forEach(function (p) { qs.push({ q: 'Going to ' + p.name + '?', icon: p.name === 'Home' ? 'home' : 'car', go: p.name }); });
    if (!qs.length && sc.dest) qs.push({ q: 'Stop the route to ' + sc.dest.name + '?', icon: 'car', go: null });
    if (!qs.length) return { say: 'No guesses yet' };
    end = { say: 'OK, nothing changed' };
    return qs.reduceRight(function (no, x) { return { q: x.q.slice(0, 60), icon: x.icon, yes: { do: [{ go: x.go }] }, no: no }; }, end);
  }
  if (!sc.cards.length) return { q: 'Pick some cards for now?', icon: 'spark', yes: { do: [{ newCards: true }] }, no: { say: 'OK, a clear face' } };
  // "More like this?" for the cards a score can raise: a yes shows that kind more; waiting moves on.
  var liked = sc.cards.filter(function (c) { return c.rate && !c.pin && ratings.labelOf(c.rate); }).slice(0, 2);
  var tail = { q: 'Pick different cards?', icon: 'refresh', yes: { do: [{ newCards: true }] }, no: { say: 'OK, nothing changed' } };
  return liked.reduceRight(function (next, c) {
    var name = ratings.labelOf(c.rate), q = 'More cards like ' + name + '?';
    if (q.length > 40) q = 'More cards like card ' + c.n + '?';
    return { q: q, icon: 'spark', yes: { do: [{ more: c.rate }] }, no: next };
  }, tail);
}

function signature(sc) {
  return JSON.stringify([sc.ctx, sc.driving, sc.dest && sc.dest.name, sc.event && sc.event.title, sc.cards.map(function (c) { return c.title; })]);
}

function deadline(p, ms) {
  return new Promise(function (resolve, reject) {
    var t = setTimeout(function () { reject(new Error('too slow')); }, ms);
    p.then(function (v) { clearTimeout(t); resolve(v); }, function (e) { clearTimeout(t); reject(e); });
  });
}

var prepared = null;   // { sig, at, promise, used, source, error }
var conv = null;       // the conversation on the watch now: { token, chatId, nodes, did }

// While driving, a calendar event with a place that's on now or within the hour is always the
// first question; whatever the agent (or the rules) ask comes after a "no".
function withEvent(sc, tree) {
  if (!sc.driving || !sc.event) return tree;
  var t = sc.event.title.length > 26 ? sc.event.title.slice(0, 25) + '…' : sc.event.title;
  return { q: 'Going to ' + t + '?', icon: 'calendar', yes: { do: [{ go: '@event' }] }, no: tree };
}

// The menu opened: get the questions ready while it shows its first question.
function prepare() {
  var sc = env.screen(), sig = signature(sc);
  if (prepared && prepared.sig === sig && !prepared.used && Date.now() - prepared.at < 10 * 60000) return prepared.promise;
  // Card numbers mean the cards as they were when you opened the menu, even after one is hidden.
  var p = { sig: sig, at: Date.now(), used: false, source: 'rules', cards: sc.cards }, rules = withEvent(sc, ruleTree(sc));
  if (!agent.ready()) p.promise = Promise.resolve(rules);
  else {
    var hub = agent.hosted() ? privacy.forHub('talk', sc) : null;
    p.promise = deadline(agent.turn(TREE_SYSTEM, [{ role: 'user', parts: [{ text: describe(hub ? hub.sc : sc) }] }], [],
                                    { quick: true, timeoutMs: 15000, maxTokens: 900, purpose: 'menu' }), TREE_DEADLINE_MS)
      .then(function (c) {
        var obj = agent.extractJson(agent.textOf(c.parts));
        if (obj && hub) obj = privacy.fromHub('talk', obj, hub.labels);
        if (!obj || !(obj.q || obj.do || obj.say)) throw new Error('no questions in the answer');
        p.source = agent.name();
        return withEvent(sc, clean(obj, 0));
      })
      .catch(function (e) { p.error = e.message; return rules; });
  }
  prepared = p;
  return p.promise;
}

function iconId(name) { return P.ICON[String(name || 'spark').toUpperCase()] || P.ICON.SPARK; }

function enter(node) {
  var c = conv;
  (node.do || []).forEach(function (a) {
    var did = env.act(a, c.cards);
    if (did) { c.did.push(did); chats.add(c.chatId, 'face', did); }
  });
  if (node.q) {
    var id = c.nodes.push(node) - 1;
    chats.add(c.chatId, 'agent', node.q);
    env.send({ qText: node.q, qId: id, qIcon: iconId(node.icon) });
    return;
  }
  // Opening the chat with nothing to ask: say nothing (the watch's own "What can I do?" stands).
  var say = node.say || (c.did.length ? c.did[c.did.length - 1] : c.nodes.length ? 'OK, nothing changed' : '');
  if (node.say) chats.add(c.chatId, 'agent', say);
  env.send({ qSay: say.slice(0, 90) });
  last = { chatId: c.chatId, at: Date.now() };
  conv = null;
}

// The last shake chat, so what you do after it ends ("Dismiss Weather") is written in it too.
var last = null;
// Something you did in the shake menu's chat (a reply that isn't an answer to the agent).
function said(text) {
  var id = conv && conv.chatId || last && Date.now() - last.at < 5 * 60000 && last.chatId;
  if (!id) return false;
  chats.add(id, 'you', String(text).slice(0, 120));
  return true;
}

// The shake menu opened: the chat with the agent starts (its questions are usually ready by now).
function begin() {
  var promise = prepared && !prepared.used ? prepared.promise : prepare();
  var p = prepared;
  p.used = true;
  var token = {};
  conv = { token: token, chatId: null, nodes: [], did: [], cards: p.cards };
  return promise.then(function (tree) {
    if (!conv || conv.token !== token) return;
    conv.chatId = chats.start('shake', 'Shake menu' + (tree.q ? ': ' + tree.q : ''));
    if (p.source === 'rules' && agent.ready()) chats.add(conv.chatId, 'face', 'The agent ' + (p.error ? 'didn\'t answer in time (' + p.error + ')' : 'wasn\'t asked') + ', so these are the face\'s own questions.');
    enter(tree);
  });
}

// qId and your answer from the watch.
function answer(qId, yes) {
  if (!conv || !conv.nodes[qId]) return;
  var node = conv.nodes[qId];
  chats.add(conv.chatId, 'you', yes ? 'Yes' : 'No');
  enter(yes ? node.yes : node.no);
}

function cancel() {
  if (conv && conv.chatId) chats.add(conv.chatId, 'face', 'You closed the menu.');
  conv = null;
}

// ---- plain English: the settings chat and dictation ------------------------------------------------------
var TOOLS = [
  { name: 'set_card_score', description: 'Set my score for a type of card, -10 (never) to +10 (pinned); 0 is neutral. With a shape, ' +
      'the score is for that type in that shape only: +10 pins it in that shape ("always show the weather as a square"), -10 never uses that shape.',
    parameters: { type: 'OBJECT', properties: { key: { type: 'STRING', description: 'A category key (cat.food) or a card type key from the list' }, score: { type: 'INTEGER' },
      shape: { type: 'STRING', description: 'Optional, columns x rows: 1x1 small, 1x2 tall half, 2x1 row, 1x3 column, 2x2 square, 1x4 full column, 2x3 large, 2x4 whole screen' } },
      required: ['key', 'score'] } },
  { name: 'remember', description: 'Remember a short lasting fact about me for picking and writing cards.',
    parameters: { type: 'OBJECT', properties: { fact: { type: 'STRING' } }, required: ['fact'] } },
  { name: 'forget', description: 'Forget the notes that contain these words.',
    parameters: { type: 'OBJECT', properties: { words: { type: 'STRING' } }, required: ['words'] } },
  { name: 'block_cards', description: 'A lasting rule the face enforces itself: never show cards, calendar events or trips about these words, ' +
      'on these weekdays (or every day). Use it whenever I say something wrong keeps showing up or a routine has exceptions ("I don\'t pick up ' +
      'Zoe on Tuesdays" → words "Zoe pickup", days ["Tuesday"]). Stronger than a note: notes can be missed.',
    parameters: { type: 'OBJECT', properties: { words: { type: 'STRING', description: 'The few words such cards share, e.g. "Zoe pickup"' },
      days: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Weekday names; empty for every day' } }, required: ['words'] } },
  { name: 'unblock_cards', description: 'Remove the rules that contain these words.',
    parameters: { type: 'OBJECT', properties: { words: { type: 'STRING' } }, required: ['words'] } },
  { name: 'mark_read', description: 'Mark cards on the screen as read, as the shake menu\'s Dismiss does: each goes, and stays away ' +
      'until something about it changes; the rest are laid out again. Use it for "mark as read", "I\'ve seen that", "dismiss", "got it, clear the emails".',
    parameters: { type: 'OBJECT', properties: { cards: { type: 'ARRAY', items: { type: 'INTEGER' }, description: 'Their numbers on screen' } }, required: ['cards'] } },
  { name: 'hide_card', description: 'Take a card off the screen for a while: by its number on screen, or a card type key.',
    parameters: { type: 'OBJECT', properties: { card: { type: 'INTEGER' }, key: { type: 'STRING' }, minutes: { type: 'INTEGER' } }, required: ['minutes'] } },
  { name: 'set_destination', description: 'Route the drive (now, or my next drive within 2 hours) to a place: a name from my places or an address. Empty place: no route, just the map.',
    parameters: { type: 'OBJECT', properties: { place: { type: 'STRING' } } } },
  { name: 'add_place', description: 'Save a named place for trips and driving guesses.',
    parameters: { type: 'OBJECT', properties: { name: { type: 'STRING' }, address: { type: 'STRING' } }, required: ['name', 'address'] } },
  { name: 'refresh_cards', description: 'Pick new cards now.', parameters: { type: 'OBJECT', properties: {} } },
  { name: 'set_setting', description: 'Change a setting: feed (true/false: idea cards in quiet moments), signals (true/false: alerts and nearby things), ' +
      'idleCards (none|weather|next|both: cards with nothing else to show), workStart and workEnd (hour 0-23), stepGoal (steps), runLoopKm, voiceOn (true/false), ' +
      'shakeMenu (true/false: the menu two shakes open), driveMode (true/false: the driving map and directions).',
    parameters: { type: 'OBJECT', properties: { name: { type: 'STRING' }, value: { type: 'STRING' } }, required: ['name', 'value'] } }
];

function chatSystem(sc) {
  var R = store.get().ratings || {};
  var shapesOf = function (key) {
    return Object.keys(R).filter(function (k) { return k.indexOf(key + '@') === 0 && R[k]; }).map(function (k) { return k.slice(key.length + 1) + ' ' + R[k]; });
  };
  var kinds = ratings.list();
  // The categories settings shows, each with its kinds (the ones you scored with their score).
  var types = cats.CATS.map(function (c) {
    var k = cats.key(c.id), v = ratings.score(R, k), sh = shapesOf(k);
    var members = kinds.filter(function (t) { return cats.of(t.key) === c.id; }).map(function (t) {
      var tv = ratings.score(R, t.key), ts = shapesOf(t.key);
      return t.key + (tv ? ' ' + tv : '') + (ts.length ? ' [' + ts.join(', ') + ']' : '');
    });
    return k + ' (' + c.label + (v ? ', score ' + v : '') + (sh.length ? ', layouts scored: ' + sh.join(', ') : '') +
      '; layouts: ' + c.layouts.join(' ') + '; kinds: ' + members.slice(0, 14).join(', ') + ')';
  });
  return [
    'You are the agent inside AdaptiveInfo, a smartwatch face, talking with its wearer in its settings or by voice.',
    'How the face works: code works out what I am doing (at my desk, driving, running, at a restaurant...) from motion, place and my calendar,',
    'gathers cards (weather, calendar, alerts, places nearby, idea cards and plans you write), and gives each a usefulness score from 0 to 10;',
    'my score for each type of card (-10 never, +10 pinned) shifts that, and the most useful fill the screen. While driving it guesses my destination',
    'from my plan, my calendar, my habits and the way I am going, and shows just the map when unsure.',
    'You change the face with your tools. Use them when I ask for a change or when my words clearly call for one, then say in one short sentence what you changed.',
    'When I correct something that showed up wrongly, fix it for good with block_cards (and hide_card for what is on screen now), not only a note.',
    'Answer questions about the face honestly from this description. Keep every reply to 1-3 short sentences, plain text, no markdown.',
    'By voice, my words come from the watch\'s dictation, which often mishears: words that sound alike swap ("read" as "red", "Zoe" as "Joey",',
    '"to" as "two"), words run together or drop out, and there is no punctuation. Read what I most likely meant, given this face, what is on',
    'its screen and what your tools can do: "mark the emails as red" means mark them read. When one reading fits a watch face and the literal',
    'one doesn\'t, act on the one that fits, and say what you took it to mean only when you weren\'t sure. Ask me only when two sensible',
    'readings would do different things.',
    'Facts about me come only from what is written below and from your tools. You cannot read my email, my location history or my searches.',
    'Never make up an address, a name, a time, a number or a place: if it is not below, say you don\'t know, and say what the face does know (for a stop, the street it is near).',
    'Card categories (score a whole category with its cat. key unless I clearly mean one kind of card): ' + types.join('; ') + '.',
    'What the face shows now and what you know about me:',
    describe(sc)
  ].join(' ').replace(/ What the face shows now and what you know about me: /, '\n\nWhat the face shows now and what you know about me:\n');
}

function toolAction(name, a) {
  a = a || {};
  switch (name) {
    case 'set_card_score': return { score: String(a.key || ''), value: Number(a.score), shape: /^[12]x[1-4]$/.test(String(a.shape || '')) ? String(a.shape) : '' };
    case 'remember': return { remember: a.fact };
    case 'block_cards': return { block: { words: String(a.words || ''), days: a.days || [] } };
    case 'unblock_cards': return { unblock: String(a.words || '') };
    case 'forget': return { forget: a.words };
    case 'mark_read': return { read: (Array.isArray(a.cards) ? a.cards : [a.cards]).map(Number).filter(function (n) { return n > 0; }) };
    case 'hide_card': return a.key ? { hideKey: String(a.key), minutes: a.minutes } : { hide: Number(a.card), minutes: a.minutes };
    case 'set_destination': return { go: a.place ? String(a.place) : null, address: true };
    case 'add_place': return { place: { name: a.name, address: a.address } };
    case 'refresh_cards': return { newCards: true };
    case 'set_setting': return { set: String(a.name || ''), value: a.value };
  }
  return null;
}

// One message from you; resolves the agent's reply. opts.chatId continues a conversation, opts.kind
// 'chat' (settings) or 'voice', opts.quick for the fast model.
function chat(text, opts) {
  opts = opts || {};
  var id = opts.chatId && chats.get(opts.chatId) ? opts.chatId : chats.start(opts.kind || 'chat', '');
  var hub = agent.ready() && agent.hosted() ? privacy.forHub('talk', env.screen()) : null;
  var history = (chats.get(id) || { msgs: [] }).msgs.filter(function (m) { return m.who !== 'face'; }).slice(-12);
  // Watch Hub hears its own earlier replies as it wrote them (tokens), never one with names put back
  // or one from another AI.
  if (hub) history = history.filter(function (m) { return m.who === 'you' || typeof m.hub === 'string'; })
    .map(function (m) { return m.who === 'you' ? m : { who: m.who, text: m.hub }; });
  chats.add(id, 'you', text);
  if (!agent.ready()) {
    var none = 'Add a Gemini, Claude or ChatGPT key in settings and I can answer.';
    chats.add(id, 'agent', none);
    return Promise.resolve({ chatId: id, reply: none });
  }
  var contents = [];
  history.concat([{ who: 'you', text: text }]).forEach(function (m) {
    var role = m.who === 'you' ? 'user' : 'model', last = contents[contents.length - 1];
    if (last && last.role === role) last.parts[0].text += '\n' + m.text;
    else contents.push({ role: role, parts: [{ text: m.text }] });
  });
  if (contents[0].role !== 'user') contents.shift();
  var system = chatSystem(hub ? hub.sc : env.screen()), did = [], raw = null;
  function step(n) {
    return agent.turn(system, contents, TOOLS, { quick: !!opts.quick, maxTokens: 900, purpose: 'chat' }).then(function (c) {
      contents.push({ role: c.role, parts: c.parts });
      var calls = (c.parts || []).filter(function (p) { return p.functionCall; });
      if (!calls.length || n >= 4) {
        var said = agent.textOf(c.parts).trim();
        if (!hub) return said || (did.length ? did.join(' ') : 'Done.');
        raw = said || 'Done.';   // kept as the hub wrote it, for the next turn
        return said ? privacy.fromHub('talk', said, hub.labels) : (did.length ? did.join(' ') : 'Done.');
      }
      var results = calls.map(function (p) {
        var fc = p.functionCall, args = hub ? privacy.fromHub('talk', fc.args, hub.labels) : fc.args;
        var act = toolAction(fc.name, args), r = act ? env.act(act) : '';
        if (r) { did.push(r); chats.add(id, 'face', r); }
        // On Watch Hub only whether it worked goes back: what the face says it did can name private cards.
        var told = hub && r ? 'done' : r;
        return { functionResponse: { id: fc.id, name: fc.name, response: { result: told || 'nothing changed' } } };
      });
      contents.push({ role: 'user', parts: results });
      return step(n + 1);
    });
  }
  return step(0).then(function (reply) {
    chats.add(id, 'agent', reply, raw);
    return { chatId: id, reply: reply };
  }, function (e) {
    var msg = 'I couldn\'t answer: ' + e.message;
    chats.add(id, 'agent', msg);
    return { chatId: id, reply: msg, error: e.message };
  });
}

// Dictation from the shake menu: one sentence in, a short answer on the watch.
function voice(text) {
  conv = null;
  return chat(text, { kind: 'voice', quick: true }).then(function (r) {
    env.send({ qSay: r.reply.slice(0, 90) });
  });
}

function status() {
  return prepared ? { source: prepared.source, error: prepared.error || null, at: prepared.at } : null;
}

module.exports = { said: said, _toolAction: toolAction, _chatSystem: chatSystem, init: init, prepare: prepare, begin: begin, answer: answer, cancel: cancel, chat: chat, voice: voice,
                   status: status, describe: describe, ruleTree: ruleTree, withEvent: withEvent, clean: clean, TREE_SYSTEM: TREE_SYSTEM };
