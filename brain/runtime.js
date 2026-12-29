// Minimal DOM runtime for the standalone brain page.
let hooks = [], cursor = 0, queued = false, pending = [], mountNode = null, Component = null;
const same = (a, b) => !!a && !!b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));

function schedule() {
  if (queued) return;
  queued = true;
  queueMicrotask(() => { queued = false; render(); });
}
export function useState(initial) {
  const i = cursor++;
  if (!hooks[i]) {
    const h = { value: typeof initial === "function" ? initial() : initial };
    h.set = next => {
      const value = typeof next === "function" ? next(h.value) : next;
      if (!Object.is(value, h.value)) { h.value = value; schedule(); }
    };
    hooks[i] = h;
  }
  return [hooks[i].value, hooks[i].set];
}
export function useRef(initial) {
  const i = cursor++;
  return hooks[i] || (hooks[i] = { current: initial });
}
export function useMemo(factory, deps) {
  const i = cursor++;
  const h = hooks[i];
  if (!h || !deps || !same(h.deps, deps)) hooks[i] = { value: factory(), deps };
  return hooks[i].value;
}
export function useCallback(fn, deps) { return useMemo(() => fn, deps); }
export function useEffect(effect, deps) {
  const i = cursor++;
  const h = hooks[i];
  if (!h || !deps || !same(h.deps, deps)) {
    const next = { cleanup: h && h.cleanup, deps };
    hooks[i] = next;
    pending.push(() => {
      if (next.cleanup) next.cleanup();
      next.cleanup = effect();
    });
  }
}
const theme = {
  font: {
    family: '-apple-system, BlinkMacSystemFont, system-ui, "Segoe UI", sans-serif',
    mono: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
  }
};
export function useGrokTheme() { return theme; }
export function h(type, props, ...children) {
  return { type, props: props || {}, children: flatten(children) };
}
function flatten(list) {
  const out = [];
  for (const c of list) {
    if (Array.isArray(c)) out.push(...flatten(c));
    else if (c !== null && c !== undefined && typeof c !== "boolean") out.push(c);
  }
  return out;
}
const unitless = new Set(["opacity","zIndex","fontWeight","lineHeight","flex","flexGrow","flexShrink","zoom","order"]);
const events = {
  onClick: "click", onPointerDown: "pointerdown", onPointerMove: "pointermove",
  onPointerUp: "pointerup", onPointerLeave: "pointerleave", onDoubleClick: "dblclick"
};
function create(v) {
  if (typeof v !== "object") {
    const n = document.createTextNode(String(v));
    n._v = v;
    return n;
  }
  const n = document.createElement(v.type);
  n._v = null;
  n._handlers = {};
  update(n, v);
  return n;
}
const normalized = new WeakMap();
function normalize(p) {
  if (!("className" in p)) return p;
  if (!normalized.has(p)) {
    const { className, ...rest } = p;
    normalized.set(p, { ...rest, class: className });
  }
  return normalized.get(p);
}
function update(n, v) {
  if (typeof v !== "object") {
    if (n.nodeValue !== String(v)) n.nodeValue = String(v);
    n._v = v;
    return;
  }
  const p = normalize(v.props);
  const old = n._v ? normalize(n._v.props) : {};
  const os = old.style || {}, ns = p.style || {};
  for (const k of Object.keys(os)) {
    if (!(k in ns)) n.style[k === "cssFloat" ? "float" : k] = "";
  }
  for (const [k, val] of Object.entries(ns)) {
    if (os[k] === val) continue;
    if (k === "backdropFilter") n.style.webkitBackdropFilter = val || "";
    n.style[k] = val == null ? "" : typeof val === "number" && !unitless.has(k) ? val + "px" : val;
  }
  for (const [k, val] of Object.entries(p)) {
    if (k === "style" || k === "key") continue;
    if (k === "ref") { val.current = n; continue; }
    if (events[k]) {
      const ev = events[k];
      if (!(ev in n._handlers)) n.addEventListener(ev, e => n._handlers[ev] && n._handlers[ev](e));
      n._handlers[ev] = val;
    } else if (old[k] !== val) {
      if (val == null || val === false) n.removeAttribute(k);
      else n.setAttribute(k, String(val));
    }
  }
  for (const k of Object.keys(old)) {
    if (!(k in p)) {
      if (events[k]) n._handlers[events[k]] = null;
      else if (k !== "style" && k !== "ref" && k !== "key") n.removeAttribute(k);
    }
  }
  children(n, v.children);
  n._v = v;
}
function matches(n, v) {
  if (typeof v !== "object") return n.nodeType === 3;
  return n.nodeType === 1 && n._v && n._v.type === v.type && n._v.props.key === v.props.key;
}
function dispose(n) {
  if (n._v && typeof n._v === "object" && n._v.props.ref) n._v.props.ref.current = null;
  for (const c of Array.from(n.childNodes)) dispose(c);
  if (n.parentNode) n.parentNode.removeChild(n);
}
function children(parent, list) {
  const old = Array.from(parent.childNodes);
  const keyed = new Map();
  for (const n of old) {
    if (n._v && typeof n._v === "object" && n._v.props.key !== undefined)
      keyed.set(String(n._v.type) + ":" + n._v.props.key, n);
  }
  const used = new Set();
  const next = list.map((v, i) => {
    let n;
    if (typeof v === "object" && v.props.key !== undefined) {
      n = keyed.get(String(v.type) + ":" + v.props.key);
    } else if (old[i] && matches(old[i], v)) n = old[i];
    else n = old.find(x => !used.has(x) && matches(x, v) && !(x._v && typeof x._v === "object" && x._v.props.key !== undefined));
    if (n && !used.has(n) && matches(n, v)) {
      update(n, v);
    } else n = create(v);
    used.add(n);
    return n;
  });
  for (const n of old) if (!used.has(n)) dispose(n);
  next.forEach((n, i) => {
    if (parent.childNodes[i] !== n) parent.insertBefore(n, parent.childNodes[i] || null);
  });
}
function render() {
  cursor = 0;
  const tree = Component();
  children(mountNode, [tree]);
  const effects = pending;
  pending = [];
  effects.forEach(fn => fn());
}
export function mount(component, node) {
  Component = component;
  mountNode = node;
  render();
}
