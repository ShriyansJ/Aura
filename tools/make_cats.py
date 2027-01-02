"""Draws the desktop cats: 15 coats, 14 animations, one small pixel at a time, and what they eat, wear, play with and sleep in.
Each sheet is a grid of cells, one row per animation. Cats face right. Clothes have a sheet in the same grid, laid over any cat.
Writes public/companions and shared/companions.json."""
import json, pathlib
from PIL import Image, ImageOps

ROOT = pathlib.Path(__file__).parent.parent
W, H, FLOOR, COLS = 34, 40, 38, 6  # FLOOR: the row the paws stand on. The cats are 32 high, and the rest is for hats.
ANIMS = {  # frames, frames per second
    'idle': (6, 3), 'walk': (4, 8), 'sit': (6, 2), 'sleep': (4, 2), 'work': (4, 5),
    'celebrate': (6, 9), 'held': (4, 6), 'pet': (4, 5), 'eat': (6, 6),
    'sniff': (4, 4), 'lick': (4, 5), 'groom': (6, 5), 'stretch': (6, 4), 'play': (6, 7),
}

# Shapes, drawn facing left. Digits are shade: 0 lit, 1 shaded, 2 deep. i is the inside of an ear, t the tail.
HEAD = '''
...0............
...00.......00..
..0i00.....0i0..
..0i0000000i01..
..000000000001..
.00000000000001.
.00000000000001.
.00000000000011.
.00000000000011.
0000000000000112
0000000000001112
0000000000011112
0111111110111122
.11111111111222.
...2222222222...'''
SIT = '''
.....22222222...
.....00000112...
.....000001200..
.....0010001200.
....00000011000.
...000000010000.
...0000110100000
...0000010100001
..00000000000001
...1121111211112'''
SIT_FLICK = '''
.....22222222...
.....00000112...
.....000001200..
.....0010001200.0
....00000011000.00
...0000000100000.0
...0000110100000.1
...00000101000001
..0000000000000.
...11211112111..'''
# Standing, side on. The head goes over the left end.
TORSO = '''
.........0000000000....
......00000000000000...
.....0000000000000000..
.....0000000000000001..
.....1000000000000011..
......11111111111112...'''
LOAF = '''
............0000000.....
.........000000000000...
.......0000000000000001.
......00000000000000000.
.....0000000000000000001
.....0000000000000000011
....0000111111111ttttt1.
....0001tttttttttttttt..
......tttttttttttttt....'''
# Low over a bowl, front legs folded under, with the thigh showing.
CROUCH = '''
............00000000....
.........0000000000000..
.......00000000000000000
......000000000000000000
.....0000000000001111000
.....0000000000010000100
....00000000000100000010
....10000000000100000001
....11111111111100000011
.....000..1111.100000011
.....000.......00000001.'''
# Front down, back up.
STRETCH = '''
................000000..
..............0000000000
............000000000000
..........00000000000001
........0000000000000001
......000000000000110001
.....00000000000111.0001
....0000000000111...0001
...000000011........0001
.0000000..1.........0001
00000000...........00001'''

def rows(s): return s.strip('\n').split('\n')
def rgb(h): return tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))
def mul(c, k): return tuple(max(0, min(255, round(v * m))) for v, m in zip(c, k))


WHITE, PINK, DARK, ORANGE = '#fcf6ee', '#e9a0a0', '#332c30', '#f09b49'
OUTLINE, TONGUE = rgb('#120e12'), rgb('#e8808c')
# name, breed, main coat (.), markings (x), eyes, markings on the head, the sitting body, the rest of the time
CATS = {
    'marmalade': ('Marmalade', 'Orange tabby', '#f49c45', '#c46c2c', '#4f8f3a', 'tabby', 'socks', 'socks'),
    'biscuit': ('Biscuit', 'Brown tabby', '#a5835b', '#4a3226', '#86a03c', 'tabby', 'tip', 'bars'),
    'misty': ('Misty', 'Silver tabby', '#ccd1de', '#4b4f61', '#3f9a84', 'silver', 'tip', 'bars'),
    'domino': ('Domino', 'Tuxedo', '#2b272d', '#2b272d', '#d9cc3a', 'tuxedo', 'tuxedo', 'socks'),
    'calico': ('Mochi', 'Calico', WHITE, ORANGE, '#c2a032', 'calico', 'calico', 'calico'),
    'ember': ('Ember', 'Tortoiseshell', '#2e2220', '#cf7232', '#f0b23c', 'tortie', 'tortie', 'tortie'),
    'latte': ('Latte', 'Siamese', '#f7eadb', '#54403e', '#3f8fdc', 'point', 'point', 'point'),
    'tigger': ('Maple', 'Ginger tiger', '#e59d50', '#8f4c22', '#3f8f4c', 'tiger', 'tiger', 'bars'),
    'smoke': ('Smoke', 'Russian blue', '#8b9cba', '#8b9cba', '#8cb84a', '', '', ''),
    'ink': ('Ink', 'Black', '#2b2731', '#2b2731', '#f2cb4a', '', '', ''),
    'snow': ('Yuki', 'White', '#fdfafa', '#fdfafa', '#3f9aa0', '', '', ''),
    'oreo': ('Oreo', 'Cow cat', WHITE, '#2b272d', '#a8b83a', 'cow', 'cow', 'cow'),
    'custard': ('Custard', 'Cream', '#f5dab0', '#dcb07a', '#c0962e', 'cream', 'socks', 'socks'),
    'cocoa': ('Cocoa', 'Chocolate', '#7d4933', '#7d4933', '#f0cf58', '', '', ''),
    'ash': ('Ash', 'Snow lynx', '#fbfafd', '#8b8ea4', '#4d6a9c', 'lynx', 'lynx', 'bars'),
}

# Markings, in the same places as HEAD and SIT. x the second colour, W white, D dark, O between the two.
MARKS = {k: rows(v) for k, v in {
    'tabby': """
................
................
....x...........
........x.......
.....x....x.....
.....x.x.x......
................
................
.....W..........
....WWWW........
..WWWWWWWW...xxx
..WWWWWWWW......
..WWWWWWWW....xx
...WWWWWW.......
................""",
    'silver': """
................
................
....x...........
........x.......
.....x....x.....
.....x.x.x......
................
................
................
................
.............xxx
................
..............xx
................
................""",
    'cream': """
................
................
................
................
.....x....x.....
.......x.x......
................
................
................
....WWW.........
..WWWWWWWW....x.
..WWWWWWWW......
..WWWWWWWW....x.
...WWWWWW.......
................""",
    'tiger': """
................
....x.......x...
.....x..........
.......x..x.x...
.....x....x..x..
...........x....
..........x.x.x.
............x...
.....W.......x..
....WWWW....x...
..WWWWWWWW....xx
..WWWWWWWW..x...
..WWWWWWWW...xxx
...WWWWWW..x....
................""",
    'tuxedo': """
................
................
................
................
................
......W.........
.....WW.........
.....WW.........
.....WW.........
....WWWW........
...WWWWW........
..WWWWWWWW......
...WWWWWWW......
....WWWWWW......
.....WWWWW......""",
    'calico': """
...x............
...xx.......DD..
..xxxx.....DDD..
..xxxx.WxDDDDD..
..xxxx.xDDDDDD..
.xxxxx.DDDDDDDD.
.xxxx.xDDDDDDDD.
.xxxx..DDDDDDDD.
.xxx...DDDDDDDD.
...x...DDDDDDDOO
...........O....
................
................
................
................""",
    'cow': """
...x............
...xx.......xx..
..xxxx.....xxx..
..xxxx...xxxxx..
..xxx...xxxxxx..
.xxxx...xxxxxxx.
.xxxx..xxxxxxxx.
.xxxx..xxxxxxxx.
.xxx...xxxxxxxx.
..x....xxxxxxxx.
............xx..
................
................
................
................""",
    'tortie': """
................
...x........xx..
..x..x.....xxx..
.....xxxxxxx....
.....xxxx....O..
......xxx....xx.
....xxxx...xxxx.
......xxx.xxO.x.
......xx....xxx.
O.....xxx..xx..x
......xxxxxxx...
.....xxxx....xx.
xO....xxx....xO.
.xxx.........x..
........xx......""",
    'point': """
...x............
...xx.......xx..
..xxxx.....xxx..
................
................
................
................
....xxxx........
....xxxx........
....xxxx........
...xxxxxx.......
..xxxxxxxx......
...xxxxxxx......
......xx........
................""",
    'lynx': """
................
................
................
............x...
................
............x...
...........xx...
..........xxx...
....xxxx..xx....
..xxxxxxxxx.....
...xxxxxxx......
....x.x.x.......
.xxx.x.xxx...xx.
.xxxxxxxxxxxxxx.
...xxxxxxxxxx...""",
}.items()}
BODY = {k: rows(v) for k, v in {
    'socks': """
................
.....WWWWWW.....
................
................
................
................
................
...WWWWWWW......
..WWWWWWWWWW..x.
...WWWWWWWWW....""",
    'tip': """
................
................
................
................
................
................
................
................
.............xx.
.............xx.""",
    'tuxedo': """
.....WWWWW......
......WWWW......
.......WW..W....
................
................
................
................
...WWWWWWW.WWWWW
..WWWWWWWWWWWWWW
...WWWWWWWWWWWWW""",
    'calico': """
................
................
................
......xxxxxxx.x.
......xxxxxxx...
...DDDDDDDDxx...
...xxDDDDDDxx..x
.........xx...xx
..............xx
................""",
    'cow': """
................
................
................
.........x......
.........xx.....
....x...xxxx....
.....x..xxxx..x.
.....x..xxxx....
....xx...xx...xx
...xx.......xxxx""",
    'tortie': """
........xx......
.......xxxxxx...
.......xxxxx....
.......x..xx....
.......x........
................
.......x.....x..
..........x.xxxx
....x...x..xxxxx
...........xxxxx""",
    'point': """
................
................
................
................
................
................
................
................
..xxxxxxxxxxxxxx
...xxxxxxxxxxxxx""",
    'tiger': """
................
......x...x.....
........x...x...
......x..x.x....
.....x..x..x.x..
.......x..x.....
....x..x..x..x..
....x.x..x..x...
......x..x...xx.
...x..x..x...xx.""",
    'lynx': """
.....x......xx..
...........xx...
......x....xx...
........x...x...
......x..x......
.....x.x..x..x..
....xx..x....x..
......xxx.x..xx.
....x..x.x...xx.
...x..x..x.xx...""",
}.items()}


def mark(key, part, x, y):
    """Which colour one point has: part head, sit, side (standing or lying), paw or tail."""
    _, _, _, _, _, head, sit, side = CATS[key]
    at = lambda g: g[y][x] if 0 <= y < len(g) and 0 <= x < len(g[y]) else '.'
    if part == 'head': return at(MARKS[head]) if head else '.'
    if part == 'sit': return 'x' if x > 15 and sit in ('point', 'calico', 'tortie', 'cow', 'tip') else at(BODY[sit]) if sit else '.'
    if part == 'paw': return {'socks': 'W', 'point': 'x', 'tortie': 'x' if x % 4 == 1 else '.'}.get(side, '.')
    if part == 'tail': return {'bars': 'x' if (x + y) % 4 == 0 else '.', 'point': 'x', 'cow': 'x', 'calico': 'D' if y % 5 == 4 else 'x', 'tortie': 'x' if y % 4 < 2 else '.'}.get(side, '.')
    if side == 'bars': return 'x' if y < 4 and x % 4 == (1 if y < 2 else 2) else '.'
    if side == 'calico': return 'x' if 8 <= x <= 12 and y < 4 else 'D' if 14 <= x <= 19 and 1 <= y <= 4 else '.'
    if side == 'cow': return 'x' if 9 <= x <= 13 and y < 4 or x >= 17 and y < 3 else '.'
    if side == 'tortie': return 'x' if (x * 5 + y * 7) % 11 < 4 else '.'
    return '.'


def colour(key, part, x, y):
    return rgb({'x': CATS[key][3], 'W': WHITE, 'D': DARK, 'O': '#b0683c'}.get(mark(key, part, x, y), CATS[key][2]))


def shade(c, level):
    """Pale fur falls to lilac, colours to something warmer and deeper, dark fur hardly at all."""
    if not level: return c
    light = sum(c)
    k = ((.83, .80, .90), (.67, .64, .75)) if light > 600 else ((.88, .84, .88), (.74, .68, .74)) if light > 200 else ((.88, .82, .95), (.78, .70, .86))
    return mul(c, k[level - 1])


class Frame:
    def __init__(s, key):
        s.key = key; s.hat = None; s.cover = set(); s.front = set(); s.im = Image.new('RGBA', (W, H)); s.px = s.im.load()

    def put(s, x, y, c):
        if 0 <= x < W and 0 <= y < H: s.px[x, y] = (*c, 255)

    def part(s, art, name, ox, oy):
        for y, r in enumerate(rows(art)):
            for x, ch in enumerate(r):
                if ch == '.': continue
                if ch == 'i':
                    # The pink shows through the coat's own colour, apart from Mochi's.
                    near, k = rgb(CATS[s.key][2]), .85 if s.key == 'calico' else .4
                    c = tuple(round(a * k + b * (1 - k)) for a, b in zip(rgb(PINK), near))
                    if s.key in ('ink', 'domino', 'oreo'): c = rgb('#a89aa2')
                else: c = shade(colour(s.key, 'tail' if ch == 't' else name, x, y), 1 if ch == 't' and y == 8 else int(ch) if ch.isdigit() else 0)
                s.put(ox + x, oy + y, c)

    def face(s, ox, oy, look):
        key = s.key; main = CATS[key][2]; eye = CATS[key][4]
        black, glint = rgb('#0d0a0d'), rgb('#ffffff')
        night = key in ('ink', 'domino', 'ember', 'cocoa')
        for n, x in enumerate((2, 8)):
            iris = rgb('#d2b028' if key == 'snow' and n else eye)
            at = lambda i, j, c: s.put(ox + x + i, oy + 8 + j, c)
            if look == 'open':
                at(0, 0, glint); at(1, 0, black); at(0, 1, black); at(1, 1, black); at(0, 2, iris); at(1, 2, iris)
                if n and night: at(2, 1, iris)
            elif look == 'wide':
                for i in range(2):
                    for j in range(-1, 3): at(i, j, iris if j in (-1, 2) else black)
                at(0, 0, glint)
            else:
                # On dark fur a closed eye is a slightly lighter line, not a bright one.
                back = colour(key, 'head', x, 9)
                ink = tuple(round(v * .55 + 78) for v in back) if sum(back) < 330 else rgb('#3a2a2c')
                for i, j in ((-1, 2), (0, 1), (1, 1), (2, 2)) if look == 'happy' else ((0, 1), (1, 1)): at(i, j, ink)
        s.put(ox + 5, oy + 11, rgb('#55404a' if key in ('ink',) else '#5f362a' if key == 'cocoa' else '#6f7d9c' if key == 'smoke' else '#3d2c2c' if key == 'latte' else '#d98089'))

    def head(s, ox, oy, look):
        s.part(HEAD, 'head', ox, oy); s.face(ox, oy, look)
        s.hat = (ox, oy); s.cover = {(ox + x, oy + y) for y, r in enumerate(rows(HEAD)) for x, ch in enumerate(r) if ch != '.'}

    def limb(s, points, part, paw):
        """A leg in front of everything, with its own edge so that it can be told from the body. `paw` says which of it is foot."""
        on = set(points); s.front |= on
        for x, y in {(x + i, y + j) for x, y in on for i, j in ((1, 0), (-1, 0), (0, 1), (0, -1))} - on:
            if 0 <= x < W and 0 <= y < FLOOR and s.px[x, y][3]: s.put(x, y, shade(colour(s.key, part, 8, 6), 2) if sum(rgb(CATS[s.key][2])) > 330 else rgb('#4a434d'))
        for x, y in on: s.put(x, y, colour(s.key, 'paw', x, y) if paw(x, y) else rgb(CATS[s.key][2]))

    def tail(s, x, y, curl, up=False):
        """From the back end, along the floor or held up, with the tip moving."""
        path = [(x, y), (x + 1, y - 1), (x + 2, y - 2), (x + 2, y - 3), (x + 2 - (curl > 2), y - 4)] + ([(x + 2 - curl // 2, y - 5), (x + 1 - curl // 2, y - 6), (x + 1 - curl // 2, y - 7)] if up else [(x + 2 + (curl == 1) - (curl == 2), y - 5)] * bool(curl))
        for n, (a, b) in enumerate(path):
            for k in range(2): s.put(a + k, b, shade(colour(s.key, 'tail', k, n), k))

    def outline(s):
        """A thin dark edge, so that every coat shows on every wallpaper."""
        was = s.im.copy().load()
        for y in range(H):
            for x in range(W):
                if was[x, y][3] == 0 and any(0 <= x + i < W and 0 <= y + j < H and was[x + i, y + j][3] for i, j in ((1, 0), (-1, 0), (0, 1), (0, -1))): s.put(x, y, OUTLINE)


LEGS = [  # x and lift of each leg, far ones first
    [(7, 0), (18, 0), (10, 0), (21, 0)], [(5, 0), (20, 0), (12, 1), (19, 1)],
    [(8, 1), (19, 1), (9, 0), (20, 0)], [(11, 0), (17, 0), (6, 1), (22, 1)],
]


def stand(f, key, step, look, hx, hy, bob=0, tail=0):
    """Side on, on four legs. step picks the legs, hx and hy place the head."""
    oy = FLOOR - 12 - bob
    for n, (x, up) in enumerate(LEGS[step]):
        for y in range(4 + bob):
            for i in range(3):
                paw = y >= 2 + bob
                c = shade(colour(key, 'paw' if paw else 'side', x + i, 6), 2 if n < 2 else 0)
                f.put(3 + x + i, oy + 8 + y - up, c)
    f.part(TORSO, 'side', 4, oy + 2)
    for i in range(8):  # Tail, held up with a curl at the tip.
        x = 25 + (1 if i > 1 else 0) + (1 if i > 4 else 0) + (tail if i > 4 else 0)
        for k in range(2):
            f.put(x + k - (1 if i == 7 else 0), oy + 5 - i, shade(colour(key, 'tail', k, i), k))
    f.head(hx, hy, look)


def pose(f, anim, n):
    key = f.key
    top = FLOOR - 25  # Head's first row when sitting.
    if anim in ('idle', 'sit', 'work', 'pet', 'celebrate', 'lick', 'groom'):
        look, up, flick = 'open', 0, False
        nod = 0
        if anim == 'idle': nod = [0, 0, 1, 1, 0, 0][n]; look = 'shut' if n == 4 else 'open'; flick = n in (2, 3)
        if anim == 'sit': nod = [0, 0, 0, 1, 1, 1][n]; look = 'shut' if n in (3,) else 'open'; flick = n in (1, 2)
        if anim == 'work': nod = [0, 1, 0, 1][n]
        if anim == 'pet': nod = [1, 2, 1, 0][n]; look = 'happy'; flick = n in (1, 2)
        if anim == 'celebrate': up = [0, 3, 5, 5, 3, 0][n]; nod = [1, 0, 0, 0, 0, 1][n]; look = 'happy'; flick = n % 2 == 1
        if anim == 'lick': nod = [0, 0, 1, 1][n]; look = 'happy'; flick = n in (1, 2)
        if anim == 'groom': nod = [1, 1, 2, 2, 2, 1][n]; look = 'shut'; flick = n in (3, 4)
        f.part(SIT_FLICK if flick else SIT, 'sit', 8, FLOOR - 10 - up)
        f.head(8, top + nod - up, look)
        if anim == 'lick':  # The tongue goes round the lips.
            for x, y in (((5, 12), (5, 13)), ((3, 12), (4, 12)), ((5, 10), (5, 11)), ((7, 12), (6, 12)))[n]: f.put(8 + x, top + nod + y, TONGUE)
        if anim == 'groom':  # A paw over the cheek, down and up again.
            y = top + [12, 9, 7, 8, 10, 12][n]
            f.limb([(x, y + i) for i in range(FLOOR - 8 - y) for x in ((9, 10, 11) if i < 3 else (10, 11, 12))], 'sit', lambda _, b: b < y + 3)
            if n in (0, 5): f.put(12, y, TONGUE)
        if anim == 'work':  # A little laptop.
            for x in range(8): f.put(2 + x, FLOOR - 1, rgb('#8d95a8'))
            for i, x in enumerate((2, 2, 1, 1, 0, 0)):
                f.put(x, FLOOR - 2 - i, rgb('#c3cad8')); f.put(x + 1, FLOOR - 2 - i, rgb('#9fdcff' if (i + n) % 3 else '#eaf8ff'))
            for x in range(3): f.put(9 + x, FLOOR - 2 - (x + n) % 2, colour(key, 'sit', 4, 8))
    elif anim == 'walk':
        stand(f, key, n, 'open', 0, FLOOR - 24 - (n % 2), n % 2, [0, 1, 0, -1][n])
    elif anim == 'sleep':
        puff = 1 if n in (1, 2) else 0
        g = rows(LOAF)
        f.part('\n'.join([g[0]] * puff + g), 'side', 8, FLOOR - 9 - puff)
        f.head(1, FLOOR - 15 + (0 if puff else 1) - 1, 'shut')
    elif anim == 'held':
        sway = [0, 1, 0, -1][n]
        f.part(SIT_FLICK if n % 2 else SIT, 'sit', 8 + sway, FLOOR - 11)
        f.head(8, top - 1, 'wide')
    elif anim in ('eat', 'sniff'):
        # Down into the bowl, a bite, then chewing just above it.
        dip, side = ([0, 1, 0, -1, -2, -1][n], [0, 0, 1, 0, 0, 1][n]) if anim == 'eat' else ([-5, -4, -4, -5][n], 0)
        f.tail(28, FLOOR - 2, [0, 0, 1, 2, 1, 0][n])
        f.part(CROUCH, 'side', 5, FLOOR - 11)
        f.head(2 + side, FLOOR - 17 + dip, 'open' if anim == 'sniff' else 'shut')
        if anim == 'eat' and n in (3, 5): f.put(7 + side, FLOOR - 17 + dip + 12, TONGUE)
    elif anim == 'stretch':
        low = [0, 1, 2, 2, 1, 0][n]
        f.tail(31, FLOOR - 11, 3, up=True)
        f.part(STRETCH, 'side', 9, FLOOR - 11)
        f.head(4, FLOOR - 20 + low, 'shut' if 0 < n < 5 else 'open')
        if n in (2, 3):  # A yawn.
            for x, y in ((4, 12), (5, 12), (6, 12), (5, 13)): f.put(4 + x, FLOOR - 20 + low + y, rgb('#a8434e') if y == 12 else TONGUE)
    elif anim == 'play':
        # The back end wiggles, a paw goes out.
        out = [0, 2, 5, 5, 3, 1][n]
        f.tail(28, FLOOR - 3, [0, 2, 3, 2, 3, 1][n], up=True)
        f.part(CROUCH, 'side', 5 + (n % 2), FLOOR - 11)
        f.head(5, FLOOR - 20 + [1, 0, 0, 0, 1, 1][n], 'wide')
        f.limb([(x, FLOOR - y) for x in range(12 - out, 17) for y in ((2, 3) if x > 13 - out else (1, 2, 3))], 'side', lambda a, _: a < 15 - out)


def frame(key, anim, n):
    f = Frame(key); pose(f, anim, n); f.outline()
    return ImageOps.mirror(f.im)


def sheet(key):
    im = Image.new('RGBA', (W * COLS, H * len(ANIMS)))
    for r, (a, (n, _)) in enumerate(ANIMS.items()):
        for i in range(n): im.paste(frame(key, a, i), (i * W, r * H))
    return im


# Things -----------------------------------------------------------------------------------------------------------

# Clothes, placed from the top left of the head. The first number is the row they start on.
WEAR = {
    'bell': ('Bell collar', 'neck', 14, """
..cccccccccccc..
...ccccccccccc..
......yYc.......
......YY........""", {'c': '#d8434e', 'y': '#ffe08a', 'Y': '#d99a2b'}),
    'bow': ('Bow tie', 'neck', 14, """
................
...bb.....bb....
...bbbbBbbbb....
...bbbBBBbbb....
...bb.....bb....""", {'b': '#4f86e0', 'B': '#2c55a8'}),
    'scarf': ('Woolly scarf', 'neck', 13, """
.ssssssssssssss.
.ssSssSssSssSss.
..ssSssSssSssS..
...ssssssssss...
.........sSs....
.........ssS....
.........Sss....
.........w.w....""", {'s': '#e2574c', 'S': '#b23a3a', 'w': '#fff1dd'}),
    'glasses': ('Round glasses', 'face', 7, """
.gggg..gggg.....
gl..gggl..gggggg
g...g.g...g.....
g...g.g...g.....
.gggg..gggg.....""", {'g': '#3a2d22', 'l': '#ffffff'}),
    'flowers': ('Flower crown', 'head', 0, """
...pp...yy...bb.
..pwwp.ywwy.bwwb
.lpwwplywwylbwwb
..lppl.lyyl.lbbl
...l.l..l.l..l..""", {'p': '#ff8fb1', 'y': '#ffd35c', 'b': '#9db8ff', 'w': '#fff8e6', 'l': '#5f9e57'}),
    'beanie': ('Woolly hat', 'head', -5, """
.......ww.......
......wwww......
......wwww......
....tttttttt....
...tttTttTtttt..
..tttTttTttTttt.
..ttTttTttTttTt.
..ttTttTttTttTt.
.wwwwwwwwwwwwww.
.wWwWwWwWwWwWwW.""", {'t': '#3f9c8f', 'T': '#2b7169', 'w': '#fff3e0', 'W': '#dcc9ae'}),
    'phones': ('Headphones', 'head', 0, """
.....dddddddd.....
...ddDDDDDDDDdd...
..dD..........Dd..
..d............d..
.d..............d.
.d..............d.
.d..............d.
.d..............d.
cc..............cc
cC..............Cc
cC..............Cc
cC..............Cc
cc..............cc""", {'d': '#3a3f52', 'D': '#5d657f', 'c': '#ff7d8f', 'C': '#c9475e'}),
    'wizard': ("Wizard's hat", 'head', -8, """
..........mm....
.........mmmn...
........mmmn....
.......mmymn....
......mmmmmn....
......mmmmmmn...
.....mymmmmmn...
.....mmmmmymn...
....yyyyyyyyyy..
..mmmmmmmmmmmmn.
.nmmmmmmmmmmmmnn""", {'m': '#5a49b8', 'n': '#3b2f86', 'y': '#ffd35c'}),
    'crown': ('Crown', 'head', -4, """
....y...y...y...
....yy.yyy.yy...
....yyyyyyyyy...
....yryyyryyyY..
....yyyyyyyyyY..
....YYYYYYYYYY..""", {'y': '#ffd34d', 'Y': '#cf9426', 'r': '#e8455a'}),
}
DISH = """
.rrrrrrrrrrrr.
RrrrrrrrrrrrrR
.oOooooooooOo.
.ooooooooooOO.
..OooooooOOO.."""
PLATE = """
rrrrrrrrrrrrrr
.oooooooooooO.
...OOOOOOOO..."""
CORAL, BLUE, CREAM = {'r': '#ffb49a', 'R': '#c96f55', 'o': '#e58a6e', 'O': '#b9624a'}, {'r': '#a9c8ff', 'R': '#4a6fb5', 'o': '#6f9be6', 'O': '#456ab0'}, {'r': '#fffaf0', 'R': '#cdbfae', 'o': '#e9dccb', 'O': '#b8a793'}
# Each food from a full helping to an empty dish, standing on the row above the dish.
FOOD = {
    'kibble': ('Dry food', DISH, CORAL, ["""
....kKkkKk....
..kKkkKKkKkkk.
.kkKkkkKkkKkkk""", """
...kkKkkK.....
..KkkkKkkKkk..""", """
..kkKkkkKkk...""", """
...k..Kk..k...""", ""], {'k': '#a8683a', 'K': '#6f4023'}, '#8f5730'),
    'milk': ('Milk', DISH, BLUE, ["""
..wwwwwwwwww..
.wwwWwwwwwwww.""", """
..wwwwwwwwWw..""", """
...wwwwwww....""", """
.....www......""", ""], {'w': '#ffffff', 'W': '#dfe7f5'}, '#ffffff'),
    'salmon': ('Salmon', PLATE, CREAM, ["""
....ssssss....
..sslssslsss..
.sslssslssslS.
.SSSSSSSSSSSS.""", """
.....sssss....
...lssslssss..
...sssslsslS..
...SSSSSSSSS..""", """
.......ssss...
......sslssS..
......SSSSSS..""", """
.........ss...
........sSS...""", ""], {'s': '#ff9671', 'l': '#ffd2bd', 'S': '#d96a4a'}, '#ff9671'),
    'prawns': ('Prawns', DISH, BLUE, ["""
...pp..pp.....
..pPp.pPpppp..
.pPppPppPppPp.""", """
...pp..ppp....
..pPpPppPppp..""", """
...pPp.ppP....""", """
.....pP.......""", ""], {'p': '#ffb08f', 'P': '#ef7355'}, '#ffb08f'),
    'cake': ('Birthday cake', PLATE, CREAM, ["""
......f.......
......y.......
...wwwywwww...
..wpwwpwwpww..
..cccccccccc..
..wwwwwwwwww..
..cccccccccc..""", """
....wwwwwww...
....wpwwpwww..
....cccccccc..
....wwwwwwww..
....cccccccc..""", """
.......wwww...
.......wpww...
.......cccc...
.......wwww...
.......cccc...""", """
..........w...
.........ccc..""", ""], {'w': '#fff4ee', 'p': '#ff7d9c', 'c': '#b5713f', 'y': '#8fc7ff', 'f': '#ffc53d'}, '#b5713f'),
}
YARN = """
..aaaa..
.aAaaAa.
aaaAAaaA
aAaaaAaA
aaAAaaAA
.aaaAAA.
..AAAA.."""
MOUSE = """
....gg..
..gggpg.
.gggggg.
gbgggggG
pggggGGG"""
BEDS = {  # In front of the sleeper, so that it sinks in.
    'cushion': ('Cushion', """
.aa............................aa.
.aaa..........................aaa.
aaaaa........................aaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaA
aaaAaaaaaaaAaaaaaaaAaaaaaaaAaaaaaA
.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA.""", {'a': '#f29ab2', 'A': '#c96a88'}),
    'basket': ('Basket', """
.bb............................bb.
bBbB..........................BbBb
wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww
bBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbB
BbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBb
.BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB.""", {'w': '#fff0d8', 'b': '#c98f55', 'B': '#96602f'}),
}


class Layer(Frame):
    """Something laid over a cat: same cell, its own dark edge."""
    def stamp(s, art, colours, ox, oy, hole=frozenset()):
        for y, r in enumerate(rows(art)):
            for x, ch in enumerate(r):
                if ch in colours and (ox + x, oy + y) not in hole and oy + y < FLOOR: s.put(ox + x, oy + y, rgb(colours[ch]))

    def done(s, hole=frozenset(), edge=True):
        was = s.im.copy()
        if edge: s.outline()
        for x, y in hole:
            if 0 <= x < W and 0 <= y < H and not was.getpixel((x, y))[3]: s.px[x, y] = (0, 0, 0, 0)
        return ImageOps.mirror(s.im)


def clothes(name):
    _, slot, row, art, colours = WEAR[name]
    im = Image.new('RGBA', (W * COLS, H * len(ANIMS)))
    for r, (a, (n, _)) in enumerate(ANIMS.items()):
        for i in range(n):
            f = Frame('snow'); pose(f, a, i); (ox, oy), l = f.hat, Layer('snow')
            # What goes round the neck passes behind the chin, and never over a raised paw.
            hole = (f.cover if slot == 'neck' else set()) | f.front
            if name == 'phones':  # The band goes behind the ears, and the cups sit outside the face.
                hole |= {(ox + x, oy + y) for y, r in enumerate(rows(HEAD)[:4]) for x, ch in enumerate(r) if ch != '.' and (x < 7 or x > 10)}
                ox -= 1
            l.stamp(art, colours, ox, oy + row, hole)
            im.paste(l.done(hole, slot != 'face'), (i * W, r * H))
    return im


def things():
    """One row each: helpings of food, a toy in step with the playing cat, and beds."""
    out, index = [], {}
    def add(k, name, kind, cells): index[k] = {'name': name, 'kind': kind, 'row': len(out), 'frames': len(cells)}; out.append(cells)
    for k, (name, dish, dc, heaps, fc, crumb) in FOOD.items():
        cells = []
        for n, heap in enumerate(heaps):
            l = Layer('snow'); deep = len(rows(dish))
            if heap: l.stamp(heap, fc, 0, FLOOR - deep - len(rows(heap)) + (dish is DISH))
            l.stamp(dish, dc, 0, FLOOR - deep)
            l.outline()
            if k != 'milk':  # A few crumbs beside the dish, more with every bite.
                for x, y in ((15, 1), (17, 2), (14, 2), (19, 1))[:n]: l.put(x, FLOOR - y, rgb(crumb))
            cells.append(ImageOps.mirror(l.im))
        add(k, name, 'food', cells)
    roll = [0, 0, -1, -3, -2, -1]
    for k, name, art, c in (('yarn', 'Ball of yarn', YARN, {'a': '#ff8f6b', 'A': '#d15a45'}), ('mouse', 'Toy mouse', MOUSE, {'g': '#b9bfcc', 'G': '#8a90a3', 'b': '#1b1720', 'p': '#f29ab2'})):
        cells = []
        for n in range(6):
            l = Layer('snow'); a = rows(art); w = len(a[0])
            if k == 'yarn' and n in (3, 4): a = [''.join(r) for r in zip(*a[::-1])]; a = [r.ljust(w, '.') for r in a]
            x = 3 + roll[n]; up = (1 if n == 3 else 0) if k == 'mouse' else 0
            l.stamp('\n'.join(a), c, x, FLOOR - len(a) - up)
            l.outline()
            cells.append(ImageOps.mirror(l.im))
        add(k, name, 'toy', cells)
    for k, (name, art, c) in BEDS.items():
        l = Layer('snow'); l.stamp(art, c, 0, FLOOR - len(rows(art))); add(k, name, 'bed', [l.done()])
    im = Image.new('RGBA', (W * COLS, H * len(out)))
    for r, cells in enumerate(out):
        for i, c in enumerate(cells): im.paste(c, (i * W, r * H))
    return im, index


if __name__ == '__main__':
    out = ROOT / 'public' / 'companions'; (out / 'wear').mkdir(parents=True, exist_ok=True)
    for k in CATS: sheet(k).save(out / f'{k}.png', optimize=True)
    worn = {k: clothes(k) for k in WEAR}; sit = list(ANIMS).index('sit') * H
    for k, im in worn.items(): im.save(out / 'wear' / f'{k}.png', optimize=True)
    # Where each is drawn, so it can be shown on its own.
    box = lambda im: (lambda b: [b[0], b[1], b[2] - b[0], b[3] - b[1]])(im.getbbox())
    im, index = things(); im.save(out / 'things.png', optimize=True)
    for t in index.values(): t['box'] = box(im.crop((0, t['row'] * H, W, t['row'] * H + H)))
    (ROOT / 'shared' / 'companions.json').write_text(json.dumps({
        'cell': [W, H], 'columns': COLS, 'floor': FLOOR, 'tall': 32,
        'animations': {a: {'row': r, 'frames': n, 'fps': f} for r, (a, (n, f)) in enumerate(ANIMS.items())},
        'things': index, 'wear': {k: {'name': v[0], 'slot': v[1], 'box': box(worn[k].crop((0, sit, W, sit + H)))} for k, v in WEAR.items()},
        'characters': [{'id': k, 'name': v[0], 'breed': v[1]} for k, v in CATS.items()],
    }, indent=1))
    print('ok')
