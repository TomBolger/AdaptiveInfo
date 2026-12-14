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
s = s.replace(hook, "  require('./labloop').sample(input, platform());\n" + hook, 1)
ready = "  Pebble.addEventListener('ready', function () {"
assert ready in s
s = s.replace(ready, ready + "\n    require('./labloop').start();", 1)
open(p, 'w').write(s)
PY
cd $D && pebble build > ../build.log 2>&1 || { tail -20 ../build.log; exit 1; }
mkdir -p ../build && cp build/adaptiveinfo-lab.pbw ../build/
echo built lab/build-phone/build/adaptiveinfo-lab.pbw
