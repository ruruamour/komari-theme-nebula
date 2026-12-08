// Number / byte / time formatting. All functions are pure and locale-light.
import { t, getLang } from "./i18n.js";

const UNITS = ["B", "KB", "MB", "GB", "TB", "PB"];

/** Splits a byte count into { value, unit } (binary multiples, labelled KB/MB/GB like Komari). */
export function bytesParts(n, digits) {
  let v = Math.max(0, Number(n) || 0);
  let i = 0;
  while (v >= 1024 && i < UNITS.length - 1) {
    v /= 1024;
    i++;
  }
  const d = digits ?? (v >= 100 || i === 0 ? 0 : v >= 10 ? 1 : 2);
  return { value: v.toFixed(d), unit: UNITS[i] };
}

export function bytes(n, digits) {
  const p = bytesParts(n, digits);
  return `${p.value} ${p.unit}`;
}

export function rateParts(n, digits) {
  const p = bytesParts(n, digits);
  return { value: p.value, unit: p.unit + "/s" };
}

export const rate = (n, digits) => {
  const p = rateParts(n, digits);
  return `${p.value} ${p.unit}`;
};

/** Compact rate without the space, e.g. "1.2M/s" — for dense tables. */
export function rateShort(n) {
  const p = bytesParts(n, undefined);
  return `${p.value}${p.unit === "B" ? "B" : p.unit[0]}/s`;
}

/** Compact axis label: 0, 512M, 1.5G, 2G — no trailing zeros. */
export function bytesAxis(n) {
  if (!n) return "0";
  const p = bytesParts(n);
  const v = parseFloat(p.value);
  return `${+v.toFixed(v >= 10 ? 0 : 1)}${p.unit === "B" ? "B" : p.unit[0]}`;
}

export function bytesShort(n) {
  const p = bytesParts(n, undefined);
  return `${p.value}${p.unit === "B" ? "B" : p.unit[0]}`;
}

export function pct(n, digits = 1) {
  const v = Number(n);
  if (!Number.isFinite(v)) return "–";
  return `${v.toFixed(digits)}%`;
}

export const clampPct = (v) => Math.max(0, Math.min(100, Number(v) || 0));

export function num(n, digits = 0) {
  const v = Number(n);
  if (!Number.isFinite(v)) return "–";
  return v.toLocaleString(getLang() === "zh" ? "zh-CN" : "en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

/** Uptime as the most significant units: "12天 4时" / "12d 4h". */
export function uptime(seconds, parts = 2) {
  return uptimeParts(seconds, parts)
    .map((p) => p.value + p.unit)
    .join(" ");
}

/** Uptime split for typographic layouts: [{ value: "12", unit: "天" }, ...]. */
export function uptimeParts(seconds, parts = 2) {
  let s = Math.max(0, Math.floor(Number(seconds) || 0));
  const units = [
    [86400, t("d")],
    [3600, t("h")],
    [60, t("m")],
    [1, t("s")],
  ];
  const out = [];
  for (const [size, unit] of units) {
    if (s >= size || out.length || size === 1) {
      const q = Math.floor(s / size);
      s -= q * size;
      out.push({ value: String(q), unit });
      if (out.length >= parts) break;
    }
  }
  return out;
}

export function ago(time) {
  const ts = typeof time === "number" ? time : Date.parse(time);
  if (!Number.isFinite(ts) || ts <= 0) return "–";
  const diff = Math.max(0, (Date.now() - ts) / 1000);
  if (diff < 5) return t("justNow");
  if (diff < 60) return t("secondsAgo", { n: Math.floor(diff) });
  if (diff < 3600) return t("minutesAgo", { n: Math.floor(diff / 60) });
  if (diff < 86400) return t("hoursAgo", { n: Math.floor(diff / 3600) });
  return t("daysAgo", { n: Math.floor(diff / 86400) });
}

const pad = (n) => String(n).padStart(2, "0");

export function clock(date = new Date(), seconds = true) {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}${seconds ? ":" + pad(date.getSeconds()) : ""}`;
}

export function timeLabel(ms, spanMs) {
  const d = new Date(ms);
  if (spanMs > 2 * 86400e3) return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  if (spanMs > 20 * 3600e3) return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (spanMs <= 10 * 60e3) return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function dateLong(date = new Date()) {
  if (getLang() === "zh") {
    const week = "日一二三四五六"[date.getDay()];
    return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 星期${week}`;
  }
  return date.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

export function ms(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v < 0) return "–";
  return v >= 100 ? `${Math.round(v)} ms` : `${v.toFixed(1)} ms`;
}

/** Greeting for the current local hour. */
export function greeting(date = new Date()) {
  const h = date.getHours();
  if (h < 5) return t("night");
  if (h < 12) return t("morning");
  if (h < 18) return t("afternoon");
  if (h < 23) return t("evening");
  return t("night");
}
