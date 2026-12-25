// s05 masonry kit: every part of the citadel is real geometry with a flat face normal (fn) for box-projected UVs,
// an `edge` mask (the seam that glows gold when a stone locks) and `cd`, a chamfer direction applied in the vertex
// shader so bevels stay a constant width however a block is scaled.
import { THREE, rng, noise3, clamp } from '../engine/lib.js';
const V = THREE.Vector3;

/** Collects triangles. Vertices are plain [x,y,z] arrays. */
export class Geo {
  constructor() { this.p = []; this.e = []; this.c = []; }
  tri(a, b, c, e = 0, cd = null) { this.p.push(...a, ...b, ...c); this.e.push(e, e, e); if (cd) this.c.push(...cd[0], ...cd[1], ...cd[2]); else this.c.push(0, 0, 0, 0, 0, 0, 0, 0, 0); return this; }
  quad(a, b, c, d, e = 0, cd = null) { this.tri(a, b, c, e, cd && [cd[0], cd[1], cd[2]]); return this.tri(a, c, d, e, cd && [cd[0], cd[2], cd[3]]); }
  /** box centred at c with size s, optional rotation (Euler array) */
  box(c, s, e = 0, rot = null) { const R = rot ? new THREE.Euler(...rot) : null; const P = (x, y, z) => { const v = new V(x * s[0] / 2, y * s[1] / 2, z * s[2] / 2); if (R) v.applyEuler(R); return [v.x + c[0], v.y + c[1], v.z + c[2]]; };
    this.quad(P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1), e); this.quad(P(1, -1, -1), P(-1, -1, -1), P(-1, 1, -1), P(1, 1, -1), e); this.quad(P(1, -1, 1), P(1, -1, -1), P(1, 1, -1), P(1, 1, 1), e);
    this.quad(P(-1, -1, -1), P(-1, -1, 1), P(-1, 1, 1), P(-1, 1, -1), e); this.quad(P(-1, 1, 1), P(1, 1, 1), P(1, 1, -1), P(-1, 1, -1), e); return this.quad(P(-1, -1, -1), P(1, -1, -1), P(1, -1, 1), P(-1, -1, 1), e); }
  /** n-gon lathe with crisp facets. prof: [[r, y, edge?], ...] bottom to top. flats face +-x/+-z */
  poly(n, prof, o = [0, 0, 0], rot = 0) { const A = i => (i + .5) / n * Math.PI * 2 + rot, k = 1 / Math.cos(Math.PI / n); const P = (r, y, i) => [o[0] + Math.sin(A(i)) * r * k, o[1] + y, o[2] + Math.cos(A(i)) * r * k];
    for (let j = 0; j + 1 < prof.length; j++) { const [r0, y0, e = 0] = prof[j], [r1, y1] = prof[j + 1]; for (let i = 0; i < n; i++) { if (r0 > 1e-4 && r1 > 1e-4) this.quad(P(r0, y0, i), P(r0, y0, i + 1), P(r1, y1, i + 1), P(r1, y1, i), e); else if (r0 > 1e-4) this.tri(P(r0, y0, i), P(r0, y0, i + 1), P(r1, y1, i), e); else if (r1 > 1e-4) this.tri(P(r0, y0, i), P(r1, y1, i + 1), P(r1, y1, i), e); } } return this; }
  /** profile [[z,y],...] (counter-clockwise seen from +x) swept along x over len, with caps */
  prismX(prof, len = 1, x = 0, e = 0) { const n = prof.length, a = x - len / 2, b = x + len / 2; for (let i = 0; i < n; i++) { const p = prof[i], q = prof[(i + 1) % n]; this.quad([a, p[1], p[0]], [b, p[1], p[0]], [b, q[1], q[0]], [a, q[1], q[0]], e); }
    const c = prof.map(p => new THREE.Vector2(p[0], p[1])); for (const f of THREE.ShapeUtils.triangulateShape(c, [])) { const [i, j, k] = f.map(q => prof[q]); this.tri([a, i[1], i[0]], [a, j[1], j[0]], [a, k[1], k[0]], e); this.tri([b, k[1], k[0]], [b, j[1], j[0]], [b, i[1], i[0]], e); } return this; }
  /** loft between outline rings (arrays of [x,y,z] with equal length) */
  loft(rings, closed = false, es = []) { for (let j = 0; j + 1 < rings.length; j++) { const a = rings[j], b = rings[j + 1], n = a.length; for (let i = 0; i < (closed ? n : n - 1); i++) { const k = (i + 1) % n; this.quad(a[i], a[k], b[k], b[i], es[j] || 0); } } return this; }
  build(hint = null) { const g = new THREE.BufferGeometry(), n = this.p.length / 3, p = new Float32Array(this.p); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.computeVertexNormals(); // non-indexed: flat
    g.setAttribute('fn', g.attributes.normal.clone()); g.setAttribute('edge', new THREE.BufferAttribute(new Float32Array(this.e), 1)); g.setAttribute('cd', new THREE.BufferAttribute(new Float32Array(this.c), 3)); return g; }
}
/** weld a flat geometry into an indexed one (cheaper vertex work) */
function weld(g) { const at = ['position', 'normal', 'fn', 'edge', 'cd'].map(k => [k, g.attributes[k]]), n = g.attributes.position.count, map = new Map(), idx = [], out = at.map(() => []); let c = 0;
  for (let i = 0; i < n; i++) { let key = ''; const vals = at.map(([k, a]) => { const v = []; for (let j = 0; j < a.itemSize; j++) v.push(a.array[i * a.itemSize + j]); key += v.map(x => Math.round(x * 1e4)).join(',') + ';'; return v; }); let q = map.get(key); if (q === undefined) { q = c++; map.set(key, q); vals.forEach((v, j) => out[j].push(...v)); } idx.push(q); }
  const r = new THREE.BufferGeometry(); at.forEach(([k, a], j) => r.setAttribute(k, new THREE.BufferAttribute(new Float32Array(out[j]), a.itemSize))); r.setIndex(idx); return r; }

/** unit cube with shader-space chamfers. full: every edge; otherwise only the four edges round the +z face (wall ashlar) */
export function blockGeo(full) { const G = new Geo(); const ax = [0, 1, 2];
  const vtx = (s, face) => { const cd = s.map((v, i) => (full ? i !== face : (i !== 2 ? s[2] > 0 && face === 2 : s[2] > 0 && face !== 2)) ? v : 0); return [s.map(v => v * .5), cd]; };
  const Q = (list, e) => { const v = list.map(([s, f]) => vtx(s, f)); const n = v.length; const P = v.map(x => x[0]), C = v.map(x => x[1]); // orient outward
    const w = P.map((p, i) => p.map((q, k) => q - C[i][k] * .1)); const a = new V(...w[0]), b = new V(...w[1]), c = new V(...w[2]); const nn = b.clone().sub(a).cross(c.clone().sub(a)), ce = w.reduce((s, q) => s.add(new V(...q)), new V()); if (nn.dot(ce) < 0) { P.reverse(); C.reverse(); } if (n === 4) G.quad(...P, e, C); else G.tri(...P, e, C); };
  for (const f of ax) for (const sg of [-1, 1]) { const [u, v] = ax.filter(a => a !== f); const S = (a, b) => { const s = [0, 0, 0]; s[f] = sg; s[u] = a; s[v] = b; return [s, f]; }; Q([S(-1, -1), S(1, -1), S(1, 1), S(-1, 1)], 0); }
  for (const a of ax) { const [f, g] = ax.filter(x => x !== a); for (const sf of [-1, 1]) for (const sg of [-1, 1]) { if (!full && !((f === 2 && sf > 0) || (g === 2 && sg > 0))) continue; const S = (k, face) => { const s = [0, 0, 0]; s[a] = k; s[f] = sf; s[g] = sg; return [s, face]; }; Q([S(-1, f), S(1, f), S(1, g), S(-1, g)], 1); } }
  if (full) for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) Q([[[x, y, z], 0], [[x, y, z], 1], [[x, y, z], 2]], 1);
  const g = G.build(); // flat normals were computed on the un-chamfered cube, so rebuild them from the chamfered shape
  const p = g.attributes.position, c = g.attributes.cd, N = g.attributes.normal, F = g.attributes.fn, a = new V(), b = new V(), d = new V(); const get = (o, i) => o.set(p.getX(i) - c.getX(i) * .1, p.getY(i) - c.getY(i) * .1, p.getZ(i) - c.getZ(i) * .1);
  for (let i = 0; i < p.count; i += 3) { get(a, i); get(b, i + 1); get(d, i + 2); b.sub(a); d.sub(a); b.cross(d).normalize(); for (let k = 0; k < 3; k++) { N.setXYZ(i + k, b.x, b.y, b.z); F.setXYZ(i + k, b.x, b.y, b.z); } } return weld(g); }

/** hewn hero block for the stones near the lens: drafted margin, raised rough boss, chipped arrises */
export function hewnGeo(seed, dims = [2.6, 1.25, 1.4], lo = false, hi = 0) { const L = hi ? [0, .018, .045, ...Array.from({ length: hi }, (_, i) => .07 + .86 * i / (hi - 1)), .955, .982, 1] : lo ? [0, .045, .4, .7, .955, 1] : [0, .03, .1, .36, .64, .9, .97, 1], n = L.length - 1, G = new Geo();
  const f = (x, y, z) => { // unit cube point -> displaced
    const s = [x, y, z].map(v => v * 2 - 1), w = [x * dims[0], y * dims[1], z * dims[2]], d = s.map((v, i) => (1 - Math.abs(v)) * dims[i] / 2); const srt = [...d].sort((a, b) => a - b); const e = srt[1]; // distance to nearest edge along the face
    const boss = clamp((e - .06) / .1) * (.075 + .05 * noise3(w[0] * 1.3 + seed, w[1] * 1.3, w[2] * 1.3) + .025 * noise3(w[0] * 4 + seed, w[1] * 4, w[2] * 4)); const cs = (hx, hy, cy) => Math.max(Math.abs(w[0] - dims[0] / 2) - hx, Math.abs(w[1] - dims[1] / 2 - .03 - cy) - hy), sd = hi && s[2] > .999 ? Math.min(cs(.15, 1, -.04), cs(.69, .15, .32)) : 9, flat = clamp((sd - .11) / .16); const deep = hi ? clamp((e - .1) / .14) * (.075 * noise3(w[0] * 2.3 + seed, w[1] * 2.6, w[2] * 2.3) + .04 * noise3(w[0] * 5.5, w[1] * 6 + seed, w[2] * 5.5) + .012 * noise3(w[0] * 11, w[1] * 11 + seed, w[2] * 11)) : 0; const chip = e < .05 ? .035 + .05 * Math.max(0, noise3(w[0] * 1.9 + seed * 3, w[1] * 1.9, w[2] * 1.9)) : 0;
    const l = [0, 1, 2].map(i => { const face = Math.abs(s[i]) > .999; return (s[i] * .5) + (face ? Math.sign(s[i]) * ((boss + deep) * flat - chip - (sd < .06 ? .09 : 0)) / dims[i] : 0); }); return l; };
  for (const ax of [0, 1, 2]) for (const sg of [0, 1]) { const [u, v] = [0, 1, 2].filter(a => a !== ax); const P = (i, j) => { const s = [0, 0, 0]; s[ax] = sg; s[u] = L[i]; s[v] = L[j]; return f(...s); }; const flip = (sg === 1) !== (ax === 1); for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const e = (i === 0 || j === 0 || i === n - 1 || j === n - 1) ? 1 : 0; const a = P(i, j), b = P(i + 1, j), c = P(i + 1, j + 1), d = P(i, j + 1); flip ? G.quad(a, b, c, d, e) : G.quad(d, c, b, a, e); } }
  const g = G.build(), F = g.attributes.fn; for (let i = 0; i < F.count; i++) { const a = [F.getX(i), F.getY(i), F.getZ(i)], m = a.map(Math.abs), k = m.indexOf(Math.max(...m)); F.setXYZ(i, k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0); }
  if (hi) { const P = g.attributes.position, N = g.attributes.normal, m = new Map(), K = i => `${Math.round(P.getX(i) * 5e3)},${Math.round(P.getY(i) * 5e3)},${Math.round(P.getZ(i) * 5e3)}`; for (let i = 0; i < P.count; i++) { const k = K(i), v = m.get(k) || [0, 0, 0]; v[0] += N.getX(i); v[1] += N.getY(i); v[2] += N.getZ(i); m.set(k, v); } for (let i = 0; i < P.count; i++) { const v = m.get(K(i)), l = Math.hypot(...v) || 1; N.setXYZ(i, v[0] / l, v[1] / l, v[2] / l); } }
  return g; }

// ---------- gothic outlines ----------
/** pointed-arch outline (open, left foot -> apex -> right foot). w opening width, hs springing height, o outward offset, z depth */
export function lancet(w, hs, o, z, n = 6, foot = 0) { const R = w + o, a1 = Math.acos((w / 2) / R), L = [], pts = []; for (let i = 0; i <= n; i++) { const a = a1 * i / n; L.push([w / 2 - R * Math.cos(a), hs + R * Math.sin(a), z]); } pts.push([-w / 2 - o, foot, z], ...L); for (let i = n - 1; i >= 0; i--) pts.push([-L[i][0], L[i][1], z]); pts.push([w / 2 + o, foot, z]); return pts; }
const circ = (r, z, n, x = 0, y = 0) => Array.from({ length: n }, (_, i) => { const a = -i / n * Math.PI * 2; return [x + Math.sin(a) * r, y + Math.cos(a) * r, z]; });
// loft along decreasing offset: outline runs clockwise from +z, so [outer..inner] faces +z
const mould = (G, mk, prof, closed, es) => G.loft(prof.map(([o, z]) => mk(o, z)), closed, es);

export function windowFrame() { const G = new Geo(), hs = 2.1; // unit window: opening 1 wide, 2.1 to springing, apex ~2.97
  mould(G, (o, z) => lancet(1, hs, o, z, 5, -.1).reverse(), [[.36, 0], [.36, .3], [.27, .42], [.2, .28], [.2, .12], [.1, .2], [0, .1], [0, -.3]], false, [0, 1, 0, 0, 1, 0, 0]);
  G.prismX([[0, -.42], [.55, -.42], [.62, -.3], [.5, -.12], [0, -.02]], 1.95, 0); // sill
  G.box([0, 1.2, 0], [.09, 2.5, .14]); G.box([0, 1.05, -.02], [1, .07, .1]); G.box([-.235, 2.36, 0], [.07, .62, .12], 0, [0, 0, -.62]); G.box([.235, 2.36, 0], [.07, .62, .12], 0, [0, 0, .62]); return G.build(); }
export function windowGlass() { const o = lancet(1, 2.1, 0, .0, 6, 0), g = new THREE.BufferGeometry(), p = []; for (let i = 1; i + 1 < o.length; i++) p.push(...o[0], ...o[i + 1], ...o[i]); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); return g; }

export function roseFrame() { const G = new Geo(); mould(G, (o, z) => circ(1 + o, z, 40), [[.3, 0], [.3, .16], [.22, .24], [.16, .14], [.1, .14], [.05, .2], [0, .1], [0, -.2]], true, [0, 1, 0, 0, 1, 0, 0]); return G.build(); }
export function roseTracery() { const G = new Geo(), ring = (r, w, d, n, x = 0, y = 0) => mould(G, (o, z) => circ(r + o, z, n, x, y), [[w, 0], [w * .5, d], [-w * .5, d], [-w, 0]], true); ring(.24, .04, .08, 16); ring(.985, .03, .08, 36);
  for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2, s = Math.sin(a), c = Math.cos(a); G.box([s * .47, c * .47, .02], [.035, .46, .07], 0, [0, 0, -a]); const b = a + Math.PI / 12; ring(.135, .022, .06, 10, Math.sin(b) * .8, Math.cos(b) * .8); } return G.build(); }

/** nested archivolts of the great gate. opening w, springing hs */
export function portalOrders(w, hs, k) { const G = new Geo(); const D = [[[1.75, 0], [1.75, .5], [1.5, .72], [1.3, .55], [1.2, .2], [1.2, -.1]], [[1.2, -.12], [1.02, .12], [.86, .1], [.8, -.2], [.8, -.5]], [[.8, -.5], [.62, -.28], [.46, -.3], [.4, -.6], [.4, -.9]], [[.4, -.9], [.22, -.7], [.06, -.74], [0, -1], [0, -1.6]]][k]; mould(G, (o, z) => lancet(w, hs, o, z, 12, 0).reverse(), D, false, D.map((_, i) => i === 1 ? 1 : 0)); return G.build(); }
export function colonnette(h) { return new Geo().poly(8, [[.3, 0], [.3, .25], [.36, .3], [.36, .42], [.2, .55], [.17, .62], [.17, h - .75], [.23, h - .7], [.19, h - .62], [.33, h - .2], [.38, h - .18], [.38, h]]).build(); }
export function doorLeaf(w, h, sg) { const G = new Geo(), H = new Geo(); for (let i = 0; i < 5; i++) G.box([(i + .5) / 5 * w * sg, h / 2, 0], [w / 5 - .05, h, .22]); for (const y of [.12, .5, .88]) { H.box([w * .5 * sg, h * y, .14], [w * .96, .3, .1]); for (let i = 0; i < 6; i++) H.poly(6, [[.1, 0], [.1, .05], [0, .12]], [0, 0, 0]) && 0; }
  for (let i = 0; i < 5; i++) for (const y of [.12, .31, .5, .69, .88]) H.box([(i + .5) / 5 * w * sg, h * y, .2], [.16, .16, .12], 0, [0, 0, Math.PI / 4]); H.box([.1 * sg, h / 2, .14], [.2, h, .12]); return [G.build(), H.build()]; }

/** parapet, corbels, copings */
export const mouldingGeo = () => new Geo().prismX([[0, 0], [.18, .02], [.3, .12], [.3, .22], [.42, .3], [.42, .44], [.2, .5], [0, .5]], 1).build();
export const corbelGeo = () => new Geo().prismX([[0, 0], [.16, .05], [.22, .3], [.4, .4], [.46, .66], [.66, .76], [.7, 1.1], [0, 1.1]], .62).build();
export const merlonGeo = () => { const G = new Geo(); G.prismX([[-.42, 0], [.42, 0], [.42, 1.35], [.58, 1.42], [.58, 1.62], [0, 2.1], [-.58, 1.62], [-.58, 1.42], [-.42, 1.35]], 1.5); G.box([0, .72, .43], [.16, .85, .04], 1); G.box([0, .82, .43], [.5, .16, .04], 1); return G.build(); };
export const setoffGeo = () => new Geo().prismX([[-.5, 0], [.5, 0], [.58, 0], [.58, .16], [.5, .2], [-.5, 1]], 1).build();
/** crocketed gothic pinnacle: stone body + gold finial */
export function pinnacle() { const S = new Geo(), A = new Geo(); S.poly(4, [[.62, 0], [.62, .14, 1], [.5, .24], [.5, 1.9], [.6, 2], [.6, 2.16]]); // shaft
  for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2, s = Math.sin(a), c = Math.cos(a), P = (x, y, z) => [x * c + z * s, y, -x * s + z * c]; S.tri(P(-.6, 2.16, .6), P(.6, 2.16, .6), P(0, 3.2, .5)); S.tri(P(.6, 2.16, .6), P(0, 3.0, 0), P(0, 3.2, .5)); S.tri(P(-.6, 2.16, .6), P(0, 3.2, .5), P(0, 3.0, 0)); S.box(P(0, 1.1, .5), [Math.abs(c) * .5 + .06, 1.2, Math.abs(s) * .5 + .06], 1); }
  S.poly(8, [[.44, 2.2], [.05, 5.7]]); for (let k = 0; k < 4; k++) for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + Math.PI / 4, y = 2.9 + k * .62, r = .44 * (1 - (y - 2.2) / 3.6) + .06; S.box([Math.sin(a) * r, y, Math.cos(a) * r], [.17, .17, .17], 0, [.6, a, .6]); }
  A.poly(8, [[.06, 5.55], [.2, 5.72], [.2, 5.84], [.07, 5.98], [.05, 6.1], [.16, 6.28], [.16, 6.42], [0, 6.95]]); return [S.build(), A.build()]; }
/** one course of an octagonal / polygonal spire: stone frustum with a drip lip, plus gold crocketed ribs */
export function spireRing(n, r0, r1, h, { lip = .14, crockets = 2, rib = .16, bands = 1 } = {}) { const S = new Geo(), A = new Geo(), pr = [[0, 0], [r0 + lip, 0, 1], [r0 + lip, .2], [r0, .34]]; for (let b = 1; b < bands; b++) { const t = b / bands, r = r0 + (r1 - r0) * t, y = .34 + (h - .34) * t; pr.push([r, y], [r + .07, y + .01]); } pr.push([r1, h], [0, h]); S.poly(n, pr); const k = 1 / Math.cos(Math.PI / n);
  for (let i = 0; i < n; i++) { const a = (i + .5) / n * Math.PI * 2, s = Math.sin(a), c = Math.cos(a), P = (r, y, t) => [s * r + c * t, y, c * r - s * t]; const R0 = r0 * k, R1 = r1 * k, w = rib / 2; A.quad(P(R0 + rib, .1, -w), P(R0 + rib, .1, w), P(R1 + rib, h, w), P(R1 + rib, h, -w)); A.quad(P(R0 - .1, .1, w), P(R1 - .1, h, w), P(R1 + rib, h, w), P(R0 + rib, .1, w)); A.quad(P(R0 - .1, .1, -w), P(R0 + rib, .1, -w), P(R1 + rib, h, -w), P(R1 - .1, h, -w));
    for (let j = 0; j < crockets; j++) { const t = (j + .6) / crockets, r = R0 + (R1 - R0) * t + rib * 1.3, y = h * t; A.box([s * r, y, c * r], [rib * 1.5, rib * 1.9, rib * 1.5], 0, [.5, a, 0]); } } return [S.build(), A.build()]; }
export const drumGeo = (n, r, h, lip = .05) => new Geo().poly(n, [[0, 0], [r - lip, 0, 1], [r, lip], [r, h - lip, 1], [r - lip, h], [0, h]]).build();
export const capGeo = () => new Geo().poly(8, [[0, 0], [1, 0], [1, .25], [1.25, .5], [1.25, .85, 1], [1, 1], [0, 1]]).build();
export const crestGeo = () => { const G = new Geo(); G.box([0, .12, 0], [1, .24, .22]); G.poly(4, [[.1, .24], [.07, .5], [.2, .72], [.05, .95], [0, 1.3]]); for (const s of [-1, 1]) G.box([s * .27, .5, 0], [.12, .55, .12], 0, [0, 0, s * .6]); return G.build(); };
/** the keystone: orb, knop and a flared cross with raised inner fillet and a red enamel boss (separate) */
export function finialGeo(n = 16) { const G = new Geo(); G.poly(n, [[.0, -.4], [.95, -.4, 1], [1.05, -.1], [.8, .12], [.5, .3], [.42, .62], [.62, .8], [.62, .95], [.45, 1.05], [.78, 1.35], [.92, 1.75], [.78, 2.15], [.42, 2.45], [.3, 2.6], [.44, 2.75], [.3, 2.92]]);
  const arm = (L, a, cy) => { const w0 = .2, w1 = .42, z = .24, b = .07; const ca = Math.cos(a), sa = Math.sin(a), P = (u, v, d) => [u * ca - v * sa, cy + u * sa + v * ca, d]; const o = [[0, -w0], [L * .72, -w0], [L * .9, -w1], [L, -w1], [L * 1.08, 0], [L, w1], [L * .9, w1], [L * .72, w0], [0, w0]]; const ins = o.map(([u, v]) => [u - (u > L * .8 ? b : 0), v * (1 - b / Math.max(.2, Math.abs(v) || 1))]);
    for (const s of [1, -1]) { const F = ins.map(([u, v]) => P(u, v, z * s)), E = o.map(([u, v]) => P(u, v, (z - b) * s)); for (let i = 0; i + 1 < o.length; i++) { const q = [E[i], E[i + 1], F[i + 1], F[i]]; G.quad(...(s > 0 ? q : q.reverse()), 1); const t = [P(L * .45, 0, z * s), F[i], F[i + 1]]; G.tri(...(s > 0 ? t : t.reverse())); } } for (let i = 0; i + 1 < o.length; i++) G.quad(P(...o[i], -(z - b)), P(...o[i + 1], -(z - b)), P(...o[i + 1], z - b), P(...o[i], z - b)); };
  const cy = 5.7; arm(2.75, -Math.PI / 2, cy); arm(1.9, Math.PI / 2, cy); arm(1.6, 0, cy); arm(1.6, Math.PI, cy); return G.build(); }
/** s04's cornerstone cross: raised frame band, glowing groove, faceted ridge. z = 0 is the stone face. returns [gold, groove] */
export function cornerCross(k = 1) { const G = new Geo(), H = new Geo(), a = .125 * k, top = .8 * k, bot = -.86 * k, arm = .57 * k, cy = .27 * k; const o = (g, z) => [[-a - g, top + g], [-a - g, cy + a + g], [-arm - g, cy + a + g], [-arm - g, cy - a - g], [-a - g, cy - a - g], [-a - g, bot - g], [a + g, bot - g], [a + g, cy - a - g], [arm + g, cy - a - g], [arm + g, cy + a + g], [a + g, cy + a + g], [a + g, top + g]].map(p => [...p, z]);
  G.loft([o(.075, -.12), o(.075, .045), o(.055, .07), o(.02, .07), o(0, .045), o(0, -.03)], true); H.quad([-a, bot, -.02], [a, bot, -.02], [a, top, -.02], [-a, top, -.02]); for (const s of [-1, 1]) { const x0 = s < 0 ? -arm : a, x1 = s < 0 ? -a : arm; H.quad([x0, cy - a, -.02], [x1, cy - a, -.02], [x1, cy + a, -.02], [x0, cy + a, -.02]); }
  const w = a - .045 * k, hR = .062 * k, z0 = -.01, O = [0, cy, z0 + hR]; for (const [dx, dy, len] of [[0, 1, top - .045 * k - cy], [0, -1, cy - bot - .045 * k], [1, 0, arm - .045 * k], [-1, 0, arm - .045 * k]]) { const P = (s, u, z) => [dx * u - dy * s, cy + dy * u + dx * s, z], E = P(0, len - w, z0 + hR), A = P(w, w, z0), B = P(w, len, z0), C = P(-w, len, z0), D = P(-w, w, z0); G.quad(O, E, B, A).tri(E, C, B); G.quad(O, D, C, E); }
  const g = G.build(), n = g.attributes.normal, p = g.attributes.position, f = g.attributes.fn; for (let i = 0; i < n.count; i += 3) { if (p.getZ(i) > -.03 && n.getZ(i) < -.01) { for (const t of [p, n, f]) { const x = t.array, a1 = (i + 1) * 3, b1 = (i + 2) * 3; for (let q = 0; q < 3; q++) { const y = x[a1 + q]; x[a1 + q] = x[b1 + q]; x[b1 + q] = y; } } for (let q = 0; q < 9; q++) { n.array[i * 3 + q] *= -1; f.array[i * 3 + q] *= -1; } } } return [g, H.build()]; }
