// s04 helper: the giant barbell plate. Rim, recessed web with two grip openings, raised hub with centre bore and steel insert (seen on the back as it falls), lion relief and stars on the face.
import { THREE, mat, tex, BufferGeometryUtils } from '../engine/lib.js';
import { BR, bmat, facetStar, lionRelief } from '../engine/brand.js';
export const PR = 2.3, SLOT = { r: 1.56, w: .165, a: .44 }, LION = 3.02;
const lathe = (pts, seg, ku, kv) => { const g = new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(...p)), seg); g.rotateX(Math.PI / 2); const u = g.attributes.uv; for (let i = 0; i < u.count; i++) u.setXY(i, u.getX(i) * ku, u.getY(i) * kv); return g; };
/** profile with crisp corners: every corner becomes a tiny two-point chamfer */
const crisp = (pts, c = .012) => pts.flatMap((p, i) => { if (!i || i === pts.length - 1) return [p]; const go = q => { const d = [q[0] - p[0], q[1] - p[1]], l = Math.hypot(...d), k = Math.min(c / l, .4); return [p[0] + d[0] * k, p[1] + d[1] * k]; }; return [go(pts[i - 1]), go(pts[i + 1])]; });
export function buildPlate() {
  const G = new THREE.Group(), add = (g, m, z = 0) => { const x = new THREE.Mesh(g, m); x.position.z = z; x.castShadow = x.receiveShadow = true; G.add(x); return x; };
  const cast = bmat.iron({ color: '#3b3d42', metalness: .55, roughness: .56, normalScale: new THREE.Vector2(.36, .36) }, 1.9), rimM = bmat.iron({ color: '#868a92', metalness: .85, roughness: .33, normalScale: new THREE.Vector2(.26, .26) }, 1), steel = mat.steel({ color: '#c9ced8' }, 1);
  // outer rim: a deep rolled lip with a machined groove
  const half = [[1.90, .105], [1.965, .205], [2.03, .265], [2.115, .272], [2.125, .245], [2.155, .245], [2.165, .272], [2.235, .262], [2.285, .215], [PR, .14]], prof = [...half, ...half.map(([r, z]) => [r, -z]).reverse()];
  add(lathe(crisp(prof), 168, 14, 2.4), rimM);
  // web with two grip openings
  const web = new THREE.Shape(); web.absarc(0, 0, 1.95, 0, Math.PI * 2); const bore = new THREE.Path(); bore.absarc(0, 0, .31, 0, Math.PI * 2, true); web.holes.push(bore);
  for (const s of [0, Math.PI]) { const h = new THREE.Path(), { r, w, a } = SLOT; h.absarc(0, 0, r + w, s - a, s + a, false); h.absarc(Math.cos(s + a) * r, Math.sin(s + a) * r, w, s + a, s + a + Math.PI, false); h.absarc(0, 0, r - w, s + a, s - a, true); h.absarc(Math.cos(s - a) * r, Math.sin(s - a) * r, w, s - a + Math.PI, s - a + Math.PI * 2, false); web.holes.push(h); }
  add(new THREE.ExtrudeGeometry(web, { depth: .17, bevelEnabled: true, bevelThickness: .03, bevelSize: .03, bevelOffset: -.03, bevelSegments: 3, curveSegments: 40 }), cast, -.085);
  // raised lips round the grips, a hub flange on both faces, the bore and its steel insert
  for (const s of [1, -1]) { const q = [[1.17, .10], [1.185, .15], [1.235, .15], [1.25, .10]].map(([r, z]) => [r, z * s]); add(lathe(s > 0 ? q : q.reverse(), 120, 8, .3), rimM);
    const hub = [[.30, .10], [.30, .255], [.60, .235], [.70, .10]].map(([r, z]) => [r, z * s]); if (s < 0) add(lathe(crisp(hub, .02).reverse(), 72, 4, .6), cast); }
  const ins = [[.255, .29], [.33, .29], [.375, .25], [.375, .10]]; add(lathe(crisp([...ins.map(([r, z]) => [r, -z]).reverse(), [.255, .09], [.255, -.28]], .01), 64, 3, .8), steel).material.side = THREE.DoubleSide;
  add(new THREE.CylinderGeometry(.72, .72, .06, 48).rotateX(Math.PI / 2), cast, .115);
  // the lion, in its own colours, across the face
  const nm = tex.rock().normalMap.clone(); nm.repeat.set(4.6, 4.6); nm.needsUpdate = true; const paint = (color, metalness, roughness, k) => new THREE.MeshStandardMaterial({ color, metalness, roughness, normalMap: nm, normalScale: new THREE.Vector2(k, k) }), front = m => { m.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace('getPointLightInfo( pointLight, geometryPosition, directLight );', 'getPointLightInfo( pointLight, geometryPosition, directLight ); directLight.color*=0.;')); }; return m; };   // the fire stands behind the plate, so it must not light the relief on the front
  const lion = lionRelief({ depth: .036, step: .026, bevel: .009, mane: front(paint('#0c3c58', .72, .33, .10)), light: front(paint('#cf6a26', .82, .30, .09)), face: front(paint('#cbc8c2', .08, .38, .05)) }); lion.scale.set(LION, LION, LION * 1.7); lion.position.set(.02, .0, .10); G.add(lion);
  const st = facetStar(.215, .07, .035), sm = front(new THREE.MeshStandardMaterial({ color: '#e8430f', metalness: .5, roughness: .36 })); for (const a of [47, 133, 227, 313]) { const s = add(st, sm, .11); s.position.x = Math.cos(a * Math.PI / 180) * 1.59; s.position.y = Math.sin(a * Math.PI / 180) * 1.59; }
  return { group: G, lion, mats: { cast, rimM, steel } }; }
