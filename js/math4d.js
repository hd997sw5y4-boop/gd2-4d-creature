// 4D mathematics: 6-plane rotations, 4D->3D perspective projection, and 4D creature skeleton

export const PLANES = [
  { name: "XY", a: 0, b: 1 },
  { name: "XZ", a: 0, b: 2 },
  { name: "XW", a: 0, b: 3 },
  { name: "YZ", a: 1, b: 2 },
  { name: "YW", a: 1, b: 3 },
  { name: "ZW", a: 2, b: 3 }
];

/**
 * Builds a 4x4 column-major orthogonal rotation matrix R from 6 plane angles (radians).
 * p_world = R * q_local, and q_local = transpose(R) * p_world.
 */
export function buildRotation4D(angles, outMat = new Float32Array(16)) {
  // Start with identity (column-major: index = col * 4 + row)
  outMat.fill(0);
  outMat[0] = 1; outMat[5] = 1; outMat[10] = 1; outMat[15] = 1;

  for (let p = 0; p < 6; p++) {
    const theta = angles[p];
    if (Math.abs(theta) < 1e-7) continue;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    const { a, b } = PLANES[p];

    // Left-multiply outMat by Givens rotation in (a, b) plane
    for (let col = 0; col < 4; col++) {
      const ia = col * 4 + a;
      const ib = col * 4 + b;
      const va = outMat[ia];
      const vb = outMat[ib];
      outMat[ia] = va * c - vb * s;
      outMat[ib] = va * s + vb * c;
    }
  }
  return outMat;
}

export function transpose4x4(m, out = new Float32Array(16)) {
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[r * 4 + c] = m[c * 4 + r];
    }
  }
  return out;
}

export function mulMat4Vec4(m, x, y, z, w, out) {
  out[0] = m[0] * x + m[4] * y + m[8] * z + m[12] * w;
  out[1] = m[1] * x + m[5] * y + m[9] * z + m[13] * w;
  out[2] = m[2] * x + m[6] * y + m[10] * z + m[14] * w;
  out[3] = m[3] * x + m[7] * y + m[11] * z + m[15] * w;
  return out;
}

/**
 * Matches the GLSL W-depth iridescent palette:
 * -W (ultraviolet/indigo) -> 0 (cyan/bioluminescent teal) -> +W (magenta/warm gold)
 */
function smoothstep(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

export function wDepthToRGB(w, hueShift = 0, out = [0, 0, 0]) {
  const t = Math.max(0, Math.min(1, w * 0.55 + 0.5 + hueShift));
  const stops = [
    [0.28, 0.16, 0.92],
    [0.10, 0.76, 0.98],
    [0.32, 0.98, 0.78],
    [0.95, 0.28, 0.82],
    [1.00, 0.74, 0.28]
  ];
  let r = stops[0][0], g = stops[0][1], b = stops[0][2];
  const ranges = [[0.0, 0.28], [0.24, 0.52], [0.48, 0.78], [0.74, 1.0]];
  for (let i = 0; i < 4; i++) {
    const k = smoothstep(ranges[i][0], ranges[i][1], t);
    r += (stops[i + 1][0] - r) * k;
    g += (stops[i + 1][1] - g) * k;
    b += (stops[i + 1][2] - b) * k;
  }
  out[0] = r; out[1] = g; out[2] = b;
  return out;
}

/**
 * Generates the 4D Shadow geometry topology:
 *  - Outer 24-cell (24 verts, 96 edges, 96 triangular faces)
 *  - Nested inner Tesseract (16 verts, 32 edges, 48 triangular faces)
 *  - 8 articulated 4D tentacle chains (9 segments each)
 */
export function createCreatureShadowTopology() {
  const vertices = []; // Array of [x, y, z, w]
  const edges = [];    // Array of [i, j, kind] (0=24cell, 1=tesseract, 2=tentacle)
  const faces = [];    // Array of [i, j, k, kind]

  // 1. 24-cell vertices: all permutations of (±1, ±1, 0, 0) * scale
  const s24 = 0.66;
  const idx24Start = vertices.length;
  for (let i = 0; i < 4; i++) {
    for (let j = i + 1; j < 4; j++) {
      for (const si of [-1, 1]) {
        for (const sj of [-1, 1]) {
          const v = [0, 0, 0, 0];
          v[i] = si * s24;
          v[j] = sj * s24;
          vertices.push(v);
        }
      }
    }
  }
  const idx24End = vertices.length;

  // 24-cell edges: pairs at Euclidean distance sqrt(2) * s24
  const targetDist24 = Math.SQRT2 * s24;
  const adj24 = Array.from({ length: 24 }, () => new Set());
  for (let i = idx24Start; i < idx24End; i++) {
    for (let j = i + 1; j < idx24End; j++) {
      const d = dist4(vertices[i], vertices[j]);
      if (Math.abs(d - targetDist24) < 0.05) {
        edges.push([i, j, 0]);
        adj24[i - idx24Start].add(j - idx24Start);
        adj24[j - idx24Start].add(i - idx24Start);
      }
    }
  }

  // 24-cell triangular faces: mutual neighbors
  for (let i = 0; i < 24; i++) {
    for (const j of adj24[i]) {
      if (j <= i) continue;
      for (const k of adj24[j]) {
        if (k <= j) continue;
        if (adj24[i].has(k)) {
          faces.push([idx24Start + i, idx24Start + j, idx24Start + k, 0]);
        }
      }
    }
  }

  // 2. Nested Tesseract: (±sT, ±sT, ±sT, ±sT)
  const sT = 0.36;
  const idxTStart = vertices.length;
  for (let mask = 0; mask < 16; mask++) {
    vertices.push([
      (mask & 1 ? 1 : -1) * sT,
      (mask & 2 ? 1 : -1) * sT,
      (mask & 4 ? 1 : -1) * sT,
      (mask & 8 ? 1 : -1) * sT
    ]);
  }
  // Tesseract edges: bitmasks differing by 1 bit
  for (let a = 0; a < 16; a++) {
    for (let bit = 0; bit < 4; bit++) {
      if ((a & (1 << bit)) === 0) {
        const b = a | (1 << bit);
        edges.push([idxTStart + a, idxTStart + b, 1]);
      }
    }
  }
  // Tesseract 24 square faces -> 48 triangles
  for (let d1 = 0; d1 < 4; d1++) {
    for (let d2 = d1 + 1; d2 < 4; d2++) {
      const otherBits = [0, 1, 2, 3].filter(b => b !== d1 && b !== d2);
      for (let m = 0; m < 4; m++) {
        const base =
          ((m & 1) ? (1 << otherBits[0]) : 0) |
          ((m & 2) ? (1 << otherBits[1]) : 0);
        const v00 = idxTStart + base;
        const v10 = idxTStart + (base | (1 << d1));
        const v11 = idxTStart + (base | (1 << d1) | (1 << d2));
        const v01 = idxTStart + (base | (1 << d2));
        faces.push([v00, v10, v11, 1]);
        faces.push([v00, v11, v01, 1]);
      }
    }
  }

  // 3. 8 articulated 4D tentacle chains along ±X, ±Y, ±Z, ±W
  const tentacleAxes = [
    [1, 0, 0, 0], [-1, 0, 0, 0],
    [0, 1, 0, 0], [0, -1, 0, 0],
    [0, 0, 1, 0], [0, 0, -1, 0],
    [0, 0, 0, 1], [0, 0, 0, -1]
  ];
  const segmentsPerTentacle = 9;
  const tentacleMeta = [];
  for (let t = 0; t < tentacleAxes.length; t++) {
    const startIdx = vertices.length;
    const axis = tentacleAxes[t];
    for (let s = 0; s <= segmentsPerTentacle; s++) {
      const u = s / segmentsPerTentacle;
      const r = 0.55 + u * 1.15;
      vertices.push([axis[0] * r, axis[1] * r, axis[2] * r, axis[3] * r]);
      if (s > 0) {
        edges.push([startIdx + s - 1, startIdx + s, 2]);
      }
    }
    tentacleMeta.push({ startIdx, count: segmentsPerTentacle + 1, axis, index: t });
  }

  return {
    baseVertices: vertices,
    edges,
    faces,
    tentacleMeta
  };
}

function dist4(a, b) {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  const dw = a[3] - b[3];
  return Math.hypot(dx, dy, dz, dw);
}
