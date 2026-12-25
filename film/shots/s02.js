// s02 THE SCOREBOARD: a canyon of split-flap digits. One man in front of it. Ticks every 0.5 s.
import { THREE, mat, tex, spot, particles, boxUV, RoundedBoxGeometry, rng, smooth, ease, lerp, clamp, shake, sky } from '../engine/lib.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { layoutBoard, buildBoards, flapUniforms } from './s02_board.js';
export const duration = 4;
export const captions = [{ text: 'STOP BUILDING FOR THE *SCOREBOARD*', at: .35, out: 3.85, style: 'line', y: .92, accent: '#ff4a36' }];

export async function create({ env, engine, W, H }) {
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#0a0304'); scene.fog = new THREE.FogExp2('#2c0908', .021); scene.environment = env('red'); scene.environmentIntensity = .5;
  const camera = new THREE.PerspectiveCamera(62, 16 / 9, .1, 160);
  const U = flapUniforms();
  // ---- boards
  const HY = { v: 0 }; const main = layoutBoard({ rows: 'SSM SSX SMSS LSSM SSSMSS LSSMSS SMSSL SSMSS', y0: 2.3 }); HY.v = main.rowY.find(r => r.k === 'X').y;
  const wing = layoutBoard({ rows: 'SMSS LSSM SSMSS LSMSS SSMSSL SMSSM SSLSS', y0: 2.3, width: 28.8 });
  const steps = [1, 3, 7, 9, 1];
  const rowK = {}; const rk = (c, id, r) => rowK[id + c.row] ??= r.pick([.35, .5, .7, 1, 1.5]);
  const styleMain = (c, r) => { const rb = rk(c, 'm', r), d = Math.hypot(c.x * .5, c.y - HY.v), hero = c.k === 'X'; return { seed: Math.floor(r() * 10), step: hero ? (r(), 1) : r.pick(steps), N: hero ? 3 + (c.i * 2) % 3 : r() < .3 ? r.pick([4, 6, 8]) : 1, g: hero ? 0 : r() < .7 ? 1 : 0, delay: hero ? 0 : d * .0075, bright: hero ? 1.5 : (c.k === 'L' ? .75 : (.10 + r() ** 4 * .9 + .25 * rb * r()) * rb) * lerp(1.1, .6, clamp(d / 34)), mode: hero ? 1 : 0 }; };
  const styleWing = (gain, side) => (c, r) => { const rb = rk(c, 'w', r); return { seed: Math.floor(r() * 10), step: r.pick(steps), N: r() < .3 ? r.pick([4, 6, 8]) : 1, g: r() < .6 ? 1 : 0, delay: .05 + (14.4 - side * c.x) * .0085 + Math.abs(c.y - HY.v) * .004 + r() * .02, bright: gain * (c.k === 'L' ? .34 : (.08 + r() ** 4 * .7 + .2 * rb * r()) * rb), mode: 0 }; };
  const place = (x, z, ry) => new THREE.Matrix4().makeRotationY(ry).setPosition(x, 0, z);
  const A = 1.0, wx = 11.6 + Math.cos(A) * 15.55, wz = .6 + Math.sin(A) * 15.55;
  const B = buildBoards([{ layout: main, matrix: place(0, 0, 0), style: styleMain }, { layout: wing, width: 28.8, matrix: place(-wx, wz, A), style: styleWing(1.4, 1) }, { layout: wing, width: 28.8, matrix: place(wx, wz, -A), style: styleWing(1.1, -1) }], U);
  // the light strips are emissive only, so the steel around them fakes their spill. pyl: channel walls, panel joints, weather streaks. wing(h, d): falloff under the strip on each riser, plus spill on the tread. FILL: a cool rim on the left wing to answer the real one on the right, without a 4th light
  const stripU = { value: 0 }, FILL = 'vec3 fn=inverseTransformDirection(normal,viewMatrix); outgoingLight+=diffuseColor.rgb*vec3(.55,.66,1.1)*pow(max(dot(fn,vec3(.62,.42,.66)),0.),2.)*smoothstep(-7.5,-13.,vWq.x)*smoothstep(1.,7.,vWq.y);', PULSE = 'float spu=sT-floor(sT*2.+1e-4)*.5; float spl=.5+1.7*exp(-abs(vWq.y-spu*70.)*.16)*smoothstep(.5,.3,spu); vec3 spc=vec3(.74,.023,.016)*spl;';
  const spill = (m, glsl, key) => { m.onBeforeCompile = q => { q.uniforms.sT = stripU; q.uniforms.uNz = { value: tex.noise() };
    q.vertexShader = 'varying vec3 vLp; varying vec3 vWq;\n' + q.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vLp=position; vec4 spw=vec4(position,1.);
      #ifdef USE_INSTANCING
        spw=instanceMatrix*spw;
      #endif
      vWq=(modelMatrix*spw).xyz;`);
    q.fragmentShader = 'uniform float sT; uniform sampler2D uNz; varying vec3 vLp, vWq;\n' + q.fragmentShader.replace('#include <opaque_fragment>', `${PULSE} ${FILL} ${glsl}\n#include <opaque_fragment>`); }; m.customProgramCacheKey = () => 's02spill' + key; return m; };
  scene.add(B.group); for (const m of [B.steel, B.heavy]) { m.envMap = env('red'); m.envMapIntensity = 1.3; spill(m, '', 'board'); }
  // ---- wet floor with a real planar reflection
  const rw = Math.round(W / 2), rh = Math.round(W / 4.6), rt = new THREE.WebGLRenderTarget(rw, rh, { type: THREE.HalfFloatType, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, samples: 4 });
  const mc = new THREE.PerspectiveCamera(), fu = { uRefl: { value: rt.texture }, uRM: { value: new THREE.Matrix4() }, uNz: { value: tex.noise() }, uRk: { value: tex.rock().normalMap }, uTk: { value: 0 }, uTm: { value: 0 } };
  const fm = new THREE.MeshStandardMaterial({ color: '#060506', roughness: .55, metalness: 0, normalMap: tex.rock().normalMap, normalScale: new THREE.Vector2(.5, .5), envMap: env('red'), envMapIntensity: .12 });
  fm.onBeforeCompile = s => { Object.assign(s.uniforms, fu);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform mat4 uRM; varying vec4 vR; varying vec3 vWp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvec4 wpp=modelMatrix*vec4(position,1.); vWp=wpp.xyz; vR=uRM*wpp;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uRefl,uNz,uRk; uniform float uTk,uTm; varying vec4 vR; varying vec3 vWp;')
      .replace('#include <opaque_fragment>', `
      float dist=length(cameraPosition-vWp); vec3 vd=(cameraPosition-vWp)/dist; vec3 nz=texture2D(uNz,vWp.xz*.045).rgb; float pud=smoothstep(.28,.46,nz.r*.65+nz.g*.35);
      vec2 rn=(texture2D(uRk,vWp.xz*.33).xy-.5)*mix(.45,.05,pud)+(texture2D(uNz,vWp.zx*.11+uTm*.006).rg-.5)*vec2(.5,1.)*mix(.11,.04,pud); float rr=length((vWp.xz-vec2(0.,5.6))*vec2(1.,.6)); float rip=sin(rr*9.-uTm*26.)*uTk*pud*.0075;
      vec2 ru=vR.xy/vR.w+rn*vec2(.05,.10)*(.3+3./dist)+vec2(rip*.4,rip); float jt=fract(sin(dot(gl_FragCoord.xy,vec2(12.98,78.2)))*43758.5);
      vec3 mir=vec3(0.),stk=vec3(0.); float sw=0.; for(int i=0;i<3;i++) mir+=min(textureLod(uRefl,ru+vec2(0.,(float(i)-1.+jt*.6-.3)*mix(.016,.004,pud)),mix(2.,.2,pud)).rgb,vec3(3.,.7,.7))/3.;
      for(int i=0;i<8;i++){ float o=(float(i)+jt)/8.; float w=exp(-o*1.6); stk+=min(max(textureLod(uRefl,ru+rn*vec2(.08,.34)+vec2(0.,o*.40),1.6).rgb-vec3(.16,.02,.02),vec3(0.)),vec3(2.4,.25,.22))*w; sw+=w; } stk/=sw;
      float dz=vWp.z-5.6, sx=vWp.x/(.24+max(dz,0.)*.085), sh=1.-.85*exp(-sx*sx)*exp(-max(dz,0.)*.20)*smoothstep(-.2,.05,dz); float nr=mix(.42,1.,smoothstep(3.5,12.5,dist)); stk*=sh*nr; // he blocks the wall's glow: a long soft shadow toward the lens
      float fr=.05+.95*pow(1.-clamp(vd.y,0.,1.),4.); float fu=uTm-floor(uTm*2.+1e-4)*.5, wv=(length((vWp.xz-vec2(0.,1.))*vec2(.55,1.))-3.-fu*34.)/(1.1+fu*5.); outgoingLight+=vec3(.34,.022,.012)*exp(-wv*wv)*exp(-fu*5.)*(.25+pud*.75)*(.5+nz.b)*sh*nr; outgoingLight+=mir*fr*mix(.25,.95,pud)*mix(.7,1.,nr)+stk*(.35+fr)*mix(1.5,.95,pud)*(.35+nz.b*1.2);
      #include <opaque_fragment>`); };
  const fg = new THREE.PlaneGeometry(120, 120); { const uv = fg.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 40, uv.getY(i) * 40); }
  const floor = new THREE.Mesh(fg, fm); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  // the lookup is projective, so the mirror camera can aim at the lit part of the wall instead of copying the main camera's pitch
  const bias = new THREE.Matrix4().set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1); mc.fov = 47; mc.aspect = rw / rh; mc.near = .1; mc.far = 120; mc.updateProjectionMatrix();
  const reflect = () => { mc.position.set(camera.position.x, -camera.position.y, camera.position.z); mc.lookAt(0, camera.position.z * .30, 0); mc.updateMatrixWorld();
    fu.uRM.value.copy(bias).multiply(mc.projectionMatrix).multiply(mc.matrixWorldInverse); const r = engine.r; floor.visible = false; r.setRenderTarget(rt); r.setClearColor(scene.background, 1); r.clear(); r.render(scene, mc); floor.visible = true; };
  camera.layers.enable(1); camera.layers.enable(2); mc.layers.enable(1); // haze (1) is mirrored, dust (2) is not
  // ---- the man
  const g = (await new GLTFLoader().loadAsync('assets/s02.glb')).scene; let mg; g.traverse(o => { if (o.isMesh) mg = o.geometry; });
  const man = new THREE.Mesh(mg, new THREE.MeshStandardMaterial({ color: '#0d0c0f', roughness: .62, metalness: 0 })); man.position.set(0, 0, 5.6); man.castShadow = true; const swU = { t: { value: 0 }, rim: { value: 1 } };
  man.material.onBeforeCompile = q => { q.uniforms.swT = swU.t; q.vertexShader = 'uniform float swT;\n' + q.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nfloat sw=smoothstep(1.05,.5,position.y)*smoothstep(.30,.47,position.y); transformed.x+=sw*(.022*sin(swT*2.1+position.y*4.)+.012*sin(swT*5.3+position.x*9.)); transformed.z+=sw*.02*sin(swT*2.7+position.x*6.);');
    q.uniforms.rimK = swU.rim; q.fragmentShader = 'uniform float rimK;\n' + q.fragmentShader.replace('#include <opaque_fragment>', `vec3 wn=inverseTransformDirection(normal,viewMatrix); float rm=pow(1.-abs(dot(normal,normalize(vViewPosition))),2.6);
      outgoingLight+=vec3(1.,.10,.05)*rm*smoothstep(-.1,.7,wn.y*.8-wn.z*.6)*rimK;\n#include <opaque_fragment>`); }; scene.add(man);
  // ---- steel: pylons with a light channel, stepped plinth
  const PY = 62, sh = new THREE.Shape(); [[-.95, -1.6], [.95, -1.6], [.95, 1.35], [.8, 1.5], [.34, 1.5], [.22, 1.3], [.22, 1.05], [-.22, 1.05], [-.22, 1.3], [-.34, 1.5], [-.8, 1.5], [-.95, 1.35]].forEach(([x, y], i) => i ? sh.lineTo(x, y) : sh.moveTo(x, y));
  const pyG = boxUV(new THREE.ExtrudeGeometry(sh, { depth: PY, bevelEnabled: false, steps: 1 }).rotateX(-Math.PI / 2).scale(1, 1, -1), .22); { const ix = pyG.attributes.position; for (let i = 0; i < ix.count; i += 3) { const x = ix.getX(i), y = ix.getY(i), z = ix.getZ(i); ix.setXYZ(i, ix.getX(i + 1), ix.getY(i + 1), ix.getZ(i + 1)); ix.setXYZ(i + 1, x, y, z); } pyG.computeVertexNormals(); }
  const steelM = new THREE.MeshStandardMaterial({ color: '#3b393f', metalness: .55, roughness: .45, normalMap: tex.brushed().normalMap, normalScale: new THREE.Vector2(.14, .14), envMap: env('red'), envMapIntensity: 1.2 });
  const pylM = spill(steelM.clone(), `
      outgoingLight*=.6+.8*texture2D(uNz,vNormalMapUv*vec2(2.6,.10)).g;
      float pj=abs(mod(vLp.y-3.1,5.4)-2.7), pw=fwidth(vLp.y); outgoingLight*=1.-.8*(1.-smoothstep(.03,.03+pw*1.3,pj))*step(abs(fract(vLp.x*.5)-.5),1.); outgoingLight+=outgoingLight*1.2*(smoothstep(.04,.04+pw,pj)-smoothstep(.09,.09+pw,pj));
      float cd=length(vec2(vLp.x,vLp.z-1.17)), ch=smoothstep(.42,.30,abs(vLp.x))*smoothstep(1.02,1.06,vLp.z); outgoingLight+=spc*(ch*.30/(1.+cd*cd*30.)+.012*exp(-cd*2.2)*step(1.3,vLp.z));`, 'pyl');
  const wingM = (h, d) => spill(steelM.clone(), `
      outgoingLight*=.7+.6*texture2D(uNz,vNormalMapUv*vec2(1.3,.35)).g;
      float fd=${(h / 2).toFixed(3)}-vLp.y, fz=${(d / 2).toFixed(3)}-vLp.z; outgoingLight+=spc*(.16*exp(-fd*fd*9.)+.055*exp(-fd*1.2))*smoothstep(.05,.01,fz)+spc*.10*smoothstep(-.15,.6,fz)*smoothstep(.06,.02,fd);`, 'wing' + h);
  const plinM = new THREE.MeshStandardMaterial({ color: '#2a282c', metalness: .2, roughness: .7 });
  const pyl = [[8.35, 0, 0], [-8.35, 0, 0]]; { const off = 14.4 + 1.15; for (const s of [-1, 1]) { pyl.push([s * (wx - Math.cos(A) * off), wz - Math.sin(A) * off, -s * A]); } }
  const O = new THREE.Object3D(), pI = new THREE.InstancedMesh(pyG, pylM, pyl.length); const cols = [], tubes = []; pyl.forEach(([x, z, ry], i) => { O.position.set(x, 0, z); O.rotation.set(0, ry, 0); O.scale.setScalar(1); O.updateMatrix(); pI.setMatrixAt(i, O.matrix); const base = O.matrix.clone(); for (let y = 3.1; y < PY; y += 5.4) cols.push(base.clone().multiply(new THREE.Matrix4().makeTranslation(0, y, 0))); tubes.push(base.clone().multiply(new THREE.Matrix4().makeTranslation(0, PY / 2 + .5, 1.14))); }); pI.frustumCulled = false; scene.add(pI);
  const colG = new RoundedBoxGeometry(2.2, .55, 3.5, 2, .05), cI = new THREE.InstancedMesh(colG, steelM, cols.length); cols.forEach((m, i) => cI.setMatrixAt(i, m)); cI.frustumCulled = false; scene.add(cI);
  const housM = spill(steelM.clone(), `float hs=vWq.y>${HY.v.toFixed(3)}?-fn.y:fn.y; outgoingLight=outgoingLight*.8+vec3(.80,.045,.028)*(.26+.34*exp(-spu*7.))*smoothstep(.1,1.,hs)*(.45+.55*smoothstep(.62,.0,vWq.z))*smoothstep(7.7,6.4,abs(vWq.x));`, 'hous'), hG = boxUV(new RoundedBoxGeometry(15, .32, 1, 2, .035), .22); // heavy beams clamp the counter, their inner faces catch its light
  for (const q of [-1, 1]) { const h = new THREE.Mesh(hG, housM); h.position.set(0, HY.v + q * 2.27, .22); scene.add(h); }
  { const bolts = [], q = new THREE.Quaternion(), X = new THREE.Vector3(1, 1, 1), at = (m, x, z, ax, a) => { for (const y of [-.14, .14]) bolts.push(m.clone().multiply(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q.setFromAxisAngle(ax, a), X))); }; // bolt heads give the collars a scale
    for (const m of cols) { if (m.elements[13] > 27) continue; for (const x of [-.9, -.54, .54, .9]) at(m, x, 1.76, new THREE.Vector3(1, 0, 0), Math.PI / 2); for (const s of [-1, 1]) for (const z of [-.2, .45, 1.1, 1.5]) at(m, s * 1.11, z, new THREE.Vector3(0, 0, 1), -s * Math.PI / 2); }
    for (const s of [-1, 1]) for (let i = 0; i <= 20; i++) bolts.push(new THREE.Matrix4().compose(new THREE.Vector3(-7.2 + i * .72, HY.v + s * 2.27, .73), q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2), X));
    const bI = new THREE.InstancedMesh(new THREE.CylinderGeometry(.055, .07, .06, 7), new THREE.MeshStandardMaterial({ color: '#5a565c', metalness: .5, roughness: .5, envMap: env('red'), envMapIntensity: 1.4 }), bolts.length); bolts.forEach((m, i) => bI.setMatrixAt(i, m)); bI.frustumCulled = false; scene.add(bI); }
  const tubeM = new THREE.ShaderMaterial({ uniforms: { t: { value: 0 }, c: { value: new THREE.Color('#e02a22') } }, vertexShader: 'varying float y,d; void main(){ vec4 w=modelMatrix*instanceMatrix*vec4(position,1.); y=w.y; vec4 mv=viewMatrix*w; d=-mv.z; gl_Position=projectionMatrix*mv; }',
    fragmentShader: 'uniform float t; uniform vec3 c; varying float y,d; void main(){ float u=t-floor(t*2.+1e-4)*.5; float p=exp(-abs(y-u*70.)*.16)*smoothstep(.5,.3,u); gl_FragColor=vec4(c*(.5+1.7*p)*exp(-d*d*.0003),1.); }' });
  const tI = new THREE.InstancedMesh(new THREE.BoxGeometry(.1, PY, .06), tubeM, tubes.length); tubes.forEach((m, i) => tI.setMatrixAt(i, m)); tI.frustumCulled = false; scene.add(tI);
  for (const [w, h, y, z] of [[21.5, .5, .25, 2.9], [20.5, .5, .75, 2.2], [19.6, .5, 1.25, 1.6]]) { const s = new THREE.Mesh(boxUV(new RoundedBoxGeometry(w, h, 3, 3, .09), .2), plinM); s.position.set(0, y, z - 1.5); scene.add(s); }
  const strips = [];
  for (const q of [-1, 1]) for (const [h, d, y, z] of [[1, 3.2, .5, .75], [.9, 2.4, 1.45, .55]]) { const s = new THREE.Mesh(boxUV(new RoundedBoxGeometry(30.5, h, d, 2, .04), .2), wingM(h, d)); s.position.set(q * (wx + Math.sin(A) * -z), y, wz + Math.cos(A) * z); s.rotation.y = -q * A; scene.add(s); const l = new THREE.Matrix4().makeRotationY(-q * A).setPosition(q * (wx + Math.sin(A) * -(z + d / 2)), y + h / 2 - .1, wz + Math.cos(A) * (z + d / 2 + .02)); l.multiply(new THREE.Matrix4().makeScale(300, .05 / PY, .5)); strips.push(l); }
  { const S = new THREE.InstancedMesh(tI.geometry, tubeM, strips.length); strips.forEach((m, i) => S.setMatrixAt(i, m)); S.frustumCulled = false; scene.add(S); }
  // ---- red ground haze between him and the wall, so he reads as a silhouette
  const hazeM = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { t: { value: 0 }, k: { value: 1 }, n: { value: tex.noise() }, hy: { value: HY.v } }, vertexShader: 'varying vec3 w; void main(){ w=(modelMatrix*vec4(position,1.)).xyz; gl_Position=projectionMatrix*viewMatrix*vec4(w,1.); }',
    fragmentShader: 'uniform float t,k,hy; uniform sampler2D n; varying vec3 w; void main(){ float a=texture2D(n,w.xy*vec2(.028,.05)+vec2(t*.010,-t*.014)).r, b=texture2D(n,w.xy*vec2(.06,.09)-vec2(t*.016,t*.006)).g; float m=smoothstep(.25,.95,a*.6+b*.5); float low=exp(-w.y*.42)*exp(-w.x*w.x*.006); vec2 q=(w.xy-vec2(0.,hy))*vec2(.09,.13); float g=exp(-dot(q,q)); float e=.55+.45*smoothstep(0.,.6,w.y); vec2 mq=w.xy-vec2(0.,1.5); g+=6.*exp(-mq.x*mq.x*.10-mq.y*mq.y*.35)*e; gl_FragColor=vec4(vec3(.62,.045,.022)*(low*.55*e+g*.05)*(.35+m)*k*smoothstep(11.,6.5,abs(w.x)-w.y*.12),1.); }' });
  const haze = new THREE.Mesh(new THREE.PlaneGeometry(44, 26), hazeM); haze.position.set(0, 13, 4.2); haze.layers.set(1); scene.add(haze);
  scene.add(sky({ top: '#040203', mid: '#0c0304', bottom: '#2c0806' }));
  // ---- light
  const key = spot({ color: '#ff3a22', intensity: 900, pos: [0, HY.v + 1, 1.2], target: [0, 0, 11], angle: .75, penumbra: .8, map: 1024 }); key.light.shadow.autoUpdate = false; key.light.shadow.needsUpdate = true; scene.add(key);
  const glow = new THREE.PointLight('#ff2d1a', 46, 40, 1.6); glow.position.set(0, HY.v - 1, 6.5); scene.add(glow);
  const cool = spot({ color: '#8ea9e6', intensity: 2300, pos: [-34, 30, 16], target: [4, 9, 0], angle: .6, penumbra: .9, shadow: false }); scene.add(cool);
  const dust = particles({ count: 1200, box: [26, 14, 26], center: [0, 7, 10], size: .024, color: '#ff5a3c', intensity: .75, sim: 'p.y += sin(t*.5+rnd.x*40.)*.35+t*.12; p.x += t*.25*(rnd.y-.5);' }); dust.layers.set(2); scene.add(dust);
  const sift = particles({ count: 900, seed: 9, box: [15.4, .25, .5], center: [0, 0, .75], size: .03, color: '#ff5a3c', intensity: 1.1, sim: `float bt=floor(rnd.x*9.)*.5-.5+rnd.y*rnd.y*.12, q=t-bt; float hy=rnd.z<.5?${(HY.v + 2.3).toFixed(2)}:${(HY.v - 2.25).toFixed(2)}; float v=.9+1.6*rnd.w; p.y+=hy-v*(q-.25*(1.-exp(-q*4.))); p.x+=sin(q*3.+rnd.w*30.)*.06; p.z+=.5*q*rnd.w; a*=step(0.,q)*exp(-q*1.5); s*=.7+q*.5;` }); sift.layers.set(2); scene.add(sift);
  const post = { bloom: .5, bloomRadius: .8, vignette: .5, contrast: 1.08 };
  return { scene, camera, post, update(t) {
    const k = t / duration, beat = t * 2 - Math.floor(t * 2 + 1e-4), hit = Math.exp(-beat * 3.6), esc = lerp(.88, 1.2, k); U.uT.value = t; U.uGain.value = lerp(.9, 1.08, k); U.uKick.value = lerp(.3, .2, k);
    camera.position.set(lerp(-1.7, -.5, ease.inOutQuad(k)), lerp(.5, 1.0, k), lerp(23.5, 16.3, k * (.7 + .3 * k))); camera.lookAt(0, camera.position.y + camera.position.z * lerp(.30, .335, k), 0); shake(camera, t, .02); camera.position.y -= hit * .05; camera.rotation.x += .0065 * Math.exp(-beat * 4.5) * Math.sin(beat * 20 + 1.2);
    key.light.intensity = 150 * (.75 + .7 * hit) * lerp(.9, 1.2, k); glow.intensity = 46 * (.6 + .9 * hit) * esc; tubeM.uniforms.t.value = stripU.value = t; swU.rim.value = .55 + .9 * hit; hazeM.uniforms.t.value = t; hazeM.uniforms.k.value = (.85 + .8 * hit) * esc; fu.uTk.value = hit; swU.t.value = t; fu.uTm.value = t; reflect();
    return { exposure: 1 + .06 * hit, rays: { pos: [0, HY.v, 0], strength: .28 + .25 * hit, threshold: 1.15, length: .42 } }; } };
}
