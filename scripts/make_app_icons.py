#!/usr/bin/env python3
"""Build the iPhone and Android app icons and start-up screens from the web logo files.

Sources (already in the repo): icons/mark.png (the 8, transparent) and
icons/logo-dark.png (the wordmark for dark backgrounds, transparent).
Writes:
  iPhone   ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png (1024, no alpha)
           ios/App/App/Assets.xcassets/Splash.imageset/splash-2732x2732*.png (three scales, same picture)
  Android  android/app/src/main/res/mipmap-*/ic_launcher*.png (square, round, adaptive foreground)
           android/app/src/main/res/drawable*/splash.png (all densities, portrait and landscape)

Run from the repo root:  python3 scripts/make_app_icons.py
Needs Pillow only. Safe to re-run; it overwrites the files above.
"""
import os
import sys
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BG_EDGE = (11, 8, 6)        # #0B0806, the app's dark background (also the Android adaptive background)
BG_GLOW = (27, 16, 7)       # the soft warm glow behind the 8 on the web icon


def load_cropped(rel):
    im = Image.open(os.path.join(ROOT, rel)).convert('RGBA')
    return im.crop(im.getbbox())


MARK = load_cropped('icons/mark.png')            # the 8
WORD = load_cropped('icons/logo-dark.png')       # the wordmark, light letters


def background(w, h, glow_at=None):
    """Dark background with a soft warm glow in the middle, like the web icon."""
    cx, cy = (w / 2, h / 2) if glow_at is None else glow_at
    rmax = (((w / 2) ** 2 + (h / 2) ** 2) ** 0.5)
    # Build at low resolution then enlarge: the glow is smooth, and this is fast for 2732 squares.
    sw, sh = max(8, w // 8), max(8, h // 8)
    small = Image.new('RGB', (sw, sh))
    px = small.load()
    for y in range(sh):
        for x in range(sw):
            r = ((((x + .5) * w / sw) - cx) ** 2 + (((y + .5) * h / sh) - cy) ** 2) ** 0.5
            t = min(1.0, r / rmax) ** 1.2
            px[x, y] = tuple(round(BG_GLOW[i] + (BG_EDGE[i] - BG_GLOW[i]) * t) for i in range(3))
    return small.resize((w, h), Image.BICUBIC)


def place(canvas, art, target_h=None, target_w=None, center=None):
    if target_h:
        scale = target_h / art.height
    else:
        scale = target_w / art.width
    size = (max(1, round(art.width * scale)), max(1, round(art.height * scale)))
    piece = art.resize(size, Image.LANCZOS)
    cx, cy = center if center else (canvas.width / 2, canvas.height / 2)
    canvas.alpha_composite(piece, (round(cx - size[0] / 2), round(cy - size[1] / 2))) if canvas.mode == 'RGBA' \
        else canvas.paste(piece, (round(cx - size[0] / 2), round(cy - size[1] / 2)), piece)


def save(img, rel, mode=None):
    path = os.path.join(ROOT, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if mode:
        img = img.convert(mode)
    img.save(path, optimize=True)
    print('wrote', rel, img.size, img.mode)


def ios():
    icon = background(1024, 1024)
    place(icon, MARK, target_h=round(1024 * 0.60))
    save(icon, 'ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png', 'RGB')   # no alpha channel
    # The start-up image is shown aspect-fill on a tall phone, so only the middle ~46% of the width is visible:
    # keep the wordmark well inside it.
    splash = background(2732, 2732)
    place(splash, WORD, target_w=900)
    for name in ('splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png'):
        save(splash, 'ios/App/App/Assets.xcassets/Splash.imageset/' + name, 'RGB')


def android():
    res = 'android/app/src/main/res/'
    densities = {'mdpi': 1.0, 'hdpi': 1.5, 'xhdpi': 2.0, 'xxhdpi': 3.0, 'xxxhdpi': 4.0}
    for d, s in densities.items():
        # square icon (older phones) and round icon
        px = round(48 * s)
        sq = background(px, px)
        place(sq, MARK, target_h=round(px * 0.60))
        save(sq, f'{res}mipmap-{d}/ic_launcher.png', 'RGB')
        rd = sq.convert('RGBA')
        mask = Image.new('L', (px * 4, px * 4), 0)
        ImageDraw.Draw(mask).ellipse((0, 0, px * 4 - 1, px * 4 - 1), fill=255)
        rd.putalpha(mask.resize((px, px), Image.LANCZOS))
        save(rd, f'{res}mipmap-{d}/ic_launcher_round.png')
        # adaptive icon foreground: 108 dp canvas, only the middle 66 dp is guaranteed to show, so the 8
        # (taller than wide) is kept at 50 dp tall, which fits inside that circle with room to spare.
        fp = round(108 * s)
        fg = Image.new('RGBA', (fp, fp), (0, 0, 0, 0))
        place(fg, MARK, target_h=round(50 * s))
        save(fg, f'{res}mipmap-{d}/ic_launcher_foreground.png')
    # start-up screens, every density, portrait and landscape (same sizes as before)
    sizes = {
        'drawable': (480, 320),
        'drawable-land-mdpi': (480, 320), 'drawable-land-hdpi': (800, 480), 'drawable-land-xhdpi': (1280, 720),
        'drawable-land-xxhdpi': (1600, 960), 'drawable-land-xxxhdpi': (1920, 1280),
        'drawable-port-mdpi': (320, 480), 'drawable-port-hdpi': (480, 800), 'drawable-port-xhdpi': (720, 1280),
        'drawable-port-xxhdpi': (960, 1600), 'drawable-port-xxxhdpi': (1280, 1920),
    }
    for folder, (w, h) in sizes.items():
        img = background(w, h)
        short = min(w, h)
        place(img, WORD, target_w=round(short * 0.62) if h > w else round(short * 0.74))
        save(img, f'{res}{folder}/splash.png', 'RGB')


if __name__ == '__main__':
    which = sys.argv[1:] or ['ios', 'android']
    if 'ios' in which:
        ios()
    if 'android' in which:
        android()
