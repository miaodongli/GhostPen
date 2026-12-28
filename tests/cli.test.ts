import { test } from "node:test";
import assert from "node:assert/strict";
import { run } from "../src/cli";
import { operations } from "../src/cli/protocol";
import { decode, encode } from "../src/cli/query";
import { decodeDrawing, fileRevision } from "../src/document";

const create = (ops: object[]) =>
  run({ cmd: "new", args: [], version: "test", flags: { out: "test.ghostpen", ops: "-" }, batch: { version: 1, ops } });
const acetone = {
  op: "molecule.add",
  as: "m",
  atoms: [
    { label: "C", map: 1, point: [0, 0] },
    { label: "O", map: 2, point: [1, 0] },
  ],
  bonds: [{ atoms: [0, 1], order: 2 }],
};
async function input() {
  const a = await create([acetone]);
  assert.ok(a.file, JSON.stringify(a.report));
  const data = a.file!,
    revision = await fileRevision(decode(data));
  return { data, revision, version: "test", args: ["test.ghostpen"] };
}
test("CLI - binary transport and chemical neighbourhood filters", async () => {
  const bytes = new Uint8Array(90000).map((_, i) => i % 256);
  assert.deepEqual(decode(encode(bytes)), bytes);
  const req = await input();
  const { report } = await run({
    ...req,
    cmd: "inspect",
    flags: { element: "C", neighbor: "O", "bond-order": "2", charge: "0" },
  });
  assert.equal(report.atoms.length, 1);
  assert.equal(report.atoms[0].map, 1);
  assert.equal(report.atoms[0].neighbors[0].element, "O");
  assert.equal(report.atoms[0].id, decodeDrawing(decode(req.data), "ghostpen").mol.atoms[0].gpId);
});
test("CLI - revision checks, batch rollback and replay", async () => {
  const req = await input();
  const batch = {
    version: 1,
    base: req.revision,
    requestId: "once",
    ops: [{ op: "text.add", text: "A", point: [0, 1] }],
  };
  const job = { ...req, cmd: "apply", flags: { ops: "-" }, batch };
  const saved = await run(job);
  assert.ok(saved.file, JSON.stringify(saved.report));
  const again = await run({ ...job, data: saved.file!, revision: await fileRevision(decode(saved.file!)) });
  assert.equal(again.file, undefined);
  assert.equal(again.report.replayed, true);
  for (const b of [
    { ...batch, base: "old" },
    { ...batch, ops: [...batch.ops, { op: "x" }] },
    { ...batch, ops: [{ ...batch.ops[0], typo: true }] },
  ]) {
    const r = await run({ ...job, batch: b });
    assert.equal(r.report.ok, false);
    assert.equal(r.file, undefined);
  }
});
test("CLI - request fixtures and strict output paths", async () => {
  for (const template of ["sn2", "sn1", "aldol", "darzens"]) {
    const result = await create([{ op: "template.insert", template }]);
    assert.ok(result.file, JSON.stringify(result.report));
  }
  const req = await input();
  for (const out of ["x.ghostpen", "x.exe"]) {
    const r = await run({ ...req, cmd: "export", flags: { out } });
    assert.equal(r.report.ok, false);
    assert.equal(r.file, undefined);
  }
});
test("an annotation or bend does not propagate to later chemical copies", async () => {
  const { report: batch } = await run({ cmd: "example", version: "test", args: ["darzens"], flags: {} });
  const saved = await create(batch.ops);
  assert.ok(saved.file, JSON.stringify(saved.report));
  const data = saved.file,
    revision = await fileRevision(decode(data));
  const job = { version: "test", args: ["f.ghostpen"], data, revision };
  const step = await run({ ...job, cmd: "inspect", flags: { step: "2" } });
  assert.equal(step.report.scope.matches.arrows, 3);
  const r = await run({
    ...job,
    cmd: "apply",
    flags: { ops: "-" },
    batch: {
      version: 1,
      base: revision,
      ops: [{ op: "text.set", caption: step.report.captions[0].id, text: "Addition (ii)" }],
    },
  });
  assert.deepEqual(r.report.affectedSteps, ["s2"]);
});

test("every registered command, flag and batch operation advertises its effect", async () => {
  const {report} = await run({cmd:"help",args:[],flags:{full:true},version:"test"});
  const caps = report.capabilities;
  assert.equal(caps.schemaVersion,1);
  assert.equal(Object.keys(report.commands).length,16);
  assert.ok(!("canvas" in caps) && !("canvas" in report.commands));
  assert.equal(Object.keys(report.operations).length,49);
  assert.deepEqual(Object.keys(caps.commands),Object.keys(report.commands));
  for (const [k, flags] of Object.entries(report.commands)) {
    assert.deepEqual(Object.keys(caps.commands[k].parameters), flags);
    assert.ok(["describe","read","create","edit","export"].includes(caps.commands[k].effect));
  }
  for (const op of Object.keys(operations)) {
    assert.equal(caps.operations[op].effect,"edit");
    const schema = await run({cmd:"schema",args:[op],flags:{},version:"test"});
    assert.deepEqual(schema.report.required ?? [], caps.operations[op].required);
    assert.deepEqual(schema.report.optional ?? [], caps.operations[op].optional);
    assert.deepEqual(Object.keys(caps.operations[op].parameters),[...(schema.report.required ?? []),...(schema.report.optional ?? [])]);
  }
  assert.deepEqual(caps.commands.import.inputs,["ghostpen","cdx","cdxml","mol"]);
  assert.equal(caps.commands.import.inputs.includes("svg"),false);
});

test("help starts with seven workflows and narrows to a command, group or operation", async () => {
  async function query(cmd: string, topic = "", flags: Record<string, boolean> = {}) {
    const { report } = await run({ cmd, version: "test", args: topic ? topic.split(" ") : [], flags });
    return report;
  }
  const home = await query("help", "", { json: true });
  assert.deepEqual(Object.keys(home.commands), ["new", "import", "inspect", "apply", "preview", "check", "export"]);
  assert.ok(JSON.stringify(home).length < 1200 && !home.operations && !home.capabilities);
  const full = await query("help", "", { full: true });
  for (const cmd of Object.keys(full.commands)) {
    const page = await query("help", cmd);
    assert.equal(page.command, cmd);
    assert.deepEqual(page.parameters, full.capabilities.commands[cmd].parameters);
    assert.ok(!page.commands && !page.operations && !page.capabilities);
    assert.ok(JSON.stringify(page).length < 3000);
  }
  const apply = await query("help", "apply");
  assert.ok(apply.groups.includes("arrow") && apply.requiresBase && apply.batch.ops.length);
  assert.match(apply.usage, /--ops/);
  const index = await query("schema");
  const found: string[] = [];
  for (const group of index.groups) {
    const page = await query("schema", group);
    assert.ok(page.operations.every((op: string) => op.startsWith(group + ".")));
    found.push(...page.operations);
  }
  assert.deepEqual(found.sort(), Object.keys(operations).sort());
  for (const op of found) {
    const page = await query("schema", op);
    assert.equal(page.operation, op);
    assert.deepEqual(page.parameters, full.capabilities.operations[op].parameters);
    assert.deepEqual(page.example, operations[op].example);
    assert.ok(!page.operations && !page.capabilities);
  }
  for (const key of ["unknown", "arrow.missing", "constructor", "__proto__"]) {
    assert.equal((await query("help", key)).ok, false);
  }
  assert.equal((await query("help", "apply", { full: true })).ok, false);
  assert.equal((await query("version", "", { full: true })).ok, false);
});
