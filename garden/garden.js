import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { enableFarZoom } from "/js/far-zoom.js";
import { GardenFeed } from "./feed.js";
import { setupExplainer } from "./experience.js";
import { musicBloom } from "/shared/music.js";

const TAU = Math.PI * 2;
const UP = new THREE.Vector3(0, 1, 0);
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;
const smooth = (a, b, x) => { const t = clamp((x-a)/(b-a), 0, 1); return t*t*(3-2*t); };
const isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) || Math.min(innerWidth, innerHeight) < 768;
const MAX_PLANTS = isMobile ? 18 : 26;
const $ = id => document.getElementById(id);
const unit = b => b / 255;

// Deterministic decoration only; every plant growth decision uses the feed.
let decoSeed = 19371;
function deco() {
  decoSeed = (decoSeed * 1664525 + 1013904223) >>> 0;
  return decoSeed / 4294967296;
}
const col = hex => new THREE.Color(hex);
function groundY(x, z) {
  const r = Math.hypot(x, z);
  const mound = 0.28 * Math.exp(-r*r/38) + .055 * Math.sin(x*1.3 + z*.7) * Math.cos(z*1.1-x*.4);
  return mound - .65 * smooth(5.2, 7.2, r);
}

const container = $("scene");
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
let pixelRatio = Math.min(devicePixelRatio || 1, isMobile ? 1.5 : 2);
const minPixelRatio = Math.min(pixelRatio, .85);
renderer.setPixelRatio(pixelRatio);
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
container.appendChild(renderer.domElement);
const canvas = renderer.domElement;
canvas.setAttribute("aria-label", "Interactive 3D garden growing from quantum randomness");

const scene = new THREE.Scene();
scene.background = col("#030813");
const camera = new THREE.PerspectiveCamera(50, innerWidth/innerHeight, .1, 240);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = .075;
controls.enablePan = false;
controls.minDistance = 5.5;
controls.maxDistance = 46;
controls.minPolarAngle = .32;
controls.maxPolarAngle = 1.40;
controls.rotateSpeed = .65;
controls.zoomSpeed = .8;
controls.touches.ONE = THREE.TOUCH.ROTATE;
controls.touches.TWO = THREE.TOUCH.DOLLY_PAN;
controls.target.set(0, 1.55, 0);

function resetView() {
  const aspect = innerWidth / innerHeight;
  camera.fov = aspect < 1 ? 56 : 45;
  const distance = aspect < .8 ? clamp(12.1 / Math.sqrt(aspect), 17, 26) : 16.5;
  camera.position.set(.18 * distance, 1.35 + .36 * distance, Math.sqrt(1-.18*.18-.36*.36) * distance);
  controls.target.set(0, 1.35, 0);
  camera.updateProjectionMatrix();
  controls.update();
}
resetView();
const farZoom = enableFarZoom({ THREE, camera, controls, defaultDistance: 26, previousMax: 46, far: 240 });

const uTime = { value: 0 };
const fogColor = col("#071823");
const fogGLSL = `
vec3 applyFog(vec3 c, vec3 w) {
  float extra = max(length(cameraPosition - vec3(0.0, 1.35, 0.0)) - 30.0, 0.0);
  float d = max(length(cameraPosition - w) - extra, 0.0);
  float f = 1.0 - exp(-pow(max(d - 12.0, 0.0) * .035, 1.35));
  return mix(c, vec3(.004, .019, .027), clamp(f, 0.0, .92));
}`;

// ---------- Sky and environment ----------
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, depthTest: false,
  uniforms: { uTime },
  vertexShader: `varying vec3 vDir; void main(){ vDir=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
  fragmentShader: `
    varying vec3 vDir; uniform float uTime;
    float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
    float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
    float fbm(vec2 p){float a=.5,s=0.0;for(int i=0;i<4;i++){s+=a*n(p);p=p*2.03+vec2(7.1,3.7);a*=.5;}return s;}
    void main(){
      vec3 d=normalize(vDir);
      float y=d.y;
      vec3 c=mix(vec3(.006,.025,.046),vec3(.003,.004,.018),smoothstep(-.08,.36,y));
      vec2 p=vec2(atan(d.z,d.x)*1.8,y*3.0);
      float cloud=fbm(p*1.8+vec2(uTime*.008,0.0));
      float by=(y-.12-.06*sin(p.x*1.3+cloud*2.0))*5.0;
      float band=exp(-by*by);
      c+=vec3(.018,.12,.105)*band*(.35+cloud);
      c+=vec3(.065,.025,.12)*smoothstep(.35,.85,cloud)*smoothstep(-.05,.4,y);
      vec3 moon=normalize(vec3(-.105,.085,-1.0));
      float md=length(d-moon);
      c+=vec3(.07,.11,.16)*exp(-md*md*100.0);
      c+=vec3(.72,.85,.82)*(1.0-smoothstep(.047,.050,md))*(.90+.10*cloud);
      vec2 sp=vec2(atan(d.z,d.x),asin(clamp(y,-1.0,1.0)))*150.0;
      vec2 id=floor(sp);
      float star=step(.986,h(id));
      vec2 q=fract(sp)-.5;
      float tw=.7+.3*sin(uTime*1.2+h(id+3.0)*40.0);
      c+=vec3(.65,.78,1.0)*star*exp(-dot(q,q)*30.0)*tw*smoothstep(.05,.3,y);
      gl_FragColor=vec4(c,1.0);
    }`
});
const sky = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 20), skyMat);
sky.renderOrder = -10;
sky.frustumCulled = false;
scene.add(sky);

const distantHills=[];
// Distant rolling hills, softened by mist.
for (let layer=0; layer<3; layer++) {
  const positions=[], indices=[];
  const seg=128;
  const radius=78-layer*12;
  for(let i=0;i<=seg;i++){
    const a=i/seg*TAU;
    const height=3.8-layer*.5 + 1.8*Math.sin(a*3+layer*1.7)+1.2*Math.sin(a*5+2.0+layer)+.7*Math.cos(a*9-layer);
    const x=Math.cos(a)*radius, z=Math.sin(a)*radius;
    positions.push(x,-3,z, x,Math.max(.6,height)+layer*.15,z);
    if(i<seg){const k=i*2;indices.push(k,k+1,k+2,k+1,k+3,k+2);}
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.Float32BufferAttribute(positions,3));
  g.setIndex(indices);
  const colors=[col("#102d3b"),col("#0b2530"),col("#071c24")];
  const m=new THREE.ShaderMaterial({
    side:THREE.DoubleSide, uniforms:{uColor:{value:colors[layer]}},
    vertexShader:`varying vec3 vW;void main(){vW=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.);}`,
    fragmentShader:`uniform vec3 uColor;varying vec3 vW;void main(){vec3 c=mix(vec3(.006,.028,.035),uColor,smoothstep(-1.,4.,vW.y));gl_FragColor=vec4(c,1.);}`
  });
  { const hill=new THREE.Mesh(g,m); scene.add(hill); distantHills.push(hill); }
}

const water=new THREE.Mesh(new THREE.CircleGeometry(95,96),new THREE.ShaderMaterial({
  uniforms:{uTime},
  vertexShader:`varying vec3 vW;void main(){vW=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.);}`,
  fragmentShader:`
    varying vec3 vW;uniform float uTime;
    ${fogGLSL}
    void main(){
      vec2 p=vW.xz;
      float w=sin(p.x*2.1+uTime*.65+sin(p.y*1.7-uTime*.4))*sin(p.y*2.7-uTime*.5+sin(p.x*1.3));
      float r=length(p);
      vec3 c=vec3(.004,.026,.038);
      c+=vec3(.008,.040,.050)*(.5+.5*w)*.65;
      float ripple=pow(.5+.5*sin(r*5.0-uTime*1.2),12.0)*exp(-max(r-6.0,0.)*.65);
      c+=vec3(.012,.065,.065)*ripple;
      float glint=pow(max(0.,w),16.0);
      c+=vec3(.04,.10,.12)*glint;
      vec3 viewDir=normalize(vW-cameraPosition);
      float horizon=1.0-smoothstep(.015,.16,-viewDir.y);
      c=mix(c,vec3(.006,.029,.044),horizon*.92);
      c=mix(c,vec3(.006,.029,.044),smoothstep(65.,94.,r));
      gl_FragColor=vec4(c,1.);
    }`
}));
water.rotation.x=-Math.PI/2;
water.position.y=-.40;
scene.add(water);

const terrainGeo=new THREE.PlaneGeometry(15,15,100,100);
terrainGeo.rotateX(-Math.PI/2);
{
 const a=terrainGeo.attributes.position;
 for(let i=0;i<a.count;i++)a.setY(i,groundY(a.getX(i),a.getZ(i)));
 terrainGeo.computeVertexNormals();
}
const glowUniforms={value:new Float32Array(0)};
const MAX_GLOW=30;
const plantGlows=Array.from({length:MAX_GLOW},()=>new THREE.Vector4(0,-10,0,0));
const plantGlowColors=Array.from({length:MAX_GLOW},()=>new THREE.Vector3());

const terrain=new THREE.Mesh(terrainGeo,new THREE.ShaderMaterial({
 uniforms:{uTime,uGlow:{value:plantGlows},uGlowColor:{value:plantGlowColors}},
 vertexShader:`varying vec3 vW;varying vec3 vN;void main(){vW=(modelMatrix*vec4(position,1.)).xyz;vN=normal;gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.);}`,
 fragmentShader:`
 varying vec3 vW;varying vec3 vN;uniform float uTime;
 uniform vec4 uGlow[30];uniform vec3 uGlowColor[30];
 float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
 float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
 void main(){
   float r=length(vW.xz);
   if(r>7.1)discard;
   float m=n(vW.xz*1.4)*.6+n(vW.xz*4.7)*.3+n(vW.xz*17.)*.1;
   vec3 c=mix(vec3(.009,.035,.032),vec3(.035,.105,.065),m);
   c*=.75+.35*max(normalize(vN).y,0.);
   for(int i=0;i<30;i++){
     vec2 d=vW.xz-uGlow[i].xy;
     float a=exp(-dot(d,d)*1.6)*uGlow[i].z;
     c+=uGlowColor[i]*a*.105;
   }
   c=mix(c,vec3(.006,.025,.028),smoothstep(5.6,6.9,r));
   gl_FragColor=vec4(c,1.);
 }`
}));
scene.add(terrain);

// Lush static meadow: one instanced draw call for curved grass blades.
function grassGeometry(){
 const pos=[],idx=[];
 const rows=5;
 for(let j=0;j<=rows;j++){
   const t=j/rows;
   const w=.055*Math.pow(1-t,.8);
   const z=.24*t*t;
   pos.push(-w,t,z,0,t,z-.025*(1-t),w,t,z);
   if(j<rows){
     const k=j*3;
     idx.push(k,k+3,k+1,k+1,k+3,k+4,k+1,k+4,k+2,k+2,k+4,k+5);
   }
 }
 const g=new THREE.BufferGeometry();
 g.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
 g.setIndex(idx);g.computeVertexNormals();return g;
}
const grassCount=isMobile?1500:2500;
const grassMat=new THREE.ShaderMaterial({
 side:THREE.DoubleSide,uniforms:{uTime},
 vertexShader:`
 uniform float uTime;varying float vT;varying vec3 vC;varying vec3 vW;
 void main(){
   vec4 base=instanceMatrix*vec4(0.,0.,0.,1.);
   vec4 w=modelMatrix*instanceMatrix*vec4(position,1.);
   float t=position.y;
   w.x+=sin(uTime*1.1+base.x*.8+base.z*.6)*.12*t*t;
   w.z+=cos(uTime*.8+base.z+base.x*.3)*.07*t*t;
   vT=t;vC=instanceColor;vW=w.xyz;
   gl_Position=projectionMatrix*viewMatrix*w;
 }`,
 fragmentShader:`
 varying float vT;varying vec3 vC;varying vec3 vW;
 ${fogGLSL}
 void main(){
   vec3 c=vC*(.24+.76*vT);
   c+=vC*vec3(.08,.16,.12)*pow(vT,3.);
   gl_FragColor=vec4(applyFog(c,vW),1.);
 }`
});
const grass=new THREE.InstancedMesh(grassGeometry(),grassMat,grassCount);
{
 const m=new THREE.Matrix4(),q=new THREE.Quaternion(),p=V(),s=V(),c=new THREE.Color();
 const palette=["#176d55","#268b68","#145d60","#3d975f","#216f78","#4c9b78"].map(col);
 for(let i=0;i<grassCount;i++){
   const r=Math.sqrt(deco())*6.0,a=deco()*TAU;
   p.set(Math.cos(a)*r,0,Math.sin(a)*r);p.y=groundY(p.x,p.z)-.025;
   q.setFromAxisAngle(UP,deco()*TAU);
   const h=(.16+Math.pow(deco(),1.6)*.52)*(1.-.55*smooth(4.8,6.,r));
   s.set(.7+deco()*.9,h,.7+deco());
   m.compose(p,q,s);grass.setMatrixAt(i,m);
   c.copy(palette[i%palette.length]).multiplyScalar(.65+deco()*.55);
   grass.setColorAt(i,c);
 }
 grass.instanceMatrix.needsUpdate=true;
}
scene.add(grass);

// Smooth moss-covered stones around the water's edge.
{
 const stoneGeo=new THREE.SphereGeometry(1,20,14);
 const a=stoneGeo.attributes.position;
 for(let i=0;i<a.count;i++){
   const x=a.getX(i),y=a.getY(i),z=a.getZ(i);
   const k=1+.10*Math.sin(x*3+y*2)*Math.cos(z*3-y);
   a.setXYZ(i,x*k,y*k,z*k);
 }
 stoneGeo.computeVertexNormals();
 const mat=new THREE.ShaderMaterial({
   vertexShader:`varying vec3 vN;varying vec3 vW;void main(){vN=normalize(mat3(modelMatrix)*normal);vW=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.);}`,
   fragmentShader:`varying vec3 vN;varying vec3 vW;
   void main(){vec3 n=normalize(vN);float l=.3+.7*max(dot(n,normalize(vec3(-.4,.8,.3))),0.);
   vec3 c=mix(vec3(.025,.055,.065),vec3(.035,.12,.085),smoothstep(.15,.85,n.y));
   float rim=pow(1.-abs(dot(n,normalize(cameraPosition-vW))),3.);
   gl_FragColor=vec4(c*l+vec3(.025,.09,.10)*rim,1.);}`
 });
 for(let i=0;i<13;i++){
   const a=i/13*TAU+deco()*.2, r=5.65+deco()*.65;
   const stone=new THREE.Mesh(stoneGeo,mat);
   const size=.22+deco()*.38;
   stone.position.set(Math.cos(a)*r,groundY(Math.cos(a)*r,Math.sin(a)*r)-.03,Math.sin(a)*r);
   stone.scale.set(size*1.35,size*.55,size);
   stone.rotation.y=deco()*TAU;
   scene.add(stone);
 }
}

// ---------- Plant geometry ----------
const SPECIES = [
  { name:"Moon Lily", petals:6, weight:1 },
  { name:"Dream Lotus", petals:9, weight:1 },
  { name:"Star Orchid", petals:5, weight:1 },
  { name:"Glass Bell", petals:5, weight:1 },
  { name:"Sun Dahlia", petals:12, weight:1 }
];

const palette = [
 "#ff5fa8","#ff8fbd","#d66cff","#9c72ff","#6e8cff",
 "#45cfff","#43e5ce","#ffc968","#ff8d69","#ff5f91"
].map(col);

function flowerColor(b) {
 const f=unit(b)*(palette.length-1);
 const i=Math.min(palette.length-2,Math.floor(f));
 return palette[i].clone().lerp(palette[i+1],f-i);
}

function basis(n) {
 const normal=n.clone().normalize();
 const ref=Math.abs(normal.y)<.94?UP:new THREE.Vector3(1,0,0);
 const u=new THREE.Vector3().crossVectors(ref,normal).normalize();
 const v=new THREE.Vector3().crossVectors(normal,u).normalize();
 return [u,v];
}

class Builder {
 constructor(){this.position=[];this.normal=[];this.color=[];this.base=[];this.bud=[];this.grow=[];this.uv=[];this.index=[];}
 vertex(p,n,c,base,bud,grow,u,v){
   const i=this.position.length/3;
   this.position.push(p.x,p.y,p.z);
   this.normal.push(n.x,n.y,n.z);
   this.color.push(c.r,c.g,c.b);
   this.base.push(base.x,base.y,base.z);
   this.bud.push(bud.x,bud.y,bud.z);
   this.grow.push(grow[0],grow[1],grow[2],grow[3]);
   this.uv.push(u,v);
   return i;
 }
 grid(rows,cols,fn){
   const start=this.position.length/3;
   const pts=[];
   for(let j=0;j<=rows;j++)for(let i=0;i<=cols;i++)pts.push(fn(j/rows,i/cols));
   const at=(j,i)=>pts[clamp(j,0,rows)*(cols+1)+clamp(i,0,cols)].p;
   for(let j=0;j<=rows;j++)for(let i=0;i<=cols;i++){
     const o=pts[j*(cols+1)+i];
     const du=at(j,i+1).clone().sub(at(j,i-1));
     const dv=at(j+1,i).clone().sub(at(j-1,i));
     let n=new THREE.Vector3().crossVectors(du,dv);
     if(n.lengthSq()<1e-12)n.copy(o.fallback||UP);else n.normalize();
     this.vertex(o.p,n,o.c,o.base,o.bud||o.base,o.grow,i/cols,j/rows);
     if(j<rows&&i<cols){
       const k=start+j*(cols+1)+i;
       this.index.push(k,k+1,k+cols+1,k+1,k+cols+2,k+cols+1);
     }
   }
 }
 build(){
   const g=new THREE.BufferGeometry();
   g.setAttribute("position",new THREE.Float32BufferAttribute(this.position,3));
   g.setAttribute("normal",new THREE.Float32BufferAttribute(this.normal,3));
   g.setAttribute("color",new THREE.Float32BufferAttribute(this.color,3));
   g.setAttribute("aBase",new THREE.Float32BufferAttribute(this.base,3));
   g.setAttribute("aBud",new THREE.Float32BufferAttribute(this.bud,3));
   g.setAttribute("aGrow",new THREE.Float32BufferAttribute(this.grow,4));
   g.setAttribute("aUV",new THREE.Float32BufferAttribute(this.uv,2));
   g.setIndex(this.index);
   return g;
 }
}

function bend(x,y,z,amount){return V(x,y,z).normalize();}

// Curved, tapered tube with parallel-transport frames.
// Each ring progressively extends from the preceding ring, so the tip travels along the curve.
function tube(b,curve,r0,r1,start,duration,c0,c1,segments=12,radial=7,kind=0,bloom=0){
 const pts=curve.getPoints(segments);
 let normal=basis(curve.getTangent(0))[0];
 const first=b.position.length/3;
 for(let j=0;j<=segments;j++){
   const t=j/segments;
   const p=pts[j];
   const tangent=curve.getTangent(Math.min(t,.999)).normalize();
   normal=normal.clone().addScaledVector(tangent,-normal.dot(tangent));
   if(normal.lengthSq()<1e-8)normal=basis(tangent)[0];
   normal.normalize();
   const bin=new THREE.Vector3().crossVectors(tangent,normal).normalize();
   const radius=lerp(r0,r1,Math.pow(t,.85));
   const c=c0.clone().lerp(c1,t);
   for(let i=0;i<=radial;i++){
     const a=i/radial*TAU;
     const n=normal.clone().multiplyScalar(Math.cos(a)).addScaledVector(bin,Math.sin(a));
     const pos=p.clone().addScaledVector(n,radius);
     b.vertex(pos,n,c,pts[0],pts[0],[start,duration,bloom,kind],i/radial,t);
     if(j<segments&&i<radial){
       const k=first+j*(radial+1)+i;
       b.index.push(k,k+1,k+radial+1,k+1,k+radial+2,k+radial+1);
     }
   }
 }
}

function leaf(b,plant,origin,azimuth,length,width,rise,start,duration=1.5){
 const dir=V(Math.cos(azimuth),0,Math.sin(azimuth));
 const side=V(-Math.sin(azimuth),0,Math.cos(azimuth));
 const dark=plant.leafColor.clone().multiplyScalar(.55);
 const light=plant.leafColor.clone().lerp(col("#55b98d"),.28);
 b.grid(7,3,(t,s0)=>{
   const s=s0*2-1;
   const profile=Math.pow(Math.max(0,Math.sin(Math.PI*t)),.78)*(1-.18*t);
   const w=width*profile;
   const center=origin.clone().addScaledVector(dir,length*t);
   center.y+=length*(rise*Math.sin(t*Math.PI*.85)-.32*t*t);
   const p=center.addScaledVector(side,s*w);
   p.y+=length*(.12*s*s*profile + .018*Math.sin(t*18.)*s*profile);
   // Keep low leaves above the soil.
   p.y=Math.max(p.y,.025);
   const edge=Math.abs(s);
   const c=dark.clone().lerp(light,.22+.65*t+.12*(1-edge));
   return {p,c,base:origin,grow:[start,duration,0,1],fallback:UP};
 });
}

function ellipsoid(b,center,axis,ru,rv,c,start,bloom,kind=3,detailRows=5,detailCols=10){
 const [u,v]=basis(axis);
 b.grid(detailRows,detailCols,(t,s)=>{
   const phi=t*Math.PI,theta=s*TAU;
   const p=center.clone()
     .addScaledVector(axis,Math.cos(phi)*rv)
     .addScaledVector(u,Math.sin(phi)*Math.cos(theta)*ru)
     .addScaledVector(v,Math.sin(phi)*Math.sin(theta)*ru);
   return {p,c,base:center,bud:p,grow:[start,1.0,bloom,kind],fallback:axis};
 });
}

function flower(b,plant,center,axis,size,start,bloom,variation=0){
 const [u,v]=basis(axis);
 const species=plant.species;
 const main=plant.color.clone();
 const tip=main.clone().lerp(col("#fff0d8"),species===2?.16:.10);
 const inner=main.clone().multiplyScalar(.45).lerp(col("#ffcf78"),.30);
 let layers;
 if(species===0) layers=[
   {n:6,len:1.05,w:.34,open:1.28,curl:.42,phase:0},
   {n:6,len:.78,w:.30,open:.72,curl:.30,phase:.5}
 ];
 else if(species===1) layers=[
   {n:9,len:1.0,w:.40,open:1.40,curl:.10,phase:0},
   {n:8,len:.78,w:.38,open:.94,curl:-.12,phase:.5},
   {n:6,len:.52,w:.34,open:.48,curl:-.12,phase:.15}
 ];
 else if(species===2) layers=[
   {n:5,len:1.12,w:.23,open:1.48,curl:.18,phase:0},
   {n:5,len:.64,w:.30,open:1.15,curl:-.18,phase:.5}
 ];
 else if(species===3) layers=[
   {n:5,len:1.12,w:.53,open:.40,curl:.95,phase:0},
   {n:5,len:.88,w:.43,open:.26,curl:.48,phase:.5}
 ];
 else layers=[
   {n:12,len:1.0,w:.22,open:1.48,curl:.25,phase:0},
   {n:10,len:.76,w:.23,open:1.13,curl:.12,phase:.5},
   {n:8,len:.49,w:.22,open:.72,curl:-.1,phase:.1}
 ];

 layers.forEach((L,li)=>{
   for(let k=0;k<L.n;k++){
     const a=(k+L.phase)/L.n*TAU+plant.rotation+variation;
     const radial=u.clone().multiplyScalar(Math.cos(a)).addScaledVector(v,Math.sin(a));
     const side=u.clone().multiplyScalar(-Math.sin(a)).addScaledVector(v,Math.cos(a));
     const rows=5;
     const spine=[];
     let rr=0,hh=0;
     for(let j=0;j<=rows;j++){
       spine.push([rr,hh]);
       const t=(j+.5)/rows;
       const angle=L.open+L.curl*t*t;
       rr+=Math.sin(angle)/rows;
       hh+=Math.cos(angle)/rows;
     }
     const len=size*L.len;
     b.grid(rows,4,(t,s0)=>{
       const s=s0*2-1;
       const j=Math.round(t*rows);
       let profile;
       if(species===1||species===3) profile=Math.pow(Math.max(0,Math.sin(Math.PI*Math.pow(t,.72))),.65);
       else profile=Math.pow(Math.max(0,Math.sin(Math.PI*Math.pow(t,.9))),.85);
       const width=size*L.w*profile;
       const p=center.clone()
         .addScaledVector(radial,spine[j][0]*len)
         .addScaledVector(axis,spine[j][1]*len + size*.08)
         .addScaledVector(side,s*width);
       // Cup the petal across its width.
       const cup=size*(.13*s*s)*profile;
       p.addScaledVector(axis,cup);
       const bud=center.clone()
         .addScaledVector(axis,size*(.08+.64*t*L.len))
         .addScaledVector(radial,size*(.08+.15*Math.sin(Math.PI*t)))
         .addScaledVector(side,s*width*.28);
       const c=inner.clone().lerp(main,smooth(0,.42,t)).lerp(tip,smooth(.55,1,t)*.65);
       c.multiplyScalar(1-li*.07);
       return {p,c,base:center,bud,grow:[start, .8, bloom+li*.22,2],fallback:axis};
     });
   }
 });

 const gold=col("#ffda83");
 ellipsoid(b,center.clone().addScaledVector(axis,size*.13),axis,size*.19,size*.13,gold,start+.2,bloom,3);
 const stamens=species===3?3:5;
 for(let k=0;k<stamens;k++){
   const a=k/stamens*TAU+plant.rotation;
   const radial=u.clone().multiplyScalar(Math.cos(a)).addScaledVector(v,Math.sin(a));
   const end=center.clone().addScaledVector(axis,size*(.43+.10*(k%2))).addScaledVector(radial,size*.28);
   const mid=center.clone().addScaledVector(axis,size*.30).addScaledVector(radial,size*.10);
   const curve=new THREE.QuadraticBezierCurve3(center.clone(),mid,end);
   tube(b,curve,size*.018,size*.012,start+.3,1.0,gold,gold,3,4,4,bloom);
   ellipsoid(b,end,axis,size*.045,size*.065,col("#fff0b0"),start+.3,bloom,3,3,5);
 }
}

const plantVertex=`
 attribute vec3 color;
 attribute vec3 aBase;
 attribute vec3 aBud;
 attribute vec4 aGrow;
 attribute vec2 aUV;
 uniform float uTime;
 uniform float uAge;
 uniform float uWilt;
 uniform float uPhase;
 varying vec3 vColor;
 varying vec3 vNormal;
 varying vec3 vWorld;
 varying vec3 vBaseWorld;
 varying vec2 vUV;
 varying float vKind;
 varying float vWilt;
 void main(){
   float g=clamp((uAge-aGrow.x)/max(aGrow.y,.001),0.,1.);
   g=g*g*(3.-2.*g);
   float kind=aGrow.w;
   vec3 p;
   if(kind>.5 && kind<1.5){
     p=mix(aBase,position,g);
   }else if(kind>1.5){
     float bloom=clamp((uAge-aGrow.z)/2.2,0.,1.);
     bloom=bloom*bloom*(3.-2.*bloom);
     vec3 open=mix(aBud,position,bloom);
     p=mix(aBase,open,g*.18+.0);
     p=aBase+(open-aBase)*g;
     // Flowers close slightly as they wilt.
     p=mix(p,aBase+(aBud-aBase)*.85,uWilt*.55);
   }else{
     p=mix(aBase,position,g);
   }
   float w=uWilt;
   p.y-=w*w*.65;
   p.xz*=1.-.18*w;
   p=mix(p,vec3(p.x*.25,-.15,p.z*.25),smoothstep(.45,1.,w));
   float h=max(p.y,0.);
   p.x+=sin(uTime*.85+uPhase+p.y*.65)*.035*h;
   p.z+=cos(uTime*.68+uPhase*.8+p.y*.45)*.028*h;
   p.x+=w*.22*h;
   vColor=color;
   vNormal=normalize(mat3(modelMatrix)*normal);
   vUV=aUV;
   vKind=kind;
   vWilt=w;
   vec4 world=modelMatrix*vec4(p,1.);
   vWorld=world.xyz;
   gl_Position=projectionMatrix*viewMatrix*world;
 }`;

const plantFragment=`
 uniform float uTime;
 uniform float uPhase;
 varying vec3 vColor;
 varying vec3 vNormal;
 varying vec3 vWorld;
 varying vec2 vUV;
 varying float vKind;
 varying float vWilt;
 ${fogGLSL}
 void main(){
   vec3 N=normalize(vNormal);
   vec3 V=normalize(cameraPosition-vWorld);
   if(dot(N,V)<0.)N=-N;
   vec3 L=normalize(vec3(-.45,.85,.48));
   float diff=dot(N,L)*.5+.5;
   float rim=pow(1.-max(dot(N,V),0.),2.6);
   vec3 H=normalize(L+V);
   float spec=pow(max(dot(N,H),0.),36.);
   vec3 c=vColor;
   float isPetal=step(1.5,vKind)*(1.-step(2.5,vKind));
   float isLeaf=step(.5,vKind)*(1.-step(1.5,vKind));
   float centerLine=1.-smoothstep(0.,.10,abs(vUV.x-.5));
   float veins=pow(.5+.5*sin(vUV.x*34.+vUV.y*5.),8.);
   c*=1.-isLeaf*.16*veins+isLeaf*.25*centerLine;
   float petalVeins=pow(.5+.5*cos((vUV.x-.5)*28.0+vUV.y*2.),10.);
   c*=1.-isPetal*.12*petalVeins;
   float pulse=.5+.5*sin(uTime*1.5-vWorld.y*2.2+uPhase);
   vec3 lit=c*(.30+.62*diff);
   lit+=c*rim*.28;
   lit+=vec3(.75,.9,1.)*spec*(.06+.15*isPetal);
   lit+=c*isPetal*(.13+.07*pulse);
   lit+=c*isLeaf*.10*pulse*vUV.y;
   if(vKind>2.5)lit+=c*.35;
   if(vKind<.5)lit+=vec3(.015,.10,.065)*pulse*.45;
   vec3 dry=mix(vec3(.12,.075,.035),c*.25,.35);
   lit=mix(lit,dry*(.5+.5*diff),vWilt*.85);
   gl_FragColor=vec4(applyFog(lit,vWorld),1.);
 }`;

function makeMaterial(plant){
 return new THREE.ShaderMaterial({
   side:THREE.DoubleSide,
   uniforms:{uTime,uAge:{value:0},uWilt:{value:0},uPhase:{value:plant.phase}},
   vertexShader:plantVertex,fragmentShader:plantFragment
 });
}

// Fixed planting sites distribute plants evenly and bound the garden.
const slots=[];
{
 const count=MAX_PLANTS;
 for(let i=0;i<count;i++){
   const r=4.35*Math.sqrt((i+.55)/count);
   const a=i*2.3999632297+.55;
   slots.push({x:Math.cos(a)*r,z:Math.sin(a)*r,plant:null,last: -1});
 }
}

let plants=[];
let plantSerial=0;
let recycled=0;
let simTime=0;
let paused=false;
let nextPlantAt=0;
let pendingTaps=[];

const feed=new GardenFeed(()=>renderHUD());
const gardenAudio={get state(){
 const host=document.documentElement.classList.contains("site-embedded")?window.parent:window;
 return host.siteMusic?host.siteMusic.state:null;
}};
setupExplainer();

function addMesh(plant,b){
 const geo=b.build();
 const existing=plant.group.children[0];
 if(!existing){
   const mesh=new THREE.Mesh(geo,plant.material);
   mesh.frustumCulled=false;
   plant.group.add(mesh);
   return;
 }
 const old=existing.geometry;
 const merged=new THREE.BufferGeometry();
 const offset=old.attributes.position.count;
 for(const name of Object.keys(old.attributes)){
   const a=old.attributes[name],c=geo.attributes[name];
   const data=new Float32Array(a.array.length+c.array.length);
   data.set(a.array,0);data.set(c.array,a.array.length);
   merged.setAttribute(name,new THREE.BufferAttribute(data,a.itemSize));
 }
 const count=offset+geo.attributes.position.count;
 const Index=count>65535?Uint32Array:Uint16Array;
 const indices=new Index(old.index.count+geo.index.count);
 indices.set(old.index.array,0);
 for(let i=0;i<geo.index.count;i++)indices[old.index.count+i]=geo.index.array[i]+offset;
 merged.setIndex(new THREE.BufferAttribute(indices,1));
 existing.geometry=merged;
 old.dispose();
 geo.dispose();
}

function take(plant,action){
 return feed.take(plant,action);
}

// A bracketed L-system describes the branching grammar.
// Each F is realized later, when its own quantum bytes are consumed.
function rewritePlant(){
 let word="X";
 const rules={X:"F[+B][-B][++B]A",A:"[+B]",B:"F"};
 // One production gives the main stem and four lateral flowering branches.
 let out="";
 for(const ch of word)out+=rules[ch]||ch;
 return out;
}

function curveFrom(start,azimuth,angle,length,lift=.35,droop=0){
 const horizontal=V(Math.cos(azimuth),0,Math.sin(azimuth));
 const dir=horizontal.clone().multiplyScalar(Math.sin(angle)).addScaledVector(UP,Math.cos(angle));
 const end=start.clone().addScaledVector(dir,length);
 end.y+=length*lift*.25-droop*length;
 end.y=Math.max(.30,end.y);
 const c1=start.clone().addScaledVector(UP,length*.40).addScaledVector(horizontal,length*.10);
 const c2=end.clone().addScaledVector(UP,-length*.25+droop*length*.85).addScaledVector(horizontal,-length*.18);
 return new THREE.CubicBezierCurve3(start.clone(),c1,c2,end);
}

function chooseSlot(target){
 const free=slots.filter(s=>!s.plant);
 if(!free.length)return null;
 if(target){
   return free.reduce((best,s)=>{
     const d=(s.x-target.x)**2+(s.z-target.z)**2;
     const e=(best.x-target.x)**2+(best.z-target.z)**2;
     return d<e?s:best;
   },free[0]);
 }
 // Prefer locations that have remained empty longest, with spatial variety.
 // The first seed byte chooses among available sites in createPlant.
 return free;
}

function createPlant(target=null){
 if(!feed.ensure(4))return false;
 const free=slots.filter(s=>!s.plant);
 if(!free.length)return false;

 const id=++plantSerial;
 const plant={
   id,name:"Plant #"+id,bytes:0,age:0,wilt:0,wilting:false,
   group:new THREE.Group(),stage:0,stageAt:0,phase:(id*2.39996)%TAU,
   flowers:0,branches:[]
 };

 // The seed determines the species and selects a planting site.
 const seed=take(plant,"species and planting site");
 plant.species=Math.floor(seed/256*SPECIES.length);
 plant.name=SPECIES[plant.species].name+" #"+id;
 feed.log[feed.log.length-1].plant=plant.name;

 let slot;
 if(target)slot=chooseSlot(target);
 else{
   // Initial garden uses evenly spread sites; later seeds choose among free sites.
   if(id<=8){
     const preferred=[0,5,10,15,3,8,13,18];
     const idx=(preferred[id-1]+(seed%3))%slots.length;
     slot=!slots[idx].plant?slots[idx]:free[seed%free.length];
   }else{
     // Avoid immediately reusing the most recently recycled site when possible.
     const candidates=free.filter(s=>s.last<0||simTime-s.last>2);
     const list=candidates.length?candidates:free;
     slot=list[(seed*7+id)%list.length];
   }
 }

 plant.slot=slot;
 let x=slot.x,z=slot.z;
 if(target){
   // Plant where the user tapped if there is enough room.
   const r=Math.hypot(target.x,target.z);
   const tx=r>4.9?target.x*4.9/r:target.x;
   const tz=r>4.9?target.z*4.9/r:target.z;
   if(!plants.some(p=>Math.hypot(p.group.position.x-tx,p.group.position.z-tz)<.65)){
     x=tx;z=tz;
   }
 }
 slot.plant=plant;
 plant.group.position.set(x,groundY(x,z),z);
 plant.position=plant.group.position;
 plant.groundLocal=0;

 const angleByte=take(plant,"main stem angle");
 const lengthByte=take(plant,"main stem length");
 const colorByte=take(plant,"flower color");
 plant.rotation=unit(angleByte)*TAU;
 plant.color=flowerColor(colorByte);
 plant.bloomEvents=[];
 plant.musicByte=colorByte;
 plant.leafColor=col("#0d6654").lerp(col("#278b54"),((seed%5)/4));
 const central=1-Math.hypot(x,z)/6;
 plant.height=(1.35+unit(lengthByte)*1.35)*(.65+.65*central*central);
 plant.life=65+ (seed/255)*40;
 plant.material=makeMaterial(plant);
 scene.add(plant.group);
 plants.push(plant);

 const angle=.08+unit(angleByte)*.32;
 plant.trunk=curveFrom(V(0,-.02,0),plant.rotation,angle,plant.height,.2,plant.species===3?.25:0);
 const b=new Builder();
 const stem0=col("#104e40"),stem1=col("#398f68");
 tube(b,plant.trunk,.075,.025,0,2.7,stem0,stem1,16,8);

 // Basal rosette and main-stem leaves.
 for(let k=0;k<5;k++){
   const a=plant.rotation+k*2.39996;
   leaf(b,plant,V(0,.015,0),a,.65+(k%3)*.14,.15+(k%2)*.055,.85+.15*(k%2),.15+k*.12,1.7);
 }
 for(let k=0;k<3;k++){
   const t=.25+k*.2;
   leaf(b,plant,plant.trunk.getPoint(t),plant.rotation+k*2.5+.7,.72-k*.10,.19-k*.025,1.0,t*2.7,1.5);
 }
 addMesh(plant,b);

 // Read the L-system output into a bounded sequence of growth instructions.
 const word=rewritePlant();
 let orientation=0;
 for(const ch of word){
   if(ch==="+")orientation++;
   else if(ch==="-")orientation--;
   else if(ch==="B"){plant.branches.push(orientation);orientation=0;}
 }
 // Bellflowers and orchids carry additional blossoms through a second grammar step.
 if(plant.species===2||plant.species===3)plant.branches.push(3);
 plant.stageAt=2.35;
 return true;
}

function growStage(plant){
 if(!feed.ensure(3))return false;
 const index=plant.stage;
 const b=new Builder();
 const now=plant.age;
 let curve,start=now,duration=1.8,bloomByte=0;
 let length,angle,bloomDelay;

 if(index<plant.branches.length){
   const ab=take(plant,"branch "+(index+1)+" angle");
   const lb=take(plant,"branch "+(index+1)+" length");
   bloomByte=take(plant,"branch "+(index+1)+" bloom timing");
   angle=.48+unit(ab)*.72;
   length=.65+unit(lb)*1.05;
   bloomDelay=.2+unit(bloomByte)*2.8;

   const t=.38+(index/Math.max(1,plant.branches.length-1))*.43;
   const origin=plant.trunk.getPoint(t);
   // Turn symbols from the L-system alter the branch direction.
   const turn=plant.branches[index];
   const az=plant.rotation+index*2.39996+turn*.32+unit(ab)*.55;
   curve=curveFrom(origin,az,angle,length,.5,plant.species===3?.65:.05);
   tube(b,curve,.043,.016,start,duration,col("#185f4b"),col("#459b70"),9,6);

   const leafAz=az+.95;
   leaf(b,plant,curve.getPoint(.30),az+1.15,.62,.17,.85,start+.45,1.3);
   leaf(b,plant,curve.getPoint(.58),az-1.20,.52,.14,.95,start+.85,1.3);
   if(plant.species===1||plant.species===4){
     leaf(b,plant,curve.getPoint(.78),leafAz,.38,.12,1.1,start+1.1,1.2);
   }
 }else{
   // Terminal flower: angle, length and bloom timing each consume a byte.
   const ab=take(plant,"crown angle");
   const lb=take(plant,"crown length");
   bloomByte=take(plant,"crown bloom timing");
   angle=.03+unit(ab)*.30;
   length=.22+unit(lb)*.42;
   bloomDelay=.15+unit(bloomByte)*2.2;
   const origin=plant.trunk.getPoint(1);
   curve=curveFrom(origin,plant.rotation+unit(ab)*TAU,angle,length,.3,plant.species===3?.5:0);
   tube(b,curve,.027,.015,start,1.0,col("#429c73"),col("#70bd91"),7,7);
   duration=1.0;
 }

 const end=curve.getPoint(1);
 let axis=curve.getTangent(1).normalize();
 if(plant.species===3){
   // Hanging bells open downward and outward.
   const out=V(end.x,0,end.z);
   if(out.lengthSq()<.001)out.set(1,0,0);
   out.normalize();
   axis=V(out.x*.62,-.78,out.z*.62).normalize();
 }else{
   // Keep blossoms facing upward and slightly outward so they read from above.
   const out=V(end.x,0,end.z);
   if(out.lengthSq()<.001)out.set(Math.cos(plant.rotation),0,Math.sin(plant.rotation));
   out.normalize();
   axis=axis.multiplyScalar(.45).add(V(0,.85,0)).addScaledVector(out,.38).normalize();
 }
 const terminal=index===plant.branches.length;
 const baseSize=[.53,.52,.43,.39,.48][plant.species];
 const size=baseSize*(terminal?1.18:.78+.25*(length%1));
 flower(b,plant,end,axis,size,start+duration*.72,start+duration+bloomDelay,index*.7);
 plant.bloomEvents.push({at:start+duration+bloomDelay,byte:bloomByte});
 plant.flowers++;

 // Orchids produce a smaller companion blossom on the same branch.
 if(plant.species===2&&!terminal){
   const t=.72;
   const p=curve.getPoint(t);
   const side=V(-Math.sin(plant.rotation+index),0,Math.cos(plant.rotation+index));
   const end2=p.clone().addScaledVector(side,.32).add(V(0,.12,0));
   const c2=new THREE.QuadraticBezierCurve3(p,p.clone().add(V(0,.15,0)),end2);
   tube(b,c2,.016,.009,start+1,.8,col("#429c73"),col("#70bd91"),5,5);
   flower(b,plant,end2,axis,size*.62,start+1.6,start+2.0+bloomDelay+.5,index+1.4);
   plant.flowers++;
 }

 addMesh(plant,b);
 plant.stage++;
 plant.stageAt=plant.age+.85;
 return true;
}

function removePlant(plant){
 scene.remove(plant.group);
 for(const child of plant.group.children)child.geometry.dispose();
 plant.group.clear();
 plant.material.dispose();
 plant.slot.plant=null;
 plant.slot.last=simTime;
 plants.splice(plants.indexOf(plant),1);
 recycled++;
}

function beginWilt(p){
 if(p&&!p.wilting){p.wilting=true;}
}

// ---------- Fireflies and pollen ----------
const particleCount=isMobile?180:320;
const particleGeo=new THREE.BufferGeometry();
{
 const p=new Float32Array(particleCount*3),seed=new Float32Array(particleCount);
 for(let i=0;i<particleCount;i++){
   const r=Math.sqrt(deco())*8.5,a=deco()*TAU;
   p[i*3]=Math.cos(a)*r;p[i*3+1]=.2+deco()*5.8;p[i*3+2]=Math.sin(a)*r;
   seed[i]=deco();
 }
 particleGeo.setAttribute("position",new THREE.BufferAttribute(p,3));
 particleGeo.setAttribute("aSeed",new THREE.BufferAttribute(seed,1));
}
const particles=new THREE.Points(particleGeo,new THREE.ShaderMaterial({
 transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,
 uniforms:{uTime,uPixel:{value:pixelRatio}},
 vertexShader:`
 attribute float aSeed;uniform float uTime;uniform float uPixel;
 varying float vAlpha;varying float vSeed;
 void main(){
   vec3 p=position;
   p.x+=sin(uTime*(.18+aSeed*.22)+aSeed*40.)*.45;
   p.z+=cos(uTime*(.15+aSeed*.18)+aSeed*27.)*.45;
   p.y+=sin(uTime*.35+aSeed*18.)*.32;
   vec4 mv=modelViewMatrix*vec4(p,1.);
   gl_Position=projectionMatrix*mv;
   float tw=.5+.5*sin(uTime*(1.0+aSeed*1.8)+aSeed*80.);
   vAlpha=.25+.75*tw*tw;
   vSeed=aSeed;
   gl_PointSize=clamp((aSeed>.88?115.:65.)/max(1.,-mv.z),2.,aSeed>.88?15.:9.)*uPixel;
 }`,
 fragmentShader:`
 varying float vAlpha;varying float vSeed;
 void main(){
   float d=length(gl_PointCoord-.5)*2.;
   if(d>1.)discard;
   float a=exp(-d*d*5.)*(1.-d);
   vec3 c=mix(vec3(.35,1.,.72),vec3(1.,.78,.38),step(.45,vSeed));
   c=mix(c,vec3(.85,.55,1.),step(.86,vSeed));
   gl_FragColor=vec4(c*a*vAlpha*1.5,a*vAlpha);
 }`
}));
particles.frustumCulled=false;
scene.add(particles);

// ---------- Lightweight bloom post-processing ----------
const useHalfFloat=renderer.extensions.has("EXT_color_buffer_float")||renderer.extensions.has("EXT_color_buffer_half_float");
const targetType=useHalfFloat?THREE.HalfFloatType:THREE.UnsignedByteType;
const sceneRT=new THREE.WebGLRenderTarget(1,1,{type:targetType,samples:isMobile?2:4});
const bloomA=new THREE.WebGLRenderTarget(1,1,{type:targetType,depthBuffer:false});
const bloomB=new THREE.WebGLRenderTarget(1,1,{type:targetType,depthBuffer:false});
const bloomC=new THREE.WebGLRenderTarget(1,1,{type:targetType,depthBuffer:false});
const bloomD=new THREE.WebGLRenderTarget(1,1,{type:targetType,depthBuffer:false});

const postScene=new THREE.Scene();
const postCamera=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
const postVertex=`varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}`;
function postMaterial(fragmentShader,uniforms){
 return new THREE.ShaderMaterial({vertexShader:postVertex,fragmentShader,uniforms,depthTest:false,depthWrite:false});
}
const brightMat=postMaterial(`
 varying vec2 vUv;uniform sampler2D tScene;
 void main(){
   vec3 c=texture2D(tScene,vUv).rgb;
   float l=max(c.r,max(c.g,c.b));
   float k=smoothstep(.62,1.35,l);
   gl_FragColor=vec4(c*k,1.);
 }`,{tScene:{value:sceneRT.texture}});

const blurMat=postMaterial(`
 varying vec2 vUv;uniform sampler2D tInput;uniform vec2 uStep;
 void main(){
   vec3 c=texture2D(tInput,vUv).rgb*.227027;
   c+=texture2D(tInput,vUv+uStep*1.384615).rgb*.316216;
   c+=texture2D(tInput,vUv-uStep*1.384615).rgb*.316216;
   c+=texture2D(tInput,vUv+uStep*3.230769).rgb*.070270;
   c+=texture2D(tInput,vUv-uStep*3.230769).rgb*.070270;
   gl_FragColor=vec4(c,1.);
 }`,{tInput:{value:null},uStep:{value:new THREE.Vector2()}});

const finalMat=postMaterial(`
 varying vec2 vUv;
 uniform sampler2D tScene;uniform sampler2D tBloom;uniform sampler2D tWide;
 vec3 aces(vec3 x){return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.);}
 void main(){
   vec3 c=texture2D(tScene,vUv).rgb;
   c+=texture2D(tBloom,vUv).rgb*.36+texture2D(tWide,vUv).rgb*.30;
   vec2 q=vUv-.5;
   c*=1.-dot(q,q)*.48;
   c=aces(c*1.02);
   c=mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(vec3(.0031308),c));
   float dither=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5;
   gl_FragColor=vec4(c+dither/255.,1.);
 }`,{tScene:{value:sceneRT.texture},tBloom:{value:bloomA.texture},tWide:{value:bloomC.texture}});

const quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),brightMat);
quad.frustumCulled=false;
postScene.add(quad);

function resize(){
 const w=innerWidth,h=innerHeight;
 renderer.setPixelRatio(pixelRatio);
 renderer.setSize(w,h);
 const size=renderer.getDrawingBufferSize(new THREE.Vector2());
 sceneRT.setSize(size.x,size.y);
 bloomA.setSize(Math.max(1,Math.floor(size.x/3)),Math.max(1,Math.floor(size.y/3)));
 bloomB.setSize(bloomA.width,bloomA.height);
 bloomC.setSize(Math.max(1,Math.floor(size.x/8)),Math.max(1,Math.floor(size.y/8)));
 bloomD.setSize(bloomC.width,bloomC.height);
 camera.aspect=w/h;camera.updateProjectionMatrix();
 particles.material.uniforms.uPixel.value=pixelRatio;
}
function pass(mat,target){quad.material=mat;renderer.setRenderTarget(target);renderer.render(postScene,postCamera);}
function blur(from,to,x,y){
 blurMat.uniforms.tInput.value=from.texture;
 blurMat.uniforms.uStep.value.set(x/from.width,y/from.height);
 pass(blurMat,to);
}
function render(){
 sky.position.copy(camera.position);
 renderer.setRenderTarget(sceneRT);
 renderer.render(scene,camera);
 pass(brightMat,bloomA);
 blur(bloomA,bloomB,1,0);
 blur(bloomB,bloomA,0,1);
 blur(bloomA,bloomD,2,0);
 blur(bloomD,bloomC,0,2);
 blur(bloomC,bloomD,2.2,0);
 blur(bloomD,bloomC,0,2.2);
 pass(finalMat,null);
}

// ---------- HUD ----------
let hudDirty=true;
function renderHUD(){hudDirty=true;}
function flushHUD(){
 if(!hudDirty)return;
 hudDirty=false;
 const status=$("feed-status");
 if(feed.status==="live")status.textContent="Quantum feed: live";
 else if(feed.status==="offline")status.textContent="Quantum feed: offline — local randomness";
 else status.textContent="Quantum feed: connecting…";
 $("status-dot").className="dot "+feed.status;
 $("source").textContent=feed.status==="offline"?"crypto.getRandomValues on this device":"LFDR hardware quantum RNG";
 $("counts").textContent=plants.length+" plants · "+feed.consumed.toLocaleString()+" bytes used · "+feed.queue.length+" buffered";
 const list=$("byte-log");
 const entries=feed.log.slice(-3).reverse();
 list.replaceChildren();
 if(!entries.length){
   const li=document.createElement("li");li.textContent="Waiting for the first random bytes…";list.appendChild(li);
 }
 for(const e of entries){
   const li=document.createElement("li");
   const code=document.createElement("code");
   code.textContent="0x"+e.value.toString(16).toUpperCase().padStart(2,"0");
   if(!e.quantum)code.className="local";
   const text=document.createElement("span");
   text.textContent=e.plant+" — "+e.action+(e.quantum?"":" (local)");
   li.append(code,text);list.appendChild(li);
 }
}

$("toggle-log").addEventListener("click",()=>{
 const panel=$("telemetry");
 const collapsed=panel.classList.toggle("collapsed");
 $("toggle-log").textContent=collapsed?"Show":"Hide";
 $("toggle-log").setAttribute("aria-expanded",String(!collapsed));
});
$("pause").addEventListener("click",()=>{
 paused=!paused;
 $("pause").textContent=paused?"Resume":"Pause";
 $("pause").setAttribute("aria-pressed",String(paused));
});
let lastInteraction=-10;
$("reset").addEventListener("click",()=>{farZoom.clearInertia();resetView();farZoom.update();lastInteraction=simTime;});

// ---------- Tap / click to plant ----------
const raycaster=new THREE.Raycaster();
const pointer=new THREE.Vector2();
let down=null;
let activePointers=new Set();
canvas.addEventListener("pointerdown",e=>{
 activePointers.add(e.pointerId);
 lastInteraction=simTime;
 if(activePointers.size===1)down={x:e.clientX,y:e.clientY,time:performance.now(),id:e.pointerId,moved:false};
 else if(down)down.moved=true;
});
window.addEventListener("pointermove",e=>{
 if(down&&e.pointerId===down.id&&Math.hypot(e.clientX-down.x,e.clientY-down.y)>9)down.moved=true;
});
window.addEventListener("pointerup",e=>{
 activePointers.delete(e.pointerId);
 if(!down||e.pointerId!==down.id){if(!activePointers.size)down=null;return;}
 const d=down;down=null;
 if(d.moved||performance.now()-d.time>550)return;
 const rect=canvas.getBoundingClientRect();
 pointer.set((e.clientX-rect.left)/rect.width*2-1,-(e.clientY-rect.top)/rect.height*2+1);
 raycaster.setFromCamera(pointer,camera);
 const plane=new THREE.Plane(UP,-.12);
 const hit=raycaster.ray.intersectPlane(plane,V());
 if(!hit)return;
 if(Math.hypot(hit.x,hit.z)>5.1)hit.multiplyScalar(1).set(hit.x*5.1/Math.hypot(hit.x,hit.z),.12,hit.z*5.1/Math.hypot(hit.x,hit.z));
 if(pendingTaps.length<3)pendingTaps.push(hit.clone());
 if(paused){paused=false;$("pause").textContent="Pause";$("pause").setAttribute("aria-pressed","false");}
});
window.addEventListener("pointercancel",e=>{activePointers.delete(e.pointerId);down=null;});
controls.addEventListener("start",()=>{lastInteraction=simTime;});

function oldestLiving(){
 return plants.find(p=>!p.wilting);
}

function updateGarden(dt){
 let changed=false;
 for(let i=plants.length-1;i>=0;i--){
   const p=plants[i];
   p.age+=dt;
   if(!p.wilting&&p.age>p.life)beginWilt(p);
   if(p.wilting){
     p.wilt=Math.min(1,p.wilt+dt/5.5);
     if(p.wilt>=1){removePlant(p);changed=true;continue;}
   }else if(p.stage<=p.branches.length&&p.age>=p.stageAt){
     if(growStage(p))changed=true;
   }
   if(p.bloomEvents.length&&p.age>=p.bloomEvents[0].at){
     while(p.bloomEvents.length&&p.age>=p.bloomEvents[0].at){
       const event=p.bloomEvents.shift();
       if(!p.wilting)musicBloom(event.byte,p.name);
     }
   }
   p.material.uniforms.uAge.value=p.age;
   p.material.uniforms.uWilt.value=p.wilt;
 }

 if(pendingTaps.length){
   if(plants.length>=MAX_PLANTS){
     if(!plants.some(p=>p.wilting))beginWilt(oldestLiving());
   }else if(createPlant(pendingTaps[0])){
     pendingTaps.shift();changed=true;nextPlantAt=simTime+1.5;
   }
 }else if(simTime>=nextPlantAt){
   if(plants.length<MAX_PLANTS){
     if(createPlant()){
       changed=true;
       nextPlantAt=simTime+(plantSerial<12?.55:2.4);
     }else nextPlantAt=simTime+.4;
   }else{
     // Keep renewing the garden after plants have had time to mature.
     const oldest=oldestLiving();
     if(oldest&&oldest.age>55&&!plants.some(p=>p.wilting))beginWilt(oldest);
     nextPlantAt=simTime+2.6;
   }
 }
 if(changed)hudDirty=true;
 for(let i=0;i<MAX_GLOW;i++){
   const p=plants[i];
   if(p){
     const strength=smooth(2,7,p.age)*(1-p.wilt);
     plantGlows[i].set(p.position.x,p.position.z,strength,0);
     plantGlowColors[i].set(p.color.r,p.color.g,p.color.b);
   }else plantGlows[i].set(0,0,0,0);
 }
}

// ---------- Loop ----------
let last=performance.now(),hudAt=0,perfTime=0,perfFrames=0,fps=60;
let autoRotate=true;
function frame(now){
 const raw=Math.max(0,(now-last)/1000);
 last=now;
 const dt=Math.min(raw,1.0);
 if(!paused){
   simTime+=dt;
   uTime.value=simTime;
   updateGarden(dt);
   if(autoRotate&&simTime-lastInteraction>8){
     // Very slow cinematic drift; OrbitControls remains fully interactive.
     const a=dt*.018;
     const offset=camera.position.clone().sub(controls.target);
     offset.applyAxisAngle(UP,a);
     camera.position.copy(controls.target).add(offset);
   }
 }
 controls.update();
 const viewDistance=farZoom.update();
 // distant LOD: retain the main garden while reducing the finest grass
 grass.count=viewDistance>180?Math.floor(grassCount*.35):viewDistance>90?Math.floor(grassCount*.65):grassCount;
  distantHills.forEach(h=>h.visible=viewDistance<100);
 render();
 if(now-hudAt>180){flushHUD();hudAt=now;}
 if(raw>0&&raw<.5){
   perfTime+=raw;perfFrames++;
   if(perfTime>3){
     fps=perfFrames/perfTime;
     if(fps<45&&pixelRatio>minPixelRatio){
       pixelRatio=Math.max(minPixelRatio,pixelRatio-.25);
       resize();
     }
     perfTime=0;perfFrames=0;
   }
 }
}
addEventListener("resize",resize);
resize();

window.__quantumGarden={
 get state(){
   return {
     plants:plants.length,totalPlanted:plantSerial,recycled,
     flowers:plants.reduce((n,p)=>n+p.flowers,0),
     consumed:feed.consumed,quantumConsumed:feed.quantumConsumed,
     localConsumed:feed.localConsumed,buffered:feed.queue.length,
     batches:feed.batches,status:feed.status,fps:Math.round(fps),
     geometries:renderer.info.memory.geometries,
     textures:renderer.info.memory.textures,
     triangles:plants.reduce((n,p)=>n+p.group.children.reduce((m,c)=>m+c.geometry.index.count/3,0),0),
     camera:camera.position.toArray(),time:simTime
   };
 },
 log:()=>feed.log.slice(),
 audio:()=>gardenAudio.state,
 // Used for bounded lifecycle verification; advances the same simulation.
 advance:(seconds)=>{const steps=Math.ceil(seconds/.1);for(let i=0;i<steps;i++){simTime+=.1;uTime.value=simTime;updateGarden(.1);}hudDirty=true;flushHUD();render();}
};

renderer.setAnimationLoop(frame);
document.addEventListener("visibilitychange",()=>{
 if(document.hidden)renderer.setAnimationLoop(null);
 else{
   last=performance.now();
   renderer.setAnimationLoop(frame);
   if(Date.now()-feed.lastFetch>15000)feed.fetchBatch();
 }
});
feed.start();
