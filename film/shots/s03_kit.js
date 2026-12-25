// s03 toolkit: time remap, analytic rigid bodies, fracture of the wall, crack field, and the s02 board state the shot starts from.
// Wall space (u, y): the canyon of s02 unfolded flat. main board |u| < 7.4, inner pylons 7.4..9.3, wing pylons 9.3..11.3, wings 11.3..18.9.
import { THREE, RoundedBoxGeometry, BufferGeometryUtils, boxUV, rng, noise2, clamp, lerp, smooth, ease } from '../engine/lib.js';
import { layoutBoard, KIND } from './s02_board.js';
export { KIND };
export const HIT = 1, LAND = 3, G = 9.8, YT = 23.1, UW = 18.9, OX = 1.3, OY = 8.75;
export const fract = x => x - Math.floor(x), hash = (a, b = 0) => fract(Math.sin(a * 127.1 + b * 311.7 + 74.7) * 43758.5453), V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// ---------- where s02 left its walls ----------
export const A = 1, WX = 11.6 + Math.cos(A) * 15.55, WZ = .6 + Math.sin(A) * 15.55; const cA = Math.cos(A), sA = Math.sin(A), IX = WX - cA * 14.4, IZ = WZ - sA * 14.4;
const panel = (u0, u1, uc, ry, x, z) => ({ u0, u1, uc, q: new THREE.Quaternion().setFromAxisAngle(V3(0, 1, 0), ry), o: V3(x, 0, z), put(u, y, z) { return V3(u - this.uc, y, z).applyQuaternion(this.q).add(this.o); } });
export const PANELS = [panel(-7.4, 7.4, 0, 0, 0, 0), panel(11.3, UW, 11.5, -A, IX, IZ), panel(-UW, -11.3, -11.5, A, -IX, IZ)];
export const PYLONS = [[8.35, 0, 0, 8.35], [-8.35, 0, 0, -8.35], [11.6, .6, -A, 10.3], [-11.6, .6, A, -10.3]].map(([x, z, ry, uc]) => panel(uc, uc, uc, ry, x, z));
export const PLINTH = [[21.5, .25, 2.9], [20.5, .75, 2.2], [19.6, 1.25, 1.6]], RISER = [[1, 3.2, .5, .75], [.9, 2.4, 1.45, .55]];
/** ground height: the stepped plinth and the wing risers stay standing, debris lands on them */
export const ground = (x, z) => { let h = 0; const X = Math.abs(x); for (const [w, y, zf] of PLINTH) if (X < w / 2 && z < zf && z > zf - 3) h = y + .25; const dx = X - WX, dz = z - WZ, lx = dx * cA + dz * sA, lz = -dx * sA + dz * cA; if (lx > -15.25) for (const [H, D, y, zc] of RISER) if (Math.abs(lz - zc) < D / 2) h = Math.max(h, y + H / 2); return h; };

// ---------- time: violent burst, a heavy hang, then gravity gets its speed back ----------
export const T0 = .93; const K = [[T0, 4], [1.04, 3.2], [1.36, .36], [2.15, .34], [2.75, .85], [4, .74]];
export function simTime(t) { if (t <= T0) return t - T0; let s = 0; for (let i = 0; i < K.length - 1; i++) { const [a, va] = K[i], [b, vb] = K[i + 1]; if (t <= a) break; const e = Math.min(t, b), ve = lerp(va, vb, (e - a) / (b - a)); s += (va + ve) / 2 * (e - a); } return s; }

// ---------- rigid bodies ----------
const _q = new THREE.Quaternion(), _r = new THREE.Quaternion();
export class Body { // piecewise ballistic arcs with bounces
  constructor(p, q, s, v, axis, w, rest) { this.segs = []; this.p0 = p.clone(); this.q0 = q.clone(); let P = p.clone(), Q = q.clone(), V = v.clone(), A = axis.clone().normalize(), S = s, Wv = w;
    for (let k = 0; k < 5; k++) { this.segs.push({ s: S, p: P, q: Q, v: V, a: A, w: Wv }); let yf = Math.min(rest, p.y), dt = 0; for (let j = 0; j < 2; j++) { const h = Math.max(0, P.y - yf); dt = (V.y + Math.sqrt(V.y * V.y + 2 * G * h)) / G; const g = ground(P.x + V.x * dt, P.z + V.z * dt); if (!j) yf = Math.min(P.y, rest + g); }
      const P2 = V3(P.x + V.x * dt, yf, P.z + V.z * dt), Q2 = new THREE.Quaternion().setFromAxisAngle(A, Wv * dt).multiply(Q), up = -(V.y - G * dt) * (k ? .16 : .22);
      if (up < .35 || k === 4) { this.segs.push({ s: S + dt, p: P2, q: Q2, v: V3(), a: A, w: 0, rest: true }); break; }
      S += dt; P = P2; Q = Q2; V = V3(V.x * .5, up, V.z * .5); A = A.clone().add(V3(.3, .2, -.3)).normalize(); Wv *= .5; } }
  at(s, P, Q) { const g = this.segs; if (s <= g[0].s) { P.copy(this.p0); Q.copy(this.q0); return 0; } let i = g.length - 1; while (g[i].s > s) i--; const k = g[i], d = s - k.s; P.copy(k.p); Q.copy(k.q); if (k.rest) return 2; P.addScaledVector(k.v, d); P.y -= G * d * d / 2; Q.premultiply(_q.setFromAxisAngle(k.a, k.w * d)); return 1; }
  vel(s) { const g = this.segs; let i = g.length - 1; while (i > 0 && g[i].s > s) i--; const k = g[i]; return k.rest || s < k.s ? V3() : k.v.clone().setY(k.v.y - G * (s - k.s)); }
}
/** scripted heavy body: true ballistic flight from pose 0 (time s0) to pose 1 (time s1), one hard bounce, rocks to rest in pose 2 */
export class Drop {
  constructor(o) { Object.assign(this, { turns: 1, axis: V3(1, 0, 0), rise: .16, hop: .16, rock: .1, rockAxis: V3(0, 0, 1), rockW: 15, rockK: 5 }, o); const d = this.s1 - this.s0; this.v = this.p1.clone().sub(this.p0).divideScalar(d); this.v.y += G * d / 2; }
  at(s, P, Q) { const { s0, s1, p0, p1, p2, q0, q1, q2 } = this; if (s <= s0) { P.copy(p0); Q.copy(q0); return 0; }
    if (s < s1) { const d = s - s0, f = d / (s1 - s0); P.copy(p0).addScaledVector(this.v, d); P.y -= G * d * d / 2; Q.copy(q0).slerp(q1, f).premultiply(_q.setFromAxisAngle(this.axis, 2 * Math.PI * this.turns * (f - 1))); return 1; }
    const a = s - s1, u = clamp(a / this.hop); P.copy(p1).lerp(p2, ease.outQuad(clamp(a / this.hop / 1.4))); P.y += 4 * this.rise * u * (1 - u); Q.copy(q1).slerp(q2, smooth(u)); const w = Math.max(0, a - this.hop * .85); if (w > 0) Q.premultiply(_r.setFromAxisAngle(this.rockAxis, this.rock * Math.exp(-w * this.rockK) * Math.sin(w * this.rockW))); return 2; }
}

// ---------- fracture: polar impact pattern, one jagged voronoi over the whole unfolded wall so fissures run on across girders and pylons ----------
export function sites(R) { const S = []; [[.6, 5], [1.6, 10], [3.1, 15], [5, 16], [7.2, 20], [9.9, 24], [12.9, 28], [16.2, 30], [19.8, 30]].forEach(([r, n], k) => { const ph = (k > 1 ? .5 : 0) * 6.2832 / n * (k % 2); for (let i = 0; i < n; i++) { const a = ph + (i + (R() - .5) * .62) / n * 6.2832, q = r * (1 + (R() - .5) * .34); S.push([OX + Math.cos(a) * q, OY + Math.sin(a) * q]); } }); return S; }
export function fracture(S, x0, x1, y0, y1, pid) { const cells = [], edges = [];
  S.forEach((s, i) => { let poly = [[x0, y0, -1], [x1, y0, -1], [x1, y1, -1], [x0, y1, -1]]; // vertex[2] = neighbour across the edge that leaves it
    S.forEach((q, j) => { if (i === j || !poly.length) return; const nx = q[0] - s[0], ny = q[1] - s[1], c = (q[0] * q[0] + q[1] * q[1] - s[0] * s[0] - s[1] * s[1]) / 2, D = p => p[0] * nx + p[1] * ny - c, out = [];
      for (let k = 0; k < poly.length; k++) { const a = poly[k], b = poly[(k + 1) % poly.length], da = D(a), db = D(b); if (da <= 0) out.push(a); if ((da <= 0) !== (db <= 0)) { const u = da / (da - db); out.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, da <= 0 ? j : a[2]]); } } poly = out; }); if (poly.length < 3) return;
    const pts = []; for (let k = 0; k < poly.length; k++) { const a = poly[k], b = poly[(k + 1) % poly.length], j = a[2], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 1e-5) continue; if (j < 0) { pts.push([a[0], a[1]]); continue; }
      const flip = i > j, A = flip ? b : a, B = flip ? a : b, m = Math.max(2, Math.ceil(L / .34)), id = Math.min(i, j) * 197 + Math.max(i, j), line = [], nx = -(B[1] - A[1]) / L, ny = (B[0] - A[0]) / L;
      for (let u = 0; u <= m; u++) { const f = u / m, off = (u === 0 || u === m) ? 0 : ((hash(id, u) - .5) * .22 + (hash(id, u >> 1) - .5) * .24) * Math.min(1, L); line.push([clamp(A[0] + (B[0] - A[0]) * f + nx * off, x0, x1), clamp(A[1] + (B[1] - A[1]) * f + ny * off, y0, y1)]); }
      if (i < j) { const mx = (A[0] + B[0]) / 2 - OX, my = (A[1] + B[1]) / 2 - OY, ml = Math.hypot(mx, my) || 1; edges.push({ line, id, rad: Math.abs((B[0] - A[0]) * mx + (B[1] - A[1]) * my) / (L * ml) }); } if (flip) line.reverse(); for (let u = 0; u < m; u++) pts.push(line[u]); }
    let ar = 0; pts.forEach((p, k) => { const q = pts[(k + 1) % pts.length]; ar += p[0] * q[1] - q[0] * p[1]; }); if (ar > .3) cells.push({ site: s, pts, pid }); });
  return { cells, edges }; }

/** wall-space distance field of the cracks: R = 1 - dist/.4, G = arrival (0..1, 1 = only opens at the break), B = strength (radial cracks lead and are stronger) */
export function crackField(edges) { const X = 2048, Y = Math.round(X * YT / (2 * UW)), px = X / (2 * UW), d = new Uint8Array(X * Y * 4), M = .4;
  for (const e of edges) { const main = e.rad > .7, h9 = hash(e.id, 9), st = main ? .5 + .5 * h9 : .04 + .32 * h9 * h9, late = !main && hash(e.id, 3) < .42, dl = main ? hash(e.id, 5) * .05 : .1 + hash(e.id, 5) * .22; for (let k = 0; k < e.line.length - 1; k++) { const a = e.line[k], b = e.line[k + 1], vx = b[0] - a[0], vy = b[1] - a[1], ll = vx * vx + vy * vy + 1e-9;
      const xa = Math.max(0, Math.floor((Math.min(a[0], b[0]) - M + UW) * px)), xb = Math.min(X - 1, Math.ceil((Math.max(a[0], b[0]) + M + UW) * px)), ya = Math.max(0, Math.floor((Math.min(a[1], b[1]) - M) * px)), yb = Math.min(Y - 1, Math.ceil((Math.max(a[1], b[1]) + M) * px));
      for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) { const wx = (x + .5) / px - UW, wy = (y + .5) / px, u = clamp(((wx - a[0]) * vx + (wy - a[1]) * vy) / ll), D = Math.hypot(wx - a[0] - vx * u, wy - a[1] - vy * u); if (D >= M) continue; const v = (1 - D / M) * 255, i = (y * X + x) * 4; if (v > d[i]) { const r = Math.hypot(wx - OX, wy - OY), an = Math.atan2(wy - OY, wx - OX); d[i] = v; d[i + 1] = late ? 255 : clamp(r / 19 * (.8 + .5 * noise2(Math.cos(an) * 2.2, Math.sin(an) * 2.2 + 3)) + dl * Math.min(1, r / 2.5), 0, .99) * 255; d[i + 2] = st * 255; d[i + 3] = 255; } } } }
  const t = new THREE.DataTexture(d, X, Y); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t; }

/** one slab: exact jagged front, rough receding sides, smaller back. Relative to its centroid. */
export function slabGeo(cell, i) { const P = cell.pts, n = P.length; let cx = 0, cy = 0, ar = 0; for (let k = 0; k < n; k++) { const a = P[k], b = P[(k + 1) % n], c = a[0] * b[1] - b[0] * a[1]; ar += c; cx += (a[0] + b[0]) * c; cy += (a[1] + b[1]) * c; } cx /= 3 * ar; cy /= 3 * ar; ar /= 2;
  const depth = .5 + .6 * hash(i, 3), cz = -depth * .45, rings = [[0, 1], [.24, .98], [.66, .94], [1, .8]].map(([z, k], l) => P.map((p, m) => { const q = l ? k + (hash(i * 31 + m, l) - .5) * .1 * l * .6 : 1; return [cx + (p[0] - cx) * q, cy + (p[1] - cy) * q, -z * depth * (l ? .86 + .28 * hash(m + i * 7, l + 9) : 1)]; }));
  const pos = [], nor = [], uv = [], aW = [], aS = [], A = V3(), B = V3(), C = V3(), N = V3();
  const tri = (a, b, c, s) => { A.set(...a); B.set(...b); C.set(...c); N.copy(B).sub(A).cross(C.clone().sub(A)).normalize(); const ax = Math.abs(N.x), ay = Math.abs(N.y), az = Math.abs(N.z); for (const p of [a, b, c]) { pos.push(p[0] - cx, p[1] - cy, p[2] - cz); nor.push(N.x, N.y, N.z); aW.push(...p); aS.push(s); const u = az > ax && az > ay ? [p[0], p[1]] : ax > ay ? [p[2] + 3.1, p[1]] : [p[0], p[2] + 1.7]; uv.push(u[0] * .4, u[1] * .4); } };
  for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(P.map(p => new THREE.Vector2(p[0], p[1])), [])) { tri(rings[0][a], rings[0][b], rings[0][c], 0); tri(rings[3][c], rings[3][b], rings[3][a], 1); }
  for (let l = 0; l < 3; l++) for (let k = 0; k < n; k++) { const m = (k + 1) % n; tri(rings[l][k], rings[l + 1][k], rings[l + 1][m], 1); tri(rings[l][k], rings[l + 1][m], rings[l][m], 1); }
  const g = new THREE.BufferGeometry(); for (const [k, a, s] of [['position', pos, 3], ['normal', nor, 3], ['uv', uv, 2], ['aW', aW, 3], ['aS', aS, 1]]) g.setAttribute(k, new THREE.Float32BufferAttribute(a, s));
  let rad = 0; for (const p of P) rad = Math.max(rad, Math.hypot(p[0] - cx, p[1] - cy)); return { g, u: cx, y: cy, z: cz - .1, rad, area: Math.abs(ar), pid: cell.pid }; }

// ---------- the boards exactly as s02 left them: same layouts, same random stream, so every digit carries over the cut ----------
export function boardState() { const rows = { m: 'SSM SSX SMSS LSSM SSSMSS LSSMSS SMSSL SSMSS', w: 'SMSS LSSM SSMSS LSMSS SSMSSL SMSSM SSLSS' }, main = layoutBoard({ rows: rows.m, y0: 2.3 }), wing = layoutBoard({ rows: rows.w, y0: 2.3, width: 28.8 }), HY = main.rowY.find(r => r.k === 'X').y;
  const steps = [1, 3, 7, 9, 1], rowK = {}, rk = (c, id, r) => rowK[id + c.row] ??= r.pick([.35, .5, .7, 1, 1.5]), r = rng(5), out = [];
  const sm = c => { const rb = rk(c, 'm', r), d = Math.hypot(c.x * .5, c.y - HY), hero = c.k === 'X'; return { seed: Math.floor(r() * 10), step: hero ? (r(), 1) : r.pick(steps), N: hero ? 3 + (c.i * 2) % 3 : r() < .3 ? r.pick([4, 6, 8]) : 1, g: hero ? 0 : r() < .7 ? 1 : 0, delay: hero ? 0 : d * .0075, bright: hero ? 1.5 : (c.k === 'L' ? .75 : (.10 + r() ** 4 * .9 + .25 * rb * r()) * rb) * lerp(1.1, .6, clamp(d / 34)), mode: hero ? 1 : 0 }; };
  const sw = (gain, side) => c => { const rb = rk(c, 'w', r); return { seed: Math.floor(r() * 10), step: r.pick(steps), N: r() < .3 ? r.pick([4, 6, 8]) : 1, g: r() < .6 ? 1 : 0, delay: .05 + (14.4 - side * c.x) * .0085 + Math.abs(c.y - HY) * .004 + r() * .02, bright: gain * (c.k === 'L' ? .34 : (.08 + r() ** 4 * .7 + .2 * rb * r()) * rb), mode: 0 }; };
  for (const c of main.cells) out.push({ ...c, pid: 0, u: c.x, st: sm(c) }); for (const [gain, side, pid] of [[1.4, 1, 2], [1.1, -1, 1]]) { const f = sw(gain, side); for (const c of wing.cells) { const st = f(c), u = side > 0 ? c.x - 14.4 - 11.5 : c.x + 14.4 + 11.5; if (Math.abs(u) < 18.7) out.push({ ...c, pid, u, st }); } }
  const lines = { m: main, w: wing }; return { cells: out.filter(c => c.y + c.h / 2 < YT), HY, lines }; }
/** s02's split-flap clock, evaluated for one cell: current digit, next digit, flap angle 0..1, tick flash */
export function flapState(q, T, o) { const bt = (T - q.delay) * 2 + 1e-4, bn = Math.floor(bt), bu = bt - bn, N = Math.max(1, q.N + q.g * bn), cum = bn * q.N + q.g * bn * (bn - 1) * .5, gu = q.mode ? clamp((bu - .2) / .8) ** 1.2 : bu, ph = cum + N * gu, k = Math.floor(ph + 1e-4), f = clamp(ph - k), ff = q.mode ? 1 : clamp(.3 * N, 0, .95), fx = clamp((f - (1 - ff)) / ff); o.cur = (q.seed + q.step * k) % 10; o.nxt = (q.seed + q.step * (k + 1)) % 10; o.f = fx * fx; o.tick = Math.exp(-bu * 3.5) * (q.mode ? 1 : 2.4); return o; }

/** steel mullions and bars of the boards, painted in wall space: they tear with the slabs */
export function boardMap(lines) { const W = 2048, H = Math.round(W * YT / (2 * UW)), k = W / (2 * UW), c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
  const box = (u, y, w, h, g) => { x.fillStyle = `rgb(${g},${g},${g})`; x.fillRect((u - w / 2 + UW) * k, H - (y + h / 2) * k, w * k, h * k); };
  for (const [L, u0, u1] of [[lines.m, -7.2, 7.2], [lines.w, 11.5, 18.9], [lines.w, -18.9, -11.5]]) { const w = u1 - u0, uc = (u0 + u1) / 2; for (const b of L.bars) { box(uc, b[1], w, b[3] * .8, 200); box(uc, b[1] + b[3] * .3, w, b[3] * .16, 255); } for (const g of L.girders) box(uc, g[1], w, g[3], 90); for (const r of L.rowY) { const [h, cw] = KIND[r.k], tk = r.k === 'S' ? .045 : r.k === 'M' ? .08 : .15; for (let i = 0; i <= w / cw + .01; i++) { const uu = u0 > 0 || w > 9 ? u0 + i * cw : u1 - i * cw; box(uu, r.y, tk, h, 200); } } }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.NoColorSpace; t.anisotropy = 4; return t; }

// ---------- pylon drum: one 5.4 m length of s02's fluted column with its bolted collar and light tube. part: 0 shaft, 1 collar + bolts, 2 tube ----------
export function drumGeo() { const DY = 5.4, sh = new THREE.Shape(); [[-.95, -1.6], [.95, -1.6], [.95, 1.35], [.8, 1.5], [.34, 1.5], [.22, 1.3], [.22, 1.05], [-.22, 1.05], [-.22, 1.3], [-.34, 1.5], [-.8, 1.5], [-.95, 1.35]].forEach(([x, y], i) => i ? sh.lineTo(x, y) : sh.moveTo(x, y));
  const s = boxUV(new THREE.ExtrudeGeometry(sh, { depth: DY, bevelEnabled: false, steps: 1 }).rotateX(-Math.PI / 2).scale(1, 1, -1).translate(0, -DY / 2, 0), .22); { const p = s.attributes.position; for (let i = 0; i < p.count; i += 3) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i); p.setXYZ(i, p.getX(i + 1), p.getY(i + 1), p.getZ(i + 1)); p.setXYZ(i + 1, x, y, z); } s.computeVertexNormals(); }
  const parts = [], add = (g, k) => { const q = g.index ? g.toNonIndexed() : g; q.setAttribute('part', new THREE.BufferAttribute(new Float32Array(q.attributes.position.count).fill(k), 1)); parts.push(q); }; add(s, 0); add(boxUV(new RoundedBoxGeometry(2.2, .55, 3.5, 1, .05), .22), 1); add(new THREE.BoxGeometry(.1, DY, .06).translate(0, 0, 1.14), 2);
  const bolt = (x, z, ax, a) => { for (const y of [-.14, .14]) add(new THREE.CylinderGeometry(.055, .07, .06, 6).applyQuaternion(new THREE.Quaternion().setFromAxisAngle(ax, a)).translate(x, y, z), 1); }; for (const x of [-.9, -.54, .54, .9]) bolt(x, 1.76, V3(1, 0, 0), Math.PI / 2); for (const q of [-1, 1]) for (const z of [.45, 1.1, 1.5]) bolt(q * 1.11, z, V3(0, 0, 1), -q * Math.PI / 2);
  return BufferGeometryUtils.mergeGeometries(parts); }
/** a quarter of the heavy beam that clamps the hero counter, with its bolt heads */
export function beamGeo(L = 3.75) { const parts = [boxUV(new RoundedBoxGeometry(L, .32, 1, 1, .035), .22)]; for (let i = 0; i < 5; i++) { const g = new THREE.CylinderGeometry(.055, .07, .06, 6).rotateX(Math.PI / 2).translate((i - 2) * .72, 0, .51); parts.push(g.toNonIndexed()); } return BufferGeometryUtils.mergeGeometries(parts); }
