import * as THREE from "three";

// Green leaves show the latest available daily views of each branch's article.
const HOUR = 60 * 60 * 1000;
const MAX_BRANCHES = 150;
const MAX_PER_BRANCH = 20;
const MAX_ARTICLES = 1000;
const MAX_LEAVES = 8000;
const CACHE_KEY = "wiki-mind-pageviews-v2";
const STORE_KEY = "wiki-mind-leaves-v2";
const BIRTH_KEY = "wiki-mind-births-v2";

const utcDay = (t = Date.now()) => new Date(t).toISOString().slice(0, 10).replaceAll("-", "");
function nextDay(d) {
  return utcDay(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8) + 1));
}

function seed(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967296;
}

export function createViewLeaves(scene, stage) {
  try {
    localStorage.removeItem("wiki-mind-leaves-v1");
    sessionStorage.removeItem("wiki-mind-pageviews-v1");
    sessionStorage.removeItem("wiki-mind-leaves-v1");
  } catch {}
  const births = new Map(); // article -> UTC day its branch first appeared
  try {
    for (const [key, day] of Object.entries(JSON.parse(localStorage.getItem(BIRTH_KEY) || "{}") || {})) {
      if (typeof day === "string" && /^\d{8}$/.test(day)) births.set(key, day);
    }
  } catch {}
  let birthsChanged = false;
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
  const mesh = new THREE.InstancedMesh(geo, mat, MAX_LEAVES);
  mesh.name = "pageview-leaves";
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.count = 0;
  mesh.visible = false;
  scene.add(mesh);

  const twigGeo = new THREE.CylinderGeometry(.6, 1, 1, 4, 1, true);
  twigGeo.translate(0, .5, 0);
  const twigs = new THREE.InstancedMesh(twigGeo, new THREE.MeshBasicMaterial({ color: 0x286b70 }), MAX_ARTICLES * 3);
  twigs.name = "saved-leaf-branches";
  twigs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  twigs.frustumCulled = false;
  twigs.count = 0;
  twigs.visible = false;
  scene.add(twigs);

  const articles = new Map(); // one persistent leafy branch per article
  const pending = new Map();  // recent branches waiting for view data
  const grown = new Map();    // article -> [leaf count, last counted day]
  let recent = [];
  let limbs = [];
  let totalLeaves = 0;
  let storedChanged = false;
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

  function seedBranch(key) {
    const limb = limbs[Math.floor(seed(key) * limbs.length)];
    if (!limb) return null;
    const start = limb.points[Math.floor(seed(key + "s") * limb.points.length)].clone();
    const angle = seed(key + "a") * Math.PI * 2;
    const dir = new THREE.Vector3(Math.cos(angle), -.3 + 1.3 * seed(key + "y"), Math.sin(angle))
      .addScaledVector(limb.dir, .8).normalize();
    const end = start.clone().addScaledVector(dir, .85 + .65 * seed(key + "l"));
    return {
      slot: -1, key, start, c1: start.clone().lerp(end, .33),
      c2: start.clone().lerp(end, .67), end, dir, detached: true
    };
  }

  function persist() {
    if (!storedChanged) return;
    try {
      // Preserve leaves saved by other tabs of this site.
      const other = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
      for (const [key, value] of Object.entries(other || {})) {
        if (!valid(value)) continue;
        const mine = grown.get(key);
        if (!mine) {
          grown.set(key, value);
          totalLeaves += value[0];
          const b = pending.get(key) || seedBranch(key);
          if (b) { b.detached = !pending.has(key); articles.set(key, b); pending.delete(key); }
          dirty = true;
        } else if (value[0] > mine[0] || value[1] > mine[1]) {
          const count = Math.max(value[0], mine[0]);
          totalLeaves += count - mine[0];
          grown.set(key, [count, value[1] > mine[1] ? value[1] : mine[1]]);
          dirty = true;
        }
      }
      localStorage.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(grown)));
      storedChanged = false;
    } catch { /* Keep the current leaves in memory if storage is unavailable. */ }
  }

  function valid(v) {
    return Array.isArray(v) && Number.isInteger(v[0]) && v[0] > 0 && typeof v[1] === "string";
  }

  function saveBirths() {
    if (!birthsChanged) return;
    try {
      const other = JSON.parse(localStorage.getItem(BIRTH_KEY) || "{}") || {};
      for (const [key, day] of Object.entries(other)) {
        if (typeof day === "string" && (!births.has(key) || day < births.get(key))) births.set(key, day);
      }
      localStorage.setItem(BIRTH_KEY, JSON.stringify(Object.fromEntries(births)));
      birthsChanged = false;
    } catch {}
  }

  function save() {
    saveBirths();
    if (saveNeeded) {
      saveNeeded = false;
      try { sessionStorage.setItem(CACHE_KEY, JSON.stringify([...cache])); } catch {}
    }
    persist();
  }

  function fresh(key, now) {
    const c = cache.get(key);
    return c && now - c.at < HOUR ? c : null;
  }

  function grow(key, days, source = null) {
    if (!Array.isArray(days) || !days.length) return;
    const birth = births.get(key);
    if (!birth) return;
    const prev = grown.get(key);
    let count = prev ? prev[0] : 0;
    let last = prev && prev[1] > birth ? prev[1] : birth;
    for (const [day, views] of days) {
      // Count only completed UTC days after the day this branch first appeared.
      if (day <= last || day >= utcDay()) continue;
      if (views > 0) {
        const level = Math.min(1, Math.log10(1 + views) / 5);
        const add = count === 0 ? Math.max(1, Math.round(level * 10)) : Math.max(1, Math.round(level * 3));
        const canGrow = prev || grown.has(key) || grown.size < MAX_ARTICLES;
        if (canGrow) {
          const room = Math.max(0, Math.min(MAX_PER_BRANCH - count, MAX_LEAVES - totalLeaves - (count - (prev ? prev[0] : 0))));
          count += Math.min(add, room);
        }
      }
      last = day;
    }
    if (count <= 0) return;
    if (prev && prev[0] === count && prev[1] === last) return;
    grown.set(key, [count, last]);
    totalLeaves += count - (prev ? prev[0] : 0);
    if (!articles.has(key)) {
      const b = pending.get(key) || source || seedBranch(key);
      if (b) { articles.set(key, b); pending.delete(key); }
    }
    storedChanged = true;
    dirty = true;
  }

  try {
    const saved = localStorage.getItem(STORE_KEY);
    if (saved) {
      for (const [key, value] of Object.entries(JSON.parse(saved) || {})) {
        if (valid(value) && births.has(key) && value[1] > births.get(key)) {
          grown.set(key, value); totalLeaves += value[0];
        }
      }
    }
  } catch {}

  function remember(key, days, source) {
    cache.delete(key);
    cache.set(key, { at: Date.now(), days });
    while (cache.size > 400) cache.delete(cache.keys().next().value);
    saveNeeded = true;
    grow(key, days, source);
  }

  async function load(key) {
    const controller = new AbortController();
    const entry = { controller, reason: "" };
    inflight.set(key, entry);
    const source = articles.get(key) || pending.get(key);
    const timeout = setTimeout(() => { entry.reason = "timeout"; controller.abort(); }, 10000);
    try {
      const day = n => utcDay(Date.now() - n * 86400000);
      const previous = grown.get(key);
      const startDay = nextDay(previous ? previous[1] : births.get(key));
      // Wikimedia's preflight rejects custom headers from browsers; use a simple CORS request.
      const res = await fetch(
        `https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/${key.split("|")[0]}/all-access/user/${key.split("|")[1]}/daily/${startDay}/${day(1)}`,
        { signal: controller.signal, credentials: "omit", referrerPolicy: "origin" }
      );
      if (entry.reason === "hidden") return;
      if (res.status === 404) { remember(key, [], source); return; }
      if (!res.ok) throw new Error("Pageviews unavailable");
      const data = await res.json();
      if (entry.reason === "hidden") return;
      const items = Array.isArray(data.items) ? data.items : [];
      const days = items
        .filter(item => item && item.timestamp && Number.isFinite(item.views))
        .map(item => [String(item.timestamp).slice(0, 8), Math.max(0, item.views)])
        .sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
      remember(key, days, source);
    } catch {
      if (entry.reason !== "hidden") {
        remember(key, [], source);
        pausedUntil = Date.now() + 60000;
        for (const [otherKey, other] of inflight) if (otherKey !== key) {
          other.reason = "hidden";
          other.controller.abort();
        }
      }
    } finally {
      clearTimeout(timeout);
      inflight.delete(key);
    }
  }

  const matrix = new THREE.Matrix4(), pos = new THREE.Vector3(), dir = new THREE.Vector3();
  const normal = new THREE.Vector3(), binormal = new THREE.Vector3(), side = new THREE.Vector3();
  const quat = new THREE.Quaternion(), scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0), ref = new THREE.Vector3();
  const twigA = new THREE.Vector3(), twigB = new THREE.Vector3();

  function point(b, t, out) {
    const u = 1 - t;
    return out.set(0, 0, 0)
      .addScaledVector(b.start, u * u * u)
      .addScaledVector(b.c1, 3 * u * u * t)
      .addScaledVector(b.c2, 3 * u * t * t)
      .addScaledVector(b.end, t * t * t);
  }

  function show() {
    const visible = active();
    mesh.visible = visible && mesh.count > 0;
    twigs.visible = visible && twigs.count > 0;
  }

  function rebuild() {
    let count = 0, twigCount = 0;
    for (const [key, b] of articles) {
      const g = grown.get(key);
      if (!g) continue;
      const n = Math.min(g[0], MAX_LEAVES - count);
      ref.set(Math.abs(b.dir.y) > .9 ? 1 : 0, Math.abs(b.dir.y) > .9 ? 0 : 1, 0);
      normal.crossVectors(b.dir, ref).normalize();
      binormal.crossVectors(b.dir, normal).normalize();
      const baseAngle = seed(key + "leaf") * Math.PI * 2;
      for (let j = 0; j < n; j++) {
        // Each leaf keeps its own position when more leaves are added.
        const t = j === 0 ? .96 : .3 + .64 * (((j * .61803398875) % 1));
        point(b, t, pos);
        const angle = baseAngle + j * 2.4;
        side.copy(normal).multiplyScalar(Math.cos(angle)).addScaledVector(binormal, Math.sin(angle));
        dir.copy(side).addScaledVector(b.dir, .65).normalize();
        quat.setFromUnitVectors(up, dir);
        scale.setScalar(.28);
        matrix.compose(pos, quat, scale);
        mesh.setMatrixAt(count++, matrix);
      }
      if (b.detached && twigCount + 3 <= MAX_ARTICLES * 3) {
        for (let j = 0; j < 3; j++) {
          point(b, j / 3, twigA);
          point(b, (j + 1) / 3, twigB);
          dir.copy(twigB).sub(twigA);
          const len = dir.length();
          if (len < 1e-6) continue;
          quat.setFromUnitVectors(up, dir.divideScalar(len));
          scale.set(.022 - j * .005, len, .022 - j * .005);
          matrix.compose(twigA, quat, scale);
          twigs.setMatrixAt(twigCount++, matrix);
        }
      }
    }
    mesh.count = count;
    mesh.instanceMatrix.needsUpdate = true;
    twigs.count = twigCount;
    twigs.instanceMatrix.needsUpdate = true;
    show();
    dirty = false;
  }

  function stop() {
    mesh.visible = false;
    twigs.visible = false;
    for (const entry of inflight.values()) {
      entry.reason = "hidden";
      entry.controller.abort();
    }
    save();
  }

  function sync() {
    if (!active()) stop();
    else { dirty = true; lastTick = -1; show(); }
  }

  document.addEventListener("visibilitychange", sync);
  window.addEventListener("pagehide", () => { left = true; stop(); });
  window.addEventListener("pageshow", () => { left = false; sync(); });
  window.addEventListener("storage", e => {
    if (e.key === STORE_KEY && e.newValue) { storedChanged = true; persist(); }
  });

  function needsData(key, now) {
    const g = grown.get(key);
    if (inflight.has(key)) return false;
    const birth = births.get(key);
    if (!birth) return false;
    const last = g ? g[1] : birth;
    if (nextDay(last) > utcDay(now - 86400000)) return false;
    if (g && g[0] >= MAX_PER_BRANCH) return false;
    if (totalLeaves >= MAX_LEAVES) return false;
    if (!g && grown.size >= MAX_ARTICLES) return false;
    return !fresh(key, now);
  }

  return {
    restore(initialLimbs) {
      limbs = initialLimbs;
      for (const key of grown.keys()) {
        const b = seedBranch(key);
        if (b) articles.set(key, b);
      }
      dirty = true;
    },
    add(slot, ev, start, cv, end) {
      if (!ev || typeof ev.title !== "string" || !ev.title || typeof ev.server_name !== "string") return;
      try {
        const project = ev.server_name.replace(/\.org$/, "");
        if (!/^[a-z0-9-]+\.wikipedia$/.test(project)) return;
        const title = ev.title.replace(/ /g, "_");
        if (title === "." || title === "..") return;
        const key = project + "|" + encodeURIComponent(title);
        if (!births.has(key)) {
          if (births.size >= 3000) return;
          births.set(key, utcDay());
          birthsChanged = true;
        }
        recent = recent.filter(k => k !== key);
        recent.push(key);
        if (recent.length > MAX_BRANCHES) recent.shift();
        if (articles.has(key)) return;
        pending.delete(key);
        pending.set(key, {
          slot, key,
          start: start.clone(), c1: cv.c1.clone(), c2: cv.c2.clone(), end: end.clone(),
          dir: end.clone().sub(start).normalize(), detached: false
        });
        while (pending.size > MAX_BRANCHES) {
          const first = pending.keys().next().value;
          if (!inflight.has(first)) pending.delete(first);
          else break;
        }
        const c = fresh(key, Date.now());
        if (c && c.days) grow(key, c.days);
      } catch { /* Ignore titles that cannot be encoded. */ }
    },
    remove(slot) {
      for (const b of articles.values()) {
        if (b.slot === slot && !b.detached) {
          b.detached = true;
          dirty = true;
        }
      }
      for (const [key, b] of pending) {
        if (b.slot === slot) {
          b.detached = true;
          b.slot = -1;
          if (!inflight.has(key)) pending.delete(key);
        }
      }
    },
    update() {
      if (!active()) {
        if (mesh.visible || twigs.visible || inflight.size) stop();
        return;
      }
      if (lastTick >= 0 && Date.now() - lastTick < 500) {
        show();
        return;
      }
      lastTick = Date.now();
      const now = Date.now();
      let started = 0;
      // Give saved articles a turn so later days can add leaves without a new edit.
      if (now >= pausedUntil && inflight.size < 3) {
        for (const key of births.keys()) {
          if (needsData(key, now)) { load(key); started++; break; }
        }
      }
      for (let i = recent.length - 1; i >= 0 && started < 2; i--) {
        if (now < pausedUntil || inflight.size >= 3) break;
        const key = recent[i];
        if ((pending.has(key) || articles.has(key)) && needsData(key, now)) {
          load(key); started++;
        }
      }
      // Slowly include saved articles so later days add leaves even without a new edit.
      if (started < 2 && now >= pausedUntil && inflight.size < 3) {
        for (const key of births.keys()) {
          if (needsData(key, now)) { load(key); break; }
        }
      }
      if (dirty) rebuild();
      else show();
      save();
    }
  };
}
