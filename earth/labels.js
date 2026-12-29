import * as THREE from "three";
import { createLegend, injectMapStyles } from "./legend.js";

const DEG=Math.PI/180;
const KEY="earth.bordersLabels";
const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t);};
const BASE=new URL("./data/",import.meta.url);
let instance=null;

export function initEarthLabels(existing) {
 if(instance)return instance;
 let disposed=false,cleanup=null,timer=null;
 const start=E=>{
  if(disposed||cleanup)return;
  window.removeEventListener("earth:ready",ready);
  clearInterval(timer);
  cleanup=mount(E);
 };
 const find=()=>window.EARTH?.globe&&window.EARTH?.camera?window.EARTH:null;
 const ready=e=>start(e.detail||find());
 if(existing?.globe||find())start(existing?.globe?existing:find());
 else {
  window.addEventListener("earth:ready",ready);
  timer=setInterval(()=>{const e=find();if(e)start(e);},150);
 }
 instance={dispose(){
  disposed=true;clearInterval(timer);window.removeEventListener("earth:ready",ready);
  cleanup?.dispose();instance=null;
 }};
 return instance;
}

function decode(buffer) {
 const b=new Uint8Array(buffer);
 if(String.fromCharCode(...b.subarray(0,4))!=="NEB1")throw new Error("Invalid border data");
 let o=4;
 const v=()=>{let n=0,m=1,c;do{c=b[o++];n+=(c&127)*m;m*=128;}while(c&128);return n;};
 const s=()=>{const n=v();return n%2?-(n+1)/2:n/2;};
 const tiles=[];
 const count=v();
 for(let t=0;t<count;t++){
  const tx=v(),ty=v(),lines=v(),segments=[];
  for(let l=0;l<lines;l++){
   const n=v();let x=0,y=0,prev=null;
   for(let i=0;i<n;i++){
    x+=s();y+=s();
    const p=[x/65535*360-180,y/65535*180-90];
    if(prev){
     const parts=Math.max(1,Math.ceil(Math.hypot((p[0]-prev[0])*Math.cos(p[1]*DEG),p[1]-prev[1])/1.5));
     let a=prev;
     for(let j=1;j<=parts;j++){
      const q=j===parts?p:[prev[0]+(p[0]-prev[0])*j/parts,prev[1]+(p[1]-prev[1])*j/parts];
      segments.push(a[0],a[1],q[0],q[1]);a=q;
     }
    }
    prev=p;
   }
  }
  tiles.push({tx,ty,segments:new Float32Array(segments)});
 }
 return tiles;
}

function mount(E) {
 const {scene,camera,globe,renderer}=E;
 const R=E.R||1;
 const toVec=E.latLonToVec3||((lat,lon,r,out=new THREE.Vector3())=>out.set(
  r*Math.cos(lat*DEG)*Math.cos(lon*DEG),r*Math.sin(lat*DEG),-r*Math.cos(lat*DEG)*Math.sin(lon*DEG)));
 injectMapStyles();
 let enabled=true;
 try{enabled=localStorage.getItem(KEY)!=="0";}catch{}
 const group=new THREE.Group();group.name="earth-borders-and-labels";globe.add(group);
 const overlay=document.createElement("div");overlay.id="earth-place-labels";overlay.setAttribute("aria-hidden","true");
 document.body.appendChild(overlay);
 const sets={},places={countries:[],states:[],cities:[],minor:[]};
 const loading=new Map(),loaded=new Set(),failed=new Map();
 const controller=new AbortController();
 let disposed=false,lastUI=0;
 let ui=[];
 const viewport={value:new THREE.Vector2(innerWidth,innerHeight)};
 const center=new THREE.Vector3(),camLocal=new THREE.Vector3(),camDir=new THREE.Vector3();
 const world=new THREE.Vector3(),ndc=new THREE.Vector3(),normal=new THREE.Vector3(),toCam=new THREE.Vector3();
 const viewProjection=new THREE.Matrix4(),frustum=new THREE.Frustum();

 async function fetchData(name,binary=false) {
  const res=await fetch(new URL(name,BASE),{signal:controller.signal});
  if(!res.ok)throw new Error("Map data "+name+": "+res.status);
  return binary?res.arrayBuffer():res.json();
 }

 function material(opacity,width) {
  return new THREE.ShaderMaterial({
   uniforms:{uViewport:viewport,uOpacity:{value:opacity},uWidth:{value:width},uCenter:{value:center},uCam:{value:new THREE.Vector3()}},
   transparent:true,depthWrite:false,depthTest:false,side:THREE.DoubleSide,
   vertexShader:
    "attribute vec3 aStart;attribute vec3 aEnd;uniform vec2 uViewport;uniform float uWidth;uniform vec3 uCenter;"+
    "varying float vSide;varying float vFacing;varying float vHalf;"+
    "void main(){vec3 p=mix(aStart,aEnd,position.x);vec3 q=mix(aEnd,aStart,position.x);"+
    "vec4 w=modelMatrix*vec4(p,1.0);vec4 a=projectionMatrix*viewMatrix*w;"+
    "vec4 b=projectionMatrix*modelViewMatrix*vec4(q,1.0);"+
    "vec2 d=(b.xy/max(b.w,0.000001)-a.xy/max(a.w,0.000001))*uViewport;"+
    "if(position.x>0.5)d=-d;d=length(d)>0.00001?normalize(d):vec2(1.0,0.0);"+
    "vHalf=uWidth*0.5+1.0;a.xy+=vec2(-d.y,d.x)*position.y*vHalf*2.0/uViewport*a.w;"+
    "vSide=position.y*vHalf;vFacing=dot(normalize(w.xyz-uCenter),normalize(cameraPosition-w.xyz));"+
    "gl_Position=a;if(a.w<=0.0||b.w<=0.0)gl_Position=vec4(2.0,2.0,2.0,1.0);}",
   fragmentShader:
    "uniform float uOpacity,uWidth;varying float vSide;varying float vFacing;varying float vHalf;"+
    "void main(){if(vFacing<=0.0)discard;float aa=1.0;"+
    "float a=(1.0-smoothstep(uWidth*0.5-aa*0.5,uWidth*0.5+aa*0.5,abs(vSide)))*uOpacity*smoothstep(0.0,0.06,vFacing);"+
    "if(a<0.002)discard;gl_FragColor=vec4(1.0,1.0,1.0,a);}"
  });
 }

 function buildBorders(name,tiles,opacity,width) {
  const mat=material(opacity,width),g=new THREE.Group();g.name="earth-"+name;group.add(g);
  const meshes=[];
  for(const tile of tiles){
   const n=tile.segments.length/4;if(!n)continue;
   const a=new Float32Array(n*3),b=new Float32Array(n*3),v=new THREE.Vector3();
   const sum=new THREE.Vector3();
   for(let i=0;i<n;i++){
    const k=i*4,s=tile.segments;
    toVec(s[k+1],s[k],R,v).toArray(a,i*3);sum.add(v);
    toVec(s[k+3],s[k+2],R,v).toArray(b,i*3);
   }
   const geo=new THREE.InstancedBufferGeometry();
   geo.setAttribute("position",new THREE.Float32BufferAttribute([0,-1,0,0,1,0,1,-1,0,1,1,0],3));
   geo.setIndex([0,2,1,1,2,3]);
   geo.setAttribute("aStart",new THREE.InstancedBufferAttribute(a,3));
   geo.setAttribute("aEnd",new THREE.InstancedBufferAttribute(b,3));
   geo.instanceCount=n;
   const mid=toVec(tile.ty*30-90+15,tile.tx*30-180+15,R,new THREE.Vector3());
   let radius=0;
   for(let i=0;i<n;i++){
    radius=Math.max(radius,v.fromArray(a,i*3).distanceTo(mid),v.fromArray(b,i*3).distanceTo(mid));
   }
   const sphere=new THREE.Sphere(mid,radius*R+0.05*R);
   // Store local bounding spheres; the sphere below is transformed each frame.
   const mesh=new THREE.Mesh(geo,mat);mesh.frustumCulled=false;mesh.renderOrder=3;
   mesh.raycast=()=>{};
   g.add(mesh);meshes.push({mesh,sphere,segments:tile.segments,terrain:false});
  }
  sets[name]={group:g,mat,meshes,opacity};
 }

 function makePlaces(rows,type) {
  return rows.map(row=>{
   const [name,lon,lat,rank]=row;
   const minor=type==="city"&&rank>4;
   return {name,lon,lat,rank,type,minor,extent:row[4]||0,dir:toVec(lat,lon,1,new THREE.Vector3()),width:0,height:18};
  });
 }
 function load(name,fn) {
  if(loaded.has(name)||loading.has(name)||disposed)return;
  if((failed.get(name)||0)>performance.now())return;
  const p=fn().then(()=>{loaded.add(name);failed.delete(name);}).catch(err=>{
   if(!disposed){failed.set(name,performance.now()+15000);console.warn("Earth map:",err.message);}
  }).finally(()=>loading.delete(name));
  loading.set(name,p);
 }
 function ensure(z) {
  load("base",async()=>{
   const [b,c]=await Promise.all([fetchData("countries-far.bin",true),fetchData("places-countries.json")]);
   if(disposed)return;
   buildBorders("far",decode(b),.55,1.15);
   places.countries=makePlaces(c,"country");
  });
  if(z<2.5||loaded.has("detail"))load("detail",async()=>{
   const [b,c]=await Promise.all([fetchData("countries.bin",true),fetchData("places-detail.json")]);
   if(disposed)return;
   buildBorders("detail",decode(b),.55,1.15);
   places.states=makePlaces(c.states,"state");places.cities=makePlaces(c.cities,"city");
  });
  if(z<1.8||loaded.has("states"))load("states",async()=>{
   const b=await fetchData("states.bin",true);
   if(!disposed)buildBorders("states",decode(b),.34,1);
  });
  if(z<.45||loaded.has("minor"))load("minor",async()=>{
   const c=await fetchData("places-cities.json");
   if(!disposed)places.minor=makePlaces(c,"city");
  });
 }

 const legend=createLegend(E,{enabled,onToggle:setEnabled});
 function setEnabled(value) {
  enabled=!!value;
  try{localStorage.setItem(KEY,enabled?"1":"0");}catch{}
  legend.sync(enabled);
  group.visible=enabled;overlay.hidden=!enabled;
  if(!enabled)hideAll();
  update();
 }
 const pool=[],active=new Map();
 const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d");
 function measure(p,mobile) {
  const font=getComputedStyle(document.body).fontFamily||"sans-serif";
  let size=12,weight=550,spacing=0,text=p.name;
  if(p.type==="country"){size=mobile?12:12.5;weight=650;spacing=mobile?.65:.9;text=text.toUpperCase();}
  else if(p.type==="state"){size=mobile?11.5:12;weight=600;spacing=.25;}
  else if(p.minor){size=11.5;weight=450;}
  const key=(mobile?"m":"d");
  if(p.measureKey!==key){
   ctx.font=weight+" "+size+"px "+font;
   p.width=Math.ceil(ctx.measureText(text).width+spacing*text.length+(p.type==="city"?10:0)+6);
   p.measureKey=key;
  }
 }

 function hideAll(){
  for(const el of active.values()){el.style.display="none";pool.push(el);}
  active.clear();
 }
 function rect(a){return [a.left,a.top,a.right,a.bottom];}
 function intersects(a,b,pad=3){
  return a[0]<b[2]+pad&&a[2]>b[0]-pad&&a[1]<b[3]+pad&&a[3]>b[1]-pad;
 }
 function collectUI(now,force=false) {
  if(!force&&now-lastUI<300)return;
  lastUI=now;ui=[];
  const selector=".site-tabs,.title-block,.top-actions,.filter-bar:not([hidden]),.side-controls>button,.layers-btn,.ticker,.card,#earth-legend,#layers-panel,#country-picker,#info,#country-empty,#weather-status";
  for(const el of document.querySelectorAll(selector)){
   if(el.closest("#layers-panel")&&el.id!=="layers-panel")continue;
   const r=el.getBoundingClientRect();
   if(r.width<2||r.height<2)continue;
   const cs=getComputedStyle(el);
   if(cs.display==="none"||cs.visibility==="hidden"||Number(cs.opacity)===0)continue;
   ui.push(rect(r));
  }
  legend.sync(enabled);
 }

 const transformed=new THREE.Sphere();
 function update() {
  if(disposed||document.hidden)return;
  const now=performance.now();
  group.visible=enabled;overlay.hidden=!enabled;
  if(!enabled)return;
  globe.updateMatrixWorld();camera.updateMatrixWorld();
  globe.getWorldPosition(center);
  camLocal.copy(camera.position);globe.worldToLocal(camLocal);
  const distance=Math.max(1.0001,camLocal.length()/R),alt=distance-1;
  camDir.copy(camLocal).normalize();
  const W=window.innerWidth,H=window.innerHeight,mobile=W<720;
  viewport.value.set(W,H);
  // Normalize portrait and landscape views to a comparable geographic scale.
  const aspect=W/H;
  const fov=Math.tan((camera.fov||38)*DEG/2)/Math.tan(19*DEG);
  const z=alt*fov*(aspect<1?Math.pow(Math.max(.3,aspect),.55):1);
  ensure(z);

  viewProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
  frustum.setFromProjectionMatrix(viewProjection);
  const stateAlpha=1-smooth(.95,1.4,z);
  const useDetail=!!sets.detail&&z<2.2;
  for(const [name,set] of Object.entries(sets)){
   let alpha=1;
   if(name==="far")alpha=useDetail?0:1;
   if(name==="detail")alpha=useDetail?1:0;
   if(name==="states")alpha=stateAlpha;
   set.group.visible=alpha>.005;
   set.mat.uniforms.uOpacity.value=set.opacity*alpha;
   if(!set.group.visible)continue;
   for(const m of set.meshes){
    transformed.copy(m.sphere).applyMatrix4(globe.matrixWorld);
    m.mesh.visible=frustum.intersectsSphere(transformed);
    if(m.mesh.visible){
     // Cull entire tiles behind the horizon.
     const midpoint=m.sphere.center;
     const horizon=Math.acos(clamp(1/distance,-1,1));
     const angle=Math.acos(clamp(camDir.dot(midpoint)/R,-1,1));
     const extent=2*Math.asin(clamp(m.sphere.radius/(2*R),0,1));
     if(angle-extent>horizon+.02)m.mesh.visible=false;
    }
   }
  }
  collectUI(now);

  const countryAlpha=smooth(.18,.32,z);
  const stateLabelAlpha=1-smooth(.95,1.3,z);
  const cityAlpha=1-smooth(.38,.53,z);
  const minorAlpha=1-smooth(.18,.26,z);
  const pxPerDegree=H/(2*Math.tan((camera.fov||38)*DEG/2)*Math.max(.001,alt))*DEG;
  const candidates=[];
  const add=(list,alpha,maxRank=99)=>{
   if(alpha<=.02)return;
   
  const px=pxPerDegree;
  for(const p of list){
    if(p.type==="country"&&p.extent*px<(mobile?13:16))continue;
    if(p.rank<=maxRank&&p.dir.dot(camDir)>=1/distance){candidates.push(p);p.alpha=alpha;}
   }
  };
  // Prioritize the category that matches the current zoom level.
  if(z>1.3){
   add(places.countries,countryAlpha);
   add(places.states,stateLabelAlpha,4);
  }else if(z>.53){
   add(places.states,stateLabelAlpha,z>.75?4:99);
   add(places.countries,countryAlpha);
  }else if(z>.26){
   add(places.cities,cityAlpha);
   add(places.states,stateLabelAlpha);
   add(places.countries,countryAlpha);
  }else{
   add(places.cities,cityAlpha,4);
   const maxRank=z<.06?10:z<.11?8:z<.17?7:6;
   add(places.minor,minorAlpha,maxRank);
   add(places.states,stateLabelAlpha);
   add(places.countries,countryAlpha);
  }

  const quality=E.quality||0;
  const cap=Math.max(16,Math.round((mobile?30:60)*[1,.85,.7,.55][quality||0]));
  const obstacles=ui.slice();
  // Keep interactive news and layer markers readable.
  let clusters=E.clusters;
  if(typeof clusters==="function")clusters=clusters();
  if(Array.isArray(clusters)){
   for(const c of clusters){
    if(!Number.isFinite(c.lat)||!Number.isFinite(c.lon))continue;
    const rad=E.surfaceRadius?E.surfaceRadius(c.lat,c.lon)*R:R;
    toVec(c.lat,c.lon,rad,world);globe.localToWorld(world);
    normal.copy(world).sub(center);toCam.copy(camera.position).sub(world);
    if(normal.dot(toCam)<=0)continue;
    ndc.copy(world).project(camera);
    if(ndc.z < -1||ndc.z>1||Math.abs(ndc.x)>1.1||Math.abs(ndc.y)>1.1)continue;
    const x=(ndc.x*.5+.5)*W,y=(-ndc.y*.5+.5)*H;
    const count=c.items?.length||c.count||1;
    const r=count>1?Math.max(10,(c.size||32)*.39):5;
    obstacles.push([x-r,y-r,x+r,y+r]);
   }
  }

  const placed=[],selected=new Set();
  let checked=0;
  const horizonCos=1/distance;
  for(const p of candidates){
   if(placed.length>=cap||checked>=650)break;
   if(p.dir.dot(camDir)<horizonCos)continue;
   world.copy(p.dir).multiplyScalar(R);
   if(alt<.16&&E.surfaceRadius)world.multiplyScalar(E.surfaceRadius(p.lat,p.lon));
   globe.localToWorld(world);
   normal.copy(world).sub(center);toCam.copy(camera.position).sub(world);
   const facing=normal.normalize().dot(toCam.normalize());
   if(facing<(p.type==="country"?.16:.06))continue;
   ndc.copy(world).project(camera);
   if(ndc.z < -1||ndc.z>1||ndc.x < -1||ndc.x>1||ndc.y < -1||ndc.y>1)continue;
   checked++;
   const x=(ndc.x*.5+.5)*W,y=(-ndc.y*.5+.5)*H;
   measure(p,mobile);
   const w=p.width,h=p.height;
   let chosen=null;
   // Cities stay anchored to their dot; area names can shift slightly to avoid markers.
   let offsets;
   if(p.type==="city") {
    offsets=[[-3,-h/2],[-w+3,-h/2],[-w/2,-h-18],[-w/2,18],[18,-h/2],[-w-18,-h/2]];
   }else{
    offsets=[[-w/2,-h/2],[-w/2,-h-9],[-w/2,9],[-w*.25,-h/2],[-w*.75,-h/2],[-w/2,-h-20],[-w/2,20]];
    if(p.type==="country"&&p.extent*pxPerDegree>w)offsets.push([-w-8,-h/2],[8,-h/2]);
   }
   for(const [ox,oy] of offsets){
    const box=[x+ox,y+oy,x+ox+w,y+oy+h];
    if(box[0]<5||box[1]<5||box[2]>W-5||box[3]>H-5)continue;
    let hit=false;
    for(let i=0;i<placed.length;i++)if(intersects(box,placed[i],4)){hit=true;break;}
    if(!hit)for(let i=0;i<obstacles.length;i++)if(intersects(box,obstacles[i],2)){hit=true;break;}
    if(!hit){chosen=box;break;}
   }
   if(!chosen)continue;
   // Reserve this label's screen area for the remaining candidates.
   placed.push(chosen);selected.add(p);
   let el=active.get(p);
   if(!el){
    el=pool.pop();
    if(!el){el=document.createElement("span");overlay.appendChild(el);}
    el.className="earth-place "+p.type+(p.minor?" minor":"");
    if(p.type==="city"){
     el.textContent=p.name;
    }else el.textContent=p.name;
    el.style.display="block";
    el.dataset.type=p.type;
    active.set(p,el);
   }
   el.style.width=w+"px";
   const leftCity=p.type==="city"&&chosen[0]+w<=x+4;
   el.classList.toggle("left",leftCity);
   el.style.textAlign=p.type==="city"?(leftCity?"right":"left"):"center";
   el.style.transform="translate3d("+chosen[0].toFixed(1)+"px,"+chosen[1].toFixed(1)+"px,0)";
   el.style.opacity=String(Math.round(p.alpha*smooth(.06,.18,facing)*100)/100);
  }
  for(const [p,el] of active){
   if(!selected.has(p)){el.style.display="none";active.delete(p);pool.push(el);}
  }
 }

 // Run immediately before the globe renders so labels and imagery use the same camera.
 const originalRender=renderer.render;
 function syncedRender(s,c) {
  if(!disposed&&s===scene&&c===camera)update();
  return originalRender.apply(this,arguments);
 }
 renderer.render=syncedRender;
 const resize=()=>{lastUI=0;};
 window.addEventListener("resize",resize);
 const storage=e=>{if(e.key===KEY)setEnabled(e.newValue!=="0");};
 window.addEventListener("storage",storage);
 function exposure(){return {enabled,loaded:[...loaded],labels:[...active.keys()].map(p=>({name:p.name,type:p.type,lat:p.lat,lon:p.lon,rank:p.rank})),group};}
 window.__earthLabels={info:exposure,setEnabled};
 update();
 return {dispose(){
  disposed=true;controller.abort();
  if(renderer.render===syncedRender)renderer.render=originalRender;
  window.removeEventListener("resize",resize);window.removeEventListener("storage",storage);
  scene.remove(group);globe.remove(group);
  const mats=new Set();
  group.traverse(o=>{if(o.geometry)o.geometry.dispose();if(o.material)mats.add(o.material);});
  for(const m of mats)m.dispose();
  overlay.remove();legend.dispose();delete window.__earthLabels;
 }};
}

export default initEarthLabels;
