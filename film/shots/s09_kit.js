// Toolbox for s09: tileable 3D cloud noise, cloud-sea ray marcher, snow/rock terrain, hewn timber.
import { THREE, RoundedBoxGeometry, BufferGeometryUtils, clamp, lerp, smooth, ease, rng, noise2, noise3, fbm3, tex, particles, shake } from '../engine/lib.js';
export { THREE, RoundedBoxGeometry, BufferGeometryUtils, clamp, lerp, smooth, ease, rng, noise2, noise3, fbm3, tex, particles, shake };

// ---------- tileable billow noise (inverted Worley fbm), R = big billows, G = small ----------
export function cloudVolume(N = 64) {
  const worley = (c, seed) => { const r = rng(seed), P = new Float32Array(c * c * c * 3); for (let i = 0; i < P.length; i++) P[i] = r(); const out = new Float32Array(N * N * N); const s = c / N;
    for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const fx = x * s, fy = y * s, fz = z * s, ix = fx | 0, iy = fy | 0, iz = fz | 0; let m = 9;
      for (let k = -1; k < 2; k++) { const cz = (iz + k + c) % c * c * c; for (let j = -1; j < 2; j++) { const cy = (iy + j + c) % c * c; for (let i = -1; i < 2; i++) { const q = (cz + cy + (ix + i + c) % c) * 3; const dx = ix + i + P[q] - fx, dy = iy + j + P[q + 1] - fy, dz = iz + k + P[q + 2] - fz, d = dx * dx + dy * dy + dz * dz; if (d < m) m = d; } } }
      out[z * N * N + y * N + x] = Math.max(0, 1 - Math.sqrt(m)); } return out; };
  const a = worley(3, 5), b = worley(7, 6), c = worley(13, 7), e = worley(22, 8), d = new Uint8Array(N * N * N * 2);
  for (let i = 0; i < a.length; i++) { d[i * 2] = clamp(a[i] * .6 + b[i] * .3 + c[i] * .16) * 255; d[i * 2 + 1] = clamp(b[i] * .5 + c[i] * .34 + e[i] * .22) * 255; }
  const t = new THREE.Data3DTexture(d, N, N, N); t.format = THREE.RGFormat; t.type = THREE.UnsignedByteType; t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.unpackAlignment = 1; t.needsUpdate = true; return t; }

const COMMON = `precision highp float; precision highp sampler3D; uniform sampler3D uV; uniform sampler2D uN,uC; uniform mat4 uM; uniform vec2 uTan,uRes,uTx; uniform vec3 uS; uniform float uT,uL,uB,uSweep,uSR,uCap,uPre,uHalo;
vec3 haze(vec3 d){ float s=max(0.,dot(normalize(vec3(d.x,0.,d.z)),vec3(0.,0.,-1.))); return mix(vec3(.050,.045,.095),mix(vec3(.155,.115,.185),vec3(.52,.215,.095),pow(s,7.)),.10+.90*uL)+vec3(.34,.115,.030)*pow(s,40.)*(.55+.75*uL); }`;
export const CLOUD_FS = COMMON + `varying vec2 v; uniform sampler2D uCrest;
vec3 sky(vec3 d){ float y=max(d.y,0.); float s=max(0.,dot(d,uS)); vec3 zen=mix(vec3(.010,.020,.058),vec3(.019,.054,.145),uL), mid=mix(vec3(.032,.036,.090),vec3(.088,.104,.225),uL);
  vec3 c=mix(haze(d),mid,smoothstep(0.,.115,y)); c=mix(c,zen,smoothstep(.06,.30,y));
  // high cirrus, lit from beneath
  vec2 q=d.xz/(d.y+.045)*.16; float w=textureLod(uN,q*vec2(.10,.42)+vec2(uT*.0016,0.),0.).g*.65+textureLod(uN,q*vec2(.31,1.5)+vec2(.3+uT*.002,.1),0.).b*.35; float rp=textureLod(uN,q*vec2(1.3,3.4)+vec2(uT*.003,.4),0.).b; float ci=smoothstep(.43,.80,w+.22*(rp-.5))*smoothstep(.03,.12,y);
  c+=ci*mix(vec3(.050,.026,.048),vec3(.62,.235,.105)*(.26+2.*pow(s,12.)),uL);
  c+=mix(vec3(.30,.085,.022)*pow(s,60.)*exp(-y*9.)*1.3+vec3(1.,.30,.07)*pow(s,420.)*(.10+.62*uPre),vec3(1.,.46,.16)*(.13*pow(s,18.)+.50*pow(s,170.)+2.0*pow(s,1800.)),uL); return c; }
float field(vec3 p,out float hb){ vec2 q=p.xz+vec2(uT*11.,uT*5.); float a=textureLod(uN,q/2900.,0.).r, b=textureLod(uN,q/980.+.37,0.).g; hb=-70.+46.*(a-.5)+36.*smoothstep(.36,.72,b); return hb-p.y; }
float dens(vec3 p,float f){ vec3 q=p+vec3(uT*11.,uT*2.2,uT*5.); float n=textureLod(uV,q/215.,0.).r-.46; f+=n*46.; if(f<-9.) return f; float m=textureLod(uV,q/67.+.2,0.).g-.42; f+=m*19.; if(f<-3.) return f; return f+(textureLod(uV,q/24.+.6,0.).g-.42)*7.; }
void main(){ vec3 ro=uM[3].xyz, rd=normalize(mat3(uM)*vec3((v*2.-1.)*uTan,-1.)); 
  float pk=-ro.z/min(rd.z,-1e-3); vec2 pp=ro.xy+rd.xy*pk; float bx=(pp.x+32.)*2.-.5; if(bx>1.&&bx<126.){ float cr=mix(texelFetch(uCrest,ivec2(int(bx),0),0).r,texelFetch(uCrest,ivec2(int(bx)+1,0),0).r,fract(bx)); if(pp.y<cr){ gl_FragColor=vec4(0.,0.,0.,6.e4); return; } }
  float TOP=-18.; vec3 col=vec3(0.); float T=1.,dist=6.0e4;
  float t0=ro.y>TOP?(rd.y<0.?(TOP-ro.y)/rd.y:1e6):40.; float tEnd=rd.y>0.?min(7000.,(TOP-ro.y)/max(rd.y,1e-4)):7000.; float jit=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  if(t0<tEnd){ float t=max(t0,40.); t+=jit*max(2.,t*.012); vec3 hz=haze(rd); float mu=dot(rd,uS); float ph=.34+1.5*pow(max(0.,mu),5.)+3.6*pow(max(0.,mu),46.);
    float sv=0.,ls=-1.; for(int i=0;i<72;i++){ vec3 p=ro+rd*t; float hb; float f=field(p,hb); float base=max(1.6,t*.0085); 
      if(f<-30.){ t+=max(base,(-f-26.)*.75); if(t>tEnd) break; continue; }
      float d=dens(p,f); if(d<0.){ t+=max(base,-d*.55); if(t>tEnd) break; continue; }
      float fo=1./(1.+t*.0022); float den=min(d*.026,.30)*fo; float a=1.-exp(-den*base);
      // light: three taps toward a low sun, plus height-based ambient
      if(ls<0.||T*a>.030||t>ls*1.12){ ls=t; float o=0.,h2; vec3 l=vec3(0.,.32,-.95); vec3 q=p+l*7.; o+=max(0.,dens(q,field(q,h2))); q=p+l*22.; o+=max(0.,dens(q,field(q,h2)))*1.3; q=p+l*62.; o+=max(0.,field(q,h2)+4.)*.9;
      sv=exp(-o*.085)*.94+.06*exp(-o*.015); } float front=uL*smoothstep(-.35,.25,uSweep*1.5-1.+min(t,2200.)/2200.);
      float amb=clamp((p.y-hb)/46.+.62,0.,1.); vec3 am=mix(mix(vec3(.018,.022,.055),vec3(.095,.112,.235),amb),mix(vec3(.014,.017,.050),vec3(.070,.080,.185),amb),uL);
      vec3 c=am+vec3(1.,.43,.155)*sv*ph*front*.78+vec3(.16,.055,.03)*sv*ph*(1.-front)*.35; float fg=1.-exp(-max(0.,t-300.)/4000.); c=mix(c,hz,fg);
      col+=T*a*c; if(T>.5&&T*(1.-a)<=.5) dist=t; T*=1.-a; if(T<.02) break; t+=base; if(t>tEnd) break; } }
  if(T>.02) col+=T*sky(rd); if(T>.5) dist=6.0e4; gl_FragColor=vec4(col,dist); }`;
const RAYS = `uniform vec2 uSun; uniform vec4 uF; uniform vec2 uUp; float shafts(vec2 v){ vec2 p=(v-uSun)*vec2(uTan.x/uTan.y,1.); float r=length(p)+1e-4, g=atan(p.y,p.x)/6.2831853;
  float a=textureLod(uN,vec2(g+uT*.012,.13+uT*.008),0.).g, b=textureLod(uN,vec2(g*2.-uT*.014,.61+r*.03),0.).g, c=textureLod(uN,vec2(g*5.+.4+uT*.006,.27+uT*.02),0.).b, e=textureLod(uN,vec2(g*11.-uT*.02,.77+r*.02),0.).b;
  float s=smoothstep(.34,.74,a*.42+b*.36+c*.22)*(.42+.62*smoothstep(.32,.72,c)+.42*smoothstep(.35,.7,e)); s*=mix(.12,1.,smoothstep(.34,.66,a));
  float up=mix(1.,smoothstep(-.25,.30,p.y/r),uUp.x), reach=smoothstep(uUp.y,uUp.y*.25,r); return s*exp(-r*(1.2+1.6*b))*smoothstep(.0,.22,r)*up*reach; }`;
export const SKYQUAD_FS = COMMON + RAYS + `varying vec2 v; void main(){ vec4 c=vec4(0.); c+=texture2D(uC,v+uTx*vec2(.5,.5)); c+=texture2D(uC,v+uTx*vec2(-.5,.5)); c+=texture2D(uC,v+uTx*vec2(.5,-.5)); c+=texture2D(uC,v-uTx*.5); c*=.25;
  vec3 rd=normalize(mat3(uM)*vec3((v*2.-1.)*uTan,-1.)); float a=acos(clamp(dot(rd,uS),-1.,1.)); float s=smoothstep(uSR,uSR*.90,a)*smoothstep(2.e4,5.e4,c.a); vec3 k=c.rgb+vec3(1.,.72,.38)*10.*s*step(.01,uL)+vec3(1.,.60,.24)*uHalo*(.95*exp(-max(0.,a-uSR)*34.)+.30*exp(-a*9.)); if(uL<.9&&rd.y>.03){ vec2 sg=vec2(atan(rd.x,-rd.z),rd.y)*62., si=floor(sg); vec3 h=fract(sin(vec3(dot(si,vec2(127.1,311.7)),dot(si,vec2(269.5,183.3)),dot(si,vec2(419.2,371.9))))*43758.5453); float st=exp(-dot(sg-si-.2-.6*h.xy,sg-si-.2-.6*h.xy)*mix(1900.,900.,smoothstep(.9,1.,h.z))); k+=mix(vec3(1.,.86,.72),vec3(.78,.88,1.),h.x)*st*step(.74,h.z)*(.05+.95*pow(smoothstep(.74,1.,h.z),4.))*smoothstep(.05,.26,rd.y)*smoothstep(.035,.11,abs(rd.x))*(1.-smoothstep(0.,.9,uL)); } if(uF.x>0.){ float q=shafts(v)*uF.x*(1.-.6*smoothstep(5.e4,2.e3,c.a)); k=k*max(vec3(0.),1.+q*vec3(1.7,.46,-.42))+vec3(1.,.40,.095)*q*.74; } gl_FragColor=vec4(k,1.); }`;

// ---------- terrain ----------
/** Polar heightfield, apex at the origin, +z faces camera. attribute `k`: x = cavity/AO, y = snow bias */
export function mountainGeo({ seed = 1, R = 95, rings = 200, secs = 320, a0 = 0, a1 = Math.PI, far = 0 } = {}) {
  const S = seed * 13.7, rd = rng(seed), ridges = far ? Array.from({ length: 5 }, (_, i) => [i * 1.2566 + rd() * .7, .55 + rd() * .4]) : [[.06, .95], [3.02, .8], [1.98, .92], [1.02, .55], [4.6, .8]];
  const ridged = (x, z, o, f) => { let s = 0, a = .5, w = 1; for (let i = 0; i < o; i++) { let n = 1 - Math.abs(noise3(x * f, z * f, S + i * 3.1)); n *= n; s += a * n * w; w = clamp(n * 1.6); f *= 2.07; a *= far ? .5 : .56; } return s; };
  const height = (x, z, full = true) => { const r = Math.hypot(x, z), wa = noise2(x * .035 + S, z * .035) * .35 * clamp(r / 14), th = Math.atan2(z, x) + wa; let steep = far ? 1.05 : 1.18;
    for (const [a, w] of ridges) { let d = Math.abs(((th - a) % 6.28318 + 9.42478) % 6.28318 - Math.PI); steep = Math.min(steep, lerp(far ? .5 : .52, far ? 1.05 : 1.18, 1 - Math.exp(-d * d * 7)) / lerp(1, w, .5)); }
    let y = -steep * (far ? r + r * r * .012 : Math.max(0, r - (1.0 + .25 * noise2(Math.cos(th) * 1.4 + S, Math.sin(th) * 1.4)) * Math.exp(-r * .2)) + Math.max(0, r - 45) ** 2 * .012); const amp = far ? clamp(r / 20) * 15 : clamp((r - 1.1) / 13) * 8.5; y += (ridged(x, z, full ? (far ? 5 : 7) : 2, far ? .028 : .052) - .62) * amp; if (!far) { const cx = Math.cos(th), sz = Math.sin(th), rib = 1 - Math.abs(noise3(cx * 3.1, sz * 3.1, S + 70 + r * .018)), rb2 = 1 - Math.abs(noise3(cx * 7.3, sz * 7.3, S + 90 + r * .03)); y += ((rib * rib - .55) * 3.6 + (rb2 * rb2 - .55) * 1.5) * clamp((r - 2.2) / 16); } if (!far) y += noise3(x * .55, z * .55, S) * .22 * clamp(r / 2) - (Math.abs(noise3(x * .46, z * .46, S + 21)) * .95 + Math.abs(noise3(x * 1.15, z * 1.15, S + 22)) * .42 - .40) * clamp((r - 1.6) / 5) + noise3(x * 1.7, z * 1.7, S) * .1; if (!far) { const ph = (y + x * .16) / 2.3 + noise3(x * .11, z * .11, S + 33) * 1.1, s = clamp((r - 1.8) / 4) * clamp(.75 + noise3(x * .16, z * .16, S + 35) * .9); y += 2.3 * (.150 * Math.sin(6.2832 * ph) + .035 * Math.sin(12.566 * ph + 1.3)) * s; } if (!far && r < 6) { const lee = Math.hypot((x - .55) / 1.5, (z - .35) / 1.05); y += .52 * Math.exp(-lee * lee) * (1 + .25 * noise3(x * 2.4, z * 2.4, S + 9)); } return y; };
  const n = (rings + 1) * (secs + 1), P = new Float32Array(n * 3), K = new Float32Array(n * 3); let i = 0;
  const GN = 140, gs = 2 * R / (GN - 1), G = new Float32Array(GN * GN); if (!far) for (let a = 0; a < GN; a++) for (let b = 0; b < GN; b++) G[a * GN + b] = height(b * gs - R, a * gs - R);
  const gh = (x, z) => { const u = clamp((x + R) / gs, 0, GN - 1.001), v = clamp((z + R) / gs, 0, GN - 1.001), a = v | 0, b = u | 0, f = u - b, g = v - a, o = a * GN + b; return lerp(lerp(G[o], G[o + 1], f), lerp(G[o + GN], G[o + GN + 1], f), g); };
  const sunVis = (x, y, z) => { if (far) return 1; let h = -9; for (let s = 1.5; s < 46; s *= 1.28) h = Math.max(h, (gh(x, z - s) - y - s * .105) / (1.2 + s * .22)); return 1 - smooth(h, -.25, 1.1); };
  for (let a = 0; a <= rings; a++) { const r = R * (far ? (a / rings) ** 1.25 : (a / rings) ** 1.75); for (let b = 0; b <= secs; b++, i++) { const th = lerp(a0, a1, b / secs), x = Math.cos(th) * r, z = Math.sin(th) * r, y = height(x, z); P[i * 3] = x; P[i * 3 + 1] = y; P[i * 3 + 2] = z; K[i * 3 + 2] = sunVis(x, y, z); K[i * 3] = clamp(.55 + (y - height(x, z, false)) * (far ? .16 : .34)); K[i * 3 + 1] = noise3(x * .11, z * .11, S + 40) * .5 + noise3(x * .4, z * .4, S + 50) * .25;
    if (!far) { const e = 1.5, y0 = height(x, z, false), gx = (height(x + e, z, false) - y0) / e, gz = (height(x, z + e, false) - y0) / e, my = 1 / Math.hypot(1, gx, gz); K[i * 3 + 1] = K[i * 3 + 1] * .45 + (my - .60) * 2.7 + noise3(Math.cos(th) * 8, Math.sin(th) * 8, r * .05 + S) * .42 * clamp(r / 6) + .5 * Math.exp(-r * r / 3.2); } } }
  const I = []; for (let a = 0; a < rings; a++) for (let b = 0; b < secs; b++) { const p = a * (secs + 1) + b, q = p + secs + 1; I.push(p, p + 1, q, q, p + 1, q + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('k', new THREE.BufferAttribute(K, 3)); g.setIndex(I); g.computeVertexNormals(); g.userData.height = height; return g; }
/** Rough angular stones wedged round the foot of the cross, in the terrain's own vertex format. */
export function footStones(height, seed = 5) { const r = rng(seed), P = [], K = [], v = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler(), N = 14;
  for (let i = 0; i < N; i++) { const a = i / N * 6.283 + (r() - .5) * .34, s = .15 + .15 * r() * r() + (i % 4 === 0 ? .07 : 0), R = .56 + s * .8 + r() * .20 + (i % 5 === 2 ? .30 : 0), x = Math.cos(a) * R, z = Math.sin(a) * R * .95, y = height(x, z) - s * .05; e.set((r() - .5) * .9, r() * 6, (r() - .5) * .9); q.setFromEuler(e);
    const g = new THREE.IcosahedronGeometry(1, 2), p = g.attributes.position, cut = Array.from({ length: 9 }, () => [new THREE.Vector3(r() - .5, r() - .5, r() - .5).normalize(), .40 + r() * .30]);
    for (let j = 0; j < p.count; j++) { v.fromBufferAttribute(p, j); for (const [n, d] of cut) { const o = v.dot(n) - d; if (o > 0) v.addScaledVector(n, -o); }
      v.set(v.x * s * 1.7, v.y * s * 1.15, v.z * s * 1.4).applyQuaternion(q); P.push(x + v.x, y + v.y, z + v.z); K.push(clamp(.62 + v.y / s * .5, .12, 1), -.12, 1); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('k', new THREE.Float32BufferAttribute(K, 3)); g.computeVertexNormals(); return g; }
/** Lowest height (on the z = 0 plane, 0.5-unit bins over x = -32..32) that the summit always hides, for any camera of the move. */
export function crestMask(geo, cams) { const N = 128, q = geo.attributes.position.array, out = new Float32Array(N).fill(1e9); for (const [cy, cz] of cams) { const b = new Float32Array(N).fill(-1e3); for (let i = 0; i < q.length; i += 3) { const s = cz / (cz - q[i + 2]); if (s < 0) continue; const j = Math.floor((q[i] * s + 32) * 2), y = cy + (q[i + 1] - cy) * s; if (j >= 0 && j < N && y > b[j]) b[j] = y; } for (let j = 0; j < N; j++) for (let d = -2; d <= 2; d++) out[j] = Math.min(out[j], b[clamp(j + d, 0, N - 1)] - .7); }
  const t = new THREE.DataTexture(out, N, 1, THREE.RedFormat, THREE.FloatType); t.needsUpdate = true; return t; }
/** Points along the crest line of the mountain as the camera sees it, so blown snow leaves the real skyline. */
export function crestPoints(height, n, seed, { reach = 24, pow = 1.5, jitter = .5 } = {}) { const r = rng(seed), N = 240, C = []; for (let i = 0; i <= N; i++) { const x = (i / N * 2 - 1) * reach; let best = -1e9, bz = 0, by = 0; for (let z = -16; z <= 10; z += .4) { const y = height(x, z), s = (y + 6.5) / (60 - z); if (s > best) { best = s; bz = z; by = y; } } C.push([x, by, bz]); }
  const P = new Float32Array(n * 3); for (let i = 0; i < n; i++) { const u = Math.sign(r() - .5) * r() ** pow, c = C[clamp(Math.round((u * .5 + .5) * N), 0, N)]; P.set([c[0] + (r() - .5) * .2, c[1] + (r() - .35) * jitter * .35, c[2] + (r() - .5) * jitter], i * 3); } return P; }
/** Remove the faces of an upright beam that are buried inside the cross-bar (a real lap joint), so nothing can bleed through it. */
export function lapJoint(geo, y0, half, foot) { const q = geo.attributes.position, ix = geo.index.array, keep = []; for (let i = 0; i < ix.length; i += 3) { if ([0, 1, 2].every(j => Math.abs(q.getY(ix[i + j]) - y0) < half)) continue; keep.push(ix[i], ix[i + 1], ix[i + 2]); } geo.setIndex(keep);
  const c = geo.attributes.color; for (let i = 0; i < q.count; i++) { const y = q.getY(i), f = lerp(.10, 1, smooth(Math.abs(y - y0), .44, .80)) * lerp(.35, 1, smooth(y - foot, 0, 1.1)); c.setXYZ(i, f, f, f); } return geo; } // contact shade at the joint and at the foot
export const TERRAIN_VS = `attribute vec3 k; varying vec3 vP,vN,vL,vK; void main(){ vK=k; vL=position; vec4 w=modelMatrix*vec4(position,1.); vP=w.xyz; vN=normalize(mat3(modelMatrix)*normal); gl_Position=projectionMatrix*viewMatrix*w; }`;
export const TERRAIN_FS = COMMON + `uniform sampler2D uRock,uAlb; uniform vec2 uSun; uniform float uHaze,uDet,uSoft; varying vec3 vP,vN,vL,vK;
void main(){ float c0; vec3 N=normalize(vN); vec3 rd=vP-cameraPosition; float dist=length(rd); rd/=dist; float sc=mix(.11,.02,uHaze);
  vec2 q=vec2(vP.x+vP.z*.35,vP.y*.92+vP.x*.12); float g1=texture2D(uAlb,q*sc*1.9).g, g2=texture2D(uAlb,q*sc*7.).g; vec3 n1=texture2D(uRock,q*sc).xyz-.5, n2=texture2D(uRock,q*sc*3.7+.3).xyz-.5; vec3 n3=texture2D(uRock,q.yx*sc*9.1+.17).xyz-.5; vec3 n=normalize(N+vec3(n1.x+n2.x*.8+n3.x*.55,(n1.y+n2.y*.8+n3.y*.55)*.85,0.)*uDet*1.7);
  float snow=smoothstep(.47,.63,N.y*.62+.155+n.y*.10+vK.y*.22+(vK.x-.5)*-.26+(g1-.24)*.16+(g2-.24)*.10*uDet+(1.-uHaze)*((vK.z-.5)*.14-.080*smoothstep(-3.5,-13.,vP.y))); float g3=texture2D(uAlb,vec2(q.x*.35+q.y*.10,q.y*1.9)*sc*2.3+.41).g; float ao=mix(.30,1.,vK.x)*mix(1.,.55+.9*n1.y+.35,.5);
  c0=mix(.42,1.,smoothstep(-13.,-4.,vP.y-uHaze*-100.));
  // power window: the rock behind the title falls into shadow, snow more than stone
  vec2 cw=(gl_FragCoord.xy/uRes-vec2(.5,.085))/vec2(.245,.125); float win=uCap*(1.-uHaze)*exp(-dot(cw*cw,cw*cw)*.7); c0*=1.-win*(.20+.55*snow); vec3 alb=c0*mix(mix(vec3(.030,.031,.040),mix(vec3(.112,.112,.128),vec3(.150,.116,.100),smoothstep(-.35,.35,vK.y+g1-.24)),clamp(vK.x*.62+g1*1.3+g2*.9*uDet+(g3-.24)*1.6*uDet-.30,0.,1.)),vec3(.62,.66,.74)*(.82+g1*.6)*mix(.66,1.,vK.z),snow);
  // dome light: cold zenith, warm glow rolling over the shoulders from behind
  vec3 up=mix(vec3(.240,.305,.560),vec3(.20,.235,.40),uL), side=mix(vec3(.035,.030,.055),vec3(.34,.185,.150),uL); float hx=abs(n.x);
  vec3 c=alb*ao*(up*(.18+.92*max(0.,n.y))*1.0+side*pow(hx,1.5)*.9+up*mix(.42,.25,uL)*max(0.,n.z));
  float fr=pow(1.-max(0.,dot(n,-rd)),3.2); float s=max(0.,dot(rd,uS)); float back=max(0.,dot(n,normalize(vec3(0.,.55,-1.))));
  float wrap=smoothstep(.25,.95,hx)*max(0.,.55-n.z); c+=mix(vec3(.12,.045,.03)+vec3(.55,.17,.06)*uPre,vec3(2.9,1.08,.33),uL)*(.26+pow(s,40.)*2.2)*(fr*.42+back*1.3+wrap*.40)*mix(.10,1.,snow)*ao*mix(.13,1.3,vK.z);
  float sr=length((gl_FragCoord.xy/uRes-uSun)*vec2(uTan.x/uTan.y,1.)); c+=alb*ao*vec3(1.7,.62,.18)*(uL+uB*.12)*exp(-sr*4.2)*(.18+.9*max(0.,n.y)+.5*hx)*(1.-uHaze);
  if(uHaze>.5||vP.y<-19.){ c=mix(c,haze(rd)*mix(.62,.80,uL),uHaze*(1.-exp(-dist/1500.)));
  vec2 uv=gl_FragCoord.xy/uRes; vec3 cl=texture2D(uC,uv).rgb; vec2 tp=uv/uTx, tb=floor(tp), tf=tp-tb-.5; ivec2 ti=ivec2(tb), mx=ivec2(1./uTx+.5)-1; float nz=(texture2D(uN,vP.xy*.0031+vec2(uT*.01,0.)).b-.5);
  float dd=dist+nz*uSoft*2.5, m=0.; vec3 wx=vec3(.5*(.5-tf.x)*(.5-tf.x),.75-tf.x*tf.x,.5*(.5+tf.x)*(.5+tf.x)), wy=vec3(.5*(.5-tf.y)*(.5-tf.y),.75-tf.y*tf.y,.5*(.5+tf.y)*(.5+tf.y));
  for(int y=0;y<3;y++) for(int x=0;x<3;x++) m+=wx[x]*wy[y]*smoothstep(-uSoft,uSoft,dd-texelFetch(uC,clamp(ti+ivec2(x-1,y-1),ivec2(0),mx),0).a); m=max(m,smoothstep(-40.,-56.,vP.y+nz*26.)); c=mix(c,cl,m); } gl_FragColor=vec4(c,1.); }`;

// ---------- hewn timber ----------
export function hewnBeam(w, h, d, seed) { const g = new THREE.BoxGeometry(w, h, d, 10, 90, 8), p = g.attributes.position, v = new THREE.Vector3(); const b = .13;
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const ex = Math.max(0, Math.abs(v.x) - (w / 2 - b)), ez = Math.max(0, Math.abs(v.z) - (d / 2 - b)), ey = Math.max(0, Math.abs(v.y) - (h / 2 - b)); const l = Math.hypot(ex, ey, ez); if (l > b * .999) { const k = b / l; v.x = Math.sign(v.x) * (Math.min(Math.abs(v.x), w / 2 - b) + ex * k); v.y = Math.sign(v.y) * (Math.min(Math.abs(v.y), h / 2 - b) + ey * k); v.z = Math.sign(v.z) * (Math.min(Math.abs(v.z), d / 2 - b) + ez * k); }
    const n = noise3(v.x * 1.2 + seed * 9, v.y * .55, v.z * 1.2) * .045 + noise3(v.x * 3 + seed * 5, v.y * 1.7, v.z * 3) * .02; v.x *= 1 + n; v.z *= 1 + n; p.setXYZ(i, v.x, v.y, v.z); }
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(p.count * 3).fill(1), 3)); g.computeVertexNormals(); return g; }
export function woodMaterial(U) { const S = 256, r = rng(31), h = new Float32Array(S * S); const col = new Float32Array(S); let v = .5; for (let x = 0; x < S; x++) { v = clamp(v + (r() - .5) * .5); col[x] = v; }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const wob = Math.sin(y / S * 6.283) * 3 + Math.sin(y / S * 12.566 + 1) * 1.6; const u = ((x + wob) % S + S) % S, i = u | 0, f = u - i; const c = lerp(col[i], col[(i + 1) % S], f); h[y * S + x] = c * .8 + (c < .18 ? -.5 : 0) + r() * .06; }
  const dn = new Uint8Array(S * S * 4), dc = new Uint8Array(S * S * 4); for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const i = y * S + x, a = h[y * S + (x + S - 1) % S] - h[y * S + (x + 1) % S], b = h[((y + S - 1) % S) * S + x] - h[((y + 1) % S) * S + x], l = Math.hypot(a * 1.6, b * 1.6, 1); dn.set([(a * 1.6 / l * .5 + .5) * 255, (b * 1.6 / l * .5 + .5) * 255, (1 / l * .5 + .5) * 255, 255], i * 4); const c = clamp(.45 + h[i] * .6); dc.set([c * 255, c * 246, c * 236, 255], i * 4); }
  const T = (d, s) => { const t = new THREE.DataTexture(d, S, S); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; if (s) t.colorSpace = THREE.SRGBColorSpace; t.repeat.set(1, 1); t.needsUpdate = true; return t; };
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, color: '#4a3728', roughness: .78, map: T(dc, true), normalMap: T(dn), normalScale: new THREE.Vector2(1.1, 1.1) });
  // sunlight wrapping round the hewn arrises, hottest where the sun sits behind the timber
  m.onBeforeCompile = sh => { sh.uniforms.uSun = U.uSun; sh.uniforms.uRes = U.uRes; sh.uniforms.uL = U.uL; sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec2 uSun,uRes; uniform float uL;')
    .replace('#include <opaque_fragment>', `vec2 sq=(gl_FragCoord.xy/uRes-uSun)*vec2(uRes.x/uRes.y,1.); float sr=length(sq); float fz=pow(1.-clamp(dot(normalize(vNormal),normalize(vViewPosition)),0.,1.),1.25); outgoingLight+=mix(vec3(.10,.050,.055),vec3(3.4,1.35,.42),uL)*fz*min(.62,(.16+1.5*exp(-sr*5.5))*(.7+.6*diffuseColor.r*4.))*vColor.r;\n#include <opaque_fragment>`); };
  return m; }

/** Additive glare on top of everything: core glow, and a thin anamorphic streak (STREAK), each on a quad that only covers what it lights. */
export const SHAFT_VS = `uniform vec2 uSun,uSize; varying vec2 v; void main(){ v=uSun+position.xy*uSize; gl_Position=vec4(v*2.-1.,0.,1.); }`;
export const SHAFT_FS = COMMON + `varying vec2 v; uniform vec2 uSun; uniform vec4 uF;
void main(){ vec2 p=(v-uSun)*vec2(uTan.x/uTan.y,1.);
#ifdef STREAK
  gl_FragColor=vec4(vec3(1.,.66,.36)*exp(-abs(p.y)*230.)*exp(-abs(p.x)*5.5)*uF.z,0.);
#else
  float r=length(p); float core=exp(-r*22.)+.08*exp(-r*6.); gl_FragColor=vec4((vec3(1.,.565,.225)*core*uF.y+vec3(1.,.74,.42)*exp(-r*r*520.)*uF.w)*smoothstep(.46,.26,r),0.);
#endif
}`;
