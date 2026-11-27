from PIL import Image, ImageDraw
import sys
OUT = sys.argv[1]
BG = (28, 26, 23, 255)
GREY = (120, 114, 104, 255)
ORANGE = (245, 158, 11, 255)
ORANGE2 = (217, 119, 6, 255)

def logo(size, simple=False):
    S = 1024
    im = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([0, 0, S - 1, S - 1], radius=230, fill=BG)
    lw = 120 if simple else 96           # bar thickness
    x0, x1 = 200, 824
    if simple:
        rows = [300, 512, 724]
    else:
        rows = [270, 512, 754]
    # top / bottom grey text lines
    d.rounded_rectangle([x0, rows[0] - lw // 2, x1 - 90, rows[0] + lw // 2], radius=lw // 2, fill=GREY)
    d.rounded_rectangle([x0, rows[2] - lw // 2, x1 - 200, rows[2] + lw // 2], radius=lw // 2, fill=GREY)
    # middle: orange chevron + orange bar (the "spotted" code)
    cy = rows[1]
    ch = 120 if not simple else 130      # chevron half-height
    cw = 110 if not simple else 120
    t = lw * 0.62
    pts = [(x0, cy - ch), (x0 + cw, cy), (x0, cy + ch)]
    d.line(pts, fill=ORANGE, width=int(t * 1.25), joint='curve')
    for p in (pts[0], pts[2]):
        r = t * 0.62
        d.ellipse([p[0] - r, p[1] - r, p[0] + r, p[1] + r], fill=ORANGE)
    r = t * 0.62
    d.ellipse([pts[1][0] - r, pts[1][1] - r, pts[1][0] + r, pts[1][1] + r], fill=ORANGE)
    d.rounded_rectangle([x0 + cw + 90, cy - lw // 2, x1, cy + lw // 2], radius=lw // 2, fill=ORANGE)
    return im.resize((size, size), Image.LANCZOS)

for s in (16, 32, 48, 128):
    logo(s, simple=(s <= 32)).save(f'{OUT}/icons/icon{s}.png')
logo(512).save(f'{OUT}/store/logo-512.png')
print('ok')
