# Draws the menu icon, resources/images/menu_icon.png: the round face in bold black lines, three cards
# and the lens on the right. Exact pixels, no blending. Needs Pillow: python3 icons/menu_icon.py
import math, os
from PIL import Image

N, C = 25, 12                    # pixels, and the middle one
R, LINE = 12.4, 2                # the face's edge, how thick lines are
LENS_X, LENS_R = 28, 13          # the circle whose left edge is the lens' left edge
ROWS = (7, 16)                   # the lines between cards (their top pixel)
BLACK, WHITE, CLEAR = (0, 0, 0, 255), (255, 255, 255, 255), (0, 0, 0, 0)


def pixel(x, y):
    edge, lens = math.hypot(x - C, y - C), math.hypot(x - LENS_X, y - C)
    if edge > R: return CLEAR
    if edge > R - LINE or -LINE / 2 <= lens - LENS_R < LINE / 2: return BLACK
    if lens > LENS_R and any(row <= y < row + LINE for row in ROWS): return BLACK
    return WHITE


im = Image.new('RGBA', (N, N))
for y in range(N):
    for x in range(N): im.putpixel((x, y), pixel(x, y))
im.save(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'resources', 'images', 'menu_icon.png'))
