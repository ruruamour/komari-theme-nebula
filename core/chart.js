// Dependency-free SVG charts. Every visual property is a CSS class or CSS colour,
// so each theme fully restyles them: .kc .kc-grid .kc-ylabel .kc-xlabel .kc-line
// .kc-area .kc-cross .kc-dot .kc-tip .kc-tip-time .kc-tip-row
import { timeLabel } from "./format.js";

const NS = "http://www.w3.org/2000/svg";
let uid = 0;
const r1 = (v) => Math.round(v * 10) / 10;

export function niceStep(range, ticks) {
  const raw = range / Math.max(1, ticks);
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  const norm = raw / mag;
  const step = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  return step * mag;
}

/** Nice axis maximum + step. With `bytes`, steps are nice in the displayed unit (KB/MB/GB). */
export function niceScale(max, ticks = 4, bytes = false) {
  if (!(max > 0)) return { max: bytes ? 1024 : 1, step: (bytes ? 1024 : 1) / ticks };
  let div = 1;
  if (bytes) while (max / div >= 1000) div *= 1024;
  const step = niceStep(max / div, ticks) * div;
  return { max: Math.ceil(max / step - 1e-9) * step, step };
}

function runs(xs, ys) {
  const out = [];
  let cur = null;
  for (let i = 0; i < xs.length; i++) {
    const y = ys[i];
    if (y == null || !Number.isFinite(y)) {
      cur = null;
      continue;
    }
    if (!cur) out.push((cur = []));
    cur.push([xs[i], y]);
  }
  return out;
}

/** Monotone cubic (Fritsch–Carlson) path through points — never overshoots. */
export function curve(pts, smooth = true) {
  const n = pts.length;
  if (!n) return "";
  if (n === 1) return `M${r1(pts[0][0])},${r1(pts[0][1])}h0.01`;
  if (!smooth || n === 2) return "M" + pts.map((p) => `${r1(p[0])},${r1(p[1])}`).join("L");
  const dx = [];
  const m = [];
  for (let i = 0; i < n - 1; i++) {
    dx[i] = pts[i + 1][0] - pts[i][0] || 1e-6;
    m[i] = (pts[i + 1][1] - pts[i][1]) / dx[i];
  }
  const tg = [m[0]];
  for (let i = 1; i < n - 1; i++) {
    if (m[i - 1] * m[i] <= 0) tg[i] = 0;
    else tg[i] = (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / m[i - 1] + (dx[i] + 2 * dx[i - 1]) / m[i]);
  }
  tg[n - 1] = m[n - 2];
  let d = `M${r1(pts[0][0])},${r1(pts[0][1])}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    const h = dx[i] / 3;
    d += `C${r1(x0 + h)},${r1(y0 + h * tg[i])} ${r1(x1 - h)},${r1(y1 - h * tg[i + 1])} ${r1(x1)},${r1(y1)}`;
  }
  return d;
}

function areaOf(pts, base, smooth) {
  if (pts.length < 2) return "";
  return `${curve(pts, smooth)}L${r1(pts[pts.length - 1][0])},${r1(base)}L${r1(pts[0][0])},${r1(base)}Z`;
}

/**
 * Interactive time-series chart.
 * series: [{ key, label, color, area?, width?, dash?, fmt? }]
 * options: height, pad [t,r,b,l], yMin, yMax, yTicks, xTicks, smooth, area, bytes, fmt, axisFmt, timeFmt, emptyText
 */
export class TimeChart {
  constructor(host, options = {}) {
    this.o = {
      height: 180,
      pad: [12, 12, 24, 44],
      yMin: 0,
      yMax: null,
      yTicks: 4,
      xTicks: 4,
      smooth: true,
      area: true,
      bytes: false,
      fillOpacity: 0.28,
      fmt: (v) => String(Math.round(v * 10) / 10),
      axisFmt: null,
      timeFmt: null,
      emptyText: "",
      series: [],
      ...options,
    };
    this.id = `kc${++uid}`;
    this.host = host;
    this.hidden = new Set();
    this.t = [];
    this.d = {};
    this.hoverIndex = null;
    this._raf = 0;
    this._lastW = 0;
    this._lastH = 0;
    host.classList.add("kc");
    this.svg = document.createElementNS(NS, "svg");
    this.svg.setAttribute("class", "kc-svg");
    this.tip = document.createElement("div");
    this.tip.className = "kc-tip";
    this.tip.hidden = true;
    host.append(this.svg, this.tip);
    this.ro = new ResizeObserver(() => {
      const w = Math.round(this.host.clientWidth);
      const h = this.o.height === "auto" ? Math.max(60, Math.round(this.host.clientHeight)) : this.o.height;
      if (!w || (w === this._lastW && h === this._lastH)) return;
      if (this._raf) cancelAnimationFrame(this._raf);
      this._raf = requestAnimationFrame(() => {
        this._raf = 0;
        this.render();
      });
    });
    this.ro.observe(host);
    this.svg.addEventListener("pointermove", (e) => this.onMove(e));
    this.svg.addEventListener("pointerdown", (e) => this.onMove(e));
    this.svg.addEventListener("pointerleave", () => this.onLeave());
    this.svg.addEventListener("pointercancel", () => this.onLeave());
  }

  setSeries(series) {
    this.o.series = series;
    this.render();
  }

  setOptions(o) {
    Object.assign(this.o, o);
    this.render();
  }

  setData(t, d) {
    this.t = t || [];
    this.d = d || {};
    this.render();
  }

  toggle(key) {
    if (this.hidden.has(key)) this.hidden.delete(key);
    else this.hidden.add(key);
    this.render();
    return !this.hidden.has(key);
  }

  destroy() {
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = 0;
    this.ro.disconnect();
    this.svg.remove();
    this.tip.remove();
  }

  render() {
    const o = this.o;
    const W = Math.round(this.host.clientWidth);
    const H = o.height === "auto" ? Math.max(60, Math.round(this.host.clientHeight)) : o.height;
    if (!W) return;
    this._lastW = W;
    this._lastH = H;
    const [pt, pr, pb, pl] = o.pad;
    const svg = this.svg;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.setAttribute("width", W);
    svg.setAttribute("height", H);

    const t = this.t;
    const n = t.length;
    const series = o.series.filter((s) => !this.hidden.has(s.key));
    const t0 = o.xMin ?? t[0] ?? Date.now() - 3600e3;
    const t1 = o.xMax ?? t[n - 1] ?? Date.now();
    let max = 0;
    for (const s of series) for (const v of this.d[s.key] || []) if (v != null && v > max) max = v;
    const scale = o.yMax != null ? { max: o.yMax, step: niceStep(o.yMax - o.yMin, o.yTicks) } : niceScale(max, o.yTicks, o.bytes);
    const yMin = o.yMin;
    const yMax = Math.max(scale.max, yMin + 1e-9);
    const x = (v) => pl + ((v - t0) / (t1 - t0 || 1)) * (W - pl - pr);
    const y = (v) => pt + (1 - (v - yMin) / (yMax - yMin)) * (H - pt - pb);
    this.geom = { x, y, pt, pb, pl, pr, W, H, t0, t1, yMax };

    const axisFmt = o.axisFmt || o.fmt;
    const timeFmt = o.timeFmt || ((v) => timeLabel(v, t1 - t0));
    let s = "<defs>";
    series.forEach((se, i) => {
      s += `<linearGradient id="${this.id}g${i}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:${se.color};stop-opacity:${se.fillOpacity ?? o.fillOpacity}"/><stop offset="1" style="stop-color:${se.color};stop-opacity:0"/></linearGradient>`;
    });
    s += `<clipPath id="${this.id}c"><rect x="${pl}" y="${pt - 2}" width="${W - pl - pr}" height="${H - pt - pb + 4}"/></clipPath></defs>`;

    s += `<g class="kc-axes">`;
    const step = scale.step || (yMax - yMin) / o.yTicks;
    for (let v = yMin, k = 0; v <= yMax + step * 1e-6 && k < 20; v += step, k++) {
      const yy = r1(y(v));
      if (!n && k > 0) break; // no data: only draw the baseline
      s += `<line class="kc-grid${k === 0 ? " kc-base" : ""}" x1="${pl}" x2="${W - pr}" y1="${yy}" y2="${yy}"/>`;
      if (pl > 8 && n) s += `<text class="kc-ylabel" x="${pl - 8}" y="${yy}" text-anchor="end" dominant-baseline="middle">${axisFmt(Math.round(v * 1e6) / 1e6)}</text>`;
    }
    if (pb > 8 && n > 1) {
      // fit as many labels as the plot width allows (labels are ~6.4px per char)
      const lw = String(timeFmt(t0)).length * 6.6 + 18;
      const ticks = Math.max(1, Math.min(o.xTicks, Math.floor((W - pl - pr) / (lw * 1.25))));
      for (let i = 0; i <= ticks; i++) {
        const tv = t0 + ((t1 - t0) * i) / ticks;
        const anchor = i === 0 ? "start" : i === ticks ? "end" : "middle";
        s += `<text class="kc-xlabel" x="${r1(x(tv))}" y="${H - 6}" text-anchor="${anchor}">${timeFmt(tv)}</text>`;
      }
    }
    s += `</g><g class="kc-plot" clip-path="url(#${this.id}c)">`;
    const xs = t.map(x);
    const base = y(yMin);
    series.forEach((se, i) => {
      const ys = (this.d[se.key] || []).map((v) => (v == null ? null : y(Math.min(v, yMax))));
      const segs = runs(xs, ys);
      if (se.area ?? o.area) for (const seg of segs) s += `<path class="kc-area" d="${areaOf(seg, base, o.smooth)}" style="fill:url(#${this.id}g${i})"/>`;
      const d = segs.map((seg) => curve(seg, o.smooth)).join("");
      s += `<path class="kc-line kc-${se.key}" d="${d}" style="stroke:${se.color};stroke-width:${se.width ?? 1.6}${se.dash ? `;stroke-dasharray:${se.dash}` : ""}"/>`;
    });
    s += `</g>`;
    if (!n && o.emptyText) s += `<text class="kc-empty" x="${W / 2}" y="${(H - pb + pt) / 2}" text-anchor="middle">${o.emptyText}</text>`;
    s += `<g class="kc-hover" style="display:none"><line class="kc-cross" y1="${pt}" y2="${H - pb}"/>`;
    series.forEach((se) => (s += `<circle class="kc-dot" r="3.5" style="fill:${se.color}"/>`));
    s += `</g>`;
    svg.innerHTML = s;
    this.hoverG = svg.querySelector(".kc-hover");
    this.visible = series;
    if (this.hoverIndex != null) this.showTip(this.hoverIndex);
  }

  onMove(e) {
    const n = this.t.length;
    if (!n || !this.geom) return;
    const rect = this.svg.getBoundingClientRect();
    const { t0, t1, pl, pr, W } = this.geom;
    if (!rect.width || W - pl - pr <= 0) return;
    const px = ((e.clientX - rect.left) / rect.width) * W;
    const tv = t0 + ((px - pl) / (W - pl - pr)) * (t1 - t0);
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.t[mid] < tv) lo = mid;
      else hi = mid;
    }
    const i = Math.abs(this.t[lo] - tv) <= Math.abs(this.t[hi] - tv) ? lo : hi;
    this.hoverIndex = i;
    this.showTip(i);
  }

  onLeave() {
    this.hoverIndex = null;
    if (this.hoverG) this.hoverG.style.display = "none";
    this.tip.hidden = true;
  }

  showTip(i) {
    const g = this.geom;
    if (!g || !this.hoverG || i >= this.t.length) return;
    const tv = this.t[i];
    const cx = g.x(tv);
    this.hoverG.style.display = "";
    const cross = this.hoverG.querySelector(".kc-cross");
    cross.setAttribute("x1", cx);
    cross.setAttribute("x2", cx);
    const dots = this.hoverG.querySelectorAll(".kc-dot");
    let rows = "";
    this.visible.forEach((se, k) => {
      const v = this.d[se.key]?.[i];
      const dot = dots[k];
      if (v == null) {
        dot.style.display = "none";
      } else {
        dot.style.display = "";
        dot.setAttribute("cx", cx);
        dot.setAttribute("cy", g.y(Math.min(v, g.yMax)));
      }
      const fmt = se.fmt || this.o.fmt;
      rows += `<div class="kc-tip-row"><i style="background:${se.color}"></i><span>${se.label}</span><b>${v == null ? "–" : fmt(v)}</b></div>`;
    });
    const d = new Date(tv);
    const pad = (x) => String(x).padStart(2, "0");
    const when = `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    this.tip.innerHTML = `<div class="kc-tip-time">${when}</div>${rows}`;
    this.tip.hidden = false;
    const hostW = this.host.clientWidth;
    const scaleX = hostW / g.W;
    const tw = this.tip.offsetWidth;
    let left = cx * scaleX + 14;
    if (left + tw > hostW - 4) left = cx * scaleX - tw - 14;
    this.tip.style.left = `${Math.max(4, left)}px`;
    this.tip.style.top = `${g.pt}px`;
  }
}

/** Static sparkline SVG string. Stretches to its box (vector-effect keeps strokes crisp). */
export function spark(values, opts = {}) {
  const { w = 120, h = 32, min = 0, max = null, smooth = true, area = true, cls = "", fill = "", pad = 2 } = opts;
  const vals = values || [];
  const n = vals.length;
  let hi = max;
  if (hi == null) {
    hi = 0;
    for (const v of vals) if (v != null && v > hi) hi = v;
    hi = hi * 1.15 || 1;
  }
  const xs = vals.map((_, i) => (n > 1 ? (i / (n - 1)) * w : w / 2));
  const ys = vals.map((v) => (v == null ? null : pad + (1 - (Math.min(v, hi) - min) / (hi - min || 1)) * (h - pad * 2)));
  const segs = runs(xs, ys);
  let out = `<svg class="ks ${cls}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">`;
  if (area) for (const seg of segs) out += `<path class="ks-area" d="${areaOf(seg, h, smooth)}"${fill ? ` style="fill:${fill}"` : ""}/>`;
  out += `<path class="ks-line" vector-effect="non-scaling-stroke" d="${segs.map((s) => curve(s, smooth)).join("")}"/>`;
  return out + "</svg>";
}

/** Bar sparkline (one rect per value) — useful for latency/loss strips. */
export function bars(values, opts = {}) {
  const { w = 120, h = 24, max = null, gap = 1, cls = "" } = opts;
  const vals = values || [];
  const n = vals.length || 1;
  let hi = max;
  if (hi == null) {
    hi = 0;
    for (const v of vals) if (v != null && v > hi) hi = v;
    hi = hi || 1;
  }
  const bw = w / n;
  let out = `<svg class="kb ${cls}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">`;
  vals.forEach((v, i) => {
    if (v == null) {
      out += `<rect class="kb-miss" x="${r1(i * bw)}" y="0" width="${r1(Math.max(0.5, bw - gap))}" height="${h}"/>`;
      return;
    }
    const bh = Math.max(1, (Math.min(v, hi) / hi) * h);
    out += `<rect class="kb-bar" x="${r1(i * bw)}" y="${r1(h - bh)}" width="${r1(Math.max(0.5, bw - gap))}" height="${r1(bh)}"/>`;
  });
  return out + "</svg>";
}

/** Ring gauge SVG string; update later with setRing(). */
export function ring(pct, opts = {}) {
  const { size = 56, stroke = 5, cls = "", cap = "round" } = opts;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(100, pct || 0)) / 100;
  return `<svg class="kr ${cls}" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true"><circle class="kr-track" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke-width="${stroke}"/><circle class="kr-value" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke-width="${stroke}" stroke-linecap="${cap}" stroke-dasharray="${r1(c)} ${r1(c)}" stroke-dashoffset="${r1(c * (1 - p))}" transform="rotate(-90 ${size / 2} ${size / 2})"/></svg>`;
}

export function setRing(svg, pct) {
  const v = svg?.querySelector(".kr-value");
  if (!v) return;
  const r = Number(v.getAttribute("r"));
  const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(100, pct || 0)) / 100;
  const off = String(r1(c * (1 - p)));
  if (v.style.strokeDashoffset !== off) v.style.strokeDashoffset = off;
}
