#!/bin/bash
# The lab's debug build of the face, for your own watch: the face as it is, plus lab/phone.js,
# which answers the lab's composer prompts with your own AI (lab/README.md). Same app as the
# face, so your settings and keys carry over. Needs lab/secret.json ({"relay", "secret"}, kept out
# of git). Output: lab/build-phone/build/adaptiveinfo-lab.pbw. Install the normal build to stop.
set -e
cd "$(dirname "$0")/.."
export PATH=$HOME/.local/bin:$PATH
[ -f lab/secret.json ] || { echo "no lab/secret.json"; exit 1; }
RELAY=$(node -e "console.log(require('./lab/secret.json').relay)")
SECRET=$(node -e "console.log(require('./lab/secret.json').secret)")
D=lab/build-phone/adaptiveinfo-lab
rm -rf lab/build-phone && mkdir -p $D
cp -r package.json resources src config.html $D/
sed -i "s|__BUILD__|debug $(git rev-parse --short HEAD) · $(date -u '+%b %-d %H:%M') UTC|" $D/config.html
[ -f wscript ] && cp wscript $D/
sed -e "s|__RELAY__|$RELAY|" -e "s|__SECRET__|$SECRET|" lab/phone.js > $D/src/pkjs/labloop.js
# Hook it in: start with the face, and send each composer input as a sample.
grep -q "  var input = {" $D/src/pkjs/index.js
python3 - "$D/src/pkjs/index.js" <<'PY'
import sys
p = sys.argv[1]; s = open(p).read()
hook = "  var ask = agent.ask(screenPlan.system(platform()), screenPlan.prompt(input)"
assert hook in s
diag = ("{ ctx: P.CTX_NAMES[S.decision.ctx], source: knowledge.source && knowledge.source(), "
        "picked: (input.cands || []).filter(function (c) { return /^idea\\./.test(c.rate || ''); }).map(function (c) { return c.title; }), "
        "trip: S.trip ? { to: S.trip.to, leave: S.trip.leave, about: S.trip.about || '' } : null, agentError: S.agentError || null, "
        "using: agent.using(), shown: S.shown ? { at: S.shown.at, ctx: S.shown.ctx, keys: S.shown.keys } : null, refreshAsk: S.refreshAsk || null, "
"tesla: (function (t, L) { return { st: { signedIn: t.signedIn, error: t.error, noLocation: t.noLocation, lastRead: t.lastRead, route: t.route }, at: L && L.at, drive: L && L.d && L.d.drive && { shift: L.d.drive.shift, speed: L.d.drive.speed, dest: L.d.drive.dest, hasDest: L.d.drive.destLat != null, hasPos: L.d.drive.lat != null } }; })(require('./tesla').status(), require('./tesla').last && require('./tesla').last()), drive: drive.status(), driveTo: S.driveTo ? { name: S.driveTo.name, from: S.driveTo.from } : null, "
"usage: { hour: require('./stats').summary(Date.now(), 1), day: require('./stats').summary(Date.now(), 24) }, "
"wear: { st: S.wear, log: store.getJson('ai.wear.log', []) }, "
        "collector: (function (k) { return { source: k.source, asker: k.asker, error: k.error || null, lastSync: k.lastSync, syncs: k.syncs, passes: k.passes, progress: k.progress, "
        "items: (k.items || []).map(function (it) { return { about: it.about, title: it.title, from: it.from, until: it.until, time: it.time || null, leave: it.leave || null, src: it.src || it.source, pass: it.pass }; }), "
        "notes: (k.notes || []).map(function (n) { return n.text; }) }; })(knowledge.status()) }")
s = s.replace(hook, "  try { require('./labloop').sample(input, platform(), " + diag + "); } catch (e) { require('./labloop').sample(input, platform(), { error: String(e) }); }\n" + hook, 1)
car = "    if (drive.active()) followTold();\n"
assert car in s
s = s.replace(car, car + "    try { if (drive.active() && Date.now() - (S.labCarAt || 0) > 120000) { S.labCarAt = Date.now(); require('./labloop').sample({ now: Date.now(), cands: [], situation: { ctx: 'drive-check' } }, platform(), "
              "{ ctx: P.CTX_NAMES[S.decision.ctx], tesla: { st: (function (t) { return { signedIn: t.signedIn, error: t.error, authError: t.authError, lastRead: t.lastRead, noLocation: t.noLocation, route: t.route }; })(require('./tesla').status()), car: (function (L) { var d = L && L.d && L.d.drive; return d ? { at: L.at, shift: d.shift, speed: d.speed, dest: d.dest, hasDest: d.destLat != null, hasPos: d.lat != null, mins: d.mins } : null; })(require('./tesla').last()), told: (function (t) { return t && { name: t.name, from: t.from, none: !!t.none }; })(toldDest()) }, drive: drive.status(), driveTo: S.driveTo ? { name: S.driveTo.name, from: S.driveTo.from } : null, "
              "pos: S.pos ? { t: S.pos.t } : null, fix: drive._st() && drive._st().fix ? { t: drive._st().fix.t } : null }); } } catch (e) {}\n", 1)
ready = "  Pebble.addEventListener('ready', function () {"
assert ready in s
s = s.replace(ready, ready + "\n    require('./labloop').start();", 1)
open(p, 'w').write(s)
PY
cd $D && pebble build > ../build.log 2>&1 || { tail -20 ../build.log; exit 1; }
mkdir -p ../build && cp build/adaptiveinfo-lab.pbw ../build/
echo built lab/build-phone/build/adaptiveinfo-lab.pbw
