// Only runs during a native build. Installed queries need neither Node nor a webview.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../src/cli/index";
import { options } from "../src/cli/protocol";

const dir = process.env.OUT_DIR!;
const version = process.env.CARGO_PKG_VERSION!;
const pages = new Map<string, string>();

async function page(cmd: string, args: string[] = [], full = false) {
  const { report } = await run({ cmd, args, version, flags: full ? { full } : {} });
  const key = [cmd, ...args, ...(full ? ["--full"] : [])].join(" ");
  if (report.ok === false || pages.has(key) || /[\r\n\t]/.test(key)) throw Error("Invalid reference page " + key);
  pages.set(key, JSON.stringify(report));
  return report;
}

await page("version");
await page("help");
const { groups } = await page("schema");
await page("template list");
await page("example", ["darzens"]);
for (const command of Object.keys(options)) await page("help", command.split(" "));
for (const group of groups) {
  const { operations } = await page("help", [group]);
  for (const operation of operations) await page("help", [operation]);
}
await page("help", [], true);

// JSON.stringify escapes tabs and newlines. Keep one key and one reply per line
// so Rust can return just that slice, without decoding the complete registry.
writeFileSync(join(dir, "cli-pages.txt"), [...pages].map(([key, json]) => key + "\t" + json).join("\n"));
writeFileSync(join(dir, "cli-options.json"), JSON.stringify(options));
