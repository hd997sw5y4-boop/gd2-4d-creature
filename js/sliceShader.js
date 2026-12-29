// Custom GLSL 4D SDF Raymarching Shader for true 3D slices of a smooth 4D organism
// Rendered on a BackSide 3D bounding sphere so stereoscopic WebXR (Quest 2) and 3D OrbitControls work seamlessly.

export const sliceVertexShader = /* glsl */ `
  varying vec3 vLocalPos;
  varying vec3 vCamLocal;

  void main() {
    vLocalPos = position;
    // Transform cameraPosition into mesh local space (works for both desktop and stereo XR left/right eyes!)
    vec3 worldOrigin = modelMatrix[3].xyz;
    float worldScale = length(modelMatrix[0].xyz);
    vCamLocal = (cameraPosition - worldOrigin) / max(worldScale, 1e-4);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const sliceFragmentShader = /* glsl */ `
  precision highp float;

  varying vec3 vLocalPos;
  varying vec3 vCamLocal;

  uniform mat4 uRot4DInv;     // transpose of 4D rotation matrix (world -> creature local 4D)
  uniform float uSliceW;      // hyperplane W = w0
  uniform float uTime;
  uniform float uMorph;       // 0..1 hyper-core morph (tesseract <-> 24-cell <-> hypersphere)
  uniform float uLimbReach;   // tentacle extension
  uniform float uLimbTwist;   // 4D spiral twist
  uniform float uPulseRate;   // bioluminescent heartbeat
  uniform float uHueShift;    // subtle quantum iridescence shift
  uniform float uRadius;      // bounding sphere radius
  uniform int uMaxSteps;      // adaptive quality (84 desktop, 56 mobile, 44 Quest VR)

  // Smooth polynomial minimum (creates seamless organic liquid membranes)
  float smin(float a, float b, float k) {
    float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
  }

  float smax(float a, float b, float k) {
    return -smin(-a, -b, k);
  }

  // 4D rounded box (Tesseract)
  float sdBox4D(vec4 p, vec4 b) {
    vec4 q = abs(p) - b;
    return length(max(q, 0.0)) + min(max(max(q.x, q.y), max(q.z, q.w)), 0.0);
  }

  // 4D regular 24-cell SDF (exact dual-octahedral polytope unique to 4D)
  float sd24Cell(vec4 p, float r) {
    vec4 a = abs(p);
    float m1 = max(a.x + a.y, a.z + a.w);
    float m2 = max(a.x + a.z, a.y + a.w);
    float m3 = max(a.x + a.w, a.y + a.z);
    return (max(m1, max(m2, m3)) - r) * 0.70710678;
  }

  // 4D capsule from a to b with radius r
  float sdCapsule4D(vec4 p, vec4 a, vec4 b, float r) {
    vec4 pa = p - a;
    vec4 ba = b - a;
    float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-5), 0.0, 1.0);
    return length(pa - ba * h) - r;
  }

  // Iridescent W-depth palette: -W ultraviolet -> 0 cyan/teal -> +W magenta/gold
  vec3 wPalette(float w, float rim) {
    float t = clamp(w * 0.42 + 0.5 + uHueShift + rim * 0.14, 0.0, 1.0);
    vec3 c = vec3(
      0.52 + 0.48 * cos(6.28318 * (t * 0.85 + 0.72)),
      0.46 + 0.46 * cos(6.28318 * (t * 0.85 + 0.12)),
      0.62 + 0.38 * cos(6.28318 * (t * 0.85 + 0.44))
    );
    return clamp(c, 0.0, 1.0);
  }

  // Full 4D organism Signed Distance Field evaluated in creature-local 4D space
  float map4D(vec4 q) {
    float breath = 1.0 + 0.045 * sin(uTime * uPulseRate * 1.45);
    vec4 p = q / breath;

    // 1. Morphing central hyper-body (Tesseract <-> 24-cell <-> Hypersphere)
    float dTess = sdBox4D(p, vec4(0.46)) - 0.14;
    float d24 = sd24Cell(p, 0.88) - 0.06;
    float dHyp = length(p) - 0.62;
    float m1 = smoothstep(0.0, 0.55, uMorph);
    float m2 = smoothstep(0.45, 1.0, uMorph);
    float core = mix(mix(dTess, d24, m1), dHyp, m2 * 0.55);

    // Organic pulsing surface ripples along 4D coordinates
    float ripple = 0.028 * sin(p.x * 6.0 + uTime * 1.8) * cos(p.y * 6.0 - uTime * 1.4) * sin(p.z * 5.0 + p.w * 5.0);
    core += ripple;

    // Hollow 4D inner cavity that opens as the hyper-body rotates inside out
    float cavity = -(length(p) - (0.37 + 0.05 * sin(uTime * uPulseRate * 2.0 + p.w * 3.0)));
    float pores = sin(p.x * 5.2) * sin(p.y * 5.2) + sin(p.z * 5.2) * sin(p.w * 5.2) - 0.42;
    float hollowCore = smax(core, min(cavity, pores * 0.14), 0.12);

    // Luminous inner heart suspended inside the 4D cavity
    float heart = length(p - vec4(0.0, 0.0, 0.0, 0.12 * sin(uTime * 1.9))) - (0.19 + 0.03 * sin(uTime * uPulseRate * 3.1));
    float d = smin(hollowCore, heart, 0.14);

    // 2. Eight symmetrical undulating 4D tentacles along ±X, ±Y, ±Z, ±W
    // Fold into positive octant and sort dominant axis so 1 evaluation renders all 8 limbs smoothly!
    vec4 a = abs(p);
    // Find dominant coordinate while preserving the other 3 perpendicular coordinates
    float axisCoord;
    vec3 perp;
    if (a.x >= a.y && a.x >= a.z && a.x >= a.w) {
      axisCoord = a.x; perp = p.yzw;
    } else if (a.y >= a.z && a.y >= a.w) {
      axisCoord = a.y; perp = p.xzw;
    } else if (a.z >= a.w) {
      axisCoord = a.z; perp = p.xyw;
    } else {
      axisCoord = a.w; perp = p.xyz;
    }

    float tReach = 0.65 + 0.92 * uLimbReach;
    float u = clamp((axisCoord - 0.35) / max(tReach - 0.35, 0.2), 0.0, 1.0);
    float wavePhase = axisCoord * (3.6 + uLimbTwist) - uTime * (1.8 + uPulseRate * 0.45);
    vec3 tentacleBend = vec3(
      sin(wavePhase) * 0.22 * u,
      cos(wavePhase * 0.85 + 1.1) * 0.22 * u,
      sin(wavePhase * 0.65 - 0.8) * 0.18 * u
    );
    float taper = mix(0.145, 0.038, pow(u, 0.78));
    // Tip bioluminescent bulb
    float bulb = smoothstep(0.78, 1.0, u) * 0.068;
    float limbR = taper + bulb;
    vec4 limbP = vec4(axisCoord, perp - tentacleBend);
    float dLimb = sdCapsule4D(limbP, vec4(0.32, 0.0, 0.0, 0.0), vec4(tReach, 0.0, 0.0, 0.0), limbR);
    d = smin(d, dLimb, 0.22);

    // 3. Clifford-torus 4D orbital spores (materialize & dissolve as floating pearls in 3D!)
    float ang1 = uTime * 0.7;
    float ang2 = -uTime * 0.52;
    vec2 xyRot = mat2(cos(ang1), -sin(ang1), sin(ang1), cos(ang1)) * p.xy;
    vec2 zwRot = mat2(cos(ang2), -sin(ang2), sin(ang2), cos(ang2)) * p.zw;
    float ringA = length(vec2(length(xyRot) - 1.18, length(zwRot) - 0.38)) - 0.052;
    // Modulate into pearl droplets along the 4D Clifford torus
    float pearlWave = 0.036 * sin(atan(xyRot.y, xyRot.x) * 6.0 + atan(zwRot.y, zwRot.x) * 4.0 - uTime * 2.1);
    float dSpores = ringA + pearlWave;
    d = smin(d, dSpores, 0.09);

    return d * breath;
  }

  // Evaluate SDF at 3D slice point p3 (embedded in 4D at W = uSliceW)
  float mapSlice(vec3 p3, out vec4 q4) {
    q4 = uRot4DInv * vec4(p3, uSliceW);
    return map4D(q4);
  }

  // 3D surface normal + 4th-dimension gradient dw
  vec3 calcNormal(vec3 p3, out float dw) {
    const float e = 0.0028;
    vec4 qTmp;
    vec2 k = vec2(1.0, -1.0);
    vec3 n = normalize(
      k.xyy * mapSlice(p3 + k.xyy * e, qTmp) +
      k.yyx * mapSlice(p3 + k.yyx * e, qTmp) +
      k.yxy * mapSlice(p3 + k.yxy * e, qTmp) +
      k.xxx * mapSlice(p3 + k.xxx * e, qTmp)
    );
    // Gradient along hidden 4th dimension W
    vec4 qPlus = uRot4DInv * vec4(p3, uSliceW + e);
    vec4 qMinus = uRot4DInv * vec4(p3, uSliceW - e);
    dw = clamp((map4D(qPlus) - map4D(qMinus)) / (2.0 * e), -1.0, 1.0);
    return n;
  }

  // Fast 4-step ambient occlusion
  float calcAO(vec3 pos, vec3 nor) {
    float occ = 0.0;
    float sca = 1.0;
    vec4 qTmp;
    for (int i = 0; i < 4; i++) {
      float h = 0.035 + 0.11 * float(i);
      float d = mapSlice(pos + h * nor, qTmp);
      occ += (h - d) * sca;
      sca *= 0.68;
    }
    return clamp(1.0 - 1.85 * occ, 0.12, 1.0);
  }

  // Ray-sphere intersection for bounding volume
  vec2 intersectSphere(vec3 ro, vec3 rd, float r) {
    float b = dot(ro, rd);
    float c = dot(ro, ro) - r * r;
    float h = b * b - c;
    if (h < 0.0) return vec2(-1.0);
    h = sqrt(h);
    return vec2(-b - h, -b + h);
  }

  void main() {
    vec3 ro = vCamLocal;
    vec3 rd = normalize(vLocalPos - vCamLocal);

    vec2 bounds = intersectSphere(ro, rd, uRadius);
    if (bounds.y < 0.0) discard;

    float t = max(bounds.x, 0.0);
    float tMax = bounds.y;

    bool hit = false;
    vec3 hitPos = vec3(0.0);
    vec4 hitQ4 = vec4(0.0);
    vec3 aura = vec3(0.0);
    float minDist = 10.0;

    for (int i = 0; i < 96; i++) {
      if (i >= uMaxSteps || t > tMax) break;
      vec3 p = ro + rd * t;
      vec4 q4;
      float d = mapSlice(p, q4);
      minDist = min(minDist, d);

      // Accumulate soft iridescent volumetric glow near the 4D membrane
      float glow = exp(-max(d, 0.0) * 7.2) * 0.024;
      aura += wPalette(q4.w, 0.35) * glow;

      if (d < 0.0018) {
        hit = true;
        hitPos = p;
        hitQ4 = q4;
        break;
      }
      t += max(d * 0.82, 0.012);
    }

    vec3 col = vec3(0.0);
    float alpha = 0.0;

    if (hit) {
      float dw;
      vec3 N = calcNormal(hitPos, dw);
      vec3 V = -rd;
      float ndv = max(dot(N, V), 0.0);
      float fresnel = pow(1.0 - ndv, 2.8);
      float ao = calcAO(hitPos, N);

      // Base iridescent color keyed to hidden 4th coordinate q4.w + 4D slope dw
      vec3 baseCol = wPalette(hitQ4.w + dw * 0.22, fresnel);
      vec3 rimCol = wPalette(hitQ4.w + 0.55, 1.0);

      // Key, fill, and cosmic back-rim lights
      vec3 L1 = normalize(vec3(0.65, 0.82, 0.55));
      vec3 L2 = normalize(vec3(-0.75, -0.35, 0.55));
      vec3 L3 = normalize(vec3(0.1, -0.5, -0.85));

      float diff1 = max(dot(N, L1), 0.0);
      float diff2 = max(dot(N, L2), 0.0);

      // Crisp specular highlights (wet, pearlescent organic sheen)
      vec3 H1 = normalize(L1 + V);
      vec3 H2 = normalize(L2 + V);
      float spec1 = pow(max(dot(N, H1), 0.0), 48.0);
      float spec2 = pow(max(dot(N, H2), 0.0), 24.0);

      // Subsurface scattering approximation (bioluminescent translucent glow)
      vec4 qTmp;
      float sss1 = clamp(mapSlice(hitPos + L1 * 0.22, qTmp) / 0.22, 0.0, 1.0);
      float sss2 = clamp(mapSlice(hitPos + L3 * 0.28, qTmp) / 0.28, 0.0, 1.0);
      float sss = (sss1 * 0.65 + sss2 * 0.55) * (0.55 + 0.45 * fresnel);

      // Living bioluminescent vein pulse traveling through 4D space
      float veins = smoothstep(0.62, 0.98, sin(length(hitQ4) * 9.0 - uTime * uPulseRate * 3.0 + hitQ4.w * 4.0));

      col = baseCol * (0.20 + 0.68 * diff1 + 0.28 * diff2) * ao;
      col += baseCol * sss * 0.72;
      col += rimCol * fresnel * 0.92;
      col += vec3(0.92, 0.97, 1.0) * spec1 * 0.75;
      col += rimCol * spec2 * 0.35;
      col += mix(baseCol, vec3(0.75, 1.0, 0.96), 0.5) * veins * 0.26;
      col += aura * 0.55;

      // Soft ACES-like filmic tone mapping
      col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
      alpha = 1.0;
    } else {
      // Volumetric outer glow halo
      float glowStrength = length(aura);
      if (glowStrength < 0.004) discard;
      col = aura * 1.15;
      col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
      alpha = clamp(glowStrength * 1.1, 0.0, 0.85);
    }

    gl_FragColor = vec4(col, alpha);
  }
`;
