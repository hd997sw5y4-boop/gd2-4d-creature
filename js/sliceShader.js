// Custom GLSL 4D SDF Raymarching Shader for true 3D slices of a smooth 4D organism
// Rendered on a BackSide 3D bounding sphere so stereoscopic WebXR (Quest 2) and 3D OrbitControls work seamlessly.

export const sliceVertexShader = /* glsl */ `
  varying vec3 vLocalPos;
  varying vec3 vCamLocal;

  void main() {
    vLocalPos = position;
    // Transform cameraPosition into creature local space (works for desktop and stereo XR left/right eyes)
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
  uniform float uMorph;       // 0..1 hyper-core morph
  uniform float uLimbReach;   // tentacle extension
  uniform float uLimbTwist;   // 4D spiral twist
  uniform float uPulseRate;   // bioluminescent heartbeat
  uniform float uHueShift;    // subtle quantum iridescence shift
  uniform float uRadius;      // bounding sphere radius
  uniform int uMaxSteps;      // adaptive quality (84 desktop, 56 mobile, 44 Quest VR)

  // Smooth polynomial minimum (seamless organic membranes, zero sharp edges)
  float smin(float a, float b, float k) {
    float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
  }

  float smax(float a, float b, float k) {
    return -smin(-a, -b, k);
  }

  // Smoothly rounded 4D Tesseract
  float sdBox4D(vec4 p, vec4 b, float r) {
    vec4 q = abs(p) - b;
    return length(max(q, 0.0)) + min(max(max(q.x, q.y), max(q.z, q.w)), 0.0) - r;
  }

  // Smoothly rounded 4D 24-cell (softened with smooth-max so there are no harsh facets)
  float sdSmooth24Cell(vec4 p, float r) {
    vec4 a = abs(p);
    float m1 = smax(a.x + a.y, a.z + a.w, 0.28);
    float m2 = smax(a.x + a.z, a.y + a.w, 0.28);
    float m3 = smax(a.x + a.w, a.y + a.z, 0.28);
    return (smax(m1, smax(m2, m3, 0.28), 0.28) - r) * 0.70710678;
  }

  // 4D capsule from a to b with radius r
  float sdCapsule4D(vec4 p, vec4 a, vec4 b, float r) {
    vec4 pa = p - a;
    vec4 ba = b - a;
    float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-5), 0.0, 1.0);
    return length(pa - ba * h) - r;
  }

  // Rich iridescent W-depth palette: -W ultraviolet -> cobalt -> cyan/teal -> rose magenta -> +W amber gold
  vec3 wPalette(float w, float rim) {
    float t = clamp(w * 0.55 + 0.5 + uHueShift + rim * 0.16, 0.0, 1.0);
    vec3 c0 = vec3(0.28, 0.16, 0.92); // deep -W ultraviolet
    vec3 c1 = vec3(0.10, 0.76, 0.98); // mid-neg electric cyan
    vec3 c2 = vec3(0.32, 0.98, 0.78); // W=0 bioluminescent aqua
    vec3 c3 = vec3(0.95, 0.28, 0.82); // mid-pos luminous magenta
    vec3 c4 = vec3(1.00, 0.74, 0.28); // deep +W molten gold

    vec3 col = mix(c0, c1, smoothstep(0.0, 0.28, t));
    col = mix(col, c2, smoothstep(0.24, 0.52, t));
    col = mix(col, c3, smoothstep(0.48, 0.78, t));
    col = mix(col, c4, smoothstep(0.74, 1.0, t));
    return col;
  }

  // Organic 4D creature Signed Distance Field in creature-local 4D space
  float map4D(vec4 q) {
    float breath = 1.0 + 0.05 * sin(uTime * uPulseRate * 1.35);
    vec4 p = q / breath;

    // 1. Sculpted, rounded hyper-body (smoothly morphs between rounded tesseract, soft 24-cell, and organic lobes)
    float dTess = sdBox4D(p, vec4(0.26), 0.34);
    float d24 = sdSmooth24Cell(p, 0.76);
    float dHyp = length(p) - 0.56;
    float m1 = smoothstep(0.0, 0.55, uMorph);
    float m2 = smoothstep(0.45, 1.0, uMorph);
    float core = mix(mix(dTess, d24, m1), dHyp, m2 * 0.5);

    // Living 4D gyroid fenestrations carved smoothly into the hyper-body so it folds open like translucent coral/jellyfish
    float gyroid = (
      sin(p.x * 4.6 + uTime * 0.8) * cos(p.y * 4.6 - uTime * 0.6) +
      sin(p.z * 4.6 + uTime * 0.7) * cos(p.w * 4.6 + uTime * 0.5)
    ) * 0.16;
    float shell = abs(core) - 0.11;
    float organicBody = smax(core, gyroid - 0.06, 0.18);
    organicBody = smin(organicBody, smax(shell, gyroid - 0.02, 0.12), 0.14);

    // Pulsing luminous 4D nucleus suspended inside the carved hyper-body
    vec4 heartOffset = vec4(
      0.08 * sin(uTime * 1.3),
      0.08 * cos(uTime * 1.1),
      0.08 * sin(uTime * 0.9 + 1.0),
      0.12 * cos(uTime * 1.5)
    );
    float heart = length(p - heartOffset) - (0.21 + 0.035 * sin(uTime * uPulseRate * 2.6));
    float d = smin(organicBody, heart, 0.18);

    // 2. Eight sinuous 4D tentacles along ±X, ±Y, ±Z, ±W with smooth organic roots and glowing bulb tips
    vec4 a = abs(p);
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

    float tReach = 1.05 + 0.75 * uLimbReach;
    float u = clamp((axisCoord - 0.28) / max(tReach - 0.28, 0.25), 0.0, 1.0);
    float wavePhase = axisCoord * (3.2 + uLimbTwist * 0.9) - uTime * (1.7 + uPulseRate * 0.4);
    vec3 bend = vec3(
      sin(wavePhase) * 0.28 * u,
      cos(wavePhase * 0.85 + 1.1) * 0.28 * u,
      sin(wavePhase * 0.65 - 0.8) * 0.22 * u
    );
    float taper = mix(0.14, 0.042, pow(u, 0.72));
    float bulb = smoothstep(0.76, 1.0, u) * 0.085;
    vec4 limbP = vec4(axisCoord, perp - bend);
    float dLimb = sdCapsule4D(limbP, vec4(0.25, 0.0, 0.0, 0.0), vec4(tReach, 0.0, 0.0, 0.0), taper + bulb);
    d = smin(d, dLimb, 0.30);

    // 3. Clifford-torus 4D orbital ribbons & pearls (appear from nowhere, swell, and dissolve)
    float ang1 = uTime * 0.65;
    float ang2 = -uTime * 0.48;
    vec2 xyRot = mat2(cos(ang1), -sin(ang1), sin(ang1), cos(ang1)) * p.xy;
    vec2 zwRot = mat2(cos(ang2), -sin(ang2), sin(ang2), cos(ang2)) * p.zw;
    float ringA = length(vec2(length(xyRot) - 1.28, length(zwRot) - 0.42)) - 0.056;
    float pearlWave = 0.036 * sin(atan(xyRot.y, xyRot.x) * 6.0 + atan(zwRot.y, zwRot.x) * 4.0 - uTime * 2.1);
    d = smin(d, ringA + pearlWave, 0.10);

    return d * breath;
  }

  float mapSlice(vec3 p3, out vec4 q4) {
    q4 = uRot4DInv * vec4(p3, uSliceW);
    return map4D(q4);
  }

  vec3 calcNormal(vec3 p3, out float dw) {
    const float e = 0.0026;
    vec4 qTmp;
    vec2 k = vec2(1.0, -1.0);
    vec3 n = normalize(
      k.xyy * mapSlice(p3 + k.xyy * e, qTmp) +
      k.yyx * mapSlice(p3 + k.yyx * e, qTmp) +
      k.yxy * mapSlice(p3 + k.yxy * e, qTmp) +
      k.xxx * mapSlice(p3 + k.xxx * e, qTmp)
    );
    vec4 qPlus = uRot4DInv * vec4(p3, uSliceW + e);
    vec4 qMinus = uRot4DInv * vec4(p3, uSliceW - e);
    dw = clamp((map4D(qPlus) - map4D(qMinus)) / (2.0 * e), -1.0, 1.0);
    return n;
  }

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
    return clamp(1.0 - 1.85 * occ, 0.14, 1.0);
  }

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

    for (int i = 0; i < 96; i++) {
      if (i >= uMaxSteps || t > tMax) break;
      vec3 p = ro + rd * t;
      vec4 q4;
      float d = mapSlice(p, q4);

      float glow = exp(-max(d, 0.0) * 6.8) * 0.022;
      aura += wPalette(q4.w, 0.3) * glow;

      if (d < 0.0018) {
        hit = true;
        hitPos = p;
        hitQ4 = q4;
        break;
      }
      t += max(d * 0.78, 0.011);
    }

    vec3 col = vec3(0.0);
    float alpha = 0.0;

    if (hit) {
      float dw;
      vec3 N = calcNormal(hitPos, dw);
      vec3 V = -rd;
      float ndv = max(dot(N, V), 0.0);
      float fresnel = pow(1.0 - ndv, 2.6);
      float ao = calcAO(hitPos, N);

      vec3 baseCol = wPalette(hitQ4.w + dw * 0.25, fresnel);
      vec3 rimCol = wPalette(hitQ4.w + 0.45, 1.0);

      vec3 L1 = normalize(vec3(0.65, 0.82, 0.55));
      vec3 L2 = normalize(vec3(-0.75, -0.35, 0.55));
      vec3 L3 = normalize(vec3(0.1, -0.5, -0.85));

      float diff1 = max(dot(N, L1), 0.0);
      float diff2 = max(dot(N, L2), 0.0);

      vec3 H1 = normalize(L1 + V);
      vec3 H2 = normalize(L2 + V);
      float spec1 = pow(max(dot(N, H1), 0.0), 54.0);
      float spec2 = pow(max(dot(N, H2), 0.0), 22.0);

      vec4 qTmp;
      float sss1 = clamp(mapSlice(hitPos + L1 * 0.22, qTmp) / 0.22, 0.0, 1.0);
      float sss2 = clamp(mapSlice(hitPos + L3 * 0.28, qTmp) / 0.28, 0.0, 1.0);
      float sss = (sss1 * 0.65 + sss2 * 0.55) * (0.55 + 0.45 * fresnel);

      float veins = smoothstep(0.65, 0.98, sin(length(hitQ4) * 10.0 - uTime * uPulseRate * 3.0 + hitQ4.w * 4.5));

      col = baseCol * (0.18 + 0.66 * diff1 + 0.26 * diff2) * ao;
      col += baseCol * sss * 0.78;
      col += rimCol * fresnel * 0.95;
      col += vec3(0.94, 0.98, 1.0) * spec1 * 0.82;
      col += rimCol * spec2 * 0.35;
      col += mix(baseCol, vec3(0.75, 1.0, 0.96), 0.5) * veins * 0.28;
      col += aura * 0.48;

      col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
      alpha = 1.0;
    } else {
      float glowStrength = length(aura);
      if (glowStrength < 0.004) discard;
      col = aura * 1.1;
      col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
      alpha = clamp(glowStrength * 1.05, 0.0, 0.82);
    }

    gl_FragColor = vec4(col, alpha);
  }
`;
