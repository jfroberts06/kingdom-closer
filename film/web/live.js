// Everything that touches three.js. Private to host.js, which loads it with import() so the video path never pays for it.
// The film's own Engine is subclassed, never edited: this file makes it resizable, makes every shot disposable, and lets a
// viewer's camera sit on top of the filmmaker's (SPEC 7.1, 7.2).
import { THREE, clamp, particles } from './engine/lib.js';
import { Engine, POST, boot } from './engine/core.js';
export { boot };
const DEG = Math.PI / 180, UP = new THREE.Vector3(0, 1, 0);
export const STILL_W = 480, STILL_H = 270;

export class LiveEngine extends Engine {
  constructor(canvas, W, H, samples) {
    canvas.width = W; canvas.height = H;           // create the context first: the engine asks for preserveDrawingBuffer:true, which is slow on phones
    const gl0 = canvas.getContext('webgl2', { alpha: true, depth: true, stencil: false, antialias: false, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
    if (!gl0) throw new Error('no WebGL2 context');
    super(canvas, W, H, { samples }); this.canvas = canvas;
    const gl = this.gl = this.r.getContext(); this.maxSamples = Math.max(0, ...(gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES) || [0])); this.rtS.samples = Math.min(samples, this.maxSamples);
    this.cc.width = this.cc.height = 1; this.ct.needsUpdate = true;                       // captions are drawn on their own canvas, at full device resolution
    this.sink = new THREE.WebGLRenderTarget(STILL_W, STILL_H, { depthBuffer: false });    // warm-up draws and chapter stills land here, never on screen
    this.own = new Set([this.rtS, this.rtD, ...this.mips.flat(), ...this.rtR, this.sink]); this.bag = null; this.toSink = false; this.grainT = null; this.resUniforms = []; this.gen = 0;
    const fs = this.mDof.fragmentShader; this.dofFull = this.mDof; this.dofLite = this.mDof.clone(); this.dofLite.fragmentShader = fs.replace('i<26', 'i<14').replace('/26.)', '/14.)');
    const r = this.r, set = r.setRenderTarget, ren = r.render;                            // bookkeeping: which shot owns which target and scene
    r.setRenderTarget = (t, ...a) => { if (t && this.bag && !this.own.has(t)) { this.bag.targets.add(t); this.bag.frame.add(t); } return set.call(r, t, ...a); };
    r.render = (s, c) => { if (this.bag && s !== this.q._mesh) this.bag.scenes.add(s); return ren.call(r, s, c); };
  }
  env(k) { const b = this.bag; this.bag = null; try { return super.env(k); } finally { this.bag = b; } }   // shared by all shots, owned by none
  captions() {}
  pass(m, out, u) { if (m === this.mFin) { if (this.grainT != null) u.tm = this.grainT; if (this.toSink) out = this.sink; } super.pass(m, out, u); }
  setSize(W, H, samples = this.rtS.samples) {
    samples = Math.min(samples, this.maxSamples); if (W === this.W && H === this.H && samples === this.rtS.samples) return false;
    this.W = W; this.H = H; this.r.setSize(W, H, false); if (samples !== this.rtS.samples) { this.rtS.samples = samples; this.rtS.dispose(); }
    this.rtS.setSize(W, H); this.rtD.setSize(W, H); this.mips.forEach((p, i) => p.forEach(t => t.setSize(Math.max(1, W >> i + 1), Math.max(1, H >> i + 1)))); this.rtR.forEach(t => t.setSize(Math.max(1, W >> 2), Math.max(1, H >> 2)));
    this.mFin.uniforms.asp.value = W / H; this.patchRes(); return true;
  }
  patchRes() { for (const v of this.resUniforms) { v.x = this.W; v.y = this.H; } }
  finish() { const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, null); this.r.setRenderTarget(null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px1); }   // wait until the GPU is really done
  copySink(canvas) {                               // sink -> 2D canvas (rows come out bottom-up)
    const W = STILL_W, H = STILL_H, d = new Uint8Array(W * H * 4); this.r.readRenderTargetPixels(this.sink, 0, 0, W, H, d); canvas.width = W; canvas.height = H; const g = canvas.getContext('2d'), im = g.createImageData(W, H);
    for (let y = 0; y < H; y++) im.data.set(d.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4); g.putImageData(im, 0, 0); return canvas;
  }
  destroy() {                                      // the whole renderer. Shots must be evicted first
    for (const t of this.own) t.dispose(); for (const k in this.envs) this.envs[k].dispose(); this.envs = {}; this.black.dispose(); this.ct.dispose();
    for (const m of [this.mBright, this.mDown, this.mUp, this.mRay, this.dofFull, this.dofLite, this.mFin]) m.dispose(); this.q.dispose(); this.r.dispose();
  }
}
const px1 = new Uint8Array(4);

const materials = scenes => { const out = new Set(); for (const s of scenes) s.traverse(o => { for (const m of [].concat(o.material || [], o.customDepthMaterial || [], o.customDistanceMaterial || [])) out.add(m); }); return out; };

/** Builds one shot. W,H = build size, which fixes its mirrors and any pipeline of its own. shadowCap = longest side of a shadow map. Builds must not overlap. */
export async function buildShot(E, def, W, H, { shadowCap = 1e9 } = {}) {
  const bag = E.bag = { targets: new Set(), frame: new Set(), scenes: new Set() }, engine = Object.create(E, { W: { value: W }, H: { value: H } });   // s10 reads engine.W, not W
  let shot, m;
  try {
    m = await import(`./shots/${def.id}.js`); shot = await m.create({ engine, env: k => E.env(k), W, H }); const cam = shot.camera ||= new THREE.PerspectiveCamera(35, W / H, .1, 200);
    shot.scene.traverse(o => { const s = o.isLight && o.shadow; if (s) { const k = shadowCap / Math.max(s.mapSize.x, s.mapSize.y); if (k < 1) s.mapSize.multiplyScalar(k).round(); } });
    // A shot may use its camera matrix INSIDE update() (mirrors, clouds, passes of its own, last frame's pose for motion blur), so the viewer's offset goes on at every
    // matrix update that finds a pose set afresh. Rehearse once to list the poses; if there are several, nudge each one to learn whether the later ones build on it (chain): then it goes on once
    cam.aspect = W / H; cam.updateProjectionMatrix(); const umw = cam.updateMatrixWorld;
    const rehearse = nudge => { const seen = []; let last = null; const note = () => { const p = poseOf(cam); if (last && same(p, last)) return; seen.push(p); cam.position.x += nudge; last = poseOf(cam); };
      cam.updateMatrixWorld = function (f) { note(); return umw.call(this, f); }; const over = shot.update(def.still) || {}; note(); return { seen, over }; };
    const { seen, over } = rehearse(0), focus = (over.dof ?? shot.post?.dof)?.focus, film = { p: cam.position.clone(), q: cam.quaternion.clone(), fov: cam.fov };
    const chain = seen.length > 1 && rehearse(.01).seen.some(p => !seen.some(s => same(p, s)));
    const S = { def, shot, cam, bag, chain, res: [], foc: [], captions: m.captions || shot.captions || [], film, out: null, armed: false, dist: 0, W, H, view: null };
    for (const x of materials([shot.scene, ...bag.scenes])) for (const k in x.uniforms || {}) { const v = x.uniforms[k]?.value; if ((v?.isVector2 || v?.isVector3) && v.x === W && v.y === H && !S.res.includes(v)) S.res.push(v); else if (focus > 0 && v === focus) S.foc.push(x.uniforms[k]); }          // S.res: the build size, S.foc: the focus distance (s06 pins its sparks to it)
    cam.updateMatrixWorld = function (f) { if (S.armed) offset(S); return umw.call(this, f); };
    E.bag = null; E.r.setRenderTarget(E.rtS); S.compiled = E.r.compileAsync(shot.scene, cam).catch(() => {});           // rtS bound, so the right shader variant is built
    return S;
  } catch (e) { if (shot?.scene) try { evict(E, { shot, bag, res: [] }); } catch { /* half built */ } else for (const t of bag.targets) t.dispose(); throw e; }
  finally { E.bag = null; E.r.setRenderTarget(null); E.r.shadowMap.autoUpdate = true; }
}

const f = new THREE.Vector3(), r = new THREE.Vector3(), C = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), q = new THREE.Quaternion(), q2 = new THREE.Quaternion();
const poseOf = c => [...c.position, c.quaternion.x, c.quaternion.y, c.quaternion.z, c.quaternion.w], same = (p, o) => p.every((v, i) => Math.abs(v - o[i]) < 1e-7);
function offset(S) {                               // puts the viewer's offset on, unless the pose is the one it has just made (or builds on it)
  if (S.out) { if (S.chain || same(poseOf(S.cam), S.out)) return; if (S.cam.fov === S.outFov) S.cam.fov = S.film.fov; }
  applyView(S); S.out = poseOf(S.cam); S.outFov = S.cam.fov;
}
function applyView(S) {                            // offset on top of the film pose. yaw, pitch in radians, pitch + = camera rises
  const { cam, film, def, view: v } = S; film.p.copy(cam.position); film.q.copy(cam.quaternion); film.fov = cam.fov;
  if (v.yaw || v.pitch || v.k !== 1) {
    f.set(0, 0, -1).applyQuaternion(cam.quaternion); r.set(1, 0, 0).applyQuaternion(cam.quaternion); q.setFromAxisAngle(UP, v.yaw).multiply(q2.setFromAxisAngle(r, -v.pitch));
    if (def.look) cam.fov *= v.k; else {
      S.dist = Math.max(.5, a.fromArray(def.subject).sub(cam.position).dot(f)); C.copy(cam.position).addScaledVector(f, S.dist); cam.position.sub(C).applyQuaternion(q).multiplyScalar(v.k).add(C);
      const floor = Math.min(film.p.y, def.minY ?? .3); if (cam.position.y < floor) { a.copy(C).sub(cam.position).normalize(); cam.position.y = floor; b.copy(C).sub(cam.position).normalize(); q.premultiply(q2.setFromUnitVectors(a, b)); }
    }
    cam.quaternion.premultiply(q);
  }
  if (v.fit !== 1) cam.fov = 2 * Math.atan(Math.tan(cam.fov * DEG / 2) * v.fit) / DEG;
  cam.updateProjectionMatrix();
}

/** view {yaw, pitch, k, fit}; grade(post) edits the frame's grading in place. Safe to call while another shot is being built. */
export function renderShot(E, S, t, view, grade) {
  const { cam, film, shot, def } = S, outer = E.bag; S.view = view; E.bag = S.bag; S.bag.frame = new Set(); E.resUniforms = S.res; E.patchRes(); let extra = [0, 0];
  try {
    E.render({ ...shot, captions: [], update(t) {
      cam.position.copy(film.p); cam.quaternion.copy(film.q); cam.fov = film.fov; cam.updateProjectionMatrix(); E.r.shadowMap.autoUpdate = true; E.r.info.reset(); S.armed = true; S.out = null;
      const over = shot.update(t) || {}; offset(S); S.armed = false;
      extra = [E.r.info.render.calls, E.r.info.render.triangles]; const p = { ...POST, ...shot.post, ...over }; if (p.dof && S.dist && view.k !== 1 && !def.look) { p.dof = { ...p.dof, focus: Math.max(.05, p.dof.focus - S.dist * (1 - view.k)) }; for (const u of S.foc) u.value = p.dof.focus; } grade?.(p); return p;
    } }, t);
    S.calls = extra[0] + E.r.info.render.calls; S.tris = extra[1] + E.r.info.render.triangles;
  } finally { S.armed = false; S.lastFrame = S.bag.frame; E.bag = outer; if (outer) E.r.setRenderTarget(null); }
}

/** Leaving a shot: give back per-frame GPU memory, keep everything baked at build time. It all comes back by itself on the next draw. */
export function park(E, S) {
  const shadow = new Set(); S.shot.scene.traverse(o => { if (o.isLight && o.shadow?.map) { shadow.add(o.shadow.map); o.shadow.map.dispose(); o.shadow.map = null; o.shadow.needsUpdate = true; } });
  for (const t of S.lastFrame || []) if (S.perFrame?.has(t) && !shadow.has(t)) t.dispose(); E.r.shadowMap.autoUpdate = true;
}
/** Call once in warm-up after two renders at different times: a target drawn in both is per-frame, anything else is baked and must survive. */
export const learnTargets = (S, frameA, frameB) => { S.perFrame = new Set([...frameA].filter(t => frameB.has(t))); };

/** Full disposal: geometries, materials, textures, render targets, shadow maps, instance buffers. */
export function evict(E, S) {
  const keep = new Set(Object.values(E.envs)), scenes = new Set([S.shot.scene, ...S.bag.scenes]), seen = new Set(), props = E.r.properties;
  const kill = t => { if (Array.isArray(t)) return t.forEach(kill); if (t?.isTexture && !keep.has(t) && !seen.has(t)) { seen.add(t); t.dispose(); } };
  for (const m of materials(scenes)) { for (const k in m) kill(m[k]); for (const u of [m.uniforms, props.has(m) && props.get(m).uniforms]) for (const k in u || {}) kill(u[k]?.value); m.dispose(); }   // the second set holds what onBeforeCompile added
  for (const s of scenes) { kill(s.background); kill(s.environment); s.traverse(o => { o.geometry?.dispose(); if (o.isInstancedMesh || o.isBatchedMesh || o.isLight) o.dispose?.(); }); }
  for (const t of S.bag.targets) t.dispose(); S.res = []; E.r.renderLists.dispose();
}

/** Stands in for a shot that is missing, failed or not resident: near-black, a few drifting motes, always moving. */
export function makeSlate() {
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#050506'); const camera = new THREE.PerspectiveCamera(35, 16 / 9, .1, 60), dust = particles({ count: 420, seed: 31, box: [18, 10, 12], size: .03, intensity: 1.1 }); scene.add(dust); let wall = 0; const set = dust.setTime; dust.setTime = () => set(wall);
  const shot = { scene, camera, post: { bloom: .5, vignette: .5 }, update() { camera.position.set(Math.sin(wall * .05) * .6, 0, 9); camera.lookAt(0, 0, 0); } };
  return { slate: true, tick(w) { wall = w; }, def: { id: 'slate', dur: 4, subject: [0, 0, 0], frame: 'fit', keep: 1, look: false, minY: -99 }, shot, cam: camera, bag: { targets: new Set(), frame: new Set(), scenes: new Set() }, chain: false, out: null, res: [], foc: [], captions: [], film: { p: camera.position.clone(), q: camera.quaternion.clone(), fov: 35 }, armed: false, dist: 0, view: null };
}

/** Gold motes that fade in around the subject while the film is held. They run on wall time: film time is standing still. */
export function makeMotes() {
  const P = particles({ count: 350, seed: 9, box: [16, 9, 16], size: .02, intensity: 1.2 }), set = P.setTime, u = P.material.uniforms; let wall = 0; P.setTime = () => set(wall); u.uA.value = 0; const at = new THREE.Vector3(), fwd = new THREE.Vector3();
  return { place(S) { if (P.parent === S.shot.scene) return; fwd.set(0, 0, -1).applyQuaternion(S.film.q); const d = Math.max(.5, at.fromArray(S.def.subject).sub(S.film.p).dot(fwd)), k = d / 8; P.position.copy(S.film.p).addScaledVector(fwd, d); P.scale.setScalar(k); u.uS.value = .02 * k; S.shot.scene.add(P); },
    set(alpha, w) { u.uA.value = alpha; wall = w; }, remove() { P.removeFromParent(); u.uA.value = 0; }, dispose() { P.removeFromParent(); P.geometry.dispose(); P.material.dispose(); } };
}

/** The film's own caption drawing, on any canvas. */
export const drawCaptions = (canvas, list, t) => Engine.prototype.captions.call({ cc: canvas, ct: {}, W: canvas.width, H: canvas.height }, list, t);
