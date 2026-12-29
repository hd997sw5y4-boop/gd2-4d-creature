function load(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function save(key, value) {
  try { localStorage.setItem(key, value); } catch { /* Storage may be unavailable. */ }
}

export function setupExplainer() {
  const card = document.getElementById("explainer");
  const open = document.getElementById("what-is-this");
  const close = document.getElementById("explainer-close");
  const dismiss = document.getElementById("explainer-done");

  function show(focus = false) {
    card.hidden = false;
    open.setAttribute("aria-expanded", "true");
    if (focus) close.focus({ preventScroll: true });
  }
  function hide() {
    card.hidden = true;
    open.setAttribute("aria-expanded", "false");
    save("quantum-garden-explained", "yes");
  }
  open.addEventListener("click", () => {
    if (card.hidden) show(true);
    else hide();
  });
  for (const b of [close, dismiss]) {
    b.addEventListener("click", () => {
      hide();
      open.focus({ preventScroll: true });
    });
  }
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && !card.hidden) hide();
  });
  if (load("quantum-garden-explained") !== "yes") show();
}
