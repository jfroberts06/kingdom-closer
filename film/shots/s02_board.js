// Split-flap scoreboard toolkit for s02 (importable by s03 for the same look).
// digitAtlas(): canvas atlas, R = crisp glyph, G = soft halo. flapMaterial(): MeshStandard + GPU split-flap animation (pure function of uT).
// buildBoard(): lays out rows of XL / L / M / S cells with steel mullions into instanced meshes.
import { THREE, rng, tex, BufferGeometryUtils, RoundedBoxGeometry } from '../engine/lib.js';

let _atlas;
export function digitAtlas() {
  if (_atlas) return _atlas; const cw = 320, ch = 480, c = document.createElement('canvas'); c.width = cw * 5; c.height = ch * 2; const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height);
  x.font = '400 400px Anton'; x.textBaseline = 'alphabetic'; x.textAlign = 'left';
  for (let d = 0; d < 10; d++) { const ox = (d % 5) * cw, oy = (d / 5 | 0) * ch, s = String(d), m = x.measureText(s), gw = m.actualBoundingBoxLeft + m.actualBoundingBoxRight, gh = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
    const H = ch * .80, W = d === 1 ? cw * .42 : cw * .69, draw = () => { x.save(); x.translate(ox + cw / 2 - W / 2, oy + ch / 2 + H / 2); x.scale(W / gw, H / gh); x.fillText(s, m.actualBoundingBoxLeft, -m.actualBoundingBoxDescent); x.restore(); };
    x.save(); x.beginPath(); x.rect(ox, oy, cw, ch); x.clip(); x.globalCompositeOperation = 'lighter'; x.filter = 'blur(26px)'; x.fillStyle = '#00ff00'; draw(); x.filter = 'none'; x.fillStyle = '#ff0000'; draw(); x.restore(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.NoColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4; return _atlas = t; }

/** One split-flap cell, unit size (scale it w,h,h). attribute part: 0 static top, 1 static bottom, 2 moving flap. */
export function cellGeometry(fancy = false) {
  const G = .008, MX = .035, MY = .03, hh = .5 - MY - G, w = 1 - 2 * MX, parts = [];
  const mk = (part, y, z, d, sc = 1) => { const g = fancy ? new RoundedBoxGeometry(w * sc, hh, d, 2, Math.min(d * .49, .012)) : new THREE.BoxGeometry(w * sc, hh, d); const q = g.index ? g.toNonIndexed() : g; q.translate(0, y, z); q.setAttribute('part', new THREE.BufferAttribute(new Float32Array(q.attributes.position.count).fill(part), 1)); parts.push(q); };
  mk(0, G + hh / 2, -.02, .04); mk(1, -G - hh / 2, -.02, .04); mk(2, G + hh / 2, .012, .014, .985);
  return BufferGeometryUtils.mergeGeometries(parts); }

/** Shared uniforms: uT seconds, uPulse global gain, uRed base colour. */
export const flapUniforms = () => ({ uT: { value: 0 }, uGain: { value: 1 }, uKick: { value: 0 }, uAtlas: { value: digitAtlas() }, uRed: { value: new THREE.Color('#e02a22') }, uHot: { value: new THREE.Color('#ff3c38') } });
/** iA = (seed digit, step, flips per beat, extra flips per beat each beat), iB = (delay s, brightness, mode 0 even / 1 hold-then-roll, random) */
export function flapMaterial(U, o = {}) {
  const m = new THREE.MeshStandardMaterial({ color: '#0d0c0e', roughness: .4, metalness: .35, ...o });
  m.onBeforeCompile = s => { Object.assign(s.uniforms, U);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      attribute float part; attribute vec4 iA,iB; uniform float uT; centroid varying vec4 vDg; centroid varying vec4 vSt; float thF;
      `).replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
      float bt=(uT-iB.x)*2.+1e-4, bn=floor(bt), bu=bt-bn; float N=max(1.,iA.z+iA.w*bn); float cum=bn*iA.z+iA.w*bn*(bn-1.)*.5;
      float gu=iB.z>.5?pow(clamp((bu-.2)/.8,0.,1.),1.2):bu; float ph=cum+N*gu, k=floor(ph+1e-4), f=clamp(ph-k,0.,1.);
      float ff=iB.z>.5?1.:clamp(.3*N,.0,.95); float fx=clamp((f-(1.-ff))/ff,0.,1.); thF=3.14159265*fx*fx;
      float cur=mod(iA.x+iA.y*k,10.), nxt=mod(iA.x+iA.y*(k+1.),10.); float face=step(.5,abs(objectNormal.z)); float dg=cur, vv=position.y+.5;
      float since=uT-iB.x-floor((uT-iB.x)*2.+1e-4)*.5;
      // hero lock: the last flap lands on the tick, kicks up off its stop and settles, showing the digit it just covered
      if(iB.z>.5&&bu<.2){ float bo=.42*abs(sin(since*31.4159))*exp(-since*16.); if(since<.1&&bn>.5){ thF=3.14159265-bo; nxt=cur; cur=mod(iA.x+iA.y*(k-1.),10.); fx=1.; } }
      if(part<.5) dg=nxt; if(part>1.5&&objectNormal.z<-.5){ dg=nxt; vv=.5-position.y; }
      float cs=1.,sn=0.; if(part>1.5){ cs=cos(thF); sn=sin(thF); objectNormal.yz=vec2(objectNormal.y*cs-objectNormal.z*sn,objectNormal.y*sn+objectNormal.z*cs); }
      vDg=vec4(floor(dg+.5),position.x+.5,vv,face);
      vSt=vec4(iB.y,exp(-since*7.)*(iB.z>.5?1.:2.4),part<.5?smoothstep(.05,.7,fx):1.,iB.w);`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
      if(part>1.5){ float hz=.034; float y0=transformed.y,z0=transformed.z-hz; transformed.y=y0*cs-z0*sn; transformed.z=y0*sn+z0*cs+hz; }`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      uniform sampler2D uAtlas; uniform vec3 uRed,uHot; uniform float uGain,uKick; centroid varying vec4 vDg; centroid varying vec4 vSt;`)
      .replace('#include <emissivemap_fragment>', `
      vec2 cu=clamp(vDg.yz,.004,.996); float dd=clamp(floor(vDg.x+.5),0.,9.); vec2 au=(vec2(mod(dd,5.),1.-floor(dd/5.))+cu)/vec2(5.,2.);
      vec2 tg=texture2D(uAtlas,au).rg*clamp(vDg.w,0.,1.); vec4 st=clamp(vSt,0.,3.); float I=st.x*uGain*(1.+min(st.y,2.4)*uKick)*min(st.z,1.); float gr=.72+.5*cu.y;
      vec3 rc=mix(uRed,uHot,clamp(I*.3-.3,0.,.8)); totalEmissiveRadiance+=rc*I*(tg.r*gr*(.6+.62*tg.g*tg.g)+tg.g*(.035+tg.g*.07)*(1.-tg.r)); diffuseColor.rgb*=1.-tg.r*.7;`)
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directSpecular*=.15; reflectedLight.directDiffuse*=.4;') // cool rim belongs to the steel, not to the flap faces
      .replace('#include <opaque_fragment>', 'outgoingLight=clamp(outgoingLight,vec3(0.),vec3(3.5));\n#include <opaque_fragment>'); };
  m.customProgramCacheKey = () => 's02flap'; return m; }

// row kinds: height, cell width (all divide 14.4)
export const KIND = { X: [4.32, 2.88], L: [3.6, 2.4], M: [1.8, 1.2], S: [.9, .6] };
/** Lay out one board. rows: string like 'SSM X SSM' (space = heavy girder). Returns {cells, bars, girders, height, rowY} in local space (z=0 is the flap face, centred in x). */
export function layoutBoard({ rows, width = 14.4, y0 = 1.6, gap = .14, girder = .46 }) {
  const cells = [], bars = [], girders = [], rowY = []; let y = y0; girders.push([0, y - girder / 2, width, girder]);
  for (const k of rows) { if (k === ' ') { girders.push([0, y + girder / 2, width, girder]); y += girder + .06; continue; } const [h, w] = KIND[k], n = Math.round(width / w); rowY.push({ k, y: y + h / 2 });
    for (let i = 0; i < n; i++) cells.push({ k, x: -width / 2 + (i + .5) * w, y: y + h / 2, w, h, i, n, row: rowY.length - 1 });
    y += h; bars.push([0, y + gap / 2, width, gap]); y += gap; }
  return { cells, bars, girders, height: y, rowY }; }

/** Build instanced meshes for a list of placed boards: [{layout, matrix, style(cell, rnd) -> {seed,step,N,g,delay,bright,mode}}]. */
export function buildBoards(boards, U, seed = 5) {
  const group = new THREE.Group(), R = rng(seed), O = new THREE.Object3D(), M = new THREE.Matrix4(); const big = [], small = [], bars = [], gird = [], backs = [], posts = [];
  for (const b of boards) { const { layout: L, matrix } = b; for (const c of L.cells) (c.k === 'X' || c.k === 'L' ? big : small).push([c, matrix, b.style(c, R)]);
    const put = (arr, x, y, z, sx, sy, sz) => { O.position.set(x, y, z); O.rotation.set(0, 0, 0); O.scale.set(sx, sy, sz); O.updateMatrix(); arr.push(matrix.clone().multiply(O.matrix)); };
    for (const [x, y, w, h] of L.bars) put(bars, x, y, .02, w, h * .8, .22); for (const [x, y, w, h] of L.girders) put(gird, x, y, .12, w + .1, h, .62);
    for (const r of L.rowY) { const [h, w] = KIND[r.k], n = Math.round((b.width ?? 14.4) / w), t = r.k === 'S' ? .045 : r.k === 'M' ? .08 : .15; for (let i = 0; i <= n; i++) put(posts, -(b.width ?? 14.4) / 2 + i * w, r.y, .0, t, h, r.k === 'S' ? .1 : .2); }
    const w = b.width ?? 14.4; put(backs, 0, L.height / 2, -.6, w + .4, L.height, 1); }
  const mk = (list, geo, material) => { if (!list.length) return; const n = list.length, m = new THREE.InstancedMesh(geo, material, n), A = new Float32Array(n * 4), B = new Float32Array(n * 4);
    list.forEach(([c, mat, s], i) => { O.position.set(c.x, c.y, 0); O.rotation.set(0, 0, 0); O.scale.set(c.w, c.h, c.h); O.updateMatrix(); m.setMatrixAt(i, M.multiplyMatrices(mat, O.matrix)); A.set([s.seed, s.step, s.N, s.g], i * 4); B.set([s.delay, s.bright, s.mode, R()], i * 4); });
    geo.setAttribute('iA', new THREE.InstancedBufferAttribute(A, 4)); geo.setAttribute('iB', new THREE.InstancedBufferAttribute(B, 4)); m.frustumCulled = false; group.add(m); return m; };
  const fm = flapMaterial(U); const bigM = mk(big, cellGeometry(true), fm), smallM = mk(small, cellGeometry(false), fm);
  const steel = new THREE.MeshStandardMaterial({ color: '#3a393e', metalness: .6, roughness: .42 }), heavy = new THREE.MeshStandardMaterial({ color: '#37353a', metalness: .6, roughness: .4, normalMap: tex.brushed().normalMap, normalScale: new THREE.Vector2(.4, .4) }), black = new THREE.MeshStandardMaterial({ color: '#060506', roughness: .8 });
  const inst = (arr, geo, m) => { if (!arr.length) return; const I = new THREE.InstancedMesh(geo, m, arr.length); arr.forEach((x, i) => I.setMatrixAt(i, x)); I.frustumCulled = false; group.add(I); return I; };
  const box = new THREE.BoxGeometry(1, 1, 1); inst(bars, box, steel); inst(posts, box, steel); inst(gird, box, heavy); inst(backs, box, black);
  return { group, flaps: [bigM, smallM], steel, heavy, black }; }
