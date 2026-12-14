// The layout lab's mailbox: a debug build of the face, on the wearer's phone, answers composer
// prompts with the wearer's own AI, so the lab can try its prompts on the real model without
// anyone at the phone. One Durable Object per lab secret, apart from every watch's own store.
//
//   jobs      the lab: prompts to answer  [{id, system, user}]
//   take      the phone: the next prompts (one taken but unanswered for 5 min is offered again)
//   result    the phone: an answer        {id, text, error, ms, agent}
//   results   the lab: the answers so far (and, with drop, forgets them)
//   sample    the phone: what its composer was asked just now, for the lab to vary
//   samples   the lab: those
//   ping      the phone: still here, with which AI
//   status    the lab: queue lengths and when the phone was last seen
//   wipe      either: everything gone
// Everything here expires a day after it was written. No API key ever comes here: the phone keeps
// its keys and sends only prompts' answers and its composer's input.
var DAY = 86400000, RETAKE = 5 * 60000, MAX_JOBS = 400, MAX_SAMPLES = 20, MAX_TAKE = 4;

async function all(store, prefix, now) {
  var out = [];
  (await store.list(prefix)).forEach(function (e) { out.push(e); });
  var live = [];
  for (var i = 0; i < out.length; i++) {
    if (!out[i].value || now - out[i].value.at > DAY) await store.delete(out[i].key);
    else live.push(out[i]);
  }
  return live;
}

async function seen(store, input, now) {
  var was = (await store.get('seen')) || {};
  await store.put('seen', { at: now, agent: str(input.agent, 40) || was.agent || '' });
}

function str(v, n) { return typeof v === 'string' ? v.slice(0, n) : ''; }

export async function lab(store, op, input, now) {
  input = input || {};
  if (op === 'jobs') {
    var have = (await all(store, 'job:', now)).length, added = [];
    (Array.isArray(input.jobs) ? input.jobs : []).forEach(function (j) {
      if (!j || !/^[\w.-]{1,40}$/.test(String(j.id)) || have + added.length >= MAX_JOBS) return;
      added.push({ id: String(j.id), system: str(j.system, 20000), user: str(j.user, 20000), opts: j.opts && typeof j.opts === 'object' ? j.opts : {}, at: now, taken: 0 });
    });
    for (var i = 0; i < added.length; i++) await store.put('job:' + added[i].id, added[i]);
    return { queued: added.length };
  }
  if (op === 'take') {
    var jobs = (await all(store, 'job:', now)).map(function (e) { return e.value; })
      .filter(function (j) { return !j.taken || now - j.taken > RETAKE; }).slice(0, MAX_TAKE);
    for (var k = 0; k < jobs.length; k++) { jobs[k].taken = now; await store.put('job:' + jobs[k].id, jobs[k]); }
    await seen(store, input, now);
    return { jobs: jobs.map(function (j) { return { id: j.id, system: j.system, user: j.user, opts: j.opts }; }) };
  }
  if (op === 'result') {
    var id = String(input.id || '');
    if (!(await store.get('job:' + id))) return { error: 'no such job' };
    await store.delete('job:' + id);
    await store.put('res:' + id, { id: id, text: str(input.text, 60000), error: str(input.error, 500), ms: +input.ms || 0, agent: str(input.agent, 40), at: now });
    return { ok: true };
  }
  if (op === 'results') {
    var res = (await all(store, 'res:', now)).map(function (e) { return e.value; });
    if (input.drop) for (var r = 0; r < res.length; r++) await store.delete('res:' + res[r].id);
    return { results: res };
  }
  if (op === 'sample') {
    var list = (await all(store, 'sample:', now));
    if (list.length >= MAX_SAMPLES) await store.delete(list[0].key);
    await store.put('sample:' + String(now).padStart(15, '0'), { at: now, input: input.input || null, platform: str(input.platform, 12) });
    return { ok: true };
  }
  if (op === 'samples') return { samples: (await all(store, 'sample:', now)).map(function (e) { return e.value; }) };
  if (op === 'ping') { await seen(store, input, now); return { ok: true }; }
  if (op === 'status') {
    return { jobs: (await all(store, 'job:', now)).length, results: (await all(store, 'res:', now)).length,
             samples: (await all(store, 'sample:', now)).length, seen: (await store.get('seen')) || null };
  }
  if (op === 'wipe') {
    var every = await store.list('');
    for (var w = 0; w < every.length; w++) await store.delete(every[w].key);
    return { wiped: true };
  }
  return { error: 'unknown' };
}
