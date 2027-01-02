import * as THREE from "three";

// Green leaves show the latest available daily views of each branch's article.
const HOUR = 60 * 60 * 1000;
const MAX_BRANCHES = 150;
const MAX_PER_BRANCH = 10;
const CACHE_KEY = "wiki-mind-pageviews-v1";

export function createViewLeaves(scene, stage) {
  const cache = new Map();
  try {
    const saved = JSON.parse(sessionStorage.getItem(CACHE_KEY) || "[]");
    if (Array.isArray(saved)) for (const entry of saved) {
      if (Array.isArray(entry) && entry[1] && Date.now() - entry[1].at < HOUR) cache.set(entry[0], entry[1]);
    }
  } catch {}

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute([
    0, 0, 0,   -.3, .35, 0,   0, 1, 0,
    0, 0, 0,   0, 1, 0,       .3, .35, 0,
    0, 0, 0,   -.18, .3, .22, 0, 1, 0,
    0, 0, 0,   0, 1, 0,       .18, .3, .22
  ], 3));
  const mat = new THREE.MeshBasicMaterial({ color: 0x36d66b, side: THREE.DoubleSide });
  const mesh = new THREE.InstancedMesh(geo, mat, MAX_BRANCHES * MAX_PER_BRANCH);
  mesh.name = "pageview-leaves";
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.count = 0;
  mesh.visible = false;
  scene.add(mesh);

  let branches = [];
  let dirty = false, saveNeeded = false, left = false;
  let lastTick = -1, pausedUntil = 0;
  const inflight = new Map();

  function active() {
    if (left || document.hidden || !stage.isConnected) return false;
    try {
      if (window.parent !== window) {
        const parent = window.parent;
        if (parent.document.hidden) return false;
        if (parent.__siteShell && !/^\/wiki(?:\/|\/index\.html)?$/.test(parent.location.pathname)) return false;
      }
    } catch {}
    return true;
  }

  function save() {
    if (!saveNeeded) return;
    saveNeeded = false;
    try { sessionStorage.setItem(CACHE_KEY, JSON.stringify([...cache])); } catch {}
  }

  function remember(key, views) {
    cache.delete(key);
    cache.set(key, { at: Date.now(), views });
    while (cache.size > 400) cache.delete(cache.keys().next().value);
    saveNeeded = true;
    dirty = true;
  }

  function fresh(key, now) {
    const c = cache.get(key);
    return c && now - c.at < HOUR ? c : null;
  }

  async function load(b) {
    const controller = new AbortController();
    const entry = { controller, reason: "" };
    inflight.set(b.key, entry);
    const timeout = setTimeout(() => { entry.reason = "timeout"; controller.abort(); }, 10000);
    try {
      const day = n => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10).replaceAll("-", "");
      // Wikimedia's preflight rejects custom headers from browsers; use a simple CORS request.
      const res = await fetch(
        `https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/${b.key.split("|")[0]}/all-access/user/${b.key.split("|")[1]}/daily/${day(7)}/${day(1)}`,
        { signal: controller.signal, credentials: "omit", referrerPolicy: "origin" }
      );
      if (entry.reason === "hidden") return;
      if (res.status === 404) { remember(b.key, 0); return; }
      if (!res.ok) throw new Error("Pageviews unavailable");
      const data = await res.json();
      if (entry.reason === "hidden") return;
      const items = Array.isArray(data.items) ? data.items : [];
      const latest = items.reduce((a, item) => !a || String(item.timestamp) > String(a.timestamp) ? item : a, null);
      const views = latest && Number.isFinite(latest.views) ? Math.max(0, latest.views) : 0;
      remember(b.key, views);
    } catch {
      if (entry.reason !== "hidden") {
        remember(b.key, 0);
        pausedUntil = Date.now() + 60000;
        for (const [key, other] of inflight) if (key !== b.key) {
          other.reason = "hidden";
          other.controller.abort();
        }
      }
    } finally {
      clearTimeout(timeout);
      inflight.delete(b.key);
    }
  }

  const matrix = new THREE.Matrix4(), pos = new THREE.Vector3(), dir = new THREE.Vector3();
  const normal = new THREE.Vector3(), binormal = new THREE.Vector3(), side = new THREE.Vector3();
  const quat = new THREE.Quaternion(), scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0), ref = new THREE.Vector3();

  function rebuild(now) {
    let count = 0;
    for (let i = branches.length - 1; i >= 0; i--) {
      const b = branches[i];
      const c = cache.get(b.key);
      if (!c) continue;
      // Stale failed requests stay bare; successful old leaves remain until refreshed.
      const views = c.views || 0;
      if (views <= 0) continue;
      const level = Math.min(1, Math.log10(1 + views) / 5);
      const n = Math.min(MAX_PER_BRANCH, Math.max(1, Math.round(level * MAX_PER_BRANCH)));
      const size = .18 + .27 * level;
      ref.set(Math.abs(b.dir.y) > .9 ? 1 : 0, Math.abs(b.dir.y) > .9 ? 0 : 1, 0);
      normal.crossVectors(b.dir, ref).normalize();
      binormal.crossVectors(b.dir, normal).normalize();
      for (let j = 0; j < n; j++) {
        const t = .35 + .65 * (j + 1) / n;
        const u = 1 - t;
        pos.set(0, 0, 0)
          .addScaledVector(b.start, u * u * u)
          .addScaledVector(b.c1, 3 * u * u * t)
          .addScaledVector(b.c2, 3 * u * t * t)
          .addScaledVector(b.end, t * t * t);
        const angle = b.angle + j * 2.4;
        side.copy(normal).multiplyScalar(Math.cos(angle)).addScaledVector(binormal, Math.sin(angle));
        dir.copy(side).addScaledVector(b.dir, .65).normalize();
        quat.setFromUnitVectors(up, dir);
        scale.setScalar(size);
        matrix.compose(pos, quat, scale);
        mesh.setMatrixAt(count++, matrix);
      }
    }
    mesh.count = count;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.visible = count > 0;
    dirty = false;
  }

  function stop() {
    mesh.visible = false;
    for (const entry of inflight.values()) {
      entry.reason = "hidden";
      entry.controller.abort();
    }
    save();
  }

  function sync() {
    if (!active()) stop();
    else { dirty = true; lastTick = -1; mesh.visible = mesh.count > 0; }
  }

  document.addEventListener("visibilitychange", sync);
  window.addEventListener("pagehide", () => { left = true; stop(); });
  window.addEventListener("pageshow", () => { left = false; sync(); });

  return {
    add(slot, ev, start, cv, end) {
      if (!ev || typeof ev.title !== "string" || !ev.title || typeof ev.server_name !== "string") return;
      try {
        const project = ev.server_name.replace(/\.org$/, "");
        if (!/^[a-z0-9-]+\.wikipedia$/.test(project)) return;
        const title = ev.title.replace(/ /g, "_");
        if (title === "." || title === "..") return;
        branches.push({
          slot, key: project + "|" + encodeURIComponent(title),
          start: start.clone(), c1: cv.c1.clone(), c2: cv.c2.clone(), end: end.clone(),
          dir: end.clone().sub(start).normalize(), angle: Math.random() * Math.PI * 2
        });
        if (branches.length > MAX_BRANCHES) branches.shift();
        dirty = true;
      } catch { /* Ignore titles that cannot be encoded. */ }
    },
    remove(slot) {
      const before = branches.length;
      branches = branches.filter(b => b.slot !== slot);
      if (branches.length !== before) dirty = true;
    },
    update(time) {
      if (!active()) {
        if (mesh.visible || inflight.size) stop();
        return;
      }
      if (lastTick >= 0 && Date.now() - lastTick < 500) {
        mesh.visible = mesh.count > 0;
        return;
      }
      lastTick = Date.now();
      const now = Date.now();
      for (let i = branches.length - 1, started = 0; i >= 0 && started < 2; i--) {
        if (now < pausedUntil || inflight.size >= 3) break;
        const b = branches[i];
        if (!fresh(b.key, now) && !inflight.has(b.key)) { load(b); started++; }
      }
      if (dirty) rebuild(now);
      else mesh.visible = mesh.count > 0;
      save();
    }
  };
}
