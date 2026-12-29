import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

// ---------------------------------------------------------------------------
// Wiki Mind: a living 3D tree grown by live Wikipedia edits.
// Geometry lives in fixed-size ring buffers, so memory never grows.
// ---------------------------------------------------------------------------

const MAX_BRANCH = 2600;   // branch slots (ring buffer)
const RINGS = 10;           // samples along each branch curve
const RAD = 8;             // radial segments of each tube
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
scene.fog = new THREE.FogExp2(0x03040a, 0.028);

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

const branchUniforms = { uTime: { value: 0 }, uFocusY: { value: 0 } };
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
      col *= 1.0 - 0.55 * smoothstep(6.0, 26.0, depth);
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

// ---- glow sprites (growing tips, buds, new-page blooms) ----------------------
const sPos = new Float32Array(MAX_BLOOM * 3);
const sCol = new Float32Array(MAX_BLOOM * 3);
const sPar = new Float32Array(MAX_BLOOM * 4); // birth, size, kind, life
const sprGeo = new THREE.BufferGeometry();
sprGeo.setAttribute("position", new THREE.BufferAttribute(sPos, 3).setUsage(THREE.DynamicDrawUsage));
sprGeo.setAttribute("aCol", new THREE.BufferAttribute(sCol, 3).setUsage(THREE.DynamicDrawUsage));
sprGeo.setAttribute("aPar", new THREE.BufferAttribute(sPar, 4).setUsage(THREE.DynamicDrawUsage));
const sprMat = new THREE.ShaderMaterial({
  uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uScale: { value: 600 } }]),
  fog: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  vertexShader: /* glsl */`
    attribute vec3 aCol; attribute vec4 aPar;
    uniform float uTime; uniform float uScale;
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
          i = smoothstep(0.0, 0.8, age) * (0.55 + 0.25 * sin(uTime * 1.7 + aPar.x * 3.0));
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
const trunkCap = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.75, 0.95, 1.0) }));
trunkCap.visible = false;
trunkCap.userData.off = true;
scene.add(trunkCap);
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
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.85, 0.55, 0.22);
composer.addPass(bloom);
composer.addPass(new OutputPass());

// ---------------------------------------------------------------------------
// Tree growth model
// ---------------------------------------------------------------------------
const tips = [];        // active growing tips
const branches = [];    // metadata per slot (for tips referencing parents)
let slot = 0;
let sprSlot = 0;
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
  const i = sprSlot; sprSlot = (sprSlot + 1) % MAX_BLOOM;
  sPos[i * 3] = p.x; sPos[i * 3 + 1] = p.y; sPos[i * 3 + 2] = p.z;
  sCol[i * 3] = color.r; sCol[i * 3 + 1] = color.g; sCol[i * 3 + 2] = color.b;
  sPar[i * 4] = birth; sPar[i * 4 + 1] = size; sPar[i * 4 + 2] = kind; sPar[i * 4 + 3] = life;
  sprGeo.attributes.position.needsUpdate = true;
  sprGeo.attributes.aCol.needsUpdate = true;
  sprGeo.attributes.aPar.needsUpdate = true;
}

const bez = (a, b, c, t, o) => { const u = 1 - t; o.set(u * u * a.x + 2 * u * t * b.x + t * t * c.x, u * u * a.y + 2 * u * t * b.y + t * t * c.y, u * u * a.z + 2 * u * t * b.z + t * t * c.z); return o; };
const bezT = (a, b, c, t, o) => { const u = 1 - t; o.set(2 * u * (b.x - a.x) + 2 * t * (c.x - b.x), 2 * u * (b.y - a.y) + 2 * t * (c.y - b.y), 2 * u * (b.z - a.z) + 2 * t * (c.z - b.z)); return o.normalize(); };

const _p = new THREE.Vector3(), _t = new THREE.Vector3(), _n = new THREE.Vector3(), _b = new THREE.Vector3(), _ref = new THREE.Vector3();

// Writes one tapered tube along a quadratic curve into a ring slot.
function writeBranch(P0in, P1, P2, r0, r1, color, birth, dur, kind) {
  const back = P0in.clone().sub(P1);
  if (back.lengthSq() > 1e-8) back.normalize().multiplyScalar(Math.min(0.12, r0 * 0.9));
  const P0 = P0in.clone().add(back);
  const b = slot; slot = (slot + 1) % MAX_BRANCH;
  const vo = b * vpb;
  // initial frame
  bezT(P0, P1, P2, 0, _t);
  _ref.set(0, 1, 0); if (Math.abs(_t.y) > 0.9) _ref.set(1, 0, 0);
  _n.crossVectors(_t, _ref).normalize();
  const prevT = new THREE.Vector3().copy(_t);
  for (let r = 0; r <= RINGS; r++) {
    const t = r / RINGS;
    bez(P0, P1, P2, t, _p);
    bezT(P0, P1, P2, t, _t);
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
  for (const name of ["position", "normal", "color", "aPar"]) branchGeo.attributes[name].needsUpdate = true;
  written = Math.min(MAX_BRANCH, written + 1);
  branchGeo.setDrawRange(0, written * ipb);
  return b;
}
let written = 0;
let trunkTop = new THREE.Vector3(0, 0.2, 0);
let trunkAz = 0.4;
let sinceSide = 0;
const trunkCol = new THREE.Color().setHSL(0.55, 0.4, 0.52);

// Seed: a short trunk with a few starter limbs.
function seedTree() {
  const trunkCol = new THREE.Color().setHSL(0.55, 0.35, 0.5);
  const P0 = new THREE.Vector3(0, -3.2, 0), P2 = new THREE.Vector3(0.1, 0.2, 0), P1 = new THREE.Vector3(-0.15, -1.5, 0.1);
  writeBranch(P0, P1, P2, 0.34, 0.24, trunkCol, -3, 1.5, 0);
  trunkTop = P2.clone();
  for (let i = 0; i < 4; i++) {
    const a = i * 2.399963 + 0.4;
    const dir = new THREE.Vector3(Math.cos(a) * 0.8, 0.6, Math.sin(a) * 0.8).normalize();
    const base = new THREE.Vector3(0, -2.2 + i * 0.6, 0);
    const end = base.clone().addScaledVector(dir, 1.1);
    const ctrl = base.clone().addScaledVector(dir, 0.5).add(new THREE.Vector3(0, -0.1, 0));
    const col = new THREE.Color().setHSL(0.5 + i * 0.07, 0.6, 0.55);
    writeBranch(base, ctrl, end, 0.15, 0.1, col, -2 + i * 0.25, 1.4, 0);
    tips.push({ pos: end, dir, radius: 0.1, depth: 1, children: 0, born: -1, hueWiki: null, bud: true, limb: i, gen: 3, az: a, ord: 1 });
  }
}

const MAX_TIPS = 46;
const UP = new THREE.Vector3(0, 1, 0);

function pickTip(wiki) {
  if (!tips.length) return null;
  // fresh buds near the crown sprout first, so every trunk limb actually grows
  const buds = tips.filter((t) => t.children === 0 && t.pos.y > topY - 7);
  if (buds.length && Math.random() < 0.55) return buds[(Math.random() * buds.length) | 0];
  const grown = tips.filter((t) => t.children > 0 && t.pos.y > topY - 9);
  const pool = grown.length ? grown : tips;
  let best = null, bs = -Infinity;
  for (let i = 0; i < 4; i++) {
    const t = pool[(Math.random() * pool.length) | 0];
    const s = t.pos.y + Math.random() * 3 - t.children * 0.25 + (t.hueWiki === wiki ? 0.8 : 0);
    if (s > bs) { bs = s; best = t; }
  }
  return best;
}

function growTrunk(ev) {
  const now = simTime;
  const start = trunkTop.clone();
  const sway = new THREE.Vector3(Math.cos(trunkAz * 0.5) * 0.12, 0, Math.sin(trunkAz * 0.5) * 0.12);
  const end = new THREE.Vector3(start.x * 0.9 + sway.x * 0.3, start.y + 0.62, start.z * 0.9 + sway.z * 0.3);
  const ctrl = start.clone().lerp(end, 0.5).add(sway);
  const h = Math.max(0, start.y);
  const rad = Math.max(0.13, 0.24 - h * 0.004);
  writeBranch(start, ctrl, end, rad, rad * 0.97, trunkCol, now, 1.1, 0);
  trunkTop = end;
  trunkCap.visible = !trunkCap.userData.off;
  trunkCap.position.copy(end);
  trunkCap.scale.setScalar(rad * 0.97);
  topY = Math.max(topY, end.y);
  // a side limb sprouts from the trunk, spiralling around it by the golden angle
  trunkAz += 2.399963;
  const out = new THREE.Vector3(Math.cos(trunkAz), 0, Math.sin(trunkAz));
  const base = start.clone().lerp(end, 0.3 + Math.random() * 0.5);
  const dir = out.clone().multiplyScalar(0.82).add(new THREE.Vector3(0, 0.58, 0)).normalize();
  const bend = new THREE.Vector3((Math.random() - 0.5) * 0.2, 0.1, (Math.random() - 0.5) * 0.2);
  tips.push({ pos: base, dir, radius: rad * 0.62, depth: 2, children: 0, born: now, hueWiki: ev.wiki, limb: 0, gen: 3, az: trunkAz, ord: 1, pending: { ctrl: base.clone().addScaledVector(dir, 0.4).add(bend) } });
}

function growEdit(ev) {
  const now = simTime;
  sinceSide++;
  if (sinceSide >= 4) { sinceSide = 0; growTrunk(ev); }
  const tip = pickTip(ev.wiki);
  if (!tip) return;
  const isNew = ev.type === "new";
  const isBot = !!ev.bot;
  const c = (ev.comment || "").toLowerCase();
  const removed = ev.length && typeof ev.length.old === "number" ? ev.length.new - ev.length.old : 0;
  const isRevert = /revert|undid|rv |rollback|restor/.test(c) || removed < -1500;
  const size = Math.abs(removed);

  const lenScale = 0.55 + Math.min(1.3, Math.log10(1 + size) * 0.38);
  let len = (0.5 + Math.random() * 0.3) * lenScale * (tip.depth < 2 ? 1.25 : 1);
  if (isNew) len *= 1.15;
  if (isBot) len *= 0.8;
  if ((tip.ord || 0) > 0) len *= 1.25;

  // A branch keeps its own heading and slowly curls upward; it only changes
  // heading when a new side branch splits off (see the lateral buds below).
  const azNew = (tip.az ?? Math.atan2(tip.dir.z, tip.dir.x)) + (Math.random() - 0.5) * 0.35;
  const ord = tip.ord || 0;
  const horizLen = Math.hypot(tip.dir.x, tip.dir.z);
  let tilt = Math.atan2(horizLen, Math.max(0.05, tip.dir.y));
  tilt = tilt * 0.9 + (ord === 0 ? 0.03 : 0.05);          // relax toward vertical
  tilt = THREE.MathUtils.clamp(tilt + (Math.random() - 0.5) * 0.12, 0.06, ord === 0 ? 0.75 : 1.15);
  if (ord > 0 && (tip.gen || 0) <= 4) tilt = Math.max(tilt, 0.95 - ((tip.gen || 3) - 3) * 0.12);
  const dir = new THREE.Vector3(Math.cos(azNew) * Math.sin(tilt), Math.cos(tilt), Math.sin(azNew) * Math.sin(tilt));
  // crown containment: tips far from the trunk axis bend back inward and upward
  const rad = Math.hypot(tip.pos.x, tip.pos.z);
  if (rad > 2.6) {
    const inward = new THREE.Vector3(-tip.pos.x / rad, 0, -tip.pos.z / rad);
    dir.addScaledVector(inward, (rad - 2.6) * 0.55);
    dir.y += (rad - 2.6) * 0.25;
  }
  dir.normalize();

  const start = tip.pos;
  const end = start.clone().addScaledVector(dir, len);
  const bend = new THREE.Vector3((Math.random() - 0.5) * 0.3, 0.05, (Math.random() - 0.5) * 0.3);
  const ctrl = start.clone().addScaledVector(tip.dir, len * 0.55).add(bend);
  if ((tip.ord || 0) > 0) ctrl.y -= len * 0.12;

  const r0 = Math.max(0.05, tip.radius * 0.985);
  const r1 = Math.max(0.042, r0 * (isNew ? 0.9 : 0.955));
  const color = wikiColor(ev.wiki, tmpC).clone();
  if (isBot) color.multiplyScalar(0.8);
  const kind = isRevert ? 3 : isBot ? 2 : isNew ? 1 : 0;
  const dur = 0.9 + len * 0.5;
  writeBranch(start, ctrl, end, r0, r1, color, now, dur, kind);

  // glowing tip that travels with the growth
  const tipSize = isNew ? 0.75 : isBot ? 0.22 : 0.38;
  addSprite(end, isRevert ? new THREE.Color(1, 0.3, 0.25) : color, tipSize, 0, dur, now);
  if (isNew) addSprite(end, color.clone().lerp(new THREE.Color(1, 0.92, 0.7), 0.45), 1.7, 3, 7, now + dur * 0.8);

  tip.children++;
  const leader = (tip.ord || 0) === 0;
  const child = { pos: end, dir: dir.clone().lerp(end.clone().sub(ctrl).normalize(), 0.5).normalize(), radius: r1, depth: tip.depth + 1, children: 0, born: now, hueWiki: ev.wiki, limb: tip.limb, gen: (tip.gen || 0) + 1, az: azNew, ord: tip.ord || 0 };
  // a branch that has forked enough times stops being a tip; side buds sprout from its middle sometimes
  if (tip.children >= 3 + ((Math.random() * 3) | 0) || tip.depth > 40) {
    const idx = tips.indexOf(tip);
    if (idx >= 0) tips.splice(idx, 1);
  } else if (Math.random() < 0.7) {
    // leave a lateral bud partway along, giving forks
    const m = new THREE.Vector3(); bez(start, ctrl, end, 0.45 + Math.random() * 0.3, m);
    const sideAz = azNew + (Math.random() < 0.5 ? 1 : -1) * (0.7 + Math.random() * 0.9);
    const side = new THREE.Vector3(Math.cos(sideAz) * 0.8, 0.6, Math.sin(sideAz) * 0.8);
    tips.push({ pos: m, dir: side.normalize(), radius: (r0 + r1) * 0.36, depth: tip.depth + 1, children: 1, born: now, hueWiki: ev.wiki, limb: tip.limb, gen: (tip.gen || 0) + 1, az: sideAz, ord: (tip.ord || 0) + 1 });
  }
  tips.push(child);
  for (let i = tips.length - 1; i >= 0; i--) if (tips[i].children === 0 && tips[i].pos.y < topY - 12) tips.splice(i, 1);
  if (tips.length > MAX_TIPS) {
    // retire the lowest tip that has already grown at least once (never drop fresh buds)
    let li = -1;
    for (let i = 0; i < tips.length; i++) if (tips[i].children > 0 && (li < 0 || tips[i].pos.y < tips[li].pos.y)) li = i;
    if (li >= 0) tips.splice(li, 1);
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
let dist = 1, distTarget = 1;
let userDist = 1;
let focusY = 0;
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
    if (pinchStart > 0) userDist = THREE.MathUtils.clamp(pinchDist0 * pinchStart / Math.max(1, d), 0.35, 2.6);
  }
  lastInteract = simTime;
});
const release = (e) => { pointers.delete(e.pointerId); if (pointers.size < 2) pinchStart = 0; lastInteract = simTime; };
el.addEventListener("pointerup", release);
el.addEventListener("pointercancel", release);
el.addEventListener("wheel", (e) => { e.preventDefault(); userDist = THREE.MathUtils.clamp(userDist * Math.exp(e.deltaY * 0.0012), 0.35, 2.6); lastInteract = simTime; }, { passive: false });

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
let spawnAcc = 0;
let fpsFrames = 0, fpsTime = 0;
window.__wikiMind = { get total() { return total; }, get branches() { return written; }, get queue() { return queue.length; }, fps: 0, bloom: (v) => { bloom.enabled = v; }, geo: (st) => { const o = []; for (let b = st || 0; b < (st || 0) + 8; b++) { const vo = b * vpb; const ring = []; for (let k = 0; k <= RAD; k++) { const i = vo + 4 * (RAD + 1) + k; ring.push([bPos[i*3], bPos[i*3+1], bPos[i*3+2]].map(v => +v.toFixed(2))); } o.push(ring); } return o; }, cam: () => ({ p: camera.position.toArray(), f: focusY, d: dist, tips: [tips.length, tips.filter(t => t.children === 0).length, tips.filter(t => t.pos.y > topY - 4).length, +topY.toFixed(1)] }) };

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, clock.getDelta());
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

  // camera follows the crown
  let crown = -Infinity;
  for (const t of tips) crown = Math.max(crown, t.pos.y);
  if (!isFinite(crown)) crown = topY;
  const targetFocus = crown - 2.2;
  focusY += (targetFocus - focusY) * (1 - Math.exp(-dt * 0.6));

  const idle = simTime - lastInteract > 4 && pointers.size === 0;
  if (idle) { orbit += dt * 0.07; pitchTarget += (0.08 - pitchTarget) * dt * 0.3; }
  else orbit += orbitVel * dt * 2;
  orbitVel *= Math.pow(0.05, dt);
  pitch += (pitchTarget - pitch) * (1 - Math.exp(-dt * 6));

  // frame the tree: wider on portrait screens
  const aspect = camera.aspect;
  const fit = aspect < 1 ? Math.min(1.35, Math.pow(0.95 / aspect, 0.28)) : 1;
  distTarget = 13.0 * fit * userDist;
  dist += (distTarget - dist) * (1 - Math.exp(-dt * 4));

  const cy = focusY + Math.sin(pitch) * dist * 0.6 + 1.0;
  camera.position.set(Math.sin(orbit) * dist * Math.cos(pitch), cy, Math.cos(orbit) * dist * Math.cos(pitch));
  centerTarget.set(0, 0, 0);
  if (tips.length) { for (const t of tips) { centerTarget.x += t.pos.x; centerTarget.z += t.pos.z; } centerTarget.x /= tips.length; centerTarget.z /= tips.length; }
  center.lerp(centerTarget, 1 - Math.exp(-dt * 0.8));
  camera.position.x += center.x; camera.position.z += center.z;
  camera.lookAt(center.x, focusY + (aspect < 1 ? 1.2 : 0.4), center.z);
  if (scene.userData.dome) scene.userData.dome.position.copy(camera.position);

  branchMesh.material.uniforms.uTime.value = simTime;
  branchMesh.material.uniforms.uFocusY.value = focusY;
  sprMat.uniforms.uTime.value = simTime;
  partMat.uniforms.uTime.value = simTime;
  partMat.uniforms.uCenter.value.set(0, focusY, 0);

  composer.render();
}
animate();
