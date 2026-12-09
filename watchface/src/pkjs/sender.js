// One AppMessage in flight at a time. Messages in a "group" (a layout, a map) replace any
// queued messages of the same group, so a slow link never replays stale layouts.
var queue = [];
var busy = false;

function pump() {
  if (busy || !queue.length) return;
  busy = true;
  var item = queue.shift();
  Pebble.sendAppMessage(item.msg, function () {
    busy = false;
    pump();
  }, function (e) {
    busy = false;
    item.tries = (item.tries || 0) + 1;
    if (item.tries < 3) queue.unshift(item);
    else console.log('message dropped: ' + JSON.stringify(e && e.error || e));
    setTimeout(pump, 250);
  });
}

function send(msg, group) {
  if (group) queue = queue.filter(function (q) { return q.group !== group; });
  queue.push({ msg: msg, group: group || null });
  pump();
}

function sendAll(msgs, group) {
  if (group) queue = queue.filter(function (q) { return q.group !== group; });
  msgs.forEach(function (m) { queue.push({ msg: m, group: group || null }); });
  pump();
}

module.exports = { send: send, sendAll: sendAll, pending: function () { return queue.length; } };
