// Node runs this at build time only. The binary includes the sealed JS entry point.
import { build } from "esbuild";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { minify, source } from "./build-indigo.mjs";
const dir = process.env.OUT_DIR;
const translated = await minify(source());
writeFileSync(join(dir, "indigo.js"), translated + "\nexport { instantiate };");
await build({
  entryPoints: ["src/portable/worker.ts"],
  bundle: true,
  format: "iife",
  target: "es2022",
  minify: true,
  define: { "process.env.NODE_ENV": '"production"', "import.meta.url": '""' },
  outfile: join(dir, "file-worker.js"),
});
