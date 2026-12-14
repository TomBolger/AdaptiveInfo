"""The layout lab's contact sheet: every rendered screen in a directory on one image, each with its
name and what the critic found, so a run can be looked at in one go.

    sheet.py OUTDIR [COLUMNS]

Reads OUTDIR/captions.json ([{id, title, issues}]) and OUTDIR/<id>.png; writes OUTDIR/sheet.png.
"""
import json, os, sys, textwrap
from PIL import Image, ImageDraw, ImageFont

out = sys.argv[1]
cols = int(sys.argv[2]) if len(sys.argv) > 2 else 6
caps = json.load(open(os.path.join(out, 'captions.json')))
shots = [(c, os.path.join(out, c['id'] + '.png')) for c in caps if os.path.exists(os.path.join(out, c['id'] + '.png'))]
if not shots:
    sys.exit('no screens in ' + out)
w, h = Image.open(shots[0][1]).size
S = 2   # drawn at twice the watch's pixels, so small text can be read
TXT = 96
cw, ch = w * S + 16, h * S + TXT
rows = (len(shots) + cols - 1) // cols
sheet = Image.new('RGB', (cols * cw, rows * ch), (40, 40, 40))
d = ImageDraw.Draw(sheet)
try:
    font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 13)
except Exception:
    font = ImageFont.load_default()
for i, (c, f) in enumerate(shots):
    x, y = (i % cols) * cw + 8, (i // cols) * ch + 4
    sheet.paste(Image.open(f).convert('RGB').resize((w * S, h * S), Image.NEAREST), (x, y))
    lines = [c['title']] + [l for s in c['issues'][:4] for l in textwrap.wrap(s, 64)][:5]
    for j, l in enumerate(lines):
        d.text((x, y + h * S + 4 + j * 15), l, fill=(255, 255, 255) if j == 0 else (255, 170, 120), font=font)
sheet.save(os.path.join(out, 'sheet.png'))
print('sheet: %s (%d screens)' % (os.path.join(out, 'sheet.png'), len(shots)))
