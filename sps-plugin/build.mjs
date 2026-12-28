import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { build } from "esbuild";
import { create } from "tar";
import wawoff2 from "wawoff2";
import { minify, source } from "../scripts/build-indigo.mjs";
import { fontFiles } from "../src/textMetrics.ts";
import { manifest } from "./manifest.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const dist = join(root, "sps-plugin", "dist");
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const load = path => readFile(join(root, path));
await mkdir(join(dist, "licenses"), { recursive: true });

// Compress only the translated module's static data, never executable text.
// Keep script execution compatible with a sandbox that forbids eval and WASM.
function packData(code) {
  const segments = /base64DecodeToExistingUint8Array\(bufferView, (\d+), "([A-Za-z0-9+/=]+)"\);/g;
  const writes = [...code.matchAll(segments)].map(([, offset, value]) => [Number(offset), Buffer.from(value, "base64")]);
  const start = code.indexOf("function initActiveSegments(imports) {");
  const end = code.indexOf("\n}", start);
  const body = code.slice(code.indexOf("{", start) + 1, end).replace(segments, "").trim();
  if (start < 0 || end < 0 || body || !writes.length) throw Error("Indigo data layout changed.");
  const data = Buffer.alloc(Math.max(...writes.map(([offset, bytes]) => offset + bytes.length)));
  for (const [offset, bytes] of writes) bytes.copy(data, offset);
  const compressed = deflateSync(data, { level: 9 }).toString("base64");
  return code.slice(0, start) + 'function initActiveSegments(){bufferView.set(globalThis.inflateIndigo("' +
    compressed + '"));' + code.slice(end);
}

const sdk = await load("sps-plugin/v1.js");
if (sha(sdk) !== "66664a92d56fa153a9c040581a534403f86bd720193a01daf23c4159372e42ab") throw Error("Review the SDK change before bundling.");
const fonts = [];
for (const [face] of fontFiles) {
  fonts.push(Buffer.from(await wawoff2.compress(await load("public/fonts/" + face))).toString("base64"));
}
// The plugin ships these files next to its page. The standalone HTML
// travels by itself, so include the same terms as inert, readable text.
const notices = new Map();
for (const path of ["LICENSE", "NOTICE", "licenses/Apache-2.0.txt", "licenses/OPSIN.txt"]) {
  notices.set(path, await load(path));
}
for (const [name, path] of Object.entries({
  GhostPenSC: "public/fonts/LICENSE-GhostPenSC.txt", DejaVu: "public/fonts/LICENSE-DejaVu.txt", Indigo: "node_modules/indigo-ketcher/LICENSE",
  React: "node_modules/react/LICENSE", ReactDOM: "node_modules/react-dom/LICENSE",
  Phosphor: "node_modules/@phosphor-icons/react/LICENSE", fflate: "node_modules/fflate/LICENSE",
})) {
  const bytes = await load(path);
  if (name === "Indigo" && bytes.equals(notices.get("licenses/Apache-2.0.txt"))) continue;
  notices.set("licenses/" + name + ".txt", bytes);
}
// The source and upstream license files can be identical. A standalone
// page only needs one copy of their text, with both filenames credited.
const termsByText = new Map();
for (const [path, bytes] of notices) {
  const text = bytes.toString("utf8");
  if (!termsByText.has(text)) termsByText.set(text, []);
  termsByText.get(text).push(path);
}
const terms = [...termsByText].map(([text, paths]) => paths.join(", ") + "\n\n" + text).join("\n\n")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const chemistry = await minify(packData(source()));
async function page(workbench) {
  const built = await build({
    absWorkingDir: root, entryPoints: ["sps-plugin/src/main.tsx"], bundle: true, minify: true,
    target: "es2022", format: "iife", charset: "utf8", write: false, legalComments: "none",
    outdir: dist, loader: { ".svg": "dataurl" },
    define: { WORKBENCH: String(workbench), INK_FONTS: JSON.stringify(fonts), "process.env.NODE_ENV": '"production"', "import.meta.url": '""' },
  });
  const part = extension => built.outputFiles.find(f => f.path.endsWith(extension)).text;
  const js = [workbench ? sdk.toString() : "", chemistry, part(".js")].join("\n;");
  const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>GhostPen</title>' +
    '<style>' + part(".css") + '</style></head><body><div id="root"></div>' +
    (workbench ? "" : '<template id="ghostpen-licenses"><pre>' + terms + '</pre></template>') + '<script>' +
    js.replace(/<\/script/gi, "<\\/script") + '</script></body></html>';
  const size = Buffer.byteLength(html);
  console.log(workbench ? "SPS" : "Standalone", size, "bytes, including Indigo", Buffer.byteLength(chemistry));
  if (workbench && size > 16 * 1024 * 1024) throw Error("SPS v1 GUI exceeds 16 MiB.");
  if (html.includes("__TAURI_INTERNALS__") || html.includes("xvfb-run")) throw Error("Desktop dependency in browser bundle.");
  await writeFile(join(dist, workbench ? "index.html" : "GhostPen.html"), html);
}

await page(true);
await page(false);

const files = ["sps.json", "index.html", "run", ...notices.keys()];
await writeFile(join(dist, "sps.json"), JSON.stringify(manifest, null, 2) + "\n");
// Protocol v1 reserves an executable entry even for a page-only plugin.
// No compute permission is granted. Do not ship a platform-specific runtime.
await writeFile(join(dist, "run"), "exit 1\n", { mode: 0o755 });
for (const [path, bytes] of notices) await writeFile(join(dist, path), bytes);
const { id, name, description, version, author } = manifest;
const file = join(dist, id + "-" + version + ".tar.gz");
await create({ cwd: dist, file, gzip: { level: 9 }, portable: true, noMtime: true,
  onWriteEntry(entry) { entry.mode = entry.path === "run" ? 0o755 : 0o644; },
}, files);
const archive = await readFile(file);
const row = { id, name, description, version, author, sha256: sha(archive), size: archive.length };
await writeFile(join(dist, "catalog.json"), JSON.stringify([row], null, 2) + "\n");
console.log(file, row.size, row.sha256);
