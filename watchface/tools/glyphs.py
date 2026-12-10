#!/usr/bin/env python3
"""Turns a font's digits and colon into flat polygon outlines for the watch to fill at any size.

The watch can't draw bitmap glyphs this big (Pebble caps a glyph at 4096 pixels), so, as
TimeStyle does with vector fonts, the clock fills outlines. Curves are flattened here.

Format, little-endian:
  u16 upm, i16 digit_top (largest yMax of the digits), u8 count (11: '0'-'9' then ':')
  count x u16 offset of each glyph from the start of the file
  glyph: i16 advance, u8 contours, then per contour u8 points and points x (i16 x, i16 y)
  Coordinates are font units, y up from the baseline. Outer contours run clockwise, holes
  counter-clockwise, as TrueType has them.

usage: tools/glyphs.py font.ttf out.bin
"""
import struct, sys
from fontTools.ttLib import TTFont
from fontTools.pens.basePen import BasePen

TOL = 6  # flattening tolerance, font units


class Flatten(BasePen):
    def __init__(self, glyphset):
        super().__init__(glyphset)
        self.contours, self.cur = [], []

    def _moveTo(self, p):
        self.cur = [p]

    def _lineTo(self, p):
        self.cur.append(p)

    def _curveToOne(self, p1, p2, p3):
        p0 = self.cur[-1]
        n = max(2, int((abs(p3[0] - p0[0]) + abs(p3[1] - p0[1]) + abs(p1[0] - p0[0]) + abs(p2[1] - p3[1])) / (TOL * 8)))
        for i in range(1, n + 1):
            t = i / n; u = 1 - t
            self.cur.append((u**3 * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t**3 * p3[0],
                             u**3 * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t**3 * p3[1]))

    def _qCurveToOne(self, p1, p2):
        p0 = self.cur[-1]
        n = max(2, int((abs(p2[0] - p0[0]) + abs(p2[1] - p0[1])) / (TOL * 6)))
        for i in range(1, n + 1):
            t = i / n; u = 1 - t
            self.cur.append((u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]))

    def _closePath(self):
        pts = [(round(x), round(y)) for x, y in self.cur]
        out = []
        for p in pts:  # drop repeats and points on a straight run
            if out and p == out[-1]:
                continue
            if len(out) >= 2:
                (ax, ay), (bx, by) = out[-2], out[-1]
                if (bx - ax) * (p[1] - ay) - (by - ay) * (p[0] - ax) == 0:
                    out[-1] = p
                    continue
            out.append(p)
        if len(out) > 1 and out[0] == out[-1]:
            out.pop()
        if len(out) >= 3:
            self.contours.append(out)
        self.cur = []

    _endPath = _closePath


def main(src, dst):
    f = TTFont(src)
    gs, cmap = f.getGlyphSet(), f.getBestCmap()
    chars = '0123456789:'
    glyphs, top = [], 0
    for ch in chars:
        name = cmap[ord(ch)]
        pen = Flatten(gs)
        gs[name].draw(pen)
        glyphs.append((gs[name].width, pen.contours))
        if ch != ':':
            top = max(top, max(y for c in pen.contours for _, y in c))
    head = struct.pack('<HhB', f['head'].unitsPerEm, top, len(chars))
    blobs = []
    for adv, contours in glyphs:
        b = struct.pack('<hB', adv, len(contours))
        for c in contours:
            assert len(c) < 256
            b += struct.pack('<B', len(c)) + b''.join(struct.pack('<hh', x, y) for x, y in c)
        blobs.append(b)
    off, offsets = len(head) + 2 * len(chars), []
    for b in blobs:
        offsets.append(off); off += len(b)
    open(dst, 'wb').write(head + b''.join(struct.pack('<H', o) for o in offsets) + b''.join(blobs))
    print(dst, off, 'bytes', [len(c) for _, cs in glyphs for c in cs])


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
