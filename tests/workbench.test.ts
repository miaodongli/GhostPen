import assert from "node:assert/strict";
import test from "node:test";
import { drawingProject, type Call } from "../sps-plugin/src/project";
import { DrawingSession } from "../src/session";
import { nothing } from "../src/chemistry";
import { decodeDrawing } from "../src/document";

const agent = (signal = new AbortController().signal): Call => ({ signal, actor: "agent", files: [] });
const arrow = (y: number) => ({ op: "arrow.create", kind: "reaction", from: [0, y], to: [2, y] });

test("a user selects the second unsaved arrow, Agent reverses only that arrow, user undoes it", async () => {
  const session = new DrawingSession();
  const project = drawingProject(session);
  const created = await project.execute("new", { ops: [arrow(0), arrow(1)] }, agent());
  assert.ok(created.ok && project.snapshot().dirty);
  const before = session.state.mol.arrows!;
  session.select({ ...nothing(), items: new Set([before[1].id]) });
  const base = project.snapshot().version;
  const result = await project.execute("arrow", { base, op: "arrow.reverse", arrow: "selected" }, agent());
  assert.ok(result.ok);
  assert.equal(result.data, undefined);
  const after = session.state.mol.arrows!;
  assert.deepEqual(after[0], before[0]);
  assert.equal(after[1].gpId, before[1].gpId);
  assert.deepEqual(after[1].from, before[1].to);
  assert.deepEqual(after[1].to, before[1].from);
  const save = await project.execute("save", {}, agent());
  const reopened = decodeDrawing(new Uint8Array(await save.output!.arrayBuffer()), "ghostpen").mol;
  assert.deepEqual(reopened.arrows![1].from, before[1].to);
  assert.equal(project.snapshot().dirty, true);
  assert.ok(session.traverse(true));
  assert.deepEqual(session.state.mol.arrows, before);
  project.saved("late.ghostpen", save.version!);
  assert.equal(project.snapshot().dirty, true);
});

test("paged queries stay local, revisions and cancellation block incomplete edits", async () => {
  const session = new DrawingSession();
  const project = drawingProject(session);
  const execute = (op: string, params: object) => project.execute(op, params, agent());
  const creation = await execute("new", { ops: [arrow(0), arrow(1), { op:"text.add", text:"local-only", point:[1,5] }] });
  const page = await execute("inspect", { kind: "arrow", limit: 1 });
  assert.ok(page.ok);
  const data = page.data as any;
  assert.equal(data.total, 2);
  assert.equal(data.nextOffset, 1);
  assert.deepEqual(Object.keys(data.rows[0]).sort(), ["id", "ordinal", "status"]);
  assert.doesNotMatch(JSON.stringify(page), /local-only|fromOn|location/);
  const next = { kind:"arrow", offset:1, resultId:page.resultId };
  assert.equal((await execute("inspect", next)).ok, true);
  assert.equal((await execute("inspect", { kind:"arrow", offset:1 })).code, "stale");
  const chosen = await execute("select", { base: creation.version, ids:[data.rows[0].id] });
  assert.ok(chosen.ok);
  assert.equal((await execute("inspect", next)).code, "stale");
  assert.equal((await execute("apply", {base:creation.version, ops:[arrow(2)]})).code, "stale");
  const before = session.state;
  const batch = { base: chosen.version, ops: [arrow(2), { op:"atom.add", label:"?" }] };
  assert.equal((await execute("apply", batch)).ok, false);
  assert.equal(session.state, before);
  const cancellation = new AbortController();
  const pending = project.execute("apply", {base:chosen.version,ops:[arrow(3)]}, agent(cancellation.signal));
  cancellation.abort();
  assert.equal((await pending).code, "cancelled");
  assert.equal(session.state, before);
  const race = execute("apply", {base:chosen.version,ops:[arrow(4)]});
  session.select(nothing());
  assert.equal((await race).code, "stale");
  assert.equal(session.state.mol, before.mol);
});

test("save, exchange and reopen preserve the editable file, inspect never discloses labels or coordinates", async () => {
  const session = new DrawingSession();
  const project = drawingProject(session);
  const report = await project.execute("new", { template: "sn2" }, agent());
  assert.ok(report.ok && project.snapshot().dirty);
  const checked = await project.execute("check", {}, agent());
  assert.ok(checked.ok);
  const saved = await project.execute("save", {}, agent());
  assert.ok(saved.output instanceof Blob && project.snapshot().dirty);
  const original = new File([saved.output], "机理.ghostpen");
  for (const format of ["cdx", "cdxml"]) {
    const result = await project.execute("export", { format }, agent());
    assert.ok(result.ok && result.output && project.snapshot().dirty);
    assert.equal(result.name, "未命名." + format);
    const bytes = new Uint8Array(await result.output.arrayBuffer());
    const reopened = decodeDrawing(bytes, format as "cdx" | "cdxml");
    assert.equal(reopened.mol.atoms.length, session.state.mol.atoms.length);
  }
  const read = await project.execute("inspect", { kind: "atom", limit: 4 }, agent());
  assert.doesNotMatch(JSON.stringify(read.data), /location|label|alias|angle|fromOn/);
  assert.ok((await project.execute("open", {}, { ...agent(), files: [original] })).ok);
  assert.equal(project.snapshot().name, "机理.ghostpen");
  assert.equal(project.snapshot().dirty, false);
  const view = session.state;
  assert.equal((await project.execute("open", {}, { ...agent(), files: [new File(["{}"], "bad.ghostpen")] })).ok, false);
  assert.equal(session.state, view);
  assert.equal((await project.execute("save", { path: "x" }, agent())).ok, false);
  assert.equal((await project.execute("inspect", {}, { ...agent(), files: [original] })).code, "invalid_files");
});
