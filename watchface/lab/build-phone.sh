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
[ -f wscript ] && cp wscript $D/
sed -e "s|__RELAY__|$RELAY|" -e "s|__SECRET__|$SECRET|" lab/phone.js > $D/src/pkjs/labloop.js
# Hook it in: start with the face, and send each composer input as a sample.
grep -q "  var input = {" $D/src/pkjs/index.js
python3 - "$D/src/pkjs/index.js" <<'PY'
import sys
p = sys.argv[1]; s = open(p).read()
hook = "  agent.ask(screenPlan.system(platform()), screenPlan.prompt(input)"
assert hook in s
diag = ("{ ctx: P.CTX_NAMES[S.decision.ctx], feed: feed.status(), source: knowledge.source && knowledge.source(), "
        "ideas: ((S.feed && S.feed.cards) || []).map(function (c) { return { title: c.title, type: c.type, useful: c.useful, where: c.where, from: c.from, until: c.until }; }), "
        "picked: feedNow(S.decision.ctx, 3, settings().ratings || {}).map(function (c) { return c.title; }), "
        "known: (knowledge.active(knowledge.kb(), now()) || []).length, agentError: S.agent && S.agent.error || null, "
        "using: agent.using(), "
        "collector: (function (k) { return { source: k.source, error: k.error || null, lastSync: k.lastSync, syncs: k.syncs, "
        "items: (k.items || []).map(function (it) { return { about: it.about, title: it.title, from: it.from, until: it.until, src: it.src || it.source }; }), "
        "notes: (k.notes || []).map(function (n) { return n.text; }) }; })(knowledge.status()) }")
s = s.replace(hook, "  try { require('./labloop').sample(input, platform(), " + diag + "); } catch (e) { require('./labloop').sample(input, platform(), { error: String(e) }); }\n" + hook, 1)
ready = "  Pebble.addEventListener('ready', function () {"
assert ready in s
s = s.replace(ready, ready + "\n    require('./labloop').start();", 1)
open(p, 'w').write(s)
PY
cd $D && pebble build > ../build.log 2>&1 || { tail -20 ../build.log; exit 1; }
mkdir -p ../build && cp build/adaptiveinfo-lab.pbw ../build/
echo built lab/build-phone/build/adaptiveinfo-lab.pbw
