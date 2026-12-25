// s09 CHRIST FIRST. Dawn above a sea of clouds: a rising crane lifts the sun over the summit, exactly behind a tall plain cross (t = 1.0).
// The cloud sea + sky are ray-marched into a small HDR target each frame (rgb + distance), so meshes can sink into the clouds softly.
import { THREE, RoundedBoxGeometry, BufferGeometryUtils, clamp, lerp, smooth, ease, rng, noise2, noise3, fbm3, tex, particles, shake } from './s09_kit.js';
import { cloudVolume, mountainGeo, CLOUD_FS, TERRAIN_VS, TERRAIN_FS, SKYQUAD_FS, SHAFT_FS, woodMaterial, hewnBeam, lapJoint, footStones, crestPoints, crestMask, SHAFT_VS } from './s09_kit.js';
export const duration = 4;
export const captions = [{ text: 'CHRIST *FIRST*', at: 1.5, style: 'hero', y: .915, accent: '#ffc860' }];

const TAN_E = .105, SUN = new THREE.Vector3(0, TAN_E, -1).normalize(), SUN_R = .0200; // sun elevation 6 deg, angular radius (cinematic)
const CROSS_H = 10.4, BAR_Y = 7.35;
// height at which the sun's centre crosses the plane of the cross. Upper limb clears the summit at exactly t = 1.
// The limb breaks the summit on the t = 1 frame; the centre meets the cross-bar exactly on the cut (t = 4) and is still climbing.
const sunY = t => t < 1 ? -.36 - 4.4 * (1 - t) + 1.2 * (1 - t) ** 2 : -.36 + 4.4 * (t - 1) - .61 * (t - 1) ** 2;
const camZ = t => lerp(64, 50.5, t / 4), camY = t => sunY(t) - camZ(t) * TAN_E;

export async function create({ env, engine, W, H }) {
  const scene = new THREE.Scene(); scene.environment = env('dawn'); scene.environmentIntensity = .35;
  const camera = new THREE.PerspectiveCamera(28, 16 / 9, .5, 9000);
  // ---- ray-marched cloud sea + sky (low res, HDR) ----
  const CW = 768, CH = 432, rt = new THREE.WebGLRenderTarget(CW, CH, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
  const U = { uV: { value: cloudVolume() }, uN: { value: tex.noise() }, uM: { value: new THREE.Matrix4() }, uTan: { value: new THREE.Vector2() }, uS: { value: SUN }, uT: { value: 0 }, uL: { value: 0 }, uB: { value: 0 }, uSweep: { value: 0 }, uRes: { value: new THREE.Vector2(W, H) }, uC: { value: rt.texture }, uSR: { value: SUN_R }, uTx: { value: new THREE.Vector2(1 / CW, 1 / CH) }, uSun: { value: new THREE.Vector2() }, uF: { value: new THREE.Vector4() }, uCap: { value: 0 }, uPre: { value: 0 }, uHalo: { value: 0 }, uUp: { value: new THREE.Vector2(1, 0) } }, SU = U;
  const quadVS = 'varying vec2 v; void main(){ v=uv; gl_Position=vec4(position.xy,0.,1.); }';
  const march = new THREE.ShaderMaterial({ vertexShader: quadVS, fragmentShader: CLOUD_FS, uniforms: U, depthTest: false, depthWrite: false });
  const mScene = new THREE.Scene(), mCam = new THREE.Camera(), quad = m => { const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m); q.frustumCulled = false; return q; }; mScene.add(quad(march));
  const bg = quad(new THREE.ShaderMaterial({ vertexShader: quadVS.replace('0.,1.)', '.99999,1.)'), fragmentShader: SKYQUAD_FS, uniforms: U, depthWrite: false })); bg.renderOrder = 5; scene.add(bg);
  // ---- terrain ----
  const rockN = tex.rock().normalMap;
  const terrain = (geo, o) => { const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({ vertexShader: TERRAIN_VS, fragmentShader: TERRAIN_FS, uniforms: { ...U, uRock: { value: rockN }, uAlb: { value: tex.rock().map }, uHaze: { value: o.haze ?? 0 }, uDet: { value: o.det ?? 1 }, uSoft: { value: o.soft ?? 8 } } })); m.frustumCulled = false; scene.add(m); return m; };
  const peak = mountainGeo({ seed: 3, R: 95, rings: 275, secs: 340, a0: -.35, a1: Math.PI + .35 }); U.uCrest = { value: crestMask(peak, [0, .4, .8, 1.2, 1.7, 2.3, 3, 4].map(t => [camY(t), camZ(t)])) }; terrain(peak, { det: 1, soft: 10 }); terrain(footStones(peak.userData.height), { det: 1, soft: 10 });
  const peakA = mountainGeo({ seed: 11, R: 100, rings: 74, secs: 130, a0: -.6, a1: Math.PI + .6, far: 1 }), peakB = mountainGeo({ seed: 23, R: 100, rings: 74, secs: 130, a0: -.6, a1: Math.PI + .6, far: 1 });
  [[peakA, -262, 2, -640, 1.35, .1], [peakB, 360, 14, -1050, 1.9, -.2], [peakB, -560, 22, -1800, 2.6, .5], [peakA, 235, -26, -520, .8, .5], [peakA, 900, 56, -2500, 4.0, -.4], [peakB, -1250, 74, -3100, 5.0, .2]]
    .forEach(([g, x, y, z, s, r]) => { const m = terrain(g, { haze: 1, det: .35, soft: (z < -2000 ? 75 : 34) * s }); m.position.set(x, y, z); m.scale.setScalar(s); m.rotation.y = r; });
  // ---- sun glare ----
  const shafts = [[.46 * H / W, .46], [1, .03]].map((s, i) => { const q = quad(new THREE.ShaderMaterial({ vertexShader: SHAFT_VS, fragmentShader: SHAFT_FS, defines: i ? { STREAK: 1 } : {}, uniforms: { ...SU, uSize: { value: new THREE.Vector2(...s) } }, depthTest: false, depthWrite: false, transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor })); q.renderOrder = 20; scene.add(q); return q; });
  // ---- wind-blown snow off the ridges + near motes ----
  const drift = particles({ count: 3200, seed: 9, box: [1, 1, 1], center: [0, 0, 0], size: .034, color: '#ffb066', intensity: 1, sim: `float r0=length(position.xy); float life=fract(rnd.z+t*(.22+.12*rnd.w)); p+=vec3(7.5,1.7,1.5)*life*(.6+rnd.w)+vec3(0.,sin(life*9.+rnd.x*50.)*.35*life,cos(life*7.+rnd.y*40.)*.5*life); s=uS*(.35+rnd.w*rnd.w*1.3); a=uA*smoothstep(0.,.12,life)*smoothstep(1.,.35,life)*exp(-r0*.05);` });
  const puffs = particles({ count: 90, seed: 14, box: [1, 1, 1], center: [0, 0, 0], size: 1.5, color: '#ff9c58', intensity: 1, sim: `float life=fract(rnd.z+t*(.20+.1*rnd.w)); p+=vec3(7.,1.3,.6)*life*(.6+rnd.w); s=uS*(.35+1.5*life); a=uA*smoothstep(0.,.2,life)*smoothstep(1.,.3,life)*.085;` });
  const motes = particles({ count: 150, seed: 21, box: [30, 9, 30], center: [-2, -7.5, 36], size: .045, color: '#ffc27a', intensity: 1, sim: `p+=vec3(1.5,.18,.2)*t*(.6+rnd.y)+vec3(sin(t*1.3+rnd.x*40.),cos(t*1.1+rnd.y*40.),0.)*.22; a=uA*(.4+.6*sin(t*3.+rnd.z*30.)*sin(t*3.+rnd.z*30.));` });
  // the light arrives with weight: spindrift is thrown off the whole crest on the beat, then rides the wind (closed-form drag)
  const gust = particles({ count: 2600, seed: 33, box: [1, 1, 1], center: [0, 0, 0], size: .06, color: '#ffbe78', intensity: 1, sim: `float r0=length(position.xy); float q=max(0.,t-1.+.02-r0*.010); vec3 d=normalize(vec3(position.x*.07+(rnd.x-.5)*1.5,.7+rnd.y,.8+rnd.z)); p+=d*(1.-exp(-q*3.4))*(.6+2.6*rnd.w)+vec3(2.4,-.35*q,.8)*q*(.5+rnd.w); s=uS*(.3+rnd.w*rnd.w*1.2); a=uA*smoothstep(0.,.05,q)*exp(-q*1.5)*exp(-r0*.035);` });
  [[drift, 9, 1.6, .7], [puffs, 14, 1.4, 1.2], [gust, 33, 1.5, .8]].forEach(([p, s, w, j]) => p.geometry.attributes.position.array.set(crestPoints(peak.userData.height, p.geometry.attributes.position.count, s, { pow: w, jitter: j })));
  scene.add(drift, puffs, motes, gust);
  // ---- the cross ----
  const wood = woodMaterial(U), cross = new THREE.Group(); const shaft = new THREE.Mesh(lapJoint(hewnBeam(.92, CROSS_H + 1.2, .8, 1), BAR_Y - CROSS_H / 2 + .6, .38, .6 - CROSS_H / 2), wood), bar = new THREE.Mesh(hewnBeam(.9, 6.1, .74, 2), wood);
  shaft.position.y = CROSS_H / 2 - .6; bar.rotation.z = Math.PI / 2; bar.position.set(0, BAR_Y, .17); cross.add(shaft, bar); scene.add(cross);
  const rim = [-1, 1].map(s => { const l = new THREE.DirectionalLight('#ff9d4d', 0); l.position.set(s * 9, 3.4, -4.2); scene.add(l); return l; });
  const fill = new THREE.HemisphereLight('#7f97d8', '#c98a6a', .5); scene.add(fill);
  const post = { bloom: .5, bloomThreshold: 1.25, bloomRadius: .8, vignette: .38, grain: .03, saturation: 1.13, contrast: 1.05 };
  const sunP = new THREE.Vector3();
  return { scene, camera, post, update(t) {
    const z = camZ(t), ys = sunY(t); camera.position.set(0, camY(t), z); camera.lookAt(0, lerp(-1.2, .45, smooth(t, 0, 4)), 0); shake(camera, t, .03, .7, 4);
    camera.position.x = noise2(t * .5, 3.1) * .04; camera.updateMatrixWorld(); camera.updateProjectionMatrix();
    const L = t < .99 ? 0 : lerp(.30, 1, ease.outCubic(clamp((t - 1) / .9))), vis = smooth(ys + .95, .1, 1.6), burst = t < .99 ? 0 : Math.exp(-(t - 1) * 3.2), end = smooth(t, 3, 4.1);
    U.uM.value.copy(camera.matrixWorld); if (H > W * 1.5) U.uTan.value.set(1 / camera.projectionMatrix.elements[0], 1 / camera.projectionMatrix.elements[5]); else U.uTan.value.set(Math.tan(14 * Math.PI / 180) * 16 / 9, Math.tan(14 * Math.PI / 180)); U.uT.value = t; U.uL.value = L; U.uB.value = burst; U.uSweep.value = Math.max(0, t - 1);
    rim.forEach(l => l.intensity = .5 + 9 * L); fill.intensity = lerp(1.25, .85, L); U.uHalo.value = .75 * smooth(t, 1.1, 2.4) + .75 * end; U.uCap.value = smooth(t, 1.1, 1.6); U.uPre.value = ease.inQuad(clamp(t / .96)); scene.environmentIntensity = .25 + .3 * L;
    sunP.copy(camera.position).addScaledVector(SUN, 3000); const sp = sunP.clone().project(camera); SU.uSun.value.set(sp.x * .5 + .5, sp.y * .5 + .5);
    SU.uF.value.set(t < .99 ? 0 : .56 * L + .44 * burst + .28 * end, lerp(.18, .055, smooth(t, 1.4, 2.4)) * vis + .8 * burst, .03 * vis + .34 * burst, 2.4 * burst * burst * burst); SU.uUp.value.set(1 - .6 * smooth(t, 1.3, 2.8), .02 + 2.6 * ease.outCubic(clamp((t - .96) / .5))); shafts[0].visible = shafts[1].visible = t > .97;
    drift.material.uniforms.uA.value = .3 + 2.6 * L; puffs.material.uniforms.uA.value = .4 + 2.2 * L; motes.material.uniforms.uA.value = .2 + 1.3 * L; gust.material.uniforms.uA.value = 3.2; gust.visible = t > 1;
    const r = engine.r, old = r.getRenderTarget(); r.setRenderTarget(rt); r.render(mScene, mCam); r.setRenderTarget(old);
    return { rays: { pos: sunP, strength: .08 - .03 * L + .7 * burst, threshold: 4, length: lerp(.45, .95, smooth(t, 1, 1.8)) }, bloomThreshold: lerp(1.25, 3.4, smooth(t, 1.3, 2.3)), bloom: lerp(.5, .15, smooth(t, 1.4, 2.3)) + .3 * burst + .03 * end, exposure: lerp(1.2, 1, L) + .6 * burst };
  } };
}
