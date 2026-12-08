import * as esbuild from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, statSync } from "node:fs";
import { join, resolve, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const ROOT = resolve(fileURLToPath(import.meta.url), "../..");
const SRC = join(ROOT, "themes", "nebula");
const OUT = join(ROOT, "build");
const DIST = join(OUT, "dist");

rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(DIST, "assets"), { recursive: true });

const result = await esbuild.build({
  entryPoints: { app: join(SRC, "main.js") },
  bundle: true,
  minify: true,
  format: "esm",
  target: ["chrome100", "safari15", "firefox100", "edge100"],
  outdir: join(DIST, "assets"),
  entryNames: "[name]-[hash]",
  assetNames: "fonts/[name]-[hash]",
  publicPath: "/assets",
  loader: { ".woff2": "file", ".woff": "file", ".svg": "text", ".png": "file", ".webp": "file" },
  metafile: true,
  legalComments: "none",
  logLevel: "warning",
});

const outputs = Object.keys(result.metafile.outputs).map((p) => basename(p));
const js = outputs.find((f) => /^app-.*\.js$/.test(f));
const css = outputs.find((f) => /^app-.*\.css$/.test(f));
let page = readFileSync(join(SRC, "index.html"), "utf8");
page = page
  .replace("<!--CSS-->", css ? `<link rel="stylesheet" href="/assets/${css}">` : "")
  .replace("<!--JS-->", `<script type="module" src="/assets/${js}"></script>`);
writeFileSync(join(DIST, "index.html"), page);

cpSync(join(ROOT, "shared-assets"), join(DIST, "assets"), { recursive: true });
if (existsSync(join(SRC, "public"))) cpSync(join(SRC, "public"), DIST, { recursive: true });

const manifest = JSON.parse(readFileSync(join(SRC, "komari-theme.json"), "utf8"));
const previewSrc = join(ROOT, "preview.webp");
const hasPreview = existsSync(previewSrc);
if (hasPreview) {
  cpSync(previewSrc, join(OUT, "preview.webp"));
  manifest.preview = "preview.webp";
}
writeFileSync(join(OUT, "komari-theme.json"), JSON.stringify(manifest, null, 2) + "\n");

const zipPath = join(ROOT, "komari-nebula.zip");
rmSync(zipPath, { force: true });
execFileSync("zip", ["-qr", "-X", zipPath, "komari-theme.json", "dist", ...(hasPreview ? ["preview.webp"] : [])], { cwd: OUT });
console.log(`✓ Built komari-nebula.zip (${(statSync(zipPath).size / 1024).toFixed(0)} KB)`);
