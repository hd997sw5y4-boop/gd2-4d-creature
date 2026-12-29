import * as THREE from "three";
import { createClusterLayer } from "./cluster.js";
import { createWebcamVideo } from "./webcam-video.js";

const D=Math.PI/180;
const DEFS=[
 {id:"news",name:"News",desc:"Live global headlines",color:"#ffb547",on:true},
 {id:"weather",name:"Weather",desc:"Satellite clouds and rain",color:"#b7c9e8",on:false},
 {id:"earthquakes",name:"Earthquakes",desc:"USGS · past 24 hours",color:"#ffcf5a",refresh:120},
 {id:"flights",name:"Live flights",desc:"OpenSky Network",color:"#8ce7ff",refresh:300},
 {id:"wildfires",name:"Wildfires",desc:"NASA EONET",color:"#ff8a32",refresh:600},
 {id:"iss",name:"ISS",desc:"Where the ISS at · ISS orbit",color:"#e8f7ff",refresh:30},
 {id:"disasters",name:"Storms & disasters",desc:"NASA EONET · GDACS",color:"#d6a5ff",refresh:600},
 {id:"ships",name:"Ships",desc:"Digitraffic · Baltic Sea region",color:"#42e0c5",refresh:120},
 {id:"air",name:"Air quality",desc:"Open-Meteo · major cities",color:"#a6e86b",refresh:1800},
 {id:"wind",name:"Wind",desc:"Open-Meteo · surface wind",color:"#b9dcff",refresh:1800},
 {id:"aurora",name:"Aurora",desc:"NOAA SWPC forecast",color:"#4dffac",refresh:600},
 {id:"satellites",name:"Satellites",desc:"CelesTrak · Starlink in gold",color:"#c4b5fd",refresh:7200},
 {id:"webcams",name:"Webcams",desc:"US: California, Washington, Iowa, Texas & Kentucky · Finland & Singapore",color:"#ff9ed8",refresh:180},
];

const seenDefinitions=new Set();
for(let i=0;i<DEFS.length;) {
 const key=DEFS[i].name.toLowerCase();
 if(seenDefinitions.has(DEFS[i].id)||seenDefinitions.has(key)){DEFS.splice(i,1);continue;}
 seenDefinitions.add(DEFS[i].id);seenDefinitions.add(key);i++;
}
const SHAPE={glow:0,ring:1,plane:2,fire:3,ship:4,storm:5,volcano:6,wave:7,diamond:8,iss:9,star:10,camera:11,liveCamera:12};

function gmst(ms) {
 const jd=ms/86400000+2440587.5;
 return ((280.46061837+360.98564736629*(jd-2451545.0))%360)*D;
}
function inertial(rec,ms) {
 const [,epoch,inc,raan,e,argp,ma,mm]=rec;
 const mu=398600.4418, re=6378.137, J2=0.00108262668;
 const n=mm*2*Math.PI/86400;
 const a=Math.cbrt(mu/(n*n));
 const i=inc*D, ci=Math.cos(i);
 const p=a*(1-e*e);
 const dt=(ms-epoch)/1000;
 const f=1.5*n*J2*Math.pow(re/p,2);
 const O=raan*D-f*ci*dt;
 const w=argp*D+f*0.5*(5*ci*ci-1)*dt;
 const M=(ma*D+n*dt)%(2*Math.PI);
 let E=M;
 for(let k=0;k<5;k++)E-=(E-e*Math.sin(E)-M)/(1-e*Math.cos(E));
 const x=a*(Math.cos(E)-e),y=a*Math.sqrt(1-e*e)*Math.sin(E);
 const cO=Math.cos(O),sO=Math.sin(O),cw=Math.cos(w),sw=Math.sin(w),si=Math.sin(i);
 return [
  (cO*cw-sO*sw*ci)*x+(-cO*sw-sO*cw*ci)*y,
  (sO*cw+cO*sw*ci)*x+(-sO*sw+cO*cw*ci)*y,
  si*sw*x+si*cw*y
 ];
}
function geodetic(v,ms) {
 const r=Math.hypot(v[0],v[1],v[2]);
 let lon=(Math.atan2(v[1],v[0])-gmst(ms))/D;
 lon=((lon+540)%360)-180;
 return [Math.asin(Math.max(-1,Math.min(1,v[2]/r)))/D,lon,r-6378.137];
}
function safeUrl(u) {
 try {const x=new URL(u);return x.protocol==="https:"||x.protocol==="http:"?x.href:null;}catch{return null;}
}

export function createLayers(ctx) {
 const {scene,camera,renderer,isPhone,latLonToVec3,view}=ctx;
 const state=new Map();
 const button=document.createElement("button");
 button.id="btn-layers";button.type="button";button.className="layers-btn";
 button.setAttribute("aria-expanded","false");button.setAttribute("aria-controls","layers-panel");
 button.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5M3 16l9 5 9-5"/></svg><span>Menu</span><b id="layers-count" hidden></b>';
 document.body.appendChild(button);

 const panel=document.createElement("section");
 panel.id="layers-panel";panel.className="layers-panel";panel.hidden=true;
 panel.setAttribute("role","dialog");panel.setAttribute("aria-label","Globe layers");
 panel.innerHTML='<div class="layers-head"><div><h2>Explore Earth</h2><p>News filters and live layers</p></div><button type="button" id="layers-close" class="icon-btn" aria-label="Close menu">×</button></div><div class="layers-list"></div><div class="layers-foot"><span></span><button type="button" id="layers-reset">Reset layers</button></div>';
 document.body.appendChild(panel);

 const card=document.createElement("article");
 card.id="layer-card";card.className="card layer-card";card.hidden=true;
 card.setAttribute("aria-live","polite");
 card.innerHTML='<button class="card-close" type="button" aria-label="Close">×</button><div class="card-meta"><span class="card-cat layer-kind"></span><span class="layer-time"></span></div><h2></h2><img class="layer-image" alt="" hidden><p class="layer-sub"></p><p class="layer-detail"></p><a class="card-link" target="_blank" rel="noopener noreferrer" hidden>More information ↗</a>';
 document.body.appendChild(card);
 card.querySelector("button").addEventListener("click",()=>{card.hidden=true;stopCameraIfClosed();});
 const image=card.querySelector("img");
 let activeCamera=null,cameraToken=0;
 const cameraStatus=document.createElement("p");cameraStatus.className="layer-sub";cameraStatus.hidden=true;
 image.insertAdjacentElement("afterend",cameraStatus);
 const cameraChoices=document.createElement("div");cameraChoices.className="camera-choices";cameraChoices.hidden=true;
 card.querySelector(".layer-detail").insertAdjacentElement("afterend",cameraChoices);
 image.addEventListener("error",()=>{
  image.hidden=true;
  if(activeCamera&&!webcamVideo.active)cameraStatus.textContent="Source: "+(card.dataset.source||"Public camera")+" · Image temporarily unavailable; retrying automatically";
 });
 const webcamVideo=createWebcamVideo(image,{
  onFallback:()=>{
   if(!activeCamera||card.hidden)return;
   if(image.getAttribute("src")&&image.complete&&image.naturalWidth)image.hidden=false;
   activeCamera.at=0;
   cameraStatus.textContent="Source: "+(card.dataset.source||"Public camera")+" · Auto-refreshes every 30 seconds";
   refreshCamera();
  },
  onVisibility:resume=>{if(activeCamera&&!card.hidden&&!document.hidden)resume();}
 });
 function stopCameraIfClosed(){if(card.hidden){activeCamera=null;webcamVideo.clear();}}
 new MutationObserver(stopCameraIfClosed).observe(card,{attributes:true,attributeFilter:["hidden"]});
 function refreshCamera() {
  if(card.hidden||!activeCamera||document.hidden||webcamVideo.active)return;
  const cam=activeCamera;
  if(Date.now()-cam.at<30000)return;
  cam.at=Date.now();
  if(cam.item?.country===undefined && cam.item?.source==="Singapore LTA") {
   // Singapore supplies a changing image URL; use the refreshed layer metadata.
   const next=state.get("webcams")?.items.find(x=>x.title===cam.item.title);
   if(next)cam.img=next.image;
  }
  const next=new Image();
  next.onload=()=>{
   if(activeCamera!==cam||card.hidden||document.hidden||webcamVideo.active)return;
   image.src=next.src;image.hidden=false;
   cameraStatus.textContent="Source: "+card.dataset.source+" · Checked "+new Date().toLocaleTimeString([], {hour:"2-digit",minute:"2-digit",second:"2-digit"})+" · Auto-refreshes every 30 seconds";
  };
  next.onerror=()=>{
   if(activeCamera!==cam||card.hidden||webcamVideo.active)return;
   cameraStatus.textContent="Source: "+card.dataset.source+" · Refresh unavailable; retrying automatically";
  };
  next.src=cam.img+(cam.img.includes("?")?"&":"?")+"t="+Date.now();
 }
 const cameraTimer=setInterval(refreshCamera,5000);
 window.addEventListener("pagehide",()=>{activeCamera=null;webcamVideo.clear();clearInterval(cameraTimer);},{once:true});

 const common={uTime:{value:0},uPixelRatio:{value:renderer.getPixelRatio()},uAlt:{value:2},uCamera:{value:new THREE.Vector3()}};

 function makeMaterial() {
  return new THREE.ShaderMaterial({
   uniforms:{...common},transparent:true,depthWrite:false,depthTest:false,blending:THREE.CustomBlending,blendSrc:THREE.OneFactor,blendDst:THREE.OneMinusSrcAlphaFactor,blendSrcAlpha:THREE.OneFactor,blendDstAlpha:THREE.OneMinusSrcAlphaFactor,
   vertexShader:[
    "attribute vec3 aColor; attribute float aSize; attribute float aShape; attribute float aPhase; attribute float aClustered;",
    "uniform float uTime,uPixelRatio,uAlt; uniform vec3 uCamera;",
    "varying vec3 vColor; varying float vShape; varying float vPhase; varying float vVisible;",
    "void main(){",
    " vec3 local=position;",
    " float orbital=length(position)-1.0;",
    " if(orbital>0.01){local=normalize(position)*(1.0+min(orbital,max(uAlt*0.45,0.0004)));}",
    " vec3 world=(modelMatrix*vec4(local,1.0)).xyz;",
    " vec3 ray=world-uCamera; float t=clamp(-dot(uCamera,ray)/dot(ray,ray),0.0,1.0);",
    " vVisible=orbital>0.01 ? (length(uCamera+ray*t)<0.998?0.0:1.0) : (dot(world,uCamera-world)>0.0?1.0:0.0);",
    " vec3 p=local;",
    " vColor=aColor;vShape=aShape;vPhase=aPhase;",
    " vec4 mv=modelViewMatrix*vec4(p,1.0);",
    " gl_Position=projectionMatrix*mv;",
    " gl_PointSize=max(aSize,aSize>0.0?5.0:0.0)*uPixelRatio;",
    " if(gl_Position.w<=0.0||abs(gl_Position.x)>gl_Position.w*1.15||abs(gl_Position.y)>gl_Position.w*1.15||aClustered>0.5)vVisible=0.0;",
    " if(vVisible<0.5){gl_Position=vec4(2.0,2.0,2.0,1.0);gl_PointSize=0.0;}",
    "}"
   ].join("\n"),
   fragmentShader:[
    "uniform float uTime; varying vec3 vColor; varying float vShape; varying float vPhase; varying float vVisible;",
    "float seg(vec2 p,vec2 a,vec2 b){vec2 pa=p-a,ba=b-a;float h=clamp(dot(pa,ba)/dot(ba,ba),0.0,1.0);return length(pa-ba*h);}",
    "float aaStep(float a,float b,float x){float mid=(a+b)*0.5;float w=max(abs(b-a)*0.5,fwidth(x)*0.75);if(a<=b)return smoothstep(mid-w,mid+w,x);return 1.0-smoothstep(mid-w,mid+w,x);}",
    "void main(){",
    " if(vVisible<0.5)discard;",
    " vec2 p=(gl_PointCoord-0.5)*2.0;p.y=-p.y;",
    " float d=length(p);if(d>1.0)discard;",
    " float a=0.0;int s=int(vShape+0.5);",
    " if(s==1){float t=fract(uTime*0.5+vPhase);a=exp(-d*d*35.0)+aaStep(0.12,0.0,abs(d-(0.2+0.75*t)))*(1.0-t);}",
    " else if(s==2){float body=seg(p,vec2(0.0,-0.65),vec2(0.0,0.7));float wing=seg(p,vec2(-0.7,-0.15),vec2(0.0,0.25));wing=min(wing,seg(p,vec2(0.7,-0.15),vec2(0.0,0.25)));float tail=seg(p,vec2(-0.3,-0.65),vec2(0.3,-0.65));float m=min(body,min(wing,tail));a=1.0-aaStep(0.09,0.22,m);a+=exp(-d*d*4.0)*0.18;}",
    " else if(s==3){float fl=0.78+0.22*sin(uTime*7.0+vPhase*40.0)*sin(uTime*3.1+vPhase*9.0);float w=0.36*(1.0-p.y*0.65);float flame=(1.0-aaStep(w*0.45,w+0.08,abs(p.x+0.12*sin(p.y*5.0+uTime*4.0+vPhase))))*aaStep(-0.65,-0.2,p.y)*(1.0-aaStep(0.1,0.85,p.y));a=flame*fl+exp(-d*d*5.0)*0.3*fl;}",
    " else if(s==4){float hull=(1.0-aaStep(0.0,0.1,abs(p.y+0.05)-0.23))*(1.0-aaStep(0.0,0.1,abs(p.x)-(0.48+(p.y+0.25)*0.4)));a=hull+exp(-d*d*5.0)*0.25;}",
    " else if(s==5){float ang=atan(p.y,p.x);float spiral=abs(sin(ang-d*7.0-uTime*1.4));a=aaStep(0.65,1.0,spiral)*(1.0-aaStep(0.55,0.95,d))+exp(-d*d*30.0);}",
    " else if(s==6){float m=min(seg(p,vec2(-0.65,-0.5),vec2(0.0,0.65)),seg(p,vec2(0.0,0.65),vec2(0.65,-0.5)));m=min(m,seg(p,vec2(-0.65,-0.5),vec2(0.65,-0.5)));a=1.0-aaStep(0.07,0.18,m)+exp(-d*d*5.0)*0.2;}",
    " else if(s==7){float y1=abs(p.y-0.18-sin(p.x*5.0)*0.14);float y2=abs(p.y+0.22-sin(p.x*5.0)*0.14);a=(1.0-aaStep(0.06,0.16,min(y1,y2)))*(1.0-aaStep(0.55,0.8,abs(p.x)))+exp(-d*d*5.0)*0.2;}",
    " else if(s==8){float q=abs(p.x)+abs(p.y);a=1.0-aaStep(0.4,0.55,q)+exp(-d*d*5.0)*0.2;}",
    " else if(s==9){float body=1.0-aaStep(0.08,0.16,max(abs(p.x),abs(p.y)-0.2));float panels=(1.0-aaStep(0.0,0.08,abs(abs(p.x)-0.48)-0.18))*(1.0-aaStep(0.0,0.08,abs(p.y)-0.25));float bar=1.0-aaStep(0.04,0.1,seg(p,vec2(-0.7,0.0),vec2(0.7,0.0)));a=max(max(body,panels),bar)+exp(-d*d*3.0)*0.45;}",
    " else if(s==10){a=exp(-d*d*8.0);}",
    " else if(s==12){float body=1.0-aaStep(0.0,0.1,d-0.84);float width=max(0.0,0.43*(0.46-p.x)/0.74);float tri=step(-0.28,p.x)*step(p.x,0.46)*(1.0-aaStep(0.0,0.07,abs(p.y)-width));a=body*(1.0-0.88*tri)+exp(-d*d*4.0)*0.12;}",
    " else if(s==11){vec2 q=abs(p);float box=1.0-aaStep(0.0,0.1,max(q.x-0.62,q.y-0.4));float lens=1.0-aaStep(0.12,0.23,d);a=box*(1.0-lens*0.8)+exp(-d*d*5.0)*0.15;}",
    " else{a=exp(-d*d*12.0)+exp(-d*d*3.5)*0.35;}",
    " a*=1.0-smoothstep(1.0-max(fwidth(d),0.02),1.0,d);",
    " if(a<0.01)discard;",
    " gl_FragColor=vec4(mix(vColor,vec3(1.0),clamp(a-0.65,0.0,0.35))*a,a);",
    "}"
   ].join("\n")
  });
 }
 const material=makeMaterial();

 function clear(obj) {
  if(!obj)return;
  scene.remove(obj);
  obj.traverse(o=>{
   if(o.geometry)o.geometry.dispose();
   if(o.material && o.material!==material) {
    if(o.material.uniforms?.uTex?.value)o.material.uniforms.uTex.value.dispose();
    o.material.dispose();
   }
  });
 }

 function color(hex){return new THREE.Color(hex);}
 function describe(def,it) {
  let c=def.color,size=17,shape=0;
  switch(def.id) {
   case "earthquakes": shape=1;size=Math.min(48,17+Math.max(0,it.mag)*6);c=it.mag>=5?"#ff6b5e":it.mag>=3?"#ffad42":"#ffe18a";break;
   case "flights":shape=2;size=isPhone?7:8;c="#5eb6d1";break;
   case "wildfires":shape=3;size=isPhone?14:17;break;
   case "iss":shape=9;size=43;break;
   case "satellites":shape=10;size=it.star?4.2:4.8;c=it.star?"#ffcf75":"#a9c8ff";break;
   case "ships":shape=4;size=7;break;
   case "air":shape=0;size=22;c=it.aqi<=50?"#55e6a0":it.aqi<=100?"#f3df58":it.aqi<=150?"#ffad45":it.aqi<=200?"#ff5d62":"#c66cff";break;
   case "webcams":shape=11;size=13;if(it.stream){shape=12;size=17;c="#ff4d5a";}break;
   case "disasters":
    size=29;
    shape=({storm:5,volcano:6,flood:7,quake:1})[it.kind]??8;
    c=({storm:"#d8b4ff",volcano:"#ff795f",flood:"#55bfff",quake:"#ffcf5a"})[it.kind]||"#f2e6a2";
   break;
  }
  return {c,size,shape};
 }

 function points(def,items) {
  const n=items.length,pos=new Float32Array(n*3),col=new Float32Array(n*3);
  const size=new Float32Array(n),shape=new Float32Array(n),phase=new Float32Array(n);
  const v=new THREE.Vector3();
  items.forEach((it,i)=>{
   let r=1+(ctx.heightAt?ctx.heightAt(it.lat,it.lon):0);
   if(def.id==="satellites")r=1+Math.max(0.045,Math.min(0.16,it.alt/6371));
   if(def.id==="iss")r=1.066;
   latLonToVec3(it.lat,it.lon,r,v);
   pos[i*3]=v.x;pos[i*3+1]=v.y;pos[i*3+2]=v.z;
   const d=describe(def,it),c=color(d.c);
   col[i*3]=c.r;col[i*3+1]=c.g;col[i*3+2]=c.b;
   size[i]=d.size;shape[i]=d.shape;phase[i]=Math.random();
  });
  const g=new THREE.BufferGeometry();
  g.setAttribute("aClustered",new THREE.BufferAttribute(new Float32Array(n),1));
  g.setAttribute("position",new THREE.BufferAttribute(pos,3));
  g.setAttribute("aColor",new THREE.BufferAttribute(col,3));
  g.setAttribute("aSize",new THREE.BufferAttribute(size,1));
  g.setAttribute("aShape",new THREE.BufferAttribute(shape,1));
  g.setAttribute("aPhase",new THREE.BufferAttribute(phase,1));
  const p=new THREE.Points(g,material);p.frustumCulled=false;p.renderOrder=8;
  return p;
 }

 function buildOrbit(s,now) {
  const d=s.data,it=d.items?.[0];
  if(!it)return;
  const t0=d.timestamp||now;
  const arr=[];
  const period=d.orbit?86400000/d.orbit[7]:92.8*60000;
  const toECI=(lat,lon,ms)=>{
   const a=lon*D+gmst(ms);
   return new THREE.Vector3(Math.cos(lat*D)*Math.cos(a),Math.cos(lat*D)*Math.sin(a),Math.sin(lat*D));
  };
  const P=toECI(it.lat,it.lon,t0);
  let normal;
  if(d.orbit) {
   const a=new THREE.Vector3(...inertial(d.orbit,t0));
   const b=new THREE.Vector3(...inertial(d.orbit,t0+10000));
   normal=new THREE.Vector3().crossVectors(a,b).normalize();
  } else {
   // Construct a plane with the ISS inclination when orbital elements are unavailable.
   const z=new THREE.Vector3(0,0,1);
   const east=new THREE.Vector3().crossVectors(z,P).normalize();
   const north=new THREE.Vector3().crossVectors(P,east).normalize();
   const ci=Math.cos(51.64*D);
   const eastComp=Math.max(-1,Math.min(1,ci/Math.max(0.001,Math.cos(it.lat*D))));
   const vel=east.multiplyScalar(eastComp).addScaledVector(north,Math.sqrt(1-eastComp*eastComp));
   normal=new THREE.Vector3().crossVectors(P,vel).normalize();
  }
  const T=new THREE.Vector3().crossVectors(normal,P).normalize();
  const N=new THREE.Vector3().crossVectors(P,T).normalize();
  const Q=new THREE.Vector3().crossVectors(N,P).normalize();
  const at=(dt)=>{
   const ang=dt/period*2*Math.PI;
   const v=P.clone().multiplyScalar(Math.cos(ang)).addScaledVector(Q,Math.sin(ang));
   return geodetic([v.x,v.y,v.z],now+((t0-now)));
  };
  // Draw the orbital plane in the current Earth-fixed frame.
  for(let i=0;i<=256;i++) {
   const ang=i/256*2*Math.PI;
   const v=P.clone().multiplyScalar(Math.cos(ang)).addScaledVector(Q,Math.sin(ang));
   const [lat,lon]=geodetic([v.x,v.y,v.z],now);
   arr.push(latLonToVec3(lat,lon,1.066));
  }
  s.orbitAt=(ms)=>{
   const dt=ms-t0,ang=dt/period*2*Math.PI;
   const v=P.clone().multiplyScalar(Math.cos(ang)).addScaledVector(Q,Math.sin(ang));
   return geodetic([v.x,v.y,v.z],ms);
  };
  if(!s.orbitLine) {
   const g=new THREE.BufferGeometry().setFromPoints(arr);
   const m=new THREE.LineBasicMaterial({color:0x9deaff,transparent:true,opacity:0.95,blending:THREE.AdditiveBlending,depthWrite:false});
   s.orbitLine=new THREE.Line(g,m);s.orbitLine.frustumCulled=false;s.orbitLine.renderOrder=7;
   scene.add(s.orbitLine);
  } else {
   s.orbitLine.geometry.setFromPoints(arr);
  }
 }

 function buildAurora(s) {
  const a=s.data.aurora;
  const bin=atob(a.data),data=new Uint8Array(a.w*a.h*4);
  for(let i=0;i<a.w*a.h;i++){const v=bin.charCodeAt(i);data[i*4]=v;data[i*4+1]=v;data[i*4+2]=v;data[i*4+3]=255;}
  const tex=new THREE.DataTexture(data,a.w,a.h,THREE.RGBAFormat);
  tex.magFilter=tex.minFilter=THREE.LinearFilter;tex.wrapS=THREE.RepeatWrapping;tex.needsUpdate=true;
  const mat=new THREE.ShaderMaterial({
   uniforms:{uTex:{value:tex},uTime:common.uTime,uAlt:common.uAlt},
   transparent:true,depthWrite:false,depthTest:false,blending:THREE.AdditiveBlending,side:THREE.DoubleSide,
   vertexShader:"uniform float uAlt; varying vec3 vP; varying float vFacing; void main(){vP=normalize(position);vec3 p=vP*(1.0+min(0.0001,uAlt*0.01));vec4 w=modelMatrix*vec4(p,1.0);vFacing=dot(w.xyz,cameraPosition-w.xyz);gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);}",
   fragmentShader:[
    "uniform sampler2D uTex;uniform float uTime;varying vec3 vP;varying float vFacing;",
    "void main(){",
    " if(vFacing<=0.0)discard; vec3 p=normalize(vP);",
    " vec2 uv=vec2(fract(atan(p.z,-p.x)/6.28318530718),asin(clamp(p.y,-1.0,1.0))/3.14159265*180.0/180.0+0.5);",
    " uv.y=(uv.y*180.0+0.5)/181.0;",
    " float v=texture2D(uTex,uv).r*255.0;",
    " float intensity=smoothstep(4.0,20.0,v);",
    " float wave=0.90+0.10*sin(uv.x*70.0+uTime*1.3+sin(uv.y*45.0-uTime)*2.0);",
    " vec3 c=mix(vec3(0.08,1.0,0.48),vec3(0.48,0.35,1.0),smoothstep(30.0,80.0,v));",
    " float a=intensity*wave*0.85;",
    " if(a<0.005)discard;gl_FragColor=vec4(c*a,a);",
    "}"
   ].join("\n")
  });
  const m=new THREE.Mesh(new THREE.SphereGeometry(1,128,96),mat);
  m.frustumCulled=false;m.renderOrder=3;scene.add(m);s.extra=m;
 }

 function windSample(g,lat,lon) {
  let x=((lon+180)%360+360)%360/360*g.nx;
  let y=Math.max(0,Math.min(g.ny-1,(lat-g.lat0)/g.latStep));
  const x0=Math.floor(x)%g.nx,x1=(x0+1)%g.nx,y0=Math.floor(y),y1=Math.min(g.ny-1,y0+1);
  const tx=x-Math.floor(x),ty=y-y0;
  const out=[0,0];
  for(let k=0;k<2;k++) {
   const a=g.vectors[y0*g.nx+x0][k]*(1-tx)+g.vectors[y0*g.nx+x1][k]*tx;
   const b=g.vectors[y1*g.nx+x0][k]*(1-tx)+g.vectors[y1*g.nx+x1][k]*tx;
   out[k]=a*(1-ty)+b*ty;
  }
  return out;
 }
 function buildWind(s) {
  const n=isPhone?650:1400;
  s.particles=Array.from({length:n},()=>({lat:Math.asin(Math.random()*2-1)/D,lon:Math.random()*360-180,age:Math.random()*5,life:3+Math.random()*4}));
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.BufferAttribute(new Float32Array(n*6),3));
  g.setAttribute("aAlpha",new THREE.BufferAttribute(new Float32Array(n*2),1));
  const m=new THREE.ShaderMaterial({
   uniforms:{uAlt:common.uAlt},transparent:true,depthWrite:false,depthTest:false,blending:THREE.AdditiveBlending,
   vertexShader:"attribute float aAlpha;uniform float uAlt;varying float vA;void main(){float r=length(position);vec4 w=modelMatrix*vec4(position,1.0);vA=dot(w.xyz,cameraPosition-w.xyz)>0.0&&r>0.0?aAlpha:0.0;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}",
   fragmentShader:"varying float vA;void main(){gl_FragColor=vec4(vec3(0.65,0.86,1.0)*vA,vA);}"
  });
  // Zero-length hidden segments are handled by using a nonzero position.
  s.extra=new THREE.LineSegments(g,m);s.extra.frustumCulled=false;s.extra.renderOrder=4;scene.add(s.extra);
 }

 function updateWind(s,dt) {
  const g=s.data.grid,pos=s.extra.geometry.attributes.position,alpha=s.extra.geometry.attributes.aAlpha;
  const v=new THREE.Vector3();
  const scale=Math.min(1,Math.max(0.015,(view.dist-1)/1.5));
  const activeParticles=Math.max(1,Math.floor(s.particles.length*particleFraction));
  s.particles.forEach((p,i)=>{
   if(i>=activeParticles)return;
   p.age+=dt;
   if(p.age>p.life) {
    p.age=0;
    p.lat=Math.asin(Math.random()*2-1)/D;p.lon=Math.random()*360-180;
    if(view.dist<2) {
     const spread=Math.max(1,(view.dist-1)/D*1.8);
     p.lat=Math.max(-89,Math.min(89,view.lat+(Math.random()*2-1)*spread));
     p.lon=view.lon+(Math.random()*2-1)*spread/Math.max(0.2,Math.cos(p.lat*D));
    }
   }
   const [east,north]=windSample(g,p.lat,p.lon);
   const speed=Math.hypot(east,north);
   const cos=Math.max(0.2,Math.cos(p.lat*D));
   p.lon+=east*dt*0.055*scale/cos;
   p.lat=Math.max(-89,Math.min(89,p.lat+north*dt*0.055*scale));
   p.lon=((p.lon+540)%360)-180;
   // A zero vector would collapse; coordinates are always on the unit sphere.
   latLonToVec3(p.lat,p.lon,1+(ctx.heightAt?ctx.heightAt(p.lat,p.lon):0),v);pos.setXYZ(i*2+1,v.x,v.y,v.z);
   const tail=0.22*scale;
   latLonToVec3(p.lat-north*tail,p.lon-east*tail/cos,1+(ctx.heightAt?ctx.heightAt(p.lat-north*tail,p.lon-east*tail/cos):0),v);pos.setXYZ(i*2,v.x,v.y,v.z);
   const fade=Math.sin(Math.PI*p.age/p.life);
   alpha.setX(i*2,0);alpha.setX(i*2+1,fade*Math.min(1.0,0.5+speed/50));
  });
  pos.needsUpdate=true;alpha.needsUpdate=true;
 }

 function updateSatellites(s,now) {
  if(!s.points)return;
  const pos=s.points.geometry.attributes.position,v=new THREE.Vector3();
  s.items.forEach((it,i)=>{
   const [lat,lon,alt]=geodetic(inertial(it.rec,now),now);
   it.lat=lat;it.lon=lon;it.alt=alt;
   latLonToVec3(lat,lon,1+Math.max(0.045,Math.min(0.16,alt/6371)),v);
   pos.setXYZ(i,v.x,v.y,v.z);
  });
  pos.needsUpdate=true;
 }

 function removeVisual(s) {
  if(s.cluster){s.cluster.dispose();s.cluster=null;}
  clear(s.points);clear(s.extra);clear(s.orbitLine);
  s.points=s.extra=s.orbitLine=null;
 }

 const list=panel.querySelector(".layers-list");
 const filterBar=document.querySelector(".filter-bar");
 const filters=document.getElementById("filters");
 const country=document.getElementById("btn-country");
 function heading(parent,text) {
  const h=document.createElement("h3");h.className="menu-section";h.textContent=text;parent.appendChild(h);return h;
 }
 heading(list,"Country");
 const countryRow=document.createElement("div");countryRow.className="menu-country";countryRow.appendChild(country);
 const clearCountry=document.createElement("button");
 clearCountry.type="button";clearCountry.className="chip";clearCountry.textContent="All countries";
 clearCountry.addEventListener("click",()=>document.getElementById("country-clear").click());
 countryRow.appendChild(clearCountry);list.appendChild(countryRow);
 heading(list,"Topics");list.appendChild(filters);
 filters.classList.add("menu-topics");
 filterBar.hidden=true;

 const groups=[
  ["People",["news","ships","webcams"]],
  ["Nature",["earthquakes","wildfires","disasters","aurora","wind","air","weather"]],
  ["Sky",["flights","satellites","iss"]]
 ];
 const groupTargets=new Map();
 for(const [name,ids] of groups) {
  heading(list,name);
  const grid=document.createElement("div");grid.className="menu-layer-grid";list.appendChild(grid);
  for(const id of ids)groupTargets.set(id,grid);
 }
 document.querySelector(".top-actions").appendChild(button);

 const weatherStatus=document.getElementById("weather-status");
 if(weatherStatus){weatherStatus.classList.add("menu-weather");list.appendChild(weatherStatus);}
 const about=document.getElementById("btn-info");
 about.textContent="About";about.className="menu-about";
 panel.querySelector(".layers-foot").prepend(about);
 about.addEventListener("click",()=>openPanel(false));

 for(const def of DEFS) {
  const row=document.createElement("div");row.className="layer-row";
  row.innerHTML='<span class="layer-dot"></span><span class="layer-text"><span class="layer-name"></span><span class="layer-desc"></span></span><button type="button" class="layer-switch" role="switch"></button>';
  row.querySelector(".layer-dot").style.setProperty("--c",def.color);
  row.querySelector(".layer-name").textContent=def.name;
  const sw=row.querySelector("button");sw.setAttribute("aria-label",def.name);
  sw.setAttribute("aria-checked",String(!!def.on));
  const s={def,on:!!def.on,row,sw,items:[],data:null,last:0,loading:false,error:false,points:null,extra:null,orbitLine:null};
  state.set(def.id,s);
  (groupTargets.get(def.id)||list).appendChild(row);
  row.addEventListener("click",e=>{
   if(e.target!==sw && !sw.contains(e.target)){setEnabled(def.id,!s.on);}
  });
  sw.addEventListener("click",()=>setEnabled(def.id,!s.on));
 }
 const liveFilter=document.createElement("label");
 liveFilter.className="webcam-filter";
 liveFilter.innerHTML='<input type="checkbox" id="webcam-live-only" role="switch"><i aria-hidden="true"></i><span>Live video only</span><span class="webcam-filter-count"></span>';
 state.get("webcams").row.insertAdjacentElement("afterend",liveFilter);
 const liveOnly=liveFilter.querySelector("input");
 liveOnly.addEventListener("change",()=>{
  const s=state.get("webcams");
  if(liveOnly.checked&&activeCamera&&!activeCamera.item?.stream){card.hidden=true;stopCameraIfClosed();}
  if(!s.on&&liveOnly.checked)setEnabled("webcams",true);
  if(s.on&&s.data){
   removeVisual(s);
   s.items=liveOnly.checked?(s.data.items||[]).filter(it=>it.stream):(s.data.items||[]);
   delete s.indexByItem;
   if(s.items.length){s.points=points(s.def,s.items);scene.add(s.points);}
   cullAccum=1;
  }
  renderState(s);
 });

 function renderState(s) {
  s.sw.setAttribute("aria-checked",String(s.on));
  s.row.classList.toggle("enabled",s.on);
  let desc=s.def.desc;
  if(s.on && s.loading && !s.data)desc="Loading live data…";
  else if(s.on && s.error)desc=s.data?s.def.desc+" · refresh failed":"Unavailable right now · retrying";
  else if(s.on && s.data) {
   const d=s.data;
   let count="";
   if(s.def.id==="wind")count="Animated global wind";
   else if(s.def.id==="aurora")count="Forecast intensity";
   else count=(d.total||s.items.length).toLocaleString("en-US")+(s.def.id==="iss"?"":" shown");
   if(s.def.id==="flights" && d.total>s.items.length)count=s.items.length.toLocaleString("en-US")+" of "+d.total.toLocaleString("en-US")+" flights";
   if(s.def.id==="iss")count="In orbit";
   desc=count+" · "+d.source+(d.stale?" · cached data":"");
   if(s.def.id==="webcams"&&d.coverage)desc=count+" · "+d.coverage;
  }
  if(s.def.id==="webcams"){
   const n=(s.data?.items||[]).filter(it=>it.stream).length;
   liveFilter.querySelector(".webcam-filter-count").textContent=s.data?n.toLocaleString("en-US")+" cameras":"";
  }
  s.row.querySelector(".layer-desc").textContent=desc;
  const n=[...state.values()].filter(x=>x.on&&x.def.id!=="news"&&x.def.id!=="weather").length;
  const badge=button.querySelector("b");badge.hidden=n===0;badge.textContent=String(n);
  button.classList.toggle("active",n>0);
 }

 async function load(s) {
  if(s.loading||!s.on||document.hidden)return;
  s.loading=true;s.last=Date.now();renderState(s);
  const controller=new AbortController();
  s.controller=controller;
  const timeout=setTimeout(()=>controller.abort(),25000);
  try {
   const r=await fetch("/api/layers?layer="+encodeURIComponent(s.def.id),{signal:controller.signal});
   const d=await r.json();
   if(controller.signal.aborted||!s.on){s.last=0;return;}
   if(!r.ok||d.error)throw new Error(d.error||"Layer unavailable");
   let items=d.items||[];
   if(s.def.id==="satellites") {
    const rows=isPhone?d.satellites.filter((_,i)=>i%1===0):d.satellites;
    items=rows.map(rec=>{
     const [lat,lon,alt]=geodetic(inertial(rec,Date.now()),Date.now());
     return {rec,lat,lon,alt,title:rec[0],sub:rec[0].startsWith("STARLINK")?"Starlink satellite":"Satellite",detail:"Altitude "+Math.round(alt).toLocaleString("en-US")+" km",star:rec[0].startsWith("STARLINK")};
    });
   }
   if(s.def.id==="flights"&&isPhone&&items.length>2500) {
    const step=items.length/2500;
    items=Array.from({length:2500},(_,i)=>items[Math.floor(i*step)]);
    d.total=d.total||d.items.length;
   }
   if(s.def.id==="webcams"&&liveOnly.checked)items=items.filter(it=>it.stream);
   if(s.def.id==="iss"&&s.points) {
    s.data=d;s.items=items;
    buildOrbit(s,Date.now());
   } else {
    removeVisual(s);
    s.data=d;s.items=items;
    if(items.length){s.points=points(s.def,items);scene.add(s.points);}
    if(s.def.id==="iss")buildOrbit(s,Date.now());
    if(s.def.id==="aurora")buildAurora(s);
    if(s.def.id==="wind")buildWind(s);
   }
   s.error=false;
  } catch(e) {
   if(controller.signal.aborted&&!s.on){s.last=0;}
   else if(controller.signal.aborted&&document.hidden){s.last=0;}
   else {s.error=true;s.last=Date.now()-Math.max(0,s.def.refresh*1000-30000);}
  } finally {clearTimeout(timeout);s.controller=null;s.loading=false;renderState(s);}
 }

 function setEnabled(id,on) {
  const s=state.get(id);if(!s)return;
  on=!!on;
  if(s.on===on && (s.data||!on||!s.def.refresh))return;
  s.on=on;
  if(id==="news")ctx.setNews(on);
  else if(id==="weather")ctx.weather.set(on);
  else if(on) {
   s.last=0;
   if(!s.loading)load(s);
  } else {
   if(s.controller)s.controller.abort();
   removeVisual(s);s.data=null;s.items=[];s.error=false;s.last=0;
   if(card.dataset.layer===id){card.hidden=true;activeCamera=null;webcamVideo.clear();}
  }
  renderState(s);
 }

 function openPanel(open) {
  panel.hidden=!open;button.setAttribute("aria-expanded",String(open));
 }
 button.addEventListener("click",()=>openPanel(panel.hidden));
 panel.querySelector("#layers-close").addEventListener("click",()=>{openPanel(false);button.focus();});
 panel.querySelector("#layers-reset").addEventListener("click",()=>{liveOnly.checked=false;for(const s of state.values())setEnabled(s.def.id,!!s.def.on);});
 document.addEventListener("keydown",e=>{
  if(e.key==="Escape"&&!panel.hidden&&document.getElementById("country-picker").hidden){openPanel(false);button.focus();}
 });
 document.getElementById("btn-country")?.addEventListener("click",()=>openPanel(false));
 document.addEventListener("pointerdown",e=>{
  if(!panel.hidden&&!panel.contains(e.target)&&!button.contains(e.target)&&e.target.closest?.("#stage,.hud-top"))openPanel(false);
 });

 const tmp=new THREE.Vector3(),ray=new THREE.Vector3(),closest=new THREE.Vector3();
 function projected(s,i) {
  const a=s.points.geometry.attributes.position;
  tmp.fromBufferAttribute(a,i);
  const orbital=s.def.id==="satellites"||s.def.id==="iss";
  if(orbital){
   const base=tmp.length()-1;
   tmp.normalize().multiplyScalar(1+Math.min(base,Math.max((view.dist-1)*0.45,0.0004)));
  }
  s.points.updateWorldMatrix(true,false);
  s.points.localToWorld(tmp);
  ray.copy(tmp).sub(camera.position);
  if(orbital){
   const t=Math.max(0,Math.min(1,-camera.position.dot(ray)/ray.lengthSq()));
   closest.copy(camera.position).addScaledVector(ray,t);
   if(closest.length()<0.998)return null;
  }else if(tmp.dot(ray.clone().negate())<=0)return null;
  tmp.project(camera);
  if(tmp.z>1||tmp.z< -1)return null;
  return {x:(tmp.x*.5+.5)*innerWidth,y:(-tmp.y*.5+.5)*innerHeight};
 }
 function showCard(s,it) {
  webcamVideo.clear();
  card.dataset.layer=s.def.id;
  card.dataset.source=it.source||s.data?.source||"Public camera";
  card.style.setProperty("--cc",s.def.color);
  card.querySelector(".layer-kind").textContent=s.def.name;
  const tm=it.time?(typeof it.time==="number"?new Date(it.time):new Date(it.time)):null;
  card.querySelector(".layer-time").textContent=tm&&!isNaN(tm)?tm.toLocaleString([], {month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}):"";
  card.querySelector("h2").textContent=it.title||s.def.name;
  card.querySelector(".layer-sub").textContent=it.sub||"";
  card.querySelector(".layer-detail").textContent=[it.detail,it.source||s.data?.source].filter(Boolean).join(" · ");
  const img=typeof it.image==="string"&&it.image.startsWith("/api/layers?camera=")?it.image:safeUrl(it.image||"");
  image.hidden=!img;
  activeCamera=s.def.id==="webcams"&&img?{img,at:Date.now(),token:++cameraToken}:null;
  cameraStatus.hidden=!activeCamera;
  cameraChoices.replaceChildren();cameraChoices.hidden=true;
  if(img){
   image.src=img+(s.def.id==="webcams"?(img.includes("?")?"&":"?")+"t="+Date.now():"");
   image.alt=it.title||"Webcam image";
  }else image.removeAttribute("src");
  if(activeCamera)cameraStatus.textContent="Source: "+(it.source||s.data?.source||"Public camera")+" · Auto-refreshes every 30 seconds";
  const link=card.querySelector("a"),url=safeUrl(it.url||it.image||"");
  link.hidden=!url;
  if(url)link.href=url;else link.removeAttribute("href");
  if(activeCamera)activeCamera.item=it;
  card.hidden=false;
  if(s.def.id==="webcams"&&it.stream){
   if(!activeCamera)activeCamera={img:img||"",at:Date.now(),token:++cameraToken,item:it};
   if(webcamVideo.open(it))cameraStatus.textContent="Source: "+(it.source||s.data?.source||"Public camera")+" · Live video";
   cameraStatus.hidden=false;
  }
 }
 function handleTap(x,y) {
  if(!panel.hidden){openPanel(false);}
  let best=null,bestScore=Infinity;
 for(const s of state.values()) {
   if(!s.on||!s.points)continue;
   if(s.cluster) {
    const h=s.cluster.hit(x,y);
    if(h&&h.distance<bestScore){bestScore=h.distance;best={s,it:h.cluster.items[0],cluster:h.cluster};}
    continue;
   }
   if(!s.points.visible)continue;
   for(let i=0;i<s.items.length;i++) {
    const p=projected(s,i);if(!p)continue;
    const d=Math.hypot(p.x-x,p.y-y);
    const threshold=s.def.id==="iss"?30:s.def.id==="satellites"?12:22;
    if(d<threshold) {
     const score=d-(s.def.id==="iss"?8:0);
     if(score<bestScore){bestScore=score;best={s,it:s.items[i]};}
    }
   }
  }
  if(!best)return false;
  const news=ctx.newsDistance(x,y);
  if(news<28&&news<=bestScore+3)return false;
  const c=best.cluster;
  if(c&&c.items.length>1) {
   const spread=c.items.some(it=>Math.abs(it.lat-c.lat)>.0005||Math.abs(it.lon-c.lon)>.0005);
   if(spread&&view.dist>1.012&&ctx.flyTo) {
    ctx.flyTo(c.lat,c.lon,Math.max(1.003,1+(view.dist-1)/3.5));
    if(best.s.def.id!=="webcams")return true;
   }
  }
  const chosen=c&&best.s.def.id==="webcams"?(c.items.find(it=>it.stream)||best.it):best.it;
  showCard(best.s,chosen);
  if(c&&c.items.length>1&&best.s.def.id==="webcams")showChoices(best.s,c.items);
  return true;
 }
 function showChoices(s,items) {
  const title=document.createElement("p");title.className="layer-sub";
  title.textContent=items.length+(s.def.id==="webcams"?" cameras in this area":" events in this area");
  cameraChoices.replaceChildren(title);
  for(const it of items.slice(0,60)) {
   const b=document.createElement("button");b.type="button";b.textContent=(s.def.id==="webcams"&&it.stream?"▶ Live · ":"")+it.title;
   b.addEventListener("click",()=>{showCard(s,it);showChoices(s,items);});
   cameraChoices.appendChild(b);
  }
  cameraChoices.hidden=false;
 }

 let accum=0,issAccum=0,terrainAccum=0,cullAccum=1;
 let particleFraction=1;
 const terrainVec=new THREE.Vector3();
 const clusteredIds=new Set(["webcams","earthquakes","wildfires","disasters"]);
 const cullPoint=new THREE.Vector3(),cullWorld=new THREE.Vector3();

 function updateCulling() {
  scene.updateMatrixWorld();camera.updateMatrixWorld();
  for(const s of state.values()) {
   if(!s.on||!s.points)continue;
   const id=s.def.id;
   if(clusteredIds.has(id)) {
    if(!s.cluster) {
     s.cluster=createClusterLayer({parent:scene,camera,renderer,heightAt:ctx.heightAt||(()=>0),originalSingles:true});
     const c=color(s.def.color);
     s.entries=s.items.map(it=>({lat:it.lat,lon:it.lon,dir:latLonToVec3(it.lat,it.lon,1),items:[it],color:c}));
    }
    const near=1-THREE.MathUtils.smoothstep(view.dist,1.02,2.8);
    const radius=(innerWidth<720?43:52)*(1-near)+24*near;
    const groups=s.cluster.update(s.entries,radius,true,innerWidth<720?.88:.95);
    const hidden=s.points.geometry.attributes.aClustered;
    hidden.array.fill(1);
    const indexByItem=s.indexByItem||(s.indexByItem=new Map(s.items.map((it,i)=>[it,i])));
    for(const c of groups)if(c.items.length===1)hidden.array[indexByItem.get(c.items[0])]=0;
    hidden.needsUpdate=true;
   }
   const geo=s.points.geometry,pos=geo.attributes.position;
   const clustered=geo.attributes.aClustered;
   const orbital=id==="satellites"||id==="iss";
   const indices=[];
   const dense=id==="satellites"||id==="flights"||id==="ships";
   for(let i=0;i<pos.count;i++) {
    if(clustered?.array[i])continue;
    if(dense&&particleFraction<1) {
     // Stable sampling avoids flickering as the quality level changes.
     if(((i*2654435761)>>>0)/4294967296>particleFraction)continue;
    }
    cullPoint.fromBufferAttribute(pos,i);
    if(orbital) {
     const base=cullPoint.length()-1;
     cullPoint.normalize().multiplyScalar(1+Math.min(base,Math.max((view.dist-1)*.45,.0004)));
    }
    s.points.localToWorld(cullWorld.copy(cullPoint));
    if(orbital) {
     const dx=cullWorld.x-camera.position.x,dy=cullWorld.y-camera.position.y,dz=cullWorld.z-camera.position.z;
     const len=dx*dx+dy*dy+dz*dz;
     const t=Math.max(0,Math.min(1,-(camera.position.x*dx+camera.position.y*dy+camera.position.z*dz)/len));
     const x=camera.position.x+dx*t,y=camera.position.y+dy*t,z=camera.position.z+dz*t;
     if(x*x+y*y+z*z<.998*.998)continue;
    } else {
     const dx=camera.position.x-cullWorld.x,dy=camera.position.y-cullWorld.y,dz=camera.position.z-cullWorld.z;
     if(cullWorld.x*dx+cullWorld.y*dy+cullWorld.z*dz<=0)continue;
    }
    cullWorld.project(camera);
    if(cullWorld.z< -1||cullWorld.z>1||Math.abs(cullWorld.x)>1.15||Math.abs(cullWorld.y)>1.15)continue;
    indices.push(i);
   }
   if(!geo.index||geo.index.count!==pos.count) {
    const arr=pos.count>65535?new Uint32Array(pos.count):new Uint16Array(pos.count);
    const attr=new THREE.BufferAttribute(arr,1);attr.setUsage(THREE.DynamicDrawUsage);geo.setIndex(attr);
   }
   geo.index.array.set(indices);geo.index.needsUpdate=true;
   geo.setDrawRange(0,indices.length);
  }
 }
 function update(dt,time) {
  common.uTime.value=time;
  material.depthTest=false;common.uAlt.value=view.dist-1;common.uCamera.value.copy(camera.position);
  common.uPixelRatio.value=renderer.getPixelRatio();
  accum+=dt;issAccum+=dt;terrainAccum+=dt;
  const now=Date.now();
  if(document.hidden)return;
  for(const s of state.values()) {
   if(!s.on||!s.def.refresh)continue;
   if(!document.hidden&&now-s.last>s.def.refresh*1000&&!s.loading)load(s);
   if(s.def.id==="wind"&&s.extra)updateWind(s,dt);
   if(s.def.id==="satellites"&&accum>1)updateSatellites(s,now);
   if(s.def.id==="iss"&&s.points&&issAccum>0.5) {
    buildOrbit(s,now);
    const [lat,lon]=s.orbitAt(now);
    s.items[0].lat=lat;s.items[0].lon=lon;
    const v=latLonToVec3(lat,lon,1.066,new THREE.Vector3());
    s.points.geometry.attributes.position.setXYZ(0,v.x,v.y,v.z);
    s.points.geometry.attributes.position.needsUpdate=true;
   }
   if(s.orbitLine) {
    const target=1+Math.min(0.066,Math.max((view.dist-1)*0.45,0.0004));
    s.orbitLine.scale.setScalar(target/1.066);
   }
   if(s.cluster) {
    s.cluster.setTime(time);
    continue;
   }
   if(s.points&&ctx.heightAt&&s.def.id!=="satellites"&&s.def.id!=="iss"&&(terrainAccum>0.2||!s.points.userData.anchored)) {
    const pos=s.points.geometry.attributes.position;
    s.items.forEach((it,i)=>{
     const old=terrainVec.fromBufferAttribute(pos,i).normalize();
     old.multiplyScalar(1+ctx.heightAt(it.lat,it.lon));
     pos.setXYZ(i,old.x,old.y,old.z);
    });
    pos.needsUpdate=true;
    s.points.userData.anchored=true;
   }
  }
  cullAccum+=dt;
  if(cullAccum>=.15){cullAccum=0;updateCulling();}
  for(const s of state.values())if(s.extra&&s.def.id==="wind") {
   s.extra.geometry.setDrawRange(0,Math.max(2,Math.floor(s.particles.length*particleFraction)*2));
  }
  if(accum>1)accum=0;
 if(terrainAccum>0.2)terrainAccum=0;
  if(issAccum>0.5)issAccum=0;
 }
 for(const s of state.values())renderState(s);

 document.addEventListener("visibilitychange",()=>{
  for(const s of state.values()) {
   if(!s.def.refresh)continue;
   if(document.hidden) {
    if(s.controller)s.controller.abort();
   } else if(s.on&&!s.loading&&(!s.data||Date.now()-s.last>=s.def.refresh*1000))load(s);
  }
 });

 return {
  update,handleTap,setEnabled,openPanel,
  setQuality:(fraction)=>{particleFraction=fraction;cullAccum=1;},
  hideCard:()=>{card.hidden=true;stopCameraIfClosed();},
  syncWeather:()=>{const s=state.get("weather");s.on=ctx.weather.get();renderState(s);},
  stats:()=>Object.fromEntries([...state].map(([id,s])=>[id,{on:s.on,count:s.items.length,loading:s.loading,error:s.error,visible:!!(s.points?.visible||s.extra?.visible)}])),
  visibleClusters:()=>[...state.values()].flatMap(s=>s.on&&s.cluster?s.cluster.current:[]),
  clusterScreen:id=>(state.get(id)?.cluster?.current||[]).map(c=>({...state.get(id).cluster.project(c),count:c.items.length,title:c.items[0].title})).filter(p=>p.x!==undefined),
  screen:id=>{const s=state.get(id);if(!s?.points)return [];const out=[];for(let i=0;i<s.items.length&&out.length<30;i++){const p=projected(s,i);if(p&&p.x>0&&p.x<innerWidth&&p.y>150&&p.y<innerHeight-100)out.push({...p,title:s.items[i].title});}return out;}
 };
}
