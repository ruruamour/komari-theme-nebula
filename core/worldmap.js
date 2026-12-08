// Dot-matrix world map (equirectangular, hex-offset grid) with region pins.
import { MAP } from "./geo-data.js";
import { countryLatLng } from "./meta.js";

export const MAP_W = 1000;
const LAT_SPAN = (MAP.rows - 1) * MAP.step;
export const MAP_H = Math.round((MAP_W * (LAT_SPAN + MAP.step)) / 360);

let cache = null;

/** One <path> made of zero-length segments; with round caps every segment renders as a dot. */
export function dotPath() {
  if (cache) return cache;
  const bits = Uint8Array.from(atob(MAP.bits), (c) => c.charCodeAt(0));
  const sx = MAP_W / MAP.cols;
  const sy = MAP_H / MAP.rows;
  let d = "";
  for (let r = 0; r < MAP.rows; r++) {
    const off = r % 2 ? sx / 2 : 0;
    for (let c = 0; c < MAP.cols; c++) {
      const i = r * MAP.cols + c;
      if ((bits[i >> 3] >> (i & 7)) & 1) d += `M${(c * sx + sx / 2 + off).toFixed(1)} ${(r * sy + sy / 2).toFixed(1)}h0`;
    }
  }
  cache = d;
  return d;
}

export function project(lat, lng) {
  const x = ((lng + 180) / 360) * MAP_W;
  const y = ((MAP.latTop + MAP.step / 2 - lat) / (LAT_SPAN + MAP.step)) * MAP_H;
  return [x, y];
}

/** Groups views by region → [{ cc, x, y, total, online, names }] for regions with known coordinates. */
export function regionPins(views) {
  const by = new Map();
  for (const v of views) {
    const ll = countryLatLng(v.cc);
    if (!ll) continue;
    let p = by.get(v.cc);
    if (!p) {
      const [x, y] = project(ll[0], ll[1]);
      by.set(v.cc, (p = { cc: v.cc, country: v.country, x, y, total: 0, online: 0, names: [] }));
    }
    p.total++;
    if (v.online) p.online++;
    p.names.push(v.name);
  }
  return [...by.values()];
}

/** Great-circle-ish arc between two map points as a quadratic curve path. */
export function arc(a, b, lift = 0.25) {
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dist = Math.hypot(dx, dy);
  const cx = mx;
  const cy = my - dist * lift;
  return `M${a.x.toFixed(1)} ${a.y.toFixed(1)}Q${cx.toFixed(1)} ${cy.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
}
