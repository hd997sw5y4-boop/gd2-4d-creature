import * as THREE from "three";

let digitTexture = null;
const liveClusterColor = new THREE.Color("#ff4d5a");
function digits() {
  if (digitTexture) return digitTexture;
  const c = document.createElement("canvas");
  c.width = 640; c.height = 96;
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.font = "700 76px -apple-system, BlinkMacSystemFont, Segoe UI, Arial, sans-serif";
  g.textAlign = "center"; g.textBaseline = "middle";
  // Draw consistently proportioned digits with less surrounding padding.
  c.width = 480; c.height = 96;
  g.fillStyle = "#fff";
  g.font = "700 80px Arial, sans-serif";
  g.textAlign = "center"; g.textBaseline = "middle";
  for (let i = 0; i < 10; i++) {
    g.save();
    g.translate(i * 48 + 24, 50);
    g.scale(0.88, 1);
    g.fillText(String(i), 0, 0);
    g.restore();
  }
  digitTexture = new THREE.CanvasTexture(c);
  digitTexture.anisotropy = 4;
  return digitTexture;
}

// Count bubbles are rendered on the surface and inherit the globe transform.
export function createClusterLayer({ parent, camera, renderer, heightAt, color = null, originalSingles=false }) {
  const uniforms = {
    uTime: { value: 0 }, uPixelRatio: { value: renderer.getPixelRatio() },
    uCamera: { value: new THREE.Vector3() }, uDigits: { value: digits() },
  };
  const material = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, depthTest: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    vertexShader: `
      attribute vec3 aColor; attribute float aCount; attribute float aSize;
      uniform float uPixelRatio; uniform vec3 uCamera;
      varying vec3 vColor; varying float vCount;
      void main() {
        vColor=aColor; vCount=aCount;
        vec3 w=(modelMatrix*vec4(position,1.0)).xyz;
        gl_Position=projectionMatrix*viewMatrix*vec4(w,1.0);
        gl_PointSize=aSize*uPixelRatio;
        if(aSize<=0.0)gl_Position=vec4(2.0,2.0,2.0,1.0);
        if(dot(w,uCamera-w)<=0.0){gl_Position=vec4(2.0,2.0,2.0,1.0);gl_PointSize=0.0;}
      }`,
    fragmentShader: `
      uniform sampler2D uDigits; uniform float uTime;
      varying vec3 vColor; varying float vCount;
      void main() {
        vec2 q=(gl_PointCoord-0.5)*2.0;
        float d=length(q);
        float aa=max(fwidth(d),0.015);
        if(d>1.0)discard;
        vec3 color=vColor;
        if(vCount<1.5) {
          float core=1.0-smoothstep(0.30-aa,0.30+aa,d);
          float rim=1.0-smoothstep(0.46-aa,0.46+aa,d);
          float halo=pow(max(0.0,1.0-d),2.5)*0.48;
          float t=fract(uTime*0.45+vColor.r);
          float rw=max(0.08,aa*1.5);
          float ring=(1.0-smoothstep(0.0,rw,abs(d-(0.35+0.6*t))))*(1.0-t)*0.35;
          float a=clamp(max(rim*0.95,halo+ring),0.0,1.0);
          a*=1.0-smoothstep(1.0-aa,1.0,d);
          vec3 rgb=mix(color,vec3(1.0),core*0.72);
          gl_FragColor=vec4(rgb*a,a);
          return;
        }
        float radius=0.76;
        float body=1.0-smoothstep(radius-aa,radius+aa,d);
        float inner=1.0-smoothstep(radius-0.12-aa,radius-0.12+aa,d);
        float glow=pow(max(0.0,1.0-d),2.0)*0.36*(1.0-smoothstep(1.0-aa,1.0,d));
        float n=min(floor(vCount+0.5),9999.0);
        float nd=n>=1000.0?4.0:n>=100.0?3.0:n>=10.0?2.0:1.0;
        float dw=nd>3.0?0.29:nd>2.0?0.36:0.39;
        float dh=nd>3.0?0.62:nd>2.0?0.72:0.78;
        float lx=(q.x+dw*nd*0.5)/dw;
        float ly=q.y/dh+0.5;
        float label=0.0;
        if(lx>=0.0&&lx<nd&&ly>=0.0&&ly<=1.0) {
          float idx=floor(lx);
          float p=pow(10.0,nd-1.0-idx);
          float digit=mod(floor((n+0.01)/p),10.0);
          label=texture2D(uDigits,vec2((digit+fract(lx))/10.0,1.0-ly)).a;
        }
        vec3 fill=mix(vec3(0.025,0.045,0.085),color,0.24);
        vec3 rgb=mix(color,fill,inner);
        rgb=mix(rgb,vec3(1.0),label);
        float a=body+glow*(1.0-body);
        gl_FragColor=vec4(rgb*body+color*glow*(1.0-body),a);
      }`,
  });

  const geometry = new THREE.BufferGeometry();
  let capacity = 0;
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 9;
  points.name = "clustered-markers";
  parent.add(points);
  let current = [];

  function allocate(n) {
    if (n <= capacity) return;
    capacity = Math.max(32, 2 ** Math.ceil(Math.log2(n)));
    for (const a of Object.values(geometry.attributes)) a.onUpload(() => {});
    for (const [name, size] of [["position",3],["aColor",3],["aCount",1],["aSize",1]]) {
      const a = new THREE.BufferAttribute(new Float32Array(capacity * size), size);
      a.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name,a);
    }
    geometry.dispose();
  }
  allocate(32);

  const wp = new THREE.Vector3(), clip = new THREE.Vector3();
  function project(entry, margin=0) {
    const r=1+heightAt(entry.lat,entry.lon);
    wp.copy(entry.dir).multiplyScalar(r);
    parent.localToWorld(wp);
    if(wp.dot(clip.copy(camera.position).sub(wp))<=0)return null;
    clip.copy(wp).project(camera);
    if(clip.z < -1 || clip.z > 1)return null;
    const x=(clip.x*.5+.5)*innerWidth,y=(-clip.y*.5+.5)*innerHeight;
    if(x < -margin || y < -margin || x > innerWidth+margin || y > innerHeight+margin)return null;
    return {x,y};
  }

  function update(entries, radius, enabled=true, scale=1) {
    uniforms.uCamera.value.copy(camera.position);
    uniforms.uPixelRatio.value=renderer.getPixelRatio();
    points.visible=enabled;
    if(!enabled){current=[];geometry.setDrawRange(0,0);return current;}
    parent.updateMatrixWorld();
    camera.updateMatrixWorld();
    const visible=[];
    for(const e of entries) {
      if(!e.items.length)continue;
      const p=project(e,18);
      if(p)visible.push({e,x:p.x,y:p.y});
    }
    visible.sort((a,b)=>b.e.items.length-a.e.items.length || a.e.lat-b.e.lat || a.e.lon-b.e.lon);
    const out=[];
    for(const v of visible) {
      let best=null,bd=radius*radius;
      for(const c of out) {
        const dx=c.x-v.x,dy=c.y-v.y,d=dx*dx+dy*dy;
        if(d<bd){bd=d;best=c;}
      }
      if(best) {
        best.items.push(...v.e.items);
        best.places++;
      } else {
        out.push({lat:v.e.lat,lon:v.e.lon,dir:v.e.dir,color:v.e.color,place:v.e.place,items:[...v.e.items],places:1,x:v.x,y:v.y,source:v.e});
      }
    }
    // Remove residual overlap between neighbouring bubbles, largest first.
    out.sort((a,b)=>b.items.length-a.items.length);
    const merged=[];
    for(const c of out) {
      c.size=bubbleSize(c.items.length)*scale;
      let target=null;
      for(const m of merged) {
        const separation=(bubbleSize(m.items.length)+bubbleSize(c.items.length))*.35*scale;
        if(Math.hypot(m.x-c.x,m.y-c.y)<Math.max(Math.min(radius*.85,separation),separation*.9)){target=m;break;}
      }
      if(target){target.items.push(...c.items);target.places+=c.places;}
      else merged.push(c);
    }
    current=merged;
    allocate(current.length);
    const g=geometry.attributes;
    current.forEach((c,i)=>{
      const r=1+heightAt(c.lat,c.lon);
      c.size=bubbleSize(c.items.length)*scale;
      g.position.setXYZ(i,c.dir.x*r,c.dir.y*r,c.dir.z*r);
      const live=c.items.length>1&&c.items.some(it=>it.stream);
      const clusterColor=live?liveClusterColor:c.color;
      g.aColor.setXYZ(i,clusterColor.r,clusterColor.g,clusterColor.b);
      g.aCount.setX(i,c.items.length);
      g.aSize.setX(i,originalSingles&&c.items.length===1?0:c.size);
    });
    for(const a of Object.values(g))a.needsUpdate=true;
    geometry.setDrawRange(0,current.length);
    return current;
  }

  function hit(x,y) {
    if(!points.visible)return null;
    let best=null,bd=Infinity;
    for(const c of current) {
      const p=project(c,24);
      if(!p)continue;
      const d=Math.hypot(p.x-x,p.y-y);
      const threshold=Math.max(15,c.size*.43);
      if(d<threshold && d<bd){best=c;bd=d;}
    }
    return best?{cluster:best,distance:bd}:null;
  }

  return {
    points,update,hit,project,
    get current(){return current;},
    setTime(t){uniforms.uTime.value=t;},
    clear(){current=[];geometry.setDrawRange(0,0);points.visible=false;},
    dispose(){parent.remove(points);geometry.dispose();material.dispose();},
  };
}

export function bubbleSize(n) {
  if(n<=1)return 24;
  return Math.min(58,34+Math.log2(n)*4.2);
}
