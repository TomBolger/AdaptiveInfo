# Writes the icons PebbleOS has no stock glyph for, on the stock 25x25 grid and rules:
# 2px black stroke over white fill, round joins and caps, circles as octagons, 1:1 / 1:2 slopes.
import os
A = 'fill="#FFFFFF" stroke="#000000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke-miterlimit="10"'
N = A.replace('fill="#FFFFFF"', 'fill="none"')
def svg(body):
    return ('<?xml version="1.0" encoding="utf-8"?>\n<svg version="1.1" xmlns="http://www.w3.org/2000/svg" '
            'x="0px" y="0px" viewBox="0 0 25 25">\n' + body + '\n</svg>\n')
def poly(p, fill=True): return '<polygon %s points="%s"/>' % (A if fill else N, p)
def line(p): return '<polyline %s points="%s"/>' % (N, p)
def rect(x, y, w, h, solid=False):
    attrs = 'fill="#000000" stroke="none"' if solid else A
    return '<rect x="%s" y="%s" width="%s" height="%s" %s/>' % (x, y, w, h, attrs)
ICONS = {
  'Mountain': [poly('1,23 9,7 13,15 15,11 21,23'), line('5,15 7,13 9,15 11,13 13,15')],
  'Briefcase': [line('9,8 9,4 16,4 16,8'), poly('2,8 23,8 23,22 2,22'), line('2,14 23,14'),
                poly('11,13 14,13 14,16 11,16')],
  'Home': [poly('4,23 21,23 21,10 12.5,1.5 4,10'), line('1,13 12.5,1.5 24,13'), line('10,23 10,16 15,16 15,23')],
  'Refresh': [line('12,3 17,3 22,8 22,17 17,22 8,22 3,17 3,7'), line('0,10 3,7 6,10')],
  'Lift': [line('1,3 24,3'), line('12.5,3 12.5,8'), poly('5,8 20,8 22,10 22,21 20,23 5,23 3,21 3,10'),
           line('3,15 22,15'), line('12.5,8 12.5,15')],
  'Spark': [poly('11,3 13.5,10.5 21,13 13.5,15.5 11,23 8.5,15.5 1,13 8.5,10.5'), line('20,1 20,7'), line('17,4 23,4')],
  'Battery': [poly('1,7 21,7 21,18 1,18'), poly('21,10 24,10 24,15 21,15'), rect(4, 10, 6, 5, solid=True)],
  'Wind': [line('1,9 16,9 19,6 19,4 17,2 15,2 13,4'), line('1,14 20,14 23,17 23,19 21,21 19,21 17,19'),
           line('4,19 11,19')],
  'Dismiss': [poly('1,16 5,20 8,20 11,23 14,23 17,20 21,20 24,17 24,8 21,5 17,5 14,2 11,2 8,5 5,5 1,9'),
              line('7,5 11,9'), line('7,20 11,16'), line('16,10 26,10'), line('16,15 26,15')],
  'Bolt': [poly('16,1 5,14 12,14 10,24 21,10 14,10 17,1')],
}
out = os.path.join(os.path.dirname(__file__), 'svg')
for name, parts in ICONS.items():
    open(os.path.join(out, 'AI_25x25_%s.svg' % name), 'w').write(svg('\n'.join(parts)))
