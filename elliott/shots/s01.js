// s01 THE SPARK: one ember falls onto a black cast-iron floor, touches at 2.0, and fire races through channels that turn out to be a huge five-point star.
// The floor is real bevelled iron plates with gaps between them (channels), a molten bed underneath, and finer engraved lines in the shader. All star maths happens in one folded 36-degree wedge (WEDGE).
import { THREE, mat, tex, particles, rng, noise2, noise3, clamp, smooth, ease, lerp, shake, BufferGeometryUtils } from '../engine/lib.js';
import { BR } from '../engine/brand.js';
export const duration = 4;
export const captions = [];
const HIT = 2, S = .309017, C = .951057, K = .381966, SEC = Math.PI * .4;
const R1 = 10, H1 = .27, R2 = 8.05, H2 = .11, WT = .085, WV = .075, R0 = 1.25, HP = .62, BAND = .09;       // outer / inner outline (radius, half width), tip and valley spokes, centre pool, height of the raised star, height of the frame
const s1 = R1 * S, s2 = R2 * S, s0 = R0 * S;
const TOP = s => s < s2 ? HP * (1 - s / s2) : 0;                                                             // the inner star is a faceted relief, like the one in the logo
const f1 = n => n.toFixed(4);

const WEDGE = /* glsl */`
uniform float uT; const float S=${f1(S)},C=${f1(C)},s1=${f1(s1)},s2=${f1(s2)},s0=${f1(s0)};
// q.x: distance from the nearest point's axis, q.y: along it. ax, ay: that frame in the world. s = dot(q,(C,S)) is constant along every star outline.
vec2 fold(vec2 p,out vec2 ax,out vec2 ay){ float a=floor(atan(p.x,-p.y)/${f1(SEC)}+.5)*${f1(SEC)}; ay=vec2(sin(a),-cos(a)); ax=vec2(cos(a),sin(a)); vec2 q=vec2(dot(p,ax),dot(p,ay)); if(q.x<0.){ q.x=-q.x; ax=-ax; } return q; }
float edgeD(float s,float u){ float R=s/S; return min(R*${f1(K)}+max(0.,u-.2245*R),R+max(0.,C*R-u)); }                    // how far the fire has to run to get here along an outline
float since(float D){ return uT-2.-(D-1.2*(1.-exp(-.8*D)))/9.8; }
float heat(float D,vec2 p){ float q=since(D); if(q<=0.) return 0.; float d=length(p), n=.5+.5*sin(d*.9-uT*3.1+2.*sin(p.x*.7+1.)+2.*sin(p.y*.6)), g=uT-2., b=mod(g,.5);
  float surge=step(.5,g)*(1.-1.5*b)*exp(-pow((d-1.-b*44.)/2.6,2.))*(.35+.2*floor(g*2.)); return smoothstep(0.,.05,q)*(.62+.42*n*n+1.7*exp(-q*8.)+6.*exp(-d*.7-q*6.)+surge); }`;

// ---------- iron plates ----------
function floorGeo() { const P = [], I = [];
  const quad = (a, b, c, d) => { const k = P.length / 3; P.push(...a, ...b, ...c, ...d); I.push(k, k + 1, k + 2, k, k + 2, k + 3); };
  const inset = (poly, d) => poly.map((p, i) => { const a = poly[(i + poly.length - 1) % poly.length], b = poly[(i + 1) % poly.length]; const n = (u, v) => { const x = v[0] - u[0], z = v[1] - u[1], l = Math.hypot(x, z); return [-z / l, x / l]; }, m = n(a, p), k = n(p, b), q = 1 + m[0] * k[0] + m[1] * k[1]; return [p[0] + (m[0] + k[0]) / q * d, p[1] + (m[1] + k[1]) / q * d]; });
  const plate = (poly, top, bev, dep, fan) => { const area = poly.reduce((s, p, i) => { const q = poly[(i + 1) % poly.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0); if (area < 0) poly = [...poly].reverse(); // now the interior is on the left in xz, so faces wind the other way to look up
    const rings = [[0, -dep], [0, -bev], [bev * .32, -bev * .32], [bev, 0]].map(([d, y]) => (d ? inset(poly, d) : poly).map(([x, z]) => [x, top(x, z) + y, z])), n = poly.length;
    for (let k = 0; k < 3; k++) for (let i = 0; i < n; i++) { const j = (i + 1) % n; quad(rings[k][i], rings[k + 1][i], rings[k + 1][j], rings[k][j]); }
    const t = rings[3], b = P.length / 3; if (fan) { t.forEach((p, i) => { const k = P.length / 3; P.push(...fan, ...t[(i + 1) % n], ...p); I.push(k, k + 1, k + 2); }); } else { t.forEach(p => P.push(...p)); for (const f of THREE.ShapeUtils.triangulateShape(t.map(p => new THREE.Vector2(p[0], p[2])), [])) I.push(b + f[0], b + f[2], b + f[1]); } };
  const cut = ([a, b, c], [d, e, f]) => { const D = a * e - b * d; return [(c * e - b * f) / D, (a * f - c * d) / D]; };      // lines as a*x + b*y = c in the wedge
  const V = [-Math.cos(Math.PI / 5), Math.sin(Math.PI / 5)];                                                            // the valley ray: dot(q,V) = 0
  const W = (q, i, m) => { const a = i * SEC, x = q[0] * m; return [Math.cos(a) * x + Math.sin(a) * q[1], Math.sin(a) * x - Math.cos(a) * q[1]]; };
  const quadW = (sa, sb) => [cut([1, 0, WT], [C, S, sa]), cut([1, 0, WT], [C, S, sb]), cut([...V, WV], [C, S, sb]), cut([...V, WV], [C, S, sa])];
  for (let i = 0; i < 5; i++) for (const m of [1, -1]) { const a = Math.cos(i * SEC), ss = Math.sin(i * SEC), top = (x, z) => TOP((a * x + ss * z) * m * C + (ss * x - a * z) * S);
    plate(quadW(s0 + .06, s2 - H2).map(q => W(q, i, m)), top, .055, .5); plate(quadW(s2 + H2, s1 - H1).map(q => W(q, i, m)), () => BAND, .07, .5); }
  const star = (s, r = s / S) => [...Array(10)].map((_, i) => { const a = i * Math.PI / 5, q = i % 2 ? r * K : r; return [Math.sin(a) * q, -Math.cos(a) * q]; });
  plate(star(s0 * .60), (x, z) => HP * .80 + .05 * (1 - Math.hypot(x, z)), .035, .4, [0, HP * 1.08, 0]);              // the little anvil in the middle that the ember lands on
  // the field around it: one big plate with a star cut out
  const st = star(s1 + H1), B = 70, st2 = inset(st, -.09), sq = [[-B, -B], [B, -B], [B, B], [-B, B]], k = P.length / 3, all = [...sq, ...st2]; all.forEach(p => P.push(p[0], 0, p[1])); for (const f of THREE.ShapeUtils.triangulateShape(sq.map(p => new THREE.Vector2(...p)), [st2.map(p => new THREE.Vector2(...p))])) { const [a, b, c] = f.map(i => all[i]); (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < 0 ? I.push(k + f[0], k + f[1], k + f[2]) : I.push(k + f[0], k + f[2], k + f[1]); }
  const mid = inset(st, -.03); for (let i = 0; i < 10; i++) { const j = (i + 1) % 10; for (const [a, ya, b, yb] of [[st, -.5, st, -.09], [st, -.09, mid, -.03], [mid, -.03, st2, 0]]) quad([a[j][0], ya, a[j][1]], [b[j][0], yb, b[j][1]], [b[i][0], yb, b[i][1]], [a[i][0], ya, a[i][1]]); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(P.filter((_, i) => i % 3 !== 1), 2)); g.setIndex(I); const o = g.toNonIndexed(); o.computeVertexNormals();
  // the bed the metal runs in follows the relief a little way below
  const bp = [], T = (a, b, c) => bp.push(...a, ...b, ...c), big = star(s2 + H2); for (let i = 0; i < 10; i++) { const a = big[i], b = big[(i + 1) % 10]; T([0, HP * .72, 0], [b[0], -.16, b[1]], [a[0], -.16, a[1]]); } T([-14, -.17, -14], [-14, -.17, 14], [14, -.17, 14]); T([-14, -.17, -14], [14, -.17, 14], [14, -.17, -14]);
  const bed = new THREE.BufferGeometry(); bed.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3)); return { iron: o, bed }; }

const emberPos = (t, out = new THREE.Vector3()) => { const k = clamp(t / HIT), r = 1 - k; return out.set(-1.7 * Math.sin(r * 3.5) * r ** .8 + .09 * Math.sin(t * 5.1) * r, HP * 1.08 + .03 + 3.75 * (1 - k ** 1.3) + .14 * Math.sin(t * 4.2 + .6) * r, 1.0 * Math.sin(r * 2.6) * r); };

export async function create({ env, W, H }) {
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#05060a'); scene.fog = new THREE.FogExp2('#070910', .02); scene.environment = env('iron');
  const camera = new THREE.PerspectiveCamera(38, 16 / 9, .2, 160), uT = { value: 0 }, uN = { value: tex.noise() }, uE = { value: new THREE.Vector3() }, uEI = { value: 1 };
  const G = floorGeo(), rk = tex.rock(), rep = (x, r) => { const c = x.clone(); c.repeat.set(r, r); c.anisotropy = 8; c.needsUpdate = true; return c; };
  const iron = new THREE.MeshStandardMaterial({ color: '#4a4d53', metalness: .82, roughness: 1, normalMap: rep(rk.normalMap, .34), roughnessMap: rep(rk.roughnessMap, .21), normalScale: new THREE.Vector2(.42, .42) });
  iron.onBeforeCompile = s => { s.uniforms.uT = uT; s.uniforms.uN = uN; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWp=position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vWp; uniform sampler2D uN; ${WEDGE}
      vec2 gAx,gAy,gQ; float gS,gU,gFine,gFd,gR,gSeam; vec2 gFn;
      float line(float d,float w,float aa){ return smoothstep(w+aa,w-aa*.5,abs(d))*min(1.,w*2./aa); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      gQ=fold(vWp.xz,gAx,gAy); gS=dot(gQ,vec2(C,S)); gU=dot(gQ,vec2(-S,C)); gR=length(gQ); float px=length(vec2(length(dFdx(vWp.xz)),length(dFdy(vWp.xz))))*.6, th=atan(gQ.x,gQ.y);
      // engraved lines: rays inside each facet, and a burst of rays standing in the notches outside. The points stay clean.
      gFine=0.; gFd=9.; gFn=vec2(0.); float dl=0.10472, i=floor(th/dl+.5); if(gS<s2-.42&&gR>2.3&&i>.5&&i<5.5){ gFd=gR*sin(th-i*dl); float en=(mod(i,2.)<.5?1.:step(3.4,gR)); gFine=line(gFd,.032,px)*en*smoothstep(s2-.42,s2-.5,gS)*smoothstep(2.3,2.4,gR); gFn=vec2(cos(i*dl),-sin(i*dl))*sign(gFd); }
      if(gS>s1){ float ph=.628319-th, d2=.0785398; i=floor(ph/d2+.5); if(i<5.5){ float r1=i<.5?21.:mod(i,2.)>.5?12.6-i*.25:16.5-i*.4; gFd=gR*sin(ph-i*d2); gFine=line(gFd,mix(.055,.035,min(i,1.)),px)*smoothstep(s1+.75,s1+.85,gS)*smoothstep(r1+.05,r1-.4,gR); float a=.628319-i*d2; gFn=vec2(-cos(a),sin(a))*sign(gFd); } }
      gFn=gFn.x*gAx+gFn.y*gAy; float gro=line(gFd,.085,px)*step(.001,gFine);
      // the far floor is laid in big square plates, bolted at the corners
      vec2 g2=abs(fract(vWp.xz/9.+.5)-.5)*9.; float out1=smoothstep(s1+1.2,s1+1.5,gS); gSeam=max(line(g2.x-0.,.03,px),line(g2.y,.03,px))*out1; float bolt=length(g2-.5); float bl=smoothstep(.17+px,.17-px,bolt)*out1; gSeam=max(gSeam,(smoothstep(.21+px,.21-px,bolt)-bl)*out1);
      float wear=texture2D(uN,vWp.xz*.045).r, spk=texture2D(uN,vWp.xz*.31).g; diffuseColor.rgb*=(.55+.95*wear*wear*1.6)*(.75+.5*spk)*(1.-.88*gFine)*(1.-.85*gSeam)*mix(1.,.34,smoothstep(s1-.2,s1+3.2,gS));`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\nnormal=normalize(mix(normal,nonPerturbedNormal,.78*smoothstep(8.,20.,gR))+(viewMatrix*vec4(gFn.x,0.,gFn.y,0.)).xyz*.55*gro*(1.-gFine));`)
      .replace('#include <emissivemap_fragment>', `{ vec3 N=inverseTransformDirection(normal,viewMatrix), E=vec3(0.); vec2 n=C*gAx+S*gAy, v=-.809017*gAx+.587785*gAy; float inS=step(gS,s1), rz=.55+.9*texture2D(uN,vWp.xz*.17).b; const vec3 up=vec3(0.,.38,0.);
      #define LIT(D,d,dir,k,f) { float h_=heat(D,vWp.xz); if(h_>0.){ float e_=max(d,0.); E+=h_*k*(max(0.,dot(N,normalize(vec3((dir).x,0.,(dir).y)+up)))*exp(-e_*f)*1.25+.05*exp(-e_*f*.45)); } }
      LIT(edgeD(s1,gU),abs(gS-s1)-${f1(H1)},n*sign(s1-gS),1.0,1.5)
      if(gS<s1){ LIT(edgeD(s2,gU),abs(gS-s2)-${f1(H2)},n*sign(s2-gS),.62,2.3) LIT(gQ.y,gQ.x-${f1(WT)},-gAx,.50,2.6) LIT(dot(gQ,vec2(.587785,.809017)),dot(gQ,vec2(-.809017,.587785))-${f1(WV)},-v,.42,2.8) }
      totalEmissiveRadiance+=E*rz*vec3(1.,.075,.008)*.27;
      // the whole star slowly takes heat
      float soak=smoothstep(0.,1.3,since(gR+1.)); totalEmissiveRadiance+=inS*soak*rz*vec3(1.,.06,.006)*(.020+.05*smoothstep(s2-1.3,s2,gS));
      if(gS<s0*.61) totalEmissiveRadiance+=smoothstep(.02,.5,since(0.))*rz*vec3(1.,.050,.005)*(.35+.9*max(0.,dot(N,normalize(vec3(-.5,.8,-.4)))));
      if(gFine>.001){ float h=heat(gR+(gS>s1?.0:.9),vWp.xz); float qf=since(gR+(gS>s1?.0:.9)), br=(.35+1.1*texture2D(uN,vWp.xz*.37).r*texture2D(uN,vWp.xz*1.3).g*2.2)*(.22+.95*exp(-qf*3.2)); totalEmissiveRadiance+=gFine*h*br*vec3(1.,.052,.005)*(gS>s1?1.0*exp(-max(0.,gR-7.)*.12):.95); } }`); };
  const floor = new THREE.Mesh(G.iron, iron); floor.frustumCulled = false; scene.add(floor);
  const bed = new THREE.Mesh(G.bed, new THREE.ShaderMaterial({ uniforms: { uT, uN }, vertexShader: 'varying vec3 w; void main(){ w=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: `varying vec3 w; uniform sampler2D uN; ${WEDGE} void main(){ vec2 ax,ay,q=fold(w.xz,ax,ay); float s=dot(q,vec2(C,S)), u=dot(q,vec2(-S,C)), a1=abs(s-s1)/${f1(H1)}, a2=abs(s-s2)/${f1(H2)}, a3=q.x/${f1(WT)}, a4=dot(q,vec2(-.809017,.587785))/${f1(WV)}, a5=s/s0*.9;
      float m=min(min(a1,a2),min(min(a3,a4),a5)), D=m==a1?edgeD(s1,u):m==a2?edgeD(s2,u):length(q); vec2 dir=normalize(w.xz+1e-4); float n=texture2D(uN,w.xz*.23-dir*uT*.10).g, n2=texture2D(uN,w.xz*.71-dir*uT*.22).r; float c=clamp(1.-m*m,0.,1.), fl=smoothstep(.25,.75,n*.6+n2*.5); float h=heat(D,w.xz);
      float cr=texture2D(uN,w.xz*1.9-dir*uT*.16).b, n3=texture2D(uN,w.xz*.95-dir*uT*.12).r, sk=smoothstep(.40,.60,cr*.45+n3*.45+fl*.28)*smoothstep(1.,.55,m); vec3 col=mix(vec3(1.,.030,.003),vec3(1.,.082,.009),clamp(c*sk,0.,1.))*(.14+1.5*sk*(.35+.65*c)); col=mix(col,vec3(1.,.30,.07)*2.6,clamp(h*.14-.14,0.,.8)*c); gl_FragColor=vec4(vec3(.004,.004,.006)+col*h,1.); }` })); bed.frustumCulled = false; scene.add(bed);

  // light: a cold raking back light that finds the iron, the ember itself, and a cold top light that opens as the crane rises
  const back = new THREE.DirectionalLight('#b9cdf5', 1); back.position.set(-9, 5.6, -21); scene.add(back);
  const key = new THREE.PointLight('#ff5618', 10, 0, 1.5); scene.add(key); const top = new THREE.DirectionalLight('#cfdcff', 0); top.position.set(-9, 8, -5); scene.add(top);
  const haze = new THREE.Mesh(new THREE.PlaneGeometry(90, 26), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uT, uN, uI: { value: 1 } }, vertexShader: 'varying vec2 p; void main(){ p=position.xy+vec2(0.,13.); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: 'uniform sampler2D uN; uniform float uT,uI; varying vec2 p; void main(){ float n=texture2D(uN,p*.022+vec2(uT*.012,-uT*.006)).r*.65+texture2D(uN,p*.055+vec2(-uT*.015,uT*.008)).g*.5; float k=exp(-pow((p.x+9.)/22.,2.)-max(p.y-1.,0.)*.17)*smoothstep(26.,16.,p.y)*smoothstep(-.5,4.5,p.y)*(.12+1.5*n*n); gl_FragColor=vec4(vec3(.24,.34,.60)*k*uI,1.); }' })); haze.position.set(0, 12.6, -34); haze.renderOrder = 1; scene.add(haze);
  // ember
  const em = new THREE.Mesh(new THREE.IcosahedronGeometry(.045, 1), mat.emit('#ff7a30', 14)); scene.add(em); const spr = (c, s) => { const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex.glow(), color: new THREE.Color(c), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, depthTest: false, fog: false })); m.scale.setScalar(s); m.renderOrder = 6; scene.add(m); return m; }; const halo = spr('#ff5a1c', 2), core = spr('#ffb27a', .3);
  // dust, only visible where something lights it: ember close by, cold back light everywhere
  const lit = P => { P.material.uniforms.uE = uE; P.material.uniforms.uEI = uEI; P.material.vertexShader = 'uniform vec3 uE; uniform float uEI;' + P.material.vertexShader; scene.add(P); return P; };
  lit(particles({ count: 1100, seed: 3, box: [20, 7, 18], center: [0, 3.2, 0], size: .06, color: '#ffffff', intensity: 1, sim: `p.y+=sin(t*.5+rnd.x*40.)*.25-t*.12*rnd.y; p.x+=t*.18*(rnd.y-.3)+sin(t*.35+rnd.z*30.)*.12; float q=max(t-2.,0.),R=length(p.xz); p.y+=exp(-R*.12)*(1.-exp(-q*2.2))*(.8+2.6*rnd.z); vec3 dE=p-uE; float l=uEI*1.3/(.14+dot(dE,dE)); c=vec3(.55,.68,1.)*(.03+.13*rnd.x*rnd.x)*exp(-max(p.y,0.)*.22)+vec3(1.,.36,.10)*clamp(l,0.,1.5)+vec3(1.,.30,.07)*smoothstep(0.,.4,q-R*.05)*.7*exp(-max(p.y,0.)*.2); a=smoothstep(1.2,4.,distance(p,cameraPosition));` }));
  { const N = 130, P = particles({ count: N, seed: 8, size: .026, color: '#ff6a24', intensity: 5, sim: `float g=t-rnd.x*2.; p+=vec3(sin(rnd.y*40.+g*3.)*.22*g,.28*g-.25*g*g*rnd.z,cos(rnd.z*40.+g*2.6)*.22*g); a*=step(0.,g)*exp(-g*(2.+3.*rnd.y)-max(t-2.,0.)*16.)*(.7+.3*sin(t*30.+rnd.w*60.)); s*=.35+.9*rnd.w;` }); const p = P.geometry.attributes.position, q = P.geometry.attributes.rnd, v = new THREE.Vector3(); for (let i = 0; i < N; i++) { const b = i / N; emberPos(b * 2, v); p.setXYZ(i, v.x, v.y, v.z); q.setX(i, b); } scene.add(P); }
  // embers lifting off the channels and streaming up past the crane
  const rise = particles({ count: 2000, seed: 12, box: [1, 1, 1], size: .075, color: '#ff5a1c', intensity: 6, sim: `float R=length(p.xz); float g=t-2.05-R*.085-rnd.x*1.0; p.y+=max(g,0.)*(2.+9.*rnd.y*rnd.y)*(1.-.08*g); p.x+=sin(g*2.+rnd.z*30.)*.35*g; p.z+=cos(g*1.7+rnd.x*30.)*.35*g; a*=step(0.,g)*smoothstep(0.,.1,g)*exp(-g*.6)*(.6+.4*sin(t*22.+rnd.w*50.))*smoothstep(1.,5.,distance(p,cameraPosition)); s*=.35+1.6*rnd.w*rnd.w*rnd.w;` });
  { const r = rng(44), p = rise.geometry.attributes.position; for (let i = 0; i < p.count; i++) { const j = (r() * 5 | 0) * SEC, m = r.sign(), k = r(); let q; if (k < .62) { const R = r() < .7 ? R1 : R2, u = r(); q = [lerp(0, R * K * Math.sin(Math.PI / 5), u), lerp(R, R * K * Math.cos(Math.PI / 5), u)]; } else { const a = k < .82 ? 0 : Math.PI / 5, R = r() * R2 * (a ? K : 1); q = [Math.sin(a) * R, Math.cos(a) * R]; } const x = q[0] * m; p.setXYZ(i, Math.cos(j) * x + Math.sin(j) * q[1], .05, Math.sin(j) * x - Math.cos(j) * q[1]); } } scene.add(rise);
  // sparks: ballistic streaks thrown by the touch
  const uA = { value: W / H }; const spk = (() => { const N = 520, p = [], v = [], e = [], ix = [], r = rng(61); for (let i = 0; i < N; i++) { const a = r() * 6.283, el = Math.asin(.30 + .67 * r()), s = 3 + 12 * r() ** 1.6, d = [Math.cos(a) * Math.cos(el) * s, Math.sin(el) * s, Math.sin(a) * Math.cos(el) * s], q = r(), w = r(); for (const [u, c] of [[0, -1], [0, 1], [1, -1], [1, 1]]) { p.push(0, 0, 0); v.push(...d); e.push(u, c, q, w); } const b = i * 4; ix.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('vel', new THREE.Float32BufferAttribute(v, 3)); g.setAttribute('e', new THREE.Float32BufferAttribute(e, 4)); g.setIndex(ix);
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: { uT, uA }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, vertexShader: `attribute vec3 vel; attribute vec4 e; uniform float uT,uA; varying float k; varying vec2 u; vec3 at(float g){ float d=1.1,x=(1.-exp(-d*g))/d; vec3 p=vel*x; p.y+=${f1(HP)}-2.9*g*g; if(p.y<.05) p.y=.05+.25*abs(sin(g*7.+e.z*9.))*exp(-g*2.)*.5; return p; } void main(){ float g=uT-1.985; vec4 A=projectionMatrix*modelViewMatrix*vec4(at(max(g,0.)),1.),B=projectionMatrix*modelViewMatrix*vec4(at(max(0.,g-.05)),1.); vec2 dir=A.xy/A.w-B.xy/B.w; dir.x*=uA; dir=length(dir)<1e-5?vec2(0.,1.):normalize(dir); vec4 P=mix(A,B,e.x); vec2 n=vec2(-dir.y,dir.x)*(.0014+.0020*e.w); n.x/=uA; P.xy+=n*e.y*P.w; gl_Position=g<=0.?vec4(2.,2.,2.,1.):P; k=exp(-g*(1.2+2.4*e.z))*(.6+.4*sin(uT*40.+e.w*60.)); u=vec2(e.x,e.y); }`, fragmentShader: `varying float k; varying vec2 u; void main(){ float a=k*(1.-u.x)*(1.-u.y*u.y); gl_FragColor=vec4(mix(vec3(1.,.22,.04),vec3(1.,.62,.30),k)*a*11.,a); }` })); m.frustumCulled = false; m.renderOrder = 7; return m; })(); scene.add(spk);

  const e = uE.value, C0 = new THREE.Color('#090d16'), C1 = new THREE.Color('#140a08'), rad = Math.PI / 180;
  return { scene, camera, post: { bloom: .42, bloomThreshold: 1, vignette: .4, grain: .04 }, update(t) {
    const g = Math.max(0, t - HIT), hit = t >= HIT - 1e-4; uT.value = t; emberPos(t, e); const flick = 1 + .10 * noise2(t * 9, 3) + .06 * noise2(t * 23, 8), pop = hit ? Math.exp(-g * 6.5) : 0, spread = smooth(g, 0, 1.1);
    const alive = hit ? Math.exp(-g * 14) : 1; em.position.copy(e); em.rotation.set(t * 2.1, t * 3.3, t); em.visible = alive > .02; em.scale.set(1.2, .6, .9).multiplyScalar(alive);
    halo.position.copy(e); halo.scale.setScalar(hit ? 3 + 7 * Math.exp(-g * 9) : 3.4); halo.material.opacity = hit ? .26 * pop : .17 * flick; core.position.copy(e); core.scale.setScalar(hit ? .4 + .9 * pop : .26 * flick); core.material.opacity = hit ? pop : 1; core.material.color.set('#ffb27a').multiplyScalar(hit ? 1.2 + .9 * pop : 3.5); halo.visible = core.visible = pop > .004 || !hit;
    key.position.set(e.x, hit ? lerp(1.1, 3, ease.outCubic(clamp(g / .8))) : Math.max(HP + .35, e.y), e.z); key.intensity = hit ? lerp(14, 26, spread) + 38 * pop : 26 * flick; uEI.value = hit ? 1 + 6 * pop : flick;
    rise.visible = hit; spk.visible = hit && g < 1.9;
    // one heavy crane move: creeps before the touch, is thrown upward by it, and is still climbing at the cut
    const u = clamp((t - 1.95) / 1.75), w = u * u * (3 - 2 * u), late = Math.max(0, t - 3.3) ** 2 / .49; const el = (lerp(7.5, 11, t / 2) + 0) * (1 - w) + 66 * w + 2.4 * late, az = lerp(34, 24, Math.min(t, 2) / 2) * (1 - w) + 4 * w - 3 * late * .6, dist = Math.exp(lerp(Math.log(lerp(8.6, 7.6, t / 4)), Math.log(26), w)) + 1.2 * late;
    const T = [0, lerp(lerp(2.2, 1.35, smooth(t, 0, 2.1)), 0, w), lerp(0, -.7, w)], ce = Math.cos(el * rad) * dist; camera.up.set(0, 1, 0); camera.position.set(T[0] + Math.sin(az * rad) * ce, T[1] + Math.sin(el * rad) * dist, T[2] + Math.cos(az * rad) * ce); camera.fov = lerp(38, 44, w); camera.updateProjectionMatrix(); camera.lookAt(...T); shake(camera, t, .035, .9);
    if (hit) { const j = Math.exp(-g * 5.5); camera.position.y += -.14 * j * Math.sin(g * 34); camera.rotation.z += .006 * j * Math.sin(g * 29); camera.rotation.x += .007 * j * Math.sin(g * 37); }
    haze.material.uniforms.uI.value = .17; haze.position.set(-Math.sin(az * rad) * 34, 12.6, -Math.cos(az * rad) * 34); haze.rotation.y = az * rad; haze.visible = t < 3.2;
    back.intensity = lerp(.55, .30, w); top.intensity = 3.2 * w; scene.environmentIntensity = lerp(.16, .34, w); scene.fog.density = lerp(.052, .010, w); scene.fog.color.lerpColors(C0, C1, spread); scene.background.copy(scene.fog.color);
    const rays = hit && g < 1.2 ? { pos: [0, .3, 0], strength: .7 * Math.exp(-g * 2) * (1 - smooth(g, .8, 1.2)), threshold: 1.3, length: .7 } : null;
    return { fade: 1 - smooth(t, -.08, .45), flash: hit ? .03 * Math.exp(-g * 11) : 0, flashColor: [1, .35, .1], exposure: 1.15, rays, aberration: .0012 + .0012 * pop };
  } };
}
