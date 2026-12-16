// Puts the categories' layout pictures (docs/cards/<platform>/cat.<id>/<layout>.png, drawn by
// lab/cardshots.js --cats) inside config.html, so settings shows them with no network: the phone's
// settings view may not load pictures from the web.
//   node lab/embedpics.js
var fs = require('fs'), path = require('path');
var ROOT = path.join(__dirname, '..', '..', 'docs', 'cards');
var PAGE = path.join(__dirname, '..', 'config.html');
var START = '/* CAT_PICS: written by lab/embedpics.js */', END = '/* end CAT_PICS */';
var pics = {}, bytes = 0;
['gabbro', 'emery'].forEach(function (platform) {
  var dir = path.join(ROOT, platform);
  pics[platform] = {};
  fs.readdirSync(dir).filter(function (d) { return /^cat\./.test(d); }).sort().forEach(function (d) {
    fs.readdirSync(path.join(dir, d)).filter(function (f) { return /\.png$/.test(f); }).sort().forEach(function (f) {
      var b = fs.readFileSync(path.join(dir, d, f));
      bytes += b.length;
      pics[platform][d.slice(4) + '/' + f.slice(0, -4)] = 'data:image/png;base64,' + b.toString('base64');
    });
  });
});
var page = fs.readFileSync(PAGE, 'utf8'), a = page.indexOf(START), z = page.indexOf(END);
if (a < 0 || z < a) throw new Error('config.html has no CAT_PICS block');
page = page.slice(0, a) + START + '\nvar CAT_PICS = ' + JSON.stringify(pics) + ';\n' + page.slice(z);
fs.writeFileSync(PAGE, page);
console.log('config.html: ' + Object.keys(pics.gabbro).length + ' + ' + Object.keys(pics.emery).length + ' pictures, ' + Math.round(bytes / 1024) + ' KB');
