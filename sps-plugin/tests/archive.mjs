// Check a finished distribution without installing anything in a workbench.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { list } from "tar";
import { manifest } from "../manifest.ts";
import { operations } from "../../src/cli/protocol.ts";
import { DrawingSession } from "../../src/session.ts";
import { drawingProject } from "../src/project.ts";

const root = fileURLToPath(new URL("../dist/", import.meta.url));
const [row] = JSON.parse(await readFile(join(root, "catalog.json")));
const file = join(root, "ghostpen-" + row.version + ".tar.gz");
const bytes = await readFile(file);
assert.equal(row.size, bytes.length);
assert.equal(row.sha256, createHash("sha256").update(bytes).digest("hex"));
const members = new Map();
await list({ file, strict: true, async onReadEntry(entry) {
  const name = entry.path;
  assert.match(name, /^(sps\.json|index\.html|run|NOTICE|LICENSE|licenses\/[\w-]+(?:\.\d+)?\.txt)$/);
  assert.ok(!members.has(name));
  assert.equal(entry.type, "File");
  assert.equal(entry.mode & 0o777, name === "run" ? 0o755 : 0o644);
  members.set(name, entry.size);
  const actual = await entry.bytes();
  assert.equal(Buffer.compare(await readFile(join(root, name)), actual), 0, name);
}});
// Compare with the repository sources, not just the files in the build directory.
const standalone = await readFile(join(root, "GhostPen.html"), "utf8");
for (const path of ["LICENSE", "NOTICE", "licenses/Apache-2.0.txt", "licenses/OPSIN.txt"]) {
  assert.ok(members.has(path), "Missing notice in archive: " + path);
  const original = await readFile(new URL("../../" + path, import.meta.url));
  assert.ok(original.equals(await readFile(join(root, path))), path);
}
for (const path of ["LICENSE", "NOTICE", ...[...members.keys()].filter(name => name.startsWith("licenses/"))]) {
  const text = await readFile(join(root, path), "utf8");
  const embedded = text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  assert.equal(standalone.split(embedded).length, 2, "Expected one copy of the notice in standalone HTML: " + path);
}
assert.ok(members.get("index.html") <= 16 << 20);
assert.ok(members.get("sps.json") <= 512 << 10 && members.get("run") > 0);
const data = JSON.parse(await readFile(join(root, "sps.json")));
assert.deepEqual(data, JSON.parse(JSON.stringify(manifest)));
assert.deepEqual(data.permissions, ["input","output"]);
const ids = new Set(), declared = {};
for (const op of data.operations) {
  assert.match(op.id, /^[a-z][a-z0-9_-]*$/);
  assert.ok(!ids.has(op.id) && JSON.stringify(op).length <= 64000);
  ids.add(op.id);
  Object.assign(declared, op.input.operations);
}
assert.equal(Object.keys(operations).length, 49);
assert.deepEqual(Object.keys(declared).sort(), Object.keys(operations).sort());
for (const [key, spec] of Object.entries(operations)) {
  assert.deepEqual(declared[key].example, spec.example);
  assert.match(spec.description, /\p{Script=Han}/u);
}
const html = await readFile(join(root, "index.html"), "utf8");
assert.ok(html.includes(await readFile(new URL("../v1.js", import.meta.url), "utf8")));
assert.doesNotMatch(html, /<script[^>]+src=|__TAURI_INTERNALS__|xvfb-run/);
console.log("PASS", data.version, ids.size, "operations,", Object.keys(declared).length, "edits, verified all package members");

if (process.env.SPS_REPO) {
  const sps = process.env.SPS_REPO;
  assert.ok((await readFile(join(sps,"sdk","v1.js"))).equals(await readFile(new URL("../v1.js", import.meta.url))));
  const { allowed, receipt } = await import(pathToFileURL(join(sps, "agent", "contract.mjs")));
  const { privateOperation } = await import(pathToFileURL(join(sps,"agent","release.mjs")));
  for (const op of manifest.operations) {
    assert.ok(allowed("plugin_discover", {plugin:"ghostpen",operation:op.id}));
    assert.ok(!privateOperation({operation:op.id,params:{}}));
    assert.ok(allowed("plugin_call", {plugin:"ghostpen",operation:op.id,params:op.input.example ?? {}}));
  }
  const session = new DrawingSession();
  const project = drawingProject(session);
  const agent = {actor:"agent",signal:new AbortController().signal,files:[]};
  const call = async (operation, params) => {
    const answer = await project.execute(operation,params,agent);
    assert.ok(answer.ok,answer.summary);
    const op = manifest.operations.find(o => o.id === operation);
    const result = receipt({...answer,mode:op.mode,operation}, {tool:"plugin_call", args:{plugin:"ghostpen",operation,params}}, []);
    assert.ok(result.ok,result.code);
    assert.doesNotMatch(JSON.stringify(result),/secret|coordinates|arrowheads|summaryText|fromOn|location|临时/);
    return result;
  };
  await call("new",{ops:[{op:"arrow.create",kind:"reaction",from:[0,0],to:[2,0]},
                        {op:"text.add",text:"secret 临时",point:[0,3]}]});
  const inspected = await call("inspect",{kind:"arrow"});
  const picked = await call("select",{base:inspected.resultId,ids:[inspected.data.rows[0].id]});
  const edited = await call("arrow",{base:picked.version,op:"arrow.reverse",arrow:"selected"});
  assert.deepEqual(session.state.mol.arrows[0].from,[2,0]);
  assert.ok(edited.version>picked.version && !edited.data);
  console.log("PASS offline host contract, filtered object IDs and revision, select → reverse; no live model");
}
