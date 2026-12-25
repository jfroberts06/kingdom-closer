// Monumental numerals for s11: extruded Anton, plus a distance field of every glyph so the faces can be cut like
// chiselled inscription work (polished rim, glowing groove, faceted ridge) without extra triangles.
import { THREE, tex, BufferGeometryUtils } from '../engine/lib.js';
import { TTFLoader } from 'three/addons/loaders/TTFLoader.js';
import { Font } from 'three/addons/loaders/FontLoader.js';
let font; export const loadFont = async () => font ||= await new Promise((ok, no) => new TTFLoader().load('assets/Anton-Regular.ttf', j => ok(new Font(j)), undefined, no));

const plus = (h, a) => { const s = h / 2, p = [[-a, -s], [a, -s], [a, -a], [s, -a], [s, a], [a, a], [a, s], [-a, s], [-a, a], [-s, a], [-s, -a], [-a, -a]]; return [{ shape: p.map(q => new THREE.Vector2(...q)), holes: [] }]; };
/** Everything stands on y = 0, centred in x, front face toward +z. H = cap height in world units. */
export function numeral(str, { H = 4, depth = 1.1, gap = .05, bevel = .03, res = 440 } = {}) {
  const glyphs = []; let x = 0; for (const ch of str) {
    const mk = n => ch === '+' ? plus(H * .6, H * .105) : font.generateShapes(ch, H / 1.194).map(s => s.extractPoints(n));
    const lo = mk(9), hi = mk(24); let x0 = 1e9, x1 = -1e9, y0 = 1e9; for (const s of hi) for (const p of s.shape) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); }
    const mv = L => L.map(s => ({ shape: s.shape.map(p => new THREE.Vector2(p.x - x0 + x, p.y - y0 + bevel * H)), holes: s.holes.map(h => h.map(p => new THREE.Vector2(p.x - x0 + x, p.y - y0 + bevel * H))) }));
    glyphs.push({ ch, lo: mv(lo), hi: mv(hi), x0: x, x1: x + x1 - x0 }); x += x1 - x0 + (gap + bevel * 2) * H; }
  const W = x - (gap + bevel * 2) * H, off = -W / 2;
  // distance field over the whole word
  const pad = .06 * H, bw = W + pad * 2, bh = H * 1.12, px = res / H, tw = Math.ceil(bw * px), th = Math.ceil(bh * px), data = new Uint16Array(tw * th * 4), hf = THREE.DataUtils.toHalfFloat;
  for (const g of glyphs) { const S = []; for (const s of g.hi) for (const c of [s.shape, ...s.holes]) for (let i = 0; i < c.length; i++) { const a = c[i], b = c[(i + 1) % c.length], dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy; if (l > 1e-10) S.push(a.x, a.y, dx, dy, 1 / l); } const seg = new Float64Array(S), n = seg.length;
    const i0 = Math.max(0, Math.floor((g.x0 + pad - gap * .4 * H) * px)), i1 = Math.min(tw - 1, Math.ceil((g.x1 + pad + gap * .4 * H) * px));
    for (let j = 0; j < th; j++) { const Y = (j + .5) / px; for (let i = i0; i <= i1; i++) { const X = (i + .5) / px - pad; let m = 1e9, gx = 0, gy = 0; for (let k = 0; k < n; k += 5) { const ex = X - seg[k], ey = Y - seg[k + 1]; let u = (ex * seg[k + 2] + ey * seg[k + 3]) * seg[k + 4]; u = u < 0 ? 0 : u > 1 ? 1 : u; const qx = ex - seg[k + 2] * u, qy = ey - seg[k + 3] * u, d = qx * qx + qy * qy; if (d < m) { m = d; gx = qx; gy = qy; } }
      const d = Math.sqrt(m) || 1e-6, o = (j * tw + i) * 4; data[o] = hf(d / H); data[o + 1] = hf(gx / d); data[o + 2] = hf(gy / d); data[o + 3] = hf(1); } } }
  const sdf = new THREE.DataTexture(data, tw, th, THREE.RGBAFormat, THREE.HalfFloatType); sdf.magFilter = THREE.LinearFilter; sdf.minFilter = THREE.LinearMipmapLinearFilter; sdf.generateMipmaps = true; sdf.anisotropy = 4; sdf.needsUpdate = true;
  const geo = (a, b) => { const parts = glyphs.slice(a, b).map(g => { const shapes = g.lo.map(s => { const q = new THREE.Shape(s.shape); q.holes = s.holes.map(h => new THREE.Path(h)); return q; }); const e = new THREE.ExtrudeGeometry(shapes, { depth, bevelEnabled: true, bevelThickness: bevel * H * 1.05, bevelSize: bevel * H, bevelSegments: 3, curveSegments: 1 }); e.deleteAttribute('uv'); e.clearGroups(); const c = BufferGeometryUtils.toCreasedNormals(e, .62), P = c.attributes.position, Q = c.attributes.normal; for (let i = 0; i < P.count; i += 3) { const z = P.getZ(i); if (z === P.getZ(i + 1) && z === P.getZ(i + 2)) for (let k = 0; k < 3; k++) Q.setXYZ(i + k, 0, 0, z > depth / 2 ? 1 : -1); } return c; }); const m = BufferGeometryUtils.mergeGeometries(parts); m.translate(off, 0, -depth / 2); return m; };
  return { geo, W, H, depth, sdf, edges: glyphs.map(g => [g.x0 + off, g.x1 + off]), rect: new THREE.Vector4(off - pad, 0, tw / px, th / px) }; }

/** Gold with chiselled faces. `glowFn` is GLSL `vec3 glow(vec2 p,float blur)`: light lying on the floor, mirrored in the metal. */
export function goldFace(num, U, glowFn, env, o = {}) {
  const m = new THREE.MeshStandardMaterial({ color: '#f1bc5f', metalness: 1, roughness: .2, envMap: env, envMapIntensity: .72, ...o });
  const u = { uS: { value: num.sdf }, uO: { value: num.rect }, uHt: { value: num.H }, uHam: { value: tex.hammered() }, uGl: { value: new THREE.Vector3() }, uSw: { value: new THREE.Vector2(-99, 0) } }; m.userData.u = u;
  m.onBeforeCompile = s => { Object.assign(s.uniforms, U, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 oP,oN,wQ;').replace('#include <begin_vertex>', '#include <begin_vertex>\noP=position; oN=normal; wQ=(modelMatrix*vec4(position,1.)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 oP,oN,wQ; uniform sampler2D uS,uHam; uniform vec4 uO; uniform vec3 uGl; uniform vec2 uSw; uniform float uHt; uniform mat3 normalMatrix; ${glowFn}`)
    .replace('#include <color_fragment>', `vec3 nO=normalize(oN); float cap=step(.9999,nO.z); vec2 su=(oP.xy-uO.xy)/uO.zw, st=max(vec2(1.1)/vec2(textureSize(uS,0)),fwidth(su)*.55); vec4 sf=(texture2D(uS,su+st*vec2(.38,.92))+texture2D(uS,su+st*vec2(-.92,.38))+texture2D(uS,su+st*vec2(-.38,-.92))+texture2D(uS,su+st*vec2(.92,-.38)))*.25; float d=sf.r; vec2 gd=sf.gb; float fw=max(fwidth(d)*1.5,.0018); const float w1=.0175,w2=.034;
      float inG=cap*smoothstep(w1-fw,w1+fw,d)*(1.-smoothstep(w2-fw,w2+fw,d)), inR=cap*smoothstep(w2-fw,w2+fw,d), sideF=smoothstep(.45,.2,abs(nO.z)); float gx=(d-w1)/(w2-w1); float topF=smoothstep(.35,.6,nO.y);
      vec2 hu=sideF>.5?(abs(nO.x)>abs(nO.y)?oP.zy:oP.xz):oP.xy; vec3 hm=texture2D(uHam,hu*.34).xyz*2.-1.; vec3 h2=texture2D(uHam,hu*1.3+.37).xyz*2.-1.;
      vec3 nC=normalize(vec3(-gd*.62*inR+gd*1.3*clamp((.5-gx)*2.,-1.,1.)*inG+(hm.xy*.30+h2.xy*.10)*inR+h2.xy*.012,1.)); vec3 tS=abs(nO.x)>abs(nO.y)?vec3(0.,hm.y,hm.x):vec3(hm.x,0.,hm.y); vec3 nF=cap>.5?nC:normalize(nO+tS*mix(.30,.08,topF)*sideF);
      float lip=smoothstep(.12,.10,abs(abs(oP.z)-${(num.depth / 2 - .22).toFixed(3)})*1.)*sideF; diffuseColor.rgb*=mix(1.,.80,inR); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.30,.17,.055),sideF*(1.-lip*.8)); diffuseColor.rgb*=1.-.75*inG;`)
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(mix(.13,.30,inR),.40,sideF*(1.-lip)); roughnessFactor+=(h2.x)*.06; roughnessFactor=max(roughnessFactor,max(.46*inG,.55*topF*sideF)); roughnessFactor=max(roughnessFactor,2.1*max(inG*(1.-inG),inR*(1.-inR))); { vec3 nx=dFdx(nF),ny=dFdy(nF); float a2=roughnessFactor*roughnessFactor; roughnessFactor=sqrt(sqrt(min(a2*a2+min(.16*(dot(nx,nx)+dot(ny,ny)),.05),1.))); }')
    .replace('#include <normal_fragment_maps>', 'normal=normalize(normalMatrix*nF);')
    .replace('#include <lights_fragment_maps>', 'radiance+=getIBLRadiance(geometryViewDir,geometryNormal,material.roughness);')   // pure metal: no diffuse lookup
    .replace('#include <opaque_fragment>', `{ vec3 wN=inverseTransformDirection(normal,viewMatrix), wV=normalize(wQ-cameraPosition), R=reflect(wV,wN); float ao=1.-.55*exp(-wQ.y*2.2); outgoingLight*=ao;
        if(R.y<-.02){ float k=wQ.y/-R.y; vec2 hp=wQ.xz+R.xz*k; float gb=.10+k*.055+roughnessFactor*.75; outgoingLight+=diffuseColor.rgb*glow(hp,max(gb,uMode==1?1.1:1.5))*exp(-k*.06)*smoothstep(.02,.32,-R.y)*(uMode==1?vec3(.58,1.4,4.0):vec3(1.05,1.85,3.4)); }
        vec3 fl=glow(wQ.xz+wN.xz*.9,1.6); outgoingLight+=diffuseColor.rgb*fl*exp(-wQ.y*.9)*(.35+.65*max(0.,.4-wN.y))*.75;
        float sw=(oP.x+oP.y*.38-uHt*.19+wN.x*1.5+wN.y*.5-uSw.x)/.62; outgoingLight+=diffuseColor.rgb*vec3(1.,.93,.78)*uSw.y*exp(-sw*sw)*(1.-.7*inG)*(.35+.65*max(0.,wN.z));   // a slow bar of light crossing the word
        float q=uGl.x-wQ.y, on=smoothstep(0.,.5,q); float I=on*(uGl.y+uGl.z*exp(-max(q,0.)*.9)); vec3 hot=mix(vec3(1.,.52,.14),vec3(1.,.80,.46),clamp(I*.1-.1,0.,.8)); outgoingLight+=hot*I*(inG*(1.-.45*abs(gx*2.-1.))+cap*.10*exp(-abs(d-.0245)*85.)*(1.-inG)); float lm=dot(outgoingLight,vec3(.3,.59,.11)); outgoingLight=mix(outgoingLight,vec3(lm)*vec3(1.12,1.,.80),smoothstep(1.2,5.,lm)*.55)/(1.+max(0.,lm-.75)*.42); }
      #include <opaque_fragment>`); };
  return m; }
