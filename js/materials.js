// Finishes, studio lighting and the small shader additions (turned metal, twill, tyre squash, brake glow).
import * as THREE from 'three';

// kind: 0 paint, 1 lathe-turned, 2 carbon twill, 3 wood, 4 brushed/forged, 5 cast
export const FIN = {
  silver: { name: 'Alloy silver', c: '#b9bcc0', m: 0.85, r: 0.34, cc: 0.8, k: 0 },
  hyper: { name: 'Hyper silver', c: '#8d9096', m: 1, r: 0.2, cc: 1, k: 0 },
  turned: { name: 'Diamond cut', c: '#d6d8da', m: 1, r: 0.2, cc: 0.6, k: 1 },
  polish: { name: 'Polished', c: '#dddfe1', m: 1, r: 0.1, cc: 0, k: 0 },
  chrome: { name: 'Chrome', c: '#eef1f3', m: 1, r: 0.03, cc: 0, k: 0 },
  forged: { name: 'Raw forged', c: '#a9acae', m: 1, r: 0.4, cc: 0, k: 4 },
  gun: { name: 'Gunmetal', c: '#4a4e54', m: 0.85, r: 0.34, cc: 0.7, k: 0 },
  gloss: { name: 'Gloss black', c: '#0b0b0c', m: 0.1, r: 0.28, cc: 1, k: 0 },
  satin: { name: 'Satin black', c: '#17181a', m: 0.35, r: 0.5, cc: 0, k: 0 },
  bronze: { name: 'Bronze', c: '#8a5a33', m: 0.9, r: 0.36, cc: 0.4, k: 0 },
  gold: { name: 'Gold', c: '#c99a3b', m: 0.95, r: 0.28, cc: 0.7, k: 0 },
  white: { name: 'Rally white', c: '#eceae4', m: 0, r: 0.35, cc: 0.8, k: 0 },
  red: { name: 'Candy red', c: '#a80f1a', m: 0.6, r: 0.28, cc: 1, k: 0 },
  blue: { name: 'Rally blue', c: '#123f9c', m: 0.6, r: 0.3, cc: 1, k: 0 },
  green: { name: 'Racing green', c: '#0f4a33', m: 0.5, r: 0.3, cc: 1, k: 0 },
  carbon: { name: 'Carbon twill', c: '#2b2d30', m: 0.3, r: 0.36, cc: 1, k: 2 },
  wood: { name: 'Varnished ash', c: '#a9672f', m: 0, r: 0.45, cc: 0.9, k: 3 },
  steel: { name: 'Bare steel', c: '#8c8d8e', m: 0.95, r: 0.42, cc: 0, k: 5 },
};

const px = (r, g, b, a) => { const t = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1); t.needsUpdate = true; return t; };
const NOTEX = { color: px(255, 255, 255, 255), normal: px(128, 128, 255, 255), orm: px(255, 128, 0, 255) };
export const shared = { squash: { value: new THREE.Vector4(1, 0, 0.3, 0.2) }, heat: { value: 0 }, grime: { value: 0 }, tile: { value: 0.5 }, spoke: { value: new THREE.Vector4(5, 0.08, 0.2, 0) } };

const NOISE = `
float h3(vec3 p){return fract(sin(dot(p,vec3(12.9898,78.233,37.719)))*43758.5453);}
float n3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z);}
float grimeAt(vec3 p,float g){return g<=0.?0.:smoothstep(1.02-g*.95,1.3-g*.75,n3(p*38.)*.55+n3(p*150.)*.3+n3(p*620.)*.25);}
`;
const HEAD = `
uniform vec3 uC2; uniform vec4 uS2; uniform vec4 uS1; uniform float uGrime; uniform float uTile; uniform vec4 uSpoke; uniform mat3 normalMatrix;
uniform sampler2D tC1; uniform sampler2D tN1; uniform sampler2D tO1; uniform sampler2D tC2; uniform sampler2D tN2; uniform sampler2D tO2;
uniform vec4 uM1; uniform vec4 uM2; uniform vec4 uF1; uniform vec4 uF2; uniform vec3 uE1; uniform vec3 uE2;
varying vec3 vO; varying vec3 vN0; varying float vMask; varying vec3 vRad; varying vec3 vTan;
float h1(float x){return fract(sin(x*127.1)*43758.5453);}
float rn(float x){float i=floor(x);return mix(h1(i),h1(i+1.),smoothstep(0.,1.,fract(x)));}
` + NOISE;
/* Two-finish surface: attribute mask 1 = first finish, 0 = second.
   A finish is either a flat colour with a procedural grain (kind k) or a tile set baked by the material library.
   Tiles are laid flat on the face, wrapped round the barrel, and swept in circles for brushed metals. */
export function metal(f1, f2 = f1, t1 = null, t2 = null) {
  const film = Math.max(f1.film || 0, f2.film || 0);
  const m = new THREE.MeshPhysicalMaterial({ color: f1.c, metalness: f1.m, roughness: f1.r, clearcoat: Math.max(f1.cc, f2.cc), clearcoatRoughness: 0.06 });
  if (film > 0) { m.iridescence = 1; m.iridescenceIOR = 1.7; m.iridescenceThicknessRange = [100, 400]; }
  const u = { uC2: { value: new THREE.Color(f2.c) }, uGrime: shared.grime, uTile: shared.tile, uSpoke: shared.spoke };
  [[f1, t1, 1], [f2, t2, 2]].forEach(([f, t, i]) => {
    u['uS' + i] = { value: new THREE.Vector4(f.m, f.r, f.cc, f.k) };
    u['uM' + i] = { value: t ? new THREE.Vector4(1, t.meters[0], t.meters[1], f.turn || 0) : new THREE.Vector4() };
    u['uF' + i] = { value: new THREE.Vector4(f.film || 0, f.nm || 380, f.glow || 0, f.spot && t ? 1 : 0) };
    u['uE' + i] = { value: new THREE.Color(f.emit || '#000000') };
    for (const [k, n] of [['C', 'color'], ['N', 'normal'], ['O', 'orm']]) u['t' + k + i] = { value: (t || NOTEX)[n] };
  });
  m.userData = { fin: [f1, f2], tiles: [t1, t2] };
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float mask; varying vec3 vO; varying vec3 vN0; varying float vMask; varying vec3 vRad; varying vec3 vTan;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvO=position; vN0=normal; vMask=mask; vec2 rr=normalize(position.xy+vec2(1e-6)); vRad=normalMatrix*vec3(rr,0.); vTan=normalMatrix*vec3(-rr.y,rr.x,0.);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>' + HEAD)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float sel=smoothstep(.42,.58,vMask); bool one=sel>.5; vec4 S=mix(uS2,uS1,sel); float kind=one?uS1.w:uS2.w; diffuseColor.rgb=mix(uC2,diffuseColor.rgb,sel);
        float R=length(vO.xy); vec2 bump=vec2(0.); vec3 dX=dFdx(vO),dY=dFdy(vO); vec4 M=one?uM1:uM2; vec3 tilt=vec3(0.); float glowM=1.;
        if(M.x>.5){
          vec2 q=M.yz*uTile, uv,gx,gy; float r=max(R,.008); vec2 er=vO.xy/r, et=vec2(-er.y,er.x); vec3 T,B; float an=atan(vO.y,vO.x)*.1591549;
          if(abs(vN0.z)>.5&&M.w>1.5&&R>uSpoke.y){ // boards: grain runs out along each spoke, then round the rim
            float A=6.2831853/uSpoke.x, w=uSpoke.w*clamp((R-uSpoke.y)/(uSpoke.z-uSpoke.y),0.,1.), id=floor((an*6.2831853-w)/A+.5), th=id*A+w, c=cos(th), s=sin(th); vec2 ex=vec2(c,s), ey=vec2(-s,c);
            if(R>uSpoke.z){ ex=et; ey=er; uv=vec2(R,an*1.13); gx=vec2(dot(dX.xy,er),dot(dX.xy,et)); gy=vec2(dot(dY.xy,er),dot(dY.xy,et)); }
            else { uv=vec2(dot(vO.xy,ey),dot(vO.xy,ex)+id*.137); gx=vec2(dot(dX.xy,ey),dot(dX.xy,ex)); gy=vec2(dot(dY.xy,ey),dot(dY.xy,ex)); }
            if(M.w>2.5){ uv=uv.yx; gx=gx.yx; gy=gy.yx; T=normalMatrix*vec3(ex,0.); B=normalMatrix*vec3(ey,0.); } else { T=normalMatrix*vec3(ey,0.); B=normalMatrix*vec3(ex,0.); }
            uv/=q; gx/=q; gy/=q; }
          else if(abs(vN0.z)>.5&&(M.w<.5||M.w>1.5)){ uv=vO.xy/q; gx=dX.xy/q; gy=dY.xy/q; T=normalMatrix*vec3(1.,0.,0.); B=normalMatrix*vec3(0.,1.,0.); }
          else { float k=max(1.,floor(1.13/q.x+.5)); vec2 c=vec2(k*.1591549/r,1./q.y); bool fl=abs(vN0.z)>.5;
            uv=vec2(an*k,(fl?R:vO.z)/q.y); gx=vec2(dot(dX.xy,et),fl?dot(dX.xy,er):dX.z)*c; gy=vec2(dot(dY.xy,et),fl?dot(dY.xy,er):dY.z)*c; T=vTan; B=fl?vRad:normalMatrix*vec3(0.,0.,1.); }
          vec4 a; vec3 n,o; if(one){ a=textureGrad(tC1,uv,gx,gy); n=textureGrad(tN1,uv,gx,gy).xyz; o=textureGrad(tO1,uv,gx,gy).xyz; } else { a=textureGrad(tC2,uv,gx,gy); n=textureGrad(tN2,uv,gx,gy).xyz; o=textureGrad(tO2,uv,gx,gy).xyz; }
          diffuseColor.rgb=a.rgb*mix(1.,o.x,.85); S.x=o.z; S.y=max(o.y,.03); glowM=a.a; n=n*2.-1.; tilt=T*n.x+B*n.y;
        }
        if(kind>1.5&&kind<2.5){ vec2 p=vO.xy/.0032; vec2 q=floor(p); float t=mod(q.x+q.y,4.); vec2 g=fract(p)-.5; float over=step(t,1.5); float aa=clamp(1.-fwidth(p.x)*1.3,0.,1.); diffuseColor.rgb*=mix(.8,mix(.45,1.35,over),aa); bump=(over>.5?vec2(g.x,0.):vec2(0.,g.y))*.7*aa; }
        if(kind>2.5&&kind<3.5){ float a=atan(vO.y,vO.x); float g=rn(a*160.+rn(R*30.)*6.)*.6+rn(a*640.+R*20.)*.4; diffuseColor.rgb*=.6+.6*g; }
        if(kind>4.5){ float g=h3(floor(vO*900.)); diffuseColor.rgb*=.86+.2*g; }
        float dirt=grimeAt(vO,uGrime); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.105,.082,.06)*(.8+.5*n3(vO*300.)),dirt*.94);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(S.y,.93,dirt);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor=S.x*(1.-dirt);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal=normalize(normal+tilt*(1.-dirt));
        if(kind>.5&&kind<1.5){ float w=R*3300.; float f=clamp(1.-fwidth(w)*.55,0.,1.); float g=(rn(w)-.5)*.16*f+(rn(R*420.)-.5)*.035; normal=normalize(normal+vRad*g); roughnessFactor+=.1*(1.-f); }
        if(kind>3.5&&kind<4.5){ float w=R*1500.; float f=clamp(1.-fwidth(w)*.6,0.,1.); normal=normalize(normal+vRad*(rn(w)-.5)*.12*f); }
        if(kind>1.5&&kind<2.5) normal=normalize(normal+vRad*bump.x*.25+vTan*bump.y*.25);
        if(kind<.5&&M.x<.5&&S.x>.4&&S.y>.15){ vec3 c=floor(vO*2600.); float f=clamp(1.-fwidth(vO.x*2600.)*.6,0.,1.); normal=normalize(normal+(vRad*(h3(c)-.5)+vTan*(h3(c+7.)-.5))*.1*f); }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        { vec4 g=one?uF1:uF2; totalEmissiveRadiance+=(one?uE1:uE2)*g.z*(g.w>.5?glowM:1.)*(1.-dirt); }`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
        material.clearcoat=S.z*(1.-dirt);
        #endif
        #ifdef USE_IRIDESCENCE
        { vec4 g=one?uF1:uF2; material.iridescence=g.x*(1.-dirt); material.iridescenceThickness=g.y*(.85+.3*n3(vO*9.)); }
        #endif`);
  };
  m.customProgramCacheKey = () => 'metal2';
  return m;
}

// friction ring: grinding marks on the swept band, oxide outside it, glow with heat
export function rotorMat(kind, ri, Rr) {
  const cc = kind === 'ceramic', m = new THREE.MeshStandardMaterial({ color: cc ? '#4b4c4d' : '#c2c3c4', metalness: cc ? 0.35 : 0.95, roughness: cc ? 0.42 : 0.3 });
  const u = { uB: { value: new THREE.Vector3(ri / 1000, Rr / 1000, cc ? 1 : 0) }, uHeat: shared.heat };
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vO; varying vec3 vRad; varying vec3 vN0;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvO=position; vN0=normal; vRad=normalMatrix*vec3(normalize(position.xy+vec2(1e-6)),0.);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      uniform vec3 uB; uniform float uHeat; varying vec3 vO; varying vec3 vRad; varying vec3 vN0;
      float h1(float x){return fract(sin(x*127.1)*43758.5453);} float rn(float x){float i=floor(x);return mix(h1(i),h1(i+1.),smoothstep(0.,1.,fract(x)));}
      float h2(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
      float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y);}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float R=length(vO.xy), flatF=smoothstep(.9,.97,abs(vN0.z)); float band=smoothstep(uB.x+.004,uB.x+.007,R)*smoothstep(uB.y-.0015,uB.y-.004,R)*flatF;
        if(uB.z>.5){ float f=vn(vO.xy*vec2(900.,260.))*.5+vn(vO.yx*vec2(820.,300.)+9.)*.5; diffuseColor.rgb*=.74+.5*smoothstep(.3,.75,f); }
        else { float rust=vn(vO.xy*160.)*.6+vn(vO.xy*520.)*.4; diffuseColor.rgb=mix(mix(vec3(.17,.16,.155),vec3(.23,.17,.13),rust),diffuseColor.rgb*(.86+.22*rn(R*900.)),band); }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(.75,roughness+rn(R*700.)*.12,band);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor=mix(uB.z>.5?metalness:.35,metalness,band);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { float w=R*2600.; float f=clamp(1.-fwidth(w)*.55,0.,1.); normal=normalize(normal+vRad*((rn(w)-.5)*.2*f+(rn(R*380.)-.5)*.05)*band*(uB.z>.5?.4:1.)); }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        { float q=clamp((R-uB.x)/(uB.y-uB.x),0.,1.); float t=uHeat*(.62+.38*sin(q*3.1416))*(.94+.1*vn(vO.xy*90.)); float g=max(t-.38,0.); totalEmissiveRadiance+=vec3(smoothstep(0.,.35,g)*1.5+g*1.6,g*g*2.1,max(g-.45,0.)*.9)*(.9+.4*flatF); }`);
  };
  m.customProgramCacheKey = () => 'rotor';
  return m;
}

// rubber: flattens at the contact patch and bulges the sidewall there
export function rubber(o) {
  const m = (({ ns, ...q }) => new THREE.MeshStandardMaterial({ roughness: 0.86, metalness: 0, ...q }))(o);
  if (o.normalMap) m.normalScale.set(o.ns || 1, o.ns || 1);
  m.onBeforeCompile = s => {
    s.uniforms.uSq = shared.squash; s.uniforms.uGrime = shared.grime;
    // uSq = (loaded radius, direction to ground in wheel space, tyre radius, bead radius)
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform vec4 uSq; varying vec3 vO;').replace('#include <begin_vertex>', `#include <begin_vertex>
      vO=position; { float r=length(position.xy), a=atan(position.y,position.x)-uSq.y; float c=cos(a);
        if(c>.3&&r>uSq.w){ float rg=min(uSq.z,uSq.x/c); float f=clamp((r-uSq.w)/(uSq.z-uSq.w),0.,1.1); float k=(rg-uSq.w)/(uSq.z-uSq.w); float nr=uSq.w+(r-uSq.w)*k; transformed.xy*=nr/r; transformed.z+=sign(position.z)*(uSq.z-rg)*1.5*f*(1.-f*.8)*smoothstep(.0,.04,abs(position.z)); } }`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uGrime; varying vec3 vO;' + NOISE)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float dirt=max(grimeAt(vO*.7,uGrime),uGrime*.35*n3(vO*60.)); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.17,.135,.1)*(.75+.5*n3(vO*260.)),dirt*.9);`);
  };
  m.customProgramCacheKey = () => 'rubber' + (o.normalMap ? 1 : 0);
  return m;
}

export const LIGHTS = {
  studio: { name: 'Studio softboxes', amb: 0.85, key: 2.2, boxes: [[0, 5.5, 1.6, 8, 3.4, 10], [-6, 1.8, 3.4, 2.4, 6, 9], [6, 1.6, 4, 0.8, 7, 10], [2.2, 3.4, 7, 5, 1.6, 7], [-1.5, -0.6, 8, 7, 0.4, 3], [0, 3.5, -6.5, 7, 2.6, 6], [-5, 0.6, -5, 1, 5, 5]], sky: '#6f6f70', low: '#33312e' },
  strip: { name: 'Strip lights', amb: 0.24, key: 1.2, boxes: [[-2.6, 5, 1, 0.35, 8, 26], [0, 5, 1, 0.35, 8, 26], [2.6, 5, 1, 0.35, 8, 26], [-6, 0, 3, 0.3, 7, 16], [6, 0, 3, 0.3, 7, 16]], sky: '#232427', low: '#17171a' },
  day: { name: 'Open sky', amb: 1, key: 3.4, boxes: [[4, 6, 5, 1.6, 1.6, 60]], sky: '#a9c4e2', low: '#6b6558' },
  dusk: { name: 'Low sun', amb: 0.55, key: 2.6, boxes: [[-6, 1, 4, 3, 1.4, 34, '#ff9a4a'], [6, 3, 0, 5, 5, 1.6, '#6f8cd8']], sky: '#59608a', low: '#4a3630' },
};
export function makeEnv(renderer, id) {
  const L = LIGHTS[id], s = new THREE.Scene(), g = new THREE.SphereGeometry(20, 32, 16), a = new THREE.Color(L.sky).multiplyScalar(L.amb * 1.6), b = new THREE.Color(L.low).multiplyScalar(L.amb * 1.6), col = [], p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const t = THREE.MathUtils.smoothstep(p.getY(i) / 20, -0.25, 0.35), c = b.clone().lerp(a, t); col.push(c.r, c.g, c.b); }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); s.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  for (const [x, y, z, w, h, e, c] of L.boxes) { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(c || '#fffaf2').multiplyScalar(e), side: THREE.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m); }
  const pm = new THREE.PMREMGenerator(renderer), t = pm.fromScene(s, 0.012, 0.1, 60).texture; pm.dispose(); return t;
}

export function labelTexture(text, color, aspect, font = 700, bg) {
  const c = document.createElement('canvas'); c.width = 1024; c.height = Math.max(64, Math.round(1024 / aspect)); const x = c.getContext('2d');
  if (bg) { x.fillStyle = bg; x.fillRect(0, 0, c.width, c.height); } x.fillStyle = color; x.textAlign = 'center'; x.textBaseline = 'middle';
  let s = c.height * 0.82; x.font = `italic ${font} ${s}px 'Saira Semi Condensed','Arial Narrow',sans-serif`; const w = x.measureText(text).width; if (w > c.width * 0.94) { s *= c.width * 0.94 / w; x.font = `italic ${font} ${s}px 'Saira Semi Condensed','Arial Narrow',sans-serif`; }
  x.fillText(text, c.width / 2, c.height * 0.54); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
export function capTexture(text, bg, fg) {
  const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d'); x.fillStyle = bg; x.fillRect(0, 0, 256, 256); x.strokeStyle = fg; x.lineWidth = 7; x.beginPath(); x.arc(128, 128, 112, 0, 7); x.stroke();
  x.fillStyle = fg; x.textAlign = 'center'; x.textBaseline = 'middle'; const s = text.length > 2 ? 90 : 130; x.font = `italic 800 ${s}px 'Saira Semi Condensed','Arial Narrow',sans-serif`; x.fillText(text, 124, 136, 180); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
