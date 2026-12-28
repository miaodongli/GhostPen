import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { transform } from "esbuild";

// Translate the locked, non-rendering Indigo build once. Neither QuickJS nor
// the SPS sandbox has to compile WebAssembly, use eval, or start a helper.
const modules = fileURLToPath(new URL("../node_modules/", import.meta.url));
const engine = join(modules, "indigo-ketcher");
const version = JSON.parse(readFileSync(join(engine, "package.json"))).version;
const wasm = join(engine, "indigo-ketcher-norender-" + version + ".wasm");
const compiler = join(modules, "binaryen", "bin", "wasm2js");
const flags = ["--emscripten", "--all-features", "-O2"];
const key = createHash("sha256").update(readFileSync(wasm)).update(readFileSync(compiler)).update(flags.join(" ")).digest("hex");
export const cached = join(modules, ".cache", "ghostpen", key + ".js");

export function source() {
  if (!existsSync(cached)) {
    const root = dirname(cached);
    mkdirSync(root, { recursive: true });
    const folder = mkdtempSync(join(root, "build-"));
    try {
      const out = join(folder, "asm.js");
      console.error("Translating Indigo " + version + " for offline runtimes (first build only).");
      execFileSync(process.execPath, [compiler, wasm, ...flags, "-o", out], { stdio: "inherit", windowsHide: true });
      renameSync(out, cached);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }
  return adaptImports(readFileSync(cached, "utf8"));
}

export async function minify(code) {
  if (!code.startsWith("function instantiate(info)")) throw Error("Unexpected Indigo translation.");
  const result = await transform(code, { minify: true, target: "es2022", legalComments: "none" });
  return result.code;
}

// Emscripten's native WebAssembly ABI passes a bigint. wasm2js passes low
// and high i32 words. In particular, passing those directly to clock_time_get
// moves its output pointer to the wrong argument and breaks layout timeouts.
// Resolve the minified names from the installed glue, never from user input.
function adaptImports(code) {
  const glue = readFileSync(join(engine, "indigo-ketcher-separate-wasm-norender.js"), "utf8");
  const table = /var wasmImports=\{([^}]+)\}/.exec(glue)?.[1];
  if (!table) throw Error("Indigo import table changed.");
  const symbols = new Map(table.split(",").map(entry => entry.split(":")));
  const byName = new Map([...symbols].map(([key, name]) => [name, key]));
  const bridges = {
    _clock_time_get: "id,l,h,out=>F(id,wide(l,h),out)",
    _fd_seek: "fd,l,h,w,out=>F(fd,wide(l,h),w,out)",
    __localtime_js: "l,h,out=>F(wide(l,h),out)",
    __embind_register_bigint: "t,n,s,l,h,x,y=>F(t,n,s,wide(l,h),wide(x,y))",
  };
  // Indirect calls go back into the lowered table. Reuse the matching
  // Emscripten exception wrappers with an i32 for each word. The high
  // result word already lives in the translated module's return register.
  let count = 0;
  const adapted = code.replace(/(var legalimport\$fimport\$\d+ = )a\.([\w$]+);/g,
    (_, assign, key) => {
      count++;
      const name = symbols.get(key);
      if (name?.startsWith("invoke_")) {
        const sig = name.slice(7);
        const lowered = sig[0].replace("j","i") + sig.slice(1).replaceAll("j","ii");
        const target = byName.get("invoke_" + lowered);
        if (target) return assign + "a." + target + ";";
      }
      if (!Object.hasOwn(bridges, name)) throw Error("Unknown Indigo i64 import " + name);
      const [args, body] = bridges[name].split("=>");
      return assign + "(" + args + ")=>" + body.replace("F(", "a." + key + "(") + ";";
    });
  const temp = "var getTempRet0 = env.getTempRet0;";
  if (count !== 13 || !adapted.includes(temp) || !adapted.includes("var i64toi32_i32$HIGH_BITS = 0;"))
    throw Error("Check the new wasm2js ABI before building Indigo.");
  return adapted.replace(temp,
    "function wide(lo,hi){return BigInt(hi)<<32n | BigInt(lo>>>0)}\n" +
    "function getTempRet0(){return i64toi32_i32$HIGH_BITS}");
}
