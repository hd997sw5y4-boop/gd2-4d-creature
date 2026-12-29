
import * as THREE from "three";
import { initEarthLabels } from "./labels.js";
import { createDetail } from "./detail.js";
import { createLayers } from "./layers.js";
import { createClusterLayer } from "./cluster.js";
import { createBorderMesh, updateBorderOther } from "./highlight.js";

const $ = (id) => document.getElementById(id);
const DEG = Math.PI / 180;
const isPhone = Math.min(window.innerWidth, window.innerHeight) < 820;
const CAT_COLORS = { world: "#ffb547", business: "#3ddc97", tech: "#4cc9ff", science: "#b388ff", sports: "#ff6b6b", entertainment: "#ff7ad9", health: "#e8ff6b" };
const CAT_LABEL = { world: "World", business: "Business", tech: "Tech", science: "Science", sports: "Sports", entertainment: "Entertainment", health: "Health" };

function latLonToVec3(lat, lon, r, out = new THREE.Vector3()) {
  const phi = (90 - lat) * DEG;
  const theta = (lon + 180) * DEG;
  return out.set(-r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta));
}

function sunDirection(date, out = new THREE.Vector3()) {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const day = (date - start) / 86400000;
  const g = (2 * Math.PI / 365) * (day - 1 + (date.getUTCHours() - 12) / 24);
  const eqTime = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const utcMin = date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60;
  let lon = -(utcMin + eqTime - 720) / 4;
  lon = ((lon + 540) % 360) - 180;
  return latLonToVec3(decl / DEG, lon, 1, out);
}

const stage = $("stage");
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isPhone ? 1.75 : 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.01, 200);

{
  const N = 2600;
  const pos = new Float32Array(N * 3);
  const col = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, s = Math.sqrt(1 - u * u), r = 90;
    pos.set([r * s * Math.cos(a), r * u, r * s * Math.sin(a)], i * 3);
    const b = 0.35 + Math.random() * 0.65, warm = Math.random();
    col.set([b * (0.85 + 0.15 * warm), b * 0.9, b * (1 - 0.15 * warm)], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  const starCanvas=document.createElement("canvas");starCanvas.width=starCanvas.height=32;
  const starCtx=starCanvas.getContext("2d");
  const starGradient=starCtx.createRadialGradient(16,16,0,16,16,16);
  starGradient.addColorStop(0,"rgba(255,255,255,1)");starGradient.addColorStop(.35,"rgba(255,255,255,.8)");starGradient.addColorStop(1,"rgba(255,255,255,0)");
  starCtx.fillStyle=starGradient;starCtx.fillRect(0,0,32,32);
  const m = new THREE.PointsMaterial({ size: 0.22, map:new THREE.CanvasTexture(starCanvas), vertexColors: true, sizeAttenuation: true, transparent: true, opacity: 0.9, depthWrite: false });
  scene.add(new THREE.Points(g, m));
}

const loader = new THREE.TextureLoader();
const hi = !isPhone && renderer.capabilities.maxTextureSize >= 4096;
const texPath = (n) => "/earth/tex/" + n + (hi ? "" : "-2k") + ".webp";
function loadTex(url, srgb) {
  return new Promise((resolve, reject) => loader.load(url, (t) => {
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = Math.min(16, renderer.capabilities.getMaxAnisotropy());
    t.wrapS = THREE.RepeatWrapping;
    resolve(t);
  }, undefined, reject));
}

const sunDir = sunDirection(new Date());

const VERT = [
  "varying vec2 vUv; varying vec3 vN; varying vec3 vW;",
  "void main() {",
  "  vUv = uv;",
  "  vN = normalize(mat3(modelMatrix) * normal);",
  "  vec4 w = modelMatrix * vec4(position, 1.0);",
  "  vW = w.xyz;",
  "  gl_Position = projectionMatrix * viewMatrix * w;",
  "}"].join("\n");
const VERT_N = [
  "varying vec3 vN; varying vec3 vW;",
  "void main() { vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }"].join("\n");

const earthUniforms = {
  uDay: { value: null }, uNight: { value: null }, uSpec: { value: null }, uNormal: { value: null },
  uSun: { value: sunDir }, uCamPos: { value: new THREE.Vector3() },
  uCloudShadow: { value: new THREE.DataTexture(new Uint8Array([0,0,0,0]),1,1,THREE.RGBAFormat) },
  uShadowStrength: { value: 0 }, uCloudAngle: { value: 0 }, uTime: { value: 0 },
};
earthUniforms.uCloudShadow.value.needsUpdate = true;
const earthMat = new THREE.ShaderMaterial({
  uniforms: earthUniforms,
  vertexShader: VERT,
  fragmentShader: [
    "varying vec2 vUv; varying vec3 vN; varying vec3 vW;",
    "  uniform sampler2D uDay, uNight, uSpec, uNormal, uCloudShadow;",
    "  uniform vec3 uSun, uCamPos;",
    "  uniform float uShadowStrength, uCloudAngle, uTime;",
    "  vec2 globeGrad(vec2 d){ d.x-=floor(d.x+0.5); float p=smoothstep(0.88,0.99,abs(vUv.y*2.0-1.0)); d.x=mix(d.x,clamp(d.x,-0.004,0.004),p); return d; }",
    "  vec3 baseDay(vec2 uv){ vec3 c=texture2DGradEXT(uDay,uv,globeGrad(dFdx(uv)),globeGrad(dFdy(uv))).rgb; float polar=smoothstep(0.94,0.997,abs(uv.y*2.0-1.0)); if(polar>0.0){ vec3 avg=vec3(0.0); float py=uv.y>0.5?0.998:0.002; for(int i=0;i<8;i++){avg+=texture2D(uDay,vec2(float(i)/8.0,py)).rgb;} c=mix(c,avg/8.0,polar*polar); } return c; }",
    "  float hash(vec3 p){ p=fract(p*0.3183099+vec3(0.1,0.2,0.3)); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }",
    "void main() {",
    "  vec3 N = normalize(vN);",
    "  vec3 V = normalize(uCamPos - vW);",
    "  vec3 L = normalize(uSun);",
    "  vec3 nTex = texture2D(uNormal, vUv).xyz * 2.0 - 1.0; nTex.xy *= 1.0-smoothstep(0.90,0.985,abs(vUv.y*2.0-1.0));",
    "  vec3 dp1 = dFdx(vW), dp2 = dFdy(vW);",
    "  vec2 duv1 = dFdx(vUv), duv2 = dFdy(vUv);",
    "  duv1 = globeGrad(duv1); duv2 = globeGrad(duv2);",
    "  vec3 T = normalize(dp1 * duv2.y - dp2 * duv1.y + vec3(1e-6));",
    "  vec3 B = normalize(-dp1 * duv2.x + dp2 * duv1.x + vec3(1e-6));",
    "  vec3 E = normalize(cross(vec3(0.0,1.0,0.0), N) + vec3(1e-5,0.0,0.0));",
    "  vec3 Nn = normalize(cross(N, E));",
    "  vec3 Nr = normalize(N + (T * nTex.x + B * nTex.y) * 0.45);",
    "  float dayMix = smoothstep(-0.12, 0.22, dot(N, L));",
    "  vec3 day = baseDay(vUv);",
    "  vec3 night = texture2D(uNight, vUv).rgb;",
    "  float ocean = texture2D(uSpec, vUv).r;",
    "  float diff = clamp(dot(Nr, L), 0.0, 1.0);",
    "  vec3 sunTan = L - N * dot(N,L);",
    "  vec3 cp = normalize(N + sunTan * 0.006);",
    "  float ca = cos(uCloudAngle), sa = sin(uCloudAngle);",
    "  vec3 cl = vec3(ca*cp.x-sa*cp.z, cp.y, sa*cp.x+ca*cp.z);",
    "  vec2 cuv = vec2(atan(cl.z,-cl.x)/6.28318530718, asin(clamp(cl.y,-1.0,1.0))/3.14159265+0.5);",
    "  float cs = texture2D(uCloudShadow,cuv).a*0.4;",
    "  cs += texture2D(uCloudShadow,cuv+vec2(0.002,0.002)).a*0.15;",
    "  cs += texture2D(uCloudShadow,cuv+vec2(-0.002,0.002)).a*0.15;",
    "  cs += texture2D(uCloudShadow,cuv+vec2(0.002,-0.002)).a*0.15;",
    "  cs += texture2D(uCloudShadow,cuv+vec2(-0.002,-0.002)).a*0.15;",
    "  float shadow = 1.0 - cs * 0.55 * uShadowStrength * (1.0-smoothstep(0.72,0.88,abs(N.y)));",
    "  vec3 col = day * (0.05 + 1.0 * pow(diff, 0.8) * shadow);",
    "  vec3 H = normalize(L + V);",
    "  float spec = pow(max(dot(N, H), 0.0), 220.0) * 1.3 + pow(max(dot(N, H), 0.0), 45.0) * 0.10;",
    "  float gScale = mix(5000.0, 650.0, smoothstep(1.3, 4.0, length(uCamPos)));",
    "  vec3 gcell = floor(N*gScale); vec3 gf=fract(N*gScale)-0.5; float gh = hash(gcell);",
    "  float twinkle = pow(max(0.0, sin(uTime * (1.2 + gh * 2.0) + gh * 90.0)), 6.0);",
    "  float glint = (1.0-smoothstep(0.35,1.0,length(fwidth(N*gScale)))) * step(0.80, gh) * twinkle * (1.0-smoothstep(0.1,0.5,length(gf))) * pow(max(dot(N,H),0.0), 55.0) * 0.8;",
    "  col += vec3(1.0, 0.96, 0.88) * (spec + glint) * ocean * shadow * smoothstep(0.0, 0.2, dot(N, L));",
    "  vec3 nightCol = day * 0.03 + vec3(0.003, 0.005, 0.012) + night * vec3(1.0, 0.84, 0.58) * 4.0;",
    "  float closeNight = 1.0 - smoothstep(1.02, 1.7, length(uCamPos));",
    "  nightCol = mix(nightCol, day * vec3(0.95, 0.98, 1.05) + night * vec3(1.0, 0.84, 0.58) * 0.9, closeNight);",
    "  col = mix(nightCol, col, dayMix);",
    "  float closeRead = (1.0 - smoothstep(1.02, 1.55, length(uCamPos))) * (1.0 - dayMix);",
    "  col = mix(col, max(col, day * 2.4 + vec3(0.03, 0.06, 0.11)), closeRead);",
    "  float term = 1.0 - smoothstep(0.0, 0.3, abs(dot(N, L)));",
    "  col = mix(col, col * vec3(1.1, 0.9, 0.78), term * 0.45 * dayMix);",
    "  float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);",
    "  vec3 atmCol = mix(vec3(0.10, 0.18, 0.42), vec3(0.30, 0.56, 1.0), dayMix);",
    "  col += atmCol * fres * (0.28 + 1.05 * dayMix);",
    "  gl_FragColor = vec4(col, 1.0);",
    "  #include <tonemapping_fragment>",
    "  #include <colorspace_fragment>",
    "}"].join("\n"),
});
const earth = new THREE.Mesh(new THREE.SphereGeometry(1, isPhone ? 160 : 256, isPhone ? 120 : 160), earthMat);
// The surface, terrain, and every marker share one globe transform.
const globe = new THREE.Group();
globe.name = "globe";
scene.add(globe);
globe.add(earth);

const cloudUniforms = { uCloud: { value: null }, uSun: { value: sunDir }, uCamPos: { value: new THREE.Vector3() }, uOpacity: { value: 0 } };
const cloudMat = new THREE.ShaderMaterial({
  uniforms: cloudUniforms, transparent: true, depthWrite: false,
  vertexShader: VERT,
  fragmentShader: [
    "uniform sampler2D uCloud; uniform vec3 uSun, uCamPos; uniform float uOpacity;",
    "varying vec2 vUv; varying vec3 vN; varying vec3 vW;",
    "void main() {",
    "  vec4 c = texture2D(uCloud, vUv); c.a *= 1.0-smoothstep(0.72,0.88,abs(vUv.y*2.0-1.0));",
    "  vec3 N = normalize(vN);",
    "  vec3 V = normalize(uCamPos - vW);",
    "  float ndl = dot(N, normalize(uSun));",
    "  float lit = smoothstep(-0.18, 0.25, ndl);",
    "  vec3 light = mix(vec3(0.07, 0.09, 0.16), vec3(1.0), lit);",
    "  float limb = smoothstep(0.0, 0.22, dot(N, V));",
    "  float a = c.a * uOpacity * limb;",
    "  gl_FragColor = vec4(c.rgb * light, a);",
    "  #include <tonemapping_fragment>",
    "  #include <colorspace_fragment>",
    "}"].join("\n"),
});
const clouds = new THREE.Mesh(new THREE.SphereGeometry(1.012, isPhone ? 96 : 160, isPhone ? 64 : 96), cloudMat);
clouds.visible = false;
globe.add(clouds);

const atmMat = new THREE.ShaderMaterial({
  uniforms: { uSun: { value: sunDir } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  vertexShader: VERT_N,
  fragmentShader: [
    "uniform vec3 uSun; varying vec3 vN; varying vec3 vW;",
    "void main() {",
    "  vec3 N = normalize(vN);",
    "  vec3 V = normalize(cameraPosition - vW);",
    "  float ndv = max(dot(N, V), 0.0);",
    "  float fres = pow(1.0 - ndv, 3.2);",
    "  float lit = smoothstep(-0.35, 0.35, dot(N, normalize(uSun)));",
    "  vec3 c = mix(vec3(0.08, 0.16, 0.42), vec3(0.36, 0.64, 1.0), lit);",
    "  float a = fres * (0.18 + 0.95 * lit) * 1.15;",
    "  gl_FragColor = vec4(c * a * 1.4, a);",
    "}"].join("\n"),
});
const atmosphere = new THREE.Mesh(new THREE.SphereGeometry(1.012, 128, 96), atmMat);
globe.add(atmosphere);
const haloMat = new THREE.ShaderMaterial({
 uniforms: { uSun: { value: sunDir }, uFade: { value: 1 } },
 transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.BackSide,
 vertexShader: VERT_N,
 fragmentShader: "uniform vec3 uSun; uniform float uFade; varying vec3 vN; varying vec3 vW;\nvoid main(){\n vec3 rd=normalize(vW-cameraPosition);\n vec3 closest=cameraPosition-rd*dot(cameraPosition,rd);\n float r=length(closest);\n float a=exp(-max(r-1.0,0.0)*32.0)*(1.0-smoothstep(1.07,1.13,r));\n float lit=smoothstep(-0.35,0.35,dot(normalize(closest),normalize(uSun)));\n vec3 c=mix(vec3(0.08,0.18,0.5),vec3(0.28,0.60,1.0),lit);\n a*=uFade*(0.25+0.75*lit)*0.85;\n gl_FragColor=vec4(c*a,a);\n}"
});
const halo = new THREE.Mesh(new THREE.SphereGeometry(1.13, 96, 64), haloMat);
globe.add(halo);

const glassMat = new THREE.ShaderMaterial({
  uniforms: { uFade: { value: 1 } },
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  vertexShader: VERT_N,
  fragmentShader: [
    "uniform float uFade; varying vec3 vN; varying vec3 vW;",
    "void main() {",
    "  vec3 N = normalize(vN);",
    "  vec3 V = normalize(cameraPosition - vW);",
    "  float ndv = max(dot(N, V), 0.0);",
    "  float fres = pow(1.0 - ndv, 4.5);",
    "  vec3 Lh = normalize(vec3(-0.55, 0.65, 0.8));",
    "  float hl = pow(max(dot(reflect(-Lh, N), V), 0.0), 70.0);",
    "  float hl2 = pow(max(dot(reflect(-normalize(vec3(0.6, -0.3, 0.7)), N), V), 0.0), 20.0);",
    "  vec3 c = vec3(0.75, 0.88, 1.0) * fres * 0.2 + vec3(1.0) * hl * 0.45 + vec3(0.8, 0.9, 1.0) * hl2 * 0.05;",
    "  gl_FragColor = vec4(c * uFade, 1.0);",
    "}"].join("\n"),
});
const glass = new THREE.Mesh(new THREE.SphereGeometry(1.03, 96, 64), glassMat);
globe.add(glass);

// ---------- markers ----------
const markerUniforms = { uTime: { value: 0 }, uPixelRatio: { value: renderer.getPixelRatio() }, uCamDist: { value: 3 }, uCamera: { value: new THREE.Vector3() } };
const markerMat = new THREE.ShaderMaterial({
  uniforms: markerUniforms, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
  vertexShader: [
    "attribute vec3 aColor; attribute float aSize; attribute float aPhase; attribute float aVis;",
    "uniform float uTime, uPixelRatio, uCamDist; uniform vec3 uCamera;",
    "varying vec3 vColor; varying float vPhase; varying float vVis;",
    "void main() {",
    "  vColor = aColor; vPhase = aPhase;",
    "  vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz;",
    "  float facing = dot(wp, uCamera - wp);",
    "  vVis = facing > 0.0 ? aVis : 0.0;",
    "  vec4 mv = modelViewMatrix * vec4(position, 1.0);",
    "  float zoom = clamp(3.0 / uCamDist, 0.6, 2.0);",
    "  gl_PointSize = aSize * zoom * mix(0.5, 1.0, smoothstep(1.05, 1.8, uCamDist)) * uPixelRatio * (0.92 + 0.08 * sin(uTime * 2.0 + aPhase));",
    "  gl_Position = projectionMatrix * mv;",
    "}"].join("\n"),
  fragmentShader: [
    "uniform float uTime; varying vec3 vColor; varying float vPhase; varying float vVis;",
    "void main() {",
    "  if (vVis < 0.01) discard;",
    "  vec2 p = gl_PointCoord - 0.5;",
    "  float d = length(p) * 2.0;",
    "  if (d > 1.0) discard;",
    "  float core = smoothstep(0.30, 0.10, d);",
    "  float glow = pow(1.0 - d, 2.4) * 0.8;",
    "  float t = fract(uTime * 0.45 + vPhase);",
    "  float ring = smoothstep(0.07, 0.0, abs(d - t)) * (1.0 - t) * 0.8;",
    "  float a = (core + glow * 0.7 + ring) * vVis;",
    "  vec3 c = mix(vColor, vec3(1.0), core * 0.7);",
    "  gl_FragColor = vec4(c * a, a);",
    "}"].join("\n"),
});
let markerPoints = null;
let stories = [];
let unlocated = [];
let clusters = [];
let filter = "all";
let newsError = false;

function buildMarkers() {
  if (markerPoints) { globe.remove(markerPoints); markerPoints.geometry.dispose(); }
  const map = new Map();
  clusters = [];
  for (const s of stories) {
    const key = s.lat.toFixed(1) + "," + s.lon.toFixed(1);
    let c = map.get(key);
    if (!c) { c = { lat: s.lat, lon: s.lon, place: s.place, items: [] }; map.set(key, c); clusters.push(c); }
    c.items.push(s);
  }
  const n = clusters.length;
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n), phase = new Float32Array(n), vis = new Float32Array(n);
  const v = new THREE.Vector3();
  clusters.forEach((c, i) => {
    latLonToVec3(c.lat, c.lon, 1 + detailHeight(c.lat, c.lon), v);
    pos.set([v.x, v.y, v.z], i * 3);
    c.dir = v.clone().normalize();
    phase[i] = Math.random();
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("aColor", new THREE.BufferAttribute(col, 3));
  g.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
  g.setAttribute("aPhase", new THREE.BufferAttribute(phase, 1));
  g.setAttribute("aVis", new THREE.BufferAttribute(vis, 1));
  markerPoints = new THREE.Points(g, markerMat);
  markerPoints.frustumCulled = false;
  globe.add(markerPoints);
  applyFilter();
}

function applyFilter() {
  if (markerPoints) {
    const col = markerPoints.geometry.getAttribute("aColor");
    const size = markerPoints.geometry.getAttribute("aSize");
    const vis = markerPoints.geometry.getAttribute("aVis");
    const color = new THREE.Color();
    const now = Date.now();
    clusters.forEach((c, i) => {
      const items = c.items.filter(matchesFilter);
      c.visible = items.length > 0;
      vis.setX(i, c.visible ? 1 : 0);
      if (!c.visible) return;
      const lead = items[0];
      color.set(CAT_COLORS[filter === "all" ? lead.category : filter] || "#ffffff");
      col.setXYZ(i, color.r, color.g, color.b);
      const ageH = lead.time ? (now - Date.parse(lead.time)) / 3600e3 : 24;
      const recency = THREE.MathUtils.clamp(1.25 - ageH / 36, 0.8, 1.25);
      size.setX(i, (30 + Math.min(items.length, 12) * 2.2) * recency);
    });
    col.needsUpdate = size.needsUpdate = vis.needsUpdate = true;
  }
  if (markerPoints) markerPoints.visible = false;
  prepareNewsEntries();
  buildTicker();
  updateNewsStatus();
}

let newsClusters = null;
let newsEntries = [];
let clusterDirty = true;
let clusterAccum = 0;
const clusterLast = new THREE.Matrix4();

function prepareNewsEntries() {
  newsEntries=[];
  for(const c of clusters) {
    const items=c.items.filter(matchesFilter);
    if(!items.length)continue;
    const lead=items[0];
    const color=new THREE.Color(CAT_COLORS[filter==="all"?lead.category:filter]||"#ffffff");
    newsEntries.push({lat:c.lat,lon:c.lon,dir:c.dir,place:c.place,items,color});
  }
  clusterDirty=true;
}

function updateNewsClusters(dt,force=false) {
  if(!newsClusters)newsClusters=createClusterLayer({parent:globe,camera,renderer,heightAt:detailHeight});
  newsClusters.setTime(elapsed);
  clusterAccum+=dt;
  camera.updateMatrixWorld();
  const changed=!clusterLast.equals(camera.matrixWorld);
  if(!force&&!clusterDirty&&clusterAccum<.12) {
    if(newsOn) {
      // Keep every displayed point exactly on the terrain between clustering passes.
      const g=newsClusters.points.geometry.attributes;
      newsClusters.current.forEach((c,i)=>{
        const r=surfaceRadius(c.lat,c.lon);
        g.position.setXYZ(i,c.dir.x*r,c.dir.y*r,c.dir.z*r);
      });
      g.position.needsUpdate=true;
    }
    return;
  }
  clusterAccum=0;
  clusterDirty=false;
  clusterLast.copy(camera.matrixWorld);
  const near=1-THREE.MathUtils.smoothstep(view.dist,1.05,2.8);
  const far=THREE.MathUtils.smoothstep(view.dist,5,12);
  const mobile=window.innerWidth<720;
  const radius=((mobile?46:58)*(1-near)+25*near)+far*10;
  newsClusters.update(newsEntries,radius,newsOn,mobile?.9:1);
}

// ---------- camera ----------
const HOME = { lat: 18, lon: -20, dist: 3.35 };
const view = { ...HOME };
const goal = { ...HOME };
const vel = { lat: 0, lon: 0 };
let lastInteract = -100;
let flying = null;
const MIN_D = 1.003, MAX_D = 16;

function fitHomeDist() {
  const aspect = window.innerWidth / window.innerHeight;
  const halfFov = (camera.fov * DEG) / 2;
  const need = 1.25 / Math.sin(Math.atan(Math.tan(halfFov) * Math.min(aspect, 1)));
  return Math.max(3.1, need);
}

let detail = null;
let layers = null;
let newsOn = true;
function surfaceRadius(lat, lon) {
  return 1 + detailHeight(lat, lon);
}

function detailHeight(lat, lon) {
  if (!detail) return 0;
  return detail.displacement(lat, lon);
}
function updateCamera() {
  const alt = Math.max(0.001, view.dist - 1);
  const lift = alt < 0.15 ? detailHeight(view.lat, view.lon) * (1 - THREE.MathUtils.smoothstep(alt, 0.08, 0.15)) : 0;
  latLonToVec3(view.lat, view.lon, view.dist + lift, camera.position);
  camera.up.set(0, 1, 0);
  camera.lookAt(0, 0, 0);
  camera.near = THREE.MathUtils.clamp(alt * 0.12, 0.0002, 0.01);
  camera.updateProjectionMatrix();
}
function zoomBy(d, factor) {
  const alt = Math.max(MIN_D - 1, d - 1);
  // Far away, retain proportional changes in camera distance.
  if (d >= 2.5) {
    const next = d * factor;
    if (next >= 2.0) return THREE.MathUtils.clamp(next, MIN_D, MAX_D);
  }
  return THREE.MathUtils.clamp(1 + alt * factor, MIN_D, MAX_D);
}

const pointers = new Map();
let pinchStart = 0, pinchDist0 = 0, moved = 0, downAt = 0;
const el = renderer.domElement;
el.addEventListener("pointerdown", (e) => {
  el.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  moved = 0; downAt = performance.now();
  vel.lat = vel.lon = 0;
  flying = null;
  lastInteract = performance.now() / 1000;
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinchStart = Math.hypot(a.x - b.x, a.y - b.y);
    pinchDist0 = goal.dist;
  }
});
el.addEventListener("pointermove", (e) => {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  p.x = e.clientX; p.y = e.clientY;
  lastInteract = performance.now() / 1000;
  if (pointers.size === 1) {
    moved += Math.abs(dx) + Math.abs(dy);
    const k = 0.18 * Math.max(0.0008, (goal.dist - 1) / 2.4);
    const dLon = -dx * k, dLat = dy * k;
    goal.lon += dLon; goal.lat = THREE.MathUtils.clamp(goal.lat + dLat, -85, 85);
    vel.lon = dLon; vel.lat = dLat;
  } else if (pointers.size === 2) {
    moved += 100;
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (pinchStart > 0) if (d > 0) goal.dist = zoomBy(pinchDist0, pinchStart / d);
  }
});
function endPointer(e) {
  const wasTap = pointers.size === 1 && moved < 8 && performance.now() - downAt < 900;
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinchStart = 0;
  if (wasTap) handleTap(e.clientX, e.clientY);
  lastInteract = performance.now() / 1000;
}
el.addEventListener("pointerup", endPointer);
el.addEventListener("pointercancel", (e) => pointers.delete(e.pointerId));
el.addEventListener("wheel", (e) => {
  e.preventDefault();
  const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1);
  goal.dist = zoomBy(goal.dist, Math.exp(THREE.MathUtils.clamp(delta, -300, 300) * 0.0015));
  lastInteract = performance.now() / 1000;
  flying = null;
}, { passive: false });

function flyTo(lat, lon, dist) {
  const dLon = ((lon - view.lon + 540) % 360) - 180;
  flying = { t: 0, dur: 1.5, lat0: view.lat, lon0: view.lon, d0: view.dist, lat1: lat, lon1: view.lon + dLon, d1: dist ?? Math.min(view.dist, 2.4) };
  flying.last = performance.now();
vel.lat = vel.lon = 0;
  lastInteract = performance.now() / 1000 + 5;
}

$("btn-reset").addEventListener("click", () => { flyTo(HOME.lat, HOME.lon, fitHomeDist()); hideCard(); });
$("btn-in").addEventListener("click", () => { goal.dist = zoomBy(goal.dist, 1 / 1.8); lastInteract = performance.now() / 1000; });
$("btn-out").addEventListener("click", () => { goal.dist = zoomBy(goal.dist, 1.8); lastInteract = performance.now() / 1000; });

const tmpV = new THREE.Vector3();
const countryDir = new THREE.Vector3();
function surfaceLatLon(v) {
  const lat = Math.asin(Math.max(-1,Math.min(1,v.y))) / DEG;
  let lon = Math.atan2(v.z,-v.x)/DEG - 180;
  lon = ((lon+540)%360)-180;
  return [lat,lon];
}
function handleTap(x, y) {
  if (layers && layers.handleTap(x, y)) { hideCard(); return; }
  if (layers) layers.hideCard();
  if (!markerPoints || !newsOn) { hideCard(); return; }
  updateNewsClusters(0,true);
  const hit=newsClusters.hit(x,y);
  if(hit)openCluster(hit.cluster);
  else hideCard();
}

// ---------- card ----------
const card = $("card");
function storyMillis(s) {
  const value=typeof s==="object"&&s!==null?(s.time??s.pubDate??s.published??s.updated??null):s;
  if(value==null||value==="")return NaN;
  if(typeof value==="number")return value;
  const g=String(value).match(/^(\d{4})(\d{2})(\d{2})T?(\d{2})(\d{2})(\d{2})Z?$/);
  if(g)return Date.UTC(+g[1],+g[2]-1,+g[3],+g[4],+g[5],+g[6]);
  return Date.parse(value);
}
function timeAgo(value) {
  const t=storyMillis(value);
  if(!Number.isFinite(t))return "Time unknown";
  const m=Math.max(0,Math.floor((Date.now()-t)/60000));
  if(m<1)return "just now";
  if(m<60)return m+" min ago";
  const h=Math.floor(m/60);
  if(h<48)return h+" h ago";
  return Math.floor(h/24)+" days ago";
}
function setAge(el,s) {
  const t=storyMillis(s);
  el.dataset.storyTime=Number.isFinite(t)?String(t):"";
  el.textContent=timeAgo(s);
  if(Number.isFinite(t))el.setAttribute("title",new Date(t).toLocaleString());
  else el.removeAttribute("title");
}
function fillCard(s, siblings) {
  const cat = s.category in CAT_COLORS ? s.category : "world";
  $("card-cat").textContent = CAT_LABEL[cat];
  $("card-cat").style.setProperty("--cc", CAT_COLORS[cat]);
  setAge($("card-time"),s);
  $("card-title").textContent = s.title;
  const summary = $("card-summary");
  summary.textContent = s.summary || "";
  summary.hidden = !s.summary;
  $("card-source").textContent = s.source;
  $("card-place").textContent = s.place ? "📍 " + s.place : "No place named in headline";
  const covered = $("card-covered");
  const extra = Array.isArray(s.also) ? s.also : [];
  if (s.coveredBy > 1 && extra.length) {
    covered.hidden = false;
    covered.replaceChildren();
    covered.appendChild(document.createTextNode("Covered by " + s.coveredBy + " sources"));
    for (const o of extra) {
      covered.appendChild(document.createTextNode(" · "));
      const a = document.createElement("a");
      a.href = o.link;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = o.source;
      covered.appendChild(a);
    }
  } else {
    covered.hidden = true;
    covered.replaceChildren();
  }
  $("card-link").href = s.link;
  const more = $("card-more");
  more.innerHTML = "";
  const others = siblings ? siblings.filter((x) => x !== s) : [];
  if (others.length) {
    const label = document.createElement("div");
    label.className = "card-sub";
    label.textContent = others.length + " more stor" + (others.length === 1 ? "y" : "ies") + " here";
    more.appendChild(label);
    for (const o of others) {
      const b = document.createElement("button");
      const headline = document.createElement("span");
      headline.className = "card-more-title";
      headline.textContent = o.title;
      b.appendChild(headline);
      const age=document.createElement("small");age.className="story-age";
      setAge(age,o);b.appendChild(age);
      if (o.summary) {
        const short = document.createElement("span");
        short.className = "card-more-summary";
        let text = o.summary;
        if (text.length > 180) {
          const first = text.match(/^.+?[.!?]["'”’)]?(?=\s)/);
          if (first && first[0].length <= 180 && first[0].length >= 40) text = first[0];
          else text = text.slice(0, 177).replace(/\s+\S*$/, "").replace(/[,;:\s]+$/, "") + "…";
        }
        short.textContent = text;
        b.appendChild(short);
      }
      b.addEventListener("click", () => fillCard(o, siblings));
      more.appendChild(b);
    }
  }
  card.hidden = false;
  card.scrollTop = 0;
}
function openCluster(c) {
  const items = c.items.filter(matchesFilter);
  if (!items.length) return;
  fillCard(items[0], items);
  let target=Math.min(view.dist,2.3);
  if(c.places>1)target=Math.max(MIN_D,1+(view.dist-1)/3.5);
  flyTo(c.lat,c.lon,target);
}
function hideCard() { card.hidden = true; }
$("card-close").addEventListener("click", hideCard);

// ---------- ticker ----------
let tickerX = 0, tickerW = 0;
function buildTicker() {
  const track = $("ticker-track");
  const list = (newsOn ? [...stories, ...unlocated] : []).filter(matchesFilter)
    .sort((a, b) => (Date.parse(b.time || 0) || 0) - (Date.parse(a.time || 0) || 0)).slice(0, 40);
  track.innerHTML = "";
  track.style.transform = "translateX(0px)";
  tickerW = 0;
  if (!list.length) {
    const s = document.createElement("span");
    s.className = "src";
    s.textContent = !newsOn ? "News layer is off" : newsError && !stories.length ? "Live news unavailable right now" : selectedCountry ? emptyCountryMessage() : stories.length ? "No headlines for this topic and time window" : "Loading live headlines…";
    track.appendChild(s);
    return;
  }
  for (let rep = 0; rep < 2; rep++) {
    for (const s of list) {
      const b = document.createElement("button");
      const dot = document.createElement("i");
      dot.style.setProperty("--c", CAT_COLORS[s.category] || "#fff");
      b.appendChild(dot);
      if (s.country) b.dataset.country = s.country;
      b.appendChild(document.createTextNode(s.title));
      const age=document.createElement("span");age.className="src ticker-age";
      setAge(age,s);
      const sepAge=document.createElement("span");sepAge.className="src";sepAge.textContent=" · ";
      b.append(sepAge,age);
      const src = document.createElement("span");
      src.className = "src";
      src.textContent = (s.place ? " · " + s.place : " · " + s.source) + (s.coveredBy > 1 ? " · " + s.coveredBy + " sources" : "");
      b.appendChild(src);
      b.addEventListener("click", () => {
        if (s.lat != null) {
          const c = clusters.find((k) => k.items.includes(s));
          fillCard(s, c ? c.items.filter(matchesFilter) : [s]);
          flyTo(s.lat, s.lon, Math.min(view.dist, 2.3));
        } else fillCard(s, [s]);
      });
      track.appendChild(b);
      const sep = document.createElement("span");
      sep.className = "sep";
      sep.textContent = "◆";
      track.appendChild(sep);
    }
  }
  tickerX = 0;
  requestAnimationFrame(() => { tickerW = track.scrollWidth / 2; });
}

$("filters").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-cat]");
  if (!b) return;
  filter = b.dataset.cat;
  for (const c of $("filters").children) c.classList.toggle("active", c === b);
  applyFilter();
  hideCard();
});
$("btn-info").addEventListener("click", () => { $("info").hidden = false; });
$("info-close").addEventListener("click", () => { $("info").hidden = true; });
$("info").addEventListener("click", (e) => { if (e.target === $("info")) $("info").hidden = true; });

let weatherOn = false;
let weatherFade = 0;
$("btn-weather").addEventListener("click", () => {
  if(layers)layers.setEnabled("weather",!weatherOn);
});

// ---------- news ----------
let newsController=null,weatherController=null,newsLast=0,weatherLast=0;
async function loadNews() {
  if(!newsOn||document.hidden||newsController)return;
  const controller=new AbortController();newsController=controller;newsLast=Date.now();
  const requestedWindow=timeWindow;
  try {
    const r = await fetch("/api/news?hours="+requestedWindow, { cache: "no-store",signal:AbortSignal.any ? AbortSignal.any([controller.signal,AbortSignal.timeout(20000)]) : controller.signal });
    const d = await r.json();
    if (!r.ok || !Array.isArray(d.stories)) throw new Error(d.error || "no stories");
    if(controller.signal.aborted||!newsOn||document.hidden||requestedWindow!==timeWindow)return;
    stories = d.stories;
    assignCountries();
    newsUpdated = d.updated;
    newsCoverage=d.coverage||null;
    timeLoading=false;
    unlocated = d.unlocated || [];
    newsError = false;
    buildMarkers();
    updateNewsStatus();
    if (!$("country-picker").hidden && countries.length) renderCountryList();
    $("live-pill").classList.remove("off");
  } catch (err) {
    if(controller.signal.aborted){if(!newsController||newsController===controller)newsLast=0;return;}
    timeLoading=false;
    newsError = true;
    $("live-pill").classList.add("off");
    updateNewsStatus();
    if (!stories.length) buildTicker();
  } finally {if(newsController===controller)newsController=null;}
}

// ---------- weather ----------
const GIBS = "https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&SRS=EPSG:4326&BBOX=-180,-90,180,90&WIDTH=2048&HEIGHT=1024&";
function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const signal=url.startsWith(GIBS)?weatherController?.signal:null;
    if(signal?.aborted){reject(new Error("aborted"));return;}
    img.crossOrigin = "anonymous";
    const abort=()=>{img.src="";reject(new Error("aborted"));};
    const done=()=>signal?.removeEventListener("abort",abort);
    img.onload = () => {done();resolve(img);};
    img.onerror = () => {done();reject(new Error("image failed"));};
    signal?.addEventListener("abort",abort,{once:true});
    img.src = url;
  });
}
const isoDay = (off) => new Date(Date.now() - off * 86400e3).toISOString().slice(0, 10);
const fmtDay = (iso) => new Date(iso + "T12:00:00Z").toLocaleDateString([], { month: "short", day: "numeric", timeZone: "UTC" });
let baseSmall = null;
async function getBaseSmall() {
  if (baseSmall) return baseSmall;
  const img = await loadImage("/earth/tex/day-2k.webp");
  const c = document.createElement("canvas");
  c.width = 2048; c.height = 1024;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, 2048, 1024);
  baseSmall = ctx.getImageData(0, 0, 2048, 1024).data;
  return baseSmall;
}

async function loadWeather(signal) {
  const status = $("weather-status");
  let viirs = null, viirsDay = null;
  for (const off of [1, 2, 3]) {
    if(signal.aborted)return;
    const day = isoDay(off);
    try { viirs = await loadImage(GIBS + "LAYERS=VIIRS_NOAA20_CorrectedReflectance_TrueColor&FORMAT=image/jpeg&TIME=" + day); viirsDay = day; break; } catch {}
  }
  let imerg = null, imergTime = null;
  for (const offH of [8, 12, 18, 24, 30]) {
    if(signal.aborted)return;
    const t = new Date(Date.now() - offH * 3600e3);
    t.setUTCMinutes(0, 0, 0);
    const iso = t.toISOString().slice(0, 19) + "Z";
    try { imerg = await loadImage(GIBS + "LAYERS=IMERG_Precipitation_Rate_30min&FORMAT=image/png&TIME=" + iso); imergTime = t; break; } catch {}
  }
  if(signal.aborted)return;
  if (!viirs && !imerg) { status.textContent = "Live satellite weather unavailable right now"; return; }
  const W = 2048, H = 1024;
  const cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  const out = ctx.createImageData(W, H);
  const o = out.data;
  for (let j = 0; j < o.length; j += 4) { o[j] = 255; o[j + 1] = 255; o[j + 2] = 255; o[j + 3] = 0; }
  if (viirs) {
    const base = await getBaseSmall();
    if(signal.aborted)return;
    ctx.drawImage(viirs, 0, 0, W, H);
    const v = ctx.getImageData(0, 0, W, H).data;
    for (let i = 0; i < W * H; i++) {
      const j = i * 4;
      const r = v[j] / 255, g = v[j + 1] / 255, b = v[j + 2] / 255;
      const lv = 0.3 * r + 0.59 * g + 0.11 * b;
      const lb = (0.3 * base[j] + 0.59 * base[j + 1] + 0.11 * base[j + 2]) / 255;
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      const valid = Math.max(r, g, b) > 0.03;
      let c = Math.min(1, Math.max(0, (lv - lb - 0.1) / 0.28)) * Math.min(1, Math.max(0, (0.35 - sat) / 0.2));
      c *= Math.min(1, Math.max(0, (0.75 - lb) / 0.3));
      if (!valid) c = 0;
      const shade = 0.84 + 0.16 * lv;
      o[j] = 255 * shade; o[j + 1] = 255 * shade; o[j + 2] = 255 * shade;
      o[j + 3] = Math.round(Math.pow(c, 1.05) * 200);
    }
  }
  if (imerg) {
    const pc = document.createElement("canvas");
    pc.width = W; pc.height = H;
    const pctx = pc.getContext("2d", { willReadFrequently: true });
    pctx.drawImage(imerg, 0, 0, W, H);
    const p = pctx.getImageData(0, 0, W, H).data;
    for (let i = 0; i < W * H; i++) {
      const j = i * 4;
      if (p[j + 3] < 20) continue;
      const r = p[j], g = p[j + 1], b = p[j + 2];
      if (Math.abs(r - g) < 12 && Math.abs(g - b) < 12) continue;
      const heavy = r > 180 && g < 150;
      o[j] = heavy ? 255 : 110; o[j + 1] = heavy ? 165 : 210; o[j + 2] = 255;
      o[j + 3] = Math.max(o[j + 3], heavy ? 170 : 120);
    }
  }
  ctx.putImageData(out, 0, 0);
  const soft = document.createElement("canvas");
  soft.width = W; soft.height = H;
  const sctx = soft.getContext("2d");
  sctx.filter = "blur(1.2px)";
  sctx.drawImage(cv, 0, 0);
  const tex = new THREE.CanvasTexture(soft);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  if (cloudUniforms.uCloud.value) cloudUniforms.uCloud.value.dispose();
  tex.wrapS = THREE.RepeatWrapping;
  cloudUniforms.uCloud.value = tex;
  earthUniforms.uCloudShadow.value = tex;
  clouds.visible = true;
  const parts = [];
  if (viirs) parts.push("Clouds: satellite " + fmtDay(viirsDay)); else parts.push("Cloud mosaic unavailable");
  if (imerg) parts.push("Rain: satellite " + imergTime.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }));
  status.textContent = parts.join(" · ");
  window.__earthWeather = { viirsDay, imerg: !!imerg };
}


async function refreshWeather() {
  if(!weatherOn||document.hidden||weatherController)return;
  const controller=new AbortController();
  weatherController=controller;weatherLast=Date.now();
  $("weather-status").textContent="Loading live satellite weather…";
  try {await loadWeather(controller.signal);}
  catch {
    if(controller.signal.aborted)weatherLast=0;
    else $("weather-status").textContent="Live satellite weather unavailable right now";
  } finally {
    if(controller.signal.aborted)weatherLast=0;
    weatherController=null;
    if(!weatherOn)$("weather-status").textContent="Weather is off";
  }
}

// ---------- country picker ----------
let countries = [];
let countryByCode = new Map();
let countryByName = new Map();
let countriesPromise = null;
let selectedCountry = null;
let newsUpdated = null;
let countryHighlight = null;
let countryGlow = null;

function flagEmoji(code) {
  return String.fromCodePoint(...[...code].map((ch) => 127397 + ch.charCodeAt(0)));
}
function normalizeSearch(s) {
  return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}
const TIME_WINDOWS={1:"Last hour",6:"Last 6 hours",24:"Last 24 hours",72:"Last 3 days"};
let timeWindow=24,newsCoverage=null,timeLoading=false;
function matchesTime(s) {
  const t=storyMillis(s);
  if(!Number.isFinite(t))return timeWindow===72;
  return Date.now()-t<=timeWindow*3600000;
}
function matchesFilter(s) {
  return matchesTime(s) && (filter === "all" || s.category === filter) && (!selectedCountry || s.country === selectedCountry.code);
}
function changeTimeWindow(hours) {
  if(!TIME_WINDOWS[hours]||hours===timeWindow)return;
  timeWindow=hours;
  for(const b of document.querySelectorAll("[data-time-window]")) {
    const active=Number(b.dataset.timeWindow)===hours;
    b.classList.toggle("active",active);b.setAttribute("aria-pressed",String(active));
  }
  hideCard();
  if(newsController){newsController.abort();newsController=null;}
  timeLoading=newsOn;
  newsLast=0;
  applyFilter();
  if(!$("country-picker").hidden&&countries.length)renderCountryList();
  loadNews();
}
function initTimePicker() {
  const list=document.querySelector("#layers-panel .layers-list");
  if(!list)return;
  const section=document.createElement("div");section.id="news-time-filter";
  const h=document.createElement("h3");h.className="menu-section";h.textContent="News time";
  const group=document.createElement("div");group.className="time-options";group.setAttribute("role","group");group.setAttribute("aria-label","News time window");
  const labels={1:"Last hour",6:"6 hours",24:"24 hours",72:"3 days"};
  for(const hours of [1,6,24,72]) {
    const b=document.createElement("button");b.type="button";b.className="chip"+(hours===timeWindow?" active":"");
    b.dataset.timeWindow=String(hours);b.textContent=labels[hours];
    b.setAttribute("aria-label",TIME_WINDOWS[hours]);b.setAttribute("aria-pressed",String(hours===timeWindow));
    b.addEventListener("click",()=>changeTimeWindow(hours));group.appendChild(b);
  }
  const note=document.createElement("p");note.id="time-note";note.className="status";
  section.append(h,group,note);
  list.insertBefore(section,list.firstChild);

  setInterval(()=>{
    if(document.hidden)return;
    for(const el of document.querySelectorAll("[data-story-time]")) {
      const text=el.dataset.storyTime?timeAgo(Number(el.dataset.storyTime)):"Time unknown";
      if(el.textContent!==text)el.textContent=text;
    }
    const signature=timeWindow+":"+[...stories,...unlocated].map(s=>matchesTime(s)?"1":"0").join("");
    if(lastTimeSignature&&signature!==lastTimeSignature) {
      const x=tickerX;
      applyFilter();
      tickerX=x;
      if(!$("country-picker").hidden&&countries.length)renderCountryList();
    } else updateNewsStatus();
    lastTimeSignature=signature;
  },15000);
}
let lastTimeSignature="";
function resolveCountry(s) {
  if (s.country || !s.place || !countryByName.size) return s.country || null;
  const name = s.place.trim();
  if (countryByName.has(name)) return countryByName.get(name);
  const parts = name.split(", ");
  return countryByName.get(parts[parts.length - 1].trim()) || null;
}
function assignCountries() {
  for (const s of stories) if (!s.country) s.country = resolveCountry(s);
}
function loadCountries() {
  if (!countriesPromise) {
    countriesPromise = fetch("/earth/countries.json").then((r) => {
      if (!r.ok) throw new Error("countries unavailable");
      return r.json();
    }).then((data) => {
      countries = data;
      countryByCode = new Map(data.map((c) => [c.code, c]));
      countryByName = new Map();
      for (const c of data) {
        countryByName.set(c.name, c.code);
        for (const n of c.names || []) countryByName.set(n, c.code);
        c.search = normalizeSearch([c.name, c.code, c.capital, c.alt, ...(c.names || [])].join(" "));
      }
      assignCountries();
      return data;
    }).catch((err) => { countriesPromise = null; throw err; });
  }
  return countriesPromise;
}

function emptyCountryMessage() {
  if (!selectedCountry) return "";
  const total = stories.filter((s) => s.country === selectedCountry.code && matchesTime(s)).length;
  if (!total) return "There are no news stories in " + selectedCountry.name + " for this time window. Try a longer window or another country.";
  return "There are no current " + (CAT_LABEL[filter] || filter).toLowerCase() + " stories in " + selectedCountry.name + ". Try another topic.";
}

function updateNewsStatus() {
  $("country-clear").hidden = !selectedCountry;
  const visible=stories.filter(matchesFilter);
  const n=visible.length;
  const empty=$("country-empty");
  empty.hidden=true;
  const topic=filter==="all"?"":CAT_LABEL[filter].toLowerCase()+" ";
  const period={1:"last hour",6:"last 6 hours",24:"last 24 hours",72:"last 3 days"}[timeWindow];
  let sparse="";
  const now=Date.now();
  if(timeWindow===72) {
    const available=[...stories,...unlocated].filter(matchesFilter);
    const day2=available.filter(s=>{const a=now-storyMillis(s);return a>24*3600000&&a<=48*3600000;}).length;
    const day3=available.filter(s=>{const a=now-storyMillis(s);return a>48*3600000&&a<=72*3600000;}).length;
    if(day2<20||day3<20)sparse="Older news coverage is limited: "+day2+" stories from 1–2 days ago and "+day3+" from 2–3 days ago. The saved history is temporary and may not cover all 3 days.";
  }
  if(newsUpdated) {
    let message=n+" live "+topic+(n===1?"story":"stories");
    if(selectedCountry)message+=" in "+selectedCountry.name;
    else message+=" at "+new Set(visible.map(s=>s.place)).size+" places";
    message+=" · "+period;
    if(timeLoading)message+=" · loading…";
    if($("news-status").textContent!==message)$("news-status").textContent=message;
    const refreshed=storyMillis(newsUpdated);
    const updated=Number.isFinite(refreshed)?"Updated "+timeAgo(refreshed):"Update time unknown";
    const line=updated+" · refreshes every 5 min"+(newsError?" · refresh failed":"");
    if($("news-updated").textContent!==line)$("news-updated").textContent=line;
    if(selectedCountry&&!n&&!timeLoading){empty.textContent=emptyCountryMessage();empty.hidden=false;}
  } else if(newsError) {
    $("news-status").textContent="Live news unavailable right now. Retrying…";
  }
  const notice=$("news-coverage");
  const show=newsUpdated&&!timeLoading?sparse:"";
  notice.hidden=!show;
  // Keep the header compact; the full explanation is available in the menu.
  notice.textContent=show?"Limited older news · see Menu":"";
  const note=$("time-note");
  if(note)note.textContent=timeLoading?"Loading stories…":show||
    (timeWindow===72?"Includes older stories still in current feeds, sampled GDELT archives, and stories saved by this server. History is not permanent.":
    "Showing stories published in the "+period+". Stories without a valid date appear in 3 days.");
  const selectedHeading=document.getElementById("header-country");
  if(selectedHeading) {
    selectedHeading.textContent=selectedCountry?flagEmoji(selectedCountry.code)+" "+selectedCountry.name:"";
    selectedHeading.hidden=!selectedCountry;
  }
  const label = $("country-label");
  label.textContent = selectedCountry ? flagEmoji(selectedCountry.code) + " " + selectedCountry.name : "📍 Country";
  $("btn-country").classList.toggle("active", !!selectedCountry);
}

function countryDistance(c) {
  const halfV = camera.fov * DEG / 2;
  const halfH = Math.atan(Math.tan(halfV) * camera.aspect);
  const beta = Math.min(halfV, halfH) * 0.78;
  const a = Math.min(c.r, 80) * DEG;
  const d = Math.cos(a) + Math.sin(a) / Math.tan(beta);
  return THREE.MathUtils.clamp(d, 1.32, Math.max(fitHomeDist() * 1.15, 4));
}

function clearCountryHighlight() {
  if (!countryHighlight) return;
  globe.remove(countryHighlight);
  countryHighlight.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
  countryHighlight = null;
  countryGlow = null;
}

function showCountryHighlight(c) {
  clearCountryHighlight();
  const group = new THREE.Group();
  const seg = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), p = new THREE.Vector3(), prev = new THREE.Vector3();
  for (const ring of c.rings || []) {
    for (let i = 0; i + 3 < ring.length; i += 2) {
      latLonToVec3(ring[i], ring[i + 1], 1, a);
      latLonToVec3(ring[i + 2], ring[i + 3], 1, b);
      const angle = a.angleTo(b);
      if (angle > 0.6) continue;
      const steps = Math.max(1, Math.ceil(angle / 0.025));
      prev.copy(a);
      for (let j = 1; j <= steps; j++) {
        p.copy(a).lerp(b, j / steps).setLength(1);
        seg.push(prev.x, prev.y, prev.z, p.x, p.y, p.z);
        prev.copy(p);
      }
    }
  }
  if (seg.length) {
    const lines=createBorderMesh(seg,{color:[0.498,0.906,1.0],opacity:.95,width:1.5});
    lines.renderOrder=5;
    group.add(lines);
  }
  // soft glowing disc over the country
  const radius = Math.min(Math.max(c.r, 2.5), 45) * DEG * 1.35;
  const center = latLonToVec3(c.lat, c.lon, 1);
  const glowMat = new THREE.ShaderMaterial({
    uniforms: { uCenter: { value: center }, uRadius: { value: radius }, uTime: { value: 0 } },
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
    vertexShader: "varying vec3 vP; varying float vFacing; void main(){ vP = normalize(position); vec4 w=modelMatrix*vec4(position,1.0); vFacing=dot(normalize(w.xyz),cameraPosition-w.xyz); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
    fragmentShader: "varying float vFacing; uniform vec3 uCenter; uniform float uRadius; uniform float uTime; varying vec3 vP; void main(){ float d = acos(clamp(dot(normalize(vP),uCenter),-1.0,1.0)) / uRadius; if(d>1.0 || vFacing<=0.0) discard; float a = (1.0-d)*(1.0-d)*(0.28+0.06*sin(uTime*1.6)); gl_FragColor=vec4(vec3(0.25,0.75,1.0)*a,a); }",
  });
  const glow = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), glowMat);
  glow.renderOrder = 4;
  group.add(glow);
  countryGlow = glow;
  countryHighlight = group;
  globe.add(group);
}

function selectCountry(code) {
  selectedCountry = code ? countryByCode.get(code) || null : null;
  closeCountryPicker();
  hideCard();
  if (selectedCountry) {
    showCountryHighlight(selectedCountry);
    const c = selectedCountry;
    flyTo(THREE.MathUtils.clamp(c.lat, -80, 80), c.lon, countryDistance(c));
  } else {
    clearCountryHighlight();
    flyTo(HOME.lat, HOME.lon, fitHomeDist());
  }
  applyFilter();
}

function renderCountryList() {
  const list = $("country-list");
  const q = normalizeSearch($("country-search").value);
  const counts = new Map();
  for (const s of stories) {
    if (s.country && matchesTime(s) && (filter === "all" || s.category === filter)) counts.set(s.country, (counts.get(s.country) || 0) + 1);
  }
  const total = [...counts.values()].reduce((x, y) => x + y, 0);
  $("country-subtitle").textContent = filter === "all" ? "Live story counts for each country" : "Live " + CAT_LABEL[filter].toLowerCase() + " story counts for each country";
  const frag = document.createDocumentFragment();
  const make = (c) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "country-item";
    b.dataset.country = c ? c.code : "";
    const n = c ? (counts.get(c.code) || 0) : total;
    if (n) b.classList.add("has-stories");
    const active = c ? selectedCountry && selectedCountry.code === c.code : !selectedCountry;
    if (active) { b.classList.add("selected"); b.setAttribute("aria-current", "true"); }
    const f = document.createElement("span"); f.className = "country-flag"; f.textContent = c ? flagEmoji(c.code) : "🌍"; f.setAttribute("aria-hidden", "true");
    const name = document.createElement("span"); name.className = "country-name"; name.textContent = c ? c.name : "All countries";
    const count = document.createElement("span"); count.className = "country-count"; count.textContent = n; count.setAttribute("aria-label", n + (n === 1 ? " story" : " stories"));
    b.append(f, name, count);
    return b;
  };
  if (!q || "all countries".includes(q)) frag.appendChild(make(null));
  const found = countries.filter((c) => {
    if (!q) return true;
    if (c.search.includes(normalizeSearch(c.name)) && normalizeSearch(c.name).includes(q)) return true;
    if (q.length <= 2) return normalizeSearch(c.code) === q || normalizeSearch(c.name).startsWith(q) || normalizeSearch(c.alt || "").split(/\s+/).includes(q);
    return c.search.includes(q);
  });
  found.sort((a, b) => {
    const ca = counts.get(a.code) || 0, cb = counts.get(b.code) || 0;
    if (!!ca !== !!cb) return ca ? -1 : 1;
    if (q) {
      const pa = normalizeSearch(a.name).startsWith(q), pb = normalizeSearch(b.name).startsWith(q);
      if (pa !== pb) return pa ? -1 : 1;
    }
    return cb - ca || a.name.localeCompare(b.name);
  });
  for (const c of found) frag.appendChild(make(c));
  if (!found.length) {
    const none = document.createElement("p");
    none.className = "country-none";
    none.textContent = "No countries match your search.";
    frag.appendChild(none);
  }
  list.replaceChildren(frag);
  list.scrollTop = 0;
}

async function openCountryPicker() {
  const picker = $("country-picker");
  picker.hidden = false;
  $("btn-country").setAttribute("aria-expanded", "true");
  $("country-search").value = "";
  $("country-list").innerHTML = '<p class="country-none">Loading countries…</p>';
  syncCountryViewport();
  if (!window.matchMedia("(pointer: coarse)").matches) $("country-search").focus();
  else $("country-picker").querySelector(".country-panel").focus({ preventScroll: true });
  try {
    await loadCountries();
    if (!picker.hidden) renderCountryList();
  } catch {
    $("country-list").innerHTML = '<p class="country-none">The country list could not be loaded. Close this and try again.</p>';
  }
}
function closeCountryPicker() {
  const picker = $("country-picker");
  if (picker.hidden) return;
  $("country-search").blur();
  picker.hidden = true;
  $("btn-country").setAttribute("aria-expanded", "false");
  $("btn-country").focus({ preventScroll: true });
}
function syncCountryViewport() {
  const picker = $("country-picker");
  const vv = window.visualViewport;
  if (vv) {
    picker.style.height = vv.height + "px";
    picker.style.top = vv.offsetTop + "px";
  }
}

$("btn-country").addEventListener("click", openCountryPicker);
$("country-close").addEventListener("click", closeCountryPicker);
$("country-clear").addEventListener("click", () => selectCountry(null));
$("country-picker").addEventListener("click", (e) => { if (e.target === $("country-picker")) closeCountryPicker(); });
$("country-list").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-country]");
  if (b) selectCountry(b.dataset.country || null);
});
$("country-search").addEventListener("input", () => { if (countries.length) renderCountryList(); });
$("country-picker").addEventListener("keydown", (e) => {
  const items = [...$("country-list").querySelectorAll("button")];
  const i = items.indexOf(document.activeElement);
  if (e.key === "Escape") { e.preventDefault(); closeCountryPicker(); }
  else if (e.key === "ArrowDown") { e.preventDefault(); const n = items[Math.min(items.length - 1, i + 1)]; if (n) { n.focus(); n.scrollIntoView({ block: "nearest" }); } }
  else if (e.key === "ArrowUp") { e.preventDefault(); if (i <= 0) $("country-search").focus(); else { items[i - 1].focus(); items[i - 1].scrollIntoView({ block: "nearest" }); } }
  else if (e.key === "Enter" && document.activeElement === $("country-search")) {
    e.preventDefault();
    const q = $("country-search").value.trim();
    const first = items.find((b) => b.dataset.country) ;
    if (q && first) first.click();
  } else if (e.key === "Tab") {
    const focusable = [...$("country-picker").querySelectorAll("button, input")].filter((x) => !x.disabled);
    if (!focusable.length) return;
    if (e.shiftKey && document.activeElement === focusable[0]) { e.preventDefault(); focusable[focusable.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === focusable[focusable.length - 1]) { e.preventDefault(); focusable[0].focus(); }
  }
});
if (window.visualViewport) {
  window.visualViewport.addEventListener("resize", syncCountryViewport);
  window.visualViewport.addEventListener("scroll", syncCountryViewport);
}

async function init() {
  HOME.dist = fitHomeDist();
  view.dist = goal.dist = HOME.dist;
  try {
    const [day, night, spec, normal] = await Promise.all([
      loadTex(texPath("day"), true), loadTex(texPath("night"), true), loadTex(texPath("spec"), false), loadTex(texPath("norm"), false),
    ]);
    earthUniforms.uDay.value = day;
    earthUniforms.uNight.value = night;
    earthUniforms.uSpec.value = spec;
    earthUniforms.uNormal.value = normal;
  } catch (e) { console.error("texture load failed", e); }
  detail = createDetail({ scene: globe, camera, renderer, earthMat, isPhone, latLonToVec3 });
  layers = createLayers({
    scene: globe, camera, renderer, isPhone, latLonToVec3, view,
    setNews: (on) => {
      newsOn=on;
      if(!on){newsController?.abort();hideCard();if(newsClusters)newsClusters.clear();}
      else if(!newsLast||Date.now()-newsLast>=5*60_000)loadNews();
      applyFilter();
    },
    flyTo,
    hideNews: hideCard,
    newsDistance: (x,y) => {
      if(!newsOn||!newsClusters)return Infinity;
      const h=newsClusters.hit(x,y);
      return h?h.distance:Infinity;
    },
    weather: {
      get: () => weatherOn,
      set: (on) => {
        weatherOn=on;$("btn-weather").setAttribute("aria-pressed",String(on));
        if(on){if(!weatherLast||Date.now()-weatherLast>=30*60_000)refreshWeather();}
        else weatherController?.abort();
      }
    },
    heightAt: detailHeight,
  });
  window.EARTH={
    scene,camera,globe,renderer,R:1,
    view,THREE,latLonToVec3,surfaceRadius,
    heightAt:detailHeight,
    get quality(){return qualityLevel;},
    menu:document.querySelector("#layers-panel .layers-list"),
    get clusters(){return [...(newsOn&&newsClusters?newsClusters.current:[]),...(layers?.visibleClusters?.()||[])];}
  };
  window.dispatchEvent(new CustomEvent("earth:ready",{detail:window.EARTH}));
  initTimePicker();
  initEarthLabels(window.EARTH);
  window.__earth.layers = layers;
  window.__earth.detail = () => detail.stats();
  window.__earth.setView = (lat,lon,dist) => {
    flying=null; vel.lat=vel.lon=0;
    Object.assign(view,{lat,lon,dist}); Object.assign(goal,{lat,lon,dist});
    lastInteract=performance.now()/1000;
  };
  $("loading").classList.add("done");
  loadNews();
  $("weather-status").textContent="Weather is off";
  setInterval(() => {
    if(document.hidden)return;
    if(newsOn&&(!newsLast||Date.now()-newsLast>=5*60_000))loadNews();
    if(weatherOn&&(!weatherLast||Date.now()-weatherLast>=30*60_000))refreshWeather();
  },15000);
  document.addEventListener("visibilitychange",()=>{
    if(document.hidden) {
      newsController?.abort();weatherController?.abort();
    } else {
      qualityTime=0;qualityFrames=0;clock.getDelta();
      if(newsOn&&(!newsLast||Date.now()-newsLast>=5*60_000))loadNews();
      if(weatherOn&&(!weatherLast||Date.now()-weatherLast>=30*60_000))refreshWeather();
    }
  });
  setInterval(() => sunDirection(new Date(), sunDir), 60_000);
}
init();

window.__earth = {
  get stories() { return stories; },
  get clusters() { return clusters.length; },
  get country() { return selectedCountry && selectedCountry.code; },
  visibleCountries: () => clusters.filter((c) => c.visible).map((c) => c.items.filter(matchesFilter).map((s) => s.country)),
  get highlight() { return !!countryHighlight; },
  view, goal,
  screenClusters:()=>newsClusters?newsClusters.current.map(c=>({lat:c.lat,lon:c.lon,count:c.items.length,places:c.places,...newsClusters.project(c,30)})):[],
  info: () => ({ textures: renderer.info.memory.textures, geometries: renderer.info.memory.geometries, calls: renderer.info.render.calls }),
  project: (lat, lon) => { const v = globe.localToWorld(latLonToVec3(lat, lon, surfaceRadius(lat,lon))); const front = v.dot(camera.position.clone().sub(v)) > 0; v.project(camera); return { x: (v.x * 0.5 + 0.5) * innerWidth, y: (-v.y * 0.5 + 0.5) * innerHeight, front }; },
};

const clock = new THREE.Clock();
let elapsed = 0;
let qualityLevel=0,qualityTime=0,qualityFrames=0,goodWindows=0;
const maxPixelRatio=Math.min(window.devicePixelRatio||1,isPhone?1.75:2);
function setQuality(level) {
  qualityLevel=THREE.MathUtils.clamp(level,0,3);
  const factors=[1,.78,.58,.45];
  const ratio=Math.max(Math.min(maxPixelRatio,.6),maxPixelRatio*factors[qualityLevel]);
  renderer.setPixelRatio(ratio);
  renderer.setSize(window.innerWidth,window.innerHeight);
  markerUniforms.uPixelRatio.value=ratio;
  detail?.setQuality(qualityLevel);
  const fraction=[1,.7,.45,.28][qualityLevel];
  layers?.setQuality(fraction);
  const stars=scene.children.find(o=>o.isPoints&&o.material?.isPointsMaterial);
  if(stars)stars.geometry.setDrawRange(0,Math.floor(2600*fraction));
}
function adaptQuality(dt) {
  if(!layers||elapsed<3||dt<=0)return;
  qualityTime+=dt;qualityFrames++;
  if(qualityTime<3)return;
  const fps=qualityFrames/qualityTime;
  qualityTime=0;qualityFrames=0;
  window.__earth.fps=Math.round(fps);
  if(fps<32) {
    goodWindows=0;
    if(qualityLevel<3)setQuality(qualityLevel+1);
  } else if(fps>55) {
    goodWindows++;
    if(goodWindows>=5&&qualityLevel>0){goodWindows=0;setQuality(qualityLevel-1);}
  } else goodWindows=0;
  window.__earth.quality={level:qualityLevel,pixelRatio:renderer.getPixelRatio()};
}
function animate() {
  requestAnimationFrame(animate);
  const rawDt = clock.getDelta();
  if(document.hidden)return;
  const dt = Math.min(rawDt, 0.25);
  adaptQuality(rawDt);
  elapsed += dt;
  const now = performance.now() / 1000;
  if (flying) {
    flying.t += Math.max(dt, (performance.now() - flying.last) / 1000);
    flying.last = performance.now();
    const k = Math.min(1, flying.t / flying.dur);
    const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    const arc = Math.sin(Math.PI * k) * 0.5;
    view.lat = goal.lat = flying.lat0 + (flying.lat1 - flying.lat0) * e;
    view.lon = goal.lon = flying.lon0 + (flying.lon1 - flying.lon0) * e;
    if (flying.d0 < 1.5 || flying.d1 < 1.5) {
      const a0 = Math.max(0.001, flying.d0 - 1), a1 = Math.max(0.001, flying.d1 - 1);
      const angular = Math.abs(flying.lon1-flying.lon0) * Math.PI / 180 * Math.cos(view.lat*DEG) + Math.abs(flying.lat1-flying.lat0)*DEG;
      const lift = Math.min(0.5, angular * 0.5) * Math.sin(Math.PI*k);
      view.dist = goal.dist = 1 + Math.exp(Math.log(a0) + (Math.log(a1)-Math.log(a0))*e) + lift;
    } else view.dist = goal.dist = flying.d0 + (flying.d1 - flying.d0) * e + arc;
    if (k >= 1) flying = null;
  } else {
    if (pointers.size === 0) {
      goal.lon += vel.lon; goal.lat = THREE.MathUtils.clamp(goal.lat + vel.lat, -85, 85);
      const damp = Math.exp(-dt * 2.6);
      vel.lon *= damp; vel.lat *= damp;
      if (!selectedCountry && now - lastInteract > 6 && Math.abs(vel.lon) < 0.002) goal.lon += dt * 1.6 * THREE.MathUtils.clamp((view.dist-1)/1.5,0,1);
    }
    const s = 1 - Math.exp(-dt * 9);
    view.lat += (goal.lat - view.lat) * s;
    const dl = ((goal.lon - view.lon + 540) % 360) - 180;
    view.lon += dl * s;
    const za = Math.log(Math.max(0.0001,view.dist-1)), zb = Math.log(Math.max(0.0001,goal.dist-1));
    view.dist = 1 + Math.exp(za + (zb-za)*(1-Math.exp(-dt*7)));
  }
  updateCamera();
  if (detail) detail.update(dt, view);
  clouds.rotation.y = 0;
  const closeCloud = THREE.MathUtils.smoothstep(view.dist, 1.12, 1.65);
  const targetOp = weatherOn && cloudUniforms.uCloud.value ? 1 : 0;
  weatherFade += (targetOp - weatherFade) * (1 - Math.exp(-dt * 3));
  cloudUniforms.uOpacity.value = weatherFade * closeCloud;
  clouds.visible = !!cloudUniforms.uCloud.value && view.dist > 1.025 && cloudUniforms.uOpacity.value > .002;
  earthUniforms.uCloudAngle.value = clouds.rotation.y;
  earthUniforms.uTime.value = elapsed;
  earthUniforms.uShadowStrength.value = cloudUniforms.uOpacity.value;
  atmosphere.visible = view.dist > 1.025;
  glass.visible = view.dist > 1.15;
  glassMat.uniforms.uFade.value = THREE.MathUtils.smoothstep(view.dist,1.15,2.2);
  halo.visible = view.dist > 1.15;
  haloMat.uniforms.uFade.value = THREE.MathUtils.smoothstep(view.dist,1.15,2.0);

  const alt = view.dist - 1;
  if (markerPoints) {
    markerPoints.visible = false;
    updateNewsClusters(dt);
  }
  if (countryHighlight) {
    countryHighlight.scale.setScalar(1);
    countryHighlight.userData.age = (countryHighlight.userData.age ?? 1) + dt;
    if (countryHighlight.userData.age > 0.25) {
      countryHighlight.userData.age = 0;
      countryHighlight.traverse((o) => {
        if (!o.userData.border) return;
        const pos = o.geometry.getAttribute("position");
        for (let i=0;i<pos.count;i++) {
          countryDir.fromBufferAttribute(pos,i).normalize();
          const [lat,lon] = surfaceLatLon(countryDir);
          countryDir.multiplyScalar(surfaceRadius(lat,lon));
          pos.setXYZ(i,countryDir.x,countryDir.y,countryDir.z);
        }
        pos.needsUpdate=true;
        updateBorderOther(o.geometry);
      });
    }
  }
  markerUniforms.uCamera.value.copy(camera.position);
  if (layers) layers.update(dt,elapsed);
  earthUniforms.uCamPos.value.copy(camera.position);
  cloudUniforms.uCamPos.value.copy(camera.position);
  markerUniforms.uTime.value = elapsed;
  markerUniforms.uCamDist.value = view.dist;
  const track = $("ticker-track");
  if (tickerW > 0) {
    tickerX -= dt * 38;
    if (-tickerX >= tickerW) tickerX += tickerW;
    track.style.transform = "translateX(" + tickerX + "px)";
  }
  if (countryGlow) countryGlow.material.uniforms.uTime.value = elapsed;
  renderer.render(scene, camera);
}
animate();

window.addEventListener("resize", () => {
  clusterDirty=true;
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
