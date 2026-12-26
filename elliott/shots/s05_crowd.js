// Crowd kit for s05 (THE ARMY) and s08 (THE MARCH): one brotherhood, many bodies.
// Every man has his own height, build, stance, head turn and cloth tone; the head turn happens in the vertex shader. Level of detail, culling and light are re-dealt every frame from t alone.
import { THREE, rng, tex } from '../engine/lib.js';
import { soldier } from '../engine/brand.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
let geos;
/** S0 14k, S1 1.5k (brand kit), M 620, S2 260, F 84 triangles */
export async function crowdGeos() { if (geos) return geos; const g = await new GLTFLoader().loadAsync('assets/s05.glb'), o = { S0: await soldier(0), S1: await soldier(1), S2: await soldier(2) }; g.scene.updateMatrixWorld(true);
  g.scene.traverse(m => { if (!m.isMesh) return; const q = m.geometry.clone().applyMatrix4(m.matrixWorld); if (!q.attributes.normal) q.computeVertexNormals(); const P = q.attributes.position, c = new Float32Array(P.count * 3);
    for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i), r = Math.hypot(x / .078, (y - 1.672) / .105); c.fill(P.getZ(i) > -.03 && y > 1.5 ? Math.min(1, Math.max(.012, (r - .86) / .2)) : y < .125 ? .55 : 1, i * 3, i * 3 + 3); } q.setAttribute('color', new THREE.BufferAttribute(c, 3)); o[m.name] = q; });
  return geos = o; }
/** black cotton that answers to its own man's light. aI = (key light on him, ember on him, seed, head turn) */
export function clothMat({ color = '#3b3d42', rim = '#dfe8ff', rimI = .5, ember = '#ff5a1c', emberI = 1, amb = .3, extraV = '', extraF = '', L = [.42, 1, -.72], uniforms = {} } = {}) {
  const m = new THREE.MeshLambertMaterial({ color, vertexColors: true }), U = m.userData.U = { uRim: { value: new THREE.Color(rim).multiplyScalar(rimI) }, uEmb: { value: new THREE.Color(ember).multiplyScalar(emberI) }, uAmb: { value: amb }, uL: { value: new THREE.Vector3(...L).normalize() }, uNm: { value: tex.rock().normalMap }, ...uniforms };
  m.onBeforeCompile = s => { Object.assign(s.uniforms, U);
    s.vertexShader = 'attribute vec4 aI; varying vec4 vI; varying vec3 vOb;\n' + s.vertexShader
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n vI=aI; vOb=position; float hw=smoothstep(1.47,1.60,position.y), hc=cos(aI.w*hw), hs=sin(aI.w*hw), hn=(fract(aI.z*7.31)-.35)*.20*hw; mat2 hR=mat2(hc,-hs,hs,hc); objectNormal.xz=hR*objectNormal.xz;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n transformed.xz=hR*(transformed.xz-vec2(0.,-.01))+vec2(0.,-.01); transformed.z+=(transformed.y-1.50)*hn; transformed.y-=abs(hn)*.05; ${extraV}`);
    s.fragmentShader = 'uniform vec3 uRim,uEmb,uL; uniform float uAmb; uniform sampler2D uNm; varying vec4 vI; varying vec3 vOb;\n' + s.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      { float nk=smoothstep(24.,4.,vViewPosition.z)*.5; if(nk>.01){ vec2 q=vec2(vOb.x+vOb.z*.7,vOb.y*.8); vec3 tn=texture2D(uNm,q*.9+vI.z*3.).xyz+.6*texture2D(uNm,q*2.7+vI.z*5.).xyz-.8; normal=normalize(normal+vec3(tn.xy,0.)*nk); } }`).replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      vec3 nW=inverseTransformDirection(normal,viewMatrix); float fr=pow(1.-saturate(dot(normal,normalize(vViewPosition))),2.6);
      reflectedLight.directDiffuse*=vI.x; reflectedLight.indirectDiffuse*=mix(uAmb,1.,min(1.,vI.x));
      float hgt=smoothstep(.2,1.35,vOb.y);
      totalEmissiveRadiance+=uRim*fr*pow(saturate(dot(nW,uL)*.8+.22),1.6)*vI.x*min(1.,vColor.r);
      totalEmissiveRadiance+=uEmb*vI.y*vColor.r*(fr*1.15*saturate(.45-nW.z*.8+nW.y*.3)+.22*saturate(nW.z*.8+.2)*hgt+.30*saturate(nW.y)*hgt);
      ${extraF}`); };
  return m; }
const o3 = new THREE.Object3D(), v3 = new THREE.Vector3(), c3 = new THREE.Color();
/** people: [{x, z, y?, yaw?, seed}]. lods: [[geoName, maxDistance], ...] near to far. state(p, i, out) fills out = {on, emb, dx, dy, dz, lean, roll} and returns false while he is not there. */
export class Crowd { constructor(scene, G, people, { lods, material, shadow = null, tint = null, capacity } = {}) { this.people = people; const N = capacity ?? people.length;
    people.forEach((p, i) => { const r = rng((p.seed ?? i) * 13 + 5); const h = 1 + (r() - .5) * .13, w = h * (1 + (r() - .5) * .17); p.h ??= h; p.w ??= w; p.d ??= w * (1 + (r() - .5) * .12); p.jy = (r() - .5) * .16; p.head = (r() - .5) * .5 * (r() < .22 ? 1.7 : 1); p.rnd = r(); p.ph = r() * 6.28; const k = .62 + r() * .75, q = r(); p.tint ??= tint ? tint(r, p) : q < .12 ? [k * 1.75, k * 1.78, k * 1.85] : q < .3 ? [k * .82, k * .9, k * 1.02] : [k, k, k * 1.03]; });
    this.L = lods.map(([g, max]) => { const m = this.inst(G[g], material, N); scene.add(m); return { m, max, n: 0, cap: N }; }); this.st = { on: 0, emb: 0, dx: 0, dy: 0, dz: 0, lean: 0, roll: 0 };
    if (shadow) { const s = this.S = this.inst(G[shadow], new THREE.MeshBasicMaterial({ color: 0 }), N); s.castShadow = true; s.receiveShadow = false; let n = 0; this.setS = k => { n = k; s.count = 0; }; s.onBeforeShadow = () => { s.count = n; }; s.onAfterShadow = () => { s.count = 0; }; s.onBeforeRender = () => { s.count = 0; }; scene.add(s); } }
  inst(g, mat, N) { const q = new THREE.BufferGeometry(); q.index = g.index; for (const k in g.attributes) q.setAttribute(k, g.attributes[k]); const a = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4); a.setUsage(THREE.DynamicDrawUsage); q.setAttribute('aI', a); const m = new THREE.InstancedMesh(q, mat, N); m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3); m.frustumCulled = false; m.receiveShadow = true; m.castShadow = false; return m; }
  update(camera, t, state, { margin = 1.6, shMargin = 7, near = 0 } = {}) { camera.updateMatrixWorld(); const V = camera.matrixWorldInverse, e = camera.projectionMatrix.elements, S = this.S, st = this.st; for (const l of this.L) l.n = 0; let sn = 0;
    this.people.forEach((p, i) => { st.on = st.dx = st.dy = st.dz = st.lean = st.roll = st.emb = 0; if (state(p, i, st) === false) return; const x = p.x + st.dx, y = (p.y || 0) + st.dy, z = p.z + st.dz;
      v3.set(x, y + .95, z).applyMatrix4(V); const d = -v3.z, cx = (e[0] * v3.x + e[8] * v3.z), cy = (e[5] * v3.y + e[9] * v3.z), far = Math.max(d, 0); const inn = k => d > -k && Math.abs(cx) < far + k * e[0] && Math.abs(cy) < far + k * e[5]; const vis = d > near && inn(margin), sh = S && inn(shMargin); if (!vis && !sh) return;
      o3.position.set(x, y, z); o3.rotation.set(st.lean, Math.PI + (p.yaw || 0) + p.jy, st.roll, 'YXZ'); o3.scale.set(p.w, p.h, p.d); o3.updateMatrix(); if (sh) S.setMatrixAt(sn++, o3.matrix); if (!vis) return; const dist = v3.length(); let l = this.L.find(q => dist < q.max && !(q.only && !q.only(p))); if (!l || l.n >= l.cap) return; const n = l.n++;
      l.m.setMatrixAt(n, o3.matrix); l.m.geometry.attributes.aI.setXYZW(n, st.on, st.emb, p.rnd, p.head); l.m.instanceColor.setXYZ(n, p.tint[0], p.tint[1], p.tint[2]); });
    for (const l of this.L) { l.m.count = l.n; l.m.instanceMatrix.needsUpdate = l.m.instanceColor.needsUpdate = l.m.geometry.attributes.aI.needsUpdate = true; } if (S) { this.setS(sn); S.instanceMatrix.needsUpdate = true; } } }
/** GLSL: signed distance to the brand's five-point star */
export const SDSTAR = `float sdStar5(vec2 p,float r,float rf){ const vec2 k1=vec2(.809016994,-.587785252), k2=vec2(-.809016994,-.587785252); p.x=abs(p.x); p-=2.*max(dot(k1,p),0.)*k1; p-=2.*max(dot(k2,p),0.)*k2; p.x=abs(p.x); p.y-=r; vec2 ba=rf*vec2(.587785252,.809016994)-vec2(0.,1.); float h=clamp(dot(p,ba)/dot(ba,ba),0.,r); return length(p-ba*h)*sign(p.y*ba.x-p.x*ba.y); }`;
