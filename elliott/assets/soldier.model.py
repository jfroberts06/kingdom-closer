# The hooded soldier: hoodie, hood up, feet apart, hands clasped behind the back (parade rest). Faces +Z, feet at y=0, 1.85 tall. Three levels of detail.
# python assets/soldier.model.py -> assets/soldier.glb with meshes S0 (hero), S1 (mid), S2 (crowd)
import bpy, bmesh, math, os
from mathutils import Vector, noise
bpy.ops.wm.read_factory_settings(use_empty=True); C = bpy.context
def cone(bm, rings, seg=28):
    "lofted superellipse rings: (z, cx, cy, rx, ry, power)"
    vs = []
    for z, cx, cy, rx, ry, pw in rings:
        row = []
        for i in range(seg):
            t = 2 * math.pi * i / seg; c, s = math.cos(t), math.sin(t); row.append(bm.verts.new((cx + rx * math.copysign(abs(c) ** (2 / pw), c), cy + ry * math.copysign(abs(s) ** (2 / pw), s), z)))
        vs.append(row)
    for a, b in zip(vs, vs[1:]):
        for i in range(seg): bm.faces.new((a[i], a[(i + 1) % seg], b[(i + 1) % seg], b[i]))
    bm.faces.new(vs[0][::-1]); bm.faces.new(vs[-1])
def tube(bm, pts, seg=16):
    "pts: (x,y,z,r)"
    vs = []
    for k, p in enumerate(pts):
        a, b = Vector(pts[max(0, k - 1)][:3]), Vector(pts[min(len(pts) - 1, k + 1)][:3]); d = (b - a).normalized(); u = d.cross(Vector((0, 1, 0)) if abs(d.y) < .9 else Vector((1, 0, 0))).normalized(); v = d.cross(u)
        vs.append([bm.verts.new(Vector(p[:3]) + (u * math.cos(2 * math.pi * i / seg) + v * math.sin(2 * math.pi * i / seg)) * p[3]) for i in range(seg)])
    for a, b in zip(vs, vs[1:]):
        for i in range(seg): bm.faces.new((a[i], a[(i + 1) % seg], b[(i + 1) % seg], b[i]))
    bm.faces.new(vs[0][::-1]); bm.faces.new(vs[-1])
def obj(name, build):
    me = bpy.data.meshes.new(name); bm = bmesh.new(); build(bm); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free(); o = bpy.data.objects.new(name, me); C.collection.objects.link(o); return o
# Blender: z up, front = -Y (glTF export turns that into +Z)
def torso(bm): cone(bm, [(.84, 0, 0, .190, .140, 2.4), (.90, 0, 0, .212, .156, 2.4), (.97, 0, -.004, .222, .166, 2.5), (1.06, 0, -.008, .226, .170, 2.5), (1.18, 0, -.014, .240, .174, 2.5), (1.30, 0, -.018, .252, .176, 2.5), (1.39, 0, -.012, .246, .166, 2.4), (1.46, 0, .000, .212, .146, 2.2), (1.51, 0, .008, .168, .124, 2.1), (1.555, 0, .012, .128, .110, 2.1), (1.60, 0, .006, .100, .095, 2)])
def hem(bm): cone(bm, [(.835, 0, 0, .180, .132, 2.4), (.842, 0, 0, .192, .143, 2.4), (.895, 0, 0, .194, .144, 2.4), (.905, 0, 0, .185, .138, 2.4)])
def arm(s): return lambda bm: tube(bm, [(s * .13, .0, 1.405, .080), (s * .205, .002, 1.385, .088), (s * .258, .010, 1.335, .089), (s * .288, .026, 1.255, .083), (s * .306, .052, 1.165, .080), (s * .312, .084, 1.085, .079), (s * .290, .122, 1.020, .078), (s * .222, .160, .975, .070), (s * .140, .186, .945, .058), (s * .078, .196, .925, .044)])
def hands(bm): cone(bm, [(.862, 0, .200, .040, .030, 2), (.885, 0, .202, .068, .040, 2.2), (.920, 0, .202, .078, .042, 2.2), (.950, 0, .200, .052, .036, 2)], 14)
def leg(s): return lambda bm: tube(bm, [(s * .080, .004, .92, .125), (s * .104, .0, .80, .128), (s * .124, -.006, .66, .114), (s * .140, -.010, .50, .097), (s * .150, .002, .37, .093), (s * .158, .008, .24, .086), (s * .163, .006, .155, .080), (s * .165, .004, .12, .066)])
def boot(s):
    def b(bm):
        cx = s * .172; cone(bm, [(0, cx, -.055, .066, .168, 2.8), (.026, cx, -.055, .070, .173, 2.8), (.032, cx, -.052, .063, .164, 2.6), (.070, cx, -.044, .061, .150, 2.4), (.105, cx, -.012, .061, .112, 2.2), (.14, cx, .010, .062, .078, 2.1), (.19, cx, .012, .066, .072, 2)], 20)
    return b
def hood(bm): cone(bm, [(1.44, 0, .030, .190, .130, 2.1), (1.50, 0, .030, .166, .134, 2.1), (1.555, 0, .022, .140, .134, 2.1), (1.61, 0, .010, .126, .140, 2.1), (1.67, 0, .004, .122, .146, 2.1), (1.73, 0, .008, .117, .146, 2.1), (1.785, 0, .024, .098, .128, 2), (1.822, 0, .044, .066, .094, 2), (1.842, 0, .062, .026, .044, 2)], 28)
def drape(bm): cone(bm, [(1.36, 0, .135, .060, .030, 2), (1.40, 0, .140, .110, .045, 2), (1.47, 0, .128, .140, .060, 2), (1.54, 0, .100, .125, .062, 2), (1.60, 0, .080, .095, .050, 2)], 20)
def pocket(bm): cone(bm, [(.955, 0, -.128, .135, .050, 3), (.965, 0, -.132, .150, .052, 3), (1.02, 0, -.134, .150, .052, 3), (1.13, 0, -.140, .092, .046, 3), (1.14, 0, -.138, .084, .040, 3)], 24)
parts = [obj(n, f) for n, f in dict(torso=torso, hem=hem, aL=arm(-1), aR=arm(1), hands=hands, lL=leg(-1), lR=leg(1), bL=boot(-1), bR=boot(1), hood=hood, drape=drape, pocket=pocket).items()]
bpy.ops.object.select_all(action='DESELECT'); [o.select_set(True) for o in parts]; C.view_layer.objects.active = parts[0]; bpy.ops.object.join(); o = C.object; o.name = 'S0'
def mod(o, t, **k):
    m = o.modifiers.new('m', t); [setattr(m, a, b) for a, b in k.items()]; C.view_layer.objects.active = o; bpy.ops.object.modifier_apply(modifier=m.name)
mod(o, 'REMESH', mode='VOXEL', voxel_size=.0085); mod(o, 'SMOOTH', factor=.5, iterations=11)
# hood opening: push the face area in, keep a rolled rim; then cloth folds where fabric bunches (elbows, waist, knees, ankles)
def fold(z): return max(math.exp(-((z - .95) / .07) ** 2), .8 * math.exp(-((z - 1.12) / .09) ** 2), .75 * math.exp(-((z - .30) / .09) ** 2), .5 * math.exp(-((z - .52) / .08) ** 2), .55 * math.exp(-((z - 1.50) / .06) ** 2))
for v in o.data.vertices:
    p = v.co; n = v.normal.copy()
    if p.z > 1.53 and p.y < -.02:
        r = math.hypot(p.x / .078, (p.z - 1.672) / .105)
        if r < 1.0: k = 1 - max(0, (r - .72) / .28) ** 2 if r > .72 else 1; p.y += .105 * k
        elif r < 1.3: p.y -= .012 * math.sin((r - 1) / .3 * math.pi)
    elif .10 < p.z < 1.55 and not (abs(p.x) < .1 and p.y > .19 and p.z < .96):
        q = Vector((p.x * 9, p.y * 9, p.z * 30 + p.x * 22 * (1 if p.x > 0 else -1))); p += n * (noise.noise(q) * .017 * fold(p.z) + noise.noise(Vector((p.x * 7, p.y * 7, p.z * 5))) * .008)
mod(o, 'SMOOTH', factor=.4, iterations=2)
n0 = len(o.data.polygons)
def lod(name, tris):
    c = o.copy(); c.data = o.data.copy(); c.name = name; c.data.name = name; C.collection.objects.link(c); mod(c, 'TRIANGULATE'); mod(c, 'DECIMATE', ratio=min(1, tris / len(c.data.polygons))); [setattr(f, 'use_smooth', True) for f in c.data.polygons]; return c
L = [lod('S0_', 14000), lod('S1', 1500), lod('S2', 260)]; bpy.data.objects.remove(o); L[0].name = 'S0'
bpy.ops.object.select_all(action='DESELECT'); [q.select_set(True) for q in L]
f = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'soldier.glb'); bpy.ops.export_scene.gltf(filepath=f, export_format='GLB', use_selection=True, export_materials='NONE', export_texcoords=False)
print(n0, [(q.name, len(q.data.polygons), [round(x, 3) for x in q.dimensions]) for q in L], os.path.getsize(f))
