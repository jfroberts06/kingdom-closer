// Elliott brand kit: their real logos (traced from the company's files into assets/brand.json) as 3D geometry, plus the hooded soldier.
import { THREE, BufferGeometryUtils, mat, tex, rng } from './lib.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
export const BR = { orange: '#fa4616', copper: '#c47229', navy: '#031f2c', white: '#f4f3f1', iron: '#1b1c1e', ember: '#ff7a2e' };
let data; const cache = {};
export const loadBrand = async () => data ||= await fetch('assets/brand.json').then(r => r.json());
const toShape = s => { const S = new THREE.Shape(s.o.map(p => new THREE.Vector2(...p))); S.holes = s.h.map(h => new THREE.Path(h.map(p => new THREE.Vector2(...p)))); return S; };
/** flat THREE.Shape list. mark: 'army' {elliott, star, army, reg} | 'lion' {sil, navy, orange, face} | 'group' {sil, navy, orange, face, elliott, small}. One entry per letter / patch, left to right.
 *  Units: army & group: 1 = cap height of ELLIOTT (army lockup is about 12.7 wide, group about 7.6). lion: 1 = its height (.61 wide). Origin = centre of the whole mark. Await loadBrand() first. */
export const shapes = (mark, part) => data[mark][part].map(toShape);
/** extruded, bevelled geometry. each: true -> array of one geometry per letter (still in lockup position) for letter-by-letter animation. Back face at z=0, front at z=depth. */
export function brand3D(mark, part, { depth = .22, bevel = .018, bevelSegments = 2, each = false } = {}) {
  const g = shapes(mark, part).map(s => { const q = new THREE.ExtrudeGeometry(s, { depth: Math.max(.001, depth - 2 * bevel), bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel * .8, bevelOffset: -bevel * .8, bevelSegments, curveSegments: 4 }); q.translate(0, 0, bevel); return q; });
  return each ? g : BufferGeometryUtils.mergeGeometries(g); }
/** regular 5-point star like the one in the logo, point up, outer radius R */
export function starShape(R = 1, k = .382, rot = 0) { const s = new THREE.Shape(); for (let i = 0; i < 10; i++) { const a = Math.PI / 2 + rot + i * Math.PI / 5, r = i % 2 ? R * k : R; s[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); } s.closePath(); return s; }
/** faceted (raised-ridge) military star: 10 flat facets rising to a centre peak. Front faces +z, back at z=0 */
export function facetStar(R = 1, h = .22, rim = .06) { const p = [], P = i => { const a = Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? R * .382 : R; return [Math.cos(a) * r, Math.sin(a) * r]; };
  for (let i = 0; i < 10; i++) { const [x0, y0] = P(i), [x1, y1] = P(i + 1); p.push(x0, y0, rim, x1, y1, rim, 0, 0, rim + h, x0, y0, 0, x1, y1, 0, x1, y1, rim, x0, y0, 0, x1, y1, rim, x0, y0, rim, x1, y1, 0, x0, y0, 0, 0, 0, 0); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(p.filter((_, i) => i % 3 < 2), 2)); g.computeVertexNormals(); return g; }
/** point-in-star / distance helper for layouts: signed distance (negative inside) to a point-up star of radius R in the xy plane */
export function sdStar(x, y, R = 1, k = .382) { const an = Math.PI / 5; let a = Math.atan2(x, y); a = Math.abs(((a % (2 * an)) + 3 * an) % (2 * an) - an); const r = Math.hypot(x, y), px = r * Math.sin(a), py = r * Math.cos(a), ax = 0, ay = R, bx = R * k * Math.sin(an), by = R * k * Math.cos(an);
  const ex = bx - ax, ey = by - ay, wx = px - ax, wy = py - ay, q = Math.min(1, Math.max(0, (wx * ex + wy * ey) / (ex * ex + ey * ey))), d = Math.hypot(wx - ex * q, wy - ey * q); return (ex * wy - ey * wx) > 0 ? d : -d; }
/** lion head relief as one Group, 1 unit tall, facing +z: mane base plate, raised two-tone mane, raised face. Pass your own materials. */
export function lionRelief({ depth = .05, step = .03, bevel = .006, mane, light, face } = {}) { const G = new THREE.Group(), add = (part, m, z, d) => { const x = new THREE.Mesh(brand3D('lion', part, { depth: d, bevel, bevelSegments: 2 }), m); x.position.z = z; x.castShadow = x.receiveShadow = true; G.add(x); return x; };
  add('navy', mane, 0, depth); add('orange', light ?? mane, 0, depth + step * .5); add('face', face ?? mane, 0, depth + step); return G; }
/** soldier geometry, feet at y=0, 1.87 tall, facing +z. Vertex colours darken the face inside the hood. lod 0: 14k tris hero, 1: 1.5k mid, 2: 260 crowd */
export async function soldier(lod = 0) { if (!cache.s) { const g = await new GLTFLoader().loadAsync('assets/soldier.glb'); cache.s = {}; g.scene.updateMatrixWorld(true); g.scene.traverse(o => { if (o.isMesh) { const q = o.geometry.clone().applyMatrix4(o.matrixWorld); if (!q.attributes.normal) q.computeVertexNormals(); const P = q.attributes.position, c = new Float32Array(P.count * 3); for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i), r = Math.hypot(x / .078, (y - 1.672) / .105), k = P.getZ(i) > -.03 && y > 1.5 ? Math.min(1, Math.max(.012, (r - .86) / .2)) : y < .125 ? .55 : 1; c.fill(k, i * 3, i * 3 + 3); } q.setAttribute('color', new THREE.BufferAttribute(c, 3)); cache.s[o.name] = q; } }); } return cache.s['S' + lod]; }
export const bmat = {
  /** black heavyweight cotton: matte, with a soft edge sheen so silhouettes read in the dark */
  cloth: (o = {}) => new THREE.MeshPhysicalMaterial({ color: '#1a1b1e', vertexColors: true, envMapIntensity: .6, roughness: .95, metalness: 0, sheen: 1, sheenRoughness: .42, sheenColor: new THREE.Color('#2f3238'), ...o }),
  /** cast iron, like a gym plate */
  iron: (o = {}, r = 1) => { const b = tex.rock(); const n = b.normalMap.clone(); n.repeat.set(r, r); n.needsUpdate = true; return new THREE.MeshStandardMaterial({ color: '#3a3c40', metalness: .85, roughness: .52, normalMap: n, normalScale: new THREE.Vector2(.35, .35), ...o }); },
  /** satin white enamel for the logo letters */
  white: (o = {}) => new THREE.MeshPhysicalMaterial({ color: BR.white, roughness: .34, metalness: 0, clearcoat: .6, clearcoatRoughness: .2, ...o }),
  /** the star / brand orange, painted metal */
  orange: (o = {}) => new THREE.MeshPhysicalMaterial({ color: BR.orange, roughness: .32, metalness: .25, clearcoat: .8, clearcoatRoughness: .15, ...o }),
  copper: (o = {}) => new THREE.MeshPhysicalMaterial({ color: '#d5762a', roughness: .28, metalness: 1, clearcoat: .2, ...o }),
  /** raw grey concrete */
  concrete: (o = {}, r = 1) => mat.rock({ color: '#7d7f83', normalScale: new THREE.Vector2(.35, .35), ...o }, r),
};
