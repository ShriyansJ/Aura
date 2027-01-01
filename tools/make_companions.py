"""Draws the desktop companion sprite sheets: 15 characters, 8 animations, pixel by pixel.
Each sheet is a grid of 62x56 cells, one row per animation. Characters face right."""
import json, math, pathlib
import numpy as np
from PIL import Image

# Drawing coordinates start at (-OX, -OY), which leaves room for tails and ears.
W, H, OX, OY, COLS, FLOOR = 62, 56, 4, 8, 6, 44
ROOT = pathlib.Path(__file__).parent.parent
YY, XX = np.mgrid[0:H, 0:W].astype(float)
YY -= OY
XX -= OX
ANIMS = {  # frames, frames per second, loops
    'idle': (6, 4, True), 'walk': (6, 9, True), 'sit': (6, 3, True), 'sleep': (4, 2, True),
    'work': (4, 6, True), 'celebrate': (6, 9, True), 'held': (4, 6, True), 'pet': (4, 6, True),
}


def rgb(h): return np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], float)
def darker(h, k=.78):
    c = rgb(h) * k; c[2] = min(255, c[2] * 1.06); return c


class Art:
    def __init__(s, line):
        s.px = np.zeros((H, W, 3)); s.a = np.zeros((H, W), bool); s.line = rgb(line)

    def part(s, m, col, shade=True, rim=True, clip=None):
        """Adds a shape. Where it overlaps earlier shapes it gets a darker rim so it stays readable."""
        if clip is not None: m = m & clip
        if not m.any(): return m
        c = rgb(col)
        if rim:
            d = m.copy(); d[1:] |= m[:-1]; d[:-1] |= m[1:]; d[:, 1:] |= m[:, :-1]; d[:, :-1] |= m[:, 1:]
            s.px[d & ~m & s.a] = s.px[d & ~m & s.a] * .62
        s.px[m] = c
        if shade:
            ys = np.where(m.any(1))[0]; cut = ys[0] + (ys[-1] - ys[0]) * .70 - OY
            s.px[m & (YY > cut + (XX - 28) * .06)] = darker(col, .84)
            up = m.copy(); up[1:] &= ~m[:-1]; up[0] = False
            s.px[up] = np.minimum(255, c * 1.06 + 14)
        s.a |= m
        return m

    def dot(s, x, y, col, w=1, h=1):
        x, y = int(round(x)) + OX, int(round(y)) + OY
        s.px[max(0, y):y + h, max(0, x):x + w] = rgb(col); s.a[max(0, y):y + h, max(0, x):x + w] = True

    def done(s):
        d = s.a.copy(); d[1:] |= s.a[:-1]; d[:-1] |= s.a[1:]; d[:, 1:] |= s.a[:, :-1]; d[:, :-1] |= s.a[:, 1:]
        o = np.zeros((H, W, 4), np.uint8); o[d, :3] = s.line; o[d, 3] = 255
        o[s.a, :3] = np.clip(s.px[s.a], 0, 255)
        return o


def oval(x, y, rx, ry, rot=0):
    dx, dy = XX - x, YY - y; c, s = math.cos(rot), math.sin(rot)
    return ((dx * c + dy * s) / rx) ** 2 + ((-dx * s + dy * c) / ry) ** 2 <= 1
def rect(x, y, w, h): return (XX >= x) & (XX < x + w) & (YY >= y) & (YY < y + h)
def tri(a, b, c):
    def e(p, q): return (XX - p[0]) * (q[1] - p[1]) - (YY - p[1]) * (q[0] - p[0])
    u, v, w = e(a, b), e(b, c), e(c, a)
    return ((u >= 0) & (v >= 0) & (w >= 0)) | ((u <= 0) & (v <= 0) & (w <= 0))
def line(pts, r):
    m = np.zeros((H, W), bool)
    for (x0, y0, ra), (x1, y1, rb) in zip([(*p, r if np.isscalar(r) else r[i]) for i, p in enumerate(pts[:-1])], [(*p, r if np.isscalar(r) else r[i + 1]) for i, p in enumerate(pts[1:])]):
        for t in np.linspace(0, 1, 14): m |= oval(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, ra + (rb - ra) * t, ra + (rb - ra) * t)
    return m


# name, species, body, belly or face, second colour, eyes, blush, outline
C = {
 'ink': ('Ink', 'cat', '#3b3745', '#57515f', '#2b2833', '#ffd76a', '#8a5a78', '#15121c'),
 'calico': ('Mochi', 'cat', '#f4eff2', '#ffffff', '#8f8794', '#4a3f52', '#f7a8b8', '#3a2f45'),
 'shiba': ('Kinako', 'dog', '#e5a05c', '#fff3df', '#c97f3e', '#3a2a24', '#f2a08a', '#46291c'),
 'fox': ('Maple', 'fox', '#e8743c', '#fff1e2', '#4a2a28', '#35211f', '#f4a184', '#3f1d18'),
 'redpanda': ('Momiji', 'panda', '#b8502e', '#fbe6d0', '#3c2220', '#1e1414', '#ee9a7a', '#2c1614'),
 'bunny': ('Usagi', 'bunny', '#f2e6e4', '#ffffff', '#f3b9c4', '#b0486a', '#f7a9bb', '#5a3d4c'),
 'sheep': ('Cotton', 'sheep', '#fbf4ea', '#e8c9b4', '#d9bfae', '#3d2f38', '#f2a9a9', '#564650'),
 'penguin': ('Pip', 'penguin', '#34425e', '#f8fbff', '#ffab45', '#1b2338', '#f7a6a6', '#161d30'),
 'duck': ('Yuzu', 'duck', '#ffd75e', '#fff0b0', '#ff9340', '#3a2c20', '#ffab7c', '#6a4218'),
 'owl': ('Hoot', 'owl', '#8a6b56', '#ead7bd', '#f0a848', '#2c211c', '#d99a7a', '#32241e'),
 'raven': ('Quill', 'raven', '#3a3f5e', '#555c86', '#8b90a8', '#f2f4ff', '#6e6a9c', '#14162a'),
 'frog': ('Ame', 'frog', '#7cc26a', '#e9f6c8', '#5aa052', '#22331f', '#f49c8c', '#24452a'),
 'axolotl': ('Lotl', 'axolotl', '#f8b4c8', '#ffdbe4', '#e0618c', '#3c2440', '#f58aa6', '#743a5a'),
 'slime': ('Jelly', 'slime', '#59dcc8', '#a8f5e6', '#2fae9f', '#123f44', '#ff9ec4', '#0f5557'),
 'robot': ('Bit', 'robot', '#cfd8ea', '#1b2440', '#7f8fb5', '#5ef0ff', '#5ef0ff', '#2a3350'),
}


def eyes(a, x, y, kind, col, blush, gap=8, white=True):
    """x, y: middle of the face."""
    l, r = x - gap / 2, x + gap / 2
    for ex, out in ((l, -1), (r, 1)):
        ex = int(round(ex - .5)); y = int(round(y))
        if kind == 'open':
            a.dot(ex, y - 1, col, 2, 3)
            if white: a.dot(ex + (1 if out > 0 else 1), y - 1, '#ffffff')
        elif kind == 'half': a.dot(ex, y, col, 2, 1); a.dot(ex, y + 1, col, 2, 1)
        elif kind == 'shut': a.dot(ex - 1, y + 1, col, 4, 1)
        elif kind == 'sleep': a.dot(ex - 1, y, col); a.dot(ex, y + 1, col, 2, 1); a.dot(ex + 2, y, col)
        elif kind == 'happy': a.dot(ex - 1, y + 1, col); a.dot(ex, y, col, 2, 1); a.dot(ex + 2, y + 1, col)
        elif kind == 'wide': a.dot(ex - 1, y - 2, '#ffffff', 4, 5); a.dot(ex, y - 1, col, 2, 3)
        if blush: a.dot(ex + (-2 if out < 0 else 2), y + 3, blush, 2, 1)


def frame(key, anim, f):
    name, sp, body, belly, second, eye, blush, outline = C[key]
    n = ANIMS[anim][0]; ph = f / n * 2 * math.pi
    a = Art(outline)
    breathe = round(math.sin(ph) * .5 + .5) if anim in ('idle', 'sit', 'sleep', 'work') else 0
    jump = [0, -5, -9, -9, -5, 0][f] if anim == 'celebrate' else 0
    look = 'open'
    if anim == 'sleep': look = 'sleep'
    elif anim in ('celebrate', 'pet'): look = 'happy'
    elif anim == 'held': look = 'wide'
    elif anim == 'idle' and f == 5: look = 'shut'
    elif anim == 'sit' and f == 4: look = 'shut'
    bird = sp in ('penguin', 'duck', 'owl', 'raven')
    dark_eyes = eye

    def head(x, y, tilt=0):
        rx, ry = (10.5, 8.5) if sp != 'sheep' else (8.5, 7.5)
        tw = round(math.sin(ph)) if anim in ('pet', 'celebrate') else 0
        drop = 2 if anim == 'sleep' else 0
        if sp == 'cat':
            for s in (-1, 1):
                col = '#e9a05a' if key == 'calico' and s > 0 else ('#8f8794' if key == 'calico' else body)
                a.part(tri((x + s * 10, y - 2), (x + s * 2.5, y - 7), (x + s * 8.5, y - 14 + drop + (tw if s > 0 else 0))), col, False)
                a.part(tri((x + s * 8.4, y - 5), (x + s * 5, y - 7), (x + s * 7.8, y - 11 + drop)), blush, False, False)
        if sp in ('dog', 'fox'):
            big = sp == 'fox'
            for s in (-1, 1):
                a.part(tri((x + s * 10, y - 2), (x + s * 2, y - 6), (x + s * (9 if big else 8), y - (15 if big else 12) + drop)), second if big else body, False)
                a.part(tri((x + s * 8.5, y - 4), (x + s * 4.5, y - 6), (x + s * 7.6, y - (11 if big else 9.5) + drop)), belly, False, False)
        if sp == 'panda':
            for s in (-1, 1): a.part(oval(x + s * 8, y - 7 + drop * .5, 4, 4), body); a.part(oval(x + s * 8, y - 7 + drop * .5, 2, 2), belly, False, False)
        if sp == 'bunny':
            flop = {'sleep': 6, 'walk': round(math.sin(ph) * 1.5), 'celebrate': -jump // 4}.get(anim, 0)
            for s in (-1, 1):
                top = (x + s * (4 + flop * .7), y - 20 + abs(flop) * 1.2)
                a.part(line([(x + s * 4, y - 6), top], [3, 2.4]), body, False); a.part(line([(x + s * 4, y - 7), (top[0], top[1] + 1)], [1.2, 1]), second, False, False)
        if sp == 'axolotl':
            for s in (-1, 1):
                for k, (dx, dy) in enumerate(((14, -7), (16, -1), (14, 5))):
                    w = math.sin(ph + k) * .8
                    a.part(line([(x + s * 8, y + dy * .4), (x + s * dx, y + dy + w)], [2, 1.2]), second, False)
        if sp == 'frog':
            for s in (-1, 1): a.part(oval(x + s * 6, y - 7 + drop * .5, 4, 4), body, False)
        if sp == 'sheep':
            for k in range(7): a.part(oval(x - 8 + k * 2.7, y - 5 - 2.4 * math.sin(k / 6 * math.pi), 3.6, 3.6), body, False, False)
            for s in (-1, 1): a.part(oval(x + s * 10, y, 3.4, 2), second, False)
        m = a.part(oval(x, y, rx, ry), belly if sp == 'sheep' else body)
        if sp == 'sheep':
            for k in range(5): a.part(oval(x - 6 + k * 3, y - 7, 2.8, 2.8), body, False, False)
        if key == 'calico':
            a.part(oval(x + 7, y - 6, 6.5, 5.5), '#e9a05a', False, False, m); a.part(oval(x - 8, y - 6, 6, 5), '#8f8794', False, False, m)
        if sp in ('dog', 'fox'):
            for s in (-1, 1): a.part(oval(x + s * 6, y + 5, 6, 5), belly, False, False, m)
            a.part(oval(x, y + 6, 5, 4.5), belly, False, False, m)
            if sp == 'dog':
                for s in (-1, 1): a.dot(x + s * 4 - 1, y - 4, belly, 2, 1)
        if sp == 'panda':
            for s in (-1, 1): a.part(oval(x + s * 7, y + 2, 4, 5), belly, False, False, m); a.dot(x + s * 4.5 - 1, y - 4, belly, 3, 2)
            a.part(oval(x, y + 5, 4.5, 3.5), belly, False, False, m)
        if key == 'ink': a.part(oval(x, y + 5, 4, 2.6), belly, False, False, m)
        if sp == 'frog':
            a.part(oval(x, y + 6, 8, 3.5), belly, False, False, m)
        if sp == 'frog':
            eyes(a, x, y - 7 + drop * .5, look, dark_eyes, None, 12)
            a.dot(x - 8, y + 1, blush, 2, 1); a.dot(x + 7, y + 1, blush, 2, 1)
            a.dot(x - 3, y + 2, outline, 6, 1); a.dot(x - 4, y + 1, outline); a.dot(x + 3, y + 1, outline)
        else:
            eyes(a, x, y, look, dark_eyes, blush, 9 if sp != 'sheep' else 7, key != 'ink')
            nose = {'cat': blush, 'bunny': second, 'axolotl': None}.get(sp, outline)
            if nose: a.dot(x - 1, y + 2, nose, 2, 1)
            if sp == 'axolotl': a.dot(x - 3, y + 2, outline); a.dot(x + 2, y + 2, outline); a.dot(x - 2, y + 3, outline, 4, 1)
            else: a.dot(x - 2, y + 3, outline); a.dot(x + 1, y + 3, outline); a.dot(x - 1, y + 4, outline, 2, 1)

    def tail(x, y, up=1.0):
        w = math.sin(ph) * 2
        if sp == 'cat':
            col = '#8f8794' if key == 'calico' else body
            pts = [(x, y), (x - 5, y - 1), (x - 8, y - 6 * up + w * .5), (x - 6 + w, y - 12 * up)] if up > .3 else [(x, y), (x - 6, y + 1), (x - 3, y + 3), (x + 8, y + 3)]
            a.part(line(pts, 1.7), col, False)
        elif sp == 'dog':
            a.part(oval(x - 2 + w * .4, y - 5 * max(up, .5), 4.6, 4.6), body); a.part(oval(x - 1 + w * .4, y - 5 * max(up, .5), 1.8, 1.8), belly, False, False)
        elif sp in ('fox', 'panda'):
            pts = [(x, y), (x - 6, y - 2 * up), (x - 11, y - 8 * up + w)] if up > .3 else [(x, y), (x - 6, y + 1), (x - 2, y + 3), (x + 7, y + 2)]
            a.part(line(pts, [2.2, 4.4, 3] if up > .3 else [2.2, 3.4, 3.6, 2.6]), body)
            tip = pts[-1]; a.part(oval(*tip, 3.2, 3.2), belly if sp == 'fox' else second, False, False)
            if sp == 'panda' and up > .3: a.part(oval(x - 7, y - 3.5 * up, 1.4, 4), second, False, False)
        elif sp in ('bunny', 'sheep'): a.part(oval(x - 1, y - 2, 3.2, 3.2), belly if sp == 'bunny' else body, False)
        elif sp == 'axolotl': a.part(tri((x + 3, y - 4), (x + 3, y + 3), (x - 11, y - 3 * up + w)), body, False); a.part(tri((x, y - 3), (x - 9, y - 5 * up + w), (x - 2, y)), second, False, False)

    def laptop():
        a.part(rect(38, FLOOR - 9 , 2, 8), '#9aa4bd', False); a.part(rect(39, FLOOR - 10, 10, 8), '#39415c', False); a.part(rect(33, FLOOR - 2, 14, 2), '#aab3cb', False, True)
        a.dot(43, FLOOR - 7, '#8ff0ff' if f % 2 else '#c9a2ff', 2, 2)

    def sparkle():
        for k, (sx, sy) in enumerate(((6, 12), (49, 9), (11, 26), (47, 25))):
            if (f + k) % 3 == 0: a.dot(sx, sy, '#ffe08a'); a.dot(sx - 1, sy + 1, '#ffe08a', 3, 1); a.dot(sx, sy + 2, '#ffe08a')

    if sp == 'slime' or sp == 'robot':
        sq = {'idle': math.sin(ph) * .8, 'walk': math.sin(ph) * 2, 'sleep': 2.4 + math.sin(ph) * .5, 'sit': .8 + math.sin(ph) * .5, 'work': math.sin(ph * 2) * .6,
              'celebrate': [2.5, -2, -2.5, -1, -1.5, 2][f], 'held': -3 + math.sin(ph) * .5, 'pet': math.sin(ph) * 1.6}[anim]
        x = 26 if anim != 'work' else 22
        hop = jump if anim != 'walk' else -max(0, round(math.sin(ph) * 3)) if sp == 'slime' else 0
        if sp == 'slime':
            rx, ry = 13 + sq, 11 - sq; cy = FLOOR - ry + hop - (4 if anim == 'held' else 0)
            m = a.part((oval(x, cy, rx, ry) | (oval(x, FLOOR - 4 + hop, rx + 1, 4.5) & (anim != 'held'))) & (YY < FLOOR + hop), body)
            a.part(oval(x - rx * .4, cy - ry * .5, 3, 2), belly, False, False, m); a.dot(x - rx * .4 + 4, cy - ry * .45, belly, 2, 1)
            a.part(oval(x + 7, cy + ry * .45, 2, 1.6), second, False, False, m); a.part(oval(x - 8, cy + ry * .6, 1.4, 1.2), second, False, False, m)
            tip = math.sin(ph + 1) * 1.5
            a.part(line([(x, cy - ry + 1), (x + 1, cy - ry - 3), (x + 2 + tip, cy - ry - 5)], [3, 1.6, .9]), body, False, False)
            eyes(a, x + 2, cy + 1, look, eye, blush, 9); a.dot(x + 1, cy + 4, outline, 2, 1)
        else:
            by = FLOOR - 7 + hop; low = 5 if anim in ('sleep', 'sit') else 0; hy = by - 15 + low + breathe - (2 if anim == 'held' else 0)
            step = round(math.sin(ph) * 2) if anim == 'walk' else 0
            if not low:
                for s, o in ((-4, step), (3, -step)): a.part(rect(x + s + o * .5, by + 2, 4, 5 if anim != 'held' else 7), second)
            a.part(oval(x, by - 1 + low * .8, 7.5, 6.5), body); a.part(rect(x - 2, by - 2 + low * .8, 5, 3), second, False, False); a.dot(x - 1, by - 1 + low * .8, '#ffcf6a' if f % 2 else '#ff7aa8', 1, 1); a.dot(x + 1, by - 1 + low * .8, eye)
            arm = -7 if anim == 'celebrate' else (round(math.sin(ph * 2)) if anim == 'work' else (3 if anim != 'held' else -4))
            for s in (-1, 1): a.part(line([(x + s * 7, by - 3 + low * .8), (x + s * 10, by - 1 + arm + low * .5)], 1.5), second, False)
            a.part(rect(x - .5, hy - 13, 2, 5), second, False); a.part(oval(x + .5, hy - 14, 2, 2), '#ff7aa8' if f % 2 else '#ffb3cf', False)
            m = a.part((rect(x - 11, hy - 8, 23, 16) & oval(x + .5, hy, 13, 10.5)), body); a.part(rect(x - 8, hy - 5, 17, 10) & oval(x + .5, hy, 10.5, 7), belly, False, True, m)
            eyes(a, x + .5, hy, look if look != 'wide' else 'open', eye, None, 8, False)
        if anim == 'work': laptop()
        if anim == 'celebrate': sparkle()
        return a.done()

    if bird:
        x = 26 if anim != 'work' else 21
        sway = math.sin(ph) * 1.3 if anim == 'walk' else 0
        low = {'sit': 3, 'sleep': 4, 'work': 2}.get(anim, 0); base = FLOOR - 3 + jump
        cy = base - 11 + low + breathe * .6 - (3 if anim == 'held' else 0)
        feet = second if sp != 'raven' else second
        if anim not in ('sleep', 'sit'):
            lift = round(math.sin(ph) * 1.6) if anim == 'walk' else 0
            for s, o in ((-5, lift), (2, -lift)):
                fy = base - max(0, o) + (-2 if anim == 'held' else 0)
                if sp in ('duck', 'raven'): a.part(rect(x + s + 1, fy - 2, 2, 4), feet, False)
                a.part(rect(x + s, fy + 1, 5, 2), feet, False)
        rx, ry = {'penguin': (10.5, 13), 'duck': (11, 9), 'owl': (11.5, 13), 'raven': (10, 9)}[sp]
        flap = {'celebrate': -6, 'held': -4, 'pet': -2 + math.sin(ph) * 2, 'walk': math.sin(ph) * 1.5, 'work': math.sin(ph * 2)}.get(anim, 0)
        if sp in ('penguin', 'owl'):
            if sp == 'owl':
                for s in (-1, 1): a.part(tri((x + sway + s * 10, cy - 6), (x + sway + s * 3, cy - 11), (x + sway + s * 9, cy - 16 + (3 if anim == 'sleep' else 0))), body, False)
            m = a.part(oval(x + sway * .5, cy, rx, ry, sway * .04), body)
            a.part(oval(x + 1 + sway * .5, cy + 4, rx * .74, ry * .68), belly, True, False, m)
            if sp == 'penguin':
                for s in (-1, 1): a.part(oval(x + 1 + s * 4 + sway * .6, cy - 4, 4.6, 4.4), belly, False, False, m)
            else:
                for s in (-1, 1): a.part(oval(x + 1 + s * 5 + sway * .6, cy - 4, 5, 5), belly, False, True, m)
                for k in range(3): a.dot(x - 3 + k * 3 + (1 if k % 2 else 0), cy + 5 + k % 2 * 2, '#b08d70', 2, 1)
            for s in (-1, 1): a.part(line([(x + s * (rx - 1), cy - 1), (x + s * (rx + 2), cy + 5 + flap * (1.2 if s > 0 or anim != 'pet' else .5))], [2.4, 1.7]), body if sp == 'penguin' else '#6f5443')
            fx, fy = x + 1 + sway * .6, cy - 4
            eyes(a, fx, fy, look, eye, blush, 9 if sp == 'penguin' else 10)
            a.part(oval(fx, fy + 2.5, 2.2, 1.5), second, False, True)
        else:
            tx = x - 9
            a.part(tri((tx + 3, cy + 1), (tx + 2, cy + 7), (tx - 6, cy - 1 - math.sin(ph) * 1.2)) if sp == 'duck' else tri((tx + 4, cy + 1), (tx + 4, cy + 7), (tx - 8, cy + 8 + math.sin(ph))), body, False)
            a.part(oval(x, cy + 4, rx, ry - 1), body); a.part(oval(x + 4, cy + 7, 6, 4.5), belly, False, False, oval(x, cy + 4, rx, ry - 1))
            hx, hy = x + 5 + (1 if anim == 'walk' and f % 2 else 0), cy - 7 + (4 if anim == 'sleep' else 0) + breathe * .5
            a.part(oval(hx, hy, 8.5, 7.6), body)
            if sp == 'duck': a.part(line([(hx - 1, hy - 7), (hx - 2, hy - 10), (hx + 1, hy - 11)], .9), body, False, False)
            else: a.part(tri((hx - 7, hy - 3), (hx, hy - 7), (hx - 6, hy - 10)), body, False, False)
            eyes(a, hx + 1, hy, look, eye, blush, 8, sp == 'duck')
            a.part(oval(hx + 2, hy + 3, 3.6, 1.7) if sp == 'duck' else tri((hx, hy + 1), (hx, hy + 5), (hx + 8, hy + 3.5)), second, False, True)
            a.part(oval(x - 2, cy + 4 + min(0, flap) * .8, 6, 4, -.25 - flap * .09), '#f2c03e' if sp == 'duck' else belly, True, True)
        if anim == 'work': laptop()
        if anim == 'celebrate': sparkle()
        return a.done()

    # Four-legged characters.
    paw = belly if sp in ('cat', 'dog', 'bunny', 'axolotl', 'frog') and key != 'ink' else second if sp in ('fox', 'panda', 'sheep') else body
    def leg(x, top, bottom, w=4, col=None):
        a.part(rect(x, top, w, bottom - top), col or (second if sp in ('fox', 'panda') else body if sp != 'sheep' else second), False); a.part(rect(x, bottom - 2, w, 2), paw, False, False)
    def wool(x, y, rx, ry):
        a.part(oval(x, y, rx, ry), body)
        if sp == 'sheep':
            for k in range(9): t = math.pi + k / 8 * math.pi; a.part(oval(x + math.cos(t) * rx * .9, y + math.sin(t) * ry * .85, 3.2, 3.2), body, False, False)
        if key == 'calico': a.part(oval(x - 5, y - 4, 5, 4), '#e9a05a', False, False, oval(x, y, rx, ry))
        if sp in ('dog', 'fox', 'panda', 'frog'): a.part(oval(x + 4, y + 5, 8, 4), belly if sp != 'panda' else second, False, False, oval(x, y, rx, ry))

    if anim in ('idle', 'walk', 'celebrate'):
        y = FLOOR + jump; lift = [0] * 4; bob = 0
        if anim == 'walk':
            lift = [max(0, math.sin(ph + k)) * 3 for k in (0, math.pi, math.pi, 0)]; bob = round(abs(math.sin(ph)) * 1)
        swing = [math.cos(ph + k) * 2.4 if anim == 'walk' else (0 if anim == 'idle' else s) for k, s in ((0, -3), (math.pi, -2), (math.pi, 2), (0, 3))]
        tail(13, y - 11 - bob, 1)
        for i, lx in enumerate((15, 31)): leg(round(lx + 3 + swing[i * 2 + 1]), y - 8, round(y - lift[i * 2 + 1]), 3)
        wool(23, y - 11 - bob + breathe * .5, 11, 7)
        for i, lx in enumerate((14, 28)): leg(round(lx + swing[i * 2]), y - 7, round(y - lift[i * 2]), 4)
        head(34, y - 20 - bob + breathe)
        if anim == 'celebrate': sparkle()
    elif anim in ('sit', 'pet', 'work'):
        y = FLOOR; x = 22 if anim != 'work' else 17
        tail(x - 6, y - 3, 1 if anim == 'pet' else .7)
        wool(x, y - 9, 9, 9); a.part(oval(x - 4, y - 4, 6, 4.5), body)
        tap = (f % 2, (f + 1) % 2) if anim == 'work' else (0, 0)
        if anim == 'work':
            laptop()
            for k, t in enumerate(tap): a.part(line([(x + 6, y - 9), (x + 15 + k * 3, y - 4 - t)], 1.7), body if sp not in ('fox', 'panda', 'sheep') else second, False)
        else: leg(x + 2, y - 8, y, 4); leg(x + 7, y - 8, y, 4)
        head(x + 6, y - 21 + breathe + (round(math.sin(ph)) if anim == 'pet' else 0))
    elif anim == 'sleep':
        y = FLOOR
        tail(12, y - 5, 1 if sp in ('bunny', 'sheep', 'dog') else .2) if sp in ('bunny', 'sheep', 'dog', 'axolotl') else None
        wool(23, y - 7 - breathe * .5, 13, 7 + breathe * .5)
        a.part(rect(28, y - 3, 9, 3), paw, False)
        head(36, y - 9 + (1 - breathe) * .6)
        if sp in ('cat', 'fox', 'panda'): tail(13, y - 5, .2)
    else:  # held
        sw = math.sin(ph) * 1.5
        tail(23 + sw, 36, .5)
        for dx in (-5, 2): leg(round(27 + dx + sw), 37, 45, 4)
        a.part(oval(28 + sw * .5, 32, 7, 9), body); a.part(oval(28 + sw * .5, 33, 4, 6), belly if sp != 'panda' else second, False, False)
        for s in (-1, 1): a.part(line([(28 + s * 6, 27), (28 + s * 10, 31 + sw * s)], 1.8), body if sp not in ('fox', 'panda', 'sheep') else second, False)
        head(28, 19)
    return a.done()


sheets = []
for key in C:
    s = np.zeros((H * len(ANIMS), W * COLS, 4), np.uint8)
    for r, (an, (n, _, _)) in enumerate(ANIMS.items()):
        for f in range(n): s[r * H:(r + 1) * H, f * W:(f + 1) * W] = frame(key, an, f)
    im = Image.fromarray(s); im.save(ROOT / f'public/companions/{key}.png', optimize=True); sheets.append(im)
(ROOT / 'shared/companions.json').write_text(json.dumps({
    'cell': [W, H], 'columns': COLS, 'floor': FLOOR + OY,
    'animations': {k: {'row': i, 'frames': v[0], 'fps': v[1]} for i, (k, v) in enumerate(ANIMS.items())},
    'characters': [{'id': k, 'name': v[0], 'species': {'panda': 'red panda'}.get(v[1], v[1])} for k, v in C.items()]}, indent=1))
# Contact sheet: third frame of every animation for every character.
out = Image.new('RGB', (W * 8 * 3, H * 15 * 3), '#6c5a8c')
for i, im in enumerate(sheets):
    for r in range(8):
        c = im.crop((W * 2, r * H, W * 3, (r + 1) * H)).resize((W * 3, H * 3), 0); out.paste(c, (r * W * 3, i * H * 3), c)
(ROOT / 'tools/out').mkdir(exist_ok=True); out.save(ROOT / 'tools/out/companions.png')
