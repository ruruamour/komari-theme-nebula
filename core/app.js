// App controller: wires API + store + router and drives the theme's shell and views.
//
// startApp({
//   shell:  { mount(root, ctx) -> outlet, update?(type), route?(route), info?() },
//   routes: [{ name, path: RegExp, view(outlet, ctx, ...params) -> { update?(type), destroy?() } }],
//   defaults: { ...theme setting defaults },
// })
import { createApi } from "./api.js";
import { createStore } from "./store.js";
import { detectLang, setLang, t, getLang } from "./i18n.js";

export function startApp({ shell, routes, defaults = {}, storeOptions = {} }) {
  setLang(detectLang());
  const api = createApi();
  const store = createStore(api, storeOptions);
  const root = document.getElementById("app");
  const ctx = {
    api,
    store,
    t,
    lang: getLang,
    setLang(next) {
      setLang(next);
      location.reload();
    },
    settings: { ...defaults },
    route: null,
    navigate,
    title,
  };

  function title(part) {
    const site = store.state.info?.sitename || document.title || "Komari";
    document.title = part ? `${part} · ${site}` : site;
  }

  function match(path) {
    for (const r of routes) {
      if (!r.path) continue;
      const m = path.match(r.path);
      if (m) return { r, params: m.slice(1).map((p) => decodeURIComponent(p)) };
    }
    return { r: routes.find((r) => r.fallback) || routes[0], params: [] };
  }

  let current = null;
  let outlet = null;

  function resolve(force = false) {
    const m = match(location.pathname);
    if (!force && current && current.r === m.r && current.params.join("/") === m.params.join("/")) return;
    current?.view?.destroy?.();
    outlet.replaceChildren();
    window.scrollTo({ top: 0 });
    ctx.route = { name: m.r.name, params: m.params };
    shell.route?.(ctx.route);
    const view = m.r.view(outlet, ctx, ...m.params) || {};
    current = { r: m.r, params: m.params, view };
    if (store.state.ready) view.update?.("ready");
  }

  function navigate(path, { replace = false } = {}) {
    if (path === location.pathname + location.search) return;
    history[replace ? "replaceState" : "pushState"](null, "", path);
    resolve();
  }

  document.addEventListener("click", (e) => {
    const a = e.target.closest?.("a[data-nav]");
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(a.getAttribute("href"));
  });
  window.addEventListener("popstate", () => resolve());

  store.subscribe((type) => {
    if (type === "info") {
      ctx.settings = { ...defaults, ...(store.state.info?.theme_settings || {}) };
      shell.info?.();
    }
    shell.update?.(type);
    current?.view?.update?.(type);
  });

  outlet = shell.mount(root, ctx);
  resolve(true);
  store.start();
  return ctx;
}

/** Persisted UI preference (search/sort/view toggles). */
export function pref(key, fallback) {
  const k = `kt-${key}`;
  return {
    get() {
      try {
        const v = localStorage.getItem(k);
        return v == null ? fallback : v;
      } catch {
        return fallback;
      }
    },
    set(v) {
      try {
        localStorage.setItem(k, v);
      } catch {
        /* storage disabled */
      }
    },
  };
}

/** Truthy check for theme settings, which may arrive as booleans or strings. */
export const on = (v) => v === true || v === "true" || v === 1 || v === "1";
