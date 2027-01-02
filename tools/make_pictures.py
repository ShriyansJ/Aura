"""Puts the README's pictures together from what tools/test/showcase.mjs captured. Writes docs/images."""
import json, pathlib, sys
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

ROOT = pathlib.Path(__file__).parent.parent
IN, OUT = pathlib.Path(sys.argv[1]), ROOT / 'docs' / 'images'
OUT.mkdir(parents=True, exist_ok=True)
info = json.loads((IN / 'info.json').read_text())
sheet = json.loads((ROOT / 'shared' / 'companions.json').read_text())
pic = lambda n: Image.open(IN / f'{n}.png').convert('RGBA')


def rounded(im, r):
    """Corners cut at four times the size, so they are smooth."""
    m = Image.new('L', (im.width * 4, im.height * 4)); ImageDraw.Draw(m).rounded_rectangle((0, 0, m.width - 1, m.height - 1), r * 4, 255)
    im = im.convert('RGBA'); im.putalpha(ImageChops.multiply(im.getchannel('A'), m.resize(im.size, Image.LANCZOS))); return im


def save(im, name, quality=90): im.save(OUT / f'{name}.webp', quality=quality, method=6); print(name, im.size, (OUT / f'{name}.webp').stat().st_size // 1024, 'KB')


def scene(name):
    i = info[name]; o = Image.open(i['file']).convert('RGBA').resize((1920, 1080), Image.LANCZOS)
    for n, x, y in i['parts']:
        p = pic(f'{name}-{n}'); o.alpha_composite(p.crop((0, 0, min(p.width, 1920 - x), min(p.height, 1080 - y))), (x, y))
    return o


def font(size, weight=450):
    f = ImageFont.truetype(str(next((ROOT / 'node_modules/@fontsource-variable/lexend/files').glob('lexend-latin-wght-normal.*'))), size)
    f.set_variation_by_axes([weight]); return f


hero = scene('hero'); save(rounded(hero, 26), 'desktop', 92)
for n in ('neon', 'crimson', 'snow', 'space'): save(rounded(scene(n).resize((1280, 720), Image.LANCZOS), 18), f'look-{n}', 88)
for n in ('themes', 'companion'): save(rounded(pic(f'p-{n}'), 14), {'themes': 'looks', 'companion': 'cat'}[n], 92)

# The notch in four states, over the top of the hero's wallpaper.
back = Image.open(info['hero']['file']).convert('RGBA').resize((1920, 1080), Image.LANCZOS)
W, H, G = 640, 224, 16
o = Image.new('RGBA', (W * 2 + G, H * 2 + G))
for i, n in enumerate(('rest', 'music', 'call', 'note')):
    b = back.copy(); b.alpha_composite(pic(f'n-{n}'), (480, 0))
    o.alpha_composite(rounded(b.crop((960 - W // 2, 0, 960 + W // 2, H)), 18), (i % 2 * (W + G), i // 2 * (H + G)))
save(o, 'notch', 92)

# One widget in each material.
W, H = 416, 226
o = Image.new('RGBA', (W * 3 + G * 2, H * 3 + G * 2))
names = {'frosted': 'Glass', 'clear': 'Crystal', 'dark': 'Midnight', 'metallic': 'Metal', 'champagne': 'Champagne', 'pearl': 'Pearl', 'blush': 'Blush', 'aurora': 'Aurora', 'neon': 'Neon'}
for i, (k, name) in enumerate(names.items()):
    b = back.copy(); b.alpha_composite(pic(f'm-{k}')); c = b.crop((0, 0, W, H)); d = c.copy()
    # Only the clock: the next widget is painted over with wallpaper.
    d.paste(back.crop((0, 190, W, H)), (0, 190)); ImageDraw.Draw(d).text((W // 2, 207), name, font=font(17), fill='white', anchor='mm')
    o.alpha_composite(rounded(d, 18), (i % 3 * (W + G), i // 3 * (H + G)))
save(o, 'materials', 92)

# Every cat, each doing something else.
CW, CH = sheet['cell']; K = 3; COLS = 8
acts = ['idle', 'walk', 'sleep', 'pet', 'sit', 'work', 'celebrate', 'eat', 'walk', 'idle', 'sleep', 'celebrate', 'eat', 'sit', 'walk']
frames = []; bowls = Image.open(ROOT / 'public/companions/things.png').convert('RGBA'); food = sheet['things']['kibble']['row'] * CH
for t in range(24):  # Twenty-four holds every loop of four and of six.
    f = Image.new('RGBA', (COLS * CW * K, 2 * CH * K))
    for i, c in enumerate(sheet['characters']):
        a = sheet['animations'][acts[i]]; n = int(t * a['fps'] / 8) % a['frames']
        im = Image.open(ROOT / 'public/companions' / f"{c['id']}.png").convert('RGBA').crop((n * CW, a['row'] * CH, (n + 1) * CW, (a['row'] + 1) * CH))
        if acts[i] == 'eat': im.alpha_composite(bowls.crop((t // 6 * CW, food, (t // 6 + 1) * CW, food + CH)))
        im = im.resize((CW * K, CH * K), 0)
        row = i // COLS; f.alpha_composite(im, (i % COLS * CW * K + (CW * K // 2 if row else 0), row * CH * K))
    frames.append(f)
frames[0].save(OUT / 'cats.webp', save_all=True, append_images=frames[1:], duration=125, loop=0, lossless=True, method=6)
print('cats', frames[0].size, (OUT / 'cats.webp').stat().st_size // 1024, 'KB')
Image.open(ROOT / 'src-tauri/icons/128x128@2x.png').save(OUT / 'icon.png', optimize=True)
