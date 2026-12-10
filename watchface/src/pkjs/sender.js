// One AppMessage in flight at a time. Messages in a "group" (a layout, a map) replace any
// queued messages of the same group, so a slow link never replays stale layouts.
// Turn-by-turn messages go to the front, ahead of picture chunks; `done` runs once the last
// message of a sendAll has reached the watch.
var queue = [];
var busy = false;

function pump() {
  if (busy || !queue.length) return;
  busy = true;
  var item = queue.shift();
  Pebble.sendAppMessage(item.msg, function () {
    busy = false;
    if (item.done) item.done();
    pump();
  }, function (e) {
    busy = false;
    item.tries = (item.tries || 0) + 1;
    if (item.tries < 3) queue.unshift(item);
    else {
      console.log('message dropped: ' + JSON.stringify(e && e.error || e));
      if (item.fail) item.fail();
    }
    setTimeout(pump, 250);
  });
}

function drop(group) {
  queue = queue.filter(function (q) {
    if (q.group !== group) return true;
    if (q.fail) q.fail();
    return false;
  });
}

function send(msg, group, opts) {
  if (group) drop(group);
  var item = { msg: msg, group: group || null };
  if (opts && opts.front) queue.unshift(item); else queue.push(item);
  pump();
}

function sendAll(msgs, group, done, fail) {
  if (group) drop(group);
  msgs.forEach(function (m, i) {
    var item = { msg: m, group: group || null };
    if (i === msgs.length - 1) { item.done = done; item.fail = fail; }
    queue.push(item);
  });
  pump();
}

module.exports = { send: send, sendAll: sendAll, pending: function () { return queue.length; } };
