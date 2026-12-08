import "./style.css";
import { startApp, pref, on as isOn } from "../../core/app.js";
import { refs, setText, setHTML, setStyle, setAttr, toggle, reorder, esc, debounce } from "../../core/dom.js";
import * as F from "../../core/format.js";
import { t, extend, getLang } from "../../core/i18n.js";
import { flagSrc, level } from "../../core/meta.js";
import { TimeChart, spark, ring, setRing } from "../../core/chart.js";
import { SORTS, matches } from "../../core/store.js";
import { dotPath, regionPins, MAP_W, MAP_H, arc } from "../../core/worldmap.js";
import { createSeries, availableRanges } from "../../core/detail.js";
import { icon } from "../../core/icons.js";

extend({
  zh: { peak: "近 1 小时峰值", globe: "全球节点", fleetRes: "资源概览", nodesOnline: "在线节点", regionsN: "{n} 个地区", lastHour: "近 1 小时", coresAll: "{n} 核", lastReport: "最后上报 {t}", price: "价格", expiry: "到期" },
  en: { peak: "1h peak", globe: "Global footprint", fleetRes: "Fleet resources", nodesOnline: "Nodes online", regionsN: "{n} regions", lastHour: "last hour", coresAll: "{n} cores", lastReport: "last seen {t}", price: "Price", expiry: "Expiry" },
});

const C = { cpu: "var(--c1)", mem: "var(--c2)", disk: "var(--c3)", up: "var(--c2)", down: "var(--c1)", tcp: "var(--c1)", udp: "var(--c3)", load: "var(--c2)", swap: "var(--c3)" };
const flag = (cc, cls = "flag") => `<img class="${cls}" src="${flagSrc(cc)}" alt="${esc(cc)}" width="22" height="16" decoding="async">`;
const pair = (used, total) => {
  const tp = F.bytesParts(total);
  const div = 1024 ** ["B", "KB", "MB", "GB", "TB", "PB"].indexOf(tp.unit);
  return `${(used / div).toFixed(used / div >= 100 ? 0 : 1)} / ${tp.value} ${tp.unit}`;
};
const lvl = (p, on = true) => (on ? level(p) : "off");

/* ------------------------------------------------------------------ shell */
const shell = {
  mount(root, ctx) {
    this.ctx = ctx;
    root.innerHTML = `
      <svg class="defs" aria-hidden="true"><defs>
        <linearGradient id="neb-ring" x1="0" y1="0" x2="1" y2="1"><stop offset="0" style="stop-color:var(--c1)"/><stop offset="1" style="stop-color:var(--c2)"/></linearGradient>
      </defs></svg>
      <div class="bg" aria-hidden="true"><div class="bg-glow g1"></div><div class="bg-glow g2"></div><div class="bg-glow g3"></div><div class="bg-stars"></div><div class="bg-img" data-r="bgImg"></div></div>
      <header class="top"><div class="top-in">
        <a class="brand" href="/" data-nav><span class="orb"><i></i></span><span class="brand-t"><b data-r="site">Komari</b><small data-r="desc"></small></span></a>
        <div class="top-r">
          <span class="live" data-r="live" data-state="connecting"><i></i><span data-r="liveText">${t("connecting")}</span></span>
          <span class="clock" data-r="clock">--:--:--</span>
          <button class="ibtn" type="button" data-r="lang" title="${t("language")}">${icon("lang")}<span>${getLang() === "zh" ? "EN" : "中"}</span></button>
          <a class="ibtn" href="/admin" title="${t("admin")}" aria-label="${t("admin")}">${icon("login")}</a>
        </div>
      </div></header>
      <main class="main" data-r="main"></main>
      <footer class="foot"><span data-r="foot">${t("poweredBy")}</span><span class="foot-sep">·</span><span>Nebula</span></footer>`;
    this.r = refs(root);
    this.r.lang.addEventListener("click", () => ctx.setLang(getLang() === "zh" ? "en" : "zh"));
    const tick = () => setText(this.r.clock, F.clock());
    tick();
    setInterval(tick, 1000);
    return this.r.main;
  },
  info() {
    const { info } = this.ctx.store.state;
    const s = this.ctx.settings;
    setText(this.r.site, info?.sitename || "Komari");
    setText(this.r.desc, info?.description || "");
    this.ctx.title();
    document.documentElement.dataset.accent = String(s.accent || "Aurora").toLowerCase();
    if (s.backgroundImage) {
      this.r.bgImg.style.backgroundImage = `url("${String(s.backgroundImage).replace(/"/g, "%22")}")`;
      document.documentElement.classList.add("has-bg");
    }
  },
  update(type) {
    const st = this.ctx.store.state;
    if (type === "status" || type === "ready" || type === "conn") {
      setAttr(this.r.live, "data-state", st.conn);
      setText(this.r.liveText, st.conn === "live" ? t("live") : st.conn === "stale" ? t("reconnecting") : t("connecting"));
    }
    if (type === "version" && st.version?.version) setText(this.r.foot, `${t("poweredBy")} ${st.version.version}`);
    if (type === "private" || type === "error") this.ctx.store.state.ready || renderBlocked(this.r.main, st);
  },
};

function renderBlocked(main, st) {
  const priv = st.private;
  main.innerHTML = `<section class="blocked panel">
    <span class="orb big"><i></i></span>
    <h1>${priv ? t("privateSite") : t("stale")}</h1>
    <p>${priv ? t("privateHint") : esc(st.error?.message || "")}</p>
    ${priv ? `<a class="btn" href="/admin">${icon("login")} ${t("login")}</a>` : `<button class="btn" onclick="location.reload()">${icon("activity")} ${t("reconnecting")}</button>`}
  </section>`;
}

/* ------------------------------------------------------------------- home */
function HomeView(outlet, ctx) {
  const { store } = ctx;
  const prefs = { group: pref("neb-group", "all"), sort: pref("neb-sort", "default"), view: pref("neb-view", "") };
  const S = { group: prefs.group.get(), sort: prefs.sort.get(), view: prefs.view.get(), q: "" };
  const cards = new Map();
  let r = null;
  let chart = null;
  let built = false;
  let groupsKey = "";

  outlet.innerHTML = `<div class="home-skel">${'<div class="skel"></div>'.repeat(6)}</div>`;

  const kpi = (k, label, ic, bar) => `<article class="panel kpi k-${k}">
      <span class="label">${icon(ic)}${label}</span>
      <p><b data-r="${k}V">–</b><em data-r="${k}U"></em></p>
      ${bar ? `<div class="meter-bar"><i data-r="${k}Bar"></i></div>` : ""}
      <small data-r="${k}S"></small>
    </article>`;

  function build() {
    const showMap = isOn(ctx.settings.showMap ?? true);
    S.view = S.view || (ctx.settings.defaultView === "list" ? "list" : "grid");
    outlet.innerHTML = `
      <section class="hero ${showMap ? "" : "no-map"}">
        ${showMap ? `<article class="panel map-card">
          <header class="panel-h">
            <span class="label">${icon("globe")}${t("globe")}</span>
            <span class="map-sum"><b data-r="onlineN">0</b><span>/</span><span data-r="totalN">0</span><small>${t("nodesOnline")}</small></span>
          </header>
          <div class="map-wrap">
            <svg class="map" viewBox="0 0 ${MAP_W} ${MAP_H}" aria-hidden="true">
              <defs>
                <linearGradient id="neb-arc" x1="0" x2="1" y1="0" y2="0"><stop offset="0" style="stop-color:var(--c1);stop-opacity:.05"/><stop offset=".5" style="stop-color:var(--c2);stop-opacity:.9"/><stop offset="1" style="stop-color:var(--c3);stop-opacity:.15"/></linearGradient>
                <radialGradient id="neb-vig" cx=".5" cy=".45" r=".65"><stop offset=".55" stop-color="#fff" stop-opacity="1"/><stop offset="1" stop-color="#fff" stop-opacity=".25"/></radialGradient>
                <mask id="neb-mask"><rect width="${MAP_W}" height="${MAP_H}" fill="url(#neb-vig)"/></mask>
              </defs>
              <path class="map-dots" mask="url(#neb-mask)" d="${dotPath()}"/>
              <g class="map-arcs" data-r="arcs"></g>
            </svg>
            <div class="map-pins" data-r="pins"></div>
          </div>
          <div class="map-legend" data-r="legend"></div>
        </article>` : ""}
        <article class="panel bw">
          <header class="panel-h"><span class="label">${icon("activity")}${t("bandwidth")}</span><span class="chip">${t("lastHour")}</span></header>
          <div class="bw-nums">
            <div class="bw-n up"><small>${icon("up")}${t("upload")}</small><p><b data-r="upV">0</b><em data-r="upU">B/s</em></p></div>
            <div class="bw-n down"><small>${icon("down")}${t("download")}</small><p><b data-r="downV">0</b><em data-r="downU">B/s</em></p></div>
          </div>
          <div class="bw-chart" data-r="bwChart"></div>
          <div class="bw-foot"><span>${t("peak")}</span><b><i class="u">↑</i><span data-r="pkUp"></span></b><b><i class="d">↓</i><span data-r="pkDown"></span></b></div>
        </article>
      </section>
      <section class="kpis">
        ${kpi("cpu", t("avgCpu"), "cpu", true)}${kpi("mem", t("memory"), "memory", true)}${kpi("disk", t("disk"), "disk", true)}
        ${kpi("traffic", t("totalTraffic"), "swap")}${kpi("conns", t("connections"), "wifi")}${kpi("procs", t("processes"), "layers")}
      </section>
      <section class="toolbar">
        <div class="tabs" data-r="tabs" role="tablist"></div>
        <div class="tools">
          <label class="search">${icon("search")}<input data-r="q" type="search" placeholder="${t("search")}" autocomplete="off" spellcheck="false"><kbd>/</kbd></label>
          <label class="select">${icon("layers")}<select data-r="sort" aria-label="${t("sortBy")}">
            ${["default", "name", "cpu", "mem", "traffic", "region"].map((k) => `<option value="${k}">${t("sort" + k[0].toUpperCase() + k.slice(1))}</option>`).join("")}
          </select>${icon("chevron", "caret")}</label>
          <div class="seg" data-r="view" role="group">
            <button type="button" data-v="grid" title="${t("viewGrid")}">${icon("grid")}</button>
            <button type="button" data-v="list" title="${t("viewList")}">${icon("list")}</button>
          </div>
        </div>
      </section>
      <div class="list-head" data-r="listHead">
        <span>${t("servers")}</span><span>${t("cpu")}</span><span>${t("memory")}</span><span>${t("disk")}</span><span>${t("network")}</span><span>${t("traffic")}</span><span>${t("uptime")}</span>
      </div>
      <section class="nodes" data-r="nodes" data-view="${S.view}"></section>
      <div class="empty" data-r="empty" hidden>${icon("search")}<p>${t("noMatch")}</p></div>`;
    r = refs(outlet);
    S.sort = SORTS[S.sort] ? S.sort : "default";
    r.sort.value = S.sort;
    r.q.addEventListener("input", debounce(() => {
      S.q = r.q.value;
      apply();
    }, 80));
    r.sort.addEventListener("change", () => {
      S.sort = r.sort.value;
      prefs.sort.set(S.sort);
      apply();
    });
    r.view.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-v]");
      if (!b) return;
      S.view = b.dataset.v;
      prefs.view.set(S.view);
      syncView();
    });
    r.tabs.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-g]");
      if (!b) return;
      S.group = b.dataset.g;
      prefs.group.set(S.group);
      renderTabs(true);
      apply();
    });
    r.nodes.addEventListener("pointermove", (e) => {
      const card = e.target.closest(".node");
      if (!card) return;
      const b = card.getBoundingClientRect();
      card.style.setProperty("--mx", `${e.clientX - b.left}px`);
      card.style.setProperty("--my", `${e.clientY - b.top}px`);
    });
    document.addEventListener("keydown", onKey);
    chart = new TimeChart(r.bwChart, {
      height: "auto",
      pad: [8, 4, 20, 4],
      bytes: true,
      xTicks: 3,
      yTicks: 3,
      fillOpacity: 0.22,
      fmt: (v) => F.rate(v),
      axisFmt: () => "",
      series: [
        { key: "down", label: t("download"), color: C.down, width: 1.8 },
        { key: "up", label: t("upload"), color: C.up, width: 1.8 },
      ],
    });
    syncView();
    built = true;
  }

  function onKey(e) {
    if (e.key === "/" && document.activeElement !== r?.q && !/input|textarea|select/i.test(document.activeElement?.tagName)) {
      e.preventDefault();
      r.q.focus();
    }
    if (e.key === "Escape" && document.activeElement === r?.q) {
      r.q.value = "";
      S.q = "";
      apply();
      r.q.blur();
    }
  }

  function syncView() {
    for (const b of r.view.querySelectorAll("button")) setAttr(b, "aria-pressed", String(b.dataset.v === S.view));
    r.nodes.dataset.view = S.view;
    toggle(r.listHead, "show", S.view === "list");
  }

  function renderTabs(force) {
    const f = store.fleet;
    const groups = f.groups;
    const key = groups.join("|");
    if (!groups.length) {
      r.tabs.hidden = true;
      S.group = "all";
      return;
    }
    r.tabs.hidden = false;
    if (key !== groupsKey || force) {
      groupsKey = key;
      if (S.group !== "all" && !groups.includes(S.group)) S.group = "all";
      r.tabs.innerHTML = ["all", ...groups]
        .map((g) => `<button type="button" role="tab" data-g="${esc(g)}" aria-selected="${g === S.group}">${esc(g === "all" ? t("all") : g)}<span data-count="${esc(g)}"></span></button>`)
        .join("");
    }
    for (const span of r.tabs.querySelectorAll("[data-count]")) {
      const g = span.dataset.count;
      setText(span, String(g === "all" ? f.total : store.views.filter((v) => v.group === g).length));
    }
  }

  const gauge = (k, label) => `<div class="g g-${k}" data-r="${k}G">
      ${ring(0, { size: 66, stroke: 5.5 })}
      <div class="g-c"><b data-r="${k}V">–</b><small>%</small></div>
      <span class="g-l">${label}</span><span class="g-s" data-r="${k}S"></span>
      <div class="g-bar"><i data-r="${k}B"></i></div>
    </div>`;

  function createCard(v) {
    const a = document.createElement("a");
    a.className = "node";
    a.href = `/instance/${encodeURIComponent(v.uuid)}`;
    a.dataset.nav = "";
    a.innerHTML = `
      <header class="node-h">
        ${flag(v.cc)}
        <div class="node-t"><b data-r="name"></b><small data-r="sys"></small></div>
        <span class="status" data-r="status"><i></i><span data-r="statusT"></span></span>
      </header>
      <div class="rings">${gauge("cpu", "CPU")}${gauge("mem", t("mem"))}${gauge("disk", t("disk"))}</div>
      <div class="net">
        <div class="net-n up">${icon("up")}<b data-r="up"></b></div>
        <div class="net-n down">${icon("down")}<b data-r="down"></b></div>
        <div class="net-spark" data-r="spark"></div>
      </div>
      <div class="node-x" data-r="extra"></div>
      <footer class="node-f">
        <span title="${t("totalTraffic")}">${icon("swap")}<b data-r="traffic"></b></span>
        <span title="${t("load")}">${icon("gauge")}<b data-r="load"></b></span>
        <span title="${t("uptime")}">${icon("clock")}<b data-r="uptime"></b></span>
      </footer>`;
    const card = { el: a, r: refs(a), sparkKey: "" };
    cards.set(v.uuid, card);
    return card;
  }

  function updateCard(card, v) {
    const r = card.r;
    const on = v.online;
    toggle(card.el, "is-off", !on);
    setText(r.name, v.name);
    setText(r.sys, [v.os.name + (v.os.version ? " " + v.os.version.replace(/ LTS$/, "") : ""), v.cores ? `${v.cores}C` : "", v.memTotal ? F.bytes(v.memTotal, 1).replace(" ", "") : ""].filter(Boolean).join(" · "));
    setAttr(r.status, "data-on", on ? "1" : "0");
    setText(r.statusT, on ? t("online") : t("offline"));
    for (const [k, p, sub] of [
      ["cpu", v.cpu, v.cores ? t("coresN", { n: v.cores }) : ""],
      ["mem", v.memPct, pair(v.mem, v.memTotal)],
      ["disk", v.diskPct, pair(v.disk, v.diskTotal)],
    ]) {
      setRing(r[k + "G"].querySelector(".kr"), on ? p : 0);
      setAttr(r[k + "G"], "data-l", lvl(p, on));
      setText(r[k + "V"], on ? (p >= 10 ? p.toFixed(0) : p.toFixed(1)) : "–");
      toggle(r[k + "G"], "na", !on);
      setText(r[k + "S"], on ? sub : "");
      setStyle(r[k + "B"], "width", `${on ? Math.min(100, p) : 0}%`);
    }
    setText(r.up, on ? F.rate(v.up) : "–");
    setText(r.down, on ? F.rate(v.down) : "–");
    setText(r.traffic, `${F.bytesShort(v.totalUp)} / ${F.bytesShort(v.totalDown)}`);
    setText(r.load, on ? v.load1.toFixed(2) : "–");
    setText(r.uptime, on ? F.uptime(v.uptime, 2) : t("lastReport", { t: F.ago(v.time) }));

    const tr = store.trend(v.uuid);
    const live = store.live(v.uuid);
    const down = tr ? tr.down : live.map((x) => x.down);
    const up = tr ? tr.up : live.map((x) => x.up);
    const key = `${down.length}:${down[down.length - 1]}:${up[up.length - 1]}`;
    if (key !== card.sparkKey) {
      card.sparkKey = key;
      let hi = 0;
      for (const x of down) if (x > hi) hi = x;
      for (const x of up) if (x > hi) hi = x;
      hi = hi * 1.15 || 1;
      setHTML(r.spark, spark(down, { cls: "s-down", max: hi, h: 30 }) + spark(up, { cls: "s-up", max: hi, h: 30, area: false }));
    }

    const extra = [];
    if (isOn(ctx.settings.showPrice ?? true)) {
      if (v.billing) extra.push(`<span class="tag t-price">${icon("tag")}${esc(v.billing)}</span>`);
      if (v.expiry) extra.push(`<span class="tag t-exp" data-l="${v.expiry.level}">${icon("calendar")}${esc(v.expiry.label)}</span>`);
    }
    for (const tg of v.tags) extra.push(`<span class="tag" data-c="${tg.color || ""}">${esc(tg.text)}</span>`);
    if (v.traffic)
      extra.push(`<span class="quota" title="${t("trafficLimit")}"><span>${F.bytesShort(v.traffic.used)} / ${F.bytesShort(v.traffic.limit)}</span><i style="--p:${v.traffic.pct.toFixed(1)}%" data-l="${level(v.traffic.pct)}"></i></span>`);
    setHTML(r.extra, extra.join(""));
    toggle(r.extra, "empty", !extra.length);
  }

  function apply() {
    if (!r) return;
    const list = store.views.filter((v) => (S.group === "all" || v.group === S.group) && matches(v, S.q)).sort(SORTS[S.sort] || SORTS.default);
    const shown = new Set(list.map((v) => v.uuid));
    const order = list.map((v) => cards.get(v.uuid)?.el).filter(Boolean);
    for (const [id, c] of cards) {
      c.el.hidden = !shown.has(id);
      if (!shown.has(id)) order.push(c.el);
    }
    reorder(r.nodes, order);
    r.empty.hidden = list.length > 0;
  }

  function syncCards() {
    for (const v of store.views) if (!cards.has(v.uuid)) r.nodes.append(createCard(v).el);
    for (const [id, c] of cards)
      if (!store.view(id)) {
        c.el.remove();
        cards.delete(id);
      }
  }

  function updateHero() {
    const f = store.fleet;
    const upP = F.rateParts(f.up);
    const downP = F.rateParts(f.down);
    setText(r.upV, upP.value);
    setText(r.upU, upP.unit);
    setText(r.downV, downP.value);
    setText(r.downU, downP.unit);
    for (const [k, p, s] of [
      ["cpu", f.avgCpu, t("nOnline", { n: f.online })],
      ["mem", f.memPct, pair(f.memUsed, f.memTotal)],
      ["disk", f.diskPct, pair(f.diskUsed, f.diskTotal)],
    ]) {
      setText(r[k + "V"], p.toFixed(1));
      setText(r[k + "U"], "%");
      setStyle(r[k + "Bar"], "width", `${Math.min(100, p)}%`);
      setText(r[k + "S"], s);
    }
    const tp = F.bytesParts(f.totalUp + f.totalDown);
    setText(r.trafficV, tp.value);
    setText(r.trafficU, tp.unit);
    setText(r.trafficS, `↑ ${F.bytes(f.totalUp)} · ↓ ${F.bytes(f.totalDown)}`);
    let tcp = 0;
    let udp = 0;
    for (const v of store.views) if (v.online) (tcp += v.tcp), (udp += v.udp);
    setText(r.connsV, F.num(f.conns));
    setText(r.connsS, `TCP ${F.num(tcp)} · UDP ${F.num(udp)}`);
    setText(r.procsV, F.num(f.procs));
    setText(r.procsS, `${t("coresAll", { n: f.cores })} · ${f.online}/${f.total} ${t("online")}`);

    const fs = store.fleetSeries();
    const T = fs.t;
    const U = fs.up;
    const D = fs.down;
    chart.setData(T, { up: U, down: D });
    setText(r.pkUp, F.rate(Math.max(0, ...U.filter((x) => x != null))));
    setText(r.pkDown, F.rate(Math.max(0, ...D.filter((x) => x != null))));

    if (r.pins) {
      setText(r.onlineN, String(f.online));
      setText(r.totalN, String(f.total));
      const pins = regionPins(store.views).sort((a, b) => b.total - a.total);
      setHTML(
        r.pins,
        pins
          .map((p) => {
            const st = p.online === 0 ? "off" : p.online < p.total ? "warn" : "ok";
            const fx = p.x / MAP_W > 0.62 ? " flip-x" : "";
            const fy = p.y / MAP_H > 0.62 ? " flip-y" : "";
            return `<div class="pin${fx}${fy}" data-s="${st}" style="left:${((p.x / MAP_W) * 100).toFixed(2)}%;top:${((p.y / MAP_H) * 100).toFixed(2)}%">
              <i class="pin-pulse"></i><i class="pin-dot"></i>${p.total > 1 ? `<span class="pin-n">${p.total}</span>` : ""}
              <span class="pin-tip">${flag(p.cc)}<b>${esc(p.country)}</b><small>${p.online}/${p.total} ${t("online")}</small><em>${p.names.map(esc).join(" · ")}</em></span>
            </div>`;
          })
          .join(""),
      );
      const hub = pins[0];
      setHTML(r.arcs, hub ? pins.slice(1).map((p, i) => `<path class="arc" style="animation-delay:${(i * 0.37).toFixed(2)}s" d="${arc(hub, p, 0.3)}"/>`).join("") : "");
      setHTML(
        r.legend,
        pins
          .map((p) => `<span class="lg" data-s="${p.online === 0 ? "off" : "ok"}">${flag(p.cc)}<span>${esc(p.country)}</span><b>${p.total}</b></span>`)
          .join(""),
      );
    }
  }

  function update(type) {
    if (!store.state.ready) return;
    if (!built) build();
    if (type === "ready" || type === "nodes" || cards.size !== store.views.length) {
      syncCards();
      renderTabs();
    }
    for (const v of store.views) {
      const c = cards.get(v.uuid);
      if (c) updateCard(c, v);
    }
    updateHero();
    apply();
    document.documentElement.dataset.ready = "1";
  }

  return {
    update,
    destroy() {
      document.removeEventListener("keydown", onKey);
      chart?.destroy();
    },
  };
}

/* --------------------------------------------------------------- instance */
function InstanceView(outlet, ctx, uuid) {
  const { store } = ctx;
  let built = false;
  let missing = false;
  let r = null;
  let series = null;
  const charts = {};
  let pingChart = null;
  outlet.innerHTML = `<div class="home-skel detail-skel">${'<div class="skel"></div>'.repeat(4)}</div>`;

  const big = (k, label, ic) => `<article class="panel bg-g g-${k}" data-r="${k}G">
      <header class="panel-h"><span class="label">${icon(ic)}${label}</span><span class="chip" data-r="${k}Chip"></span></header>
      <div class="bg-g-in">
        ${ring(0, { size: 112, stroke: 9 })}
        <div class="g-c"><b data-r="${k}V">–</b><small>%</small></div>
      </div>
      <div class="bg-g-s" data-r="${k}S"></div>
    </article>`;

  const card = (k, title, ic) => `<article class="chart-card" data-k="${k}">
      <header><span class="label">${icon(ic)}${title}</span><span class="now" data-r="${k}Now"></span></header>
      <div class="chart" data-r="${k}Chart"></div>
      <div class="legend" data-r="${k}Legend"></div>
    </article>`;

  function build(v) {
    const ranges = availableRanges(store.state.info);
    outlet.innerHTML = `
      <div class="detail">
        <aside class="side"><div class="side-in panel"><div class="side-h">${icon("server")}${t("serverList")}</div><nav data-r="side"></nav></div></aside>
        <div class="d-main">
          <a class="back" href="/" data-nav>${icon("left")}${t("back")}</a>
          <section class="panel d-head">
            <div class="d-id">
              <img class="d-flag" src="${flagSrc(v.cc)}" alt="${esc(v.cc)}" width="56" height="42">
              <div class="d-title">
                <h1 data-r="name"></h1>
                <p data-r="sub"></p>
              </div>
            </div>
            <div class="d-state">
              <span class="status lg" data-r="status"><i></i><span data-r="statusT"></span></span>
              <div class="d-up"><small>${t("uptime")}</small><b data-r="uptime"></b></div>
            </div>
          </section>
          <section class="specs" data-r="specs"></section>
          <section class="bigs">
            ${big("cpu", "CPU", "cpu")}${big("mem", t("memory"), "memory")}${big("disk", t("disk"), "disk")}
            <article class="panel bg-net">
              <header class="panel-h"><span class="label">${icon("activity")}${t("network")}</span><span class="chip" data-r="connChip"></span></header>
              <div class="bn"><small>${icon("up")}${t("upload")}</small><p><b data-r="upV"></b><em data-r="upU"></em></p><span data-r="upT"></span></div>
              <div class="bn down"><small>${icon("down")}${t("download")}</small><p><b data-r="downV"></b><em data-r="downU"></em></p><span data-r="downT"></span></div>
              <div class="bn-foot"><span>${t("load")} <b data-r="load"></b></span><span>${t("processes")} <b data-r="proc"></b></span></div>
            </article>
          </section>
          <section class="panel charts-panel">
            <header class="charts-h">
              <h2>${t("history")}</h2>
              <div class="seg ranges" data-r="ranges" role="group">${ranges.map((x) => `<button type="button" data-k="${x.key}">${t(x.label)}</button>`).join("")}</div>
            </header>
            <div class="charts" data-r="charts">
              ${card("cpu", "CPU", "cpu")}${card("mem", t("memory"), "memory")}${card("net", t("network"), "activity")}${card("disk", t("disk"), "disk")}${card("conn", t("connections"), "wifi")}${card("load", t("load"), "gauge")}
            </div>
          </section>
          <section class="panel ping-panel">
            <header class="charts-h"><h2>${icon("zap")}${t("pingTasks")}</h2><span class="chip" data-r="pingRange"></span></header>
            <div class="ping-stats" data-r="pingStats"></div>
            <div class="chart ping-chart" data-r="pingChart"></div>
          </section>
        </div>
      </div>`;
    r = refs(outlet);

    const mk = (k, opt) => (charts[k] = new TimeChart(r[k + "Chart"], { height: 168, pad: [10, 8, 22, 46], ...opt }));
    mk("cpu", { yMax: 100, fmt: (x) => F.pct(x), axisFmt: (x) => `${x}%`, series: [{ key: "cpu", label: "CPU", color: C.cpu }] });
    mk("mem", {
      bytes: true,
      fmt: (x) => F.bytes(x),
      axisFmt: (x) => F.bytesAxis(x),
      series: [
        { key: "mem", label: t("memory"), color: C.mem },
        ...(v.swapTotal ? [{ key: "swap", label: t("swap"), color: C.swap, area: false, dash: "4 3" }] : []),
      ],
    });
    mk("net", {
      bytes: true,
      fmt: (x) => F.rate(x),
      axisFmt: (x) => F.bytesAxis(x),
      series: [
        { key: "down", label: t("download"), color: C.down },
        { key: "up", label: t("upload"), color: C.up },
      ],
    });
    mk("disk", { bytes: true, fmt: (x) => F.bytes(x), axisFmt: (x) => F.bytesAxis(x), series: [{ key: "disk", label: t("disk"), color: C.disk }] });
    mk("conn", {
      fmt: (x) => F.num(x),
      axisFmt: (x) => F.num(x),
      series: [
        { key: "tcp", label: "TCP", color: C.tcp },
        { key: "udp", label: "UDP", color: C.udp, area: false },
      ],
    });
    mk("load", { fmt: (x) => x.toFixed(2), axisFmt: (x) => (x >= 10 ? x.toFixed(0) : x.toFixed(1)), series: [{ key: "load", label: t("load"), color: C.load }] });
    for (const [k, c] of Object.entries(charts))
      setHTML(r[k + "Legend"], c.o.series.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.label)}</span>`).join(""));
    pingChart = new TimeChart(r.pingChart, { height: 220, pad: [10, 8, 22, 46], area: false, fmt: (x) => F.ms(x), axisFmt: (x) => `${Math.round(x)}`, series: [] });

    r.ranges.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-k]");
      if (b) series.setRange(b.dataset.k);
    });
    series = createSeries(ctx, uuid, onSeries);
    built = true;
  }

  function onSeries(type) {
    const S = series.state;
    for (const b of r.ranges.querySelectorAll("button")) setAttr(b, "aria-pressed", String(b.dataset.k === S.range));
    toggle(r.charts, "loading", S.loading);
    if (type === "data" || type === "range") {
      const d = { cpu: S.cpu, mem: S.mem, swap: S.swap, down: S.down, up: S.up, disk: S.disk, tcp: S.tcp, udp: S.udp, load: S.load };
      for (const c of Object.values(charts)) c.setData(S.t, d);
    }
    if (type === "ping" && S.ping) {
      const P = S.ping;
      setText(r.pingRange, S.range === "live" ? t("range1h") : t(availableRanges(store.state.info).find((x) => x.key === S.range)?.label || "range1h"));
      pingChart.setSeries(P.tasks.map((x) => ({ key: x.key, label: x.name, color: x.color, width: 1.5 })));
      pingChart.setData(P.t, Object.fromEntries(P.tasks.map((x) => [x.key, x.values])));
      setHTML(
        r.pingStats,
        P.tasks.length
          ? P.tasks
              .map(
                (x) => `<div class="ps" style="--pc:${x.color}">
                  <span class="ps-n"><i></i>${esc(x.name)}</span>
                  <b>${x.avg == null ? "–" : Math.round(x.avg)}<small>ms</small></b>
                  <span class="ps-m">P50 ${x.p50 == null ? "–" : Math.round(x.p50)} · P99 ${x.p99 == null ? "–" : Math.round(x.p99)}</span>
                  <span class="ps-l" data-l="${(x.loss || 0) > 2 ? "crit" : (x.loss || 0) > 0.5 ? "warn" : "ok"}">${t("loss")} ${(x.loss ?? 0).toFixed(1)}%</span>
                </div>`,
              )
              .join("")
          : `<p class="muted">${t("noPing")}</p>`,
      );
      toggle(r.pingChart, "hide", !P.tasks.length);
    }
  }

  function patch(v) {
    const on = v.online;
    setText(r.name, v.name);
    setHTML(r.sub, `${esc(v.country)}<i>·</i><img src="${v.os.logo}" alt="" width="16" height="16">${esc(v.os.name)} ${esc(v.os.version)}<i>·</i>${esc(v.arch)}<i>·</i>${esc(v.virt)}`);
    setAttr(r.status, "data-on", on ? "1" : "0");
    setText(r.statusT, on ? t("online") : t("offline"));
    setText(r.uptime, on ? F.uptime(v.uptime, 3) : F.ago(v.time));
    ctx.title(v.name);

    const specs = [
      ["cpu", t("cpuModel"), v.cpuShort || v.cpuName || "–", v.cores ? t("coresN", { n: v.cores }) : ""],
      ["memory", t("totalMemory"), F.bytes(v.memTotal), v.swapTotal ? `${t("swap")} ${F.bytes(v.swapTotal)}` : ""],
      ["disk", t("totalDisk"), F.bytes(v.diskTotal), ""],
      ["terminal", t("kernel"), v.kernel || "–", ""],
    ];
    if (v.gpuName) specs.push(["box", t("gpu"), v.gpuName, ""]);
    if (isOn(ctx.settings.showPrice ?? true)) {
      if (v.billing && v.expiry) specs.push(["tag", t("price"), v.billing, v.expiry.label]);
      else if (v.billing) specs.push(["tag", t("price"), v.billing, ""]);
      else if (v.expiry) specs.push(["calendar", t("expiry"), v.expiry.label, ""]);
    }
    if (v.traffic) specs.push(["swap", t("trafficLimit"), `${F.bytes(v.traffic.used)} / ${F.bytes(v.traffic.limit)}`, F.pct(v.traffic.pct)]);
    setHTML(r.specs, specs.map(([ic, k, val, extra]) => `<div class="spec">${icon(ic)}<div><small>${esc(k)}</small><b title="${esc(val)}">${esc(val)}</b>${extra ? `<em>${esc(extra)}</em>` : ""}</div></div>`).join(""));

    for (const [k, p, s, chip] of [
      ["cpu", v.cpu, `${t("load")} ${v.load1.toFixed(2)} · ${v.load5.toFixed(2)} · ${v.load15.toFixed(2)}`, v.cores ? t("coresN", { n: v.cores }) : ""],
      ["mem", v.memPct, `${pair(v.mem, v.memTotal)}${v.swapTotal ? ` · ${t("swap")} ${F.pct(v.swapPct, 0)}` : ""}`, F.bytes(v.memTotal, 1)],
      ["disk", v.diskPct, pair(v.disk, v.diskTotal), F.bytes(v.diskTotal, 0)],
    ]) {
      setRing(r[k + "G"].querySelector(".kr"), on ? p : 0);
      setAttr(r[k + "G"], "data-l", lvl(p, on));
      setText(r[k + "V"], on ? p.toFixed(1) : "–");
      setText(r[k + "S"], on ? s : t("offline"));
      setText(r[k + "Chip"], chip);
    }
    const upP = F.rateParts(v.up);
    const downP = F.rateParts(v.down);
    setText(r.upV, upP.value);
    setText(r.upU, upP.unit);
    setText(r.downV, downP.value);
    setText(r.downU, downP.unit);
    setText(r.upT, `${t("total")} ${F.bytes(v.totalUp)}`);
    setText(r.downT, `${t("total")} ${F.bytes(v.totalDown)}`);
    setText(r.connChip, `TCP ${F.num(v.tcp)} · UDP ${F.num(v.udp)}`);
    setText(r.load, v.load1.toFixed(2));
    setText(r.proc, F.num(v.proc));
    setText(r.cpuNow, on ? F.pct(v.cpu) : "");
    setText(r.memNow, on ? F.bytes(v.mem) : "");
    setText(r.netNow, on ? `↑ ${F.rate(v.up)}  ↓ ${F.rate(v.down)}` : "");
    setText(r.diskNow, on ? F.bytes(v.disk) : "");
    setText(r.connNow, on ? F.num(v.tcp + v.udp) : "");
    setText(r.loadNow, on ? v.load1.toFixed(2) : "");

    setHTML(
      r.side,
      store.views
        .slice()
        .sort(SORTS.default)
        .map(
          (x) => `<a href="/instance/${encodeURIComponent(x.uuid)}" data-nav class="side-i${x.uuid === uuid ? " on" : ""}${x.online ? "" : " off"}">
            ${flag(x.cc)}<span>${esc(x.name)}</span><em>${x.online ? Math.round(x.cpu) + "%" : "—"}</em><i></i></a>`,
        )
        .join(""),
    );
  }

  function update() {
    if (!store.state.ready) return;
    const v = store.view(uuid);
    if (!v) {
      if (missing) return;
      missing = true;
      if (built) {
        series?.destroy();
        for (const c of Object.values(charts)) c.destroy();
        pingChart?.destroy();
        built = false;
      }
      outlet.innerHTML = `<section class="blocked panel"><span class="orb big"><i></i></span><h1>${t("nodeNotFound")}</h1><p>${esc(uuid)}</p><a class="btn" href="/" data-nav>${icon("left")}${t("goHome")}</a></section>`;
      document.documentElement.dataset.ready = "1";
      return;
    }
    missing = false;
    if (!built) build(v);
    patch(v);
    document.documentElement.dataset.ready = "1";
  }

  return {
    update,
    destroy() {
      series?.destroy();
      for (const c of Object.values(charts)) c.destroy();
      pingChart?.destroy();
    },
  };
}

startApp({
  shell,
  defaults: { accent: "Aurora", showMap: true, defaultView: "grid", showPrice: true, backgroundImage: "" },
  routes: [
    { name: "instance", path: /^\/instance\/([^/]+)\/?$/, view: InstanceView },
    { name: "home", path: /^\/?$/, view: HomeView, fallback: true },
  ],
});
