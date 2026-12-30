(function () {
  var root = document.documentElement;
  if (root.classList.contains("brain-embed")) return;
  var embedded = false;
  try {
    embedded = window !== window.parent && window.parent.__siteShell === true &&
      !!window.frameElement && window.frameElement.id === "site-frame";
  } catch (e) {}
  if (embedded) {
    root.classList.add("site-embedded");
    return;
  }
  var standalone = window !== window.parent;
  try {
    standalone = standalone || new URLSearchParams(location.search).get("standalone") === "1";
  } catch (e) {}
  if (standalone) {
    root.classList.add("site-standalone");
  } else {
    root.classList.add("site-shell");
    window.__siteShell = true;
  }
})();
