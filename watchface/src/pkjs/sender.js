// One AppMessage in flight at a time. Messages in a "group" (a layout, a map) replace any
// queued messages of the same group, so a slow link never replays stale layouts.
// Turn-by-turn messages go to the front, ahead of picture chunks; `done` runs once the last
// message of a sendAll has reached the watch, `fail` if any of it didn't.
var stats = require('./stats');
var queue = [];
var busy = false;

function pump() {
  if (busy || !queue.length) return;
  busy = true;
  var item = queue.shift();
  Pebble.sendAppMessage(item.msg, function () {
    busy = false;
    stats.sent(Date.now(), item.group);
    if (item.done) item.done();
    pump();
  }, function (e) {
    busy = false;
    item.tries = (item.tries || 0) + 1;
    if (item.tries < 3) queue.unshift(item);
    else {
      console.log('message dropped: ' + JSON.stringify(e && e.error || e));
      if (item.batch) {   // a picture missing a chunk is no picture: drop the rest, say it failed
        var b = item.batch;
        queue = queue.filter(function (q) { return q.batch !== b; });
        if (b.fail) b.fail();
      } else if (item.fail) item.fail();
    }
    setTimeout(pump, 250);
  });
}

function drop(group) {
  var failed = [];
  queue = queue.filter(function (q) {
    if (q.group !== group) return true;
    var f = q.batch ? q.batch.fail : q.fail;
    if (f && failed.indexOf(f) < 0) failed.push(f);
    return false;
  });
  failed.forEach(function (f) { f(); });
}

function send(msg, group, opts) {
  if (group) drop(group);
  var item = { msg: msg, group: group || null };
  if (opts && opts.done) item.done = opts.done;
  if (opts && opts.fail) item.fail = opts.fail;
  if (opts && opts.front) queue.unshift(item); else queue.push(item);
  pump();
}

// A batch (a picture's chunks) succeeds only whole: `fail` runs once if any chunk is dropped, or
// if a newer batch of the same group replaces it before it's through.
function sendAll(msgs, group, done, fail) {
  if (group) drop(group);
  var batch = { fail: fail };
  msgs.forEach(function (m, i) {
    var item = { msg: m, group: group || null, batch: batch };
    if (i === msgs.length - 1) item.done = done;
    queue.push(item);
  });
  pump();
}

module.exports = { send: send, sendAll: sendAll, pending: function () { return queue.length; } };
