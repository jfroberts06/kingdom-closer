// Shared toolbox for every shot. Everything here is deterministic (seeded).
import * as THREE from 'three';
import { TTFLoader } from 'three/addons/loaders/TTFLoader.js';
import { Font } from 'three/addons/loaders/FontLoader.js';
import { TextGeometry } from 'three/addons/geometries/TextGeometry.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { SimplexNoise } from 'three/addons/math/SimplexNoise.js';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
export { THREE, RoundedBoxGeometry, BufferGeometryUtils };

export const PAL = { black:'#0a0a0c', ink:'#111113', stone:'#19191b', steel:'#28282c', gold:'#c9a227', goldHot:'#ff7a2e', orange:'#fa4616', copper:'#c47229', navy:'#031f2c',
  red:'#e3483f', oxblood:'#5c1f1a', white:'#f5f5f4', grey:'#9a9a9e', dawn:'#ffb070', night:'#0b1020' };

export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const remap = (x, a, b, c = 0, d = 1) => c + (d - c) * clamp((x - a) / (b - a));
export const smooth = (x, a = 0, b = 1) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const ease = {
  inQuad: t => t * t, outQuad: t => 1 - (1 - t) ** 2, inOutQuad: t => t < .5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2,
  inCubic: t => t ** 3, outCubic: t => 1 - (1 - t) ** 3, inOutCubic: t => t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2,
  inExpo: t => t <= 0 ? 0 : 2 ** (10 * t - 10), outExpo: t => t >= 1 ? 1 : 1 - 2 ** (-10 * t),
  outBack: (t, s = 1.70158) => 1 + (s + 1) * (t - 1) ** 3 + s * (t - 1) ** 2,
  outBounce: t => { const n = 7.5625, d = 2.75; if (t < 1 / d) return n * t * t; if (t < 2 / d) return n * (t -= 1.5 / d) * t + .75; if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + .9375; return n * (t -= 2.625 / d) * t + .984375; },
};
export function rng(seed = 1) { let a = (seed * 2654435761) >>> 0; const f = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  f.range = (a, b) => a + (b - a) * f(); f.pick = arr => arr[Math.floor(f() * arr.length)]; f.sign = () => f() < .5 ? -1 : 1;
  f.dir = () => { const z = f() * 2 - 1, p = f() * Math.PI * 2, r = Math.sqrt(1 - z * z); return new THREE.Vector3(r * Math.cos(p), z, r * Math.sin(p)); }; return f; }
const simplex = new SimplexNoise({ random: rng(77) });
export const noise2 = (x, y) => simplex.noise(x, y);
export const noise3 = (x, y, z) => simplex.noise3d(x, y, z);
export const fbm3 = (x, y, z, o = 4) => { let s = 0, a = .5; for (let i = 0; i < o; i++) { s += a * noise3(x, y, z); x *= 2.03; y *= 2.03; z *= 2.03; a *= .5; } return s; };
/** Handheld / heavy-rig camera shake. amp in world units. Pure function of t. */
export function shake(camera, t, amp = .02, freq = 1.2, seed = 0) {
  camera.position.x += noise2(t * freq, seed + 1.3) * amp; camera.position.y += noise2(t * freq, seed + 7.7) * amp;
  camera.rotation.z += noise2(t * freq * .8, seed + 13.1) * amp * .15; }

// ---------- textures (tileable, cached) ----------
const texCache = new Map();
const cached = (k, f) => { if (!texCache.has(k)) texCache.set(k, f()); return texCache.get(k); };
function tileNoise(size, freq, oct, seed) { // tileable value-noise fbm, returns Float32Array 0..1
  const out = new Float32Array(size * size); let amp = 1, tot = 0;
  for (let o = 0; o < oct; o++) { const n = Math.min(size, freq << o), r = rng(seed + o * 17), g = new Float32Array(n * n); for (let i = 0; i < n * n; i++) g[i] = r();
    for (let y = 0; y < size; y++) { const fy = y / size * n, y0 = fy | 0, y1 = (y0 + 1) % n; let ty = fy - y0; ty = ty * ty * (3 - 2 * ty);
      for (let x = 0; x < size; x++) { const fx = x / size * n, x0 = fx | 0, x1 = (x0 + 1) % n; let tx = fx - x0; tx = tx * tx * (3 - 2 * tx);
        const a = g[y0 * n + x0], b = g[y0 * n + x1], c = g[y1 * n + x0], d = g[y1 * n + x1]; out[y * size + x] += amp * (a + (b - a) * tx + (c - a + (a - b - c + d) * tx) * ty); } }
    tot += amp; amp *= .5; }
  for (let i = 0; i < out.length; i++) out[i] /= tot; return out; }
function toTex(size, fn, srgb = false) { const d = new Uint8Array(size * size * 4); for (let i = 0; i < size * size; i++) { const c = fn(i % size, (i / size) | 0, i); d[i * 4] = clamp(c[0]) * 255; d[i * 4 + 1] = clamp(c[1]) * 255; d[i * 4 + 2] = clamp(c[2]) * 255; d[i * 4 + 3] = 255; }
  const t = new THREE.DataTexture(d, size, size); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t; }
function normalFrom(h, size, k) { return toTex(size, (x, y) => { const g = (a, b) => h[((b + size) % size) * size + (a + size) % size]; let nx = (g(x - 1, y) - g(x + 1, y)) * k, ny = (g(x, y - 1) - g(x, y + 1)) * k; const l = Math.hypot(nx, ny, 1); return [nx / l * .5 + .5, ny / l * .5 + .5, 1 / l * .5 + .5]; }); }
export const tex = {
  /** rough hewn rock: {map, normalMap, roughnessMap} */
  rock: () => cached('rock', () => { const S = 512, a = tileNoise(S, 6, 7, 3), b = tileNoise(S, 14, 4, 9), h = a.map((v, i) => { const c = Math.abs(b[i] - .5) * 2; return v * 1.0 + Math.min(c * 3, 1) * .18; });
    return { map: toTex(S, (x, y, i) => { const v = .55 + (h[i] - .55) * 1.6; return [v, v * .985, v * .96]; }, true), normalMap: normalFrom(h, S, 9), roughnessMap: toTex(S, (x, y, i) => { const v = clamp(.62 + (a[i] - .5) * .9); return [v, v, v]; }) }; }),
  /** black marble with gold veins: {map, roughnessMap, metalnessMap} */
  marble: () => cached('marble', () => { const S = 512, a = tileNoise(S, 3, 6, 21), b = tileNoise(S, 4, 5, 44); const vein = i => Math.pow(1 - Math.min(1, Math.abs(a[i] - .5 + (b[i] - .5) * .5) * 26), 3);
    return { map: toTex(S, (x, y, i) => { const v = Math.max(0, vein(i)), g = .055 + (b[i] - .5) * .09; return [lerp(g, .86, v), lerp(g, .62, v), lerp(g * 1.08, .24, v)]; }, true), roughnessMap: toTex(S, (x, y, i) => { const v = .16 + (a[i] - .5) * .12 + Math.max(0, vein(i)) * .15; return [v, v, v]; }), metalnessMap: toTex(S, (x, y, i) => { const v = Math.max(0, vein(i)); return [v, v, v]; }) }; }),
  /** hammered metal normal map */
  hammered: () => cached('hammered', () => { const S = 512, h = new Float32Array(S * S).fill(1), r = rng(5); for (let k = 0; k < 420; k++) { const cx = r() * S, cy = r() * S, R = 14 + r() * 16; for (let y = -R | 0; y <= R; y++) for (let x = -R | 0; x <= R; x++) { const d = Math.hypot(x, y) / R; if (d < 1) { const i = (((cy + y | 0) + S) % S) * S + ((cx + x | 0) + S) % S; h[i] = Math.min(h[i], .55 + .45 * d * d); } } } return normalFrom(h, S, 5); }),
  /** micro-scratched metal: normal + roughness */
  brushed: () => cached('brushed', () => { const S = 512, r = rng(8), h = new Float32Array(S * S); for (let y = 0; y < S; y++) { let v = r(); for (let x = 0; x < S; x++) { if (r() < .02) v = r(); h[y * S + x] = v; } } return { normalMap: normalFrom(h, S, .7), roughnessMap: toTex(S, (x, y, i) => { const v = .28 + h[i] * .22; return [v, v, v]; }) }; }),
  noise: () => cached('noise', () => { const a = tileNoise(256, 4, 6, 60), b = tileNoise(256, 8, 5, 61), c = tileNoise(256, 16, 4, 62); return toTex(256, (x, y, i) => [a[i], b[i], c[i]]); }),
  /** soft radial sprite, for particles and glows */
  glow: () => cached('glow', () => { const S = 128, d = new Uint8Array(S * S * 4); for (let i = 0; i < S * S; i++) { const x = (i % S + .5) / S * 2 - 1, y = ((i / S | 0) + .5) / S * 2 - 1, r = Math.hypot(x, y), v = Math.pow(clamp(1 - r), 2.4); d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 255; d[i * 4 + 3] = v * 255; } const t = new THREE.DataTexture(d, S, S); t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true; return t; }),
};
const rep = (t, r) => { const c = t.clone(); c.repeat.set(r, r); c.needsUpdate = true; return c; };
// ---------- materials (each call returns a NEW material you may tweak) ----------
export const mat = {
  gold: (o = {}) => new THREE.MeshPhysicalMaterial({ color: '#f0b445', metalness: 1, roughness: .2, clearcoat: .25, clearcoatRoughness: .15, ...o }),
  goldHammered: (o = {}, r = 2) => new THREE.MeshStandardMaterial({ color: '#e9a93c', metalness: 1, roughness: .27, normalMap: rep(tex.hammered(), r), normalScale: new THREE.Vector2(.7, .7), ...o }),
  goldBrushed: (o = {}, r = 1) => { const b = tex.brushed(); return new THREE.MeshStandardMaterial({ color: '#e9ad42', metalness: 1, roughness: 1, normalMap: rep(b.normalMap, r), roughnessMap: rep(b.roughnessMap, r), ...o }); },
  steel: (o = {}, r = 1) => { const b = tex.brushed(); return new THREE.MeshStandardMaterial({ color: '#8d9098', metalness: 1, roughness: 1, normalMap: rep(b.normalMap, r), roughnessMap: rep(b.roughnessMap, r), ...o }); },
  rock: (o = {}, r = 1) => { const b = tex.rock(); return new THREE.MeshStandardMaterial({ color: '#6b6763', roughness: 1, map: rep(b.map, r), normalMap: rep(b.normalMap, r), roughnessMap: rep(b.roughnessMap, r), ...o }); },
  darkRock: (o = {}, r = 1) => mat.rock({ color: '#2c2a2b', ...o }, r),
  marble: (o = {}, r = 1) => { const b = tex.marble(); return new THREE.MeshPhysicalMaterial({ map: rep(b.map, r), roughness: 1, roughnessMap: rep(b.roughnessMap, r), metalness: 1, metalnessMap: rep(b.metalnessMap, r), clearcoat: .6, clearcoatRoughness: .08, ...o }); },
  enamel: (o = {}) => new THREE.MeshPhysicalMaterial({ color: '#8f1a14', roughness: .35, clearcoat: 1, clearcoatRoughness: .06, ...o }),
  gem: (o = {}) => new THREE.MeshPhysicalMaterial({ color: '#c0140e', roughness: .03, metalness: .1, clearcoat: 1, clearcoatRoughness: .02, emissive: '#5a0400', emissiveIntensity: .7, flatShading: true, ...o }),
  /** glowing material. intensity 2-10 blooms strongly. */
  emit: (color = PAL.goldHot, intensity = 4, o = {}) => new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), ...o }),
};
/** World-space UVs (triplanar-ish box projection) for any geometry, so rock/marble do not stretch. Call before use. */
export function boxUV(geo, scale = 1) { const g = geo.index ? geo.toNonIndexed() : geo; g.computeVertexNormals(); const p = g.attributes.position, n = g.attributes.normal, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i += 3) { const ax = Math.abs(n.getX(i) + n.getX(i + 1) + n.getX(i + 2)), ay = Math.abs(n.getY(i) + n.getY(i + 1) + n.getY(i + 2)), az = Math.abs(n.getZ(i) + n.getZ(i + 1) + n.getZ(i + 2));
    for (let k = i; k < i + 3; k++) { const x = p.getX(k), y = p.getY(k), z = p.getZ(k); const [u, v] = ax > ay && ax > az ? [z, y] : ay > az ? [x, z] : [x, y]; uv[k * 2] = u * scale; uv[k * 2 + 1] = v * scale; } }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); return g; }

// ---------- text ----------
const fonts = {};
export async function loadFonts() { const L = new TTFLoader(); const load = f => new Promise((ok, no) => L.load(`assets/${f}.ttf`, j => ok(new Font(j)), undefined, no));
  [fonts.anton, fonts.mont, fonts.stencil] = await Promise.all([load('Anton-Regular'), load('Montserrat-ExtraBold'), load('BlackOpsOne-Regular')]); }
/** Extruded, bevelled, CENTERED text geometry. font: 'anton' (headline) | 'mont' (Montserrat ExtraBold, like the logo) | 'stencil' (Black Ops One, army stencil). */
export function text3D(str, { size = 1, depth = .25, font = 'anton', bevel = .02, bevelSegments = 3, curveSegments = 6, letterSpacing = 0 } = {}) {
  const mk = s => new TextGeometry(s, { font: fonts[font], size, depth, curveSegments, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel * .8, bevelSegments });
  let g; if (!letterSpacing) g = mk(str); else { const parts = []; let x = 0; for (const ch of str) { if (ch === ' ') { x += size * .32 + letterSpacing; continue; } const c = mk(ch); c.computeBoundingBox(); c.translate(x - c.boundingBox.min.x, 0, 0); x += c.boundingBox.max.x - c.boundingBox.min.x + letterSpacing; parts.push(c); } g = BufferGeometryUtils.mergeGeometries(parts); }
  g.computeBoundingBox(); const b = g.boundingBox; g.translate(-(b.min.x + b.max.x) / 2, -(b.min.y + b.max.y) / 2, -(b.min.z + b.max.z) / 2); g.computeBoundingBox(); return g; }

// ---------- lighting ----------
/** Spot light with good shadow defaults. Use ONE shadow-casting light per shot if you can (cost). */
export function spot({ color = '#ffd9a0', intensity = 600, pos = [6, 10, 6], target = [0, 0, 0], angle = .5, penumbra = .6, shadow = true, map = 2048, distance = 0 } = {}) {
  const l = new THREE.SpotLight(color, intensity, distance, angle, penumbra); l.position.set(...pos); l.target.position.set(...target); l.castShadow = shadow; l.shadow.mapSize.set(map, map); l.shadow.bias = -.0004; l.shadow.normalBias = .03; l.shadow.radius = 4; const g = new THREE.Group(); g.add(l, l.target); g.light = l; return g; }
/** Fake volumetric beam: additive cone from `pos` toward `target`. returns mesh; mesh.material.uniforms.uI.value = intensity, .uT.value = time */
export function beam({ pos = [0, 10, 0], target = [0, 0, 0], radius = 3, topRadius = .15, color = '#ffcf87', intensity = .35 } = {}) {
  const a = new THREE.Vector3(...pos), b = new THREE.Vector3(...target), h = a.distanceTo(b); const g = new THREE.CylinderGeometry(topRadius, radius, h, 48, 1, true); g.translate(0, -h / 2, 0);
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uC: { value: new THREE.Color(color) }, uI: { value: intensity }, uT: { value: 0 }, uN: { value: tex.noise() } },
    vertexShader: `varying vec2 vUv; varying vec3 vN, vV, vW; void main(){ vUv=uv; vN=normalize(normalMatrix*normal); vec4 mv=modelViewMatrix*vec4(position,1.); vV=normalize(-mv.xyz); vW=(modelMatrix*vec4(position,1.)).xyz; gl_Position=projectionMatrix*mv; }`,
    fragmentShader: `uniform vec3 uC; uniform float uI,uT; uniform sampler2D uN; varying vec2 vUv; varying vec3 vN,vV,vW; void main(){ float f=pow(abs(dot(normalize(vN),normalize(vV))),2.2); float n=texture2D(uN,vW.xy*.06+vec2(uT*.012,-uT*.02)).r; float a=f*smoothstep(0.,.55,vUv.y)*smoothstep(1.,.93,vUv.y)*(.45+n)*uI; gl_FragColor=vec4(uC*a,a); }` });
  const M = new THREE.Mesh(g, m); M.position.copy(a); M.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), b.clone().sub(a).normalize()); M.renderOrder = 5; return M; }
/** GPU particles whose motion is a pure function of time. `sim` is GLSL that edits: vec3 p (start pos), float s (size), float a (alpha), vec3 c (color); it can read vec4 rnd (4 randoms 0..1), float t, sampler2D-free. */
export function particles({ count = 2000, seed = 1, box = [10, 6, 10], center = [0, 0, 0], size = .05, color = PAL.goldHot, intensity = 2, sim = 'p.y += sin(t*.4+rnd.x*40.)*.3; p.x += t*.1*(rnd.y-.5);', additive = true } = {}) {
  const r = rng(seed), p = new Float32Array(count * 3), q = new Float32Array(count * 4); for (let i = 0; i < count; i++) { for (let k = 0; k < 3; k++) p[i * 3 + k] = center[k] + (r() - .5) * box[k]; for (let k = 0; k < 4; k++) q[i * 4 + k] = r(); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('rnd', new THREE.BufferAttribute(q, 4));
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, uniforms: { t: { value: 0 }, uS: { value: size }, uC: { value: new THREE.Color(color).multiplyScalar(intensity) }, uA: { value: 1 }, uH: { value: 1080 }, uMap: { value: tex.glow() } },
    vertexShader: `attribute vec4 rnd; uniform float t,uS,uH,uA; uniform vec3 uC; varying vec3 vC; varying float vA; void main(){ vec3 p=position; float s=uS*(.4+rnd.w); float a=uA; vec3 c=uC; ${sim} vC=c; vA=a; vec4 mv=modelViewMatrix*vec4(p,1.); gl_Position=projectionMatrix*mv; gl_PointSize=clamp(s*projectionMatrix[1][1]*uH*.5/max(.01,-mv.z)*2.,0.,uH*.25); }`,
    fragmentShader: `uniform sampler2D uMap; varying vec3 vC; varying float vA; void main(){ float k=texture2D(uMap,gl_PointCoord).a*vA; if(k<.002) discard; gl_FragColor=vec4(vC*k,k); }` });
  const P = new THREE.Points(g, m); P.frustumCulled = false; P.isShotParticles = true; P.setTime = t => { m.uniforms.t.value = t; }; return P; }
/** Big gradient sky dome. */
export function sky({ top = '#05060a', mid = '#0f0d12', bottom = '#2a1408', glow = '#ff9a4a', glowDir = [0, .02, -1], glowPower = 24, glowI = 0 } = {}) {
  const m = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { a: { value: new THREE.Color(top) }, b: { value: new THREE.Color(mid) }, c: { value: new THREE.Color(bottom) }, g: { value: new THREE.Color(glow) }, d: { value: new THREE.Vector3(...glowDir).normalize() }, gp: { value: glowPower }, gi: { value: glowI } },
    vertexShader: 'varying vec3 v; void main(){ v=normalize(position); gl_Position=projectionMatrix*mat4(mat3(modelViewMatrix))*vec4(position,1.); gl_Position.z=gl_Position.w*.99999; }',
    fragmentShader: 'uniform vec3 a,b,c,g,d; uniform float gp,gi; varying vec3 v; void main(){ vec3 n=normalize(v); vec3 k=mix(b,a,smoothstep(0.,.6,n.y)); k=mix(c,k,smoothstep(-.05,.22,n.y)); float s=max(0.,dot(n,d)); k+=g*gi*(pow(s,gp)+.25*pow(s,gp*.15)); gl_FragColor=vec4(k,1.); }' });
  const M = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), m); M.scale.setScalar(50); M.frustumCulled = false; M.renderOrder = -10; return M; }
export const instanced = (geo, material, n, place) => { const m = new THREE.InstancedMesh(geo, material, n), o = new THREE.Object3D(); for (let i = 0; i < n; i++) { o.position.set(0, 0, 0); o.rotation.set(0, 0, 0); o.scale.setScalar(1); place(o, i); o.updateMatrix(); m.setMatrixAt(i, o.matrix); } m.castShadow = m.receiveShadow = true; m.frustumCulled = false; return m; };
