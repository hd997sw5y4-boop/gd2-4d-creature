// Smooth glass-brain renderer (Three.js r187, bundled). Mesh: MNI ICBM152 tissue envelope, meshopt-compressed.
import * as THREE from "/tmp/gd1-193/head/vendor/three/three.module.js";
import { EffectComposer } from "/tmp/gd1-193/head/vendor/three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "/tmp/sd_prev/vendor/three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "/tmp/gd1-193/head/vendor/three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "/tmp/gd1-193/head/vendor/three/addons/postprocessing/OutputPass.js";
import { MeshoptDecoder } from "./vendor/meshopt_decoder.mjs";

const MAXR = 48;

function buildAdj(n, idx) {
  const count = new Uint32Array(n);
  for (let i = 0; i < idx.length; i += 3) {
    for (let k = 0; k < 3; k++) { count[idx[i + k]] += 2; }
  }
  const off = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) off[i + 1] = off[i] + count[i];
  const list = new Uint32Array(off[n]);
  const fill = off.slice(0, n);
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i], b = idx[i + 1], c = idx[i + 2];
    list[fill[a]++] = b; list[fill[a]++] = c;
    list[fill[b]++] = c; list[fill[b]++] = a;
    list[fill[c]++] = a; list[fill[c]++] = b;
  }
  return { off, list };
}

async function loadMesh(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error("brain mesh " + res.status);
  const buf = await res.arrayBuffer();
  const dv = new DataView(buf);
  const hl = dv.getUint32(4, true);
  const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, hl)));
  let base = 8 + hl;
  while (base % 4) base++;
  await MeshoptDecoder.ready;
  const dec = (name, bytesPer) => {
    const s = meta.streams[name];
    const out = new Uint8Array(s.count * s.stride);
    MeshoptDecoder.decodeGltfBuffer(out, s.count, s.stride, new Uint8Array(buf, base + s.offset, s.length), s.mode);
    return out;
  };
  const parse = (which) => {
    const s = meta.streams[which + "V"];
    const vb = dec(which + "V");
    const n = s.count;
    const vdv = new DataView(vb.buffer, vb.byteOffset, vb.byteLength);
    const pos = new Float32Array(n * 3);
    const nrm = new Float32Array(n * 3);
    const reg = new Float32Array(n);
    const cur = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const o = i * 12;
      for (let k = 0; k < 3; k++) {
        pos[i * 3 + k] = vdv.getInt16(o + k * 2, true) * meta.scale;
        nrm[i * 3 + k] = (vb[o + 6 + k] << 24) >> 24 === -128 ? -1 : ((vb[o + 6 + k] << 24) >> 24) / 127;
      }
      reg[i] = vb[o + 9];
      cur[i] = vb[o + 10] / 255;
    }
    const ib = dec(which + "I");
    const idx = new Uint32Array(ib.buffer, ib.byteOffset, ib.byteLength / 4);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
    g.setAttribute("aRegion", new THREE.BufferAttribute(reg, 1));
    const nv = reg.length;
    g.setAttribute("aGlow", new THREE.BufferAttribute(new Float32Array(nv), 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aDim", new THREE.BufferAttribute(new Float32Array(nv).fill(1), 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aGlowCol", new THREE.BufferAttribute(new Float32Array(nv * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.userData.region = reg;
    g.setAttribute("aCurv", new THREE.BufferAttribute(cur, 1));
    g.setIndex(new THREE.BufferAttribute(idx.slice(), 1));
    g.userData.adj = buildAdj(g.attributes.aRegion.count, g.index.array);
    g.computeBoundingSphere();
    return g;
  };
  return { shell: parse("shell"), deep: parse("deep"), regions: meta.regions };
}

const GLOW_GLSL = `
uniform float uGlow[MAXR];
uniform vec3 uGlowCol[MAXR];
uniform float uDim[MAXR];
void regionGlow(float r, out float g, out vec3 col) {
  int i = int(r + 0.5);
  g = uGlow[i];
  col = uGlowCol[i];
}
float regionDim(float r) { return uDim[int(r + 0.5)]; }
`.replace(/MAXR/g, String(MAXR));

function makeUniforms() {
  return {
    uGlow: { value: new Float32Array(MAXR) },
    uGlowCol: { value: Array.from({ length: MAXR }, () => new THREE.Color(0, 0, 0)) },
    uDim: { value: new Float32Array(MAXR).fill(1) },
    uTime: { value: 0 },
    uOpacity: { value: 1 },
    uInside: { value: 0 },
    uCamDist: { value: 4.25 },
  };
}

const shellVert = `
attribute float aRegion;
attribute float aCurv;
attribute float aGlow;
attribute float aDim;
attribute vec3 aGlowCol;
varying vec3 vN;
varying vec3 vV;
varying float vR;
varying float vGlow;
varying float vDim;
varying vec3 vGlowCol;
varying float vC;
varying vec3 vP;
varying float vDepth;
void main() {
  vDepth = -(modelViewMatrix * vec4(position, 1.0)).z;
  vR = aRegion;
  vGlow = aGlow;
  vDim = aDim;
  vGlowCol = aGlowCol;
  vC = aCurv;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  vP = position;
  gl_Position = projectionMatrix * mv;
}
`;

const shellFrag = `
uniform float uTime;
uniform float uOpacity;
uniform float uBack;
uniform float uInside;
varying float vDepth;
varying vec3 vN;
varying vec3 vV;
varying float vR;
varying float vGlow;
varying float vDim;
varying vec3 vGlowCol;
varying float vC;
varying vec3 vP;
${GLOW_GLSL}
void main() {
  vec3 N = normalize(vN);
  if (uBack > 0.5) N = -N;
  vec3 V = normalize(vV);
  float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float fres = pow(1.0 - ndv, 2.6);
  // soft studio lighting
  vec3 L1 = normalize(vec3(0.45, 0.8, 0.65));
  vec3 L2 = normalize(vec3(-0.7, -0.2, 0.4));
  float diff = max(dot(N, L1), 0.0);
  float fill = max(dot(N, L2), 0.0);
  vec3 H = normalize(L1 + V);
  float spec = pow(max(dot(N, H), 0.0), 70.0);
  float sulc = smoothstep(0.35, 0.85, vC);   // 1 in sulci
  float gyri = 1.0 - sulc;
  vec3 tissue = vec3(0.56, 0.70, 0.94);
  vec3 col = tissue * (0.16 + 0.70 * diff + 0.16 * fill);
  col *= mix(1.0, 0.38, sulc);                 // darker grooves
  col += vec3(0.78, 0.90, 1.0) * fres * (0.75 + 0.25 * gyri);
  col += vec3(1.0) * spec * 0.7 * gyri;
  float alpha = 0.90 + 0.08 * fres;
  // region activation glow
  float g = vGlow; vec3 gc = vGlowCol;
  float dim = vDim;
  col *= dim;
  alpha *= mix(0.8, 1.0, dim);
  if (g > 0.001) {
    float body = 0.55 + 0.45 * diff;
    col = mix(col, gc * (0.75 + 0.55 * diff) + gc * fres * 0.6 + vec3(1.0) * g * 0.25 * gyri, min(1.0, g * 0.92));
    alpha = max(alpha, 0.9 * g);
  }
  if (uBack > 0.5) { col *= 0.35; alpha *= 0.25; }
  float softClip = mix(1.0, smoothstep(0.03, 0.35, vDepth), uInside);
  float frontFade = uBack > 0.5 ? 1.0 : mix(1.0, 0.85, uInside * (1.0 - fres));
  float shellFade = mix(1.0, 0.08, uInside) * frontFade * softClip;
  gl_FragColor = vec4(col * mix(1.0, 0.45, uInside), clamp(alpha, 0.0, 0.92) * uOpacity * shellFade);
}
`;

const deepVert = shellVert;
const deepFrag = `
uniform float uTime;
uniform float uBack;
uniform float uInside;
uniform float uPatch;
uniform float uCamDist;
varying float vDepth;
varying vec3 vN;
varying vec3 vV;
varying float vR;
varying float vGlow;
varying float vDim;
varying vec3 vGlowCol;
varying float vC;
${GLOW_GLSL}
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(vV);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fres = pow(1.0 - ndv, 2.2);
  vec3 L1 = normalize(vec3(0.45, 0.8, 0.65));
  vec3 L2 = normalize(vec3(-0.6, -0.3, 0.5));
  float diff = max(dot(N, L1), 0.0);
  float fill = max(dot(N, L2), 0.0);
  vec3 H = normalize(L1 + V);
  float spec = pow(max(dot(N, H), 0.0), 48.0);
  float dim = vDim;
  vec3 base = vec3(0.36, 0.56, 0.82);
  vec3 col = base * (0.16 + 0.62 * diff + 0.18 * fill) + vec3(0.6, 0.8, 1.0) * fres * 0.35 + vec3(1.0) * spec * 0.35;
  float alpha = 0.30 + 0.25 * fres;
  col *= dim;
  alpha *= mix(0.3, 1.0, dim);
  float g = vGlow; vec3 gc = vGlowCol;
  if (g > 0.001) {
    col = mix(col, gc * (0.55 + 0.6 * diff) + vec3(1.0) * g * 0.35 + gc * fres * 0.8, min(1.0, g * 1.1));
    alpha = mix(alpha, 0.95, g);
  }
  if (uInside > 0.0001) {
    vec3 innerBase = vec3(0.92, 0.57, 0.48);
    if (vR < 22.5) innerBase = vec3(0.55, 0.48, 0.91);
    else if (vR < 24.5) innerBase = vec3(1.0, 0.47, 0.48);
    else if (vR < 26.5) innerBase = vec3(0.96, 0.70, 0.35);
    else if (vR < 29.5) innerBase = vec3(0.75, 0.65, 0.95);
    else if (vR < 30.5) innerBase = vec3(0.40, 0.88, 0.72);
    else if (vR < 33.5) innerBase = vec3(0.35, 0.80, 0.85);
    else if (vR < 35.5) innerBase = vec3(0.95, 0.43, 0.72);
    else if (vR < 36.5) innerBase = vec3(0.78, 0.57, 1.0);
    else if (vR < 39.5) innerBase = vec3(1.0, 0.62, 0.40);
    else if (vR < 40.5) innerBase = vec3(0.85, 0.88, 0.96);
    else if (vR < 43.5) innerBase = vec3(0.47, 0.65, 0.95);
    else innerBase = vec3(0.42, 0.67, 0.90);
    float shade = 0.38 + 0.72 * diff + 0.20 * fill;
    vec3 inside = innerBase * shade + innerBase * fres * 0.45 + vec3(1.0) * spec * 0.35;
    inside *= mix(1.0, dim, 0.35);
    if (g > 0.001) {
      inside = mix(inside, gc * (0.75 + 0.45 * diff) + gc * fres * 0.5 + vec3(1.0) * g * 0.12, min(1.0, g * 0.95));
    }
    col = mix(col, inside, uInside);
    alpha = mix(alpha, mix(0.88, 0.98, clamp(g, 0.0, 1.0)), uInside);
    alpha *= mix(1.0, smoothstep(0.02, 0.16, vDepth), uInside);
  }
  if (uPatch > 0.5) {
    // Open insular and cingulate patches become a faint veil so the deep nuclei stay visible.
    float veil = mix(0.10, 0.30, clamp(g, 0.0, 1.0));
    alpha *= mix(1.0, veil, uInside);
  } else {
    float entering = 1.0 - smoothstep(0.65, 1.25, uCamDist);
    alpha *= mix(1.0, smoothstep(0.08, 0.48, vDepth), entering);
  }
  gl_FragColor = vec4(col, alpha);
}
`;

export async function createBrainRenderer(canvas, regionIds) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" });
  renderer.setClearColor(0x000000, 1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.92;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 50);
  camera.position.set(0, 0, 4.25);
  const group = new THREE.Group();
  group.rotation.order = "YXZ";
  scene.add(group);

  const mesh = await loadMesh("/brain/brain-mesh.bin");
  const indexOf = new Map();
  mesh.regions.forEach((id, i) => indexOf.set(id, i));

  const su = makeUniforms();
  const shellMat = (back) => new THREE.ShaderMaterial({
    vertexShader: shellVert,
    fragmentShader: shellFrag,
    uniforms: { ...su, uBack: { value: back ? 1 : 0 } },
    transparent: true,
    depthWrite: false,
    side: back ? THREE.BackSide : THREE.FrontSide,
  });
  const backMesh = new THREE.Mesh(mesh.shell, shellMat(true));
  const frontMesh = new THREE.Mesh(mesh.shell, shellMat(false));
  backMesh.renderOrder = 1;
  frontMesh.renderOrder = 3;

  const du = makeUniforms();
  const deepMat = new THREE.ShaderMaterial({
    vertexShader: deepVert,
    fragmentShader: deepFrag,
    uniforms: { ...du, uBack: { value: 0 } },
    transparent: true,
    depthWrite: true,
    side: THREE.FrontSide,
  });
  const coreIdx = [], patchIdx = [];
  {
    const ids = mesh.deep.index.array, regs = mesh.deep.userData.region;
    for (let i = 0; i < ids.length; i += 3) {
      const r = regs[ids[i]];
      const dst = r >= 17.5 && r < 22.5 ? patchIdx : coreIdx;
      dst.push(ids[i], ids[i + 1], ids[i + 2]);
    }
  }
  const shared = () => {
    const sg = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(mesh.deep.attributes)) sg.setAttribute(name, attr);
    sg.boundingSphere = mesh.deep.boundingSphere;
    return sg;
  };
  const coreGeo = shared(), patchGeo = shared();
  coreGeo.setIndex(new THREE.BufferAttribute(new Uint32Array(coreIdx), 1));
  patchGeo.setIndex(new THREE.BufferAttribute(new Uint32Array(patchIdx), 1));
  du.uPatch = { value: 0 };
  deepMat.uniforms.uPatch = du.uPatch;
  const deepMesh = new THREE.Mesh(coreGeo, deepMat);
  deepMesh.renderOrder = 2;
  const patchMesh = new THREE.Mesh(patchGeo, new THREE.ShaderMaterial({
    vertexShader: deepVert,
    fragmentShader: deepFrag,
    uniforms: { ...du, uBack: { value: 0 }, uPatch: { value: 1 } },
    transparent: true,
    depthWrite: true,
    side: THREE.FrontSide,
  }));
  patchMesh.renderOrder = 2.1;
  group.add(backMesh, deepMesh, patchMesh, frontMesh);

  // faint atmosphere halo behind the brain
  const halo = new THREE.Mesh(
    new THREE.SphereGeometry(1.75, 32, 24),
    new THREE.ShaderMaterial({
      vertexShader: "varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }",
      uniforms: { uFade: { value: 1 } },
      fragmentShader: "uniform float uFade; varying vec3 vN; varying vec3 vV; void main(){ float f = pow(clamp(dot(normalize(vN), normalize(vV)),0.0,1.0), 3.0); gl_FragColor = vec4(vec3(0.10,0.22,0.42)*f*0.55*uFade, 1.0); }",
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
    })
  );
  halo.renderOrder = 0;
  scene.add(halo);

  // pathways
  const pathGroup = new THREE.Group();
  group.add(pathGroup);
  const tubeVert = `
  attribute float aT;
  attribute float aSide;
  varying float vT;
  varying vec3 vN;
  varying vec3 vV;
  void main(){
    vT = aT;
    vec4 mv = modelViewMatrix * vec4(position,1.0);
    vN = normalize(normalMatrix * normal);
    vV = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }`;
  const tubeFrag = `
  uniform vec3 uColor;
  uniform float uStrength;
  uniform float uHead;
  uniform float uInhibit;
  uniform float uInside;
  varying float vT;
  varying vec3 vN;
  varying vec3 vV;
  void main(){
    float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.5);
    float core = 1.0 - fres;
    vec3 col = uColor * (0.35 + 0.4 * core);
    float a = (0.22 + 0.25 * core) * uStrength;
    if (uInhibit > 0.5) {
      float dash = step(0.5, fract(vT * 14.0));
      a *= mix(0.25, 1.0, dash);
    } else {
      // comet: bright head with fading tail behind it
      float d = uHead - vT;
      float tail = d >= 0.0 ? exp(-d * 9.0) : exp(d * 60.0);
      float head = exp(-abs(d) * 45.0);
      col += mix(uColor, vec3(1.0), 0.7) * tail * 1.6 + vec3(1.0) * head * 1.2;
      a += (tail * 0.7 + head * 0.3) * uStrength;
    }
    col *= 1.0 + 0.35 * uInside;
    a *= 1.0 + 0.8 * uInside;
    gl_FragColor = vec4(col * uStrength + col * 0.0, clamp(a, 0.0, 1.0));
  }`;

  const ringGeo = new THREE.RingGeometry(0.86, 1.0, 96);
  const rings = [];
  for (let i = 0; i < 12; i++) {
    const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
      color: 0xb0e8ff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
    }));
    m.visible = false;
    m.renderOrder = 5;
    scene.add(m);
    rings.push(m);
  }
  // soft glow sprite texture for comet heads
  const spriteCanvas = document.createElement("canvas");
  spriteCanvas.width = spriteCanvas.height = 64;
  {
    const c = spriteCanvas.getContext("2d");
    const grd = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, "rgba(255,255,255,1)");
    grd.addColorStop(0.25, "rgba(255,255,255,0.65)");
    grd.addColorStop(1, "rgba(255,255,255,0)");
    c.fillStyle = grd;
    c.fillRect(0, 0, 64, 64);
  }
  const spriteTex = new THREE.CanvasTexture(spriteCanvas);

  let tubes = [];
  let tubeKey = "";
  function clearTubes() {
    for (const t of tubes) {
      pathGroup.remove(t.mesh);
      t.mesh.geometry.dispose();
      t.mesh.material.dispose();
      if (t.sprite) { pathGroup.remove(t.sprite); t.sprite.material.dispose(); }
    }
    tubes = [];
  }

  function buildTubes(links, centroidMap, causeColor, regColor) {
    clearTubes();
    links.forEach(([fromId, toId, mode], l) => {
      const fromList = centroidMap.get(fromId);
      const toList = centroidMap.get(toId);
      if (!fromList || !toList) return;
      const pairCount = Math.max(fromList.length, toList.length);
      for (let s = 0; s < pairCount; s++) {
        const p0 = fromList[Math.min(s, fromList.length - 1)];
        const p2 = toList[Math.min(s, toList.length - 1)];
        const mid = new THREE.Vector3((p0[0] + p2[0]) * 0.5, (p0[1] + p2[1]) * 0.5 + 0.09, (p0[2] + p2[2]) * 0.5);
        const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(...p0), mid, new THREE.Vector3(...p2));
        const seg = 64, radial = 10;
        const geo = new THREE.TubeGeometry(curve, seg, mode === "inhibit" ? 0.006 : 0.0085, radial, false);
        const count = geo.attributes.position.count;
        const aT = new Float32Array(count);
        for (let i = 0; i < count; i++) aT[i] = Math.floor(i / (radial + 1)) / seg;
        geo.setAttribute("aT", new THREE.BufferAttribute(aT, 1));
        const inhibit = mode === "inhibit";
        const mat = new THREE.ShaderMaterial({
          vertexShader: tubeVert,
          fragmentShader: tubeFrag,
          uniforms: {
            uColor: { value: new THREE.Color(inhibit ? "#B0E8FF" : causeColor) },
            uStrength: { value: 0 },
            uHead: { value: 0 },
            uInhibit: { value: inhibit ? 1 : 0 },
            uInside: su.uInside,
          },
          transparent: true,
          depthWrite: false,
          depthTest: false,
          blending: THREE.AdditiveBlending,
        });
        const m = new THREE.Mesh(geo, mat);
        m.renderOrder = 4;
        pathGroup.add(m);
        let sprite = null;
        if (!inhibit) {
          sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: spriteTex, color: new THREE.Color(causeColor).lerp(new THREE.Color(1, 1, 1), 0.55), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }));
          sprite.renderOrder = 6;
          sprite.scale.setScalar(0.07);
          pathGroup.add(sprite);
        }
        tubes.push({ mesh: m, sprite, curve, inhibit, l, target: new THREE.Vector3(...p2) });
      }
    });
  }

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.28, 0.45, 0.85);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  // quality scaling
  const isPhone = Math.min(window.screen.width, window.screen.height) < 820 || /iPhone|Android/i.test(navigator.userAgent);
  let quality = isPhone ? 1 : 2; // pixel ratio cap index
  const prCaps = [1, Math.min(1.5, window.devicePixelRatio || 1), Math.min(2, window.devicePixelRatio || 1)];
  let pr = isPhone ? prCaps[1] : prCaps[2];
  let frameAcc = 0, frameCount = 0, lastAdjust = performance.now();
  let width = 1, height = 1;

  function resize() {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    width = w; height = h;
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);
    composer.setPixelRatio(pr);
    composer.setSize(w, h);
    bloom.setSize(Math.max(64, Math.round(w * pr * 0.5)), Math.max(64, Math.round(h * pr * 0.5)));
  }

  const glowSmooth = new Float32Array(MAXR);
  const dimSmooth = new Float32Array(MAXR).fill(1);
  const tmpColor = new THREE.Color();

  function setGlowUniforms(u, targets, colors, dims, dt) {
    const G = u.uGlow.value, D = u.uDim.value;
    for (let i = 0; i < MAXR; i++) {
      G[i] = targets[i];
      D[i] = dims[i];
      u.uGlowCol.value[i].copy(colors[i]);
    }
  }

  const targetGlow = new Float32Array(MAXR);
  const targetDim = new Float32Array(MAXR);
  const glowColors = Array.from({ length: MAXR }, () => new THREE.Color(1, 1, 1));

  const worldPos = new THREE.Vector3();

  const scratch = new Map();
  function updateVertexGlow(geo, G, D, colors) {
    const reg = geo.userData.region;
    const n = reg.length;
    let sc = scratch.get(geo);
    if (!sc) { sc = { g: new Float32Array(n), d: new Float32Array(n), c: new Float32Array(n * 3), g2: new Float32Array(n), d2: new Float32Array(n), c2: new Float32Array(n * 3) }; scratch.set(geo, sc); }
    for (let i = 0; i < n; i++) {
      const r = reg[i];
      sc.g[i] = G[r];
      sc.d[i] = D[r];
      const col = colors[r];
      sc.c[i * 3] = col.r; sc.c[i * 3 + 1] = col.g; sc.c[i * 3 + 2] = col.b;
    }
    const { off, list } = geo.userData.adj;
    let g = sc.g, d = sc.d, c = sc.c, g2 = sc.g2, d2 = sc.d2, c2 = sc.c2;
    for (let it = 0; it < 7; it++) {
      for (let i = 0; i < n; i++) {
        const a = off[i], b = off[i + 1];
        const cnt = b - a;
        let sg = 0, sd = 0, sr = 0, sgg = 0, sb = 0, sw = 0;
        for (let k = a; k < b; k++) {
          const j = list[k];
          sg += g[j]; sd += d[j];
          // weight color by glow so unlit neighbors don't wash hue
          const w = g[j] + 0.02;
          sr += c[j * 3] * w; sgg += c[j * 3 + 1] * w; sb += c[j * 3 + 2] * w; sw += w;
        }
        const inv = cnt > 0 ? 1 / cnt : 0;
        g2[i] = cnt > 0 ? g[i] * 0.4 + sg * inv * 0.6 : g[i];
        d2[i] = cnt > 0 ? d[i] * 0.4 + sd * inv * 0.6 : d[i];
        const own = g[i] + 0.02;
        const tw = sw + own;
        c2[i * 3] = (sr + c[i * 3] * own) / tw;
        c2[i * 3 + 1] = (sgg + c[i * 3 + 1] * own) / tw;
        c2[i * 3 + 2] = (sb + c[i * 3 + 2] * own) / tw;
      }
      [g, g2] = [g2, g]; [d, d2] = [d2, d]; [c, c2] = [c2, c];
    }
    const ag = geo.attributes.aGlow, ad = geo.attributes.aDim, ac = geo.attributes.aGlowCol;
    ag.array.set(g); ad.array.set(d); ac.array.set(c);
    ag.needsUpdate = true; ad.needsUpdate = true; ac.needsUpdate = true;
  }

  return {
    regions: mesh.regions,
    render(state) {
      const now = performance.now();
      const {
        dt, yaw, pitch, zoom, causeSet, resultSet, regSet, causeGlow, resultGlow, regGlow,
        selId, hovId, nonActiveMul, causeRgb, resultRgb, activeP, elapsed, centroidMap, regionIds: ids,
      } = state;
      if (canvas.clientWidth !== width || canvas.clientHeight !== height) resize();

      // adaptive quality
      frameAcc += dt; frameCount++;
      if (now - lastAdjust > 1500) {
        const avg = frameAcc / Math.max(1, frameCount);
        if (avg > 0.024 && pr > 1) { pr = Math.max(1, pr - 0.25); resize(); }
        else if (avg > 0.03 && bloom.enabled) { bloom.enabled = false; }
        frameAcc = 0; frameCount = 0; lastAdjust = now;
      }

      group.rotation.y = yaw;
      group.rotation.x = pitch;

      const minDim = Math.min(width, height * 0.85);
      const focal = minDim * 1.52 * Math.min(Math.max(zoom, 0.55), 1.04);
      const camDist = zoom > 1.04 ? (4.25 * 1.04) / zoom : zoom < 0.55 ? (4.25 * 0.55) / zoom : 4.25;
      camera.position.set(0, 0, camDist);
      camera.near = zoom > 1.04 ? 0.01 : 0.1;
      camera.far = Math.max(50, camDist + 20);
      const approach = Math.log(4.25 / camDist) / Math.log(4.25 / 2.32);
      const ft = THREE.MathUtils.clamp(approach, 0, 1);
      const inside = ft * ft * (3 - 2 * ft);
      su.uInside.value = inside;
      du.uInside.value = inside;
      du.uCamDist.value = camDist;
      patchMesh.material.depthWrite = inside < 0.15;
      halo.material.uniforms.uFade.value = 1 - 0.75 * inside;
      camera.aspect = width / height;
      camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(height / 2 / focal));
      const cy = height * 0.455;
      camera.setViewOffset(width, height, 0, cy - height / 2, width, height);
      camera.updateProjectionMatrix();

      // glow targets
      targetGlow.fill(0);
      const anyActive = (activeP && Math.max(causeGlow, resultGlow, regGlow) > 0.04) || selId !== null;
      for (const id of ids) {
        const i = indexOf.get(id);
        if (i === undefined) continue;
        let g = 0;
        let active = false;
        if (causeSet && causeSet.has(id) && causeGlow > 0.006) { g = causeGlow; glowColors[i].setRGB(causeRgb[0] / 255, causeRgb[1] / 255, causeRgb[2] / 255); active = true; }
        else if (resultSet && resultSet.has(id) && resultGlow > 0.006) { g = resultGlow * 0.86; glowColors[i].setRGB(resultRgb[0] / 255, resultRgb[1] / 255, resultRgb[2] / 255); active = true; }
        else if (regSet && regSet.has(id) && regGlow > 0.006) { g = regGlow * 0.62; glowColors[i].setRGB(0.69, 0.91, 1.0); active = true; }
        else if (selId === id) { g = 0.72 + 0.28 * Math.sin(now * 0.0035); glowColors[i].setRGB(0, 0.94, 1); active = true; }
        else if (hovId === id) { g = 0.42; glowColors[i].setRGB(0.78, 0.91, 1); active = true; }
        targetGlow[i] = g;
        const participating = active || (hovId === id);
        targetDim[i] = anyActive && !participating ? nonActiveMul : 1;
      }
      const k = Math.min(1, dt * 8);
      for (let i = 0; i < MAXR; i++) {
        glowSmooth[i] += (targetGlow[i] - glowSmooth[i]) * k;
        dimSmooth[i] += (targetDim[i] - dimSmooth[i]) * Math.min(1, dt * 6.5);
      }
      updateVertexGlow(mesh.shell, glowSmooth, dimSmooth, glowColors);
      updateVertexGlow(mesh.deep, glowSmooth, dimSmooth, glowColors);

      // pathways
      const links = activeP ? activeP.pathwayLinks : [];
      const key = activeP ? activeP.id : "";
      if (key !== tubeKey) {
        tubeKey = key;
        if (activeP) buildTubes(links, centroidMap, activeP.neonHex, "#B0E8FF");
        else clearTubes();
      }
      const linkStrength = activeP ? Math.max(causeGlow, resultGlow, regGlow) * 0.92 : 0;
      const pulsePhase = (elapsed % 1350) / 1350;
      let ringIdx = 0;
      for (const t of tubes) {
        const vis = linkStrength > 0.02;
        t.mesh.visible = vis;
        t.mesh.material.uniforms.uStrength.value = linkStrength;
        const headT = (pulsePhase + t.l * 0.19) % 1;
        t.mesh.material.uniforms.uHead.value = headT;
        if (t.sprite) {
          t.sprite.visible = vis;
          t.curve.getPoint(headT, t.sprite.position);
          t.sprite.material.opacity = linkStrength;
          const fade = Math.min(1, headT * 8, (1 - headT) * 8);
          t.sprite.material.opacity = linkStrength * fade;
        }
        if (t.inhibit && ringIdx + 2 <= rings.length) {
          for (let q = 0; q < 2; q++) {
            const ring = rings[ringIdx++];
            ring.visible = vis;
            t.target.clone().applyMatrix4(group.matrixWorld);
            group.localToWorld(worldPos.copy(t.target));
            ring.position.copy(worldPos);
            ring.quaternion.copy(camera.quaternion);
            const phase = (pulsePhase + t.l * 0.21 + q * 0.5) % 1;
            const radius = 0.035 + phase * 0.11;
            ring.scale.setScalar(radius);
            ring.material.opacity = Math.pow(1 - phase, 1.6) * 0.75 * linkStrength * Math.min(1, phase * 6);
          }
        }
      }
      for (; ringIdx < rings.length; ringIdx++) rings[ringIdx].visible = false;

      canvas.dataset.brainZoom = zoom.toFixed(3);
      canvas.dataset.brainDistance = camDist.toFixed(3);
      canvas.dataset.brainShellOpacity = (1 - 0.92 * inside).toFixed(3);
      composer.render();
    },
  };
}
