// Tiny DOM helpers shared by every theme. No framework, no virtual DOM:
// views build markup once and then patch text/attributes in place.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ESC[c]);

/** Marks a string as trusted HTML for the `html` tag. */
export const raw = (value) => ({ __html: String(value ?? "") });

const part = (v) => {
  if (v == null || v === false) return "";
  if (Array.isArray(v)) return v.map(part).join("");
  if (typeof v === "object" && "__html" in v) return v.__html;
  return esc(v);
};

/** Tagged template that escapes interpolations (arrays are joined, raw() is trusted). */
export function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += part(values[i]) + strings[i + 1];
  return raw(out);
}

/** Creates a single element from an html`` result or a string. */
export function el(markup) {
  const tpl = document.createElement("template");
  tpl.innerHTML = (typeof markup === "object" ? markup.__html : markup).trim();
  return tpl.content.firstElementChild;
}

/** Sets innerHTML from an html`` result or string. */
export function render(node, markup) {
  node.innerHTML = typeof markup === "object" ? markup.__html : markup;
  return node;
}

/** Collects `[data-r="name"]` descendants into an object for fast patching. */
export function refs(root) {
  const out = {};
  for (const node of root.querySelectorAll("[data-r]")) out[node.dataset.r] = node;
  return out;
}

export function setText(node, text) {
  if (!node) return;
  const value = String(text ?? "");
  if (node.textContent !== value) node.textContent = value;
}

export function setHTML(node, markup) {
  if (!node) return;
  const value = typeof markup === "object" ? markup.__html : String(markup ?? "");
  if (node.__html !== value) {
    node.innerHTML = value;
    node.__html = value;
  }
}

export function setAttr(node, name, value) {
  if (!node) return;
  if (value == null || value === false) {
    if (node.hasAttribute(name)) node.removeAttribute(name);
    return;
  }
  const v = value === true ? "" : String(value);
  if (node.getAttribute(name) !== v) node.setAttribute(name, v);
}

export function setStyle(node, prop, value) {
  if (!node) return;
  const v = String(value);
  if (node.style.getPropertyValue(prop) !== v) node.style.setProperty(prop, v);
}

export function toggle(node, cls, on) {
  if (node) node.classList.toggle(cls, !!on);
}

/** Re-orders children of `parent` to match `nodes` with minimal moves. */
export function reorder(parent, nodes) {
  let cursor = parent.firstElementChild;
  for (const node of nodes) {
    if (node === cursor) {
      cursor = cursor.nextElementSibling;
      continue;
    }
    parent.insertBefore(node, cursor);
  }
}

export function on(target, type, selector, handler, opts) {
  const fn = (event) => {
    const match = event.target.closest?.(selector);
    if (match && target.contains(match)) handler(event, match);
  };
  target.addEventListener(type, fn, opts);
  return () => target.removeEventListener(type, fn, opts);
}

export const debounce = (fn, ms = 150) => {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
};

export const prefersReducedMotion = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
