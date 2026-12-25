// s08 materials: the river curve, the night haze, polished obsidian and gold, the liquid-gold river, the sky.
import { THREE, clamp } from '../engine/lib.js';
const TAU = Math.PI * 2;
// ---- the river: one analytic curve shared by geometry, camera and shaders ----
export const ss = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const RX = z => 14 * Math.cos(z * TAU / 250) * ss(-400, -190, z), RW = z => 13 + 13 * ss(-205, -330, z);
export const slope = z => (RX(z + .5) - RX(z - .5));
export const UN = { uT: { value: 0 }, uN: { value: null }, uX: { value: 1 } }; // time, noise, how hot the cross burns
const GLSL = `
uniform float uT,uX; uniform sampler2D uN;
float h1(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float RX(float z){ return 14.*cos(z*6.2831853/250.)*smoothstep(-400.,-190.,z); }
float RW(float z){ return 13.+13.*(1.-smoothstep(-330.,-205.,z)); }
const vec3 CROSS=vec3(0.,272.,-593.); const vec3 CIT=vec3(0.,100.,-575.);
vec3 haze(vec3 d){ // blue-black night, a low amber city glow, and a tight halo round the citadel
  vec3 c=normalize(CIT-cameraPosition); float s=max(0.,dot(d,c)); float up=max(d.y,0.);
  vec3 k=mix(vec3(.011,.032,.074),vec3(.003,.010,.028),smoothstep(0.,.5,up)); float g=exp(-up*9.)*(.17+.26*pow(s,6.))+.34*pow(s,34.); k=mix(k,vec3(.36,.170,.046),min(g,1.)*.80); return k+vec3(1.,.52,.16)*.26*pow(s,190.); }
vec3 fogIt(vec3 col,vec3 p){ vec3 v=p-cameraPosition; float l=length(v); vec3 d=v/l; float H=55.; float a=exp(-max(cameraPosition.y,0.)/H),b=exp(-max(p.y,0.)/H); float dy=(p.y-cameraPosition.y)/H; float m=abs(dy)<.01?a:(a-b)/dy; float f=1.-exp(-l*.00190*m-max(0.,l-20.)*.00035); f*=mix(1.,.36,smoothstep(-440.,-480.,p.z)*smoothstep(170.,120.,abs(p.x))); return mix(col,haze(d),f); }
`;

export function cityMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: .3, metalness: 0 }); m.shadowSide = THREE.DoubleSide;
  m.onBeforeCompile = s => { Object.assign(s.uniforms, UN);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 mt; varying vec4 vMt; varying vec2 vQ; varying vec3 vWp,vWn; uniform float uT;')
      .replace('#include <begin_vertex>', `vec3 transformed=position; vMt=mt; vQ=uv; vWn=normal;
      if(mt.z>=20.){ float ph=uv.y*.75-uT*5.5+mt.x*40.; float am=min(uv.y,6.)*.085; transformed.z+=sin(ph)*am+sin(ph*.43+1.)*am; transformed.x+=cos(ph*.7)*am*.25; vWn.y+=cos(ph)*am*.9; vWn.x+=sin(ph*.7+uv.x)*.25; vWn=normalize(vWn); vMt.w=clamp(.50+.42*cos(ph+.6)*smoothstep(0.,2.5,uv.y)+.10*sin(ph*.43),.12,.98); }
      vWp=transformed;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vMt; varying vec2 vQ; varying vec3 vWp,vWn;' + GLSL)
      .replace('#include <color_fragment>', `
      vec3 sN=normalize(vWn), sE=vec3(0.); vec2 q=vQ; float gold=vMt.x, pat=vMt.z, glow=vMt.y; float fw=max(length(dFdx(q)),length(dFdy(q)))+1e-4; float sR=.34, sM=0.; vec3 al=vec3(.052,.056,.070);
      vec3 tu=abs(sN.y)>.98?vec3(1.,0.,0.):normalize(vec3(sN.z,0.,-sN.x)), tv=cross(sN,tu); float dist=length(vWp-cameraPosition); float cit=step(1.5,vMt.w);
      if(pat>=20.){ // banner: midnight cloth with a gold border; every other one carries the cross
        float x=abs(q.x), y=q.y; float e=fw*1.2+.02; float pl=step(40.,pat); float w=pat-20.-20.*pl; float cr=(1.-pl)*max(smoothstep(e,-e,x-(.17+.05*abs(y-2.9)))*smoothstep(-e,e,y-1.1)*smoothstep(e,-e,y-6.2), smoothstep(e,-e,abs(y-2.75)-(.17+.09*x))*smoothstep(e,-e,x-w*.68)); float bd=max(smoothstep(-e,e,x-(w-.2)),pl*smoothstep(e,-e,abs(x-(w-.42))-.035)); gold=max(cr,bd); al=mix(vec3(.026,.032,.066),vec3(.95,.58,.17),gold); sR=mix(.8,.38,gold); sM=gold*.75; sE=mix(vec3(.005,.007,.016),vec3(.34,.165,.030),gold); }
      else if(glow>0.){
        if(pat==0.){ if(glow>6.) sE=vec3(1.,.66,.27)*glow*uX; // the cross
          else { vec2 k=clamp(q,vec2(-1.,0.),vec2(1.)); float ky=(k.y-.36)/.30, core=exp(-ky*ky*(ky>0.?.55:1.6))*(1.-.62*k.x*k.x); sE=vec3(1.,.40,.085)*(.55+.35*k.y)+vec3(1.,.60,.24)*glow*core; al=vec3(.02); sR=.1; } } // lantern glass: hot core, amber edges
        else if(pat>=10.){ // rose window
          float r=min(length(q),1.), e=fw*1.3+.008, lw=.016+fw*.25; // wheel of tracery: hub, eight lancets (one points to heaven), sixteen outer lights. Folded, so there is no seam
          vec2 k=abs(mat2(.92388,.38268,-.38268,.92388)*q); if(k.y>k.x) k=k.yx; float bd=min(k.y,(k.x-k.y)*.70711); if(r>.66) bd=min(bd,abs(k.x*.38268-k.y*.92388));
          float g=mix(smoothstep(lw,lw+e,abs(r-.23)),1.,smoothstep(.012,.03,fw))*smoothstep(lw,lw+e,abs(r-.66))*smoothstep(lw,lw+e,.985-r); g*=mix(1.,smoothstep(lw,lw+e,bd),step(.23,r)); g=mix(g,.80,.45*smoothstep(.012,.05,fw)+.55*smoothstep(.05,.12,fw));
          sE=mix(vec3(.03,.012,.003),mix(vec3(1.,.30,.045),vec3(1.,.58,.20),smoothstep(.95,.15,r))*glow*(r<.23?1.35:r<.66?.95:.62),g); al=vec3(.02); }
        else { float x=clamp(q.x,-.5,.5),y=q.y; float e=fw+.012; float lead=smoothstep(.0,e*1.4,abs(x)-.035)*smoothstep(0.,e*1.4,abs(y-1.25)-.03); float dia=min(abs(fract((x+y)*3.5)-.5),abs(fract((x-y)*3.5)-.5)); lead*=mix(1.,smoothstep(.0,.10+e*4.,dia),(1.-smoothstep(.05,.18,fw))*.5); float sh=.55+.65*exp(-max(y,0.)*.55)-.35*x*x; float t2=h1(vec2(pat*91.,3.)); vec3 wc=mix(vec3(1.,.33,.055),vec3(1.,.50,.15),t2); float inr=.45+1.1*texture2D(uN,q*vec2(.23,.31)+pat*7.).b; sE=wc*pow(glow,1.6)*sh*inr*mix(.07,1.,lead)*.78; al=vec3(.015); sR=.12; } }
      else if(gold>.5){ al=vec3(1.,.61,.18); sM=1.; float pl=0.; vec2 pt=vec2(0.); if(gold<.97){ vec2 c=q/vec2(1.45,1.05); float rw=floor(c.y); c.x+=.5*mod(rw,2.); vec2 pf=fract(c), pe=min(pf,1.-pf)*vec2(1.45,1.05); float k=1.-smoothstep(.10,.5,fw); pl=(1.-smoothstep(.008,.03+fw,min(pe.x,pe.y)))*k; pt=(vec2(h1(vec2(floor(c.x),rw)),h1(vec2(rw,floor(c.x)+5.)))-.5)*.05*k; } vec3 gn=texture2D(uN,q*.55).rgb; float f=1.-smoothstep(.04,.3,fw); vec3 g2=texture2D(uN,q*2.3).rgb; sR=.22+.12*gn.b; sN=normalize(sN+(tu*(g2.r-.5)+tv*(g2.g-.5))*.13*f+(tu*(gn.r-.5)+tv*(gn.g-.5))*.05+tu*pt.x+tv*pt.y); al*=1.-.45*pl; sR+=.2*pl; }
      else if(pat<-1.5){ float n=texture2D(uN,q*.03).r; al=vec3(.010,.014,.018)*(.5+n); sR=.95; }
      else if(pat<0.){ // slates
        vec2 c=q/vec2(.62,.5); float row=floor(c.y); c.x+=.5*mod(row,2.); vec2 f=fract(c); float r=h1(vec2(floor(c.x),row)); float fa=1.-smoothstep(.12,.45,fw); al=mix(vec3(.040,.047,.068),vec3(.040,.047,.068)*(.55+.9*r),fa); al*=1.-.65*fa*max(smoothstep(.16,.0,f.y),smoothstep(.08,.0,min(f.x,1.-f.x))); sN=normalize(sN+fa*(tv*(.5-f.y)*.30+tu*(r-.5)*.16)); sR=.30+.22*r; }
      else { // polished obsidian ashlar: random courses, random lengths, hairline joints, eased arrises, each stone a hair out of true
        float py=q.y/2.16, b3=floor(py), yy=(py-b3)*2.16, i3=step(.56,yy)+step(1.40,yy); float y0=i3<.5?0.:i3<1.5?.56:1.40, hy=i3<.5?.56:i3<1.5?.84:.76, row=b3*3.+i3, fy=yy-y0; float bl=mix(1.1,2.5,h1(vec2(row,3.))), cx=q.x/bl+.5*mod(row,2.)+.37*h1(vec2(row,7.)), ix=floor(cx), fx=(cx-ix)*bl; vec2 id=vec2(ix,row);
        float ex=min(fx,bl-fx), ey=min(fy,hy-fy); float r=h1(id+pat*37.), r2=h1(id.yx+11.); float fa=1.-smoothstep(.10,.42,fw), fb=1.-smoothstep(.02,.09,fw); float jo=(1.-smoothstep(.006,.022+fw,min(ex,ey)))*fa*(1.-.5*smoothstep(.02,.2,fw)); vec3 n3=texture2D(uN,q*.11).rgb; float n=n3.r; al*=.72+.62*n; al*=mix(1.,.90+.20*r,fa); al*=1.-.15*jo; if(sN.y>.9) al*=.5;
        vec2 bv=vec2(fx<bl*.5?-1.:1.,fy<hy*.5?-1.:1.)*vec2(smoothstep(.07,.015,ex),smoothstep(.07,.015,ey))*fb; sN=normalize(sN+fa*(tu*(r-.5)+tv*(r2-.5))*.050+(tu*(n3.g-.5)+tv*(n3.b-.5))*.035+(tu*bv.x+tv*bv.y)*.30); sR=.10+.15*r*fa+.13*n+jo*.3;
        if(pat>0.){ vec2 cs=vec2(2.5,4.3); vec2 g=(q+vec2(0.,-.4))/cs, gi=floor(g), gf=(fract(g)-vec2(.5,.16))*cs; float ax=abs(gf.x), wv=h1(gi+pat*53.), W=.52, hs=1.75; float eg=fw*.9+.03; float ar=gf.y<hs?ax-W:length(vec2(ax+W*.9,gf.y-hs))-W*1.9; float op=smoothstep(eg,-eg,max(ar,-gf.y)); float fr=smoothstep(eg,-eg,max(ar,-gf.y-.15)-.2); float on=step(.36,wv); float inn=(.6+.6*exp(-max(gf.y,0.)*.6))*smoothstep(0.,.05+fw,ax-.05); vec3 wc=mix(vec3(1.,.34,.06),vec3(1.,.52,.17),h1(gi.yx+pat*17.)); al=mix(al,al*1.7,fr*(1.-op)*.8); al=mix(al,vec3(.012),op); sE=wc*op*inn*mix(.05,.95*(.35+wv),on); } }
      diffuseColor.rgb=al;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=sR;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor=sM;')
      .replace('#include <normal_fragment_maps>', 'normal=normalize((viewMatrix*vec4(sN,0.)).xyz);')
      .replace('#include <emissivemap_fragment>', `if(glow<.001){ // analytic bounce from the river of gold, the lamplit streets and the citadel floodlights
        vec3 F=mix(vec3(1.),vec3(1.,.66,.24),sM); float alb=mix(1.,.10,sM); vec3 V=normalize(cameraPosition-vWp);
        if(cit>.5){ al*=mix(vec3(1.45,1.05,.62),vec3(1.),sM); // floodlit from the foot of its own terrace: hot base, dark crown, light only on what faces the valley. mt.w = 2 + foot height + falloff
          float k=vMt.w-1.998, fb=floor(k), fr=k-fb, hh=max(vWp.y-fb,0.); float face=mix(.16,1.,pow(max(sN.z,0.),1.4))*(1.-.75*max(sN.y,0.))+.55*max(-sN.y,0.); float mid=.30+.70*exp(-vWp.x*vWp.x*.00016);
          sE+=al*alb*vec3(1.,.47,.13)*face*mid*(9.5*exp(-hh*fr)+.55*exp(-hh*fr*.16)); }
        else { float rx=RX(vWp.z), rw=RW(vWp.z); float lx=vWp.x-rx, d=abs(lx)-rw; float g=5.9+8.6*smoothstep(26.,28.,d)+11.5*smoothstep(57.,59.,d)+15.*smoothstep(103.,105.,d)+19.*smoothstep(169.,171.,d); float hh=max(vWp.y-g,0.);
          float st=exp(-hh*.17)*(.62+.10*sN.y-.25*min(sN.y,0.))+.085*exp(-hh*.035); sE+=al*alb*vec3(1.,.47,.13)*st*1.55*step(5.8,vWp.y);
          // the river's own light: soft, and gently moving at the waterline
          vec3 toR=vec3(rx-vWp.x,-vWp.y*.9,0.); float dl=length(toR)+.1; float nl=max(0.,dot(sN,toR/dl)*.8+.2); float cf=(1.-smoothstep(2.5,8.,vWp.y))*(1.-smoothstep(60.,150.,dist)); float ca=0.; if(cf>.01){ vec2 cp=vec2((vWp.z+vWp.x*.7)*.030,vWp.y*.034); vec2 cw=texture2D(uN,cp*.7+vec2(uT*.05,-uT*.07)).rg-.5; ca=pow(1.-min(1.,abs(texture2D(uN,cp*1.3+cw*.35+vec2(-uT*.06,uT*.04)).b-.5)*4.5),1.2); }
          sE+=al*alb*vec3(1.,.45,.10)*(.42+.80*exp(-max(vWp.y-1.,0.)*.24)*(1.-.45*cf+.95*ca*cf))*nl*24./(dl+rw*.45);
          // mirror streaks: the polished face reflects the river below it and the lamps along the far quay
          vec3 R=reflect(-V,sN); float fr=.05+.95*pow(1.-max(dot(sN,V),0.),5.); vec3 mr=mix(vec3(fr*1.1+.045),F*.5,sM)*(1.-sR*.8);
          if(R.y<-.01){ float k=vWp.y/-R.y; vec3 hp=vWp+R*k; float sf=1.5+k*(.05+sR*.35); float on=smoothstep(sf,-sf,abs(hp.x-RX(hp.z))-RW(hp.z))*smoothstep(-520.,-470.,hp.z); if(on>.003){ float rip=.25+1.7*smoothstep(.34,.84,texture2D(uN,vec2(hp.x*.085,(hp.z-uT*11.)*.011)).g); sE+=vec3(1.,.44,.10)*rip*on*mr*exp(-k*.012); } }
          if(dist<130.&&abs(R.x)>.02&&vWp.z>-430.){ float k=(rx-sign(lx)*rw*sign(-R.x*lx)-vWp.x)/R.x; if(k>0.&&k<160.){ float hz=vWp.z+R.z*k, hy=vWp.y+R.y*k-9.; float lz=abs(mod(hz+8.,16.)-8.), sg=.5+k*sR*.10; sE+=vec3(1.,.50,.15)*mr*exp(-lz*lz/(sg*sg)-hy*hy*.012)*5.5/(1.+k*.02); } } }
        sE*=mix(1.,vMt.w,step(vMt.w,.99)); }
      totalEmissiveRadiance=sE;`)
      .replace('#include <fog_fragment>', 'gl_FragColor.rgb=fogIt(gl_FragColor.rgb,vWp);'); };
  return m; }

/** Liquid gold: dark amber metal whose light is almost all reflection. Quay lamps and the floodlit citadel pull long broken columns down it. */
export function riverMaterial() { return new THREE.ShaderMaterial({ uniforms: UN, vertexShader: 'varying vec3 p; varying vec3 n; void main(){ p=position; n=normal; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }',
  fragmentShader: `varying vec3 p; varying vec3 n;` + GLSL + `void main(){ vec3 V=normalize(cameraPosition-p); float lx=p.x-RX(p.z), w=RW(p.z), s=p.z-p.y; float D=length(cameraPosition-p); float fall=1.-smoothstep(.5,.95,n.y);
    vec3 A=texture2D(uN,vec2(lx*.034,(s-uT*11.)*.022)).rgb, B=texture2D(uN,vec2(lx*.095+.37,(s-uT*14.)*.058)+(A.xy-.5)*.12).rgb, C=texture2D(uN,vec2(lx*.27,(s-uT*17.)*.17)+(B.xy-.5)*.22).rgb, E=texture2D(uN,vec2(lx*.8,(s-uT*19.)*.52)+(C.xy-.5)*.25).rgb; float ne=exp(-D*.030), nr=exp(-D*.011), nm=exp(-D*.0040);
    vec3 N=normalize(vec3((A.r-.5)*.26*nm+(B.r-.5)*.22*nm+(C.r-.5)*.24*nr+(E.r-.5)*.15*ne,1.,(A.g-.5)*.40*nm+(B.g-.5)*.34*nm+(C.g-.5)*.24*nr+(E.g-.5)*.18*ne)); vec3 R=reflect(-V,N); R.y=abs(R.y)+.01; R=normalize(R);
    float sd=sign(R.x+1e-4), tt=(w+3.-lx*sd)/max(abs(R.x),.02); float hy=R.y*tt, hz=p.z+R.z*tt; float sk=(8.+46.*pow(texture2D(uN,vec2(hz*.0043+sd*.37,.31)).b,1.5))*smoothstep(-470.,-380.,hz); float bl=smoothstep(6.,-6.,hy-sk);
    // open sky and, dead ahead, the citadel: a hot column under the falls inside a broad warm one under the facade
    float dx=R.x/max(-R.z,.08)-(0.-p.x)/(p.z+474.), el=R.y/max(-R.z,.08); float col1=exp(-dx*dx*330.)*exp(-el*2.2), col2=exp(-dx*dx*26.)*exp(-el*3.2); float open=smoothstep(.05,.35,-R.z)*smoothstep(-185.,-262.,p.z);
    vec3 re=haze(R)*.48+vec3(1.,.47,.12)*(col1*2.7+col2*.46)*open;
    float wn=smoothstep(.54,.74,texture2D(uN,vec2(hz*.05,hy*.016+sd*.2)).g); float lz=abs(mod(hz+8.,16.)-8.), lh=h1(vec2(floor((hz+8.)/16.),sd+3.)); vec3 bd=vec3(.006,.008,.014)+vec3(1.,.38,.07)*(wn*.42+.09*exp(-hy*.10))+vec3(1.,.50,.14)*(.18+3.0*smoothstep(.45,.95,lh))*(.25+1.5*smoothstep(.35,.65,C.b*.5+B.b*.5))*exp(-lz*lz*(.13+.16*lh)-(hy-9.)*(hy-9.)*(hy<9.?.016:.030))*smoothstep(-440.,-400.,hz)*mix(.40,1.,nr); re=mix(re,bd,bl);
    float fr=.42+.58*pow(1.-max(dot(N,V),0.),4.); vec3 col=re*vec3(1.,.64,.25)*fr*1.75;
    // the metal itself: deep amber, with long threads of brighter gold drawn out along the current
    vec3 L=texture2D(uN,vec2(lx*.075+(A.r-.5)*.16,(s-uT*12.)*.0045)).rgb, M=texture2D(uN,vec2(lx*.23+(B.r-.5)*.10,(s-uT*15.)*.0105)).rgb; float body=smoothstep(.36,.66,L.r*.6+L.b*.4); float fil=pow(1.-min(1.,abs(L.g-.5)*13.),3.)+.7*pow(1.-min(1.,abs(M.r-.5)*11.),3.); float edge=smoothstep(w-2.4,w,abs(lx));
    col+=vec3(1.,.38,.050)*(.035+.105*body+.34*fil*(.10+body*body)+.10*edge*(.3+C.b)); float gl=smoothstep(.34,.95,(C.r*.6+E.r*.4)*(B.r+.35)*1.5-.08); col*=1.+1.1*gl*nr*smoothstep(.10,.9,col.r); col+=vec3(1.,.55,.16)*gl*gl*.13*nr*(.2+body);
    col*=1./(1.+.30*max(max(col.r,col.g)-.9,0.));
    if(fall>.01){ float x=p.x; float q1=texture2D(uN,vec2(x*.055,(s-uT*24.)*.012)).r, q2=texture2D(uN,vec2(x*.21+q1*.3,(s-uT*30.)*.022)).g, q3=texture2D(uN,vec2(x*.62,(s-uT*38.)*.05)).b; float st=q1*.35+q2*.4+q3*.25; vec3 fc=vec3(1.,.37,.055)*(.08+1.05*smoothstep(.36,.66,st))+vec3(1.,.58,.20)*1.7*pow(smoothstep(.50,.72,st),2.); col=mix(col,fc,fall); }
    gl_FragColor=vec4(fogIt(col,p),1.); }` }); }

export function skyDome() { const m = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: UN, vertexShader: 'varying vec3 v; void main(){ v=normalize(position); gl_Position=projectionMatrix*mat4(mat3(viewMatrix))*vec4(position,1.); gl_Position.z=gl_Position.w*.99999; }',
  fragmentShader: 'varying vec3 v;' + GLSL + `float rid(float a,float f,float o){ return texture2D(uN,vec2(a*f+o,.13)).r*.6+texture2D(uN,vec2(a*f*3.1+o,.57)).g*.28+texture2D(uN,vec2(a*f*9.+o,.77)).b*.12; }
  void main(){ vec3 d=normalize(v); vec3 k=haze(d); vec3 c=normalize(CIT-cameraPosition); float s=max(0.,dot(d,c)); float az=atan(d.x,-d.z); float sx=max(0.,dot(d,normalize(CROSS-cameraPosition)));
    vec2 cu=d.xz/(max(d.y,0.)+.22); float cl=texture2D(uN,cu*vec2(.10,.23)+vec2(uT*.002,0.)).r*.6+texture2D(uN,cu*vec2(.27,.6)+.4).g*.4; float cm=smoothstep(.50,.76,cl)*smoothstep(.02,.20,d.y); k=mix(k,k*.42+vec3(.007,.017,.034)+vec3(.46,.23,.055)*pow(s,26.)*.26,cm*.75); float ed=smoothstep(.48,.56,cl)*smoothstep(.70,.56,cl)*smoothstep(.02,.2,d.y); k+=ed*(vec3(.80,.43,.11)*pow(s,20.)*.20+vec3(.026,.060,.115)*.42);
    k*=1.-.62*pow(sx,260.); k+=vec3(1.,.58,.20)*uX*(.30*pow(sx,5200.)+.055*pow(sx,420.)); // kept dark behind the cross: its own bloom makes the glow
    vec2 g=vec2(az*90.,d.y*90.); vec2 gi=floor(g); float r=h1(gi); vec2 gf=fract(g)-.5-(vec2(h1(gi+3.),h1(gi+9.))-.5)*.6; float star=smoothstep(.055+.07*fract(r*77.),.0,length(gf))*step(.925,r); k+=star*vec3(.75,.85,1.)*(.14+1.5*pow(fract(r*133.),5.))*smoothstep(.08,.35,d.y)*(1.-cm);
    float r1=.035+.17*rid(az,.16,.2), r2=.01+.13*rid(az,.33,.6); float e=.0015; k=mix(k,haze(vec3(d.x,.03,d.z))*.52+vec3(.004,.009,.022),smoothstep(e,-e,d.y-r1)); k=mix(k,haze(vec3(d.x,.0,d.z))*.42+vec3(.002,.005,.014),smoothstep(e,-e,d.y-r2)); gl_FragColor=vec4(k,1.); }` });
  const M = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), m); M.frustumCulled = false; M.renderOrder = 90; return M; }
