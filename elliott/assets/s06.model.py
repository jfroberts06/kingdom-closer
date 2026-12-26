# Models for s06 THE FORGE: anvil, hammer head with a copper + orange enamel star let into its cheek, hammer handle. Run with the Blender python module; writes assets/s06.glb
import bpy, bmesh, math, os
import numpy as np
from mathutils import Vector, noise
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 's06.glb')
bpy.ops.wm.read_factory_settings(use_empty=True)
C = bpy.context

def obj(name, bm):
    me = bpy.data.meshes.new(name); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new(name, me); C.scene.collection.objects.link(o); return o
def box(x0, x1, y0, y1, z0, z1):
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts: v.co = Vector(((x0+x1)/2 + v.co.x*(x1-x0), (y0+y1)/2 + v.co.y*(y1-y0), (z0+z1)/2 + v.co.z*(z1-z0)))
    return obj('b', bm)
def loft(rings, cap=True):
    bm = bmesh.new(); R = [[bm.verts.new(p) for p in r] for r in rings]; n = len(rings[0])
    for a, b in zip(R, R[1:]):
        for i in range(n): bm.faces.new((a[i], a[(i+1) % n], b[(i+1) % n], b[i]))
    if cap: bm.faces.new(R[0]); bm.faces.new(list(reversed(R[-1])))
    return obj('l', bm)
def rrect(hx, hy, z, cx=0, cy=0, p=9, n=48):   # superellipse ring in XY
    out = []
    for i in range(n):
        a = 2*math.pi*i/n; c, s = math.cos(a), math.sin(a)
        r = (abs(c)**p + abs(s)**p)**(-1/p); out.append((cx + hx*r*c, cy + hy*r*s, z))
    return out
def apply(o, mods):
    C.view_layer.objects.active = o
    for typ, kw in mods:
        m = o.modifiers.new(typ, typ)
        for k, v in kw.items(): setattr(m, k, v)
    dg = C.evaluated_depsgraph_get(); me = bpy.data.meshes.new_from_object(o.evaluated_get(dg)); o.modifiers.clear(); o.data = me; return o
def boolean(o, cut, op='DIFFERENCE'):
    apply(o, [('BOOLEAN', dict(operation=op, object=cut, solver='EXACT'))]); bpy.data.objects.remove(cut); return o
def fbm(p, o=4):
    return noise.fractal(p, 1.0, 2.0, o)

def finish(o, voxel, smooth, bump, dents, target, seed, flat=None):
    """voxel remesh, soften, dent, store edge wear in vertex colour, decimate"""
    apply(o, [('REMESH', dict(mode='VOXEL', voxel_size=voxel))])
    me = o.data; n = len(me.vertices); co = np.empty(n*3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
    ed = np.empty(len(me.edges)*2, np.int32); me.edges.foreach_get('vertices', ed); ed = ed.reshape(-1, 2)
    deg = np.zeros(n); np.add.at(deg, ed[:, 0], 1); np.add.at(deg, ed[:, 1], 1)
    def lap(a):
        s = np.zeros_like(a); np.add.at(s, ed[:, 0], a[ed[:, 1]]); np.add.at(s, ed[:, 1], a[ed[:, 0]]); return s/deg[:, None]
    for _ in range(smooth): co = co*.45 + lap(co)*.55
    me.vertices.foreach_set('co', co.astype(np.float32).ravel()); me.update()
    nr = np.array([v.normal[:] for v in me.vertices])
    sm = co.copy()
    for _ in range(14): sm = sm*.3 + lap(sm)*.7
    conv = np.einsum('ij,ij->i', co - sm, nr)          # >0 on convex edges
    S = Vector((seed*3.1, seed*1.7, seed*.9)); d = np.zeros(n)
    for i in range(n):
        p = Vector(co[i]); e = min(1.0, max(0.0, conv[i]/voxel*1.6))
        k = fbm(p*1.1 + S, 3)*bump + fbm(p*5 + S, 3)*bump*.35
        chip = max(0.0, fbm(p*2.6 + S*2, 3) - .12)
        f = 1.0 if flat is None else flat(p)
        d[i] = k*f - chip*e*dents
    co = co + nr*d[:, None]
    me.vertices.foreach_set('co', co.astype(np.float32).ravel()); me.update()
    wear = np.clip(conv/voxel*1.5, 0, 1); cav = np.clip(-conv/voxel*1.5, 0, 1)
    att = me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT'); buf = np.ones(n*4, np.float32); buf[0::4] = wear; buf[1::4] = cav; buf[2::4] = 0
    att.data.foreach_set('color', buf)
    ratio = min(1, target/(2*len(me.polygons))); apply(o, [('DECIMATE', dict(ratio=ratio))])
    for p in o.data.polygons: p.use_smooth = True
    print(o.name, 'tris', sum(len(p.vertices)-2 for p in o.data.polygons)); return o

# ---------------- anvil: face top is z=0, long axis x, horn toward -x ----------------
W = .92
parts = []
parts.append(loft([rrect(2.62, W, z, 1.05, 0, 26, 64) for z in (-.62, 0)]))                                  # steel face and heel
parts.append(loft([rrect(2.5, W*.93, -1.0, 1.0, 0, 18, 64), rrect(2.6, W*.98, -.6, 1.05, 0, 22, 64)]))
parts.append(loft([rrect(.75, .8, z, -1.9, 0, 16, 48) for z in (-1.0, -.2)]))                                 # table / step
wz = np.linspace(-.8, -3.2, 14)
parts.append(loft([rrect(1.12 + .62*(abs(u-.5)*2)**2.6*(1.0 if u < .5 else 1.25), .52 + .4*(abs(u-.5)*2)**2.2*(1 if u < .5 else 1.35), z, .55, 0, 7, 48) for z, u in zip(wz, np.linspace(0, 1, 14))]))
parts.append(loft([rrect(2.45, 1.12, z, .55, 0, 9, 48) for z in (-3.7, -3.1)]))
horn = []
for u in np.linspace(0, 1, 26):                                                                              # horn
    x = -1.9 - 3.1*u; r = .80*(1-u**1.75)**.62 + .015; top = -.24 + .10*u*u; ring = []
    for i in range(40):
        a = 2*math.pi*i/40; ring.append((x, r*math.cos(a), top - r*.82 + r*.82*math.sin(a)))
    horn.append(ring)
parts.append(loft(horn))
bpy.ops.object.select_all(action='DESELECT')
for p in parts: p.select_set(True)
C.view_layer.objects.active = parts[0]; bpy.ops.object.join(); anvil = C.view_layer.objects.active; anvil.name = 'anvil'
apply(anvil, [('REMESH', dict(mode='VOXEL', voxel_size=.05))])
anvil = boolean(anvil, box(2.55, 2.97, -.21, .21, -1.4, .3)); 
bm = bmesh.new(); bmesh.ops.create_cone(bm, cap_ends=True, segments=24, radius1=.11, radius2=.11, depth=2); 
for v in bm.verts: v.co += Vector((3.32, .42, -.5))
anvil = boolean(anvil, obj('c', bm))
finish(anvil, .042, 1, .016, .075, 40000, 1, flat=lambda p: .35 if p.z > -.03 else 1.0)

# ---------------- hammer head: striking face is z=0, head up +z, eye along x ----------------
prof = [(0, .40, 4.5), (.05, .455, 5), (.16, .475, 6), (.52, .475, 6), (.62, .435, 9), (.70, .43, 10), (1.42, .43, 10), (1.50, .435, 9), (1.60, .46, 7)]
rings = [rrect(w, w, z, 0, 0, p, 48) for z, w, p in prof]
for u in np.linspace(0, 1, 9)[1:]:                                                                            # cross peen
    rings.append(rrect(.46*(1-.10*u), .46*(1-u**1.15*.80), 1.60 + .72*u, 0, 0, 7, 48))
rings.append(rrect(.37, .05, 2.35, 0, 0, 6, 48))
head = loft(rings); head.name = 'head'
cut = loft([rrect(.17, .30, z, 0, 0, 2.4, 32) for z in (-1, 1)])
cut.matrix_world = __import__('mathutils').Matrix.Translation((0, 0, 1.06)) @ __import__('mathutils').Matrix.Rotation(math.pi/2, 4, 'Y')
# recess that holds the star, on the cheek facing +y (glTF -z)
SC = 1.035                                                                                                   # star centre height on the head
def star(R, y0, y1, peak=None, k=.382):
    """five-point star prism (point up +z) between y0 and y1; peak: faceted front rising to y=peak at the centre"""
    bm = bmesh.new(); P = [(-R*(k if i % 2 else 1)*math.sin(i*math.pi/5), SC + R*(k if i % 2 else 1)*math.cos(i*math.pi/5)) for i in range(10)]
    A = [bm.verts.new((x, y0, z)) for x, z in P]; B = [bm.verts.new((x, y1, z)) for x, z in P]; ca = bm.verts.new((0, y0, SC)); cb = bm.verts.new((0, peak or y1, SC))
    for i in range(10):
        j = (i+1) % 10; bm.faces.new((A[i], A[j], B[j], B[i])); bm.faces.new((B[i], B[j], cb)); bm.faces.new((A[j], A[i], ca))
    return obj('star', bm)
head = boolean(head, star(.352, .388, .60))
C.view_layer.update(); head = boolean(head, cut)
finish(head, .0155, 2, .0022, .016, 24000, 4, flat=lambda p: .5)
# copper border, then the orange enamel star it holds (its colour is set in the shot)
inlay = boolean(star(.336, .34, .452), star(.232, .20, .60)); inlay.name = 'inlay'
apply(inlay, [('BEVEL', dict(width=.012, segments=2, limit_method='ANGLE'))])
finish(inlay, .0062, 3, .0034, .010, 7000, 7)
enamel = star(.238, .34, .430, .492); enamel.name = 'enamel'
finish(enamel, .0058, 2, .0014, .008, 5000, 11)

# ---------------- handle along +x, through the eye ----------------
rings = []
for u in np.linspace(0, 1, 70):
    x = -.62 + 9.6*u; s = min(1, max(0, (x-.42)/.5)); belly = 1 + .12*math.sin(max(0, x-1)*.55)
    hy, hz = (.150 + .02*s)*belly, (.275 - .03*s)*belly
    if x < -.55: hy *= .93; hz *= .95
    rings.append([(x, hy*q[0], 1.06 + hz*q[1]) for q in rrect(1, 1, 0, 0, 0, 2.5, 28)])
handle = loft(rings); handle.name = 'handle'
for p in handle.data.polygons: p.use_smooth = True
bpy.ops.object.select_all(action='SELECT')
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_materials='NONE', export_vertex_color='ACTIVE', export_all_vertex_colors=True, export_yup=True, export_apply=True)
print('bytes', os.path.getsize(OUT))
