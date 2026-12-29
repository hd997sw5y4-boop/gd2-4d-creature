import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { enableFarZoom } from "./far-zoom.js";
import {
  buildRotation4D,
  transpose4x4,
  mulMat4Vec4,
  wDepthToRGB,
  createCreatureShadowTopology
} from "./math4d.js";
import { QuantumController } from "./quantum.js";
import { sliceVertexShader, sliceFragmentShader } from "./sliceShader.js";

// --- State ---
const urlParams = new URLSearchParams(window.location.search);
const initialMode = ["slice", "shadow", "both"].includes(urlParams.get("mode"))
  ? urlParams.get("mode")
  : "both";

let viewMode = initialMode;
let paused = false;
let autoW = urlParams.get("autow") !== "0";
let sliceW = parseFloat(urlParams.get("w") || "0") || 0;

const isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) || Math.min(window.innerWidth, window.innerHeight) < 768;

// --- Scene & Renderer ---
const container = document.getElementById("canvas-wrap");
const renderer = new THREE.WebGLRenderer({
  antialias: true,
  alpha: false,
  powerPreference: "high-performance"
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.xr.enabled = true;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x04050c);

const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.08, 120);
camera.position.set(0, 0.35, 4.35);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.enablePan = false;
controls.minDistance = 1.8;
controls.maxDistance = 9.0;
controls.target.set(0, 0, 0);
const farZoom = enableFarZoom({ THREE, camera, controls, defaultDistance: camera.position.length(), previousMax: 9 });

// --- Cosmic Nebula Backdrop Sphere ---
const nebulaGeo = new THREE.SphereGeometry(48, 32, 24);
const nebulaMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  uniforms: { uTime: { value: 0 } },
  vertexShader: /* glsl */ `
    varying vec3 vDir;
    void main() {
      vDir = normalize(position);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    precision mediump float;
    varying vec3 vDir;
    uniform float uTime;

    float hash(vec3 p) {
      p = fract(p * 0.3183099 + 0.1);
      p *= 17.0;
      return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
    }

    float noise(vec3 x) {
      vec3 i = floor(x);
      vec3 f = fract(x);
      f = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(mix(hash(i + vec3(0,0,0)), hash(i + vec3(1,0,0)), f.x),
            mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
        mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
            mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y),
        f.z
      );
    }

    void main() {
      vec3 d = normalize(vDir);
      float n1 = noise(d * 2.4 + vec3(0.0, uTime * 0.015, 0.0));
      float n2 = noise(d * 5.2 - vec3(uTime * 0.01, 0.0, 0.0));
      float neb = n1 * 0.65 + n2 * 0.35;

      vec3 deep = vec3(0.016, 0.020, 0.052);
      vec3 violet = vec3(0.11, 0.045, 0.22);
      vec3 teal = vec3(0.025, 0.13, 0.19);
      vec3 col = deep;
      col += violet * smoothstep(0.38, 0.85, neb) * (0.55 + 0.45 * d.y);
      col += teal * smoothstep(0.45, 0.90, n2) * (0.55 - 0.45 * d.y);
      gl_FragColor = vec4(col, 1.0);
    }
  `
});
const nebula = new THREE.Mesh(nebulaGeo, nebulaMat);
scene.add(nebula);


// Soft circular radial-glow sprite texture (eliminates square WebGL point sprites)
function createGlowSpriteTexture() {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, "rgba(255, 255, 255, 1.0)");
  grad.addColorStop(0.28, "rgba(255, 255, 255, 0.82)");
  grad.addColorStop(0.62, "rgba(200, 240, 255, 0.22)");
  grad.addColorStop(1.0, "rgba(0, 0, 0, 0.0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}
const glowTex = createGlowSpriteTexture();

// --- Subtle 3D Bioluminescent Dust / Starfield ---
const particleCount = isMobile ? 420 : 780;
const pPositions = new Float32Array(particleCount * 3);
const pColors = new Float32Array(particleCount * 3);
for (let i = 0; i < particleCount; i++) {
  const r = 3.2 + Math.random() * 18.0;
  const theta = Math.random() * Math.PI * 2;
  const phi = Math.acos(2 * Math.random() - 1);
  pPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
  pPositions[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
  pPositions[i * 3 + 2] = r * Math.cos(phi);

  const tint = Math.random();
  pColors[i * 3] = 0.55 + 0.45 * tint;
  pColors[i * 3 + 1] = 0.72 + 0.25 * (1 - Math.abs(tint - 0.5));
  pColors[i * 3 + 2] = 0.95;
}
const pGeo = new THREE.BufferGeometry();
pGeo.setAttribute("position", new THREE.BufferAttribute(pPositions, 3));
pGeo.setAttribute("color", new THREE.BufferAttribute(pColors, 3));
const pMat = new THREE.PointsMaterial({
  size: 0.14,
  map: glowTex,
  vertexColors: true,
  transparent: true,
  opacity: 0.78,
  blending: THREE.AdditiveBlending,
  depthWrite: false
});
const starField = new THREE.Points(pGeo, pMat);
scene.add(starField);

// --- Creature Root Group (repositioned automatically in VR) ---
const creatureGroup = new THREE.Group();
scene.add(creatureGroup);

// --- 1. Slice Mode Mesh (4D SDF Raymarcher on BackSide Bounding Sphere) ---
const BOUNDING_RADIUS = 2.65;
const rotMat4 = new THREE.Matrix4();
const rotMat4Inv = new THREE.Matrix4();

const sliceUniforms = {
  uRot4DInv: { value: rotMat4Inv },
  uSliceW: { value: sliceW },
  uTime: { value: 0 },
  uMorph: { value: 0.45 },
  uLimbReach: { value: 1.05 },
  uLimbTwist: { value: 0.35 },
  uPulseRate: { value: 1.3 },
  uHueShift: { value: 0.0 },
  uRadius: { value: BOUNDING_RADIUS },
  uMaxSteps: { value: isMobile ? 56 : 84 }
};

const sliceGeo = new THREE.SphereGeometry(BOUNDING_RADIUS, 36, 26);
const sliceMat = new THREE.ShaderMaterial({
  vertexShader: sliceVertexShader,
  fragmentShader: sliceFragmentShader,
  uniforms: sliceUniforms,
  side: THREE.BackSide,
  transparent: true,
  depthWrite: false
});
const sliceMesh = new THREE.Mesh(sliceGeo, sliceMat);
sliceMesh.renderOrder = 1;
creatureGroup.add(sliceMesh);

// --- 2. Shadow Mode Mesh (4D -> 3D Perspective Projection of 24-cell + Tesseract + 8 Tentacles) ---
const shadowGroup = new THREE.Group();
creatureGroup.add(shadowGroup);

const topo = createCreatureShadowTopology();
const vertCount = topo.baseVertices.length;
const animated4D = topo.baseVertices.map(v => [v[0], v[1], v[2], v[3]]);
const projected3D = new Float32Array(vertCount * 3);
const projectedW = new Float32Array(vertCount);

// Shadow edges
const edgePosArr = new Float32Array(topo.edges.length * 2 * 3);
const edgeColArr = new Float32Array(topo.edges.length * 2 * 3);
const edgeGeo = new THREE.BufferGeometry();
edgeGeo.setAttribute("position", new THREE.BufferAttribute(edgePosArr, 3));
edgeGeo.setAttribute("color", new THREE.BufferAttribute(edgeColArr, 3));
const edgeMat = new THREE.LineBasicMaterial({
  vertexColors: true,
  transparent: true,
  opacity: 0.85,
  blending: THREE.AdditiveBlending,
  depthWrite: false
});
const shadowEdges = new THREE.LineSegments(edgeGeo, edgeMat);
shadowEdges.renderOrder = 2;
shadowGroup.add(shadowEdges);

// Translucent glowing 4D cells (faces)
const facePosArr = new Float32Array(topo.faces.length * 3 * 3);
const faceColArr = new Float32Array(topo.faces.length * 3 * 3);
const faceGeo = new THREE.BufferGeometry();
faceGeo.setAttribute("position", new THREE.BufferAttribute(facePosArr, 3));
faceGeo.setAttribute("color", new THREE.BufferAttribute(faceColArr, 3));
const faceMat = new THREE.MeshBasicMaterial({
  vertexColors: true,
  transparent: true,
  opacity: 0.14,
  side: THREE.DoubleSide,
  blending: THREE.AdditiveBlending,
  depthWrite: false
});
const shadowFaces = new THREE.Mesh(faceGeo, faceMat);
shadowFaces.renderOrder = 2;
shadowGroup.add(shadowFaces);

// Glowing 4D vertex nodes (especially tentacle tips & polytope joints)
const nodePosArr = new Float32Array(vertCount * 3);
const nodeColArr = new Float32Array(vertCount * 3);
const nodeGeo = new THREE.BufferGeometry();
nodeGeo.setAttribute("position", new THREE.BufferAttribute(nodePosArr, 3));
nodeGeo.setAttribute("color", new THREE.BufferAttribute(nodeColArr, 3));
const nodeMat = new THREE.PointsMaterial({
  size: 0.17,
  map: glowTex,
  vertexColors: true,
  transparent: true,
  opacity: 0.92,
  blending: THREE.AdditiveBlending,
  depthWrite: false
});
const shadowNodes = new THREE.Points(nodeGeo, nodeMat);
shadowNodes.renderOrder = 3;
shadowGroup.add(shadowNodes);

// Faint hyperplane ring indicator in Shadow mode showing where W = w0 cuts
const ringGeo = new THREE.RingGeometry(1.42, 1.45, 72);
const ringMat = new THREE.MeshBasicMaterial({
  color: 0x5ef2e6,
  transparent: true,
  opacity: 0.22,
  side: THREE.DoubleSide,
  blending: THREE.AdditiveBlending,
  depthWrite: false
});
const sliceIndicatorRing = new THREE.Mesh(ringGeo, ringMat);
sliceIndicatorRing.rotation.x = Math.PI * 0.5;
shadowGroup.add(sliceIndicatorRing);

// --- Quantum Controller ---
const quantum = new QuantumController();

// --- HUD Wiring ---
const elDot = document.getElementById("q-dot");
const elStatus = document.getElementById("q-status");
const elNumbers = document.getElementById("q-numbers");
const elAngles = document.getElementById("angles-readout");
const elWSlider = document.getElementById("w-slider");
const elWVal = document.getElementById("w-val");
const elAutoW = document.getElementById("btn-auto-w");
const elPause = document.getElementById("btn-pause");
const elVR = document.getElementById("btn-vr");
const elExplainer = document.getElementById("explainer");
const elQuantumPanel = document.getElementById("quantum-panel");
const elHudToggle = document.getElementById("btn-hud-toggle");
const modeButtons = Array.from(document.querySelectorAll(".mode-btn"));

quantum.onStatusChange = ({ isLive, statusText }) => {
  elStatus.textContent = statusText;
  elDot.className = "status-dot " + (isLive ? "live" : "offline");
};
quantum.init();

function applyViewMode(mode) {
  viewMode = mode;
  for (const btn of modeButtons) {
    const active = btn.dataset.mode === mode;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  }
  if (mode === "slice") {
    sliceMesh.visible = true;
    shadowGroup.visible = false;
  } else if (mode === "shadow") {
    sliceMesh.visible = false;
    shadowGroup.visible = true;
    edgeMat.opacity = 0.78;
    faceMat.opacity = 0.045;
    nodeMat.opacity = 0.92;
    sliceIndicatorRing.visible = true;
  } else {
    // "both": lush organic solid 3D slice framed inside a faint ethereal 4D shadow
    sliceMesh.visible = true;
    shadowGroup.visible = true;
    edgeMat.opacity = 0.30;
    faceMat.opacity = 0.018;
    nodeMat.opacity = 0.48;
    sliceIndicatorRing.visible = false;
  }
}
applyViewMode(viewMode);

modeButtons.forEach(btn => {
  btn.addEventListener("click", () => applyViewMode(btn.dataset.mode));
});

elWSlider.value = String(sliceW);
elWVal.textContent = sliceW.toFixed(2);
elAutoW.classList.toggle("active", autoW);

elWSlider.addEventListener("input", () => {
  autoW = false;
  elAutoW.classList.remove("active");
  sliceW = parseFloat(elWSlider.value);
  elWVal.textContent = sliceW.toFixed(2);
});

elAutoW.addEventListener("click", () => {
  autoW = !autoW;
  elAutoW.classList.toggle("active", autoW);
});

elPause.addEventListener("click", () => {
  paused = !paused;
  elPause.textContent = paused ? "Resume" : "Pause";
});

document.getElementById("btn-reset-view").addEventListener("click", () => farZoom.resetOrbit());

document.getElementById("btn-dismiss-explainer").addEventListener("click", () => {
  elExplainer.classList.add("hidden");
});

elHudToggle.addEventListener("click", () => {
  const collapsed = elQuantumPanel.classList.toggle("collapsed");
  elHudToggle.textContent = collapsed ? "▸" : "▾";
});

// Keyboard shortcuts for desktop
window.addEventListener("keydown", (e) => {
  if (e.key === "1") applyViewMode("slice");
  else if (e.key === "2") applyViewMode("shadow");
  else if (e.key === "3") applyViewMode("both");
  else if (e.code === "Space") {
    e.preventDefault();
    paused = !paused;
    elPause.textContent = paused ? "Resume" : "Pause";
  }
});

// --- WebXR (Meta Quest 2) Support ---
let currentXRSession = null;
let xrModeCooldown = 0;
const MODE_ORDER = ["slice", "shadow", "both"];

if ("xr" in navigator && navigator.xr) {
  navigator.xr.isSessionSupported("immersive-vr").then((supported) => {
    if (supported) {
      elVR.classList.remove("hidden");
    }
  }).catch(() => {});
}

elVR.addEventListener("click", async () => {
  if (!navigator.xr) return;
  if (currentXRSession) {
    await currentXRSession.end();
    return;
  }
  try {
    const session = await navigator.xr.requestSession("immersive-vr", {
      optionalFeatures: ["local-floor", "bounded-floor"]
    });
    currentXRSession = session;
    renderer.xr.setFramebufferScaleFactor(0.8);
    await renderer.xr.setSession(session);
    elVR.textContent = "Exit VR";

    // Float creature comfortably in front of the VR user at ~1.15m diameter
    creatureGroup.position.set(0, 1.42, -1.75);
    creatureGroup.scale.setScalar(0.55);
    sliceUniforms.uMaxSteps.value = 44;

    session.addEventListener("end", () => {
      currentXRSession = null;
      elVR.textContent = "Enter VR";
      creatureGroup.position.set(0, 0, 0);
      creatureGroup.scale.setScalar(1.0);
      sliceUniforms.uMaxSteps.value = isMobile ? 56 : 84;
    });
  } catch (err) {
    console.warn("WebXR session start failed:", err);
  }
});

function handleXRControllers(dt) {
  if (!currentXRSession) return;
  if (xrModeCooldown > 0) xrModeCooldown -= dt;

  for (const source of currentXRSession.inputSources) {
    const gp = source.gamepad;
    if (!gp) continue;

    // Right thumbstick moves slicing hyperplane through W
    if (source.handedness === "right") {
      const stickY = gp.axes[3] ?? gp.axes[1] ?? 0;
      const stickX = gp.axes[2] ?? gp.axes[0] ?? 0;
      const delta = Math.abs(stickY) > Math.abs(stickX) ? -stickY : stickX;
      if (Math.abs(delta) > 0.14) {
        autoW = false;
        sliceW = Math.max(-1.45, Math.min(1.45, sliceW + delta * dt * 1.15));
      }
    }

    // Left trigger or left thumbstick press / X button cycles view modes
    if (source.handedness === "left" && xrModeCooldown <= 0) {
      const triggerPressed = gp.buttons[0]?.pressed;
      const stickPressed = gp.buttons[3]?.pressed;
      const xPressed = gp.buttons[4]?.pressed;
      if (triggerPressed || stickPressed || xPressed) {
        const nextIdx = (MODE_ORDER.indexOf(viewMode) + 1) % MODE_ORDER.length;
        applyViewMode(MODE_ORDER[nextIdx]);
        xrModeCooldown = 0.45;
      }
    }
  }
}

// --- Shadow Projection Updater ---
const tmpVec4 = [0, 0, 0, 0];
const tmpRGB = [0, 0, 0];
const rawMat = new Float32Array(16);
const rawMatInv = new Float32Array(16);

function updateShadowGeometry(elapsed) {
  // Animate 4D tentacles identically to the slice shader
  const reach = 0.65 + 0.92 * quantum.limbReach;
  for (const t of topo.tentacleMeta) {
    const ax = t.axis;
    for (let s = 0; s < t.count; s++) {
      const u = s / (t.count - 1);
      const axisCoord = 0.35 + u * (reach - 0.35);
      const wavePhase = axisCoord * (3.6 + quantum.limbTwist) - elapsed * (1.8 + quantum.pulseRate * 0.45);
      const b0 = Math.sin(wavePhase) * 0.22 * u;
      const b1 = Math.cos(wavePhase * 0.85 + 1.1) * 0.22 * u;
      const b2 = Math.sin(wavePhase * 0.65 - 0.8) * 0.18 * u;

      const v = animated4D[t.startIdx + s];
      if (ax[0] !== 0) {
        v[0] = ax[0] * axisCoord; v[1] = b0; v[2] = b1; v[3] = b2;
      } else if (ax[1] !== 0) {
        v[0] = b0; v[1] = ax[1] * axisCoord; v[2] = b1; v[3] = b2;
      } else if (ax[2] !== 0) {
        v[0] = b0; v[1] = b1; v[2] = ax[2] * axisCoord; v[3] = b2;
      } else {
        v[0] = b0; v[1] = b1; v[2] = b2; v[3] = ax[3] * axisCoord;
      }
    }
  }

  // Rotate all 4D vertices and perspective-project 4D -> 3D
  const breath = 1.0 + 0.045 * Math.sin(elapsed * quantum.pulseRate * 1.45);
  const cam4D = 3.1;
  for (let i = 0; i < vertCount; i++) {
    const v = animated4D[i];
    mulMat4Vec4(rawMat, v[0] * breath, v[1] * breath, v[2] * breath, v[3] * breath, tmpVec4);
    const w = tmpVec4[3];
    const persp = cam4D / Math.max(0.65, cam4D - w);
    const px = tmpVec4[0] * persp * 0.92;
    const py = tmpVec4[1] * persp * 0.92;
    const pz = tmpVec4[2] * persp * 0.92;

    projected3D[i * 3] = px;
    projected3D[i * 3 + 1] = py;
    projected3D[i * 3 + 2] = pz;
    projectedW[i] = w;

    nodePosArr[i * 3] = px;
    nodePosArr[i * 3 + 1] = py;
    nodePosArr[i * 3 + 2] = pz;
    wDepthToRGB(w, quantum.hueShift, tmpRGB);
    nodeColArr[i * 3] = tmpRGB[0];
    nodeColArr[i * 3 + 1] = tmpRGB[1];
    nodeColArr[i * 3 + 2] = tmpRGB[2];
  }

  // Update edges
  for (let e = 0; e < topo.edges.length; e++) {
    const [a, b, kind] = topo.edges[e];
    const base = e * 6;
    edgePosArr[base] = projected3D[a * 3];
    edgePosArr[base + 1] = projected3D[a * 3 + 1];
    edgePosArr[base + 2] = projected3D[a * 3 + 2];
    edgePosArr[base + 3] = projected3D[b * 3];
    edgePosArr[base + 4] = projected3D[b * 3 + 1];
    edgePosArr[base + 5] = projected3D[b * 3 + 2];

    const boost = kind === 2 ? 1.1 : kind === 1 ? 1.0 : 0.82;
    wDepthToRGB(projectedW[a], quantum.hueShift, tmpRGB);
    edgeColArr[base] = Math.min(1, tmpRGB[0] * boost);
    edgeColArr[base + 1] = Math.min(1, tmpRGB[1] * boost);
    edgeColArr[base + 2] = Math.min(1, tmpRGB[2] * boost);

    wDepthToRGB(projectedW[b], quantum.hueShift, tmpRGB);
    edgeColArr[base + 3] = Math.min(1, tmpRGB[0] * boost);
    edgeColArr[base + 4] = Math.min(1, tmpRGB[1] * boost);
    edgeColArr[base + 5] = Math.min(1, tmpRGB[2] * boost);
  }

  // Update translucent cell faces
  for (let f = 0; f < topo.faces.length; f++) {
    const [a, b, c] = topo.faces[f];
    const base = f * 9;
    const idxs = [a, b, c];
    for (let k = 0; k < 3; k++) {
      const vi = idxs[k];
      facePosArr[base + k * 3] = projected3D[vi * 3];
      facePosArr[base + k * 3 + 1] = projected3D[vi * 3 + 1];
      facePosArr[base + k * 3 + 2] = projected3D[vi * 3 + 2];
      wDepthToRGB(projectedW[vi], quantum.hueShift, tmpRGB);
      faceColArr[base + k * 3] = tmpRGB[0];
      faceColArr[base + k * 3 + 1] = tmpRGB[1];
      faceColArr[base + k * 3 + 2] = tmpRGB[2];
    }
  }

  edgeGeo.attributes.position.needsUpdate = true;
  edgeGeo.attributes.color.needsUpdate = true;
  faceGeo.attributes.position.needsUpdate = true;
  faceGeo.attributes.color.needsUpdate = true;
  nodeGeo.attributes.position.needsUpdate = true;
  nodeGeo.attributes.color.needsUpdate = true;

  // Move hyperplane indicator ring smoothly with W
  sliceIndicatorRing.position.y = sliceW * 0.45;
  wDepthToRGB(sliceW, quantum.hueShift, tmpRGB);
  ringMat.color.setRGB(tmpRGB[0], tmpRGB[1], tmpRGB[2]);
}

// --- Resize Handler ---
window.addEventListener("resize", () => {
  if (renderer.xr.isPresenting) return;
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// --- Main Animation Loop ---
let prevTime = performance.now();
let simTime = 0;
let hudTimer = 0;
let slowFrames = 0;

renderer.setAnimationLoop((now) => {
  const rawDt = Math.min((now - prevTime) / 1000, 0.05);
  prevTime = now;

  // Adaptive quality safeguard on slow GPUs
  if (!renderer.xr.isPresenting && rawDt > 0.032 && sliceUniforms.uMaxSteps.value > 44) {
    slowFrames++;
    if (slowFrames > 45) {
      sliceUniforms.uMaxSteps.value = Math.max(44, sliceUniforms.uMaxSteps.value - 8);
      slowFrames = 0;
    }
  } else {
    slowFrames = Math.max(0, slowFrames - 1);
  }

  if (renderer.xr.isPresenting) {
    handleXRControllers(rawDt);
  } else {
    controls.update();
    const d = farZoom.update();
    const farScale = Math.max(1, d / 9);
    nebula.scale.setScalar(Math.max(1, (d + 10) / 46));
    starField.scale.setScalar(farScale);
  }

  if (!paused) {
    simTime += rawDt;
    quantum.update(rawDt, false);
    if (autoW) {
      sliceW = Math.sin(simTime * 0.28) * 0.58;
    }
  }

  // Build synchronized 4D rotation matrix & inverse
  buildRotation4D(quantum.angles, rawMat);
  transpose4x4(rawMat, rawMatInv);
  rotMat4.fromArray(rawMat);
  rotMat4Inv.fromArray(rawMatInv);

  // Update Slice shader uniforms
  sliceUniforms.uTime.value = simTime;
  sliceUniforms.uSliceW.value = sliceW;
  sliceUniforms.uMorph.value = quantum.morph;
  sliceUniforms.uLimbReach.value = quantum.limbReach;
  sliceUniforms.uLimbTwist.value = quantum.limbTwist;
  sliceUniforms.uPulseRate.value = quantum.pulseRate;
  sliceUniforms.uHueShift.value = quantum.hueShift;

  // Update Shadow geometry when visible
  if (shadowGroup.visible) {
    updateShadowGeometry(simTime);
  }

  // Gentle cosmic drift
  nebulaMat.uniforms.uTime.value = simTime;
  starField.rotation.y = simTime * 0.018;
  starField.rotation.x = Math.sin(simTime * 0.01) * 0.06;

  // Update HUD at ~10 Hz to avoid DOM thrashing
  hudTimer += rawDt;
  if (hudTimer >= 0.1) {
    hudTimer = 0;
    elNumbers.textContent = quantum.formatRecent();
    const deg = (r) => Math.round((r * 180) / Math.PI) + "°";
    const a = quantum.angles;
    elAngles.innerHTML =
      `<span>XY <b>${deg(a[0])}</b></span>` +
      `<span>XZ <b>${deg(a[1])}</b></span>` +
      `<span>XW <b>${deg(a[2])}</b></span>` +
      `<span>YZ <b>${deg(a[3])}</b></span>` +
      `<span>YW <b>${deg(a[4])}</b></span>` +
      `<span>ZW <b>${deg(a[5])}</b></span>`;
    if (autoW) {
      elWSlider.value = sliceW.toFixed(3);
      elWVal.textContent = sliceW.toFixed(2);
    }
  }

  renderer.render(scene, camera);
});
window.__farView = { distance: () => farZoom.distance(), max: () => controls.maxDistance, far: () => camera.far };
