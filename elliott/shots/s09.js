// s09 THE KING. Pre-dawn steel over a sea of clouds. A knife-edge ridge sweeps up out of the lower left to a plain tall cross; a line of hooded
// soldiers stands along it, facing the cross. At 1.0 the sun breaks exactly behind the cross and light sweeps down the ridge. One slow rising crane.
// Sky + cloud sea are ray-marched into a small HDR target (rgb + distance), so the rock sinks softly into the clouds.
import { THREE, clamp, lerp, smooth, ease, rng, noise2, tex, particles, shake } from './s09_kit.js';
import { cloudVolume, rangeGeo, ridge, CLOUD_FS, TERRAIN_VS, TERRAIN_FS, SKYQUAD_FS, SHAFT_FS, SHAFT_VS, RIM_VS, RIM_FS, hewnBeam, lapJoint, footStones, crestMask } from './s09_kit.js';
import { soldier } from '../engine/brand.js';
export const duration = 4;
export const captions = [{ text: 'JESUS IS *KING*', at: 1.5, style: 'hero', y: .925 }];

const TAN_E = .062, SUN = new THREE.Vector3(0, TAN_E, -1).normalize(), SUN_R = .0195;
const CROSS_H = 12, BAR_Y = 8.6;
// height at which the sun's centre crosses the plane of the cross: the upper limb clears the summit on the t = 1 frame, then it climbs the shaft to the cut
const sunY = t => t < 1 ? -.34 - 3.0 * (1 - t) + .6 * (1 - t) ** 2 : -.34 + 3.0 * (t - 1) - .40 * (t - 1) ** 2;
const camZ = t => lerp(62, 52, t / 4), camY = t => sunY(t) - camZ(t) * TAN_E;

export async function create({ engine, W, H }) {
  const V = H > W * 1.5, scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(30, W / H, .5, 9000);
  const CW = V ? 432 : 768, CH = V ? 768 : 432, rt = new THREE.WebGLRenderTarget(CW, CH, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
  const U = { uV: { value: cloudVolume() }, uN: { value: tex.noise() }, uM: { value: new THREE.Matrix4() }, uTan: { value: new THREE.Vector4() }, uS: { value: SUN }, uT: { value: 0 }, uL: { value: 0 }, uB: { value: 0 }, uSweep: { value: 0 }, uRes: { value: new THREE.Vector2(W, H) }, uC: { value: rt.texture }, uSR: { value: SUN_R }, uTx: { value: new THREE.Vector2(1 / CW, 1 / CH) }, uSun: { value: new THREE.Vector2() }, uF: { value: new THREE.Vector4() }, uCap: { value: 0 }, uPre: { value: 0 }, uHalo: { value: 0 }, uUp: { value: new THREE.Vector2(1, 0) }, uWin: { value: V ? new THREE.Vector4(.5, .215, .5, .10) : new THREE.Vector4(.5, .075, .26, .13) } };
  const quadVS = 'varying vec2 v; void main(){ v=uv; gl_Position=vec4(position.xy,0.,1.); }';
  const mScene = new THREE.Scene(), mCam = new THREE.Camera(), quad = m => { const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m); q.frustumCulled = false; return q; };
  mScene.add(quad(new THREE.ShaderMaterial({ vertexShader: quadVS, fragmentShader: CLOUD_FS, uniforms: U, depthTest: false, depthWrite: false })));
  const bg = quad(new THREE.ShaderMaterial({ vertexShader: quadVS.replace('0.,1.)', '.99999,1.)'), fragmentShader: SKYQUAD_FS, uniforms: U, depthWrite: false })); bg.renderOrder = 5; scene.add(bg);
  // ---- the ridge: main spine from behind the summit's right shoulder, over the cross, then down and toward us on the left. Vertical gets a steeper, tighter S.
  const spine = V ? [[20, -17, -6], [12, -9.5, -5], [6, -4.2, -3], [2.2, -.75, -.6], [0, 0, 0], [-2.4, -.95, 1.6], [-5.6, -2.5, 6], [-7.7, -4.3, 13], [-8.0, -6.0, 21], [-6.6, -8.0, 30], [-2, -11, 38]]
    : [[24, -20, -6], [15, -11, -5], [7.5, -4.6, -3], [2.6, -.7, -.6], [0, 0, 0], [-3.0, -1.0, 1.1], [-7.4, -3.0, 4.2], [-12.2, -4.2, 9.6], [-16.0, -4.7, 17.0], [-18.0, -5.4, 26], [-19.5, -6.8, 36]];
  const spurs = V ? [[[1, -.8, 1.5], [2.2, -6, 7], [2.6, -13, 15], [1.5, -22, 25]], [[-7.6, -4.2, 12], [-4.6, -9, 18], [-1.5, -16, 27], [0, -23, 36]], [[7, -5, -3], [9.5, -11, 3], [12, -19, 10]]]
    : [[[1.2, -.8, 1.5], [2.6, -6, 7], [3.6, -13, 14], [4, -22, 23]], [[-7.6, -3.2, 4.6], [-5.6, -7, 11], [-4, -14, 19], [-2, -23, 29]], [[-14.4, -4.6, 13], [-11.2, -8.6, 20], [-8.4, -15, 28], [-6, -23, 37]], [[8.4, -5.4, -3], [10.8, -11, 3], [13.5, -19, 10]]];
  const rockN = tex.rock().normalMap, R = ridge({ spine, spurs, seed: 3, m0: V ? -.40 : -.66, m1: V ? .24 : .34, cols: V ? 320 : 410, rows: V ? 390 : 316 });
  const terrain = (geo, o) => { const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({ vertexShader: TERRAIN_VS, fragmentShader: TERRAIN_FS, uniforms: { ...U, uRock: { value: rockN }, uAlb: { value: tex.rock().map }, uHaze: { value: o.haze ?? 0 }, uDet: { value: o.det ?? 1 }, uSoft: { value: o.soft ?? 8 } } })); m.frustumCulled = false; scene.add(m); return m; };
  U.uCrest = { value: crestMask(R.geo, [0, .4, .8, 1.2, 1.7, 2.3, 3, 4].map(t => [camY(t), camZ(t)])) }; terrain(R.geo, { soft: 10 }); terrain(footStones(R.height), { soft: 10 });
  const far = [rangeGeo({ seed: 11 }), rangeGeo({ seed: 23 })];
  [[0, -520, -14, -980, 1.5, .1, 2.1], [1, 330, -8, -900, 1.25, -.2, 1.9], [1, -1250, 34, -2300, 2.7, .5, 2.4], [0, 1050, 40, -2700, 3.0, .5, 2.2]]
    .forEach(([g, x, y, z, s, r, w]) => { const m = terrain(far[g], { haze: 1, det: .35, soft: (z < -2000 ? 75 : 34) * s }); m.position.set(x, y, z); m.scale.set(s * w, s, s); m.rotation.y = r; });
  // ---- cross and soldiers
  const rim = (o = {}) => new THREE.ShaderMaterial({ vertexShader: RIM_VS, fragmentShader: RIM_FS, vertexColors: true, uniforms: { ...U, uCol: { value: new THREE.Color(o.col ?? '#2a2c30') }, uRim: { value: o.rim ?? 1 }, uPow: { value: o.pow ?? 1.7 } } });
  const wood = rim({ col: '#3a322c', rim: .85 }), shaft = new THREE.Mesh(lapJoint(hewnBeam(.92, CROSS_H + 1.2, .8, 1), BAR_Y - CROSS_H / 2 + .6, .40, .6 - CROSS_H / 2), wood), bar = new THREE.Mesh(hewnBeam(.9, 6.6, .74, 2), wood);
  shaft.position.y = CROSS_H / 2 - .6; bar.rotation.z = Math.PI / 2; bar.position.set(0, BAR_Y, .17); scene.add(shaft, bar);
  // soldiers: walk down the spine from the cross toward us; irregular gaps, a few pairs, each turned to the cross
  const L = R.main.getLength(), s0 = (() => { let b = 0, d = 1e9; for (let i = 0; i <= 600; i++) { const p = R.main.getPointAt(i / 600), q = Math.hypot(p.x, p.z); if (q < d) { d = q; b = i / 600 * L; } } return b; })();
  const r = rng(27), men = []; for (let s = s0 + (V ? 5.4 : 6), i = 0; i < 24 && s < L - 3; i++) { const p = R.main.getPointAt(s / L), a = R.main.getTangentAt(s / L), o = (r() - .5) * .7, x = p.x + a.z * o, z = p.z - a.x * o; if (z < (V ? 30 : 32)) men.push([x, R.height(x, z) - .05, z, Math.atan2(-x, -z - 9) + (r() - .5) * .34, .97 + r() * .13, 1 + (r() - .5) * .10]); s += r() < .2 ? 1.5 + r() * .3 : 2.3 + r() * 1.6; }
  const O = new THREE.Object3D(), split = men.map(m => 57 - m[2]), cloth = rim({ col: '#1c1e22', rim: 1.35, pow: 2.3 });
  for (const lod of [0, 1]) { const list = men.filter((_, i) => (split[i] < 36) === (lod === 0)); if (!list.length) continue; const m = new THREE.InstancedMesh(await soldier(lod), cloth, list.length); list.forEach((q, i) => { O.position.set(q[0], q[1], q[2]); O.rotation.set(0, q[3], 0); O.scale.set(q[4] * q[5] * 1.2, q[4] * 1.2, q[4] * 1.2); O.updateMatrix(); m.setMatrixAt(i, O.matrix); }); m.frustumCulled = false; scene.add(m); }
  // ---- sun glare
  const shafts = [[.46 * H / W, .46], [1, .03]].map((s, i) => { const q = quad(new THREE.ShaderMaterial({ vertexShader: SHAFT_VS, fragmentShader: SHAFT_FS, defines: i ? { STREAK: 1 } : {}, uniforms: { ...U, uSize: { value: new THREE.Vector2(...s) } }, depthTest: false, depthWrite: false, transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor })); q.renderOrder = 20; scene.add(q); return q; });
  // ---- wind off the ridge line, near motes, and the gust the light throws off the crest at 1.0
  const along = (n, seed, pow, j) => { const q = rng(seed), P = new Float32Array(n * 3); for (let i = 0; i < n; i++) { const s = clamp(s0 + (q() < .25 ? -9 * q() : (L - s0) * q() ** pow), 0, L), p = R.main.getPointAt(s / L), x = p.x + (q() - .5) * j, z = p.z + (q() - .5) * j; P.set([x, R.height(x, z) + .05 + q() * j * .2, z], i * 3); } return P; };
  const life = 'float life=fract(rnd.z+t*(.20+.12*rnd.w));', drift = particles({ count: 3000, size: .036, color: '#ff8238', intensity: 1, sim: `${life} p+=vec3(6.5,1.5,.9)*life*(.6+rnd.w)+vec3(0.,sin(life*9.+rnd.x*50.)*.35*life,cos(life*7.+rnd.y*40.)*.5*life); s=uS*(.35+rnd.w*rnd.w*1.3); a=uA*smoothstep(0.,.12,life)*smoothstep(1.,.35,life);` });
  const puffs = particles({ count: 120, size: 1.35, color: '#ff7a30', intensity: 1, sim: `${life} p+=vec3(6.,1.1,.5)*life*(.6+rnd.w); s=uS*(.35+1.5*life); a=uA*smoothstep(0.,.2,life)*smoothstep(1.,.3,life)*.075;` });
  const gust = particles({ count: 2600, size: .058, color: '#ff9248', intensity: 1, sim: `float r0=length(position.xz); float q=max(0.,t-1.+.02-r0*.014); vec3 d=normalize(vec3(-.5+(rnd.x-.5)*1.6,.7+rnd.y,.7+rnd.z)); p+=d*(1.-exp(-q*3.4))*(.5+2.2*rnd.w)+vec3(2.6,-.35*q,.6)*q*(.5+rnd.w); s=uS*(.3+rnd.w*rnd.w*1.2); a=uA*smoothstep(0.,.05,q)*exp(-q*1.35);` });
  const motes = particles({ count: 150, seed: 21, box: [30, 11, 30], center: [-4, -5, 34], size: .042, color: '#ff9c58', intensity: 1, sim: `p+=vec3(1.5,.18,.2)*t*(.6+rnd.y)+vec3(sin(t*1.3+rnd.x*40.),cos(t*1.1+rnd.y*40.),0.)*.22; a=uA*(.4+.6*sin(t*3.+rnd.z*30.)*sin(t*3.+rnd.z*30.));` });
  drift.geometry.attributes.position.array.set(along(3000, 9, 1.1, .7)); puffs.geometry.attributes.position.array.set(along(120, 14, 1.1, 1.2)); gust.geometry.attributes.position.array.set(along(2600, 33, 1.1, .8)); scene.add(drift, puffs, motes, gust);
  const post = { bloom: .5, bloomThreshold: 1.25, bloomRadius: .8, vignette: .40, grain: .032, saturation: 1.08, contrast: 1.07 }, sunP = new THREE.Vector3(), tgt = new THREE.Vector3();
  // framing: foot of the cross pinned at NDC (fx, fy); sun always exactly behind it because the lens stays on x = 0 and only cranes and pushes
  const fx = V ? .16 : .36, F0 = V ? .10 : -.02, F1 = V ? .06 : -.10;
  return { scene, camera, post, update(t) {
    const z = camZ(t), y = camY(t); camera.updateProjectionMatrix(); const e = camera.projectionMatrix.elements, tx = 1 / e[0], ty = 1 / e[5];
    const yaw = -Math.atan(fx * tx), fy = lerp(F0, F1, smooth(t, -.5, 4.5)), pitch = Math.atan(-y / z) - Math.atan(fy * ty); camera.position.set(0, y, z); tgt.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)).add(camera.position); camera.lookAt(tgt);
    shake(camera, t, .03, .7, 4); camera.position.x = noise2(t * .5, 3.1) * .035; camera.updateMatrixWorld();
    const lit = t > .99, Lt = lit ? lerp(.30, 1, ease.outCubic(clamp((t - 1) / .9))) : 0, vis = smooth(sunY(t) + .95, .1, 1.6), burst = lit ? Math.exp(-(t - 1) * 3.2) : 0, end = smooth(t, 3, 4.1);
    U.uM.value.copy(camera.matrixWorld); U.uTan.value.set(tx, ty, e[8], e[9]); U.uT.value = t; U.uL.value = Lt; U.uB.value = burst; U.uSweep.value = Math.max(0, t - 1);
    U.uHalo.value = .60 * smooth(t, 1.1, 2.4) + .35 * end; U.uCap.value = smooth(t, 1.1, 1.6); U.uPre.value = ease.inQuad(clamp(t / .96));
    sunP.copy(camera.position).addScaledVector(SUN, 3000); const sp = sunP.clone().project(camera); U.uSun.value.set(sp.x * .5 + .5, sp.y * .5 + .5);
    U.uF.value.set(lit ? .50 * Lt + .44 * burst + .16 * end : 0, lerp(.18, .055, smooth(t, 1.4, 2.4)) * vis + .8 * burst, .03 * vis + .34 * burst, 2.4 * burst ** 3); U.uUp.value.set(1 - .65 * smooth(t, 1.2, 2.8), .02 + 3.2 * ease.outCubic(clamp((t - .96) / .6))); shafts[0].visible = shafts[1].visible = t > .97;
    drift.material.uniforms.uA.value = .16 + 2.4 * Lt; puffs.material.uniforms.uA.value = .14 + 1.9 * Lt; motes.material.uniforms.uA.value = .12 + 1.2 * Lt; gust.material.uniforms.uA.value = 3; gust.visible = t > 1;
    const r = engine.r, old = r.getRenderTarget(); r.setRenderTarget(rt); r.render(mScene, mCam); r.setRenderTarget(old);
    return { tint: [1, lerp(1, .93, Lt), lerp(1, .95, Lt)], rays: { pos: sunP, strength: .08 - .03 * Lt + .7 * burst, threshold: 4, length: lerp(.45, .95, smooth(t, 1, 1.8)) }, bloomThreshold: lerp(1.25, 3.2, smooth(t, 1.3, 2.3)), bloom: lerp(.5, .17, smooth(t, 1.4, 2.3)) + .3 * burst, exposure: lerp(1.45, 1, Lt) + .55 * burst };
  } };
}
