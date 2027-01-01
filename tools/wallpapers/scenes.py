"""One function per wallpaper. Run: blender -b -P scenes.py -- <out dir> <scale percent> <samples> [scene ...]"""
import sys, os, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kit import *
from kit import _tube, noise, Vector
import kit

S = {}
def scene(f):
    S[f.__name__.replace('_', '-')] = f
    return f


def bank(mat, side=1, x=10, rise=3.0, y=-20, d=70, w=60, seed=3, edge=6):
    """A shore that climbs away from the water on one side."""
    def h(px, py):
        t = (px * side + w / 2) / edge
        return -1.2 + min(1, max(0, t / 3)) * rise * (1 + .5 * fbm(px * .08, py * .08, seed)) + .35 * fbm(px * .5, py * .5, seed) * min(1, max(0, t))
    return terrain(w, d, (220, 220), h, mat, (x + side * w / 2, y, 0))


@scene
def violet_hour():
    reset(7, '#a65fb4', 260, 40, .9)
    sky([(0, '#ffb3a0'), (.07, '#e67aae'), (.2, '#9a56b8'), (.45, '#4b3390'), (1, '#1d1a55')], (.135, .205), '#ffe9cf', .062, 1.35,
        '#ff8a9a', .75, clouds=('#ff9ec4', '#6d429c'), cloud_amt=.75, cloud_cut=.5, light=.85)
    sunlight((.2, 1, .25), '#ff9aa8', 3.2)
    dark = flat('#2a1d4a')
    mountains(420, 62, flat('#4a3880'), 3)
    mountains(210, 22, flat('#3a2b6c'), 5)
    water('#3a2a6a', .05, .42, 1.1, tint=.18)
    torii((4.2, 16, 0), 1.35, flat('#5a2742', noise_amt=.5), dark, -.12)
    bank(dark, 1, 15, 4, 14, 80, 60, 2)
    bank(dark, -1, -13, 3.4, 20, 80, 60, 8)
    pagoda((20, 30, 3.0), 1.1, flat('#3c2448'), flat('#241a44'), glow('#ffc070', 3.2), 2, rot=-.5)
    for i, (x, y, s) in enumerate([(-3.5, -7.5, 1.8), (-6.8, -8.5, 2.2), (-.2, -8.8, 1.3), (9, -4, 1.5), (11, 0, 2)]):
        rock((x, y, -.2), s, dark, i + 1, .55)
    pines([(float(R.uniform(13, 45)), float(R.uniform(34, 70)), 2.6, float(R.uniform(.7, 1.3))) for _ in range(34)], dark, leaf('#1d1740', '#33286a', .05))
    pines([(float(R.uniform(-50, -14)), float(R.uniform(34, 74)), 2, float(R.uniform(.6, 1.2))) for _ in range(40)], dark, leaf('#1d1740', '#3a2c70', .05))
    trees([(-12.5, -1, .3, 1.55), (-16, 8, 1, 1.5)], flat('#33203f'), leaf('#e0609c', '#ffb0cf', .2), 2, leaves=60000, leaf_size=.085, seed=4, spread=1.1)
    lantern((-5.5, 4, .2), .9, dark, glow('#ffc070', 5)); rock((-5.5, 4, -.5), 1.6, dark, 9, .5)
    drift(240, leaf('#ff9cc6', '#ffd0e2', .4), size=.05)
    camera((0, -17, 2.3), (0, 30, 5.6), 30)


@scene
def crimson_forest():
    reset(3, '#a01c38', 90, 26, .95)
    sky([(0, '#ff6a62'), (.12, '#e03a50'), (.4, '#8d1634'), (1, '#2b0818')], (.06, .27), '#ffc49a', .085, 1.25, '#ff4a50', .6,
        clouds=('#ff6a60', '#8c1a34'), cloud_amt=.6, light=.8)
    sunlight((.1, 1, .4), '#ff6a58', 3)
    dark = flat('#1c0a14')
    water('#3a0c1e', .05, .35, 1.3, tint=.15)
    bank(dark, 1, 9, 3.5, 12, 70, 60, 4)
    bank(dark, -1, -6, 3.2, 8, 70, 60, 6)
    bridge((-9, 15, 1.1), (9.5, 17, 1.3), 1.9, 2.0, flat('#3a1220'), flat('#2a0c18'))
    pagoda((12.5, 27, 2.6), 1.15, flat('#33101c'), flat('#1d0b16'), glow('#ff6a3c', 3.2), 2, rot=-.35, light='#ff5a30')
    red = leaf('#8f1228', '#e8304a', .1)
    trees([(-12.5, -3, .2, 1.9), (-14, 6, 1, 1.9), (15.5, 5, .8, 1.25), (-15, 14, 1.5, 1.7), (18, 14, 2, 1.5), (8, 34, 2, 1.2), (21, 32, 2, 1.5)],
          flat('#1a0810'), red, 3, leaves=60000, leaf_size=.062, seed=12, gap=.2)
    pines([(float(R.uniform(-45, 45)), float(R.uniform(44, 95)), 1.5, float(R.uniform(.9, 2.0))) for _ in range(90)], dark, leaf('#3a0a1a', '#7a1630', .05))
    for i, (x, y, s) in enumerate([(-7, -9, 2.2), (-4, -10, 1.4), (-9, -6, 2.4), (6.5, -8, 1.5), (9, -7, 2.1), (2.5, -10, .8), (-5, 1, 1.3), (6, 3, 1.1)]):
        rock((x, y, -.15), s, dark, i + 3, .6)
    drift(160, leaf('#d0203a', '#ff5a60', .4), size=.055)
    camera((0, -17, 2.2), (0, 30, 6.0), 30)


@scene
def pink_sunset():
    reset(5, '#e08aa8', 380, 60, .85)
    sky([(0, '#ffc2b0'), (.1, '#ff97a6'), (.3, '#e48bb6'), (.6, '#8c86c4'), (1, '#4c68ae')], (-.42, .24), '#fff6e2', .055, 1.4, '#ffb0a0', .6,
        clouds=('#ffc4d0', '#c87aa8'), cloud_amt=.5, cloud_cut=.55, light=.95)
    sunlight((-.5, .8, .45), '#ffb0a0', 2.4)
    mountains(620, 210, flat('#4a7aa8'), 8, centre=(60, 210))
    mountains(300, 60, flat('#38648f'), 2, sharp=False)
    water('#2c5c8c', .05, .4, .9, tint=.3)
    wood, tile = flat('#1f3358'), flat('#22315c')
    trim = flat('#d8485e')
    e = (1.0, 24)
    for x in (-3, 3):
        for y in (-2.4, 2.4):
            tube((e[0] + x, e[1] + y, -2), (e[0] + x, e[1] + y, 5), .2, .18, wood)
    box((8, 6.6, .4), (e[0], e[1], 1.0), trim); box((7.9, 6.7, .3), (e[0], e[1], .7), wood)
    p = empty((e[0], e[1], 0)); roof(6.4, 5.4, 2.6, tile, 5, p, 1.7, 1.2, trim); roof(6.3, 5.3, .01, trim, 4.9, p, 1.7, 1.15)
    for i in range(9):
        t = i / 8
        x, y = 5 + t * 16, 23 - t * 20
        tube((x - .9, y - .9, -2), (x - .9, y - .9, 2.3), .13, .13, wood); tube((x + .9, y + .9, -2), (x + .9, y + .9, 2.3), .13, .13, wood)
    for off, z, h, m in ((0, 1.0, .25, wood), (-.95, 2.1, .13, trim), (.95, 2.1, .13, trim), (-.95, 1.65, .07, trim), (.95, 1.65, .07, trim)):
        L = math.hypot(16, 20)
        box((L, 2.4 if off == 0 else .12, h), (13 + off * .78, 13 + off * .62, z), m, math.atan2(-20, 16))
    bank(flat('#1f3a62'), -1, -26, 3, 40, 60, 90, 5)
    pines([(float(R.uniform(-75, -28)), float(R.uniform(52, 90)), 1.5, float(R.uniform(.6, 1.1))) for _ in range(45)], wood, leaf('#1c3a62', '#2f5a86', .05), sparse=True)
    trees([(16, -2, -3.2, 2.0)], flat('#16264a'), leaf('#1c3c66', '#35648e', .05), 1, leaves=42000, leaf_size=.07, seed=21, spread=1.25, gap=.35)
    drift(70, leaf('#ffd0da', '#ffffff', .5), size=.04)
    camera((0, -18, 2.6), (0, 30, 6.4), 31)


@scene
def peach_mist():
    reset(2, '#ffdcc8', 330, 75, 1)
    sky([(0, '#fff0e2'), (.15, '#ffdac4'), (.5, '#f7b9a4'), (1, '#dd9a98')], (.3, .2), '#ffffff', .05, 1.1, '#fff0d8', .5, light=1)
    sunlight((.4, .8, .5), '#ffe0c8', 2)
    for i, (y, p, c) in enumerate([(900, 230, '#e8a690'), (560, 130, '#d88e7e'), (330, 70, '#bf7468'), (180, 34, '#a25f58')]):
        mountains(y, p, flat(c), 4 + i, sharp=i < 2)
    water('#f0b8a0', .08, .12, .6, tint=.35)
    rock((3, 22, -.6), 4.2, flat('#7a4640'), 3, .38)
    trees([(3.2, 22, .7, 1.0)], flat('#5a322f'), leaf('#d0685c', '#ffa890', .1), 1, leaves=42000, leaf_size=.08, seed=9, lean=.25, spread=1.15)
    for i, (x, y, s) in enumerate([(-9, 10, 1.1), (-7, 13, .6), (12, 30, 1.5)]):
        rock((x, y, -.3), s, flat('#8a5048'), i, .45)
    camera((0, -18, 3), (0, 30, 6.2), 34)


def street(wall, neons, floor, seed, fogc, skyc, wet=.06, density=.2, dens=60):
    reset(seed, fogc, dens, 40, .95)
    sky(skyc, light=.5)
    mats = [windows(w, neons, density, 2.2, .85, 1.25) for w in wall]
    for side in (-1, 1):
        y = -14
        while y < 120:
            d, h, w = float(R.uniform(6, 12)), float(R.uniform(12, 42)), float(R.uniform(6, 9))
            box((w, d - .4, h), (side * (6.4 + w / 2 + float(R.random())), y + d / 2, h / 2), mats[int(R.integers(len(mats)))])
            for _ in range(3):
                c = neons[int(R.integers(len(neons)))]
                hh, ww, z, yy = float(R.uniform(1.0, 4)), float(R.uniform(.5, 1.3)), float(R.uniform(2.6, 11)), y + float(R.random()) * d
                g = glow(c, 5.5, True)
                x = side * (6.1 - ww / 2)
                box((ww, .16, hh), (x, yy, z), flat('#0c0a18'))
                for a, b, cx, cz in ((ww, .07, 0, hh / 2), (ww, .07, 0, -hh / 2), (.07, hh, ww / 2, 0), (.07, hh, -ww / 2, 0)):
                    box((a, .2, b), (x + cx, yy, z + cz), g)
                for k in range(int(hh / .55)):
                    box((ww * .5, .2, .09), (x, yy, z - hh / 2 + .35 + k * .55), g)
                    box((.07, .2, .3), (x + ww * float(R.uniform(-.2, .2)), yy, z - hh / 2 + .4 + k * .55), g)
                point((x * .8, yy - .6, z), c, 130)
            y += d
    water(floor, wet, .3, 2.4, tint=.35, stretch=1)
    for y in range(0, 90, 13):
        V = [(-7 + 14 * t / 20, y, 9.5 + 1.1 * (t / 10 - 1) ** 2) for t in range(21)]
        for a, b in zip(V, V[1:]):
            tube(a, b, .03, .03, flat('#08060f'), sides=4)


@scene
def neon_rain():
    street(['#171230', '#120f26', '#1d1438'], ['#ff2e88', '#22d3ee', '#a855f7', '#ff7a3c'], '#120e26', 9, '#3a1a5c',
           [(0, '#5a2470'), (.3, '#221042'), (1, '#0a0618')])
    tube((-1.3, 1, 0), (-1.3, 1, 0.9), .2, .17, flat('#0a0812'), sides=12)
    V, F = [(-1.3, 1, 2.35)], []
    for i in range(16):
        t = i / 16 * 6.283
        V.append((-1.3 + math.cos(t) * .85, 1 + math.sin(t) * .85, 1.95)); F.append((0, i + 1, (i + 1) % 16 + 1))
    obj('umbrella', mesh(V, F, True), material('u', lambda n: n('ShaderNodeEmission', {'Color': lin('#ff4f9a'), 'Strength': .9}).outputs[0]))
    tube((-1.3, 1, .85), (-1.3, 1, 1.75), .24, .13, flat('#0a0812'), sides=12)
    rain(5200, glow('#bcd0ff', .55), slant=.1)
    camera((0, -12, 1.7), (0, 30, 5.4), 26)


@scene
def cyber_night():
    reset(14, '#0b3f6e', 300, 70, .9)
    sky([(0, '#1d86c8'), (.1, '#123f8a'), (.35, '#0b1a4e'), (1, '#040720')], (0, .16), '#9ef3ff', .115, 1.25, '#1fb6ff', .7, stars=1.2, light=.6)
    w = windows('#0a1230', ['#35e0ff', '#3a7bff', '#c9f6ff'], .38, 3, 2.0, 2.2)
    city(150, 330, 190, w, 16, 92, 420, gap=26, roofs=glow('#ff3d6a', 12))
    city(95, 150, 60, windows('#070c22', ['#35e0ff', '#7a5cff', '#bff4ff'], .3, 3, 1.7, 2), 8, 46, 300, gap=34)
    def grid(n):
        p = n('ShaderNodeSeparateXYZ', {0: n('ShaderNodeNewGeometry').outputs['Position']})
        k = None
        for o in (0, 1):
            f = n.math('ABSOLUTE', n.math('SUBTRACT', n.math('FRACT', n.math('DIVIDE', p.outputs[o], 3)), .5))
            g = n.math('GREATER_THAN', f, .487)
            k = g if k is None else n.math('MAXIMUM', k, g)
        gl = n('ShaderNodeBsdfGlossy', {'Color': lin('#9ab6e0'), 'Roughness': .1}).outputs[0]
        e = n('ShaderNodeEmission', {'Color': lin('#22c8ff'), 'Strength': 1.5}).outputs[0]
        return n('ShaderNodeMixShader', {0: k, 1: gl, 2: e}).outputs[0]
    obj('floor', mesh([(-400, -30, 0), (400, -30, 0), (400, 400, 0), (-400, 400, 0)], [(0, 1, 2, 3)]), material('grid', grid))
    camera((0, -16, 3.2), (0, 40, 9), 30)


@scene
def snowfall():
    reset(4, '#dbe8f5', 120, 40, .95)
    sky([(0, '#f6f4f6'), (.2, '#d5e3f2'), (.6, '#a9c3df'), (1, '#8aa8cc')], (-.3, .18), '#fffaf0', .04, 1.1, '#fff0e0', .4, light=1.0)
    sunlight((-.5, .5, .5), '#fff0e4', 1.5)
    snow = flat('#f4f8ff', noise_amt=.06)
    mountains(460, 190, flat('#9db6d2'), 3, centre=(-50, 150))
    mountains(230, 60, flat('#b4c8de'), 6, sharp=False)
    g = lambda x, y: 1.5 * fbm(x * .05, y * .05, 3, 3) + .05 * abs(x) - .6
    terrain(160, 130, (260, 260), g, snow, (0, -25, 0))
    def frost(n):
        nz = n('ShaderNodeSeparateXYZ', {0: n('ShaderNodeNewGeometry').outputs['Normal']}).outputs[2]
        v = n('ShaderNodeAttribute', attribute_name='v').outputs['Fac']
        c = n.mix(n.math('GREATER_THAN', n.math('ADD', n.math('ABSOLUTE', nz), v), .95), n.mix(v, '#35586a', '#547c8a'), '#f6fbff')
        return n('ShaderNodeBsdfDiffuse', {'Color': c}).outputs[0]
    f = material('frost', frost)
    pl = []
    while len(pl) < 120:
        x, y = float(R.uniform(-52, 52)), float(R.uniform(3, 90))
        if abs(x) > 5 + y * .10:
            pl.append((x, y, g(x, y + 25) - .2, float(R.uniform(.55, 1.25))))
    pines(pl, flat('#5a4a48'), f, 5, needles=15000)
    wood, warm = flat('#6a4438'), glow('#ffbe6a', 3)
    z = g(3.5, 41) + .2
    box((4.6, 3.8, 2.3), (3.5, 16, z + 1), wood)
    for x in (2.4, 4.6): box((.8, .1, .9), (x, 14.08, z + 1.1), warm)
    V = [(.7, 13.5, z + 2.0), (6.3, 13.5, z + 2.0), (3.5, 13.5, z + 4.1), (.7, 18.5, z + 2.0), (6.3, 18.5, z + 2.0), (3.5, 18.5, z + 4.1)]
    o = obj('roof', mesh(V, [(0, 2, 5, 3), (1, 4, 5, 2)]), snow); o.modifiers.new('s', 'SOLIDIFY').thickness = .35
    obj('gable', mesh(V, [(0, 1, 2), (3, 5, 4)]), wood); box((.6, .6, 1.6), (5, 16, z + 3.9), wood)
    point((3.5, 12.6, z + 1.0), '#ffae5a', 260)
    drift(2600, flat('#ffffff', emit=.6, fog=False), ((-14, 14), (-13, 30), (-1, 15)), .028, .9)
    camera((0, -16, 2.6), (0, 30, 5.2), 32)


def rose(seed=0):
    """Overlapping cupped petals in rings, tight in the middle and rolled open at the rim."""
    V, F, val, nu, nv = [], [], [], 15, 12
    layers = [(.07, 2, 1.7, .62, .0), (.14, 3, 1.35, .68, .02), (.23, 3, 1.25, .70, .07), (.34, 4, 1.0, .68, .15),
              (.46, 5, .84, .62, .26), (.56, 5, .84, .56, .34), (.64, 6, .74, .50, .44), (.72, 6, .74, .42, .54)]
    for li, (rad, n, span, h, flare) in enumerate(layers):
        for p in range(n):
            a0 = p / n * 2 * math.pi + li * 1.1 + math.sin(p * 7 + li) * .12
            b = len(V)
            for j in range(nv):
                for i in range(nu):
                    x, y = i / (nu - 1) * 2 - 1, j / (nv - 1)
                    top = 1 - .30 * abs(x) ** 2.6 + .03 * math.sin(x * 6 + p * 2 + li)
                    q = y * top
                    narrow = .45 + .55 * min(1, q * 1.8)
                    a = a0 + x * span * narrow
                    roll = max(0, q - .68) / .32
                    rr = rad * (.42 + .58 * q ** .6) + flare * q ** 1.7 + .035 * x + roll ** 2 * (.05 + .16 * flare)
                    z = h * q - .30 * flare * q ** 2 - roll ** 2 * (.03 + .13 * flare) - li * .012
                    V.append((math.cos(a) * rr, math.sin(a) * rr, z))
            for j in range(nv - 1):
                for i in range(nu - 1):
                    c = b + j * nu + i
                    F.append((c, c + 1, c + nu + 1, c + nu))
                    val.append(.15 + .6 * li / 7 + .25 * j / nv)
    m = mesh(V, F, True)
    m.attributes.new('v', 'FLOAT', 'FACE').data.foreach_set('value', val)
    return m


@scene
def old_roses():
    reset(6, '#2a1216', 1e6, 1e6, 0)
    sky([(0, '#7a4a48'), (1, '#4a3038')], light=.9)
    def petal(a, b):
        def f(n):
            v = n('ShaderNodeAttribute', attribute_name='v').outputs['Fac']
            c = n.mix(v, a, b)
            d = n('ShaderNodeBsdfPrincipled', {'Base Color': c, 'Roughness': .55, 'Sheen Weight': .5, 'Subsurface Weight': .15, 'Subsurface Radius': (.1, .03, .03)}).outputs[0]
            return n('ShaderNodeMixShader', {0: .18, 1: d, 2: n('ShaderNodeBsdfTranslucent', {'Color': c}).outputs[0]}).outputs[0]
        return material('petal', f, False)
    ms = [(rose(), petal(a, b)) for a, b in (('#6a1420', '#b4414a'), ('#a8505a', '#e0a49a'), ('#d6a08a', '#f3dccb'), ('#4a0f1c', '#8a2434'))]
    pts = []
    for _ in range(5000):
        p = (float(R.uniform(-9, 9)), float(R.uniform(-2.5, 11)))
        if all(math.hypot(p[0] - q[0], p[1] - q[1]) > 1.62 for q in pts): pts.append(p)
    for i, (x, y) in enumerate(pts):
        m, mt = ms[int(R.choice(4, p=[.38, .27, .17, .18]))]
        m = m.copy(); m.materials.clear()
        obj('rose', m, mt, (x, y, float(R.uniform(-.25, .3))), (float(R.normal() * .25) + .25, float(R.normal() * .25), float(R.random() * 6)), float(R.uniform(.85, 1.15)))
    q = np.c_[R.uniform(-10, 10, 9000), R.uniform(-3, 12, 9000), R.uniform(-1.3, -.15, 9000)]
    obj('leaves', cards(q, .34, .55, up=(0, 0, .6)), leaf('#1e2a1c', '#4a5636', 0, .2))
    sunlight((-.6, .1, .9), '#ffd2a8', 3.0, 50)
    l = bpy.data.lights.new('a', 'AREA'); l.color, l.energy, l.size = lin('#c87a90')[:3], 260, 6
    o = obj('a', l, loc=(7, 2, 5)); o.rotation_euler = Vector((7, 0, 5)).to_track_quat('Z', 'Y').to_euler()
    camera((0, -6.2, 6.2), (0, 2.6, 0), 40, 1.1, 9.2)


@scene
def deep_space():
    reset(11, '#000000', 1e6, 1e6, 0)
    sky([(0, '#070b1c'), (1, '#04060f')], stars=2.6, nebula=('#16307a', '#2c0f4a'), light=1)
    def planet(n):
        p = n('ShaderNodeTexCoord').outputs['Object']
        m = n('ShaderNodeMapping', {'Vector': p, 'Scale': (.16, .16, 2.4), 'Rotation': (.2, .1, 0)}).outputs[0]
        t = n('ShaderNodeTexNoise', {'Vector': m, 'Scale': 1.5, 'Detail': 8, 'Distortion': .9}).outputs[0]
        c = n.ramp(t, [(.3, '#16305e'), (.45, '#3f74a8'), (.55, '#b7d3e0'), (.66, '#5b7fb4'), (.8, '#1c2f66')])
        return n('ShaderNodeBsdfPrincipled', {'Base Color': c, 'Roughness': .8}).outputs[0]
    bpy.ops.mesh.primitive_uv_sphere_add(segments=160, ring_count=90, radius=10, location=(9, 40, 5))
    o = bpy.context.object; o.data.materials.append(material('planet', planet, False)); o.data.polygons.foreach_set('use_smooth', [True] * len(o.data.polygons))
    def atmos(n):
        f = n.math('POWER', n.math('SUBTRACT', 1, n('ShaderNodeLayerWeight', {'Blend': .35}).outputs['Facing']), 1)
        g = n.math('MULTIPLY', n.math('POWER', f, 1.2), n.math('SUBTRACT', 1, f))
        return n('ShaderNodeMixShader', {0: n.math('MULTIPLY', g, 1.1, True), 1: n('ShaderNodeBsdfTransparent').outputs[0], 2: n('ShaderNodeEmission', {'Color': lin('#5fa8ff'), 'Strength': .7}).outputs[0]}).outputs[0]
    bpy.ops.mesh.primitive_uv_sphere_add(segments=128, ring_count=64, radius=10.2, location=(9, 40, 5))
    o = bpy.context.object; o.data.materials.append(material('atmos', atmos, False)); o.data.polygons.foreach_set('use_smooth', [True] * len(o.data.polygons))
    def ring(n):
        p = n('ShaderNodeTexCoord').outputs['Object']
        r = n('ShaderNodeVectorMath', {0: p}, operation='LENGTH').outputs['Value']
        t = n('ShaderNodeTexNoise', {'W': r, 'Scale': 1.5, 'Detail': 8}, noise_dimensions='1D').outputs[0]
        a = n.ramp(t, [(.38, '#000000'), (.62, '#ffffff')])
        c = n.ramp(t, [(.3, '#3f5f9a'), (.7, '#dfe8f4')])
        d = n('ShaderNodeBsdfDiffuse', {'Color': c}).outputs[0]
        d = n('ShaderNodeAddShader', {0: d, 1: n('ShaderNodeEmission', {'Color': c, 'Strength': .1}).outputs[0]}).outputs[0]
        return n('ShaderNodeMixShader', {0: n.math('MULTIPLY', a, .8), 1: n('ShaderNodeBsdfTransparent').outputs[0], 2: d}).outputs[0]
    V, F, k = [], [], 220
    for i in range(k):
        t = i / k * 6.28318
        V += [(math.cos(t) * 13, math.sin(t) * 13, 0), (math.cos(t) * 22, math.sin(t) * 22, 0)]
        F.append((i * 2, i * 2 + 1, (i * 2 + 3) % (2 * k), (i * 2 + 2) % (2 * k)))
    obj('ring', mesh(V, F), material('ring', ring, False), (9, 40, 5), (.32, -.36, 0))
    rock((-15, 46, 12), 1.5, flat('#8a93a8', fog=False, scale=6), 4, .95)
    sunlight((-1, -.45, .5), '#fff3e0', 4.6, 1)
    camera((0, -14, 0), (0, 40, 1.5), 36)


@scene
def rainy_evening():
    reset(8, '#1d2e44', 1e6, 1e6, 0)
    sky([(0, '#5a5a78'), (.25, '#3a4764'), (1, '#1a2740')], light=.7)
    for c, n_, p in (('#ffb25e', 70, 5), ('#ff7a5a', 22, 4), ('#8ec5ff', 24, 3), ('#ffe2b0', 40, 5)):
        m = glow(c, p)
        for _ in range(n_):
            y = float(R.uniform(26, 75)); x = float(R.uniform(-.75, .75)) * (y + 8); z = float(R.uniform(-.30, .26)) * y + 1
            bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=float(R.uniform(.1, .26)), location=(x, y, z)); bpy.context.object.data.materials.append(m)
    city(50, 90, 40, windows('#1b2740', ['#ffc27a', '#ffe0b0'], .2, 2.4, 2.4, 2.6), 10, 34, 130)
    obj('street', mesh([(-90, 14, -9), (90, 14, -9), (90, 120, -5), (-90, 120, -5)], [(0, 1, 2, 3)]), flat('#22304a', .2, fog=False))
    glass = material('glass', lambda n: n('ShaderNodeBsdfGlass', {'Color': (1, 1, 1, 1), 'IOR': 1.33, 'Roughness': 0}).outputs[0], False)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=20, ring_count=12, radius=1)
    drop = bpy.context.object.data; drop.polygons.foreach_set('use_smooth', [True] * len(drop.polygons)); bpy.data.objects.remove(bpy.context.object)
    for _ in range(2600):
        r = float(.0035 + .021 * R.random() ** 7)
        obj('d', drop, glass, (float(R.uniform(-1.15, 1.15)), 0, float(R.uniform(-.7, .7))), (0, 0, 0), (r, r * .45, r * float(R.uniform(1, 1.35))))
    for _ in range(26):
        x, z = float(R.uniform(-1.1, 1.1)), float(R.uniform(-.55, .7)); r = float(R.uniform(.011, .019))
        obj('d', drop, glass, (x, 0, z), (0, 0, 0), (r, r * .5, r * 1.5))
        for i in range(int(R.integers(5, 15))):
            q = r * float(R.uniform(.12, .42)); obj('d', drop, glass, (x + float(R.normal() * .003), 0, z + .03 + i * .02), (0, 0, 0), (q, q * .5, q * 1.3))
    wood = flat('#2a1c1a', fog=False)
    box((3, .16, .1), (0, -.02, -.66), wood); box((.05, .1, 2), (.52, .03, 0), wood)
    camera((0, -1.75, .02), (0, 10, .02), 34, .5, 1.75)


@scene
def midnight_city():
    reset(10, '#1b2c6a', 420, 90, .85)
    sky([(0, '#3a4f9a'), (.12, '#1d2c6c'), (.4, '#0d1440'), (1, '#050818')], (.05, .33), '#f4f2ff', .05, 1.25, '#5a74d8', .45, stars=1.6,
        clouds=('#3c4f96', '#131c4c'), cloud_amt=.5, light=.7)
    sunlight((-.3, .6, .8), '#8fa6ff', .7)
    ws = [windows('#0c1434', ['#ffd08a', '#ffe7c2', '#9fc4ff'], d, 2.4, 1.5, 1.8) for d in (.16, .26)]
    city(170, 300, 110, ws[0], 20, 92, 460, -90, roofs=glow('#ff4a5a', 12)); city(120, 170, 95, ws[1], 8, 52, 420, -50)
    box((700, 30, 2.5), (0, 112, .6), flat('#0a1026'))
    for x in range(-150, 151, 6): point((x, 94, 3.2), '#ffbf70', 240, .2); box((.5, .5, .5), (x, 96, 3.2), glow('#ffcf8a', 9))
    water('#0a1232', .06, .55, .5, tint=.12)
    camera((0, -18, 4.5), (0, 60, 13.5), 32)


@scene
def sakura_dreams():
    reset(12, '#ffe4ee', 260, 45, .9)
    sky([(0, '#fff2f4'), (.15, '#d9ecfb'), (.5, '#9fcdf2'), (1, '#6aa6e2')], clouds=('#ffffff', '#d2e2f4'), cloud_amt=.9, cloud_cut=.48, light=1.0)
    sunlight((-.6, -.3, .9), '#fff2e0', 3.2, 4)
    mountains(380, 90, flat('#9db9dc'), 7)
    water('#8fc0e0', .04, .22, 1.2, tint=.25)
    g = flat('#7fae6c', scale=1.2)
    for s in (-1, 1):
        bank(g, s, s * 4.2, 2.5, -22, 130, 50, 5 if s > 0 else 9, 4)
        for y in range(-14, 90, 2): rock((s * 4.5 + float(R.normal() * .25), y, -.1), float(R.uniform(.6, 1)), flat('#a9a3a8'), y, .5)
    pl = [(s * float(R.uniform(8.2, 9.4)), y + float(R.uniform(-1, 1)), 1, float(R.uniform(1.25, 1.6))) for y in range(-7, 90, 7) for s in (-1, 1)]
    trees(pl, flat('#5a4048'), leaf('#ff9ec2', '#ffe0ec', .22), 4, leaves=80000, leaf_size=.048, seed=30, spread=1.15)
    red = flat('#c8455a'); bridge((-5.5, 24, 1.4), (5.5, 24, 1.4), 1.5, 2.2, red, red, 11)
    p = np.c_[R.uniform(-4, 4, 5200), R.uniform(-15, 50, 5200), np.full(5200, .015)]
    obj('fallen', cards(p, .045, .7, up=(0, 0, 8)), leaf('#ffb4d0', '#fff0f5', .25))
    drift(320, leaf('#ffb0cc', '#fff0f5', .4), size=.05)
    camera((0, -17, 2.7), (0, 30, 5.0), 30)


@scene
def ocean_glass():
    reset(13, '#a6e6e6', 420, 40, .85)
    sky([(0, '#e2fbf6'), (.12, '#9fe2ea'), (.45, '#4fb0d4'), (1, '#1f74b0')], (.34, .22), '#fffdf0', .04, 1.5, '#fff4d0', .5,
        clouds=('#ffffff', '#a8dcea'), cloud_amt=.7, cloud_cut=.56, light=1)
    sunlight((.6, .8, .6), '#fff6dc', 3.4, 2)
    bpy.ops.mesh.primitive_plane_add(size=1); o = bpy.context.object
    m = o.modifiers.new('o', 'OCEAN'); m.geometry_mode = 'GENERATE'; m.repeat_x = m.repeat_y = 5; m.resolution = m.viewport_resolution = 20
    m.spatial_size, m.wave_scale, m.choppiness, m.wind_velocity, m.random_seed, m.wave_alignment = 50, 1.9, 1.15, 9, 5, .4
    o.location = (-100, -19, 0)
    def sea(n):
        z = n('ShaderNodeSeparateXYZ', {0: n('ShaderNodeNewGeometry').outputs['Position']}).outputs[2]
        c = n.ramp(n.math('ADD', n.math('MULTIPLY', z, .3), .42), [(0, '#04506e'), (.5, '#0a8a9c'), (.85, '#6fe0d0'), (1, '#dffcf2')])
        f = n('ShaderNodeFresnel', {'IOR': 1.33}).outputs[0]
        d = n('ShaderNodeAddShader', {0: n('ShaderNodeBsdfDiffuse', {'Color': c}).outputs[0], 1: n('ShaderNodeEmission', {'Color': c, 'Strength': .35}).outputs[0]}).outputs[0]
        return n('ShaderNodeMixShader', {0: f, 1: d, 2: n('ShaderNodeBsdfGlossy', {'Roughness': .05}).outputs[0]}).outputs[0]
    o.data.materials.append(material('sea', sea)); bpy.ops.object.shade_smooth()
    st = flat('#3c6c7c', scale=2)
    for i, (x, y, s, q) in enumerate([(-34, 85, 13, 1.9), (-24, 105, 9, 2.4), (-48, 120, 16, 1.5), (46, 150, 14, 1.4)]): rock((x, y, 0), s, st, i + 2, q)
    camera((0, -20, 4.2), (0, 30, 6.0), 30)


@scene
def autumn_leaves():
    reset(15, '#ffdca8', 85, 40, .9)
    sky([(0, '#fff0cc'), (.3, '#ffd08a'), (1, '#d99a5c')], (.05, .16), '#fff8e6', .08, 1.4, '#ffd890', .6, light=.95)
    sunlight((.15, 1, .42), '#ffd49a', 4.5, 3)
    h = lambda x, y: .28 * fbm(x * .12, y * .12, 3, 4) + .55 * min(1, max(0, (abs(x - 1.3 * math.sin(y * .07)) - 1.7) / 2.5))
    terrain(90, 130, (260, 300), h, flat('#8a5a34', scale=1), (0, -20, 0))
    pl = []
    for _ in range(900):
        x, y = float(R.uniform(-34, 34)), float(R.uniform(-9, 85))
        if abs(x) > 7.5 and all(math.hypot(x - p[0], y - p[1]) > 6.4 for p in pl): pl.append((x, y, h(x, y + 20), float(R.uniform(1.9, 2.5))))
    bark = flat('#3e2a22')
    trees(pl[::2], bark, leaf('#c8441c', '#ffa036', .12), 3, leaves=42000, leaf_size=.045, seed=40, skirt=.52, spread=.9)
    trees(pl[1::2], bark, leaf('#dd7a1c', '#ffd25a', .12), 3, leaves=42000, leaf_size=.045, seed=50, skirt=.52, spread=.9)
    q = np.c_[R.uniform(-26, 26, 90000), R.uniform(-14, 60, 90000), np.zeros(90000)]; q = q[(np.abs(q[:, 0]) > 1.7) | (R.random(90000) < .16)]; q[:, 2] = [h(a, b + 20) + .03 for a, b in q[:, :2]]
    obj('litter', cards(q, .055, .75, up=(0, 0, 2.5)), leaf('#b04a1c', '#ffb44a', .06, .2))
    wood = flat('#5c3a2a')
    for z, y in ((.55, 6), (.95, 6.35), (1.15, 6.4)): box((1.9, .3 if z < .6 else .05, .07 if z < .6 else .15), (3.6, y, z + .3), wood, -.5)
    for x in (2.95, 4.25): box((.08, .4, .6), (x, 6 - (x - 3.6) * .5, .5), wood, -.5)
    drift(150, leaf('#e0601c', '#ffc04a', .35), size=.045, aspect=.75)
    camera((0, -16, 1.9), (0, 30, 4.4), 30)


@scene
def lavender_skies():
    reset(16, '#e2c8f0', 300, 40, .9)
    sky([(0, '#ffe2dc'), (.1, '#f0c4e4'), (.35, '#b9a0e6'), (1, '#7476cc')], (-.2, .12), '#fff6e6', .045, 1.3, '#ffd0d0', .6,
        clouds=('#ffe0ee', '#a58cd4'), cloud_amt=.9, cloud_cut=.46, light=.95)
    sunlight((-.4, .9, .4), '#ffd8d0', 3.0)
    mountains(520, 110, flat('#8d80c0'), 9); mountains(260, 34, flat('#7d6cb0'), 4, sharp=False)
    gh = lambda x, y: .9 * fbm(x * .02, y * .02, 2, 2) + .0022 * max(0, y - 20) ** 1.5
    terrain(300, 250, (260, 220), lambda x, y: gh(x, y - 25), flat('#6c5a78', scale=1), (0, -25, 0))
    rows = []
    for k in range(-36, 37):
        n_ = 5200 if abs(k) < 9 else 1700
        y = -18 + 130 * R.random(n_) ** 1.5; x = k * 1.9 + R.normal(size=n_) * .3
        rows.append(np.c_[x, y, np.array([gh(a, b) for a, b in zip(x, y)]) + .12 + .62 * R.random(n_) * np.exp(-((x - k * 1.9) / .5) ** 2)])
    p = np.concatenate(rows)
    obj('lavender', cards(p, .085, .42, up=(0, 0, 1.3)), leaf('#6a45b0', '#c49af0', .14))
    grass(((-30, 30), (-17, 40)), 60000, leaf('#5c7450', '#93a878', .05), .4, gh)
    trees([(13, 44, gh(13, 44), 1.5)], flat('#4a3a50'), leaf('#5a6a7c', '#8a92b0', .08), 1, leaves=42000, seed=3)
    stone = flat('#d8c0c8'); z = gh(7, 52); box((5, 4, 3), (6, 52, z + 1.4), stone); roof(5, 4, 1.8, flat('#9a6a84'), z + 2.9, empty((6, 52, 0)), .5, 0)
    camera((0, -18, 2.5), (0, 30, 4.8), 30)


@scene
def mountain_fog():
    reset(17, '#c9d6d4', 190, 34, 1)
    sky([(0, '#dfe7e4'), (.25, '#bccbca'), (1, '#8ea5a8')], light=.95, clouds=('#e8eeec', '#a8b8b8'), cloud_amt=.5)
    sunlight((-.6, .4, .8), '#eef4ee', 1.2, 20)
    for i, (y, p, c) in enumerate([(760, 330, '#5f7f82'), (480, 190, '#4b6c6c'), (290, 105, '#3a5956'), (160, 50, '#2c4844')]):
        mountains(y, p, flat(c, scale=.05), 12 + i, wave=1.3)
    dark = flat('#1b2f2c')
    g = lambda x, y: -3.5 + 3.2 * fbm(x * .03, y * .03, 7, 4) + .006 * abs(x) ** 1.7
    terrain(260, 150, (200, 160), g, dark, (0, -12, 0))
    pl = [(x, y, g(x, y + 12) - .3, s) for x, y, s in zip(R.uniform(-75, 75, 420).tolist(), (4 + 120 * R.random(420) ** 1.3).tolist(), R.uniform(.7, 1.5, 420).tolist())]
    pines([p for p in pl if abs(p[0]) > 7 or p[1] > 30], dark, leaf('#1d3833', '#39594e', .03), 5)
    camera((0, -18, 7.5), (0, 40, 10.5), 34)


@scene
def golden_hour():
    reset(18, '#ffcf8c', 320, 50, .85)
    sky([(0, '#fff0c4'), (.08, '#ffcf7c'), (.3, '#f2a25c'), (.65, '#b8837c'), (1, '#6c6c94')], (.22, .085), '#fffbe8', .055, 1.7, '#ffc860', .9,
        clouds=('#ffdf9c', '#c8806c'), cloud_amt=.75, light=.95)
    sunlight((.35, 1, .2), '#ffc27a', 5, 2)
    mountains(560, 90, flat('#a8735c'), 6); mountains(300, 50, flat('#8a5e44'), 3, sharp=False)
    g = lambda x, y: 2.1 * fbm(x * .025 + 1, y * .025, 5, 3) + 1.9 * math.exp(-((x + 7) / 9) ** 2 - ((y - 20) / 12) ** 2)
    terrain(300, 230, (280, 240), lambda x, y: g(x, y - 25), flat('#7a5c2c', scale=1), (0, -25, 0))
    grass(((-26, 26), (-16.5, 30)), 420000, leaf('#8a6a24', '#ffd070', .08, .6), .55, g, .35)
    grass(((-90, 90), (30, 130)), 160000, leaf('#8a6a24', '#f0bc5c', .08, .6), .9, g, .3)
    trees([(-7, 20, g(-7, 20) - .2, 1.6)], flat('#3a2418'), leaf('#7a6a20', '#e8a83c', .08, .6), 1, leaves=60000, leaf_size=.08, seed=5, spread=1.2)
    drift(420, glow('#ffe09a', 1.6), ((-12, 12), (-12, 16), (.6, 6)), .012, 1)
    camera((0, -17, 2.4), (0, 30, 5.4), 30)


@scene
def moonlight_garden():
    reset(19, '#23406a', 110, 26, .85)
    sky([(0, '#3f6a98'), (.2, '#1e3c70'), (.6, '#0e1c46'), (1, '#070d28')], (.2, .30), '#f2f6ff', .06, 1.25, '#6c9ce0', .45, stars=1.8,
        clouds=('#5578ac', '#16284e'), cloud_amt=.5, light=.75)
    sunlight((.25, .8, .7), '#a8c8ff', 2.0)
    st, moss = flat('#44566c'), flat('#233c3c', scale=1.5)
    water('#0e2244', .04, .16, 1.2, tint=.12)
    bank(moss, 1, 5.2, 1.5, -16, 80, 60, 3, 5); bank(moss, -1, -5.2, 1.6, -16, 80, 60, 11, 5)
    terrain(80, 50, (160, 90), lambda x, y: -1 + min(1, y / 5) * 2.0 + .4 * fbm(x * .1, y * .1, 4), moss, (0, 27, 0))
    for i in range(26):
        s = 1 if i % 2 else -1
        rock((s * float(R.uniform(4.4, 5.6)), -12 + i * 1.6, 0), float(R.uniform(.45, 1.0)), st, i, .6)
    for i in range(6): rock((-1.6 + .7 * math.sin(i * 1.3), -7 + i * 3.1, -.05), .85, st, 40 + i, .2)
    warm = glow('#ffc47a', 6)
    for x, y, s in ((-6.2, 1, 1.15), (6.6, 6, 1.1), (-6.5, 15, 1.1), (5.2, 24, 1.1)): lantern((x, y, .55), s, st, warm, power=110)
    pagoda((0, 38, 1.0), .95, flat('#22304c'), flat('#16233f'), glow('#ffc878', 3), 1, 7.5)
    trees([(-10.5, -2, .9, 1.35), (11, 2, .9, 1.4), (-11, 14, 1, 1.5), (11.5, 18, 1, 1.5), (-9, 33, 1, 1.3), (10, 36, 1, 1.4)],
          flat('#1c2438'), leaf('#3a5c8c', '#a8c4ec', .07), 3, leaves=40000, seed=60, spread=1.15)
    pines([(float(R.uniform(-45, 45)), float(R.uniform(48, 80)), 1, float(R.uniform(.8, 1.5))) for _ in range(50)], moss, leaf('#12283c', '#24445c', .03))
    grass(((-20, -5.6), (-13, 30)), 60000, leaf('#1c4044', '#3f7072', .04), .3, lambda x, y: .55); grass(((5.6, 20), (-13, 30)), 60000, leaf('#1c4044', '#3f7072', .04), .3, lambda x, y: .55)
    for _ in range(46):
        x, y = float(R.uniform(-3.8, 3.8)), float(R.uniform(-11, 22)); r = float(R.uniform(.18, .42))
        V = [(0, 0, 0)] + [(math.cos(t) * r, math.sin(t) * r, .0) for t in np.linspace(.25, 6.03, 18)]
        obj('pad', mesh(V, [(0, i, i + 1) for i in range(1, 18)]), flat('#3a6c5c'), (x, y, .02), (0, 0, float(R.random() * 6)))
    drift(150, glow('#ffe69a', 7), ((-9, 9), (-10, 24), (.4, 4)), .014, 1)
    camera((0, -16, 2.3), (0, 30, 5.4), 30)


# Library only ---------------------------------------------------------------------------------------------

@scene
def silk_waves():
    reset(1, strength=0); sky([(0, '#120a20'), (1, '#1c1230')], light=.35)
    silk('#2a164c', '#b9a0e0', 7, 1.25, .4, .35, [((-9, -6, 7), '#c8a0ff', 1500, 5), ((10, 5, 6), '#ffe0f0', 1000, 4), ((0, 10, 5), '#7a4cff', 1000, 6)])
    camera((0, -11, 8.5), (0, .5, -.6), 42)


@scene
def ember_silk():
    reset(1, strength=0); sky([(0, '#1c0a08'), (1, '#2a100c')], light=.35)
    silk('#5a140e', '#ff9a5c', 11, 1.1, .42, .2, [((-9, -2, 6), '#ff8a4c', 1700, 4), ((9, 6, 7), '#ffd8a0', 1200, 5), ((2, -10, 4), '#c02848', 800, 5)])
    camera((0, -11, 8.5), (0, .5, -.6), 42)


@scene
def paper_dunes():
    reset(20, '#f6dcc2', 420, 60, .7)
    sky([(0, '#fbe8d2'), (.3, '#f0cfae'), (1, '#c8a890')], (-.34, .26), '#fffaf0', .05, 1.2, '#fff0d8', .3, light=.8)
    sunlight((-1, .35, .38), '#ffdcae', 4.6, 1.5)
    def d(x, y):
        u = x * .009 + y * .019 + 1.3 * fbm(x * .005, y * .005, 3, 2); t = u % 1
        a = .5 - .5 * math.cos(math.pi * (t / .74 if t < .74 else (1 - t) / .26))
        return a * (7 + y * .11) * (.75 + .5 * fbm(x * .006, y * .01, 9, 2)) + .5 * fbm(x * .03, y * .03, 5, 3) - 3
    terrain(620, 460, (900, 700), d, flat('#dd9e6c', noise_amt=.08, scale=.5), (0, -18, 0))
    camera((0, -22, 9), (0, 40, 12), 34)


@scene
def glass_garden():
    reset(21, strength=0); sky([(0, '#e6eefc'), (1, '#9ab4ec')], light=.9)
    obj('floor', mesh([(-60, -30, 0), (60, -30, 0), (60, 90, 0), (-60, 90, 0)], [(0, 1, 2, 3)]), flat('#b8c8ee', .25, fog=False, noise_amt=0))
    tints = ['#ffd6e4', '#cfe6ff', '#e0d4ff', '#d2f6ea', '#fff0d0']
    ms = [material('g', lambda n, c=c: n('ShaderNodeBsdfPrincipled', {'Base Color': lin(c), 'Transmission Weight': 1, 'Roughness': .04, 'IOR': 1.38, 'Coat Weight': .4}).outputs[0], False) for c in tints]
    ps = []
    for _ in range(4000):
        r = float(.35 + 1.9 * R.random() ** 3); x, y = float(R.uniform(-13, 13)), float(R.uniform(-3, 24))
        if all(math.dist((x, y, r), q[:3]) > (r + q[3]) * 1.02 for q in ps):
            ps.append((x, y, r, r)); bpy.ops.mesh.primitive_uv_sphere_add(segments=96, ring_count=48, radius=r, location=(x, y, r))
            o = bpy.context.object; o.data.materials.append(ms[int(R.integers(5))]); o.data.polygons.foreach_set('use_smooth', [True] * len(o.data.polygons))
    sunlight((-.6, .4, .7), '#fff0dc', 4, 6)
    camera((0, -14, 4.2), (0, 6, 1.6), 38, 2.0, 15)


@scene
def aurora_night():
    reset(22, '#123a4c', 420, 70, .8)
    sky([(0, '#1a5a62'), (.15, '#103a52'), (.5, '#0a1a3a'), (1, '#050a1c')], stars=2.0, light=.8)
    def au(c1, c2):
        def f(n):
            uv = n('ShaderNodeSeparateXYZ', {0: n('ShaderNodeTexCoord').outputs['Generated']})
            s = n('ShaderNodeTexNoise', {'W': n.math('MULTIPLY', uv.outputs[0], 60), 'Scale': 1, 'Detail': 4}, noise_dimensions='1D').outputs[0]
            z = uv.outputs[2]; a = n.math('MULTIPLY', n.math('POWER', n.math('SUBTRACT', 1, z, True), 2.1), n.math('MULTIPLY', z, 9, True))
            a = n.math('MULTIPLY', a, n.math('MULTIPLY', s, 1.25)); c = n.mix(z, c1, c2)
            return n('ShaderNodeMixShader', {0: n.math('MULTIPLY', a, .85, True), 1: n('ShaderNodeBsdfTransparent').outputs[0], 2: n('ShaderNodeEmission', {'Color': c, 'Strength': 1.1}).outputs[0]}).outputs[0]
        return material('aurora', f, False)
    for k, (y, h, c1, c2, sd) in enumerate([(620, 330, '#3cffb0', '#3a6cff', 2), (760, 420, '#4affd0', '#a04cff', 5)]):
        V, F = [], []
        for i in range(200):
            t = i / 199; x = -900 + 1800 * t; yy = y + 190 * fbm(t * 3, 0, sd, 3); z = 70 + 60 * fbm(t * 2, 4, sd, 2) + 60 * k
            V += [(x, yy, z), (x, yy, z + h)]
            if i < 199: F.append((i * 2, i * 2 + 2, i * 2 + 3, i * 2 + 1))
        obj('aurora', mesh(V, F, True), au(c1, c2))
    sunlight((.2, .6, .8), '#8affd8', .8)
    mountains(330, 110, flat('#a8cad8', scale=.05), 8); water('#0c2c40', .05, .2, .8, tint=.15)
    sn = flat('#c8dce8', noise_amt=.1); bank(sn, 1, 9, 2, 2, 90, 60, 3); bank(sn, -1, -9, 2.2, 6, 90, 60, 5)
    pines([(s * float(R.uniform(13, 45)), float(R.uniform(14, 70)), 1.4, float(R.uniform(.7, 1.4))) for _ in range(44) for s in (-1, 1)], sn, leaf('#14323c', '#3a6470', .02))
    camera((0, -18, 2.6), (0, 30, 8.2), 28)


@scene
def bamboo_mist():
    reset(23, '#dcecc8', 26, 60, .95)
    sky([(0, '#f2f8dc'), (1, '#b8d49a')], light=1); sunlight((.3, .7, .8), '#fff8d0', 3, 6)
    terrain(60, 90, (160, 200), lambda x, y: .3 * fbm(x * .2, y * .2, 2, 4) + .5 * min(1, max(0, (abs(x) - 1.6) / 2)), flat('#6c7448', scale=2), (0, -14, 0))
    cane = [flat(c, .4, noise_amt=.1) for c in ('#6f9a48', '#8cb45a', '#5a8444')]; tops = []
    for _ in range(330):
        x, y = float(R.uniform(-18, 18)), float(R.uniform(-8, 42))
        if abs(x) < 2.0 + .02 * y: continue
        r, lx, m = float(R.uniform(.07, .13)), float(R.normal() * .4), cane[int(R.integers(3))]
        V, F = [], []
        for k in range(14):
            z = k * .95; _tube((x + lx * (k / 14) ** 2, y, z), (x + lx * ((k + 1) / 14) ** 2, y, z + .93), r, r * .97, V, F, 10); _tube((x + lx * ((k + .98) / 14) ** 2, y, z + .9), (x + lx * ((k + 1) / 14) ** 2, y, z + .97), r * 1.18, r * 1.18, V, F, 10)
        obj('cane', mesh(V, F, True), m)
        c = np.c_[x + lx + R.normal(size=260) * 1.0, y + R.normal(size=260), R.uniform(5, 13, 260)]; tops.append(c)
    obj('leaves', cards(np.concatenate(tops), .2, .16, up=(0, 0, -.5)), leaf('#5c8c38', '#b8dc78', .1, .6))
    st = flat('#a8a890')
    for i in range(16): rock((.35 * math.sin(i), -11 + i * 1.9, .12), .8, st, i, .16)
    camera((0, -14, 1.9), (0, 30, 5), 28)


@scene
def cloud_sea():
    reset(24, '#eebcd8', 480, 60, .95)
    sky([(0, '#ffe2c8'), (.08, '#ffb8a8'), (.3, '#b08cc8'), (1, '#3c4c94')], (.16, .1), '#fffbe8', .04, 1.7, '#ffc090', .9, stars=.5, light=.95)
    sunlight((.3, 1, .25), '#ffb890', 4.5, 3)
    h = lambda x, y: 7 * fbm(x * .010, y * .014, 4, 3) + 11 * sum(abs(noise.noise(Vector((x * .022 * 2 ** i, y * .03 * 2 ** i, i * 5)))) * .55 ** i for i in range(6)) - 4
    terrain(1500, 900, (800, 620), h, flat('#ffe8e4', emit=.14, noise_amt=.05), (0, -10, 0))
    mk = flat('#5c4c88', scale=.1)
    mountains(420, 150, mk, 9, centre=(-130, 90)); mountains(560, 120, mk, 4, centre=(230, 100))
    camera((0, -20, 24), (0, 60, 27), 30)


@scene
def lighthouse():
    reset(25, '#6c6ca4', 380, 60, .85)
    sky([(0, '#ffb890'), (.08, '#e88a98'), (.28, '#7c64a8'), (.6, '#343c80'), (1, '#161e50')], (-.38, .06), '#ffe8c8', .035, 1.5, '#ff9a80', .8, stars=.7,
        clouds=('#ffae9c', '#4c4688'), cloud_amt=.7, light=.85)
    sunlight((-.7, 1, .25), '#ff9c88', 2.6)
    water('#26306c', .07, .8, .8, tint=.2)
    dk = flat('#2a2a50')
    for i, (x, y, s, q) in enumerate([(9, 30, 7, .42), (14, 34, 8, .5), (4, 27, 3.2, .4), (1, 24, 1.6, .5), (20, 30, 5, .5)]): rock((x, y, -.3), s, dk, i + 5, q)
    wh, rd = flat('#e8dce4', noise_amt=.1), flat('#c04858')
    for i in range(5): tube((10, 31, 2.4 + i * 1.9), (10, 31, 4.3 + i * 1.9), 1.35 - i * .12, 1.23 - i * .12, wh if i % 2 == 0 else rd)
    tube((10, 31, 11.9), (10, 31, 12.1), 1.15, 1.15, dk); tube((10, 31, 12.1), (10, 31, 13.3), .55, .55, glow('#ffe6a0', 9)); tube((10, 31, 13.3), (10, 31, 14.1), .85, .05, rd)
    box((3, 2.4, 1.8), (13.6, 30, 3.6), wh); roof(3, 2.4, 1.1, rd, 4.5, empty((13.6, 30, 0)), .3, 0); box((.5, .1, .6), (13.2, 28.75, 3.7), glow('#ffc070', 4))
    point((10, 29.5, 12.7), '#ffe0a0', 1800, .5)
    def beam(n):
        u = n('ShaderNodeSeparateXYZ', {0: n('ShaderNodeTexCoord').outputs['Generated']}).outputs[0]
        return n('ShaderNodeMixShader', {0: n.math('MULTIPLY', n.math('POWER', u, 2), .24), 1: n('ShaderNodeBsdfTransparent').outputs[0], 2: n('ShaderNodeEmission', {'Color': lin('#ffe8b0'), 'Strength': 1.2}).outputs[0]}).outputs[0]
    obj('beam', mesh([(10, 31, 12.9), (10, 31, 12.5), (-38, 26, 11.4), (-38, 26, 17.2)], [(0, 1, 2, 3)]), material('beam', beam, False))
    for i, (x, y, s) in enumerate([(-8, -6, 1.6), (-10.5, -4, 2), (-5.5, -8, .9)]): rock((x, y, -.2), s, dk, i + 20, .6)
    camera((0, -18, 2.6), (0, 30, 7.0), 31)


if __name__ == '__main__':
    a = sys.argv[sys.argv.index('--') + 1:]
    out, pct, spp, names = a[0], int(a[1]), int(a[2]), a[3:] or list(S)
    import time, traceback
    for n_ in names:
        t = time.time()
        try:
            S[n_]()
            spp_ = min(spp, 48) if n_ == 'glass-garden' else spp
            render(os.path.join(out, n_ + '.jpg'), (2560 * pct // 100, 1440 * pct // 100), spp_)
            print(f'DONE {n_} {time.time() - t:.0f}s', flush=True)
        except Exception:
            print('FAIL', n_, flush=True); traceback.print_exc()
