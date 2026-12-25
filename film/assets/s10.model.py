# Models one quarter of the crown (cross at 0 deg, fleur-de-lis at 45 deg, band, scrollwork) as smooth swept / lofted / lathed
# patches in flat (u = arc, v = height, w = outward) space, bends it round the head, bakes ray-traced AO to vertex colour, writes GLB.
import numpy as np, json, struct, sys, os
from numpy import sin, cos, pi, sqrt, exp
from scipy.interpolate import CubicSpline
Q = pi / 4; H = .37
def bend(G):
    G = np.asarray(G, float); u, v, w = G[..., 0], G[..., 1], G[..., 2]; k = np.maximum(v - H, 0)
    rho = 1 + .05 * v + .02 * k + .17 * k * k; sl = .05 + (k > 0) * (.02 + .34 * k); c = 1 / sqrt(1 + sl * sl); r = rho + w * c
    return np.stack([r * sin(u), v - w * sl * c, r * cos(u)], -1)
parts = {'gold': [], 'ground': []}
def patch(G, ref, m='gold', wrap=False, uv=None):
    """grid of uvw points -> smooth shaded patch. ref: uvw points 'inside' the surface (orientation) broadcastable to G"""
    G = np.asarray(G, float); P = bend(G); A = np.concatenate([P[:, -2:-1], P, P[:, 1:2]], 1) if wrap else P
    dv = np.gradient(A, axis=1); dv = dv[:, 1:-1] if wrap else dv; du = np.gradient(P, axis=0); N = np.cross(du, dv); L = np.linalg.norm(N, axis=-1, keepdims=True)
    bad = L[..., 0] < 1e-9; N = N / np.maximum(L, 1e-12)
    if bad.any():
        for i, j in zip(*np.where(bad)):
            i2 = i + 1 if i == 0 else i - 1 if i == P.shape[0] - 1 else i; q = N[i2] if i2 != i else N[i]; s = q.sum(0) if np.linalg.norm(P[i] - P[i, :1], axis=-1).max() < 1e-6 else q[j]; N[i, j] = s / max(np.linalg.norm(s), 1e-9)
    R = bend(np.broadcast_to(ref, G.shape)); n, k = P.shape[:2]; idx = np.arange(n * k).reshape(n, k); a, b, c, d = idx[:-1, :-1].ravel(), idx[1:, :-1].ravel(), idx[1:, 1:].ravel(), idx[:-1, 1:].ravel(); T = np.concatenate([np.stack([a, b, c], 1), np.stack([a, c, d], 1)])
    if ((P - R) * N).sum() < 0: N = -N; T = T[:, ::-1]
    V = P.reshape(-1, 3); e = V[T]; ar = np.linalg.norm(np.cross(e[:, 1] - e[:, 0], e[:, 2] - e[:, 0]), axis=1); parts[m].append((V, N.reshape(-1, 3), G[..., :2].reshape(-1, 2), T[ar > 1e-10]))
def curve(pts, n):
    pts = np.asarray(pts, float); d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))]; return CubicSpline(d / d[-1], pts)(np.linspace(0, 1, n))
SEC = {'round': lambda x: sqrt(np.maximum(0, 1 - x * x)),
       'leaf': lambda x: sqrt(np.maximum(0, 1 - x * x)) * (.72 + .42 * exp(-(x / .16) ** 2) - .22 * exp(-((np.abs(x) - .5) / .16) ** 2) + .1 * exp(-((np.abs(x) - .82) / .12) ** 2))}
def stroke(pts, a, b, w=0., sec='round', n=26, m=9, closed=False, back=.55, mat='gold', mir=()):
    """ribbon-tube along a 2D (or uvw) centre line. a(s) half width, b(s) relief height. mir: list of functions u,v->u,v to also emit"""
    C = curve(pts, n) if len(pts) < n else np.asarray(pts, float); n = len(C); s = np.linspace(0, 1, n); C = np.c_[C, np.zeros(n)] if C.shape[1] == 2 else C.copy(); C[:, 2] += w(s) if callable(w) else w
    a = a(s) if callable(a) else np.full(n, a); b = b(s) if callable(b) else np.full(n, b); T = np.gradient(C[:, :2], axis=0); T /= np.linalg.norm(T, axis=1, keepdims=True) + 1e-9; L = np.c_[-T[:, 1], T[:, 0]]
    ph = np.linspace(0, 2 * pi, 2 * m - 1) if closed else np.linspace(0, pi, m); x = -cos(ph); o = np.where(sin(ph) >= -1e-9, SEC[sec](x), -back * sqrt(np.maximum(0, 1 - x * x)))
    G = np.zeros((n, len(ph), 3)); G[..., :2] = C[:, None, :2] + L[:, None] * (a[:, None] * x)[..., None]; G[..., 2] = C[:, 2:3] + b[:, None] * o
    for f in (lambda q: q, *mir):
        g = f(G.copy()); c = f(np.repeat(C[:, None], len(ph), 1)); c[..., 2] -= 0 if closed else .02; patch(g, c, mat, closed)
def tube(pts, r, ref, n=12, m=8):
    C = curve(pts, n); s = np.linspace(0, 1, n); r = r(s) if callable(r) else np.full(n, r); T = np.gradient(C, axis=0); T /= np.linalg.norm(T, axis=1, keepdims=True); A = np.cross(T, ref); A /= np.linalg.norm(A, axis=1, keepdims=True); B = np.cross(T, A); p = np.linspace(0, 2 * pi, m + 1)
    patch(C[:, None] + r[:, None, None] * (A[:, None] * cos(p)[None, :, None] + B[:, None] * sin(p)[None, :, None]), C[:, None], wrap=True)
def lathe(c, prof, n=32, ell=(1, 1), axis=(0, 0, 1), up=(0, 1, 0), pw=0, mat='gold'):
    """profile [(radius, height)] round `axis` at c. sharp creases: pass several profiles. ell adds to radius per axis -> (r+ell)"""
    ax = np.array(axis, float); ax /= np.linalg.norm(ax); U = np.cross(up, ax); U /= np.linalg.norm(U); V = np.cross(ax, U); p = np.linspace(0, 2 * pi, n + 1); pr = np.asarray(prof, float)
    G = np.array(c, float) + pr[:, 1, None, None] * ax + (pr[:, 0, None] * ell[0] + pw * (ell[0] - ell[1]) * 0)[..., None] * cos(p)[None, :, None] * U + (pr[:, 0, None] * ell[1])[..., None] * sin(p)[None, :, None] * V
    mid = np.array(c, float) + (pr[:, 1].mean() - .02) * ax; patch(G, mid, mat, True)
pearls, beads, gems = [], [], []
def pearl(c, r): pearls.append((c, r))
def bead(c, r): beads.append((c, r))
arc = lambda cx, cy, r, a0, a1, n: [(cx + r * cos(t), cy + r * sin(t)) for t in np.linspace(a0, a1, n)]
taper = lambda a0, am, a1, pk=.4: (lambda s: np.where(s < pk, a0 + (am - a0) * sin(np.clip(s / pk, 0, 1) * pi / 2), a1 + (am - a1) * cos(np.clip((s - pk) / (1 - pk), 0, 1) * pi / 2)))
mu = lambda c: (lambda G: G * [-1, 1, 1] + [2 * c, 0, 0])               # mirror across u = c
pt = lambda c, d: (lambda G: np.concatenate([2 * np.array([c, d]) - G[..., :2], G[..., 2:]], -1))  # point mirror

# ---------------- circlet
us = lambda n: np.linspace(0, pi / 2, n + 1)
def ring(prof, mat='gold', n=72, ref=None):  # prof [(v,w)]
    u = us(n); pr = np.array(prof, float); G = np.zeros((n + 1, len(pr), 3)); G[..., 0] = u[:, None]; G[..., 1] = pr[:, 0]; G[..., 2] = pr[:, 1]; c = np.array([0, *(ref or (.19, -.02))]); R = np.broadcast_to(c, G.shape).copy(); R[..., 0] = u[:, None]; R[..., 1] = np.clip(G[..., 1], .02, .355) if ref is None else R[..., 1]; patch(G, R, mat)
ring([(.365, -.048), (.30, -.05), (.2, -.05), (.1, -.05), (.012, -.05)]); ring(arc(.012, -.038, .012, -pi / 2, -pi, 5) + [(0, 0)]) 
ring([(.032 + .032 * -cos(t), .008 + .034 * sin(t)) for t in np.linspace(0, pi, 11)], ref=(.032, .0)); ring([(.062, .012), (.066, .007), (.096, .007)]); ring([(.096, .007), (.0965, .012), (.104, .012), (.1045, -.002)])
g = np.linspace(.1045, .2955, 12); u = us(96); G = np.zeros((97, 12, 3)); G[..., 0] = u[:, None]; G[..., 1] = g; patch(G, G - [0, 0, .05], 'ground')
ring([(.2955, -.002), (.296, .012), (.3035, .012), (.304, .007)]); ring([(.304, .007), (.334, .007), (.338, .012)]); ring([(.355 + .02 * -cos(t), .006 + .026 * sin(t)) for t in np.linspace(0, pi, 10)], ref=(.355, .0)); ring([(.373, .008), (.376, 0), (.376, -.03), (.373, -.042), (.365, -.048)], ref=(.34, -.02))
for v in (.0805, .3195):  # rope twist
    n = 216; u = us(n); p = np.linspace(-.5 * pi, .5 * pi, 8); r = .0165 * (.74 + .26 * np.abs(sin(p[None] * .9 + 72 * u[:, None])) ** .7); G = np.stack([np.repeat(u[:, None], 8, 1), v + r * sin(p), .008 + r * cos(p)], -1); R = G.copy(); R[..., 1] = v; R[..., 2] = 0; patch(G, R)
for i in range(64):
    for v in (.1125, .2875): bead((pi / 2 * (i + .5) / 64, v, .004), .0112)
# oval ruby in a claw collet, twice milgrained, on a gadrooned plate (under each cross)
def collet(c, a, b, h=.034, claws=8, nb=30, plate=True, gem='oval', wall=.012, gs=1., cr=.0085):
    n = 48; pr = lambda L, **k: lathe(c, L, n, (1, 1), **k)
    def E(L, m='gold'):  # elliptical lathe with constant offset walls
        p = np.linspace(0, 2 * pi, n + 1); L = np.array(L, float); nx, ny = b * cos(p), a * sin(p); l = sqrt(nx * nx + ny * ny); G = np.zeros((len(L), n + 1, 3)); G[..., 0] = c[0] + a * cos(p) + L[:, :1] * nx / l; G[..., 1] = c[1] + b * sin(p) + L[:, :1] * ny / l; G[..., 2] = c[2] + L[:, 1:]; patch(G, (c[0], c[1], c[2] - .03), m, True)
    E([(-.012, h * .55), (-.004, h * .92), (0, h)]); E([(0, h), (wall * .35, h + .0025), (wall * .75, h - .001), (wall, h - .007), (wall, h * .45), (wall + .003, h * .3)])
    if plate:
        E([(wall + .003, h * .3), (wall + .012, h * .22 + .004), (wall + .02, h * .22), (wall + .0235, .004), (wall + .0235, -.012)])
        for i in range(nb):
            t = 2 * pi * (i + .5) / nb; nx, ny = b * cos(t), a * sin(t); l = np.hypot(nx, ny); o = wall + .0125; bead((c[0] + a * cos(t) + o * nx / l, c[1] + b * sin(t) + o * ny / l, c[2] + h * .22 + .004), .0068)
    for i in range(claws):
        t = 2 * pi * (i + .5) / claws; nx, ny = b * cos(t), a * sin(t); l = np.hypot(nx, ny); nx /= l; ny /= l; P = lambda o, z: (c[0] + a * cos(t) + o * nx, c[1] + b * sin(t) + o * ny, c[2] + z)
        tube([P(wall + .002, h * .3), P(wall + .003, h * .8), P(wall * .5, h + .011), P(-.007, h + .0135), P(-.018, h + .009)], lambda s: cr * (1 - .25 * s) * sqrt(np.clip((1.0001 - s) / .12, 0, 1)), (-ny, nx, 0), 12, 7)
    gems.append(dict(c=(c[0], c[1], c[2] + h * .98), a=a * gs, b=b * gs, kind=gem))
collet((0, .2, -.002), .098, .066, h=.04, claws=8, nb=40)
for i in range(28):  # gadroon rays round it
    t = 2 * pi * (i + .5) / 28; d = np.array([cos(t) * .134, sin(t) * .102]); e = np.array([cos(t) * .156, sin(t) * .1235])
    if abs(e[1]) < .088: stroke([d + [0, .2], (d + e) / 2 + [0, .2], e + [0, .2]], taper(.004, .0075, .002, .6), taper(.004, .009, .002, .5), n=7, m=6)
# quatrefoil of pearls round a small ruby (under each fleur)
collet((Q, .2, -.002), .034, .034, h=.034, claws=4, nb=0, plate=False, gem='round', wall=.009, cr=.007)
for du, dv in ((1, 0), (-1, 0), (0, 1), (0, -1)):
    c = (Q + du * .078, .2 + dv * .0665, 0); r = .036 if du else .029; lathe(c, [(r * 1.18, -.002), (r * 1.2, .006), (r * 1.08, .012), (r * .97, .014), (r * .9, .008)], 24); pearl((c[0], c[1], r * .72), r)
for sx in (-1, 1):
    for sy in (-1, 1):
        o = np.array([Q, .2]); k = lambda *a: [o + [sx * x, sy * y] for x, y in a]
        stroke(k((.036, .036), (.052, .05), (.064, .062), (.082, .072)), taper(.004, .011, .002, .55), taper(.004, .015, .003, .5), sec='leaf', n=12, m=9); bead((Q + sx * .093, .2 + sy * .076, .006), .0085)
# rinceau scrolls
A = np.array([.262, .2]); M = np.array([Q / 2 + .012, .2]); D = M[0] - A[0]; r1 = .073; gm = np.arccos(r1 / D); al = np.linspace(-gm - 2 * pi * 1.42, -gm, 34); rr = np.linspace(.017, r1, 34) ** 1.0
sp = np.c_[A[0] + rr * cos(al), A[1] + rr * sin(al)]; path = np.r_[sp, [(sp[-1] + M) / 2], [M], [2 * M - (sp[-1] + M) / 2], (2 * M - sp)[::-1]]; path = curve(path, 88)
P2 = pt(*M); FL = mu(Q); allm = (FL,)
stroke(path, lambda s: .0055 + .0065 * sin(pi * s) ** .7, lambda s: .010 + .010 * sin(pi * s) ** .7, n=88, m=7, mir=allm)
lf = lambda pts, am=.016, b=.017, pk=.42, n=16: stroke(pts, taper(.004, am, .0015, pk), taper(.007, b, .004, .45), sec='leaf', n=n, m=9, mir=(P2, FL, lambda G: FL(P2(G))))
lf([(.322, .160), (.345, .137), (.38, .124), (.415, .130), (.437, .150)], .018, .02); lf([(.196, .232), (.180, .256), (.160, .270), (.140, .262)]); lf([(.196, .165), (.182, .144), (.160, .130), (.139, .139)]); lf([(.262, .127), (.235, .117), (.212, .119), (.196, .130)], .009, .012)
lf([(.345, .172), (.352, .195), (.345, .222), (.322, .236)], .009, .013); lf([(.262, .273), (.285, .283), (.308, .280), (.322, .268)], .009, .012); lf([(.224, .188), (.232, .172), (.248, .166), (.262, .170)], .007, .011, n=10)
for c in (A, 2 * M - A): 
    for x in (c[0], 2 * Q - c[0]): bead((x, c[1], .012), .0185)

# ---------------- crest between finials: ogee volutes rising to a pearl spike
for X in (Q / 2, 3 * Q / 2):
    f = mu(X); C = np.array([X - .175, .425]); t = np.linspace(-pi * .9, pi * 1.5, 20); r = np.linspace(.010, .036, 20); vol = np.c_[C[0] + r * cos(t), C[1] + r * sin(t)]
    pth = curve(np.r_[vol, [(X - .125, .394), (X - .065, .43), (X - .028, .49), (X - .010, .548)]], 44)
    stroke(pth, lambda s: .007 + .008 * sin(pi * s) ** .8, lambda s: .015 + .007 * sin(pi * s), w=-.012, n=44, m=6, closed=True, back=.9, mir=(f,))
    stroke([(X, .372), (X, .42), (X, .48), (X, .545)], taper(.010, .024, .006, .35), taper(.012, .024, .008, .35), w=-.012, sec='leaf', n=16, m=9, closed=True, back=.6)
    stroke([(X - .118, .402), (X - .10, .435), (X - .108, .468), (X - .128, .482)], taper(.004, .012, .002), taper(.006, .014, .003), w=-.012, sec='leaf', n=12, m=6, closed=True, mir=(f,))
    for x in (C[0], 2 * X - C[0]): bead((x, C[1], -.008), .0165)
    lathe((X, .548, -.012), [(0, -.006), (.012, -.004), (.017, .002), (.013, .007), (.018, .012), (.029, .019), (.0325, .028), (.030, .030)], 18, axis=(0, 1, 0), up=(0, 0, 1)); pearl((X, .596, -.012), .036); bead((X, .634, -.012), .008)

# ---------------- cross pattee finial
cy = H + .335; L = .245; ci = .056
side = curve([(ci, ci), (.10, .067), (.165, .098), (L - .012, .148)], 13); e0 = curve([(L - .012, .148), (L + .012, .108), (L - .002, .060), (L + .008, 0)], 11); end = np.r_[e0, (e0 * [1, -1])[::-1][1:]]; low = (side * [1, -1])[::-1]
segs = []
for k in range(4):
    R = np.array([[cos(k * pi / 2), -sin(k * pi / 2)], [sin(k * pi / 2), cos(k * pi / 2)]])
    for S in (low, side): pass
    segs += [(R @ low[::-1].T).T[::-1], (R @ end[::-1].T).T, (R @ side[::-1].T).T] if False else [(R @ (side * [1, -1]).T).T, (R @ end[::-1].T).T, (R @ side[::-1].T).T]   # ccw: lower side out, end up, upper side in
def nrm(P): T = np.gradient(P, axis=0); T /= np.linalg.norm(T, axis=1, keepdims=True); return np.c_[-T[:, 1], T[:, 0]]     # inward normal for ccw
NN = [nrm(s) for s in segs]; S = len(segs)
def mitre(i):
    n = NN[i].copy(); p, q = NN[i - 1][-1], NN[(i + 1) % S][0]
    for j, o in ((0, p), (-1, q)): h = n[j] + o; n[j] = h / max(h @ n[j], .25)
    return n
MI = [mitre(i) for i in range(S)]
fr = lambda a, b, h, n, z: [(a + (b - a) * (1 - cos(t)) / 2, z + h * sin(t)) for t in np.linspace(0, pi, n)]
profs = [[(.012, -.034), (.004, -.031), (0, -.024), (0, 0), (0, .016)], fr(0, .021, .019, 8, .016), [(.021, .016), (.0245, .010), (.028, .0135)], fr(.028, .039, .0085, 6, .0135), [(.039, .0135), (.0415, .008)]]
ctr = np.array([0, cy, 0])
for i in range(S):
    for pf in profs:
        pf = np.array(pf); G = np.zeros((len(segs[i]), len(pf), 3)); G[..., :2] = segs[i][:, None] + MI[i][:, None] * pf[None, :, :1]; G[..., 1] += cy; G[..., 2] = pf[None, :, 1]; R = G.copy(); R[..., :2] = segs[i][:, None] + MI[i][:, None] * .0105; R[..., 1] += cy; R[..., 2] = -.004; patch(G, R)
    for off, z, m, h in ((.0415, .008, 'ground', .010), (.012, -.034, 'gold', -.006)):   # pillowed panel, back
        q = segs[i] + MI[i] * off; k = np.linspace(1, 0, 9) ** 1; G = np.zeros((len(q), 9, 3)); G[..., :2] = q[:, None] * k[None, :, None]; G[..., 1] += cy; G[..., 2] = z + h * (1 - k ** 3); patch(G, G - [0, 0, .05 * np.sign(h)], m)
for k in range(4):
    c, s = cos(k * pi / 2), sin(k * pi / 2); rot = lambda G, c=c, s=s: np.stack([G[..., 0] * c - (G[..., 1]) * s, G[..., 0] * s + G[..., 1] * c + cy, G[..., 2]], -1); fl = lambda G: G * [1, -1, 1]
    def arm(pts, a, b, w, **kw):
        n = kw.pop('n', 16); C = curve(pts, n); C = np.c_[C, np.zeros(n)]; stroke(rot(C)[:, :2], a, b, w=w, n=n, **kw)
    arm([(.095, 0), (.13, 0), (.165, 0), (.196, 0)], taper(.006, .017, .002, .5), taper(.012, .02, .006, .5), .013, sec='leaf', m=11)
    for sg in (1, -1):
        arm([(.10, sg * .010), (.135, sg * .026), (.165, sg * .050), (.188, sg * .084)], taper(.004, .013, .002, .5), taper(.008, .016, .004, .5), .013, sec='leaf', m=9)
        arm([(.188, sg * .010), (.196, sg * .032), (.190, sg * .052)], taper(.003, .008, .002, .5), taper(.006, .011, .004, .5), .013, sec='round', m=6, n=9)
        q = rot(np.array([.1995, sg * .0955, 0])); bead((q[0], q[1], .016), .011)
    q = rot(np.array([.2005, 0, 0])); bead((q[0], q[1], .018), .0105)
    d = np.array([cos(pi / 4 + k * pi / 2), sin(pi / 4 + k * pi / 2)]); o = np.array([0, cy])   # rays in the crotches
    stroke([o + d * .07, o + d * .10, o + d * .13, o + d * .152], taper(.008, .0135, .004, .3), taper(.012, .017, .006, .3), w=-.004, sec='leaf', n=10, m=8, closed=True); bead((*(o + d * .160), -.004), .0125)
    if k != 3:
        dx, dy = cos(k * pi / 2), sin(k * pi / 2); q = (dx * (L + .004), cy + dy * (L + .004), 0); r = .036 if k == 1 else .031
        lathe(q, [(0, -.002), (.016, 0), (.020, .004), (.016, .009), (.8 * r, .013), (1.03 * r, .024), (1.06 * r, .034), (.97 * r, .036)], 20, axis=(dx, dy, 0), up=(0, 0, 1)); pearl((q[0] + dx * (.018 + r * .9), q[1] + dy * (.018 + r * .9), 0), r)
        if k == 1: bead((q[0], q[1] + .02 + r * 1.95, 0), .010)
collet((0, cy, .010), .066, .066, h=.042, claws=6, nb=24, gem='round', wall=.011)
# back of the cross: boss + rosette so the far finials read when seen from inside
lathe((0, cy, -.036), [(.088, 0), (.086, .010), (.078, .014), (.070, .008), (.060, .010), (.046, .026), (.026, .036), (.0, .039)], 32, axis=(0, 0, -1))
# stem: baluster + collars joining the cross to the circlet
lathe((0, H - .004, -.012), [(.062, 0), (.066, .006), (.062, .013), (.046, .017), (.036, .026), (.031, .040), (.034, .050)], 26, axis=(0, 1, 0), up=(0, 0, 1)); lathe((0, H - .004, -.012), [(.034, .05), (.046, .053), (.050, .060), (.046, .067), (.034, .070), (.030, .082), (.034, .100)], 26, axis=(0, 1, 0), up=(0, 0, 1))
for sg in (1, -1):
    stroke([(sg * .03, .376), (sg * .075, .384), (sg * .105, .408), (sg * .100, .438), (sg * .076, .441), (sg * .072, .421)], taper(.008, .013, .005, .3), taper(.012, .018, .010, .3), w=-.010, n=24, m=6, closed=True, back=.9); bead((sg * .086, .423, -.004), .0125)

# ---------------- fleur-de-lis finial
o = np.array([Q, H]); K = lambda sx, *a: [o + [sx * x, y] for x, y in a]
bul = lambda h, tip=0: (lambda s: h * sin(pi * np.clip(s, 0, 1)) + tip * s ** 3)
lens = lambda am, base=.018: (lambda s: base * (1 - s) ** 2 + am * np.sin(pi * np.clip(s, 0, 1) ** .86) ** 1.25 * (1 - .15 * s) + .0012)
stroke(K(1, (0, .150), (0, .26), (0, .37), (0, .50), (0, .565)), lens(.083), lambda s: .012 + .030 * sin(pi * s ** .8) ** .8 * (s < 1) - .004 * s, w=bul(.030, .012), sec='leaf', n=40, m=21, closed=True, back=.6)
# chiselled centre: a raised spine that rides the petal surface (never sinks into it), plus engraved wires in the two valleys, like the cross
mw, mb, ma = bul(.030, .012), (lambda s: .012 + .030 * sin(pi * s ** .8) ** .8 * (s < 1) - .004 * s), lens(.083); ys = lambda y0, y1: (lambda s: (y0 + (y1 - y0) * s - .150) / .415)
sm = ys(.215, .492); spine_b = lambda s: (.52 * mb(sm(s)) + .001 + .013 * sin(pi * np.clip(s, 0, 1)) ** .8) / 1.14
stroke(K(1, (0, .215), (0, .30), (0, .40), (0, .492)), taper(.003, .023, .002, .42), spine_b, w=lambda s: mw(sm(s)) + .62 * mb(sm(s)), sec='leaf', n=26, m=11)
def rail(pts, a, b, w, x0, s0, s1, r, n=26, m=5, lift=.45):
    """fine raised wire lying on the surface of a 'leaf' stroke at section position x0, between s0 and s1"""
    F = curve(pts, 200); s = np.linspace(0, 1, 200); T = np.gradient(F, axis=0); T /= np.linalg.norm(T, axis=1, keepdims=True); q = np.linspace(s0, s1, n); f = lambda y: np.interp(q, s, y); L = np.c_[-T[:, 1], T[:, 0]]
    X = F + L * (a(s) * x0)[:, None]; P = np.c_[f(X[:, 0]), f(X[:, 1]), f(w(s) + b(s) * SEC['leaf'](np.array([x0]))[0])]; return P if r is None else stroke(P, lambda k: r * (.25 + .75 * sin(pi * np.clip(k, 0, 1)) ** .6), lambda k: r * 1.25 * (.2 + .8 * sin(pi * np.clip(k, 0, 1)) ** .6), w=-r * (1 - lift) * .5, n=n, m=m)
CP = K(1, (0, .150), (0, .26), (0, .37), (0, .50), (0, .565))
for x in (-.52, .52): rail(CP, ma, mb, mw, x, .13, .80, .0042, n=30)
for sx in (-1, 1):
    side = K(sx, (.022, .150), (.040, .225), (.082, .305), (.142, .352), (.202, .350), (.243, .305), (.247, .250), (.214, .218), (.178, .232), (.176, .264))
    sa, sb, sw = (lambda s: .010 + .046 * sin(pi * np.clip(s / .82, 0, 1) ** .9) ** 1.1 * (s < .82) + .004 * sin(pi * s)), (lambda s: .012 + .024 * sin(pi * np.clip(s / .9, 0, 1)) ** .8), (lambda s: .012 * sin(pi * s) + .030 * np.clip((s - .45) / .55, 0, 1) ** 1.5)
    stroke(side, sa, sb, w=sw, sec='leaf', n=56, m=17, closed=True, back=.7)
    for x in (-.52, .52): rail(side, sa, sb, sw, x, .13, .70, .0038, n=30)
    for i, q in enumerate(rail(side, sa, sb, sw, 0., .17, .66, None, n=13)): bead(tuple(q + [0, 0, -.001]), .0098 * (.42 + .58 * sin(pi * (i + 1.2) / 14.4)))   # graduated milgrain down the crest of each side petal
    bead((Q + sx * .204, H + .250, .044), .021)
    stroke(K(sx, (.060, .215), (.105, .262), (.150, .262), (.165, .225), (.142, .196), (.118, .206)), taper(.006, .014, .004, .35), taper(.010, .018, .008, .35), w=-.004, sec='round', n=24, m=6, closed=True, back=.8); bead((Q + sx * .137, H + .220, 0), .0135)   # inner tendril
    stroke(K(sx, (.018, .150), (.040, .098), (.088, .062), (.130, .072), (.142, .108), (.118, .126), (.100, .108)), lambda s: .009 + .017 * sin(pi * np.clip(s / .75, 0, 1)) ** 1.1 * (s < .75), lambda s: .012 + .015 * sin(pi * np.clip(s, 0, 1)), w=0, sec='leaf', n=36, m=11, closed=True, back=.8); bead((Q + sx * .121, H + .100, .008), .0135)
stroke(K(1, (0, .155), (0, .10), (0, .04), (0, -.004)), lambda s: .020 + .012 * sin(pi * s) + .030 * s ** 3, lambda s: .024 + .010 * s, w=-.004, sec='leaf', n=16, m=13, closed=True, back=.8)
def bar(y, hw, a, b, w):  # collar ring binding the petals
    x = np.linspace(-1, 1, 25); C = np.c_[Q + hw * x, np.full(25, H + y)]; e = lambda s: sqrt(np.clip(1 - np.abs(2 * s - 1) ** 6, 0, 1)) + .02; stroke(C, lambda s: a * e(s), lambda s: b * e(s) * (1 + .25 * sin(pi * s)), w=w, n=25, m=9, closed=True, back=1.)
bar(.158, .062, .013, .050, 0); bar(.131, .055, .009, .042, 0); bar(.185, .055, .009, .042, 0)
collet((Q, H + .158, .046), .021, .021, h=.022, claws=4, nb=0, plate=False, gem='round', wall=.007, cr=.0052)
for x in (-.045, .045): bead((Q + x, H + .158, .049), .009)
lathe((Q, H + .553, .010), [(0, -.006), (.013, -.004), (.018, .002), (.014, .008), (.020, .012), (.030, .020), (.0335, .029), (.031, .031)], 18, axis=(0, 1, .12), up=(0, 0, 1)); pearl((Q, H + .553 + .048, .016), .037); bead((Q, H + .641, .020), .0085)

# ---------------- merge, ray-trace AO, export
def merge(L):
    o = 0; V, N, U, T = [], [], [], []
    for v, n, u, t in L: V.append(v); N.append(n); U.append(u); T.append(t + o); o += len(v)
    return [np.concatenate(x) for x in (V, N, U, T)]
Ms = {k: merge(v) for k, v in parts.items()}; print({k: (len(m[0]), len(m[3])) for k, m in Ms.items()}, 'pearls', len(pearls), 'beads', len(beads), 'gems', len(gems))
import bpy; from mathutils.bvhtree import BVHTree; from mathutils import Vector
def sph(c, r, n=8):
    a = np.linspace(0, pi, n // 2 + 1); b = np.linspace(0, 2 * pi, n + 1); g = np.stack([r * np.outer(sin(a), cos(b)), r * np.outer(cos(a), np.ones(n + 1)), r * np.outer(sin(a), sin(b))], -1) + c; i = np.arange(g.shape[0] * g.shape[1]).reshape(g.shape[:2]); q = [i[:-1, :-1], i[1:, :-1], i[1:, 1:], i[:-1, 1:]]; q = [x.ravel() for x in q]
    return g.reshape(-1, 3), np.concatenate([np.stack([q[0], q[1], q[2]], 1), np.stack([q[0], q[2], q[3]], 1)])
occ = [(m[0], m[3]) for m in Ms.values()] + [sph(bend(c), r) for c, r in pearls + beads] + [sph(bend(g['c']) * .985, min(g['a'], g['b']) * .9) for g in gems]; V, T, o = [], [], 0
for v, t in occ: V.append(v); T.append(t + o); o += len(v)
V = np.concatenate(V); T = np.concatenate(T); VV, TT = [], []
for k in range(-1, 2):
    a = k * pi / 2; R = np.array([[cos(a), 0, sin(a)], [0, 1, 0], [-sin(a), 0, cos(a)]]); VV.append(V @ R.T); TT.append(T + len(V) * (k + 1))
VV.append(np.array([[-3, 0, -3], [3, 0, -3], [3, 0, 3], [-3, 0, 3]], float)); TT.append(np.array([[0, 1, 2], [0, 2, 3]]) + 3 * len(V)); VV = np.concatenate(VV); TT = np.concatenate(TT)
bvh = BVHTree.FromPolygons(VV.tolist(), TT.tolist(), all_triangles=True); NR = int(os.environ.get('RAYS', 36)); i = np.arange(NR) + .5; ph = i * 2.399963; ct = sqrt(1 - i / NR); st = sqrt(i / NR); dirs = np.stack([st * cos(ph), st * sin(ph), ct], 1); MX = .22
def ao(P, N):
    out = np.ones(len(P)); up = np.where(np.abs(N[:, 1:2]) < .9, [[0, 1., 0]], [[1., 0, 0]]); A = np.cross(up, N); A /= np.linalg.norm(A, axis=1, keepdims=True) + 1e-9; B = np.cross(N, A); rc = bvh.ray_cast
    for k in range(len(P)):
        D = dirs[:, :1] * A[k] + dirs[:, 1:2] * B[k] + dirs[:, 2:] * N[k]; o = Vector(P[k] + N[k] * .0012); s = 0.
        for d in D.tolist():
            h = rc(o, d, MX)[3]
            if h is not None: s += 1 - h / MX * .75
        out[k] = 1 - s / NR
    return np.clip(out, 0, 1)
buf = bytearray(); acc, views, meshes, nodes = [], [], [], []
def add(a, tgt, typ, ct):
    while len(buf) % 4: buf.append(0)
    views.append(dict(buffer=0, byteOffset=len(buf), byteLength=a.nbytes, target=tgt)); buf.extend(a.tobytes()); d = dict(bufferView=len(views) - 1, componentType=ct, count=len(a) if typ != 'SCALAR' else a.size, type=typ)
    if typ == 'VEC3' and ct == 5126: d.update(min=a.min(0).tolist(), max=a.max(0).tolist())
    acc.append(d); return len(acc) - 1
for k, (v, n, u, t) in Ms.items():
    o = ao(v, n); print(k, 'ao', o.min(), o.mean()); c = np.stack([o ** .95, o ** 1.22, o ** 1.65, np.ones_like(o)], 1); c[:, :3] *= np.clip(.12 + .88 * (v[:, 1:2] - .004) / .026, .12, 1)   # foot of the crown sits in its own contact shadow
   
    at = dict(POSITION=add(v.astype('f4'), 34962, 'VEC3', 5126), NORMAL=add(n.astype('f4'), 34962, 'VEC3', 5126), TEXCOORD_0=add(u.astype('f4'), 34962, 'VEC2', 5126), COLOR_0=add((c * 65535).astype('u2'), 34962, 'VEC4', 5123)); acc[at['COLOR_0']]['normalized'] = True
    meshes.append(dict(name=k, primitives=[dict(attributes=at, indices=add(t.astype('u4').ravel(), 34963, 'SCALAR', 5125))])); nodes.append(dict(name=k, mesh=len(meshes) - 1))
f = lambda x: [round(float(y), 5) for y in x]; ex = dict(pearls=[f([*bend(c), r]) for c, r in pearls], beads=[f([*bend(c), r]) for c, r in beads], gems=[])
for g in gems: c = np.array(g['c']); p = bend(c); z = bend(c + [0, 0, .01]) - p; z /= np.linalg.norm(z); x = np.cross([0, 1, 0], z); x /= np.linalg.norm(x); y = np.cross(z, x); ex['gems'].append(dict(p=f(p), x=f(x), y=f(y), z=f(z), a=round(g['a'], 5), b=round(g['b'], 5), kind=g['kind']))
while len(buf) % 4: buf.append(0)
j = json.dumps(dict(asset=dict(version='2.0', extras=ex), scene=0, scenes=[dict(nodes=list(range(len(nodes))))], nodes=nodes, meshes=meshes, accessors=acc, bufferViews=views, buffers=[dict(byteLength=len(buf))]), separators=(',', ':')).encode(); j += b' ' * (-len(j) % 4)
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), 's10.glb'); open(out, 'wb').write(struct.pack('<4sII', b'glTF', 2, 28 + len(j) + len(buf)) + struct.pack('<I4s', len(j), b'JSON') + j + struct.pack('<I4s', len(buf), b'BIN\0') + bytes(buf)); print(out, os.path.getsize(out))
