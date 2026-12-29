import * as THREE from "three";

const viewport={value:new THREE.Vector2(innerWidth,innerHeight)};

export function updateBorderOther(g) {
 const p=g.attributes.position,o=g.attributes.other;
 for(let i=0;i<p.count;i+=4) {
  o.setXYZ(i,p.getX(i+2),p.getY(i+2),p.getZ(i+2));
  o.setXYZ(i+1,p.getX(i+2),p.getY(i+2),p.getZ(i+2));
  o.setXYZ(i+2,p.getX(i),p.getY(i),p.getZ(i));
  o.setXYZ(i+3,p.getX(i),p.getY(i),p.getZ(i));
 }
 o.needsUpdate=true;
}

export function createBorderMesh(seg,{color=[1,1,1],opacity=.4,width=1}={}) {
 const n=seg.length/6;
 const pos=new Float32Array(n*12),other=new Float32Array(n*12),side=new Float32Array(n*4);
 const index=n*4>65535?new Uint32Array(n*6):new Uint16Array(n*6);
 for(let i=0;i<n;i++) {
  for(let j=0;j<4;j++) {
   const from=i*6+(j<2?0:3),to=i*6+(j<2?3:0);
   pos.set([seg[from],seg[from+1],seg[from+2]],i*12+j*3);
   other.set([seg[to],seg[to+1],seg[to+2]],i*12+j*3);
   side[i*4+j]=j===0?-1:j===1?1:j===2?1:-1;
  }
  const k=i*4;index.set([k,k+1,k+2,k,k+2,k+3],i*6);
 }
 // The endpoint direction reverses at B; reverse its side as well.
 for(let i=0;i<n;i++){side[i*4+2]=1;side[i*4+3]=-1;}
 const g=new THREE.BufferGeometry();
 g.setAttribute("position",new THREE.BufferAttribute(pos,3));
 g.setAttribute("other",new THREE.BufferAttribute(other,3));
 g.setAttribute("side",new THREE.BufferAttribute(side,1));
 g.setIndex(new THREE.BufferAttribute(index,1));
 const material=new THREE.ShaderMaterial({
  uniforms:{uViewport:viewport,uColor:{value:new THREE.Color(...color)},uOpacity:{value:opacity},uWidth:{value:width}},
  transparent:true,depthWrite:false,depthTest:false,side:THREE.DoubleSide,
  vertexShader:
   "attribute vec3 other;attribute float side;uniform vec2 uViewport;uniform float uWidth;varying float vOffset;varying float vFacing;varying float vHalf;"+
   "void main(){vec4 w=modelMatrix*vec4(position,1.0);vec4 a=projectionMatrix*viewMatrix*w;vec4 b=projectionMatrix*modelViewMatrix*vec4(other,1.0);"+
   "vec2 d=(b.xy/max(abs(b.w),0.000001)-a.xy/max(abs(a.w),0.000001))*uViewport;"+
   "d=length(d)>0.00001?normalize(d):vec2(1.0,0.0);vHalf=uWidth*0.5+1.0;"+
   "a.xy+=vec2(-d.y,d.x)*side*vHalf*2.0/uViewport*a.w;vOffset=side*vHalf;"+
   "vFacing=dot(normalize(w.xyz),normalize(cameraPosition-w.xyz));gl_Position=a;if(a.w<=0.0||b.w<=0.0)gl_Position=vec4(2.0,2.0,2.0,1.0);}",
  fragmentShader:
   "uniform vec3 uColor;uniform float uOpacity,uWidth;varying float vOffset;varying float vFacing;varying float vHalf;"+
   "void main(){if(vFacing<=0.0)discard;float d=abs(vOffset);float aa=max(fwidth(vOffset),0.7);"+
   "float a=(1.0-smoothstep(max(0.0,uWidth*0.5-aa*0.5),uWidth*0.5+aa*0.5,d))*uOpacity*smoothstep(0.0,0.08,vFacing);"+
   "if(a<0.003)discard;gl_FragColor=vec4(uColor,a);}"
 });
 const mesh=new THREE.Mesh(g,material);
 mesh.frustumCulled=false;mesh.renderOrder=2;
 mesh.userData.border=true;
 mesh.onBeforeRender=()=>viewport.value.set(innerWidth,innerHeight);
 return mesh;
}

