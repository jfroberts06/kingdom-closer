// s08 finishing (technique from KINGDOM): the world is drawn into its own MSAA target, then the scene handed to the engine is one triangle that develops it
// through a 180-degree shutter (velocity from depth and the camera's real motion), plus embers drawn as true light streaks.
import { THREE, rng } from '../engine/lib.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
const VS = 'varying vec2 v; void main(){ v=position.xy*.5+.5; gl_Position=vec4(position.xy,0.,1.); }';
const VEL = `uniform sampler2D uD; uniform mat4 uA,uB; uniform vec2 uPx; uniform float uM;
vec2 vel(vec2 p,float d){ vec4 c=vec4(vec3(p,d)*2.-1.,1.), a=uA*c, b=uB*c; return (b.xy/max(b.w,.08)-a.xy/max(a.w,.08))*.5/uPx; } // open to close of the shutter, in pixels
vec2 lim(vec2 q){ float l=length(q); return q*min(1.,uM/max(l,1e-4)); }`;
/** shutter in frames (.5 = 180 degrees), max = longest streak in px at 1080 */
export function motionBlur({ engine, W, H, shutter = .45, fps = 24, max = 60, taps = 12, embers = 520 }) {
  const R = engine.r, hf = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }, k = H / 1080, half = shutter / fps / 2;
  const S = new THREE.WebGLRenderTarget(W, H, { ...hf, minFilter: THREE.LinearMipmapNearestFilter, generateMipmaps: true, samples: engine.rtS?.samples ?? 4 }); S.depthTexture = new THREE.DepthTexture(W, H, THREE.UnsignedIntType);
  const K = max * k * .5 + 1, tw = Math.ceil(W / K), th = Math.ceil(H / K), near = { ...hf, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false }, T1 = new THREE.WebGLRenderTarget(tw, th, near), T2 = new THREE.WebGLRenderTarget(tw, th, { ...hf, depthBuffer: false }); // T2 is read smoothly, so no tile edge ever shows
  const U = { uC: { value: S.texture }, uD: { value: S.depthTexture }, uT1: { value: T1.texture }, uV: { value: T2.texture }, uA: { value: new THREE.Matrix4() }, uB: { value: new THREE.Matrix4() }, uPx: { value: new THREE.Vector2(1 / W, 1 / H) }, uTl: { value: new THREE.Vector2(1 / tw, 1 / th) }, uM: { value: max * k }, uZ: { value: new THREE.Vector2(.5, 1600) }, uK: { value: k }, uF: { value: 0 } }; // uF: frame number, so the dither never sticks to the glass
  const M = (fragmentShader, o = {}) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader, uniforms: U, depthTest: false, depthWrite: false, ...o });
  // fastest motion in each tile, then in its neighbourhood: this is what lets a near lamp smear out over the still sky behind it
  const mT = M('varying vec2 v; uniform vec2 uTl;' + VEL + 'void main(){ vec2 m=vec2(0.); float l=-1.; for(int y=0;y<9;y++)for(int x=0;x<9;x++){ vec2 p=v+((vec2(x,y)+.5)/9.-.5)*uTl; vec2 q=lim(vel(p,texture2D(uD,p).x)); float e=dot(q,q); if(e>l){ l=e; m=q; } } gl_FragColor=vec4(m,0.,1.); }');
  const mN = M('varying vec2 v; uniform vec2 uTl; uniform sampler2D uT1; void main(){ vec2 m=vec2(0.); float l=-1.; for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec2 q=texture2D(uT1,v+vec2(x,y)*uTl).xy; float e=dot(q,q); if(e>l){ l=e; m=q; } } gl_FragColor=vec4(m,0.,1.); }');
  // reconstruction filter (after McGuire and Guertin): half the taps follow the fastest neighbour, half the pixel's own path; depth decides who may smear over whom.
  // Anything moving more than about 10 px is developed at half size, where the smear hides it; slow and still areas (the citadel) stay at full size.
  const gather = (N, lod) => `float d0=texture2D(uD,v).x; vec2 v0=lim(vel(v,d0)); float l0=length(v0)*.5; vec2 vF=vel(v,1.), vT=(vel(v,.99)-vF)*100.; // screen speed is (nearly) linear in 1/z, which is linear in depth
      float zn=uZ.x*uZ.y, zd=uZ.y-uZ.x, z0=zn/(uZ.y-d0*zd); vec2 dA=vn*.5, dB=l0>.6?v0*.5:dA; float w=1.3/max(l0,.65), w0=w; vec3 s=min(c,vec3(30.))*w; float lA=ln*.5, lB=length(dB);
      for(int i=0;i<${N};i++){ if(float(i)>=n) break; bool own=(i&1)==1; float t=(float(i)+j)/n*2.-1.; vec2 p=v+(own?dB:dA)*t*uPx; if(p.x<0.||p.y<0.||p.x>1.||p.y>1.) continue; float r=abs(t)*(own?lB:lA);
        float d=texture2D(uD,p).x, z=zn/(uZ.y-d*zd), ls=min(length(vF+vT*(1.-d))*.5,uM*.5)+.35, so=8./min(z,z0); float fr=clamp(1.-(z-z0)*so,0.,1.), bk=clamp(1.-(z0-z)*so,0.,1.);
        float q=fr*clamp(1.-r/ls,0.,1.)+bk*clamp(1.-r/(l0+.35),0.,1.)+2.*(1.-smoothstep(.95*ls,1.05*ls,r))*(1.-smoothstep(.95*l0+.3,1.05*l0+.4,r)); s+=min(textureLod(uC,p,${lod}).rgb,vec3(30.))*q; w+=q; }`;
  const HEAD = 'varying vec2 v; uniform sampler2D uC,uV,uH2; uniform vec2 uTl,uZ;' + VEL + ' uniform float uF; float ign(vec2 p){ return fract(52.9829189*fract(dot(p+5.588238*uF,vec2(.06711056,.00583715)))); }';
  const HF = new THREE.WebGLRenderTarget(W >> 1, H >> 1, { ...hf, depthBuffer: false }); U.uH2 = { value: HF.texture };
  const mH = M(HEAD + `void main(){ float j=.5+(ign(floor(gl_FragCoord.xy))-.5)*.75; vec2 vn=texture2D(uV,v).xy; float ln=length(vn); vec3 c=textureLod(uC,v,1.).rgb; if(ln<6.){ gl_FragColor=vec4(c,0.); return; }
      float n=clamp(ceil(ln*.30),4.,${taps}.), lod=max(1.,floor(log2(ln/n)+.6)); ${gather(taps, 'lod')} gl_FragColor=vec4(s/w,1.-w0/w); }`);
  const mB = M(HEAD + `void main(){ vec3 c=textureLod(uC,v,0.).rgb; float j=ign(floor(v/uPx)); vec2 vn=texture2D(uV,v).xy; float ln=length(vn); if(ln<1.2){ gl_FragColor=vec4(c,1.); return; }
      float m=smoothstep(8.,12.,ln); vec3 big=c; if(m>0.){ vec4 h=texture2D(uH2,v); big=mix(c,h.rgb,smoothstep(.02,.30,h.a)); if(m>=1.){ gl_FragColor=vec4(big,1.); return; } }
      float n=clamp(ceil(ln*.58),3.,7.); ${gather(7, '0.')} gl_FragColor=vec4(mix(s/w,big,m),1.); }`);
  const scene = new THREE.Scene(), tri = new THREE.BufferGeometry(); tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)); const plate = new THREE.Mesh(tri, mB); plate.frustumCulled = false; scene.add(plate);
  // embers: a ribbon from where each spark is when the shutter opens to where it is when it closes, hidden by the depth of the city
  const eu = { uD: U.uD, uPx: U.uPx, uZ: U.uZ, uK: U.uK, uA: { value: new THREE.Matrix4() }, uB: { value: new THREE.Matrix4() }, t: { value: 0 }, asp: { value: W / H } };
  { const r = rng(88), g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); const p = [], q = []; for (let i = 0; i < embers; i++) { p.push((r() - .5) * 34 - 4, r() * 26, 10 - r() * 360); q.push(r(), r(), r(), r()); } g.setAttribute('at', new THREE.InstancedBufferAttribute(new Float32Array(p), 3)); g.setAttribute('rnd', new THREE.InstancedBufferAttribute(new Float32Array(q), 4)); g.instanceCount = embers;
    const m = new THREE.ShaderMaterial({ uniforms: eu, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, vertexShader: `attribute vec3 at; attribute vec4 rnd; uniform mat4 uA,uB; uniform float t,asp,uK; varying vec2 q; varying float a,z,ch; varying vec2 sc;
      void main(){ vec3 p=at; p.x+=sin(t*1.3+rnd.x*40.)*.9+t*2.2; p.y=mod(p.y+t*(1.5+3.*rnd.y),26.)+.3; p.z+=sin(t*.9+rnd.z*30.)*.7; vec4 A=uA*vec4(p,1.), B=uB*vec4(p,1.); z=min(A.w,B.w); gl_Position=vec4(2.,2.,2.,1.); q=position.xy; a=0.; ch=step(rnd.y,.42); sc=vec2(0.); if(z<2.2) return;
        vec2 s0=A.xy/A.w*vec2(asp,1.), s1=B.xy/B.w*vec2(asp,1.), d=s1-s0; float L=length(d); d=L>1e-5?d/L:vec2(1.,0.); float w=clamp((.035+.05*rnd.w)*1.88/z,.0016,.011), h=min(L*.5,.075)+w; a=smoothstep(26.,14.,p.y)*(.55+.45*sin(t*6.+rnd.z*50.))*pow(w/h,.62)*min(1.,.05*1.88/z/.0016+.25)*smoothstep(2.2,6.,z);
        vec2 e=(s0+s1)*.5+d*position.x*h+vec2(-d.y,d.x)*position.y*w; e/=vec2(asp,1.); sc=e*.5+.5; gl_Position=vec4(e,0.,1.); }`,
      fragmentShader: `uniform sampler2D uD; uniform vec2 uZ; varying vec2 q,sc; varying float a,z,ch; void main(){ float d=texture2D(uD,sc).x; if(uZ.x*uZ.y/(uZ.y-d*(uZ.y-uZ.x))<z) discard; float k=exp(-q.y*q.y*3.)*(1.-q.x*q.x)*a; vec3 c=mix(vec3(1.,.17,.028)*4.2,vec3(.72,.80,.95)*.75,ch); gl_FragColor=vec4(c*k,k); }` });
    const e = new THREE.Mesh(g, m); e.frustumCulled = false; e.renderOrder = 2; scene.add(e); }
  const fsq = new FullScreenQuad(), pass = (m, o) => { fsq.material = m; R.setRenderTarget(o); fsq.render(R); }, iP = new THREE.Matrix4(), rig = new THREE.Matrix4(), film = new THREE.Matrix4(), cam = new THREE.PerspectiveCamera(), at = t => { cam.position.set(0, 0, 0); cam.quaternion.identity(); at.pose(t, cam); cam.updateMatrix(); return cam.matrix; };
  /** draw `city` through `camera` (already posed for t). pose(t, cam) must be a pure function that poses any camera. */
  const render = (city, camera, pose, t) => { at.pose = pose; camera.updateMatrixWorld(); const P = camera.projectionMatrix, old = R.getRenderTarget();
    R.setRenderTarget(S); R.setClearColor(0x000000, 1); R.clear(); R.render(city, camera);
    iP.copy(P).invert(); film.copy(at(t)).invert().multiply(camera.matrixWorld); U.uZ.value.set(camera.near, camera.far); // `film` is identity in the film; in the live version it carries the viewer's own head turn
    for (const [m, V, dt] of [[U.uA.value, eu.uA.value, -half], [U.uB.value, eu.uB.value, half]]) { rig.copy(at(t + dt)).multiply(film).invert(); V.multiplyMatrices(P, rig); m.copy(V).multiply(camera.matrixWorld).multiply(iP); }
    U.uF.value = Math.floor(t * fps + .5) % 64; eu.t.value = t; eu.asp.value = camera.aspect; pass(mT, T1); pass(mN, T2); pass(mH, HF); R.setRenderTarget(old); };
  return { scene, render, target: S }; }
