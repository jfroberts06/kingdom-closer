# Lone man in a long overcoat, seen from behind, head tipped back toward the scoreboard. Exports assets/s02.glb
import bpy, math, os
from mathutils import Vector, Matrix
bpy.ops.wm.read_factory_settings(use_empty=True)
objs = []
def ell(c, r, rot=(0, 0, 0), seg=32):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg, ring_count=seg // 2, location=c, rotation=rot); o = bpy.context.object; o.scale = r; objs.append(o); return o
def limb(pts, seg=20):  # chain of (pos, radius) as cones + spheres
    for (a, ra), (b, rb) in zip(pts, pts[1:]):
        a, b = Vector(a), Vector(b); d = b - a
        bpy.ops.mesh.primitive_cone_add(vertices=seg, radius1=ra, radius2=rb, depth=d.length, location=(a + b) / 2, rotation=d.to_track_quat('Z', 'Y').to_euler()); objs.append(bpy.context.object)
    for p, r in pts: ell(p, (r, r, r), seg=20)
def loft(rings, n=48):  # (z, halfwidth, halfdepth, yoffset, superellipse exponent)
    V, F = [], []
    for z, w, d, y, e in rings:
        for i in range(n):
            a = 2 * math.pi * i / n; c, s = math.cos(a), math.sin(a)
            fold = 1 + (.035 * math.sin(a * 7 + 1.1) + .02 * math.sin(a * 11)) * max(0, (1.0 - z) / .55) # coat folds toward the hem
            V.append((w * fold * math.copysign(abs(c) ** e, c), y + d * fold * math.copysign(abs(s) ** e, s), z))
    for k in range(len(rings) - 1):
        for i in range(n): j = (i + 1) % n; F.append((k * n + i, k * n + j, (k + 1) * n + j, (k + 1) * n + i))
    F.append(tuple(reversed(range(n)))); F.append(tuple((len(rings) - 1) * n + i for i in range(n)))
    m = bpy.data.meshes.new('loft'); m.from_pydata(V, [], F); o = bpy.data.objects.new('loft', m); bpy.context.collection.objects.link(o); objs.append(o); return o
# +y = toward the wall (his front), -y = his back (camera side)
for s, ty in ((-1, .03), (1, -.03)):
    limb([((s * .095, 0, .92), .092), ((s * .12, ty * .5 + .01, .50), .068), ((s * .142, ty, .10), .052)])
    ell((s * .150, ty + .045, .045), (.050, .135, .045), (0, 0, -s * .16)); ell((s * .146, ty - .035, .05), (.045, .06, .05))
loft([(.46, .222, .165, -.012, .85), (.62, .212, .158, -.008, .85), (.85, .192, .142, 0, .82), (1.06, .170, .122, .004, .8), (1.18, .176, .124, .006, .78), (1.32, .200, .132, .002, .76), (1.42, .212, .122, -.004, .76), (1.475, .190, .098, -.008, .8), (1.515, .120, .078, -.010, .9), (1.555, .072, .066, -.008, 1)])
for s in (-1, 1):
    limb([((s * .196, -.004, 1.425), .070), ((s * .252, -.012, 1.17), .056), ((s * .262, .028, .93), .046)]); ell((s * .264, .036, .855), (.030, .040, .062))
limb([((0, -.010, 1.50), .060), ((0, -.004, 1.62), .054)])
ell((0, -.004, 1.725), (.078, .098, .112), (math.radians(13), 0, 0)); ell((0, .02, 1.665), (.060, .072, .07), (math.radians(13), 0, 0))
for s in (-1, 1): ell((s * .079, .004, 1.712), (.011, .020, .032))
loft([(1.50, .098, .092, -.012, .9), (1.565, .080, .080, -.012, .95), (1.585, .074, .074, -.010, 1)])  # turned-up collar
bpy.ops.object.select_all(action='DESELECT')
for o in objs: o.select_set(True)
bpy.context.view_layer.objects.active = objs[0]; bpy.ops.object.transform_apply(location=True, rotation=True, scale=True); bpy.ops.object.join(); o = bpy.context.object
r = o.modifiers.new('r', 'REMESH'); r.mode = 'VOXEL'; r.voxel_size = .0085
bpy.ops.object.modifier_apply(modifier='r')
# back vent of the coat
bpy.ops.mesh.primitive_cone_add(vertices=4, radius1=.034, radius2=.0, depth=.42, location=(0, -.15, .66), rotation=(0, 0, math.pi / 4)); c = bpy.context.object; c.scale = (1, 3, 1); bpy.context.view_layer.objects.active = o
b = o.modifiers.new('b', 'BOOLEAN'); b.object = c; b.operation = 'DIFFERENCE'; b.solver = 'EXACT'; bpy.ops.object.modifier_apply(modifier='b'); bpy.data.objects.remove(c)
s = o.modifiers.new('s', 'SMOOTH'); s.factor = .5; s.iterations = 4; bpy.ops.object.modifier_apply(modifier='s')
d = o.modifiers.new('d', 'DECIMATE'); d.ratio = min(1, 9000 / max(1, len(o.data.polygons) * 2)); bpy.ops.object.modifier_apply(modifier='d')
for p in o.data.polygons: p.use_smooth = True
o.name = 'man'; print('polys', len(o.data.polygons), 'dims', o.dimensions[:])
bpy.ops.object.select_all(action='DESELECT'); o.select_set(True)
bpy.ops.export_scene.gltf(filepath=os.path.join(os.path.dirname(os.path.abspath(__file__)), 's02.glb'), export_format='GLB', use_selection=True, export_materials='NONE')
