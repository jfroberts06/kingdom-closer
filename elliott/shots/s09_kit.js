// Toolbox for s09: tileable 3D cloud noise, cloud-sea ray marcher, the spine-and-spur ridge builder, the backlit rim shader. Grown from the KINGDOM summit kit.
import { THREE, clamp, lerp, smooth, ease, rng, noise2, noise3, tex, particles, shake } from '../engine/lib.js';
export { THREE, clamp, lerp, smooth, ease, rng, noise2, noise3, tex, particles, shake };

// ---------- tileable billow noise (inverted Worley fbm), R = big billows, G = small ----------
export function cloudVolume(N = 64) {
  const worley = (c, seed) => { const r = rng(seed), P = new Float32Array(c * c * c * 3); for (let i = 0; i < P.length; i++) P[i] = r(); const out = new Float32Array(N * N * N); const s = c / N;
    for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const fx = x * s, fy = y * s, fz = z * s, ix = fx | 0, iy = fy | 0, iz = fz | 0; let m = 9;
      for (let k = -1; k < 2; k++) { const cz = (iz + k + c) % c * c * c; for (let j = -1; j < 2; j++) { const cy = (iy + j + c) % c * c; for (let i = -1; i < 2; i++) { const q = (cz + cy + (ix + i + c) % c) * 3; const dx = ix + i + P[q] - fx, dy = iy + j + P[q + 1] - fy, dz = iz + k + P[q + 2] - fz, d = dx * dx + dy * dy + dz * dz; if (d < m) m = d; } } }
      out[z * N * N + y * N + x] = Math.max(0, 1 - Math.sqrt(m)); } return out; };
  const a = worley(3, 5), b = worley(7, 6), c = worley(13, 7), e = worley(22, 8), d = new Uint8Array(N * N * N * 2);
  for (let i = 0; i < a.length; i++) { d[i * 2] = clamp(a[i] * .6 + b[i] * .3 + c[i] * .16) * 255; d[i * 2 + 1] = clamp(b[i] * .5 + c[i] * .34 + e[i] * .22) * 255; }
  const t = new THREE.Data3DTexture(d, N, N, N); t.format = THREE.RGFormat; t.type = THREE.UnsignedByteType; t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.unpackAlignment = 1; t.needsUpdate = true; return t; }


const COMMON = `precision highp float; precision highp sampler3D; uniform sampler3D uV; uniform sampler2D uN,uC; uniform mat4 uM; uniform vec4 uTan; uniform vec2 uRes,uTx; uniform vec3 uS; uniform float uT,uL,uB,uSweep,uSR,uCap,uPre,uHalo;
vec3 ray(vec2 v){ return normalize(mat3(uM)*vec3((v*2.-1.+uTan.zw)*uTan.xy,-1.)); }
vec3 haze(vec3 d){ float s=max(0.,dot(normalize(vec3(d.x,0.,d.z)),vec3(0.,0.,-1.))); return mix(vec3(.060,.090,.120),mix(vec3(.120,.158,.195),vec3(.60,.150,.030),pow(s,7.)),.05+.95*uL)+vec3(.26,.062,.010)*pow(s,44.)*(.55+.6*uL); }`;
export const CLOUD_FS = COMMON + `varying vec2 v; uniform sampler2D uCrest;
vec3 sky(vec3 d){ float y=max(d.y,0.); float s=max(0.,dot(d,uS)); vec3 zen=mix(vec3(.0085,.0185,.0310),vec3(.012,.034,.060),uL), mid=mix(vec3(.034,.058,.084),vec3(.066,.108,.152),uL);
  vec3 c=mix(haze(d),mid,smoothstep(0.,.125,y)); c=mix(c,zen,smoothstep(.05,.34,y));
  // high wind-combed cirrus, lit from beneath
  vec2 q=d.xz/(d.y+.045)*.16; q=mat2(.92,.39,-.39,.92)*q; float w=textureLod(uN,q*vec2(.09,.36)+vec2(uT*.0022,0.),0.).g*.65+textureLod(uN,q*vec2(.27,1.7)+vec2(.3+uT*.003,.1),0.).b*.35; float rp=textureLod(uN,q*vec2(1.1,3.9)+vec2(uT*.004,.4),0.).b; float ci=smoothstep(.42,.78,w+.24*(rp-.5))*smoothstep(.02,.11,y);
  c+=ci*mix(vec3(.026,.036,.050),mix(vec3(.10,.125,.15),vec3(.82,.225,.050),pow(s,5.))*(.42+2.2*pow(s,14.)),uL);
  c+=mix(vec3(.26,.070,.014)*pow(s,60.)*exp(-y*9.)*1.2+vec3(1.,.27,.05)*pow(s,420.)*(.06+.60*uPre),vec3(1.,.345,.080)*(.11*pow(s,14.)+.55*pow(s,150.)+2.0*pow(s,1800.)),uL); return c; }
float field(vec3 p,out float hb){ vec2 q=p.xz+vec2(uT*13.,uT*4.); float a=textureLod(uN,q/2900.+.13,0.).r, b=textureLod(uN,q/980.+.61,0.).g; hb=-70.+46.*(a-.5)+36.*smoothstep(.36,.72,b); return hb-p.y; }
float dens(vec3 p,float f){ vec3 q=p+vec3(uT*13.,uT*2.2,uT*4.); float n=textureLod(uV,q/215.,0.).r-.46; f+=n*46.; if(f<-9.) return f; float m=textureLod(uV,q/67.+.2,0.).g-.42; f+=m*19.; if(f<-3.) return f; return f+(textureLod(uV,q/24.+.6,0.).g-.42)*7.; }
void main(){ vec3 ro=uM[3].xyz, rd=ray(v);
  float pk=-ro.z/min(rd.z,-1e-3); vec2 pp=ro.xy+rd.xy*pk; float bx=(pp.x+32.)*2.-.5; if(bx>1.&&bx<126.){ float cr=mix(texelFetch(uCrest,ivec2(int(bx),0),0).r,texelFetch(uCrest,ivec2(int(bx)+1,0),0).r,fract(bx)); if(pp.y<cr){ gl_FragColor=vec4(0.,0.,0.,6.e4); return; } }
  float TOP=-18.; vec3 col=vec3(0.); float T=1.,dist=6.0e4;
  float t0=ro.y>TOP?(rd.y<0.?(TOP-ro.y)/rd.y:1e6):40.; float tEnd=rd.y>0.?min(7000.,(TOP-ro.y)/max(rd.y,1e-4)):7000.; float jit=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  if(t0<tEnd){ float t=max(t0,40.); t+=jit*max(2.,t*.012); vec3 hz=haze(rd); float mu=dot(rd,uS); float ph=.34+1.4*pow(max(0.,mu),5.)+3.4*pow(max(0.,mu),46.);
    float sv=0.,ls=-1.; for(int i=0;i<64;i++){ vec3 p=ro+rd*t; float hb; float f=field(p,hb); float base=max(1.6,t*.0092);
      if(f<-30.){ t+=max(base,(-f-26.)*.75); if(t>tEnd) break; continue; }
      float d=dens(p,f); if(d<0.){ t+=max(base,-d*.55); if(t>tEnd) break; continue; }
      float fo=1./(1.+t*.0022); float den=min(d*.026,.30)*fo; float a=1.-exp(-den*base);
      if(ls<0.||T*a>.030||t>ls*1.12){ ls=t; float o=0.,h2; vec3 l=vec3(0.,.32,-.95); vec3 q=p+l*7.; o+=max(0.,dens(q,field(q,h2))); q=p+l*22.; o+=max(0.,dens(q,field(q,h2)))*1.3; q=p+l*62.; o+=max(0.,field(q,h2)+4.)*.9;
      sv=exp(-o*.085)*.94+.06*exp(-o*.015); } float front=uL*smoothstep(-.35,.25,uSweep*1.5-1.+min(t,2200.)/2200.);
      float amb=clamp((p.y-hb)/46.+.62,0.,1.); vec3 am=mix(mix(vec3(.018,.030,.043),vec3(.096,.140,.185),amb),mix(vec3(.013,.020,.030),vec3(.060,.080,.104),amb),uL);
      vec3 c=am+vec3(1.,.33,.095)*sv*ph*front*.72+vec3(.13,.040,.012)*sv*ph*(1.-front)*.35; float fg=1.-exp(-max(0.,t-300.)/4000.); c=mix(c,hz,fg);
      col+=T*a*c; if(T>.5&&T*(1.-a)<=.5) dist=t; T*=1.-a; if(T<.02) break; t+=base; if(t>tEnd) break; } }
  if(T>.02) col+=T*sky(rd); if(T>.5) dist=6.0e4; gl_FragColor=vec4(col,dist); }`;
// long, broad blades of light. p.x is squashed so the fan lies down across the wide frame instead of standing up like a sunburst
const RAYS = `uniform vec2 uSun; uniform vec4 uF; uniform vec2 uUp; float shafts(vec2 v){ vec2 p=(v-uSun)*vec2(uTan.x/uTan.y,1.); float r=length(p)+1e-4, g=atan(p.y,p.x*.72)/6.2831853;
  float a=textureLod(uN,vec2(g+uT*.020,.33+uT*.008),0.).g, b=textureLod(uN,vec2(g*2.-uT*.022,.81+r*.02),0.).g, c=textureLod(uN,vec2(g*4.+.4+uT*.012,.57+uT*.02),0.).b, e=textureLod(uN,vec2(g*9.-uT*.03,.17+r*.02),0.).b;
  float s=smoothstep(.36,.72,a*.46+b*.36+c*.18)*(.50+.60*smoothstep(.34,.70,c)+.26*smoothstep(.35,.7,e)); s*=mix(.10,1.,smoothstep(.36,.64,a));
  float up=mix(1.,smoothstep(-.22,.26,p.y/r),uUp.x), reach=smoothstep(uUp.y,uUp.y*.25,r); return s*exp(-r*(.95+1.2*b))*smoothstep(.0,.20,r)*up*reach; }`;
export const SKYQUAD_FS = COMMON + RAYS + `varying vec2 v; void main(){ vec4 c=vec4(0.); c+=texture2D(uC,v+uTx*vec2(.5,.5)); c+=texture2D(uC,v+uTx*vec2(-.5,.5)); c+=texture2D(uC,v+uTx*vec2(.5,-.5)); c+=texture2D(uC,v-uTx*.5); c*=.25;
  vec3 rd=ray(v); float a=acos(clamp(dot(rd,uS),-1.,1.)); float s=smoothstep(uSR,uSR*.90,a)*smoothstep(2.e4,5.e4,c.a); vec3 k=c.rgb+vec3(1.,.80,.55)*11.*s*step(.01,uL)+vec3(1.,.43,.13)*uHalo*(.95*exp(-max(0.,a-uSR)*36.)+.26*exp(-a*9.));
  if(uL<.9&&rd.y>.03){ vec2 sg=vec2(atan(rd.x,-rd.z),rd.y)*62., si=floor(sg); vec3 h=fract(sin(vec3(dot(si,vec2(127.1,311.7)),dot(si,vec2(269.5,183.3)),dot(si,vec2(419.2,371.9))))*43758.5453); float st=exp(-dot(sg-si-.2-.6*h.xy,sg-si-.2-.6*h.xy)*mix(1900.,900.,smoothstep(.9,1.,h.z))); k+=vec3(.80,.90,1.)*st*step(.80,h.z)*(.03+.62*pow(smoothstep(.80,1.,h.z),4.))*smoothstep(.06,.26,rd.y)*smoothstep(.035,.11,abs(rd.x))*(1.-smoothstep(0.,.9,uL)); }
  if(uF.x>0.){ float q=shafts(v)*uF.x*(1.-.55*smoothstep(5.e4,2.e3,c.a)); k=k*max(vec3(0.),1.+q*vec3(1.5,.45,.10))+mix(vec3(1.,.30,.060),vec3(1.,.44,.17),smoothstep(.25,.9,q))*q*.74; } gl_FragColor=vec4(k,1.); }`;

// ---------- terrain ----------
export const TERRAIN_VS = `attribute vec3 k; varying vec3 vP,vN,vK; void main(){ vK=k; vec4 w=modelMatrix*vec4(position,1.); vP=w.xyz; vN=normalize(mat3(modelMatrix)*normal); gl_Position=projectionMatrix*viewMatrix*w; }`;
export const TERRAIN_FS = COMMON + `uniform sampler2D uRock,uAlb; uniform vec2 uSun; uniform vec4 uWin; uniform float uHaze,uDet,uSoft; varying vec3 vP,vN,vK;
void main(){ vec3 N=normalize(vN); vec3 rd=vP-cameraPosition; float dist=length(rd); rd/=dist; float sc=mix(.11,.02,uHaze);
  vec2 q=vec2(vP.x+vP.z*.55,vP.y*.92+vP.x*.12); float g1=texture2D(uAlb,q*sc*1.9).g, g2=texture2D(uAlb,q*sc*7.).g; vec3 n1=texture2D(uRock,q*sc).xyz-.5, n2=texture2D(uRock,q*sc*3.7+.3).xyz-.5; vec3 n3=texture2D(uRock,q.yx*sc*9.1+.17).xyz-.5; vec3 n=normalize(N+vec3(n1.x+n2.x*.8+n3.x*.55,(n1.y+n2.y*.8+n3.y*.55)*.85,0.)*uDet*1.8);
  float snow=smoothstep(.55,.70,N.y*.66+.090+n.y*.12+vK.y*.24+(vK.x-.5)*-.22+(g1-.24)*.20+(g2-.24)*.12*uDet+uHaze*.03-(1.-uHaze)*.10*smoothstep(-5.,-15.,vP.y)); float g3=texture2D(uAlb,vec2(q.x*.35+q.y*.10,q.y*1.15)*sc*1.7+.41).g; float ao=mix(.26,1.,vK.x)*mix(1.,.55+.9*n1.y+.35,.5);
  float c0=mix(.50,1.,smoothstep(-16.,-5.,vP.y+uHaze*100.));
  vec2 cw=(gl_FragCoord.xy/uRes-uWin.xy)/uWin.zw; float win=uCap*(1.-uHaze)*exp(-dot(cw*cw,cw*cw)*.7); c0*=1.-win*(.25+.50*snow);
  vec3 alb=c0*mix(mix(vec3(.026,.028,.031),mix(vec3(.108,.114,.122),vec3(.138,.122,.110),smoothstep(-.35,.35,vK.y+g1-.24)),clamp(vK.x*.62+g1*1.3+g2*.9*uDet+(g3-.24)*1.15*uDet-.30,0.,1.)),vec3(.60,.65,.70)*(.82+g1*.6)*mix(.66,1.,vK.z),snow);
  vec3 up=mix(vec3(.270,.410,.560),vec3(.150,.225,.315),uL), side=mix(vec3(.030,.042,.056),vec3(.27,.120,.062),uL); float hx=abs(n.x);
  vec3 c=alb*ao*(up*(.18+.92*max(0.,n.y))+side*pow(hx,1.5)*.9+up*mix(.42,.27,uL)*max(0.,n.z));
  float fr=pow(1.-max(0.,dot(n,-rd)),3.2); float s=max(0.,dot(rd,uS)); float back=max(0.,dot(n,normalize(vec3(0.,.55,-1.))));
  float wrap=smoothstep(.25,.95,hx)*max(0.,.55-n.z); c+=mix(vec3(.050,.070,.092)+vec3(.55,.15,.035)*uPre*pow(s,24.),vec3(3.0,.86,.18),uL)*(.24+pow(s,40.)*2.2)*(fr*.42+back*1.35+wrap*.42)*mix(.13,1.,snow)*ao*mix(.13,1.3,vK.z);
  float sr=length((gl_FragCoord.xy/uRes-uSun)*vec2(uTan.x/uTan.y,1.)); c+=alb*ao*vec3(1.75,.50,.10)*(uL+uB*.12)*exp(-sr*4.6)*(.18+.9*max(0.,n.y)+.5*hx)*(1.-uHaze);
  // light spilling through the air in front of the ridge, so depth reads
  c+=vec3(.105,.030,.006)*uL*exp(-sr*4.2)*smoothstep(26.,60.,dist)*(1.-uHaze);
  if(uHaze>.5||vP.y<-19.){ c=mix(c,haze(rd)*mix(.66,.80,uL),uHaze*(1.-exp(-dist/1500.)));
  vec2 uv=gl_FragCoord.xy/uRes; vec3 cl=texture2D(uC,uv).rgb; vec2 tp=uv/uTx, tb=floor(tp), tf=tp-tb-.5; ivec2 ti=ivec2(tb), mx=ivec2(1./uTx+.5)-1; float nz=(texture2D(uN,vP.xy*.0031+vec2(uT*.01,0.)).b-.5);
  float dd=dist+nz*uSoft*2.5, m=0.; vec3 wx=vec3(.5*(.5-tf.x)*(.5-tf.x),.75-tf.x*tf.x,.5*(.5+tf.x)*(.5+tf.x)), wy=vec3(.5*(.5-tf.y)*(.5-tf.y),.75-tf.y*tf.y,.5*(.5+tf.y)*(.5+tf.y));
  for(int y=0;y<3;y++) for(int x=0;x<3;x++) m+=wx[x]*wy[y]*smoothstep(-uSoft,uSoft,dd-texelFetch(uC,clamp(ti+ivec2(x-1,y-1),ivec2(0),mx),0).a); m=max(m,uHaze*smoothstep(-40.,-56.,vP.y+nz*26.)); c=mix(c,cl,m); } gl_FragColor=vec4(c,1.); }`;

// ---------- cross and soldiers: one shader, black against the light, with the sun wrapping round every edge ----------
export const RIM_VS = `varying vec3 vP,vN; varying float vC,vI; uniform float uT,uSway;
void main(){ vec4 p=vec4(position,1.); vec3 n=normal; vI=0.;
#ifdef USE_COLOR
  vC=color.r;
#else
  vC=1.;
#endif
#ifdef USE_INSTANCING
  vec3 o=instanceMatrix[3].xyz; float ph=dot(o,vec3(3.1,1.7,2.3)); vI=fract(sin(ph*7.13)*437.5); float h=position.y; p.x+=sin(uT*1.1+ph)*.010*h*h*.5; p.z+=(sin(uT*1.6+ph*1.7)*.006)*smoothstep(.9,1.4,h); p=instanceMatrix*p; n=mat3(instanceMatrix)*n;
#endif
  p=modelMatrix*p; vP=p.xyz; vN=normalize(mat3(modelMatrix)*n); gl_Position=projectionMatrix*viewMatrix*p; }`;
export const RIM_FS = COMMON + `uniform vec2 uSun; uniform vec3 uCol; uniform float uRim,uPow; varying vec3 vP,vN; varying float vC,vI;
void main(){ vec3 rd=normalize(vP-cameraPosition), n=normalize(vN); if(dot(n,rd)>0.) n=-n; float nv=max(0.,dot(n,-rd));
  vec3 up=mix(vec3(.225,.330,.450),vec3(.165,.225,.300),uL); vec3 c=uCol*(.8+.4*vI)*vC*(up*(.22+.78*max(0.,n.y))+up*.55*max(0.,n.z)+mix(vec3(.02,.03,.04),vec3(.10,.045,.02),uL)*pow(abs(n.x),2.));
  float sr=length((gl_FragCoord.xy/uRes-uSun)*vec2(uTan.x/uTan.y,1.)); float side=clamp(n.x*sign(uSun.x-gl_FragCoord.x/uRes.x)*min(1.,sr*5.)*.75+.42+n.y*.55-max(0.,n.z)*.5,.03,1.3);
  float fz=pow(1.-nv,uPow); c+=mix(vec3(.060,.090,.125)+vec3(.50,.14,.035)*uPre*exp(-sr*7.),vec3(5.2,1.60,.42),uL)*fz*side*min(1.25,.30+1.35*exp(-sr*3.6))*uRim*(.25+.75*vC);
  c+=vec3(1.,.36,.09)*uL*(.035*exp(-sr*3.)+.16*exp(-sr*14.)); gl_FragColor=vec4(c,1.); }`;

/** Distant range: polar heightfield with a few ridges, apex at the origin. k = (AO, snow bias, sun visibility) */
export function rangeGeo({ seed = 1, R = 100, rings = 60, secs = 104, a0 = -.6, a1 = Math.PI + .6 } = {}) { const S = seed * 13.7, rd = rng(seed), rid = Array.from({ length: 5 }, (_, i) => [i * 1.2566 + rd() * .7, .55 + rd() * .4]);
  const rg = (x, z, o, f) => { let s = 0, a = .5, w = 1; for (let i = 0; i < o; i++) { let n = 1 - Math.abs(noise3(x * f, z * f, S + i * 3.1)); n *= n; s += a * n * w; w = clamp(n * 1.6); f *= 2.07; a *= .5; } return s; };
  const H = (x, z, full = true) => { const r = Math.hypot(x, z), th = Math.atan2(z, x) + noise2(x * .035 + S, z * .035) * .35 * clamp(r / 14); let st = 1.05; for (const [a, w] of rid) { const d = Math.abs(((th - a) % 6.28318 + 9.42478) % 6.28318 - Math.PI); st = Math.min(st, lerp(.5, 1.05, 1 - Math.exp(-d * d * 7)) / lerp(1, w, .5)); } return -st * (r + r * r * .012) + (rg(x, z, full ? 5 : 2, .028) - .62) * clamp(r / 20) * 15; };
  const P = [], K = [], I = []; for (let a = 0; a <= rings; a++) for (let b = 0; b <= secs; b++) { const r = R * (a / rings) ** 1.25, th = lerp(a0, a1, b / secs), x = Math.cos(th) * r, z = Math.sin(th) * r, y = H(x, z); P.push(x, y, z); K.push(clamp(.55 + (y - H(x, z, false)) * .16), noise3(x * .11, z * .11, S + 40) * .5, 1); if (a < rings && b < secs) { const p = a * (secs + 1) + b, q = p + secs + 1; I.push(p, p + 1, q, q, p + 1, q + 1); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('k', new THREE.Float32BufferAttribute(K, 3)); g.setIndex(I); g.computeVertexNormals(); return g; }

/** The hero ridge. A mountain built as the upper envelope of slopes hanging off a spine curve and its spurs, sampled on a fan grid that opens away from the lens
 *  (columns = screen columns, rows = depth), so triangles land where the camera looks. spine: control points, summit at the origin. Returns {geo, height(x,z), at(s)}. */
export function ridge({ spine, spurs, seed = 3, m0 = -.64, m1 = .34, cols = 430, rows = 330, zn = 50, zb = -14, zf = 70 }) {
  const S = seed * 13.7, cv = p => new THREE.CatmullRomCurve3(p.map(q => new THREE.Vector3(...q)), false, 'centripetal'), main = cv(spine), pts = [];
  const push = (c, n, w, front, back) => { const L = c.getLength(), P = c.getSpacedPoints(n); P.forEach((p, i) => { const a = P[Math.max(0, i - 1)], b = P[Math.min(n, i + 1)], tx = b.x - a.x, tz = b.z - a.z, l = Math.hypot(tx, tz) || 1; pts.push([p.x, p.y, p.z, tz / l, -tx / l, w, front, back, L * i / n]); }); };
  push(main, 190, .62, 1.38, 2.1); const nMain = pts.length; for (const s of spurs) push(cv(s), 36, .15, 1.62, 1.62);
  // n points to the far (sunlit, hidden) side of the spine
  const env = (x, z) => { let y = -1e9, dm = 1e9, s = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], dx = x - p[0], dz = z - p[2], d = Math.sqrt(dx * dx + dz * dz); if (i < nMain && d < dm) { dm = d; s = p[8]; } const sd = d > .01 ? (dx * p[3] + dz * p[4]) / d : 0, k = p[6] + (p[7] - p[6]) * clamp(sd * 1.2), e = Math.max(0, d - p[5]), v = p[1] - k * e * (1 - .10 * Math.exp(-e * .3)); if (v > y) y = v; } return [y, dm, s]; };
  const ridged = (x, y, z, o, f) => { let s = 0, a = .5, w = 1; for (let i = 0; i < o; i++) { let n = 1 - Math.abs(noise3(x * f, z * f + y * f * .45, S + i * 3.1)); n *= n; s += a * n * w; w = clamp(n * 1.6); f *= 2.07; a *= .56; } return s; };
  const sX = (() => { let b = 0, m = 1e9; for (let i = 0; i < nMain; i++) { const q = Math.hypot(pts[i][0], pts[i][2]); if (q < m) { m = q; b = pts[i][8]; } } return b; })();
  const height = (x, z) => { const wx = noise2(x * .09 + S, z * .09) * 1.5, wz = noise2(x * .09, z * .09 + S) * 1.5, r0 = Math.hypot(x, z), kw = clamp((r0 - 1.5) / 5), [e, d, s] = env(x + wx * kw * .8, z + wz * kw * .8); let y = e; const o = clamp((d - .9) / 7), sm = clamp((r0 - 1.6) / 3);
    const wild = clamp((sX - 2.0 - s) / 4), c1 = 1 - Math.abs(noise2(s * .42 * (1 - wild) + (x * .20 + z * .08) * wild, S + 5)), c2 = 1 - Math.abs(noise2(s * .95 * (1 - wild) + (x * .47 - z * .2) * wild, S + 8)), cr = Math.exp(-(d * d) / lerp(3.4, 6.5, wild)) * clamp((Math.abs(s - sX) - 2.2) / 2.5); y += cr * ((c1 ** 4 - .3) * lerp(.95, 3.0, wild) + (c2 ** 3 - .3) * lerp(.40, 1.1, wild)); y += (ridged(x, y, z, 6, .06) - .60) * 8.2 * o; y += (ridged(x + 40, y, z, 4, .21) - .58) * 2.0 * clamp((d - .7) / 2.4);
    y += noise3(x * .62, z * .62, S) * .30 * sm + (Math.abs(noise3(x * 1.35, z * 1.35, S + 22)) * -.42 + .14) * sm * clamp(d + .25) + noise3(x * 2.4, z * 2.4, S) * .07;
    const ph = (y + x * .22) / 2.1 + noise3(x * .1, z * .1, S + 33) * 1.2, q = clamp((d - 1) / 3) * clamp(.7 + noise3(x * .16, z * .16, S + 35)); y += 2.1 * (.150 * Math.sin(6.2832 * ph) + .035 * Math.sin(12.566 * ph + 1.3)) * q; return y; };
  const nc = cols + 1, nr = rows + 1, P = new Float32Array(nc * nr * 3), K = new Float32Array(nc * nr * 3), Y = new Float32Array(nc * nr); for (let j = 0, i = 0; j < nr; j++) { const z = lerp(zb, zn, j / rows); for (let c = 0; c < nc; c++, i++) { const x = lerp(m0, m1, c / cols) * (zf - z); P[i * 3] = x; P[i * 3 + 2] = z; P[i * 3 + 1] = Y[i] = height(x, z); } }
  // cavity: height against a blurred copy; sun visibility: march toward the sun over the grid
  const blur = (A, n, st, m, st2) => { const B = new Float32Array(A.length), R = 7; for (let j = 0; j < m; j++) { let s = 0, w = 0; const o = j * st2; for (let i = 0; i < R; i++) { s += A[o + i * st]; w++; } for (let i = 0; i < n; i++) { if (i + R < n) { s += A[o + (i + R) * st]; w++; } if (i - R - 1 >= 0) { s -= A[o + (i - R - 1) * st]; w--; } B[o + i * st] = s / w; } } return B; };
  const Bl = blur(blur(Y, nc, 1, nr, nc), nr, nc, nc, 1), gh = (x, z) => { const u = clamp((x / (zf - z) - m0) / (m1 - m0) * cols, 0, cols - .001), v = clamp((z - zb) / (zn - zb) * rows, 0, rows - .001), a = u | 0, b = v | 0, f = u - a, g = v - b, o = b * nc + a; return lerp(lerp(Y[o], Y[o + 1], f), lerp(Y[o + nc], Y[o + nc + 1], f), g); };
  for (let i = 0; i < nc * nr; i++) { const x = P[i * 3], y = Y[i], z = P[i * 3 + 2]; let h = -9; for (let s = 1.2; s < 46 && z - s > zb; s *= 1.36) h = Math.max(h, (gh(x, z - s) - y - s * .105) / (1.2 + s * .22)); K[i * 3] = clamp(.55 + (y - Bl[i]) * .62); K[i * 3 + 1] = noise3(x * .11, z * .11, S + 40) * .4 + noise3(x * .4, z * .4, S + 50) * .28; K[i * 3 + 2] = 1 - smooth(h, -.25, 1.1); }
  const I = new Uint32Array(cols * rows * 6); let q = 0; for (let j = rows - 1; j >= 0; j--) for (let c = 0; c < cols; c++) { const p = j * nc + c, r = p + nc; /* near rows first: early z hides the rest */ I[q++] = p; I[q++] = r; I[q++] = p + 1; I[q++] = p + 1; I[q++] = r; I[q++] = r + 1; }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setAttribute('k', new THREE.BufferAttribute(K, 3)); geo.setIndex(new THREE.BufferAttribute(I, 1)); geo.computeVertexNormals(); geo.userData.height = height; return { geo, height, main }; }
/** Rough angular stones wedged round the foot of the cross, in the terrain's own vertex format. */
export function footStones(height, seed = 5) { const r = rng(seed), P = [], K = [], v = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler(), N = 16;
  for (let i = 0; i < N; i++) { const a = i / N * 6.283 + (r() - .5) * .34, s = .15 + .15 * r() * r() + (i % 4 === 0 ? .07 : 0), R = .56 + s * .8 + r() * .20 + (i % 5 === 2 ? .30 : 0), x = Math.cos(a) * R, z = Math.sin(a) * R * .95, y = height(x, z) - s * .05; e.set((r() - .5) * .9, r() * 6, (r() - .5) * .9); q.setFromEuler(e);
    const g = new THREE.IcosahedronGeometry(1, 2), p = g.attributes.position, cut = Array.from({ length: 9 }, () => [new THREE.Vector3(r() - .5, r() - .5, r() - .5).normalize(), .40 + r() * .30]);
    for (let j = 0; j < p.count; j++) { v.fromBufferAttribute(p, j); for (const [n, d] of cut) { const o = v.dot(n) - d; if (o > 0) v.addScaledVector(n, -o); }
      v.set(v.x * s * 1.7, v.y * s * 1.15, v.z * s * 1.4).applyQuaternion(q); P.push(x + v.x, y + v.y, z + v.z); K.push(clamp(.62 + v.y / s * .5, .12, 1), -.12, 1); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('k', new THREE.Float32BufferAttribute(K, 3)); g.computeVertexNormals(); return g; }
/** Lowest height (on the z = 0 plane, 0.5-unit bins over x = -32..32) that the summit always hides, for any camera of the move. */
export function crestMask(geo, cams) { const N = 128, q = geo.attributes.position.array, out = new Float32Array(N).fill(1e9); for (const [cy, cz] of cams) { const b = new Float32Array(N).fill(-1e3); for (let i = 0; i < q.length; i += 3) { const s = cz / (cz - q[i + 2]); if (s < 0) continue; const j = Math.floor((q[i] * s + 32) * 2), y = cy + (q[i + 1] - cy) * s; if (j >= 0 && j < N && y > b[j]) b[j] = y; } for (let j = 0; j < N; j++) for (let d = -2; d <= 2; d++) out[j] = Math.min(out[j], b[clamp(j + d, 0, N - 1)] - .7); }
  const t = new THREE.DataTexture(out, N, 1, THREE.RedFormat, THREE.FloatType); t.needsUpdate = true; return t; }
/** Remove the faces of an upright beam that are buried inside the cross-bar (a real lap joint), so nothing can bleed through it. */
export function lapJoint(geo, y0, half, foot) { const q = geo.attributes.position, ix = geo.index.array, keep = []; for (let i = 0; i < ix.length; i += 3) { if ([0, 1, 2].every(j => Math.abs(q.getY(ix[i + j]) - y0) < half)) continue; keep.push(ix[i], ix[i + 1], ix[i + 2]); } geo.setIndex(keep);
  const c = geo.attributes.color; for (let i = 0; i < q.count; i++) { const y = q.getY(i), f = lerp(.10, 1, smooth(Math.abs(y - y0), .44, .80)) * lerp(.35, 1, smooth(y - foot, 0, 1.1)); c.setXYZ(i, f, f, f); } return geo; } // contact shade at the joint and at the foot
export function hewnBeam(w, h, d, seed) { const g = new THREE.BoxGeometry(w, h, d, 10, 90, 8), p = g.attributes.position, v = new THREE.Vector3(); const b = .13;
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const ex = Math.max(0, Math.abs(v.x) - (w / 2 - b)), ez = Math.max(0, Math.abs(v.z) - (d / 2 - b)), ey = Math.max(0, Math.abs(v.y) - (h / 2 - b)); const l = Math.hypot(ex, ey, ez); if (l > b * .999) { const k = b / l; v.x = Math.sign(v.x) * (Math.min(Math.abs(v.x), w / 2 - b) + ex * k); v.y = Math.sign(v.y) * (Math.min(Math.abs(v.y), h / 2 - b) + ey * k); v.z = Math.sign(v.z) * (Math.min(Math.abs(v.z), d / 2 - b) + ez * k); }
    const n = noise3(v.x * 1.2 + seed * 9, v.y * .55, v.z * 1.2) * .028 + noise3(v.x * 3 + seed * 5, v.y * 1.7, v.z * 3) * .012; v.x *= 1 + n; v.z *= 1 + n; p.setXYZ(i, v.x, v.y, v.z); }
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(p.count * 3).fill(1), 3)); g.computeVertexNormals(); return g; }
/** Additive glare on top of everything: core glow, and a thin anamorphic streak (STREAK), each on a quad that only covers what it lights. */
export const SHAFT_VS = `uniform vec2 uSun,uSize; varying vec2 v; void main(){ v=uSun+position.xy*uSize; gl_Position=vec4(v*2.-1.,0.,1.); }`;
export const SHAFT_FS = COMMON + `varying vec2 v; uniform vec2 uSun; uniform vec4 uF;
void main(){ vec2 p=(v-uSun)*vec2(uTan.x/uTan.y,1.);
#ifdef STREAK
  gl_FragColor=vec4(vec3(1.,.60,.30)*exp(-abs(p.y)*230.)*exp(-abs(p.x)*5.5)*uF.z,0.);
#else
  float r=length(p); float core=exp(-r*22.)+.08*exp(-r*6.); gl_FragColor=vec4((vec3(1.,.50,.16)*core*uF.y+vec3(1.,.74,.42)*exp(-r*r*520.)*uF.w)*smoothstep(.46,.26,r),0.);
#endif
}`;
