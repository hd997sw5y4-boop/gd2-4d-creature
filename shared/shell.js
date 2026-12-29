const root = document.documentElement;
const isShell = root.classList.contains("site-shell");
const isEmbedded = root.classList.contains("site-embedded");
const TABS = {
  "/": "4D Creature",
  "/brain/": "3D Brain",
  "/garden/": "Quantum Garden",
  "/wiki/": "Wiki Mind",
  "/earth/": "Earth"
};

function tabOf(pathname) {
  let path = pathname.replace(/index\.html$/, "");
  if (!path.endsWith("/")) path += "/";
  return Object.prototype.hasOwnProperty.call(TABS, path) ? path : null;
}

function currentURL() {
  const url = new URL(location.href);
  url.searchParams.delete("standalone");
  return url.pathname + url.search + url.hash;
}

function normalClick(e) {
  return !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

function linkFrom(e) {
  return e.target && e.target.closest ? e.target.closest("a[href]") : null;
}

function setupEmbedded() {
  try { window.parent.__siteAttachFrame(window); } catch { /* Parent unavailable. */ }
}

async function init() {
  if (isEmbedded) {
    setupEmbedded();
    return;
  }

  let frame = null;
  let music = null;
  let current = null;
  let closePopover = () => {};

  function updateNav(url) {
    const tab = tabOf(new URL(url, location.origin).pathname);
    for (const a of document.querySelectorAll(".site-tabs a")) {
      if (a.getAttribute("href") && tabOf(new URL(a.href).pathname) === tab) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    }
  }

  function navigate(url, push = true) {
    const target = new URL(url, location.origin);
    if (target.origin !== location.origin || !tabOf(target.pathname)) return;
    target.searchParams.delete("standalone");
    const next = target.pathname + target.search + target.hash;
    closePopover();
    updateNav(next);
    if (next === current) return;
    const initial = current === null;
    current = next;
    if (push) history.pushState({ siteShell: true }, "", next);
    frame.title = TABS[tabOf(target.pathname)];
    if (initial) {
      frame.src = next;
      document.body.appendChild(frame);
    } else {
      // Replacing the child entry keeps Back and Forward tied to the outer URL.
      try { frame.contentWindow.location.replace(next); }
      catch { frame.src = next; }
    }
  }

  if (isShell) {
    const nav = document.querySelector(".site-tabs");
    for (const child of Array.from(document.body.children)) {
      if (child !== nav) child.remove();
    }
    frame = document.createElement("iframe");
    frame.id = "site-frame";
    frame.setAttribute("allow", "xr-spatial-tracking; fullscreen; autoplay");

    const attachedDocs = new WeakSet();
    const attachFrame = win => {
      if (win !== frame.contentWindow) return;
      let doc;
      try { doc = win.document; } catch { return; }
      if (!doc || !doc.documentElement || attachedDocs.has(doc)) return;
      if (!music) return;
      attachedDocs.add(doc);
      music.attachGestures(doc);
      doc.addEventListener("pointerdown", () => closePopover(), { capture: true, passive: true });
      doc.addEventListener("click", e => {
        if (!normalClick(e)) return;
        const a = linkFrom(e);
        if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
        const target = new URL(a.href, doc.location.href);
        if (target.origin !== location.origin) return;
        if (!tabOf(target.pathname)) return;
        const here = doc.location;
        // Keep links within the current page working normally.
        if (target.pathname === here.pathname && target.search === here.search && target.hash) return;
        e.preventDefault();
        navigate(target.href);
      });
      doc.addEventListener("keydown", e => {
        if (e.key === "Escape") closePopover();
      });
    };
    window.__siteAttachFrame = attachFrame;

    frame.addEventListener("load", () => {
      try {
        attachFrame(frame.contentWindow);
        if (frame.contentDocument && frame.contentDocument.title) document.title = frame.contentDocument.title;
      } catch { /* Keep the current title. */ }
    });
    navigate(currentURL(), false);
    window.addEventListener("popstate", () => navigate(currentURL(), false));
  } else {
    // Explicit standalone mode keeps its own header and player.
    for (const a of document.querySelectorAll(".site-tabs a")) {
      const u = new URL(a.href);
      u.searchParams.set("standalone", "1");
      a.setAttribute("href", u.pathname + u.search);
    }
  }

  const { getMusic } = await import("/shared/music.js");
  music = getMusic();
  window.siteMusic = music;
  const nav = document.querySelector(".site-tabs");
  const player = document.createElement("div");
  player.className = "site-music";
  player.setAttribute("role", "group");
  player.setAttribute("aria-label", "Music player");
  player.innerHTML = `
    <button type="button" class="site-music-toggle" aria-label="Turn music on" aria-pressed="false"><span aria-hidden="true">🔇</span></button>
    <button type="button" class="site-music-volume-button" aria-label="Music volume" aria-expanded="false" aria-controls="site-music-volume" title="Music volume"><svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M3 6l5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
    <div class="site-music-volume" id="site-music-volume">
      <label for="site-music-range">Volume</label>
      <input id="site-music-range" type="range" min="0" max="100" step="1" aria-label="Music volume">
      <output for="site-music-range" class="site-music-value"></output>
      <div class="site-music-source"></div>
    </div>`;
  nav.appendChild(player);

  const toggle = player.querySelector(".site-music-toggle");
  const more = player.querySelector(".site-music-volume-button");
  const range = player.querySelector("input");
  const output = player.querySelector("output");
  const source = player.querySelector(".site-music-source");

  closePopover = () => {
    player.classList.remove("is-open");
    more.setAttribute("aria-expanded", "false");
  };
  const render = () => {
    const on = music.audible;
    const icon = on ? "🔊" : "🔇";
    const span = toggle.firstElementChild;
    if (span.textContent !== icon) span.textContent = icon;
    const label = on ? "Mute music" : "Play music";
    toggle.setAttribute("aria-label", label);
    toggle.setAttribute("aria-pressed", String(on));
    toggle.title = label;
    const value = String(Math.round(music.volume * 100));
    if (range.value !== value) range.value = value;
    output.textContent = value + "%";
    range.setAttribute("aria-valuetext", value + "%");
    source.textContent = music.source === "quantum" ? "Shaped by live quantum data" :
      music.source === "local crypto fallback" ? "Quantum data offline · using local random data" :
      "Ambient music shaped by quantum data";
  };
  music.subscribe(render);
  render();

  toggle.addEventListener("click", e => {
    e.stopPropagation();
    music.toggle();
  });
  more.addEventListener("click", e => {
    e.stopPropagation();
    const open = !player.classList.contains("is-open");
    if (open) {
      player.classList.add("is-open");
      more.setAttribute("aria-expanded", "true");
    } else closePopover();
  });
  range.addEventListener("input", () => {
    music.setVolume(Number(range.value) / 100);
  });
  range.addEventListener("change", () => {
    music.setVolume(Number(range.value) / 100);
    if (music.enabled && music.volume > 0 && !music.audible) music.start();
  });
  document.addEventListener("pointerdown", e => {
    if (!player.contains(e.target)) closePopover();
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && player.classList.contains("is-open")) {
      closePopover();
      more.focus();
    }
  });

  if (isShell) {
    nav.addEventListener("click", e => {
      if (!normalClick(e)) return;
      const a = linkFrom(e);
      if (!a || !a.closest(".site-tabs")) return;
      const target = new URL(a.href);
      if (target.origin !== location.origin || !tabOf(target.pathname)) return;
      e.preventDefault();
      // Clicking the active tab should not reload its scene.
      if (current && tabOf(target.pathname) === tabOf(new URL(current, location.origin).pathname) &&
          target.pathname === new URL(current, location.origin).pathname && !target.search && !target.hash) {
        closePopover();
        return;
      }
      navigate(target.href);
    });
    if (frame.contentDocument) window.__siteAttachFrame(frame.contentWindow);
  }
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
else init();
