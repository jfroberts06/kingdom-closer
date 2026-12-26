# Traces the company's own logo PNGs into vector shapes: python tools/trace.py army.png group.png -> assets/brand.json
# Coordinates: y up, 1 unit = cap height of the ELLIOTT letters, origin at the centre of each mark. shape = {o: outer ring, h: [hole rings]}
import sys, json, cv2, numpy as np
def rings(mask, up=3, tol=.9):
    m = cv2.GaussianBlur(cv2.resize(mask, None, fx=up, fy=up, interpolation=cv2.INTER_CUBIC), (0, 0), up * .55); b = (m > 127).astype(np.uint8)
    cs, hi = cv2.findContours(b, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE); out = []
    if hi is None: return out
    for i, c in enumerate(cs):
        if hi[0][i][3] >= 0 or cv2.contourArea(c) < 60 * up * up: continue
        def f(c):
            x, y, w, q = cv2.boundingRect(c); a = cv2.contourArea(c) / (w * q)
            if abs(a - np.pi / 4) < .012: t = np.linspace(0, 2 * np.pi, 64, endpoint=False); return np.stack([(x + w / 2 + w / 2 * np.cos(t)) / up, (y + q / 2 + q / 2 * np.sin(t)) / up], 1).tolist()  # true circles
            return (cv2.approxPolyDP(c, tol * up, True)[:, 0, :] / up).tolist()
        h = []; j = hi[0][i][2]
        while j >= 0:
            if cv2.contourArea(cs[j]) > 30 * up * up: h.append(f(cs[j]))
            j = hi[0][j][0]
        out.append({'o': f(c), 'h': h})
    return sorted(out, key=lambda s: min(p[0] for p in s['o']))
def norm(shapes, cx, cy, u): return [{'o': [[round((x - cx) / u, 4), round((cy - y) / u, 4)] for x, y in s['o']], 'h': [[[round((x - cx) / u, 4), round((cy - y) / u, 4)] for x, y in r] for r in s['h']]} for s in shapes]
def bb(ss): p = np.array([q for s in ss for q in s['o']]); return p.min(0), p.max(0)
A = cv2.imread(sys.argv[1], -1); al = A[..., 3].astype(float) / 255; sat = (A[..., 2].astype(int) - A[..., 0].astype(int)) > 90
star = (al * sat * 255).astype(np.uint8); white = (al * ~sat * 255).astype(np.uint8)
W, S = rings(white), rings(star); S = [max(S, key=lambda s: cv2.contourArea(np.array(s['o'], np.float32)))]
sx = bb(S)[0][0]; L = [s for s in W if bb([s])[1][0] < sx]; R = [s for s in W if bb([s])[0][0] > sx]
l0, l1 = bb(L); u = l1[1] - l0[1]; top = l0[1]; reg = [s for s in R if bb([s])[1][1] < top + u * .5 and bb([s])[0][1] < top - u * .05]; R = [s for s in R if s not in reg]
lo, hi = bb(L + S + R); cx, cy = (lo + hi) / 2; army = dict(elliott=norm(L, cx, cy, u), star=norm(S, cx, cy, u), army=norm(R, cx, cy, u), reg=norm(reg, cx, cy, u))
G = cv2.imread(sys.argv[2], -1); al = G[..., 3].astype(float) / 255; b, g, r = [G[..., i].astype(int) for i in range(3)]
org = (r - b > 60); wh = (r > 180) & (b > 180); nv = ~org & ~wh; X = np.arange(G.shape[1])[None]; k = lambda m: (al * m * 255).astype(np.uint8)
xs = np.where((al > .5).any(0))[0]; gap = np.where(np.diff(xs) > 20)[0]; split = xs[gap[0]] + 5; lion = X < split
N, O, F = rings(k(nv & lion)), rings(k(org & lion)), rings(k(wh & lion)); sil = rings(((al > .5) & lion).astype(np.uint8) * 255)
T, E = rings(k(wh & ~lion)), rings(k(org & ~lion)); e0, e1 = bb(E); u = e1[1] - e0[1]; lo, hi = bb(sil); cx, cy = (lo + hi) / 2; h = hi[1] - lo[1]
ln = {q: norm(s, cx, cy, h) for q, s in dict(sil=sil, navy=N, orange=O, face=F).items()}  # lion: 1 unit = its own height
lo, hi = bb(sil + E); gx, gy = (lo + hi) / 2; group = {q: norm(s, gx, gy, u) for q, s in dict(sil=sil, navy=N, orange=O, face=F, elliott=E, small=T).items()}
json.dump(dict(army=army, lion=ln, group=group), open('assets/brand.json', 'w'), separators=(',', ':'))
for n, d in dict(army=army, lion=ln, group=group).items(): print(n, {q: (len(s), sum(len(r['o']) + sum(map(len, r['h'])) for r in s)) for q, s in d.items()})
