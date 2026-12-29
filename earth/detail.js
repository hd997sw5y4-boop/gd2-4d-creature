import * as THREE from "three";

const D = Math.PI / 180;
const EXAG = 2.2;
const EARTH_M = 6371000;

export function createDetail({ scene, camera, renderer, earthMat, isPhone, latLonToVec3 }) {
  const group = new THREE.Group();
  scene.add(group);
  const tiles = new Map();
  const maxTiles = isPhone ? 84 : 150;
  const maxActive = isPhone ? 5 : 8;
  let active = 0;
  let queue = [];
  let wanted = new Set();
  let lastKey = "";
  let clock = 0;
  let failures = 0;
  let loaded = 0;
  const seg = isPhone ? 20 : 28;
  let quality = 0;
  let heightLevels = [];
  function refreshHeightLevels(){heightLevels=[...new Set([...tiles.values()].filter(t=>t.state==="ready").map(t=>t.z))].sort((a,b)=>b-a);}
  function smooth(a,b,x){const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);}
  // Polar caps use only the continuous base sphere, avoiding overlapping polar tiles.
  function polarWeight(lat){return smooth(-63,-56,lat)*(1-smooth(78,83,lat));}

  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const imgCanvasCache = new Map();

  const baseFrag = earthMat.fragmentShader;
  const frag = baseFrag
    .replace("varying vec2 vUv; varying vec3 vN; varying vec3 vW;", "varying vec2 vUv; varying vec2 vTile; varying vec3 vN; varying vec3 vW; uniform sampler2D uTile, uTileNormal; uniform float uFade, uHasRelief, uSharp, uOceanMix, uMatch;")
    .replace("vec3 day = baseDay(vUv);", "vec3 baseC = baseDay(vUv); vec2 tp = vec2(1.0 / 256.0); vec3 tc = texture2D(uTile, vTile).rgb; vec3 avg = 0.25 * (texture2D(uTile, vTile + vec2(tp.x,0.0)).rgb + texture2D(uTile, vTile - vec2(tp.x,0.0)).rgb + texture2D(uTile, vTile + vec2(0.0,tp.y)).rgb + texture2D(uTile, vTile - vec2(0.0,tp.y)).rgb); float footprint = max(length(dFdx(vTile)),length(dFdy(vTile))) * 256.0; vec3 tday = clamp(tc + (tc-avg) * uSharp * (1.0-smoothstep(1.0,2.5,footprint)),0.0,1.0); tday = mix(tday, baseC, uMatch); float oceanM = smoothstep(0.25,0.7,texture2D(uSpec, vUv).r); tday = mix(tday, baseC, oceanM * uOceanMix); vec3 day = tday;")
    .replace("vec3 Nr = normalize(N + (T * nTex.x + B * nTex.y) * 0.45);",
      "vec3 tileN = texture2D(uTileNormal, vTile).xyz * 2.0 - 1.0; vec3 Nr = uHasRelief > 0.5 ? normalize(N + (E * tileN.x + Nn * tileN.y) * (1.0 - texture2D(uSpec, vUv).r * 0.85)) : normalize(N + (E * nTex.x + Nn * nTex.y) * 0.45);")
    .replace("gl_FragColor = vec4(col, 1.0);", "float tileLatDeg = vUv.y * 180.0 - 90.0; float polar = smoothstep(-63.0,-56.0,tileLatDeg) * (1.0-smoothstep(78.0,83.0,tileLatDeg)); float tileAlpha = uFade * polar * smoothstep(-0.01,0.025,dot(N,V)); if(tileAlpha < 0.002) discard; gl_FragColor = vec4(col, tileAlpha);");

  const vert = [
    "attribute vec2 tileUv; varying vec2 vUv; varying vec2 vTile; varying vec3 vN; varying vec3 vW;",
    "void main(){ vUv=uv; vTile=tileUv; vN=normalize(position); vec4 w=modelMatrix*vec4(position,1.0); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }"
  ].join("\n");

  function lonLatToTile(lat, lon, z) {
    const n = 2 ** z;
    const la = Math.max(-85.0511, Math.min(85.0511, lat));
    return [((lon + 180) / 360) * n, (1 - Math.asinh(Math.tan(la * D)) / Math.PI) / 2 * n];
  }
  function tileLat(y, z) {
    return Math.atan(Math.sinh(Math.PI * (1 - 2 * y / 2 ** z))) / D;
  }
  function wrap(x, z) { const n = 2 ** z; return ((x % n) + n) % n; }

  async function bitmap(url, signal) {
    const r = await fetch(url, { mode: "cors", signal: signal || AbortSignal.timeout(12000) });
    if (!r.ok) throw new Error("tile " + r.status);
    const blob = await r.blob();
    return await createImageBitmap(blob);
  }
  const gibs = (layer, z, x, y) => "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/" + layer + "/" + z + "/" + y + "/" + x + ".jpeg";
  const BM = "BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8";
  // CC BY 4.0 Sentinel-2 cloudless 2016. Path order is z/row/col.
  const sentinel = (z, x, y) => "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/" + z + "/" + y + "/" + x + ".jpg";
  const CLOSE_ZOOM = 6;

  // Parent imagery and elevation are shared by several child tiles.
  const shared = new Map();
  function sharedLoad(url, kind) {
    if (shared.has(url)) {
      const e = shared.get(url);
      shared.delete(url); shared.set(url, e);
      return e;
    }
    const p = bitmap(url).then((bm) => {
      if (kind === "image") return { bm };
      const c = document.createElement("canvas");
      c.width = bm.width; c.height = bm.height;
      const g = c.getContext("2d", { willReadFrequently: true });
      g.drawImage(bm, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      const h = new Float32Array(c.width * c.height);
      for (let i = 0; i < h.length; i++) h[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
      const out = { h, w: c.width };
      bm.close();
      return out;
    });
    shared.set(url, p);
    p.catch(() => { if (shared.get(url) === p) shared.delete(url); });
    while (shared.size > (isPhone ? 18 : 32)) {
      const k = shared.keys().next().value;
      const old = shared.get(k);
      shared.delete(k);
      // Delay closing so in-flight consumers can finish drawing.
      setTimeout(() => old.then((v) => v.bm && v.bm.close()).catch(() => {}), 5000);
    }
    return p;
  }

  async function baseCanvas(z, x, y, c, g) {
    const pz = Math.min(z, 8);
    const f = 2 ** (z - pz);
    const px = Math.floor(x / f), py = Math.floor(y / f);
    if (f === 1) {
      const bm = await bitmap(gibs(BM, z, x, y));
      g.drawImage(bm, 0, 0, 256, 256);
      bm.close();
    } else {
      const { bm } = await sharedLoad(gibs(BM, pz, px, py), "image");
      const s = bm.width / f;
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = "high";
      g.drawImage(bm, (x - px * f) * s, (y - py * f) * s, s, s, 0, 0, 256, 256);
    }
    return c;
  }

  // Blue Marble stops at zoom 8, so closer views use one cloud-free Sentinel-2 mosaic.
  // A single global grade keeps neighbouring tiles on the same colour, and the shader
  // blends each close tile toward the globe texture so the parent-to-child fade does not flash.
  function gradeCloseTile(g) {
    const img = g.getImageData(0, 0, 256, 256);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      d[i] = Math.min(255, d[i] * 0.79);
      d[i + 1] = Math.min(255, d[i + 1] * 0.78);
      d[i + 2] = Math.min(255, d[i + 2] * 0.69);
    }
    g.putImageData(img, 0, 0);
  }
  async function colorCanvas(z, x, y) {
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    const g = c.getContext("2d", { willReadFrequently: true });
    if (z >= CLOSE_ZOOM) {
      try {
        const bm = await bitmap(sentinel(z, x, y));
        g.drawImage(bm, 0, 0, 256, 256);
        bm.close();
        gradeCloseTile(g);
        return c;
      } catch (e) {
        // Keep the close view drawable if the sharp mosaic is unavailable.
      }
    }
    return baseCanvas(z, x, y, c, g);
  }

  function buildGeometry(z, x, y, elev, ez) {
    const n = seg;
    const count = (n + 1) * (n + 1);
    const pos = new Float32Array(count * 3);
    const uv = new Float32Array(count * 2);
    const tuv = new Float32Array(count * 2);
    const nor = new Uint8Array(count * 4);
    const heights = new Float32Array(count);
    const idx = [];
    const v = new THREE.Vector3();
    const size = 2 ** z;
    const ef = 2 ** (z - ez);
    const ex = Math.floor(x / ef), ey = Math.floor(y / ef);

    function sample(u, w) {
      if (!elev) return 0;
      const W = elev.w;
      const fx = ((x - ex * ef + u) / ef) * W - 0.5;
      const fy = ((y - ey * ef + w) / ef) * W - 0.5;
      const x0 = Math.max(0, Math.min(W - 1, Math.floor(fx))), y0 = Math.max(0, Math.min(W - 1, Math.floor(fy)));
      const x1 = Math.min(W - 1, x0 + 1), y1 = Math.min(W - 1, y0 + 1);
      const tx = Math.max(0, Math.min(1, fx - x0)), ty = Math.max(0, Math.min(1, fy - y0));
      const a = elev.h[y0 * W + x0], b = elev.h[y0 * W + x1], c = elev.h[y1 * W + x0], d = elev.h[y1 * W + x1];
      return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
    }

    // Vertices sit on a grid that extends PAD past each tile edge, so neighbouring
    // tiles overlap slightly instead of leaving hairline cracks.
    const PAD = 1.5 / 256; // overlap neighbouring tiles so borders do not open a crack
    const ext = (k) => -PAD + (k / n) * (1 + 2 * PAD);
    for (let j = 0; j <= n; j++) {
      const w = ext(j);
      const lat = tileLat(Math.max(0, Math.min(size, y + w)), z);
      for (let i = 0; i <= n; i++) {
        const u = ext(i);
        const lon = (x + u) / size * 360 - 180;
        const k = j * (n + 1) + i;
        const h = Math.max(0, sample(u, w));
        heights[k] = h;
        const r = 1 + polarWeight(lat) * (0.00008 + h / EARTH_M * EXAG * Math.min(1, Math.max(0.25, (z - 2) / 5)));
        latLonToVec3(lat, lon, r, v);
        pos.set([v.x, v.y, v.z], k * 3);
        uv[k * 2] = (((lon + 180) / 360) % 1 + 1) % 1;
        if (x + u < 0) uv[k * 2] = 0;
        uv[k * 2 + 1] = (lat + 90) / 180;
        // Half-texel inset: edge vertices never sample past the texel centres, so
        // clamped edges and mip levels cannot bleed a border colour.
        tuv[k * 2] = (0.5 + Math.max(0, Math.min(1, u)) * 255) / 256;
        tuv[k * 2 + 1] = 1 - (0.5 + Math.max(0, Math.min(1, w)) * 255) / 256;
      }
    }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }

    // Skirt around the tile hides cracks between levels.
    const finalPos = Array.from(pos);
    const finalUv = Array.from(uv);
    const finalTuv = Array.from(tuv);
    const perimeter = [];
    for (let i = 0; i <= n; i++) perimeter.push(i);
    for (let j = 1; j <= n; j++) perimeter.push(j * (n + 1) + n);
    for (let i = n - 1; i >= 0; i--) perimeter.push(n * (n + 1) + i);
    for (let j = n - 1; j >= 1; j--) perimeter.push(j * (n + 1));
    const depth = Math.min(0.003, 0.00012 + 0.006 / size * 4);
    const start = count;
    for (const k of perimeter) {
      const len = Math.hypot(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]);
      const s = 1 - depth / len;
      finalPos.push(pos[k * 3] * s, pos[k * 3 + 1] * s, pos[k * 3 + 2] * s);
      finalUv.push(uv[k * 2], uv[k * 2 + 1]);
      finalTuv.push(tuv[k * 2], tuv[k * 2 + 1]);
    }
    // No skirt walls: tiles draw with depthTest off, so a skirt would paint over
    // neighbouring tiles and show as pale lines. The PAD overlap closes the cracks instead.

    let normalTex = null;
    if (elev) {
      const M = 128;
      const data = new Uint8Array(M * M * 4);
      const midLat = tileLat(y + 0.5, z);
      const meters = 40075016 * Math.cos(midLat * D) / size;
      const step = 1 / M;
      const relief = z <= 4 ? 2.5 : z <= 7 ? 1.5 : 0.9;
      for (let j = 0; j < M; j++) {
        for (let i = 0; i < M; i++) {
          const u = (i + 0.5) / M, w = (j + 0.5) / M;
          const dx = (Math.max(0, sample(Math.min(1, u + step), w)) - Math.max(0, sample(Math.max(0, u - step), w)));
          const dy = (Math.max(0, sample(u, Math.max(0, w - step))) - Math.max(0, sample(u, Math.min(1, w + step))));
          const sx = dx / ((Math.min(1,u+step)-Math.max(0,u-step)) * meters) * relief;
          const sy = dy / ((Math.min(1,w+step)-Math.max(0,w-step)) * meters) * relief;
          const len = Math.hypot(sx, sy, 1);
          const nx = -sx / len, ny = -sy / len;
          const k = ((M - 1 - j) * M + i) * 4;
          data[k] = Math.round((nx + 1) * 127.5);
          data[k + 1] = Math.round((ny + 1) * 127.5);
          data[k + 2] = Math.round((1 / len + 1) * 127.5);
          data[k + 3] = 255;
        }
      }
      normalTex = new THREE.DataTexture(data, M, M, THREE.RGBAFormat, THREE.UnsignedByteType);
      normalTex.magFilter = THREE.LinearFilter;
      normalTex.minFilter = THREE.LinearFilter;
      normalTex.needsUpdate = true;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(finalPos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(finalUv, 2));
    g.setAttribute("tileUv", new THREE.Float32BufferAttribute(finalTuv, 2));
    g.setIndex(finalPos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    return { g, normalTex, heights };
  }

  const flatNormal = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1, THREE.RGBAFormat);
  flatNormal.needsUpdate = true;

  async function loadTile(t) {
    active++;
    t.state = "loading";
    const { z, x, y } = t;
    try {
      const ez = Math.max(1, Math.min(z, quality > 0 ? (z <= 6 ? z : z - 2) : (z <= 8 ? z : z - 1)));
      const f = 2 ** (z - ez);
      const ex = Math.floor(x / f), ey = Math.floor(y / f);
      const [c, elev] = await Promise.all([
        colorCanvas(z, x, y),
        sharedLoad("https://s3.amazonaws.com/elevation-tiles-prod/terrarium/" + ez + "/" + ex + "/" + ey + ".png", "elev").catch(() => null),
      ]);
      if (!wanted.has(t.key) && tiles.size > maxTiles) {
        tiles.delete(t.key);
        return;
      }
      const built = buildGeometry(z, x, y, elev, ez);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = Math.min(quality > 0 ? 4 : 16, renderer.capabilities.getMaxAnisotropy());
      // Close tiles stay on linear filtering so mipmaps cannot darken tile borders.
      tex.minFilter = z >= CLOSE_ZOOM ? THREE.LinearFilter : THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = z < CLOSE_ZOOM;
      tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          ...earthMat.uniforms,
          uTile: { value: tex }, uTileNormal: { value: built.normalTex || flatNormal },
          uFade: { value: 0 }, uSharp: { value: z >= CLOSE_ZOOM ? 0.18 : (quality > 0 ? 0.2 : 0.48) }, uHasRelief: { value: built.normalTex ? 1 : 0 },
          uOceanMix: { value: 1 }, uMatch: { value: z >= CLOSE_ZOOM ? 0.18 : 0 },
        },
        vertexShader: vert, fragmentShader: frag,
        transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -1 - z * 0.1, polygonOffsetUnits: -1 - z,
      });
      const mesh = new THREE.Mesh(built.g, mat);
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
      t.mesh = mesh; t.tex = tex; t.normal = built.normalTex; t.heights = built.heights;
      t.state = "ready";
      loaded++;
    } catch (e) {
      t.state = "failed";
      t.failedAt = performance.now();
      failures++;
    } finally {
      active--;
      pump();
    }
  }

  function remove(t) {
    if (t.mesh) {
      group.remove(t.mesh);
      t.mesh.geometry.dispose();
      t.mesh.material.dispose();
      t.tex.dispose();
      if (t.normal) t.normal.dispose();
    }
    tiles.delete(t.key);
  }

  function pump() {
    while (active < maxActive && queue.length) {
      const t = queue.shift();
      if (!wanted.has(t.key)) { if (t.state === "queued") tiles.delete(t.key); continue; }
      if (t.state === "queued") loadTile(t);
    }
  }

  const ray = new THREE.Vector3();
  const hit = new THREE.Vector3();
  function intersect(nx, ny) {
    ray.set(nx, ny, 0.5).unproject(camera).sub(camera.position).normalize();
    const b = camera.position.dot(ray);
    const c = camera.position.lengthSq() - 1;
    const disc = b * b - c;
    if (disc < 0) return null;
    const t = -b - Math.sqrt(disc);
    if (t < 0) return null;
    return hit.copy(camera.position).addScaledVector(ray, t);
  }

  function toLatLon(p) {
    const lat = Math.asin(Math.max(-1, Math.min(1, p.y / p.length()))) / D;
    // inverse of latLonToVec3
    const theta = Math.atan2(p.z, -p.x);
    let lon = theta / D - 180;
    lon = ((lon + 540) % 360) - 180;
    return [lat, lon];
  }

  function select(view) {
    const alt = view.dist - 1;
    if (alt > 2.6) {
      wanted = new Set();
      queue = [];
      for (const t of [...tiles.values()]) if (t.state !== "loading") t.retiring = true;
      return;
    }
    // Use higher-resolution imagery across the central part of the screen.
    let z = Math.round(Math.log2(24.0 / Math.max(alt, 0.0001)));
    const aspectBoost = camera.aspect > 1.8 ? 1 : 0;
    z = Math.max(2, Math.min(isPhone ? 12 : 13, z + aspectBoost));
    z = Math.max(2,z-[0,0,1,1][quality]);
    const points = [];
    const divisions=10;
    for (let j = 0; j <= divisions; j++) for (let i = 0; i <= divisions; i++) {
      const nx=-1.04+i/divisions*2.08,ny=-1.04+j/divisions*2.08;
      const p = intersect(nx,ny);
      if(p)points.push({ll:toLatLon(p),priority:Math.hypot(nx,ny)});
    }
    points.push({ll:[view.lat,view.lon],priority:0});
    points.sort((a,b)=>a.priority-b.priority);
    const limit=Math.max(12,Math.round((isPhone?36:64)*(quality===0?1:quality===1?.7:quality===2?.55:.45)));

    let chosen=new Map();
    for(const point of points) {
      const [lat,lon]=point.ll;
      if(polarWeight(lat)<=0)continue;
      // Peripheral views need less detail than the centre.
      let tz=z;
      if(point.priority>1.05)tz=Math.max(2,z-1);
      if(point.priority>1.3)tz=Math.max(2,z-2);
      for (;;) {
        const [fx,fy]=lonLatToTile(lat,lon,tz);
        const x=wrap(Math.floor(fx),tz),y=Math.max(0,Math.min(2**tz-1,Math.floor(fy)));
        const key=tz+"/"+x+"/"+y;
        if(chosen.has(key))break;
        let covered=false;
        for(const c of chosen.values()) {
          if(c.z<tz) {
            const f=2**(tz-c.z);
            if(Math.floor(x/f)===c.x&&Math.floor(y/f)===c.y){covered=true;break;}
          }
        }
        if(covered)break;
        if(chosen.size<limit || tz<=2){chosen.set(key,{z:tz,x,y});break;}
        tz--;
      }
    }
    const list=[];
    const seen=new Set();
    // A coarser parent provides a continuous surface while finer tiles load.
    for(const t of chosen.values()) {
      if(t.z<=2)continue;
      const drop=quality>0?2:1;
      const pz=Math.max(2,t.z-drop),f=2**(t.z-pz);
      const px=Math.floor(t.x/f),py=Math.floor(t.y/f);
      const k=pz+"/"+px+"/"+py;
      if(!chosen.has(k)&&!seen.has(k)){seen.add(k);list.push({z:pz,x:px,y:py});}
    }
    const center = lonLatToTile(view.lat, view.lon, z);
    const fine = [...chosen.values()].sort((a, b) => Math.hypot(a.x + .5 - center[0], a.y + .5 - center[1]) - Math.hypot(b.x + .5 - center[0], b.y + .5 - center[1]));
    list.push(...fine);
    wanted = new Set(list.map((t) => t.z + "/" + t.x + "/" + t.y));
    queue = [];
    for (const d of list) {
      const key = d.z + "/" + d.x + "/" + d.y;
      let t = tiles.get(key);
      if (t && t.state === "failed" && performance.now() - t.failedAt > 15000) { tiles.delete(key); t = null; }
      if (!t) { t = { ...d, key, state: "queued", fade: 0 }; tiles.set(key, t); }
      t.used = clock;
      t.retiring = false;
      if (t.state === "queued") queue.push(t);
    }
    for (const t of tiles.values()) if (!wanted.has(t.key)) t.retiring = true;
    pump();
    // Bound memory.
    if (tiles.size > maxTiles) {
      const old = [...tiles.values()].filter((t) => !wanted.has(t.key) && t.state !== "loading").sort((a, b) => a.used - b.used);
      for (const t of old) { if (tiles.size <= maxTiles) break; remove(t); }
    }
  }

  function update(dt, view) {
    clock += dt;
    refreshHeightLevels();
    const key = view.lat.toFixed(5) + "," + view.lon.toFixed(5) + "," + view.dist.toFixed(5);
    if (key !== lastKey && (clock - (update.last || -1) > 0.12 || !lastKey)) {
      lastKey = key;
      update.last = clock;
      camera.updateMatrixWorld();
      select(view);
    }
    for (const t of [...tiles.values()]) {
      if (t.state !== "ready") {
        if (t.retiring && t.state !== "loading") remove(t);
        continue;
      }
      const target = t.retiring ? 0 : 1;
      // Keep old tiles until replacement tiles at the center are ready, to avoid flicker.
      let waiting = false;
      if (t.retiring && view.dist - 1 <= 2.6) {
        // Hold this tile until every wanted tile that overlaps it (children included) is ready.
        waiting = [...wanted].some((k) => {
          const o = tiles.get(k);
          if (!o || o.state === "ready" || o.state === "failed") return false;
          const za = Math.min(o.z, t.z), f = 2 ** Math.abs(o.z - t.z);
          const ox = o.z > za ? Math.floor(o.x / f) : o.x, oy = o.z > za ? Math.floor(o.y / f) : o.y;
          const tx = t.z > za ? Math.floor(t.x / f) : t.x, ty = t.z > za ? Math.floor(t.y / f) : t.y;
          return ox === tx && oy === ty;
        });
        if (waiting && clock - t.used > 2.5) waiting = false;
      }
      if (!waiting) t.fade += (target - t.fade) * (1 - Math.exp(-dt * 8));
      t.mesh.material.uniforms.uFade.value = t.fade;
      // Render finer tiles after coarser ones.
      t.mesh.renderOrder = -20 + t.z;
      if (t.retiring && t.fade < 0.02) {
        t.mesh.visible = false;
        if (clock - t.used > 4) remove(t);
      } else t.mesh.visible = true;
    }
    group.visible = view.dist - 1 <= 2.6 || group.children.length > 0;
  }

   function heightAt(lat, lon) {
    let best = null;
    if(!tiles.size)return {h:0,z:0};
    const la=Math.max(-85.0511,Math.min(85.0511,lat));
    const u0=(lon+180)/360;
    const v0=(1-Math.asinh(Math.tan(la*D))/Math.PI)/2;
    for(const z of heightLevels) {
      const n=2**z;
      const x=wrap(Math.floor(u0*n),z),y=Math.floor(v0*n);
      const t=tiles.get(z+"/"+x+"/"+y);
      if(t&&t.state==="ready"&&t.fade>=.05){best=t;break;}
    }
    if (!best) return {h:0,z:0};
    const [fx, fy] = lonLatToTile(lat, lon, best.z);
    const u = (fx - Math.floor(fx)) * seg, w = (fy - Math.floor(fy)) * seg;
    const i = Math.min(seg-1,Math.floor(u)), j = Math.min(seg-1,Math.floor(w));
    const tx=u-i, ty=w-j, H=best.heights, row=seg+1;
    const h00=H[j*row+i], h10=H[j*row+i+1], h01=H[(j+1)*row+i], h11=H[(j+1)*row+i+1];
    const h=(h00*(1-tx)+h10*tx)*(1-ty)+(h01*(1-tx)+h11*tx)*ty;
    return {h,z:best.z};
  }

  function displacement(lat, lon) {
    const {h,z}=heightAt(lat,lon);
    if(!z)return 0;
    return polarWeight(lat) * (0.00008 + h / EARTH_M * EXAG * Math.min(1, Math.max(0.25, (z - 2) / 5)));
  }

  function setQuality(q) {
    quality=q;
    lastKey="";
    update.last=-1;
  }

  return {
    update, heightAt, displacement, group, setQuality,
    stats: () => {
      const arr = [...tiles.values()];
      return { tiles: arr.length, ready: arr.filter((t) => t.state === "ready").length, visible: arr.filter((t) => t.mesh && t.mesh.visible).length, relief: arr.filter((t) => t.normal).length, maxZoom: Math.max(0, ...arr.filter((t) => t.state === "ready" && !t.retiring).map((t) => t.z)), failures, loaded, active };
    },
  };
}
