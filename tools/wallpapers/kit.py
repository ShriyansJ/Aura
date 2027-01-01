"""Procedural scenery for AURA wallpapers. Everything is generated here, so the artwork is original."""
import bpy, math
import numpy as np
from mathutils import Vector, noise

R = np.random.default_rng(1)
FOG = dict(color=(1, 1, 1), density=400.0, height=60.0, strength=1.0)


def lin(h):
    """'#rrggbb' to linear RGBA."""
    c = [int(h.lstrip('#')[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(((x + .055) / 1.055) ** 2.4 if x > .04045 else x / 12.92 for x in c) + (1.0,)


def reset(seed=1, fog='#ffffff', density=400.0, height=60.0, strength=1.0):
    global R
    R = np.random.default_rng(seed)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = 'CYCLES'
    p = bpy.context.preferences.addons['cycles'].preferences
    p.compute_device_type = 'OPTIX'
    p.get_devices()
    for d in p.devices:
        d.use = d.type == 'OPTIX'
    s.cycles.device = 'GPU'
    s.cycles.use_denoising = True
    s.cycles.denoiser = 'OPTIX'
    s.cycles.max_bounces = 6
    s.cycles.transparent_max_bounces = 12
    s.cycles.sample_clamp_indirect = 6
    s.view_settings.view_transform = 'Standard'
    s.view_settings.look = 'None'
    FOG.update(color=lin(fog), density=density, height=height, strength=strength)
    return s


class N:
    """Small helper for building node trees."""
    def __init__(self, tree):
        self.t = tree
        tree.nodes.clear()

    def __call__(self, kind, inputs=None, **props):
        n = self.t.nodes.new(kind)
        for k, v in props.items():
            setattr(n, k, v)
        for k, v in (inputs or {}).items():
            sock = n.inputs[k]
            if hasattr(v, 'is_output') or isinstance(v, bpy.types.NodeSocket):
                self.t.links.new(v, sock)
            else:
                sock.default_value = v
        return n

    def ramp(self, fac, stops, interp='LINEAR'):
        n = self('ShaderNodeValToRGB', {'Fac': fac})
        r = n.color_ramp
        r.interpolation = interp
        while len(r.elements) < len(stops):
            r.elements.new(.5)
        for e, (p, c) in zip(r.elements, stops):
            e.position = p
            e.color = lin(c) if isinstance(c, str) else c
        return n.outputs['Color']

    def math(self, op, a, b=0.0, clamp=False):
        n = self('ShaderNodeMath', operation=op, use_clamp=clamp)
        for i, v in enumerate((a, b)):
            if isinstance(v, bpy.types.NodeSocket):
                self.t.links.new(v, n.inputs[i])
            else:
                n.inputs[i].default_value = v
        return n.outputs[0]

    def mix(self, f, a, b, blend='MIX'):
        n = self('ShaderNodeMix', data_type='RGBA', blend_type=blend)
        for i, v in ((0, f), (6, a), (7, b)):
            if isinstance(v, bpy.types.NodeSocket):
                self.t.links.new(v, n.inputs[i])
            else:
                n.inputs[i].default_value = lin(v) if isinstance(v, str) else v
        return n.outputs[2]


def material(name, build, fog=True):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n = N(m.node_tree)
    shader = build(n)
    if fog and FOG['strength'] > 0:
        dist = n('ShaderNodeCameraData').outputs['View Distance']
        z = n('ShaderNodeSeparateXYZ', {0: n('ShaderNodeNewGeometry').outputs['Position']}).outputs['Z']
        d = n.math('SUBTRACT', 1, n.math('EXPONENT', n.math('DIVIDE', dist, -FOG['density'])))
        h = n.math('EXPONENT', n.math('DIVIDE', n.math('MAXIMUM', z, 0), -FOG['height']))
        f = n.math('MULTIPLY', n.math('MULTIPLY', d, h), FOG['strength'], True)
        e = n('ShaderNodeEmission', {'Color': FOG['color']}).outputs[0]
        shader = n('ShaderNodeMixShader', {0: f, 1: shader, 2: e}).outputs[0]
    n('ShaderNodeOutputMaterial', {'Surface': shader})
    return m


def flat(color, rough=.8, emit=0.0, fog=True, noise_amt=.25, scale=3.0):
    """Matte paint with soft tonal variation."""
    def b(n):
        t = n('ShaderNodeTexNoise', {'Scale': scale, 'Detail': 4}).outputs[0]
        c = n.mix(n.math('MULTIPLY', t, noise_amt), color, (0, 0, 0, 1))
        p = n('ShaderNodeBsdfPrincipled', {'Base Color': c, 'Roughness': rough})
        if emit:
            n.t.links.new(c, p.inputs['Emission Color'])
            p.inputs['Emission Strength'].default_value = emit
        return p.outputs[0]
    return material('flat', b, fog)


def glow(color, strength=3.0, fog=False):
    return material('glow', lambda n: n('ShaderNodeEmission', {'Color': lin(color), 'Strength': strength}).outputs[0], fog)


def leaf(a, b, emit=.12, translucent=.45):
    def f(n):
        v = n('ShaderNodeAttribute', attribute_name='v').outputs['Fac']
        c = n.mix(v, a, b)
        d = n('ShaderNodeBsdfDiffuse', {'Color': c}).outputs[0]
        t = n('ShaderNodeBsdfTranslucent', {'Color': c}).outputs[0]
        s = n('ShaderNodeMixShader', {0: translucent, 1: d, 2: t}).outputs[0]
        e = n('ShaderNodeEmission', {'Color': c, 'Strength': emit}).outputs[0]
        return n('ShaderNodeAddShader', {0: s, 1: e}).outputs[0]
    return material('leaf', f)


def obj(name, mesh, mat=None, loc=(0, 0, 0), rot=(0, 0, 0), scale=1.0):
    o = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(o)
    o.location = loc
    o.rotation_euler = rot
    o.scale = (scale,) * 3 if np.isscalar(scale) else scale
    if mat is not None and hasattr(mesh, 'materials') and not mesh.materials:
        mesh.materials.append(mat)
    return o


def mesh(verts, faces, smooth=False, name='m'):
    m = bpy.data.meshes.new(name)
    m.from_pydata([tuple(v) for v in verts], [], faces)
    if smooth:
        m.polygons.foreach_set('use_smooth', [True] * len(m.polygons))
    m.update()
    return m


def cards(points, size=.1, aspect=.6, up=None, jitter=.5):
    """Many small leaf quads in a single mesh, with a random value per leaf in attribute 'v'."""
    p = np.asarray(points, float)
    n = len(p)
    a = R.normal(size=(n, 3))
    if up is not None:
        a = a * .55 + np.asarray(up)
    a /= np.linalg.norm(a, axis=1)[:, None]
    b = np.cross(a, R.normal(size=(n, 3)))
    b /= np.linalg.norm(b, axis=1)[:, None]
    s = (size * (1 - jitter + 2 * jitter * R.random(n)))[:, None]
    a, b = a * s, b * s * aspect
    v = np.stack([p - a, p - b * .9 - a * .1, p + a, p + b * .9 - a * .1], 1).reshape(-1, 3)
    m = bpy.data.meshes.new('cards')
    m.vertices.add(n * 4)
    m.vertices.foreach_set('co', v.ravel())
    m.loops.add(n * 4)
    m.loops.foreach_set('vertex_index', np.arange(n * 4))
    m.polygons.add(n)
    m.polygons.foreach_set('loop_start', np.arange(n) * 4)
    m.update(calc_edges=True)
    at = m.attributes.new('v', 'FLOAT', 'FACE')
    at.data.foreach_set('value', R.random(n))
    return m


# Sky ------------------------------------------------------------------------------------------------------

def sky(stops, sun=None, sun_color='#fff1d8', sun_size=.045, sun_power=1.6, glow_color='#ff9a76', glow_amt=.8,
        stars=0.0, clouds=None, cloud_amt=.5, cloud_scale=2.2, cloud_cut=.5, light=1.0, nebula=None, halo=14.0):
    """stops: (elevation 0..1, colour) from the horizon up. sun: (x, z) direction as seen by the camera."""
    w = bpy.data.worlds.new('w')
    bpy.context.scene.world = w
    w.use_nodes = True
    n = N(w.node_tree)
    d = n('ShaderNodeTexCoord').outputs['Generated']
    xyz = n('ShaderNodeSeparateXYZ', {0: d})
    z = n.math('ABSOLUTE', xyz.outputs['Z'])
    col = n.ramp(z, stops)
    if nebula:
        warp = n('ShaderNodeTexNoise', {'Vector': d, 'Scale': 1.6, 'Detail': 6, 'Distortion': 1.2})
        k = n.ramp(warp.outputs[0], [(.42, '#000000'), (.72, '#ffffff')])
        col = n.mix(k, col, nebula[0], 'SCREEN')
        w2 = n('ShaderNodeTexNoise', {'Vector': d, 'Scale': 3.1, 'Detail': 9, 'Distortion': 2.0})
        col = n.mix(n.ramp(w2.outputs[0], [(.5, '#000000'), (.78, '#ffffff')]), col, nebula[1], 'SCREEN')
    if stars:
        for sc, cut in ((240, .11), (120, .07)):
            v = n('ShaderNodeTexVoronoi', {'Vector': d, 'Scale': sc})
            bright = n.math('LESS_THAN', v.outputs['Distance'], cut)
            tw = n.math('POWER', n('ShaderNodeSeparateColor', {0: v.outputs['Color']}).outputs[0], 5)
            amt = n.math('MULTIPLY', n.math('MULTIPLY', bright, tw), stars)
            amt = n.math('MULTIPLY', amt, n.math('MULTIPLY', z, 5, True))
            col = n.mix(amt, col, (1.6, 1.6, 1.8, 1), 'ADD')
    if sun:
        v = Vector((sun[0], 1, sun[1])).normalized()
        dot = n('ShaderNodeVectorMath', {0: d, 1: v}, operation='DOT_PRODUCT').outputs['Value']
        ang = n.math('ARCCOSINE', n.math('MINIMUM', dot, 1))
        g = n.math('EXPONENT', n.math('MULTIPLY', ang, -halo / 3))
        col = n.mix(n.math('MULTIPLY', g, glow_amt, True), col, lin(glow_color), 'SCREEN')
    if clouds:
        m = n('ShaderNodeMapping', {'Vector': d, 'Scale': (1, 1, 4.2)}).outputs[0]
        c = n('ShaderNodeTexNoise', {'Vector': m, 'Scale': cloud_scale, 'Detail': 9, 'Roughness': .56, 'Distortion': .35})
        k = n.ramp(c.outputs[0], [(cloud_cut, '#000000'), (min(cloud_cut + .2, .99), '#ffffff')])
        # Shade clouds by sampling the same noise slightly higher: lit tops, dark undersides.
        m2 = n('ShaderNodeVectorMath', {0: m, 1: (0, 0, .09)}, operation='ADD').outputs[0]
        c2 = n('ShaderNodeTexNoise', {'Vector': m2, 'Scale': cloud_scale, 'Detail': 9, 'Roughness': .56, 'Distortion': .35})
        sh = n.math('ADD', n.math('MULTIPLY', n.math('SUBTRACT', c.outputs[0], c2.outputs[0]), 5), .5, True)
        cc = n.mix(sh, clouds[1], clouds[0])
        fade = n.math('MULTIPLY', n.math('MULTIPLY', z, 9, True), cloud_amt)
        col = n.mix(n.math('MULTIPLY', k, fade), col, cc)
    if sun:
        edge = n.math('SUBTRACT', sun_size, ang)
        disc = n.math('MULTIPLY', edge, 260, True)
        sc = tuple(x * sun_power for x in lin(sun_color)[:3]) + (1,)
        col = n.mix(disc, col, sc)
    n('ShaderNodeOutputWorld', {'Surface': n('ShaderNodeBackground', {'Color': col, 'Strength': light}).outputs[0]})


def sunlight(direction, color, power, angle=3.0):
    """direction: where the light comes from."""
    l = bpy.data.lights.new('sun', 'SUN')
    l.color, l.energy, l.angle = lin(color)[:3], power, math.radians(angle)
    o = obj('sun', l)
    o.rotation_euler = Vector(direction).to_track_quat('Z', 'Y').to_euler()


def point(loc, color, power, radius=.3):
    l = bpy.data.lights.new('p', 'POINT')
    l.color, l.energy, l.shadow_soft_size = lin(color)[:3], power, radius
    obj('p', l, loc=loc)


def camera(loc=(0, -18, 2.4), look=(0, 30, 6), lens=32, fstop=None, focus=20):
    c = bpy.data.cameras.new('c')
    c.lens, c.clip_end = lens, 6000
    o = obj('c', c, loc=loc)
    o.rotation_euler = (Vector(look) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    if fstop:
        c.dof.use_dof, c.dof.aperture_fstop, c.dof.focus_distance = True, fstop, focus
    bpy.context.scene.camera = o


# Terrain --------------------------------------------------------------------------------------------------

def fbm(x, y, seed=0, octaves=6, rough=.5, ridged=False):
    v, a, f = 0.0, 1.0, 1.0
    for i in range(octaves):
        q = noise.noise(Vector((x * f + seed * 13.1, y * f - seed * 7.7, i * 3.3)))
        v += a * ((1 - abs(q) * 2) if ridged else q)
        a *= rough
        f *= 2.03
    return v


def terrain(w, d, res, height, mat, loc=(0, 0, 0), smooth=True):
    nx, ny = res
    xs, ys = np.linspace(-w / 2, w / 2, nx), np.linspace(0, d, ny)
    v = [(x, y, height(x, y)) for y in ys for x in xs]
    f = [(j * nx + i, j * nx + i + 1, (j + 1) * nx + i + 1, (j + 1) * nx + i) for j in range(ny - 1) for i in range(nx - 1)]
    return obj('terrain', mesh(v, f, smooth), mat, loc)


def mountains(y, peak, mat, seed=1, width=None, wave=1.0, base=-2, centre=None, sharp=True, res=420):
    """A ridge facing the camera. `centre` (x, spread) raises one dominant peak."""
    width = width or y * 3.2
    k = wave * 5.0 / width
    def h(x, yy):
        t = yy / (width * .18)
        v = (fbm(x * k, yy * k * .9, seed, 7, .5, sharp) * .5 + (.25 if sharp else .5))
        if centre:
            v = v * .55 + 1.1 * math.exp(-((x - centre[0]) / centre[1]) ** 2)
        return base + max(0, v) * peak * max(0, 1 - abs(t - .5) * 2) ** .8
    return terrain(width, width * .18, (res, 46), h, mat, (0, y, 0))


def water(color='#1a2440', rough=.04, wave=.35, scale=1.0, size=3000, y=-60, z=0, tint=.35, stretch=3.0):
    def b(n):
        p = n('ShaderNodeNewGeometry').outputs['Position']
        m = n('ShaderNodeMapping', {'Vector': p, 'Scale': (scale, scale * stretch, scale)}).outputs[0]
        t = n('ShaderNodeTexNoise', {'Vector': m, 'Scale': .9, 'Detail': 3, 'Distortion': .4}).outputs[0]
        bump = n('ShaderNodeBump', {'Height': t, 'Strength': wave, 'Distance': .25}).outputs[0]
        g = n('ShaderNodeBsdfGlossy', {'Color': (1, 1, 1, 1), 'Roughness': rough, 'Normal': bump}).outputs[0]
        d = n('ShaderNodeBsdfDiffuse', {'Color': lin(color)}).outputs[0]
        e = n('ShaderNodeEmission', {'Color': lin(color), 'Strength': .5}).outputs[0]
        d = n('ShaderNodeAddShader', {0: d, 1: e}).outputs[0]
        return n('ShaderNodeMixShader', {0: tint, 1: g, 2: d}).outputs[0]
    s = size / 2
    return obj('water', mesh([(-s, 0, 0), (s, 0, 0), (s, size, 0), (-s, size, 0)], [(0, 1, 2, 3)]), material('water', b), (0, y, z))


def rock(loc, size, mat, seed=0, squash=.6):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=5, radius=1, location=(0, 0, 0))
    o = bpy.context.object
    for v in o.data.vertices:
        c = v.co
        k = 1 + .5 * fbm(c.x * .8 + seed, c.y * .8, seed, 5) + .25 * noise.cell(c * 1.7 + Vector((seed, 0, 0)))
        v.co = Vector((c.x * k, c.y * k, c.z * k * squash))
    o.data.materials.append(mat)
    o.data.polygons.foreach_set('use_smooth', [True] * len(o.data.polygons))
    o.location, o.scale, o.rotation_euler = loc, (size,) * 3, (0, 0, seed * 1.7)
    return o


# Vegetation -----------------------------------------------------------------------------------------------

def _tube(a, b, ra, rb, V, F, sides=7):
    a, b = Vector(a), Vector(b)
    q = (b - a).to_track_quat('Z', 'Y')
    i = len(V)
    for c, r in ((a, ra), (b, rb)):
        for k in range(sides):
            t = 2 * math.pi * k / sides
            V.append(tuple(c + q @ Vector((math.cos(t) * r, math.sin(t) * r, 0))))
    for k in range(sides):
        F.append((i + k, i + (k + 1) % sides, i + sides + (k + 1) % sides, i + sides + k))


def tree_meshes(height=7.0, spread=1.0, leaves=26000, leaf_size=.075, seed=1, lean=0.0, clump=.62, depth=6, gap=0.0, skirt=0.0):
    """Recursive broadleaf tree. Returns (branches, leaves) meshes."""
    r = np.random.default_rng(seed)
    V, F, tips = [], [], []

    def grow(p, d, length, rad, level):
        seg = 3
        for _ in range(seg):
            d = (d + Vector(r.normal(size=3)) * .17 + Vector((0, 0, .03))).normalized()
            q = p + d * length / seg
            _tube(p, q, rad, rad * .88, V, F, 8 if level < 2 else 5)
            p, rad = q, rad * .88
            if level >= 3:
                tips.append(tuple(p))
        if level >= depth:
            return
        for i in range(3 if level < 2 else 2 + (r.random() < .4)):
            a = 2 * math.pi * (i / 3 + r.random() * .3)
            side = d.orthogonal().normalized()
            side.rotate(__import__('mathutils').Quaternion(d, a))
            nd = (d * (.72 - .05 * level) + side * (.72 + .12 * r.random()) * spread).normalized()
            grow(p, nd, length * (.74 + .12 * r.random()), rad * .66, level + 1)

    grow(Vector((0, 0, -.2)), Vector((lean, 0, 1)).normalized(), height * .3, height * .034, 0)
    t = np.array(tips)
    if gap:
        t = t[r.random(len(t)) > gap]
    c = t[r.integers(0, len(t), leaves)] + r.normal(size=(leaves, 3)) * clump * height * .05
    c = c[c[:, 2] > height * skirt]
    return mesh(V, F, True), cards(c, leaf_size * height / 7)


def trees(places, bark, foliage, variants=3, **kw):
    """places: (x, y, z, scale). Shares a few meshes between all instances."""
    seed = kw.pop('seed', 1)
    sets = [tree_meshes(seed=seed + i, **kw) for i in range(variants)]
    for i, (x, y, z, s) in enumerate(places):
        b, l = sets[i % variants]
        rot = (0, 0, float(R.random() * 6.28))
        obj('b', b, bark, (x, y, z), rot, s)
        obj('l', l, foliage, (x, y, z), rot, s)


def pine_mesh(seed=1, height=10.0, needles=9000, width=.24, sparse=False):
    r = np.random.default_rng(seed)
    V, F = [], []
    _tube((0, 0, -.5), (0, 0, height * .97), height * .018, .01, V, F)
    pts = []
    layers = 24 if not sparse else 15
    per = needles // (layers * 7)
    for k in range(layers):
        t = (k + .5) / layers
        z = height * (.1 + .88 * t)
        reach = height * width * (1 - t) ** 1.08 * (.8 + .4 * r.random()) + height * .004
        for _ in range(7):
            a = r.random() * 6.28
            u = r.random(per) ** .6
            rr = u * reach * (.6 + .5 * r.random())
            pts.append(np.c_[np.cos(a) * rr + r.normal(size=per) * reach * .1,
                             np.sin(a) * rr + r.normal(size=per) * reach * .1,
                             z - u ** 1.5 * reach * .42 + r.normal(size=per) * height * .005])
    p = np.concatenate(pts)
    keep = r.random(len(p)) < 1.15 - p[:, 2] / height * .75
    return mesh(V, F, True), cards(p[keep], height * .017, .3, up=(0, 0, -.35))


def pines(places, bark, foliage, variants=4, seed=1, **kw):
    sets = [pine_mesh(seed=seed + i, **kw) for i in range(variants)]
    for i, (x, y, z, s) in enumerate(places):
        b, l = sets[i % variants]
        rot = (0, 0, float(R.random() * 6.28))
        obj('b', b, bark, (x, y, z), rot, s)
        obj('l', l, foliage, (x, y, z), rot, s)


def drift(n, mat, box=((-14, 14), (-10, 20), (0, 12)), size=.07, aspect=.6):
    """Petals, leaves or flakes hanging in the air."""
    p = np.c_[[R.uniform(*b, n) for b in box]].T
    obj('drift', cards(p, size, aspect), mat)


def grass(area, n, mat, height=.3, ground=None, lean=.25):
    (x0, x1), (y0, y1) = area
    x, y = R.uniform(x0, x1, n), R.uniform(y0, y1, n)
    z = np.array([ground(a, b) for a, b in zip(x, y)]) if ground else np.zeros(n)
    h = height * R.uniform(.5, 1.4, n)
    a = R.random(n) * 6.28
    w = h * .05
    lx, ly = R.normal(size=n) * lean * h, R.normal(size=n) * lean * h
    v = np.stack([np.c_[x - np.cos(a) * w, y - np.sin(a) * w, z], np.c_[x + np.cos(a) * w, y + np.sin(a) * w, z],
                  np.c_[x + lx, y + ly, z + h]], 1).reshape(-1, 3)
    m = bpy.data.meshes.new('grass')
    m.vertices.add(n * 3)
    m.vertices.foreach_set('co', v.ravel())
    m.loops.add(n * 3)
    m.loops.foreach_set('vertex_index', np.arange(n * 3))
    m.polygons.add(n)
    m.polygons.foreach_set('loop_start', np.arange(n) * 3)
    m.update(calc_edges=True)
    m.attributes.new('v', 'FLOAT', 'FACE').data.foreach_set('value', R.random(n))
    return obj('grass', m, mat)


# Structures -----------------------------------------------------------------------------------------------

def box(size, loc, mat, rot=0.0, parent=None):
    x, y, z = (s / 2 for s in size)
    v = [(a, b, c) for a in (-x, x) for b in (-y, y) for c in (-z, z)]
    f = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    o = obj('box', mesh(v, f), mat, loc, (0, 0, rot))
    o.parent = parent
    return o


def tube(a, b, ra, rb, mat, parent=None, sides=20):
    V, F = [], []
    _tube(a, b, ra, rb, V, F, sides)
    o = obj('tube', mesh(V, F, True), mat)
    o.parent = parent
    return o


def empty(loc, rot=0.0, scale=1.0):
    return obj('e', None, loc=loc, rot=(0, 0, rot), scale=scale)


def torii(loc, scale, mat, dark, rot=0.0):
    e = empty(loc, rot, scale)
    for s in (-1, 1):
        tube((s * 2.15, 0, -1.5), (s * 1.9, 0, 5), .24, .19, mat, e)
        tube((s * 2.15, 0, -1.5), (s * 2.13, 0, .45), .31, .3, dark, e)
    box((5.3, .22, .34), (0, 0, 3.75), mat, 0, e)
    box((.34, .2, .8), (0, 0, 4.35), mat, 0, e)
    for z, half, t, d, m in ((4.95, 3.1, .3, .42, mat), (5.27, 3.4, .22, .62, dark)):
        V, F, k = [], [], 24
        for i in range(k + 1):
            u = i / k * 2 - 1
            zz = z + .42 * abs(u) ** 2.4
            V += [(u * half, -d / 2, zz), (u * half, d / 2, zz), (u * half, d / 2, zz + t), (u * half, -d / 2, zz + t)]
        for i in range(k):
            for j in range(4):
                F.append((i * 4 + j, i * 4 + (j + 1) % 4, i * 4 + 4 + (j + 1) % 4, i * 4 + 4 + j))
        F += [(0, 1, 2, 3), tuple(k * 4 + j for j in (3, 2, 1, 0))]
        obj('beam', mesh(V, F), m).parent = e


def roof(w, d, h, mat, z, parent, over=1.0, curl=.5, trim=None):
    """Hipped roof with upswept corners."""
    n = 28
    V, F = [], []
    for j in range(n + 1):
        for i in range(n + 1):
            u, v = i / n * 2 - 1, j / n * 2 - 1
            m = max(abs(u), abs(v))
            k = (1 - m)
            zz = h * (k ** 1.55) + curl * (abs(u) * abs(v)) ** 3.5 * m
            rib = .03 * math.sin(i * math.pi) 
            V.append((u * (w / 2 + over), v * (d / 2 + over), z + zz + rib))
    for j in range(n):
        for i in range(n):
            a = j * (n + 1) + i
            F.append((a, a + 1, a + n + 2, a + n + 1))
    o = obj('roof', mesh(V, F, True), mat)
    o.parent = parent
    s = o.modifiers.new('s', 'SOLIDIFY')
    s.thickness = .16
    if trim:
        tube((-w * .16, 0, z + h * .97), (w * .16, 0, z + h * .97), .1, .1, trim, parent)


def pagoda(loc, scale, wall, tile, lit, tiers=2, w=6.0, rot=0.0, light='#ffb060', power=300):
    e = empty(loc, rot, scale)
    z = 0.0
    box((w * 1.35, w * 1.1, .7), (0, 0, .1), tile, 0, e)
    for t in range(tiers):
        k = .74 ** t
        W, D, H = w * k, w * .78 * k, 2.5 * (.9 ** t)
        box((W, D, H), (0, 0, z + .45 + H / 2), wall, 0, e)
        n = 5
        for side, L, off in ((0, W, D / 2), (1, D, W / 2)):
            for i in range(n):
                x = (i + .5) / n * L * .92 - L * .46
                for sg in (-1, 1):
                    size = (L * .145, .06, H * .5)
                    at = (x, sg * off, z + .45 + H * .52) if side == 0 else (sg * off, x, z + .45 + H * .52)
                    if (i + side + t) % 5 != 3:
                        box(size if side == 0 else (.06, size[0], size[2]), at, lit, 0, e)
                    for q in (-.25, 0, .25):
                        p = (x + q * L * .145, sg * (off + .04), at[2]) if side == 0 else (sg * (off + .04), x + q * L * .145, at[2])
                        box((.035, .035, H * .5), p, wall, 0, e)
        for sx in (-1, 1):
            for sy in (-1, 1):
                tube((sx * W / 2 * 1.16, sy * D / 2 * 1.16, z + .3), (sx * W / 2 * 1.16, sy * D / 2 * 1.16, z + H + .6), .1, .1, wall, e)
        roof(W, D, 1.7 * k, tile, z + H + .5, e, 1.25 * k + .35, .75 * k, tile)
        z += H + 1.15 * k
    tube((0, 0, z), (0, 0, z + 1.9), .09, .02, tile, e)
    p = Vector(loc) + Vector((0, -w * .9 * scale, 1.4 * scale))
    point(p, light, power * scale * scale)


def bridge(a, b, rise, width, mat, rail, posts=15):
    a, b = Vector(a), Vector(b)
    side = (b - a).cross(Vector((0, 0, 1))).normalized() * width / 2
    at = lambda t: a.lerp(b, t) + Vector((0, 0, rise * math.sin(math.pi * t)))
    k = 40
    V, F = [], []
    for i in range(k + 1):
        p = at(i / k)
        for s, dz in ((-1, 0), (1, 0), (1, -.28), (-1, -.28)):
            V.append(tuple(p + side * s + Vector((0, 0, dz))))
    for i in range(k):
        for j in range(4):
            F.append((i * 4 + j, i * 4 + (j + 1) % 4, i * 4 + 4 + (j + 1) % 4, i * 4 + 4 + j))
    obj('deck', mesh(V, F), mat)
    up = Vector((0, 0, 1))
    for s in (-1, 1):
        for i in range(posts + 1):
            p = at(i / posts) + side * s
            tube(p, p + up * 1.15, .07, .07, rail, sides=8)
        for h in (.55, 1.0):
            for i in range(k):
                tube(at(i / k) + side * s + up * h, at((i + 1) / k) + side * s + up * h, .05, .05, rail, sides=6)


def lantern(loc, scale, stone, lit, color='#ffb060', power=60):
    e = empty(loc, 0, scale)
    tube((0, 0, 0), (0, 0, .25), .42, .36, stone, e, 6)
    tube((0, 0, .25), (0, 0, 1.15), .15, .13, stone, e, 10)
    tube((0, 0, 1.15), (0, 0, 1.3), .2, .4, stone, e, 6)
    tube((0, 0, 1.3), (0, 0, 1.75), .25, .25, lit, e, 6)
    for i in range(6):
        t = i * math.pi / 3
        tube((.27 * math.cos(t), .27 * math.sin(t), 1.3), (.27 * math.cos(t), .27 * math.sin(t), 1.75), .035, .035, stone, e, 5)
    tube((0, 0, 1.75), (0, 0, 2.1), .58, .06, stone, e, 6)
    tube((0, 0, 2.1), (0, 0, 2.28), .07, .02, stone, e, 6)
    point(Vector(loc) + Vector((0, -.5, 1.5)) * scale, color, power * scale * scale, .2)


def windows(wall, lights, density=.45, strength=2.5, sx=1.6, sz=1.9):
    """Building facade with a random pattern of lit windows, from world position."""
    def b(n):
        g = n('ShaderNodeNewGeometry')
        p = n('ShaderNodeSeparateXYZ', {0: g.outputs['Position']})
        nr = n('ShaderNodeSeparateXYZ', {0: g.outputs['Normal']})
        horiz = n.math('ADD', p.outputs[0], p.outputs[1])
        u, v = n.math('DIVIDE', horiz, sx), n.math('DIVIDE', p.outputs[2], sz)
        cell = n('ShaderNodeCombineXYZ', {0: n.math('FLOOR', u), 1: n.math('FLOOR', v), 2: n('ShaderNodeObjectInfo').outputs['Random']})
        rnd = n('ShaderNodeTexWhiteNoise', {'Vector': cell.outputs[0]})
        fu, fv = n.math('FRACT', u), n.math('FRACT', v)
        inside = n.math('MULTIPLY', n.math('LESS_THAN', n.math('ABSOLUTE', n.math('SUBTRACT', fu, .5)), .3),
                        n.math('LESS_THAN', n.math('ABSOLUTE', n.math('SUBTRACT', fv, .5)), .32))
        on = n.math('LESS_THAN', rnd.outputs['Value'], density)
        side = n.math('LESS_THAN', n.math('ABSOLUTE', nr.outputs[2]), .5)
        on = n.math('MULTIPLY', n.math('MULTIPLY', on, inside), side)
        k = n('ShaderNodeSeparateColor', {0: rnd.outputs['Color']})
        c = n.ramp(k.outputs[1], [(i / max(1, len(lights) - 1), x) for i, x in enumerate(lights)], 'CONSTANT' if len(lights) > 2 else 'LINEAR')
        e = n('ShaderNodeEmission', {'Color': c, 'Strength': n.math('MULTIPLY', n.math('ADD', k.outputs[2], .25), strength)}).outputs[0]
        d = n('ShaderNodeBsdfPrincipled', {'Base Color': lin(wall), 'Roughness': .45}).outputs[0]
        return n('ShaderNodeMixShader', {0: on, 1: d, 2: e}).outputs[0]
    return material('windows', b)


def city(y0, y1, n, mat, hmin=10, hmax=60, width=260, centre=0.0, gap=0.0, roofs=None):
    for _ in range(n):
        x = float(R.uniform(-width / 2, width / 2))
        if abs(x) < gap:
            continue
        y = float(R.uniform(y0, y1))
        k = math.exp(-((x - centre) / (width * .25)) ** 2)
        h = float(hmin + (hmax - hmin) * (R.random() ** 2 * .65 + .35 * k * R.random()))
        w, d = float(R.uniform(7, 15)), float(R.uniform(7, 15))
        box((w, d, h), (x, y, h / 2), mat)
        if h > hmax * .55:
            box((w * .6, d * .6, h * .16), (x, y, h * 1.08), mat)
            tube((x, y, h * 1.1), (x, y, h * 1.4), .18, .05, mat, sides=5)
            if roofs:
                box((.5, .5, .5), (x, y, h * 1.4), roofs)


def rain(n, mat, box_=((-12, 12), (-14, 30), (-1, 16)), length=.7, slant=.08, width=.006):
    p = np.c_[[R.uniform(*b, n) for b in box_]].T
    L = length * R.uniform(.6, 1.5, n)
    v = np.stack([p + [-width, 0, 0], p + [width, 0, 0], p + np.c_[slant * L + width, np.zeros(n), L],
                  p + np.c_[slant * L - width, np.zeros(n), L]], 1).reshape(-1, 3)
    m = mesh(v, [(i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 3) for i in range(n)])
    obj('rain', m, mat)


def silk(a, b, seed=1, folds=1.0, rough=.28, metal=.4, lights=()):
    """Draped cloth for the abstract wallpapers."""
    def b_(n):
        g = n('ShaderNodeSeparateXYZ', {0: n('ShaderNodeNewGeometry').outputs['Position']})
        c = n.mix(n.math('ADD', n.math('MULTIPLY', g.outputs[2], .32), .5, True), a, b)
        return n('ShaderNodeBsdfPrincipled', {'Base Color': c, 'Roughness': rough, 'Metallic': metal,
                                               'Sheen Weight': .4, 'Coat Weight': .25}).outputs[0]
    def h(x, y):
        u = x * .55 + y * .8
        w = fbm(x * .11 * folds, y * .11 * folds, seed, 2) * 4.2
        return 1.15 * math.sin(u * .62 * folds + w) + .5 * math.sin(u * 1.35 * folds + w * 1.7 + 1) + .3 * fbm(x * .2, y * .2, seed + 4, 2)
    o = terrain(34, 26, (200, 150), h, material('silk', b_, False), (0, -13, 0))
    m = o.modifiers.new('s', 'SUBSURF')
    m.levels = m.render_levels = 3
    for loc, col, pw, size in lights:
        l = bpy.data.lights.new('a', 'AREA')
        l.color, l.energy, l.size = lin(col)[:3], pw, size
        o = obj('a', l, loc=loc)
        o.rotation_euler = (Vector(loc)).to_track_quat('Z', 'Y').to_euler()


def render(path, size=(2560, 1440), samples=96):
    s = bpy.context.scene
    s.render.resolution_x, s.render.resolution_y = size
    s.render.resolution_percentage = 100
    s.cycles.samples = samples
    s.render.image_settings.file_format = 'JPEG'
    s.render.image_settings.quality = 93
    s.render.filepath = path
    bpy.ops.render.render(write_still=True)
