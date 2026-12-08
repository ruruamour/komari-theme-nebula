// Node metadata helpers: region/flag, OS detection, price/expiry/tags, traffic quota.
import { COUNTRIES } from "./geo-data.js";
import { t, getLang } from "./i18n.js";

const RI_START = 0x1f1e6;

/** "🇺🇸" | "us" | "US" → "US"; anything else → "UN". */
export function regionCode(region) {
  const r = String(region || "").trim();
  if (!r) return "UN";
  const chars = Array.from(r);
  if (chars.length === 2) {
    const a = chars[0].codePointAt(0);
    const b = chars[1].codePointAt(0);
    if (a >= RI_START && a <= 0x1f1ff && b >= RI_START && b <= 0x1f1ff) {
      return String.fromCharCode(a - RI_START + 65, b - RI_START + 65);
    }
  }
  if (/^[a-z]{2}$/i.test(r)) return r.toUpperCase();
  return "UN";
}

export const flagSrc = (code) => `/assets/flags/${code || "UN"}.svg`;

export function countryName(code) {
  const c = COUNTRIES[code];
  if (!c) return code === "UN" ? (getLang() === "zh" ? "未知" : "Unknown") : code;
  return getLang() === "zh" ? c[3] : c[2];
}

export function countryLatLng(code) {
  const c = COUNTRIES[code];
  return c ? [c[0], c[1]] : null;
}

const OS = [
  ["alma", "AlmaLinux", "os-alma.svg"],
  ["alpine", "Alpine", "os-alpine.webp"],
  ["aosc", "AOSC OS", "os-aosc.svg"],
  ["armbian", "Armbian", "os-armbian.svg"],
  ["centos", "CentOS", "os-centos.svg"],
  ["rocky", "Rocky Linux", "os-rocky.svg"],
  ["red hat|redhat|rhel", "Red Hat", "os-redhat.svg"],
  ["fedora", "Fedora", "os-fedora.svg"],
  ["debian", "Debian", "os-debian.svg"],
  ["ubuntu|elementary", "Ubuntu", "os-ubuntu.svg"],
  ["mint", "Linux Mint", "os-mint.svg"],
  ["manjaro", "Manjaro", "os-manjaro-.svg"],
  ["arch", "Arch Linux", "os-arch.svg"],
  ["kali", "Kali Linux", "os-kail.svg"],
  ["gentoo", "Gentoo", "os-gentoo.svg"],
  ["nixos|nix", "NixOS", "os-nix.svg"],
  ["opensuse|suse", "openSUSE", "os-openSUSE.svg"],
  ["istore", "iStoreOS", "os-istore.webp"],
  ["openwrt|immortalwrt|qwrt", "OpenWrt", "os-openwrt.svg"],
  ["proxmox|pve", "Proxmox VE", "os-proxmox.ico"],
  ["unraid", "Unraid", "os-unraid.svg"],
  ["synology|dsm", "Synology", "os-synology.ico"],
  ["qnap|qts", "QNAP", "os-qnap.svg"],
  ["fnos|飞牛", "fnOS", "os-fnos.ico"],
  ["opencloudos", "OpenCloudOS", "os-OpenCloudOS.webp"],
  ["huawei|euler|openeuler", "openEuler", "os-huawei.svg"],
  ["orange", "Orange Pi", "os-orange-pi.svg"],
  ["freebsd|bsd", "FreeBSD", "os-freebsd.svg"],
  ["windows|win", "Windows", "os-windows.svg"],
  ["darwin|macos|mac os|osx", "macOS", "os-macos.svg"],
];

/** Parses the agent's OS string, e.g. "Ubuntu 24.04.1 LTS" → { name: "Ubuntu", version: "24.04.1 LTS" }. */
export function osInfo(os) {
  const raw = String(os || "").trim();
  const lower = raw.toLowerCase();
  let match = null;
  for (const [pattern, name, logo] of OS) {
    if (new RegExp(`\\b(${pattern})`, "i").test(lower)) {
      match = { name, logo: `/assets/logo/${logo}`, key: name.toLowerCase().split(" ")[0] };
      break;
    }
  }
  if (!match) match = { name: raw.split(/\s+/)[0] || "Linux", logo: "/assets/logo/linux.svg", key: "linux" };
  let version = "";
  const ver = raw.match(/(\d+(?:\.\d+)*)(\s*LTS)?/i);
  if (ver) version = ver[1] + (ver[2] ? " LTS" : "");
  const code = raw.match(/\(([a-z]+)\)/i);
  if (code && !version) version = code[1];
  return { ...match, version, raw };
}

export function virtLabel(v) {
  const s = String(v || "").trim();
  if (!s || s === "none") return getLang() === "zh" ? "物理机" : "Bare metal";
  if (/^(kvm|lxc|xen|vmware|hyperv|qemu|openvz|wsl)$/i.test(s)) return s.toUpperCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const TAG_COLORS = new Set(
  "ruby gray gold bronze brown yellow amber orange tomato red crimson pink plum purple violet iris indigo blue cyan teal jade green grass lime mint sky".split(" "),
);

/** Komari tag syntax: "tag<red>;other" → [{ text, color }]. */
export function parseTags(tags) {
  return String(tags || "")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((tag) => {
      const m = tag.match(/<(\w+)>$/);
      if (m && TAG_COLORS.has(m[1].toLowerCase())) return { text: tag.replace(/<\w+>$/, ""), color: m[1].toLowerCase() };
      return { text: tag, color: null };
    });
}

export function billingLabel(price, cycle, currency = "$") {
  if (!price) return "";
  const amount = price === -1 ? t("free") : `${currency || ""}${price}`;
  if (price === -1) return amount;
  const c = Number(cycle) || 0;
  let per;
  if (c >= 27 && c <= 32) per = t("monthly");
  else if (c >= 87 && c <= 95) per = t("quarterly");
  else if (c >= 175 && c <= 185) per = t("semiAnnual");
  else if (c >= 360 && c <= 370) per = t("annual");
  else if (c >= 720 && c <= 750) per = t("biennial");
  else if (c >= 1080 && c <= 1150) per = t("triennial");
  else if (c >= 1800 && c <= 1850) per = t("quinquennial");
  else if (c === -1) per = t("once");
  else if (c > 0) per = t("perDays", { n: c });
  return per ? `${amount}/${per}` : amount;
}

/** → { days, label, level: "ok" | "soon" | "urgent" | "expired" | "long" } or null when unset. */
export function expiry(expiredAt) {
  if (!expiredAt) return null;
  const ts = Date.parse(expiredAt);
  if (!Number.isFinite(ts) || ts <= 0) return null;
  const days = Math.ceil((ts - Date.now()) / 86400e3);
  if (days > 36500) return { days, label: t("longTerm"), level: "long" };
  if (days <= 0) return { days, label: t("expired"), level: "expired" };
  return { days, label: t("expiresIn", { n: days }), level: days <= 7 ? "urgent" : days <= 15 ? "soon" : "ok" };
}

/** Traffic quota usage according to Komari's traffic_limit_type. */
export function trafficUsage(node, up, down) {
  const limit = Number(node.traffic_limit) || 0;
  if (limit <= 0) return null;
  const type = node.traffic_limit_type || "max";
  const used =
    type === "sum" ? up + down : type === "min" ? Math.min(up, down) : type === "up" ? up : type === "down" ? down : Math.max(up, down);
  return { used, limit, pct: Math.min(100, (used / limit) * 100), type };
}

/** Severity bucket for a utilisation percentage. */
export const level = (p) => (p >= 90 ? "crit" : p >= 75 ? "warn" : "ok");

/** "Intel(R) Xeon(R) Platinum 8272CL CPU @ 2.60GHz" → "Intel Xeon Platinum 8272CL". */
export function cpuShort(name) {
  return String(name || "")
    .replace(/\((R|TM|tm|r)\)/g, "")
    .replace(/@.*$/, "")
    .replace(/\b\d+-Core\b/gi, "")
    .replace(/\b(CPU|Processor)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}
