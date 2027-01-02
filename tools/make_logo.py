"""Draws the app's logo: Domino, one of the desktop cats, looking over a ledge. Pixel for pixel the same head.
Writes src-tauri/icons, docs/images/icon.png and public/logo.png. Run after make_cats.py if the cats change."""
import json, pathlib, shutil, subprocess, tempfile
from PIL import Image, ImageChops, ImageDraw

ROOT = pathlib.Path(__file__).parent.parent
SKY = ['#1a1830', '#221e40', '#2c2552', '#382e66']  # Night, lighter towards the ledge.
LIP, LEDGE, LINE, PAW, TOE = '#7561b0', '#15132a', '#0c0a12', '#fdf5ec', '#cfc4d6'
MOON, STAR, FAINT = '#a897e6', '#f6ecd2', '#7f72b8'  # Moonlight is what keeps a black cat visible at night.
STARS = {(3, 3): STAR, (9, 2): FAINT, (13, 3): STAR, (21, 4): STAR, (1, 8): FAINT, (22, 8): FAINT}
N = 24

def large():
    im = Image.new('RGBA', (N, N))
    d = ImageDraw.Draw(im)
    for y in range(20):
        d.line((0, y, N, y), SKY[y * len(SKY) // 20])
    for at_, c in STARS.items():
        d.point(at_, c)
    sheet = json.loads((ROOT / 'shared/companions.json').read_text(encoding='utf8'))
    w, h = sheet['cell']
    top = sheet['animations']['sit']['row'] * h
    cat = Image.new('RGBA', (N, N))
    cat.alpha_composite(Image.open(ROOT / 'public/companions/domino.png').convert('RGBA').crop((9, top + 12, 27, top + 29)), (3, 4))
    solid = cat.getchannel('A').load()
    for y in range(13):
        for x in range(1, N - 1):
            if not solid[x, y] and (solid[x, y + 1] or (y < 11 and (solid[x - 1, y] or solid[x + 1, y]))):
                d.point((x, y), MOON)
    im.alpha_composite(cat)
    d.rectangle((0, 20, N, 20), LIP)
    d.rectangle((0, 21, N, N), LEDGE)
    paw = ['.ooooo.', 'owwwwwo', 'owwwwwo', 'owswswo', '.ooooo.']
    for x0 in (4, 13):
        for y, row in enumerate(paw):
            for x, c in enumerate(row):
                if c != '.':
                    im.putpixel((x0 + x, 18 + y), Image.new('RGBA', (1, 1), {'o': LINE, 'w': PAW, 's': TOE}[c]).getpixel((0, 0)))
    return im

# For the tray and lists, where the large one would turn to mush. Drawn for exactly 16 pixels.
SMALL = '''
.0000000000000s.
00MM00000000MM00
0MKKM000000MKKM0
1MKIKMMMMMMKIKM1
1MKKKKKWWKKKKKM1
MKKKKKKWWKKKKKKM
MKKKKKKWWKKKKKKM
2KKEGKKWWKKEGKK2
2KKEEKWWWWKEEKK2
2KKKKKWPPWKKKKK2
3KKKKWWWWWWKKKK3
33KKKKWWWWKKKK33
LLWWWKKKKKKWWWLL
OOWWWOOOOOOWWWOO
OOOOOOOOOOOOOOOO
.OOOOOOOOOOOOOO.'''.split()
COLOURS = {**{str(i): c for i, c in enumerate(SKY)}, 's': STAR, 'M': MOON, 'K': '#16131d', 'I': '#a79aa8', 'W': PAW, 'E': '#e6d83a', 'G': '#ffffff', 'P': '#e07b86', 'L': LIP, 'O': LEDGE}

def small():
    im = Image.new('RGBA', (16, 16))
    for y, row in enumerate(SMALL):
        for x, c in enumerate(row):
            if c != '.':
                im.paste(COLOURS[c], (x, y, x + 1, y + 1))
    return im

def rounded(im, size):
    """Crisp pixels on a tile with smooth corners."""
    big = N * 64
    mask = Image.new('L', (big, big))
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, big - 1, big - 1), big * 0.225, 255)
    out = im.resize((size, size), 0) if size % N == 0 else im.resize((big, big), 0).resize((size, size), 1)
    out.putalpha(ImageChops.multiply(out.getchannel('A'), mask.resize((size, size), 1)))
    return out

def at(size):
    return small().resize((size, size), 0) if size in (16, 32) else rounded(large(), size)

if __name__ == '__main__':
    icons = ROOT / 'src-tauri/icons'
    at(1024).save(icons / 'source.png')
    subprocess.run(['npx', 'tauri', 'icon', str(icons / 'source.png')], cwd=ROOT, check=True, shell=True, capture_output=True)
    sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256]
    at(256).save(icons / 'icon.ico', sizes=[(s, s) for s in sizes], append_images=[at(s) for s in sizes[:-1]])
    at(32).save(icons / '32x32.png')
    at(192).save(ROOT / 'docs/images/icon.png')
    at(192).save(ROOT / 'public/logo.png')  # The dock's own button.
