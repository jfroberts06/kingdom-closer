# s12 title: every letter is a bevelled, rimmed, recessed casting, plus a clean Voronoi fracture of the same casting.
# Output assets/s12.bin: uint32 header length, JSON header, then int16 (value * scale) / uint32 arrays. Word units: cap height 1, baseline 0, centred x.
# run: venv/bin/python assets/s12.model.py
import bpy, bmesh, json, math, os, random, struct
import numpy as np
from mathutils import Vector
HERE = os.path.dirname(os.path.abspath(__file__))
font = bpy.data.fonts.load(os.path.join(HERE, 'Anton-Regular.ttf'))
WORDS = [  # text, depth, bevel, rim, step, recess, gap, shards per letter
    dict(id='build', text='BUILD YOUR', D=.44, c=.022, r=.014, s=.010, dp=.015, gap=.17, n=11, space=.46),
    dict(id='kingdom', text='KINGDOM', D=.40, c=.022, r=.014, s=.010, dp=.015, gap=.075, n=26, space=.3),
    dict(id='business', text='BUSINESS', D=.40, c=.022, r=.014, s=.010, dp=.015, gap=.085, n=18, space=.3)]
SDF = 288  # texels per cap height of the distance field that chisels the faces

def outline(ch):
    """2D filled glyph: triangles + boundary loops (solid on the left)."""
    cu = bpy.data.curves.new('g', 'FONT'); cu.body = ch; cu.font = font; cu.size = 1; cu.resolution_u = 5; cu.fill_mode = 'FRONT'
    ob = bpy.data.objects.new('g', cu); bpy.context.collection.objects.link(ob); bpy.context.view_layer.update()
    me = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh(); bm = bmesh.new(); bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=.0015); bmesh.ops.triangulate(bm, faces=bm.faces); bm.normal_update()
    for f in bm.faces:
        if f.normal.z < 0: f.normal_flip()
    bm.verts.index_update(); P = [(v.co.x, v.co.y) for v in bm.verts]; T = [[v.index for v in f.verts] for f in bm.faces]; nx = {}
    for e in bm.edges:
        if len(e.link_faces) == 1:
            l = next(l for l in e.link_loops); nx[l.vert.index] = l.link_loop_next.vert.index
    loops = []; left = dict(nx)
    while left:
        a = next(iter(left)); L = []
        while a in left: L.append(a); a = left.pop(a)
        loops.append(L)
    bm.free(); bpy.data.objects.remove(ob); return P, T, loops

CAP = None
def letter(ch, w):
    """returns list of (tri positions, tri normals, rim mask)"""
    global CAP
    P, T, loops = outline(ch)
    if CAP is None: Q = outline('I')[0]; CAP = max(p[1] for p in Q) - min(p[1] for p in Q)
    P = [(x / CAP, y / CAP) for x, y in P]; D, c, r, s, dp = (w[k] for k in ('D', 'c', 'r', 's', 'dp')); off = {}; EN = {}
    for L in loops:
        n = len(L); en = []
        for i in range(n):
            a, b = P[L[i]], P[L[(i + 1) % n]]; d = Vector((b[0] - a[0], b[1] - a[1])).normalized(); en.append(Vector((d.y, -d.x)))  # outward
        for i in range(n):
            p, q = en[i - 1], en[i]; m = p + q; m = m.normalized() if m.length > 1e-4 else q; k = min(1 / max(.3, m.dot(q)), 1.9); off[L[i]] = m * k
            soft = p.dot(q) > .80; EN[L[i]] = (m, m) if soft else (p, q)  # (normal for incoming edge, normal for outgoing edge)
    # profile: inset, z, normal out/z at start, at end, rim mask
    h = D / 2; prof = []; seg = 3
    B = [(c * (1 - math.cos(a)), -h + c * (1 - math.sin(a)), (math.cos(a), -math.sin(a))) for a in (math.pi / 2, math.pi / 4, 0)]
    F = [(c * (1 - math.cos(a)), h - c * (1 - math.sin(a)), (math.cos(a), math.sin(a))) for a in [math.pi / 2 * i / seg for i in range(seg + 1)]]
    for a, b in zip(B, B[1:]): prof.append((a, b, .8))
    prof.append(((B[-1][0], B[-1][1], (1, 0)), (F[0][0], F[0][1], (1, 0)), 0))
    for a, b in zip(F, F[1:]): prof.append((a, b, 1))
    if r: prof.append(((c, h, (0, 1)), (c + r, h, (0, 1)), 1));
    if r: l = math.hypot(dp, s); prof.append(((c + r, h, (-dp / l, s / l)), (c + r + s, h - dp, (-dp / l, s / l)), .6))
    V = lambda i, d, z: Vector((P[i][0] - off[i].x * d, P[i][1] - off[i].y * d, z)); N = lambda n2, k: Vector((n2.x * k[0], n2.y * k[0], k[1])).normalized(); tris = []
    for L in loops:
        n = len(L)
        for i in range(n):
            a, b = L[i], L[(i + 1) % n]; na, nb = EN[a][1], EN[b][0]
            for (d0, z0, n0), (d1, z1, n1), m in prof:
                q = [V(a, d0, z0), V(b, d0, z0), V(b, d1, z1), V(a, d1, z1)]; k = [N(na, n0), N(nb, n0), N(nb, n1), N(na, n1)]
                tris.append(([q[0], q[1], q[2]], [k[0], k[1], k[2]], m)); tris.append(([q[0], q[2], q[3]], [k[0], k[2], k[3]], m))
    zf, zb = Vector((0, 0, 1)), Vector((0, 0, -1))
    for t in T: tris.append(([V(i, c + r + s, h - dp) for i in t], [zf] * 3, 0)); tris.append(([V(i, c, -h) for i in reversed(t)], [zb] * 3, .5))
    return tris

def field(ch, ox, grid, W):
    """distance to the outline and the direction away from it, written where this glyph is the nearest"""
    P, T, loops = outline(ch); P = np.array(P, 'f8') / CAP; P[:, 0] += ox; a = np.concatenate([P[l] for l in loops]); b = np.concatenate([P[l[1:] + l[:1]] for l in loops]); d = b - a; q = (d * d).sum(1) + 1e-12; nrm = np.stack([-d[:, 1], d[:, 0]], 1) / np.sqrt(q)[:, None]; pv = []; nx = []; o = 0
    for l in loops: m = len(l); pv += [o + (i - 1) % m for i in range(m)]; nx += [o + (i + 1) % m for i in range(m)]; o += m
    pv = np.array(pv); nx = np.array(nx)
    h, w = grid.shape[:2]; i0 = max(0, int((P[:, 0].min() - .03 + W / 2 + PAD) * SDF)); i1 = min(w, int((P[:, 0].max() + .03 + W / 2 + PAD) * SDF) + 1); X, Y = np.meshgrid((np.arange(i0, i1) + .5) / SDF - PAD - W / 2, (np.arange(h) + .5) / SDF - PAD)
    for r in range(h):
        p = np.stack([X[r], Y[r]], 1)[:, None]; u = np.clip(((p - a) * d).sum(2) / q, 0, 1); v = p - a - d * u[..., None]; D = np.sqrt((v * v).sum(2)); k = D.argmin(1); n = np.arange(len(k)); m = np.maximum(D[n, k], 1e-7); w2 = v[n, k]; g = w2 / m[:, None]; uk = u[n, k]
        e = np.where(uk <= 0, pv[k], np.where(uk >= 1, nx[k], k)); n1, n2 = nrm[k], nrm[e]; s1, s2 = (g * n1).sum(1), (g * n2).sum(1); mit = (e != k) & ((n1 * n2).sum(1) < .85) & (s1 > 0) & (s2 > 0)  # inner corners: extend the two flat facets to a crease instead of a cone
        best = np.where((s1 > s2)[:, None], n1, n2); m = np.where(mit, m * np.maximum(s1, s2), m); g = np.where(mit[:, None], best, g); grid[r, i0:i1, 0] = m; grid[r, i0:i1, 1:] = g
PAD = .04

def fracture(tris, n, seed):
    R = random.Random(seed); xs = [p.x for t in tris for p in t[0]]; ys = [p.y for t in tris for p in t[0]]; x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    base = bmesh.new(); vm = {}; u1 = base.loops.layers.uv.new('a'); u2 = base.loops.layers.uv.new('b')
    def vert(p):
        k = (round(p.x * 5e4), round(p.y * 5e4), round(p.z * 5e4))
        if k not in vm: vm[k] = base.verts.new(p)
        return vm[k]
    for q, k, m in tris:
        vs = [vert(p) for p in q]
        if len(set(vs)) < 3: continue
        try: f = base.faces.new(vs)
        except ValueError: continue
        for l, a in zip(f.loops, k): l[u1].uv = (a.x, a.y); l[u2].uv = (a.z, m)
    sites = []; best = None
    for _ in range(400):  # blue-noise sites inside the box
        p = Vector((R.uniform(x0, x1), R.uniform(y0, y1), R.uniform(-.16, .16)))
        if all((p.xy - q.xy).length > .62 * math.sqrt((x1 - x0) * (y1 - y0) / n) for q in sites): sites.append(p)
        if len(sites) >= n: break
    out = []
    for i, s in enumerate(sites):
        bm = base.copy(); a1 = bm.loops.layers.uv['a']; a2 = bm.loops.layers.uv['b']
        for j, o in enumerate(sites):
            if i == j or not bm.faces: continue
            nn = (o - s).normalized(); g = bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], dist=1e-5, plane_co=(o + s) / 2, plane_no=nn, clear_outer=True)
            ce = [e for e in g['geom_cut'] if isinstance(e, bmesh.types.BMEdge) and e.is_valid and len(e.link_faces) == 1]
            if len(ce) < 3: continue
            r = bmesh.ops.triangle_fill(bm, edges=ce, use_beauty=True, use_dissolve=False, normal=nn)
            for f in r['geom']:
                if isinstance(f, bmesh.types.BMFace):
                    f.material_index = 1; f.normal_update()
                    if f.normal.dot(nn) < 0: f.normal_flip()
        if bm.faces:
            bmesh.ops.triangulate(bm, faces=bm.faces); bm.normal_update(); P = []; N = []; M = []; C = []; EDG = []
            for f in bm.faces:
                if f.calc_area() < 1e-8: continue
                cut = f.material_index == 1
                for l in f.loops:
                    P.append(l.vert.co[:]); C.append(1. if cut else 0.)
                    if cut: N.append(f.normal[:]); M.append(0.)
                    else: v = Vector((*l[a1].uv, l[a2].uv.x)); v = v.normalized() if v.length > .01 else f.normal; N.append(v[:]); M.append(l[a2].uv.y)
            for e in bm.edges:  # surface seams of the finished shard
                fs = e.link_faces
                if len(fs) == 2 and fs[0].material_index != fs[1].material_index and e.calc_length() > 1e-4:
                    f, g = (fs[0], fs[1]) if fs[0].material_index == 0 else (fs[1], fs[0])
                    if f.normal.z > -.5: d = (e.verts[1].co - e.verts[0].co).normalized().cross(f.normal).normalized(); EDG.append((e.verts[0].co.copy(), e.verts[1].co.copy(), d, f.normal.copy()))
            if P: out.append((np.array(P, 'f4'), np.array(N, 'f4'), np.array(M, 'f4'), np.array(C, 'f4'), EDG))
        bm.free()
    base.free(); return out

arrays = []; pos = 0
def put(a):
    global pos
    k = 0
    if a.dtype != np.uint32: k = float(2 ** math.floor(math.log2(32000 / max(1, float(np.abs(a).max()))))); a = np.round(a * k).astype(np.int16)
    b = np.ascontiguousarray(a).tobytes(); b += bytes(-len(b) % 4); arrays.append(b); r = [pos, int(a.size), k]; pos += len(b); return r
def weld(cols):
    A = np.concatenate([c.reshape(len(c), -1) for c in cols], 1).astype('f4'); _, i, inv = np.unique(np.round(A, 4), axis=0, return_index=True, return_inverse=True); sizes = np.cumsum([c.reshape(len(c), -1).shape[1] for c in cols])[:-1]
    return [x.astype('f4') for x in np.split(A[i], sizes, 1)], inv.reshape(-1).astype(np.uint32)
head = {}
for wi, w in enumerate(WORDS):
    x = 0; L = []; S = []; E = []; sid = 0
    placed = []
    for li, ch in enumerate(w['text']):
        if ch == ' ': x += w['space'] - w['gap']; continue
        tr = letter(ch, w); a = min(p.x for t in tr for p in t[0]); b = max(p.x for t in tr for p in t[0]); placed.append((tr, x - a, li, ch)); x += b - a + w['gap']
    W = x - w['gap']
    gw, gh = math.ceil((W + PAD * 2) * SDF), math.ceil((1 + PAD * 2 + .03) * SDF); grid = np.zeros((gh, gw, 3), 'f4')
    for tr, ox, li, ch in placed:
        field(ch, ox - W / 2, grid, W)
        o = np.array([ox - W / 2, 0, 0], 'f4'); P = np.array([p[:] for t in tr for p in t[0]], 'f4') + o; N = np.array([p[:] for t in tr for p in t[1]], 'f4'); M = np.repeat(np.array([t[2] for t in tr], 'f4'), 3); L.append((P, N, M))
        for P, N, M, C, ed in fracture(tr, w['n'] - (3 if tr and max(p.x for t in tr for p in t[0]) - min(p.x for t in tr for p in t[0]) < .3 else 0), wi * 100 + li + 5):
            P = P + o; c = P.mean(0); n = len(P); S.append((P, N, M, C, np.repeat(c[None], n, 0), np.full(n, sid, 'f4'))); sid += 1
            for p, q, d, nn in ed: E.append((np.array(p[:]) + o + np.array(nn) * .004, np.array(q[:]) + o + np.array(nn) * .004, np.array(d[:]), sid, np.array(nn[:])))
    (p, n, m), ix = weld([np.concatenate([l[k] for l in L]) for k in range(3)])
    (sp, sn, sm, sc, sg, si), sx = weld([np.concatenate([l[k] for l in S]) for k in range(6)])
    ep = []; ed = []; es = []; ex = []; eN = []
    for k, (a, b, d, s, nn) in enumerate(E): eN += [nn] * 4; ep += [a, b, b, a]; ed += [d, d, d, d]; es += [(-1, s), (-1, s), (1, s), (1, s)]; ex += [k * 4, k * 4 + 1, k * 4 + 2, k * 4, k * 4 + 2, k * 4 + 3]
    head[w['id']] = dict(sdf=dict(f=put(grid.reshape(-1))), sw=gw, sh=gh, res=SDF, pad=PAD, width=W, depth=w['D'], shards=sid, solid=dict(p=put(p), n=put(n), m=put(m), i=put(ix)), frac=dict(p=put(sp), n=put(sn), m=put(sm), c=put(sc), g=put(sg), s=put(si), i=put(sx)),
        seam=dict(p=put(np.array(ep, 'f4')), d=put(np.array(ed, 'f4')), s=put(np.array(es, 'f4')), n=put(np.array(eN, 'f4')), i=put(np.array(ex, np.uint32))))
    print(w['id'], 'width', round(W, 3), 'solid tris', len(ix) // 3, 'shards', sid, 'shard tris', len(sx) // 3, 'seams', len(E))
j = json.dumps(head).encode(); j += b' ' * (-len(j) % 4)
open(os.path.join(HERE, 's12.bin'), 'wb').write(struct.pack('<I', len(j)) + j + b''.join(arrays)); print('bytes', pos)
