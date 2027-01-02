import * as THREE from "three";
import { createViewLeaves } from "./leaves.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

// ---------------------------------------------------------------------------
// Wiki Mind: a living 3D tree grown by live Wikipedia edits.
// Geometry lives in fixed-size ring buffers, so memory never grows.
// ---------------------------------------------------------------------------

const MAX_BRANCH = 2600;   // branch slots (ring buffer)
const RINGS = 8;           // samples along each branch curve
const RAD = 7;             // radial segments of each tube
const MAX_BLOOM = 700;     // glow sprites (tips, buds, flowers)
const MAX_PARTICLES = 900;

const stage = document.getElementById("stage");
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance", alpha: false });
const DPR = Math.min(window.devicePixelRatio || 1, 2);
renderer.setPixelRatio(DPR);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.outputColorSpace = THREE.SRGBColorSpace;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x03040a);
scene.fog = new THREE.FogExp2(0x03040a, 0.018);

const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 400);

// ---- background gradient dome ------------------------------------------------
{
  const geo = new THREE.SphereGeometry(300, 32, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {},
    vertexShader: "varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
    fragmentShader: "varying vec3 vP; void main(){ float h = normalize(vP).y; vec3 top = vec3(0.012,0.016,0.045); vec3 mid = vec3(0.035,0.03,0.10); vec3 bot = vec3(0.02,0.05,0.08); vec3 c = h > 0.0 ? mix(mid, top, h) : mix(mid, bot, -h); gl_FragColor = vec4(c,1.0); }",
  });
  const dome = new THREE.Mesh(geo, mat);
  dome.frustumCulled = false;
  scene.add(dome);
  scene.userData.dome = dome;
}

// ---- branch tubes -------------------------------------------------------------
const vpb = (RINGS + 1) * (RAD + 1);
const ipb = RINGS * RAD * 6;
const bCount = MAX_BRANCH * vpb;
const bPos = new Float32Array(bCount * 3);
const bNrm = new Float32Array(bCount * 3);
const bCol = new Float32Array(bCount * 3);
const bPar = new Float32Array(bCount * 4); // along, birth, growDur, kind
const bIdx = new Uint32Array(MAX_BRANCH * ipb);
for (let b = 0; b < MAX_BRANCH; b++) {
  const vo = b * vpb;
  let k = b * ipb;
  for (let r = 0; r < RINGS; r++) for (let s = 0; s < RAD; s++) {
    const a = vo + r * (RAD + 1) + s, c = a + RAD + 1;
    bIdx[k++] = a; bIdx[k++] = c; bIdx[k++] = a + 1;
    bIdx[k++] = a + 1; bIdx[k++] = c; bIdx[k++] = c + 1;
  }
}
const branchGeo = new THREE.BufferGeometry();
branchGeo.setAttribute("position", new THREE.BufferAttribute(bPos, 3).setUsage(THREE.DynamicDrawUsage));
branchGeo.setAttribute("normal", new THREE.BufferAttribute(bNrm, 3).setUsage(THREE.DynamicDrawUsage));
branchGeo.setAttribute("color", new THREE.BufferAttribute(bCol, 3).setUsage(THREE.DynamicDrawUsage));
branchGeo.setAttribute("aPar", new THREE.BufferAttribute(bPar, 4).setUsage(THREE.DynamicDrawUsage));
branchGeo.setIndex(new THREE.BufferAttribute(bIdx, 1));
branchGeo.setDrawRange(0, 0);

// Permanent roots, trunk and primary limbs live outside the recycled branch buffer.
const MAX_SPINE = 480;
const spineGeo = new THREE.BufferGeometry();
const spinePos = new Float32Array(MAX_SPINE * vpb * 3);
const spineNrm = new Float32Array(MAX_SPINE * vpb * 3);
const spineCol = new Float32Array(MAX_SPINE * vpb * 3);
const spinePar = new Float32Array(MAX_SPINE * vpb * 4);
for (let i = 0; i < MAX_SPINE * vpb; i++) spinePar[i * 4 + 1] = -1e6;
const spineIdx = new Uint32Array(MAX_SPINE * ipb);
for (let b = 0; b < MAX_SPINE; b++) {
  for (let k = 0; k < ipb; k++) spineIdx[b * ipb + k] = bIdx[k] + b * vpb;
}
spineGeo.setAttribute("position", new THREE.BufferAttribute(spinePos, 3).setUsage(THREE.DynamicDrawUsage));
spineGeo.setAttribute("normal", new THREE.BufferAttribute(spineNrm, 3).setUsage(THREE.DynamicDrawUsage));
spineGeo.setAttribute("color", new THREE.BufferAttribute(spineCol, 3).setUsage(THREE.DynamicDrawUsage));
spineGeo.setAttribute("aPar", new THREE.BufferAttribute(spinePar, 4).setUsage(THREE.DynamicDrawUsage));
spineGeo.setIndex(new THREE.BufferAttribute(spineIdx, 1));
spineGeo.setDrawRange(0, 0);
let spineCount = 1;

const branchUniforms = { uTime: { value: 0 }, uFocusY: { value: 0 }, uFar: { value: 0 } };
const branchMat = new THREE.ShaderMaterial({
  uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, branchUniforms]),
  fog: true, vertexColors: true,
  vertexShader: /* glsl */`
    attribute vec4 aPar;
    uniform float uTime;
    varying vec3 vN; varying vec3 vV; varying vec3 vC; varying float vA; varying float vK; varying float vG; varying float vY;
    #include <fog_pars_vertex>
    void main() {
      float along = aPar.x, birth = aPar.y, dur = aPar.z;
      float g = clamp((uTime - birth) / dur, 0.0, 1.0);
      g = 1.0 - pow(1.0 - g, 3.0);
      float vis = 1.0 - smoothstep(g - 0.02, g + 0.001, along);
      if (birth < -1e5) vis = 0.0;
      vA = vis;
      vK = aPar.w;
      vG = g;
      vC = color;
      vec3 p = position;
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      vN = normalize(normalMatrix * normal);
      vV = normalize(-mv.xyz);
      vY = p.y;
      gl_Position = projectionMatrix * mv;
      #ifdef USE_FOG
  vFogDepth = -mv.z;
#endif
    }`,
  fragmentShader: /* glsl */`
    uniform float uTime;
    uniform float uFocusY;
    uniform float uFar;
    varying vec3 vN; varying vec3 vV; varying vec3 vC; varying float vA; varying float vK; varying float vG; varying float vY;
    #include <fog_pars_fragment>
    void main() {
      if (vA < 0.01) discard;
      vec3 N = normalize(vN);
      vec3 V = normalize(vV);
      float ndv = abs(dot(N, V));
      float rim = pow(1.0 - ndv, 2.2);
      vec3 L = normalize(vec3(0.4, 0.8, 0.5));
      float diff = 0.35 + 0.65 * max(dot(N, L), 0.0);
      // soft bark shading with a luminous core
      vec3 base = vC * diff * (0.55 + 0.45 * ndv);
      vec3 glow = vC * rim * 1.6;
      vec3 col = base + glow;
      // fresh growth shines brighter, then settles
      float fresh = (1.0 - smoothstep(0.0, 1.0, vG)) ;
      col += vC * fresh * 0.8 + vec3(fresh * 0.25);
      if (vK > 1.5 && vK < 2.5) col *= 0.42;            // bot edits: dimmer
      if (vK > 2.5) col = mix(col, vec3(1.0, 0.18, 0.16) * (0.5 + rim), 0.75); // reverts: red
      // old growth far below fades into the dark
      float depth = uFocusY - vY;
      col *= 1.0 - 0.55 * (1.0 - uFar) * smoothstep(6.0, 26.0, depth);
      gl_FragColor = vec4(col, 1.0);
      #include <fog_fragment>
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  side: THREE.FrontSide,
});
const branchMesh = new THREE.Mesh(branchGeo, branchMat);
branchMesh.frustumCulled = false;
scene.add(branchMesh);
const viewLeaves = createViewLeaves(scene, stage);
const spineMesh = new THREE.Mesh(spineGeo, branchMat);
spineMesh.frustumCulled = false;
scene.add(spineMesh);
function makeFarIndex(count) {
  const ts = [];
  for (let r = 0; r < RINGS; r += 2) ts.push(r);
  if (ts[ts.length - 1] !== RINGS) ts.push(RINGS);
  const ss = [];
  for (let k = 0; k < RAD; k += 2) ss.push(k);
  if (ss[ss.length - 1] > RAD - 1) ss.pop();
  if (RAD - ss[ss.length - 1] === 1) { /* last strip still closes on RAD */ }
  ss.push(RAD);
  const per = (ts.length - 1) * (ss.length - 1) * 6;
  const idx = new Uint32Array(count * per);
  let n = 0;
  for (let b = 0; b < count; b++) {
    const vo = b * vpb;
    for (let r = 0; r < ts.length - 1; r++) for (let k = 0; k < ss.length - 1; k++) {
      const a = vo + ts[r] * (RAD + 1) + ss[k];
      const a2 = vo + ts[r] * (RAD + 1) + ss[k + 1];
      const c = vo + ts[r + 1] * (RAD + 1) + ss[k];
      const c2 = vo + ts[r + 1] * (RAD + 1) + ss[k + 1];
      idx[n++] = a; idx[n++] = c; idx[n++] = a2;
      idx[n++] = a2; idx[n++] = c; idx[n++] = c2;
    }
  }
  return { attr: new THREE.BufferAttribute(idx, 1), per };
}
const nearIndex = branchGeo.index;
const nearSpineIndex = spineGeo.index;
const farIndex = makeFarIndex(MAX_BRANCH);
const farSpineIndex = makeFarIndex(MAX_SPINE);
let farLOD = false;
function setFarLOD(enabled) {
  if (enabled === farLOD) return;
  farLOD = enabled;
  branchGeo.setIndex(enabled ? farIndex.attr : nearIndex);
  spineGeo.setIndex(enabled ? farSpineIndex.attr : nearSpineIndex);
  branchGeo.setDrawRange(0, written * (enabled ? farIndex.per : ipb));
  spineGeo.setDrawRange(0, spineCount * (enabled ? farSpineIndex.per : ipb));
}

// ---- glow sprites (growing tips, buds, new-page blooms) ----------------------
const sPos = new Float32Array(MAX_BLOOM * 3);
const sCol = new Float32Array(MAX_BLOOM * 3);
const sPar = new Float32Array(MAX_BLOOM * 4); // birth, size, kind, life
for (let i = 0; i < MAX_BLOOM; i++) sPar[i * 4] = -1e6;
const sprGeo = new THREE.BufferGeometry();
sprGeo.setAttribute("position", new THREE.BufferAttribute(sPos, 3).setUsage(THREE.DynamicDrawUsage));
sprGeo.setAttribute("aCol", new THREE.BufferAttribute(sCol, 3).setUsage(THREE.DynamicDrawUsage));
sprGeo.setAttribute("aPar", new THREE.BufferAttribute(sPar, 4).setUsage(THREE.DynamicDrawUsage));
const sprMat = new THREE.ShaderMaterial({
  uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uScale: { value: 600 }, uFocusY: { value: 0 }, uFar: { value: 0 } }]),
  fog: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  vertexShader: /* glsl */`
    attribute vec3 aCol; attribute vec4 aPar;
    uniform float uTime; uniform float uScale; uniform float uFocusY; uniform float uFar;
    varying vec3 vC; varying float vI; varying float vK;
    #include <fog_pars_vertex>
    void main() {
      float age = uTime - aPar.x;
      float life = aPar.w;
      float i = 0.0;
      float size = aPar.y;
      if (aPar.x > -1e5 && age >= 0.0) {
        if (aPar.z < 0.5) {            // growing tip: bright while growing, fades after
          float t = age / life;
          i = t < 1.0 ? 1.0 : max(0.0, 1.0 - (t - 1.0) / 1.6);
          size *= 0.8 + 0.4 * sin(min(t, 1.0) * 3.14159);
        } else if (aPar.z < 1.5) {     // bud at a resting tip: gentle breathing
          i = smoothstep(0.0, 0.8, age) * (0.30 + 0.12 * sin(uTime * 1.7 + aPar.x * 3.0)) * (1.0 - (1.0 - uFar) * smoothstep(5.0, 9.0, uFocusY - position.y));
        } else {                        // new page bloom: swells and slowly fades
          float t = age / life;
          i = t < 1.0 ? smoothstep(0.0, 0.25, t) * (1.0 - 0.75 * t) : 0.0;
          size *= 0.4 + 0.9 * smoothstep(0.0, 0.5, t);
        }
      }
      vI = i; vC = aCol; vK = aPar.z;
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = i > 0.0 ? size * uScale / max(0.1, -mv.z) : 0.0;
      gl_Position = projectionMatrix * mv;
      #ifdef USE_FOG
  vFogDepth = -mv.z;
#endif
    }`,
  fragmentShader: /* glsl */`
    varying vec3 vC; varying float vI; varying float vK;
    #include <fog_pars_fragment>
    void main() {
      vec2 d = gl_PointCoord - 0.5;
      float r = length(d) * 2.0;
      if (r > 1.0 || vI <= 0.0) discard;
      float core = exp(-r * r * 9.0);
      float halo = pow(1.0 - r, 2.5) * 0.55;
      float a = (core + halo) * vI;
      vec3 col = mix(vC, vec3(1.0), core * 0.75);
      if (vK > 2.5) { // flower petals for new pages
        float ang = atan(d.y, d.x);
        float pet = 0.65 + 0.35 * cos(ang * 6.0);
        a *= mix(1.0, pet, smoothstep(0.15, 0.8, r));
      }
      gl_FragColor = vec4(col * a * 1.6, a);
      #include <fog_fragment>
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});
const sprites = new THREE.Points(sprGeo, sprMat);

sprites.frustumCulled = false;
scene.add(sprites);

// ---- drifting particles ---------------------------------------------------------
const pPos = new Float32Array(MAX_PARTICLES * 3);
const pSeed = new Float32Array(MAX_PARTICLES * 2);
for (let i = 0; i < MAX_PARTICLES; i++) {
  pPos[i * 3] = (Math.random() - 0.5) * 40;
  pPos[i * 3 + 1] = (Math.random() - 0.5) * 50;
  pPos[i * 3 + 2] = (Math.random() - 0.5) * 40;
  pSeed[i * 2] = Math.random() * 100;
  pSeed[i * 2 + 1] = 0.5 + Math.random();
}
const partGeo = new THREE.BufferGeometry();
partGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
partGeo.setAttribute("aSeed", new THREE.BufferAttribute(pSeed, 2));
const partMat = new THREE.ShaderMaterial({
  uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uScale: { value: 600 }, uCenter: { value: new THREE.Vector3() } }]),
  fog: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  vertexShader: /* glsl */`
    attribute vec2 aSeed; uniform float uTime; uniform float uScale; uniform vec3 uCenter;
    varying float vA;
    #include <fog_pars_vertex>
    void main() {
      vec3 p = position;
      p.x += sin(uTime * 0.21 + aSeed.x) * 1.4;
      p.z += cos(uTime * 0.17 + aSeed.x * 1.3) * 1.4;
      p.y += uTime * 0.12 * aSeed.y;
      // wrap around the camera focus so particles follow the rising tree
      vec3 rel = p - uCenter;
      rel = mod(rel + 25.0, 50.0) - 25.0;
      rel.x *= 0.8; rel.z *= 0.8;
      p = uCenter + rel;
      float d = length(rel) / 25.0;
      vA = (1.0 - smoothstep(0.55, 1.0, d)) * (0.35 + 0.35 * sin(uTime * 0.9 + aSeed.x * 5.0));
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      gl_PointSize = (0.05 + 0.06 * aSeed.y) * uScale / max(0.1, -mv.z);
      gl_Position = projectionMatrix * mv;
      #ifdef USE_FOG
  vFogDepth = -mv.z;
#endif
    }`,
  fragmentShader: /* glsl */`
    varying float vA;
    #include <fog_pars_fragment>
    void main() {
      float r = length(gl_PointCoord - 0.5) * 2.0;
      if (r > 1.0) discard;
      float a = exp(-r * r * 5.0) * vA;
      gl_FragColor = vec4(vec3(0.62, 0.78, 1.0) * a, a);
      #include <fog_fragment>
    }`,
});
const particles = new THREE.Points(partGeo, partMat);
particles.frustumCulled = false;
scene.add(particles);

// ---- postprocessing ---------------------------------------------------------------
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.65, 0.5, 0.32);
composer.addPass(bloom);
composer.addPass(new OutputPass());

// ---------------------------------------------------------------------------
// Tree growth model
// ---------------------------------------------------------------------------
const tips = [];        // active growing tips
const branches = [];    // metadata per slot (for tips referencing parents)
let slot = 1;
let sprSlot = 0;
let foliageSlot = 350;
const TRANSIENT_SPRITES = 350;
let topY = 0;
const clock = new THREE.Clock();
let simTime = 0;

const tmpC = new THREE.Color();

function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967295; }

const WIKI_HUES = { enwiki: 0.52, dewiki: 0.12, frwiki: 0.78, eswiki: 0.07, jawiki: 0.92, zhwiki: 0.0, ruwiki: 0.62, ptwiki: 0.33, itwiki: 0.45, arwiki: 0.16 };
function wikiColor(wiki, out) {
  const h = WIKI_HUES[wiki] ?? (0.2 + hashStr(wiki) * 0.75);
  out.setHSL(h % 1, 0.82, 0.58);
  return out;
}

function addSprite(p, color, size, kind, life, birth) {
  const i = sprSlot; sprSlot = (sprSlot + 1) % TRANSIENT_SPRITES;
  setSprite(i, p, color, size, kind, life, birth);
}
function addFoliage(p, color, size, birth) {
  const i = foliageSlot;
  foliageSlot = foliageSlot + 1 >= MAX_BLOOM ? TRANSIENT_SPRITES : foliageSlot + 1;
  setSprite(i, p, color, size, 1, 1, birth);
}
function setSprite(i, p, color, size, kind, life, birth) {  sPos[i * 3] = p.x; sPos[i * 3 + 1] = p.y; sPos[i * 3 + 2] = p.z;
  sCol[i * 3] = color.r; sCol[i * 3 + 1] = color.g; sCol[i * 3 + 2] = color.b;
  sPar[i * 4] = birth; sPar[i * 4 + 1] = size; sPar[i * 4 + 2] = kind; sPar[i * 4 + 3] = life;
  for (const name of ["position", "aCol", "aPar"]) {
    const attr = sprGeo.attributes[name];
    attr.addUpdateRange(i * attr.itemSize, attr.itemSize);
    attr.needsUpdate = true;
  }
}

const curveT = (a, b, c, d, t, o) => {
  const u = 1 - t;
  o.set(0, 0, 0)
    .addScaledVector(a, -3 * u * u)
    .addScaledVector(b, 3 * u * u - 6 * u * t)
    .addScaledVector(c, 6 * u * t - 3 * t * t)
    .addScaledVector(d, 3 * t * t);
  if (o.lengthSq() < 1e-12) o.set(0, 1, 0);
  return o.normalize();
};
const bez = (a, b, c, t, o) => { const u = 1 - t; o.set(u * u * a.x + 2 * u * t * b.x + t * t * c.x, u * u * a.y + 2 * u * t * b.y + t * t * c.y, u * u * a.z + 2 * u * t * b.z + t * t * c.z); return o; };
const bezT = (a, b, c, t, o) => { const u = 1 - t; o.set(2 * u * (b.x - a.x) + 2 * t * (c.x - b.x), 2 * u * (b.y - a.y) + 2 * t * (c.y - b.y), 2 * u * (b.z - a.z) + 2 * t * (c.z - b.z)); return o.normalize(); };

const _p = new THREE.Vector3(), _t = new THREE.Vector3(), _n = new THREE.Vector3(), _b = new THREE.Vector3(), _ref = new THREE.Vector3();

// Writes one tapered tube along a quadratic curve into a ring slot.
function writeBranch(P0in, P1, P2, r0, r1, color, birth, dur, kind, fixedSlot = -1, C1 = null, C2 = null, permanent = false) {
  const cubicCurve = C1 !== null && C2 !== null;
  let P0 = P0in.clone();
  let A, B, D;
  if (cubicCurve) { A = C1.clone(); B = C2.clone(); D = P2; }
  else {
    A = P0.clone().lerp(P1, 2 / 3);
    B = P2.clone().lerp(P1, 2 / 3);
    D = P2;
  }
  let b;
  if (permanent) {
    if (fixedSlot === 0) b = 0;
    else if (spineCount < MAX_SPINE) b = spineCount++;
    else permanent = false;
  }
  if (!permanent) {
    b = slot;
    slot = slot + 1 >= MAX_BRANCH ? 1 : slot + 1;
    written = Math.min(MAX_BRANCH, written + 1);
  }
  if (!permanent) viewLeaves.remove(b);
  const geo = permanent ? spineGeo : branchGeo;
  const bPos = geo.attributes.position.array;
  const bNrm = geo.attributes.normal.array;
  const bCol = geo.attributes.color.array;
  const bPar = geo.attributes.aPar.array;
  const vo = b * vpb;
  // initial frame
  curveT(P0, A, B, D, 0, _t);
  _ref.set(0, 1, 0); if (Math.abs(_t.y) > 0.9) _ref.set(1, 0, 0);
  _n.crossVectors(_t, _ref).normalize();
  const prevT = new THREE.Vector3().copy(_t);
  for (let r = 0; r <= RINGS; r++) {
    const t = r / RINGS;
    cubic(P0, A, B, D, t, _p);
    curveT(P0, A, B, D, t, _t);
    // parallel transport
    const axis = new THREE.Vector3().crossVectors(prevT, _t);
    const s = axis.length();
    if (s > 1e-5) { axis.divideScalar(s); const ang = Math.atan2(s, prevT.dot(_t)); _n.applyAxisAngle(axis, ang); }
    _n.addScaledVector(_t, -_n.dot(_t)).normalize();
    _b.crossVectors(_t, _n).normalize();
    prevT.copy(_t);
    const rr = r0 + (r1 - r0) * Math.pow(t, 0.85);
    for (let k = 0; k <= RAD; k++) {
      const a = (k / RAD) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const nx = _n.x * ca + _b.x * sa, ny = _n.y * ca + _b.y * sa, nz = _n.z * ca + _b.z * sa;
      const vi = vo + r * (RAD + 1) + k;
      bPos[vi * 3] = _p.x + nx * rr; bPos[vi * 3 + 1] = _p.y + ny * rr; bPos[vi * 3 + 2] = _p.z + nz * rr;
      bNrm[vi * 3] = nx; bNrm[vi * 3 + 1] = ny; bNrm[vi * 3 + 2] = nz;
      bCol[vi * 3] = color.r; bCol[vi * 3 + 1] = color.g; bCol[vi * 3 + 2] = color.b;
      bPar[vi * 4] = t; bPar[vi * 4 + 1] = birth; bPar[vi * 4 + 2] = dur; bPar[vi * 4 + 3] = kind;
    }
  }
  for (const name of ["position", "normal", "color", "aPar"]) {
    const attr = geo.attributes[name];
    attr.addUpdateRange(vo * attr.itemSize, vpb * attr.itemSize);
    attr.needsUpdate = true;
  }
  if (permanent) spineGeo.setDrawRange(0, spineCount * (farLOD ? farSpineIndex.per : ipb));
  else branchGeo.setDrawRange(0, written * (farLOD ? farIndex.per : ipb));
  return b;
}
let written = 1;
const UP = new THREE.Vector3(0, 1, 0);
let trunkTop = new THREE.Vector3(0, 0.2, 0);
let trunkAz = 0.4;
let sinceSide = 0;
let trunkSegments = 0;
const TRUNK_EVERY = 50;
const trunkCol = new THREE.Color().setHSL(0.53, 0.38, 0.50);
const LIMBS = 9;
const limbGrowth = new Array(LIMBS).fill(0);
const MAX_TIPS = 120;
const anchors = [];
let anchorSlot = 0;

function cubic(a, b, c, d, t, o) {
  const u = 1 - t;
  return o.set(0, 0, 0).addScaledVector(a, u * u * u).addScaledVector(b, 3 * u * u * t)
    .addScaledVector(c, 3 * u * t * t).addScaledVector(d, t * t * t);
}
function tube(s, a, b, e, r0, r1, col, birth, dur, kind, permanent = false, apex = false) {
  return writeBranch(s, a, e, r0, r1, col, birth, dur, kind, apex ? 0 : -1, a, b, permanent);
}
function crownCenter() { return new THREE.Vector3(0, trunkTop.y + 1.65, 0); }
function crownPoint(u, scale = 1) {
  const c = crownCenter();
  return new THREE.Vector3(c.x + u.x * 3.35 * scale, c.y + u.y * 2.9 * scale, c.z + u.z * 3.35 * scale);
}
function sphereDir(y, a) {
  const h = Math.sqrt(Math.max(0, 1 - y * y));
  return new THREE.Vector3(Math.cos(a) * h, y, Math.sin(a) * h);
}

function writeApex(birth) {
  const s = trunkTop.clone();
  const e = s.clone().add(new THREE.Vector3(0.10 * Math.sin(trunkSegments + 1), 1.05, 0.06));
  tube(s, s.clone().lerp(e, .33), s.clone().lerp(e, .72), e, .15, .003, trunkCol, birth, 1.2, 0, true, true);
}

function curvedBranch(start, startDir, end, endDir, droop = .25, curl = 0) {
  const len = start.distanceTo(end);
  const chord = end.clone().sub(start).normalize();
  const side = new THREE.Vector3(-chord.z, 0, chord.x);
  if (side.lengthSq() < .01) side.set(1, 0, 0);
  side.normalize();
  const aDir = startDir.clone().lerp(chord, .45).normalize();
  const bDir = endDir.clone().lerp(chord, .25);
  bDir.y += .16;
  bDir.normalize();
  const c1 = start.clone().addScaledVector(aDir, len * .40).addScaledVector(side, curl * len);
  const c2 = end.clone().addScaledVector(bDir, -len * .40).addScaledVector(side, curl * len);
  c1.y -= droop * len;
  c2.y -= droop * len * .85;
  return { c1, c2, tangent: end.clone().sub(c2).normalize() };
}

const initialLeafLimbs = [];
function seedTree() {
  const P0 = new THREE.Vector3(0, -2.85, 0);
  const P3 = new THREE.Vector3(.1, .05, 0);
  const P1 = new THREE.Vector3(-.3, -1.85, .1);
  const P2 = new THREE.Vector3(.22, -.8, -.1);
  trunkTop.copy(P3);
  writeApex(-3);
  tube(P0, P1, P2, P3, .39, .15, trunkCol, -3, 1.5, 0, true);

  for (let i = 0; i < 5; i++) {
    const a = i / 5 * Math.PI * 2 + .2;
    const s = new THREE.Vector3(-.02, -2.25, .02);
    const e = new THREE.Vector3(Math.cos(a) * 1.05, -3.05, Math.sin(a) * 1.05);
    tube(s, new THREE.Vector3(Math.cos(a) * .12, -2.8, Math.sin(a) * .12),
      new THREE.Vector3(Math.cos(a) * .5, -3.02, Math.sin(a) * .5), e, .16, .012, trunkCol, -3, 1.2, 0, true);
  }

  for (let i = 0; i < LIMBS; i++) {
    const f = (i + .5) / LIMBS;
    const a = i * 2.399963 + .4;
    const u = sphereDir(-.55 + 1.53 * f, a);
    const base = f < .78
      ? cubic(P0, P1, P2, P3, .70 + f * .38, new THREE.Vector3())
      : P3.clone().add(new THREE.Vector3(0, (f - .78) * 1.5, 0));
    const target = crownPoint(u, .48);
    const dir = target.clone().sub(base).normalize();
    const initial = new THREE.Vector3(dir.x * .65, Math.max(.25, dir.y) + .35, dir.z * .65).normalize();
    const cv = curvedBranch(base, initial, target, dir, .22, 0);
    const col = trunkCol.clone().lerp(new THREE.Color().setHSL(.49 + i * .055, .65, .57), .45);
    const r0 = .19 - f * .055;
    tube(base, cv.c1, cv.c2, target, r0, r0 * .65, col, -2 + i * .1, 1.4, 0, true);
    const tip = { pos: target, dir: cv.tangent, u, radius: r0 * .65, depth: 1, children: 0, born: -1,
      hueWiki: null, limb: i, gen: 0, progress: .48, col, spread: .55 };
    tips.push(tip);
    initialLeafLimbs.push({ points: [.55, .7, .85, 1].map(t => cubic(base, cv.c1, cv.c2, target, t, new THREE.Vector3())), dir: cv.tangent.clone() });
    saveAnchor(tip);
    topY = Math.max(topY, target.y);
  }
}

function saveAnchor(t) {
  const a = { ...t, pos: t.pos.clone(), dir: t.dir.clone(), u: t.u.clone() };
  if (anchors.length < 180) anchors.push(a);
  else { anchors[anchorSlot] = a; anchorSlot = (anchorSlot + 1) % 180; }
}

function pickTip(wiki) {
  if (!tips.length) return null;
  const active = new Set(tips.map(t => t.limb));
  let li = -1, bestLimb = Infinity;
  for (let k = 0; k < LIMBS; k++) {
    if (!active.has(k)) continue;
    const score = limbGrowth[k] + Math.random() * 3.5;
    if (score < bestLimb) { bestLimb = score; li = k; }
  }
  const pool = tips.filter(t => t.limb === li);
  let best = null, bs = -Infinity;
  for (const t of pool) {
    const score = Math.random() * 1.5 - t.progress * .8 + (t.hueWiki === wiki ? .2 : 0)
      - Math.max(0, trunkTop.y - 2.0 - t.pos.y) * .2;
    if (score > bs) { bs = score; best = t; }
  }
  return best;
}

function perturb(u, amount) {
  let t1 = new THREE.Vector3().crossVectors(u, UP);
  if (t1.lengthSq() < .01) t1.set(1, 0, 0);
  t1.normalize();
  const t2 = new THREE.Vector3().crossVectors(u, t1).normalize();
  const a = Math.random() * Math.PI * 2;
  return u.clone().addScaledVector(t1, Math.cos(a) * amount).addScaledVector(t2, Math.sin(a) * amount).normalize();
}

function growTrunk(ev) {
  const now = simTime;
  const start = trunkTop.clone();
  trunkSegments++;
  const end = new THREE.Vector3(Math.sin(trunkSegments * .9) * .12 + .02, start.y + .5, Math.sin(trunkSegments * .7) * .08);
  tube(start, start.clone().lerp(end, .33), start.clone().lerp(end, .67), end, .15, .15, trunkCol, now, 1.4, 0, true);
  trunkTop.copy(end);
  writeApex(now);
  trunkAz += 2.399963;
  const li = trunkSegments % LIMBS;
  const u = sphereDir(.35 + Math.random() * .5, trunkAz);
  tips.push({ pos: end.clone(), dir: u.clone(), u, radius: .12, depth: 1, children: 0, born: now,
    hueWiki: ev.wiki, limb: li, gen: 0, progress: .15, col: trunkCol.clone(), spread: .55 });
  for (let i = tips.length - 1; i >= 0; i--) {
    if (tips[i].pos.y < trunkTop.y - 2.8 && tips.length > LIMBS) tips.splice(i, 1);
  }
  topY = Math.max(topY, end.y);
}

function renewTip(tip) {
  // choose an inner attachment on the same limb and send out another fork
  let choices = [];
  for (const a of anchors) {
    if (a.limb === tip.limb && a.progress < .78 && a.pos.y > trunkTop.y - 2.2) choices.push(a);
  }
  if (!choices.length) {
    for (const a of anchors) if (a.limb === tip.limb) choices.push(a);
  }
  if (!choices.length) return;
  const a = choices[(Math.random() * choices.length) | 0];
  const u = perturb(a.u, .45);
  if (u.y < -.75) { u.y = -.75; u.normalize(); }
  tips.push({ ...a, pos: a.pos.clone(), dir: a.dir.clone(), u, radius: Math.max(.022, a.radius * .72),
    progress: Math.max(.3, Math.min(a.progress, .65)), gen: a.gen + 1, born: simTime, children: 0, spread: .35 });
}

function growEdit(ev) {
  const now = simTime;
  sinceSide++;
  if (sinceSide >= TRUNK_EVERY) { sinceSide = 0; growTrunk(ev); }
  const tip = pickTip(ev.wiki);
  if (!tip) return;
  const isNew = ev.type === "new";
  const isBot = !!ev.bot;
  const c = (ev.comment || "").toLowerCase();
  const delta = ev.length && typeof ev.length.old === "number" ? ev.length.new - ev.length.old : 0;
  const isRevert = /revert|undid|rv |rollback|restor/.test(c) || delta < -1500;
  const size = ev.length && typeof ev.length.old !== "number" ? (ev.length.new || 0) : Math.abs(delta);

  const lenScale = .60 + Math.min(.9, Math.log10(1 + size) * .28);
  let len = (.62 + Math.random() * .30) * lenScale;
  if (isNew) len *= 1.2;
  if (isBot) len *= .8;

  const start = tip.pos.clone();
  const target = crownPoint(tip.u, 1.02);
  const to = target.clone().sub(start);
  const distToTarget = to.length();
  const dir = distToTarget > .001 ? to.divideScalar(distToTarget) : tip.dir.clone();
  if (isRevert) { dir.y -= .12; dir.normalize(); }

  len = Math.min(len, Math.max(.25, distToTarget));
  // avoid tiny steps when the crown itself has risen
  const end = start.clone().addScaledVector(dir, len);
  const curl = (tip.limb % 2 ? 1 : -1) * (.06 + Math.random() * .12);
  const cv = curvedBranch(start, tip.dir, end, dir, isRevert ? .42 : .28, curl);

  const r0 = Math.max(.018, tip.radius);
  const r1 = Math.max(.013, r0 * (isNew ? .78 : .82));
  const wc = wikiColor(ev.wiki, tmpC).clone();
  const color = tip.col.clone().lerp(wc, .68);
  if (isBot) color.multiplyScalar(.8);
  const kind = isRevert ? 3 : isBot ? 2 : isNew ? 1 : 0;
  const dur = 1.0 + len * .45;
  const birth = Math.max(now, Math.min(now + .3, tip.born + .3));
  const articleSlot = tube(start, cv.c1, cv.c2, end, r0, r1, color, birth, dur, kind);
  viewLeaves.add(articleSlot, ev, start, cv, end);

  const glow = isRevert ? new THREE.Color(1, .3, .25) : color;
  addSprite(end, glow, isNew ? .62 : isBot ? .17 : .28, 0, dur, birth);
  if (isNew) addSprite(end, color.clone().lerp(new THREE.Color(1, .92, .7), .45), 1.2, 3, 7, birth + dur * .8);

  const cc = crownCenter();
  const progress = Math.max(tip.progress + .10,
    Math.hypot((end.x - cc.x) / 3.35, (end.y - cc.y) / 2.9, (end.z - cc.z) / 3.35));
  limbGrowth[tip.limb]++;
  const idx = tips.indexOf(tip);
  if (idx >= 0) tips.splice(idx, 1);

  const child = { pos: end, dir: cv.tangent.clone(), u: perturb(tip.u, .08), radius: r1, depth: tip.depth + 1,
    children: 0, born: birth, hueWiki: ev.wiki, limb: tip.limb, gen: tip.gen + 1, progress, col: color,
    spread: Math.max(.18, tip.spread * .78) };

  // fine companion twig, tapered to a soft point
  if (!isRevert && Math.random() < .7) {
    const ts = cubic(start, cv.c1, cv.c2, end, .55, new THREE.Vector3());
    const tu = perturb(tip.u, .48);
    const td = crownPoint(tu).sub(ts).normalize();
    const te = ts.clone().addScaledVector(td, len * (.38 + Math.random() * .2));
    const tv = curvedBranch(ts, dir, te, td, .25, -curl);
    tube(ts, tv.c1, tv.c2, te, Math.max(.012, r1 * .65), .004, color, birth + dur * .4, dur, kind);
    addFoliage(te, glow, isBot ? .10 : .16 + Math.random() * .10, birth + dur);
  }

  if (progress < .94 && distToTarget > .30) {
    tips.push(child);
    if (progress < .78) saveAnchor(child);
    if (Math.random() < (tip.gen < 2 ? .95 : .68)) {
      const at = .5 + Math.random() * .35;
      const m = cubic(start, cv.c1, cv.c2, end, at, new THREE.Vector3());
      const u = perturb(tip.u, tip.spread);
      if (u.y < -.8) { u.y = -.8; u.normalize(); }
      tips.push({ ...child, pos: m, dir: dir.clone(), u, radius: Math.max(.014, (r0 + (r1 - r0) * at) * .70),
        progress: Math.max(.2, progress - .10) });
    }
  } else {
    addFoliage(end, glow, isBot ? .12 : .23, birth + dur);
    // keep renewing the crown, favouring limbs that are running out of tips
    const count = tips.reduce((n, t) => n + (t.limb === tip.limb ? 1 : 0), 0);
    if (count < 7 || Math.random() < .25) renewTip(tip);
  }
  if (!tips.some(t => t.limb === tip.limb)) renewTip(tip);

  while (tips.length > MAX_TIPS) {
    let ri = -1, worst = Infinity;
    for (let i = 0; i < tips.length; i++) {
      const t = tips[i];
      const score = (t.born - now) * .04 + (1 - t.progress) + Math.random() * .6;
      if (score < worst) { worst = score; ri = i; }
    }
    const [removed] = tips.splice(ri, 1);
    addFoliage(removed.pos, removed.col, .16, now);
  }
  topY = Math.max(topY, end.y);
}

// ---------------------------------------------------------------------------
// Live feed
// ---------------------------------------------------------------------------
const elLive = document.getElementById("live");
const elEpm = document.getElementById("epm");
const elTotal = document.getElementById("total");
const elTicker = document.getElementById("ticker");
let total = 0;
const recentTimes = [];
const queue = [];
let es = null;
let retryTimer = null;
let lastMsg = 0;

function setLive(state) {
  const b = elLive.querySelector("b");
  if (state === "live") { elLive.classList.remove("off"); b.textContent = "Live"; }
  else { elLive.classList.add("off"); b.textContent = state === "connecting" ? "Connecting" : "Reconnecting"; }
}

function connect() {
  clearTimeout(retryTimer);
  if (es) { try { es.close(); } catch {} }
  setLive(total ? "reconnecting" : "connecting");
  try { es = new EventSource("https://stream.wikimedia.org/v2/stream/recentchange"); }
  catch { retryTimer = setTimeout(connect, 3000); return; }
  es.onopen = () => { lastMsg = performance.now(); setLive("live"); };
  es.onmessage = (m) => {
    lastMsg = performance.now();
    let e; try { e = JSON.parse(m.data); } catch { return; }
    if (e.type !== "edit" && e.type !== "new") return;
    if (e.namespace !== 0) return;
    if (!e.server_name || !e.server_name.endsWith(".wikipedia.org")) return;
    setLive("live");
    total++;
    recentTimes.push(performance.now());
    queue.push(e);
    if (queue.length > 400) queue.shift();
    addTicker(e);
  };
  es.onerror = () => {
    setLive("reconnecting");
    // EventSource retries on its own unless closed; force a fresh connection if it gave up
    if (es && es.readyState === EventSource.CLOSED) retryTimer = setTimeout(connect, 2500);
  };
}
connect();
setInterval(() => {
  // watchdog: no messages for 45s means the stream stalled
  if (performance.now() - lastMsg > 45000) { lastMsg = performance.now(); connect(); }
}, 10000);
document.addEventListener("visibilitychange", () => { if (!document.hidden && es && es.readyState === EventSource.CLOSED) connect(); });

function langOf(e) { return (e.wiki || "").replace(/wiki$/, "").replace(/_/g, "-"); }
function addTicker(e) {
  const li = document.createElement("li");
  const c = (e.comment || "").toLowerCase();
  if (e.bot) li.classList.add("bot");
  if (e.type === "new") li.classList.add("new");
  if (/revert|undid|rollback/.test(c)) li.classList.add("revert");
  const a = document.createElement("a");
  a.href = e.title_url || (e.server_url + "/wiki/" + encodeURIComponent(e.title));
  a.target = "_blank"; a.rel = "noopener noreferrer";
  const dot = document.createElement("span"); dot.className = "dot";
  const col = wikiColor(e.wiki, tmpC); dot.style.background = "#" + col.getHexString(); dot.style.color = dot.style.background;
  const t = document.createElement("span"); t.className = "t"; t.textContent = (e.title || "").replace(/_/g, " ");
  const w = document.createElement("span"); w.className = "w"; w.textContent = langOf(e) + (e.bot ? " · bot" : "");
  a.append(dot, t, w); li.append(a);
  elTicker.prepend(li);
  while (elTicker.children.length > (window.innerWidth <= 720 ? 4 : 6)) elTicker.lastChild.remove();
}

setInterval(() => {
  const cut = performance.now() - 60000;
  while (recentTimes.length && recentTimes[0] < cut) recentTimes.shift();
  const elapsed = Math.min(60, (performance.now() - startPerf) / 1000);
  const epm = elapsed < 60 ? Math.round(recentTimes.length * 60 / Math.max(1, elapsed)) : recentTimes.length;
  elEpm.textContent = epm.toLocaleString();
  elTotal.textContent = total.toLocaleString();
}, 1000);
const startPerf = performance.now();

// ---------------------------------------------------------------------------
// Camera: slow orbit that rises with the growth, plus touch and mouse control
// ---------------------------------------------------------------------------
let orbit = 0.6, orbitVel = 0;
let pitch = 0.08, pitchTarget = 0.08;
let dist = 20, distTarget = 20;
const MAX_ZOOM_OUT = 26; // 10 times the previous maximum
let userDist = 1;
let focusY = 0.40;
const center = new THREE.Vector3();
const centerTarget = new THREE.Vector3();
let lastInteract = -100;
const pointers = new Map();
let pinchStart = 0, pinchDist0 = 1;

const el = renderer.domElement;
el.addEventListener("pointerdown", (e) => {
  el.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinchStart = Math.hypot(a.x - b.x, a.y - b.y); pinchDist0 = userDist; }
  lastInteract = simTime;
  document.getElementById("hint").classList.add("hide");
});
el.addEventListener("pointermove", (e) => {
  const p = pointers.get(e.pointerId); if (!p) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  p.x = e.clientX; p.y = e.clientY;
  if (pointers.size === 1) {
    orbit -= dx * 0.006; orbitVel = -dx * 0.002;
    pitchTarget = THREE.MathUtils.clamp(pitchTarget + dy * 0.004, -0.6, 0.9);
  } else if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (pinchStart > 0) {
      const ratio = pinchStart / Math.max(1, d);
      let next = pinchDist0 * ratio;
      // slightly accelerate outward pinching beyond the default view; preserve zoom-in sensitivity
      if (ratio > 1 && next > 1) {
        if (pinchDist0 >= 1) next = pinchDist0 * Math.pow(ratio, 1.35);
        else next = Math.pow(next, 1.35);
      }
      userDist = THREE.MathUtils.clamp(next, 0.35, maxZoomOut());
    }
  }
  lastInteract = simTime;
});
const release = (e) => { pointers.delete(e.pointerId); if (pointers.size < 2) pinchStart = 0; lastInteract = simTime; };
el.addEventListener("pointerup", release);
el.addEventListener("pointercancel", release);
el.addEventListener("wheel", (e) => {
  e.preventDefault();
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? window.innerHeight : 1;
  const delta = e.deltaY * unit;
  const speed = delta > 0 && userDist >= 1 ? 0.0022 : 0.0012;
  userDist = THREE.MathUtils.clamp(userDist * Math.exp(delta * speed), 0.35, maxZoomOut());
  lastInteract = simTime;
}, { passive: false });

function baseDistance() {
  const aspect = camera.aspect;
  const fit = aspect < 1 ? Math.min(1.25, Math.pow(0.95 / aspect, 0.18)) : 1;
  return (aspect < 1 ? 15.0 : 12.5) * fit;
}
function treeBounds() {
  const bottom = -3.3;
  const top = Math.max(topY, trunkTop.y + 1.1) + 0.4;
  return { bottom, top, mid: (bottom + top) * 0.5, height: top - bottom };
}
function fullTreeDistance() {
  const b = treeBounds();
  const aspect = camera.aspect;
  const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
  // leave room for the header and ticker
  const usableV = aspect < 1 ? 0.62 : 0.78;
  const usableH = 0.88;
  return Math.max((b.height * 0.5) / (tanV * usableV), 3.9 / (tanV * aspect * usableH)) + 2.0;
}
function maxZoomOut() {
  return Math.max(MAX_ZOOM_OUT, fullTreeDistance() * 3 / baseDistance());
}
document.getElementById("full-tree").addEventListener("click", () => {
  userDist = THREE.MathUtils.clamp(Math.max(fullTreeDistance() / baseDistance(), 1.65), 0.35, maxZoomOut());
  pitchTarget = 0.04;
  lastInteract = simTime;
});
document.getElementById("reset-view").addEventListener("click", () => {
  userDist = 1;
  pitchTarget = 0.08;
  orbitVel = 0;
  lastInteract = simTime;
});

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h);
  composer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  const pxScale = h * DPR * 0.5 / Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
  sprMat.uniforms.uScale.value = pxScale;
  partMat.uniforms.uScale.value = pxScale;
}
window.addEventListener("resize", resize);
resize();

// ---------------------------------------------------------------------------
// Main loop
// ---------------------------------------------------------------------------
seedTree();
viewLeaves.restore(initialLeafLimbs);
let spawnAcc = 0;
let fpsFrames = 0, fpsTime = 0;
window.__wikiMind = { get total() { return total; }, get branches() { return written; }, get queue() { return queue.length; }, get trunkSegments() { return trunkSegments; }, get tips() { return tips.length; }, cam: () => ({ p: camera.position.toArray(), f: focusY, d: dist, trunk: trunkTop.toArray() }), fps: 0 };

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(0.1, clock.getDelta());
  simTime += dt;
  fpsFrames++; fpsTime += dt;
  if (fpsTime > 1) { window.__wikiMind.fps = Math.round(fpsFrames / fpsTime); fpsFrames = 0; fpsTime = 0; }

  // release queued edits smoothly: spread bursts over time, catch up if behind
  if (queue.length) {
    const rate = Math.max(3, queue.length * 0.9);
    spawnAcc += dt * rate;
    let n = Math.floor(spawnAcc);
    spawnAcc -= n;
    n = Math.min(n, 6, queue.length);
    for (let i = 0; i < n; i++) growEdit(queue.shift());
  }

  // camera rises only with the slowly growing trunk; pulling back frames the whole tree
  const aspect = camera.aspect;
  const bounds = treeBounds();
  const nearFocus = trunkTop.y + 0.25;
  const farMix = THREE.MathUtils.smoothstep(userDist, 1.0, 1.8);
  const offset = aspect < 1 ? 0.65 : 0.4;
  const targetFocus = THREE.MathUtils.lerp(nearFocus, bounds.mid - offset, farMix);
  focusY += (targetFocus - focusY) * (1 - Math.exp(-dt * (farMix > 0 ? 3.0 : 1.5)));

  const idle = simTime - lastInteract > 4 && pointers.size === 0;
  if (idle) { orbit += dt * 0.07; pitchTarget += (0.08 - pitchTarget) * dt * 0.3; }
  else orbit += orbitVel * dt * 2;
  orbitVel *= Math.pow(0.05, dt);
  pitch += (pitchTarget - pitch) * (1 - Math.exp(-dt * 6));

  const base = baseDistance();
  distTarget = base * userDist;
  dist = Math.exp(THREE.MathUtils.lerp(Math.log(dist), Math.log(distTarget), 1 - Math.exp(-dt * 4)));

  const cy = focusY + offset + Math.sin(pitch) * dist + 1.0 * (1 - farMix);
  camera.position.set(Math.sin(orbit) * dist * Math.cos(pitch), cy, Math.cos(orbit) * dist * Math.cos(pitch));
  centerTarget.set(0, 0, 0);
  center.lerp(centerTarget, 1 - Math.exp(-dt * 0.8));
  camera.position.x += center.x; camera.position.z += center.z;
  camera.lookAt(center.x, focusY + offset, center.z);
  if (scene.userData.dome) scene.userData.dome.position.copy(camera.position);

  const far = Math.max(400, dist + bounds.height * 2 + 400);
  const near = dist > 80 ? Math.max(0.1, dist / 200) : 0.1;
  if (Math.abs(camera.far - far) > 1 || Math.abs(camera.near - near) > 0.01) {
    camera.far = far; camera.near = near; camera.updateProjectionMatrix();
  }
  // fade and fog weaken as the camera pulls back, revealing roots through crown
  const zoomOut = Math.max(1, dist / base);
  const overview = THREE.MathUtils.smoothstep(zoomOut, 1.0, 1.6);
  scene.fog.density = THREE.MathUtils.lerp(0.018, 0.0015 / zoomOut, overview);
  branchMat.uniforms.uFar.value = overview;
  sprMat.uniforms.uFar.value = overview;
  setFarLOD(farLOD ? zoomOut > 2.4 : zoomOut > 2.8);

  branchMesh.material.uniforms.uTime.value = simTime;
  branchMesh.material.uniforms.uFocusY.value = focusY;
  sprMat.uniforms.uTime.value = simTime;
  sprMat.uniforms.uFocusY.value = focusY;
  partMat.uniforms.uTime.value = simTime;
  partMat.uniforms.uCenter.value.set(0, focusY, 0);

  viewLeaves.update(simTime);
  composer.render();
}
animate();
