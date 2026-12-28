import test from "node:test";
import assert from "node:assert/strict";
import { reconcileEditor } from "../src/editorState";
import { context } from "../src/cli/protocol";
import { applyEdit } from "../src/cli/editor";
import { encodeDrawing, decodeDrawing, fileRevision } from "../src/document";
import { run } from "../src/cli";
import { decode } from "../src/cli/query";
import { readMechanism } from "../src/cli/mechanismData";
import {
  applyMechanism,
  affectedSteps,
  checkDrawing,
  darzensExample,
  describeSteps,
  isMechanismOp,
  stepIds,
} from "../src/cli/mechanism";
import type { Mol } from "../src/octet/render";

const initial = () =>
  reconcileEditor(undefined, {
    atoms: [
      { gpId: "ethyl", label: "C", location: [-1, 0, 0], map: 1 },
      { gpId: "c", label: "C", location: [0, 0, 0], map: 2 },
      { gpId: "bromine", label: "Br", location: [1, 0, 0], map: 3 },
      { gpId: "nu", label: "O", location: [-2, 1, 0], charge: -1, pairs: 3, map: 4 },
    ],
    bonds: [
      { type: 1, atoms: [0, 1] },
      { type: 1, atoms: [1, 2] },
    ],
  });
function chain() {
  const ctx = context();
  const a = applyMechanism(
    initial(),
    {
      op: "step.derive",
      id: "s1",
      reactants: ["c", "nu"],
      complete: true,
      changes: [
        { a: "c", b: "bromine", order: 0 },
        { a: "nu", b: "c", order: 1 },
        { atom: "nu", charge: 0, pairs: 2 },
        { atom: "bromine", charge: -1 },
      ],
    },
    ctx
  );
  const b = applyMechanism(
    a,
    { op: "step.derive", id: "s2", from: "s1", carry: ["s1:2"], complete: true, changes: [] },
    ctx
  );
  return { ctx, mol: b };
}
const edit = (mol: Mol, id: string, label: string) => ({
  ...mol,
  atoms: mol.atoms.map((a) => (a.gpId === id ? { ...a, label } : a)),
});

test("incremental edits keep independent copies and explicit cross-step identities", () => {
  const { ctx, mol } = chain();
  assert.equal(mol.atoms.length, 14);
  assert.equal(new Set(mol.atoms.map((a) => a.gpId)).size, mol.atoms.length);
  assert.equal(mol.atoms[3].charge, -1);
  assert.equal(mol.atoms.find((a) => a.gpId === ctx.resolve("s1:4"))?.charge ?? 0, 0);
  assert.deepEqual(stepIds(mol, "1"), stepIds(mol, "s1"));
  assert.ok(!stepIds(mol, "s1").some((id) => stepIds(mol, "2").includes(id)));
  assert.deepEqual(
    checkDrawing(mol).filter((i) => i.severity === "error"),
    []
  );
  assert.deepEqual(readMechanism(JSON.parse(JSON.stringify(mol.gpMechanism))), mol.gpMechanism);
  assert.throws(() => readMechanism({ steps: [...mol.gpMechanism!.steps, ...mol.gpMechanism!.steps] }));
  assert.equal(describeSteps(mol).length, 2);
});

test("explicit structures and mapped products diagnose charge, atom and hydrogen errors by completeness", () => {
  const m = initial();
  const left = { ...m, atoms: m.atoms.slice(0, 3), bonds: m.bonds };
  const right: Mol = {
    atoms: [
      ...left.atoms.map((a) => ({ ...a, gpId: "p" + a.gpId })),
      { label: "C", gpId: "extra", location: [3, 0, 0] },
    ],
    bonds: [
      { type: 1, atoms: [0, 1] },
      { type: 1, atoms: [1, 2] },
      { type: 1, atoms: [0, 3] },
    ],
  };
  right.atoms[2].charge = 1;
  const mol = reconcileEditor(undefined, {
    atoms: [...left.atoms, ...right.atoms],
    bonds: [
      ...left.bonds,
      ...right.bonds.map((b) => ({ ...b, atoms: [b.atoms[0] + 3, b.atoms[1] + 3] as [number, number] })),
    ],
  });
  for (const complete of [true, false]) {
    const step = applyMechanism(
      mol,
      { op: "step.define", id: "sn", reactants: ["c"], products: ["pc"], complete },
      context()
    );
    const issues = checkDrawing(step);
    for (const code of ["ATOM_BALANCE", "CHARGE_BALANCE"]) {
      assert.ok(
        issues.some((i) => i.code === code && i.severity === (complete ? "error" : "warning")),
        JSON.stringify(issues)
      );
    }
  }
  assert.throws(() =>
    applyMechanism(
      mol,
      {
        op: "step.define",
        id: "broken",
        reactants: ["c"],
        products: ["pc"],
        mapping: [
          ["c", "pc"],
          ["c", "pethyl"],
        ],
      },
      context()
    )
  );
});

test("propagation is opt-in, copy-only or downstream, and refuses to overwrite independent edits", () => {
  const { mol, ctx } = chain(),
    source = ctx.resolve("s1:1");
  const edited = edit(mol, source, "N");
  assert.equal(edited.atoms.filter((a) => a.label === "N").length, 1);
  assert.deepEqual(affectedSteps(mol, edited), ["s1", "s2"]);
  const sync = { op: "step.sync", from: "s1", to: ["s2"], scope: "copies" };
  const copies = applyMechanism(edited, sync, ctx);
  assert.equal(copies.atoms.filter((a) => a.label === "N").length, 2);
  const all = applyMechanism(edited, { ...sync, scope: "downstream" }, ctx);
  assert.equal(all.atoms.filter((a) => a.label === "N").length, 3);
  const manual = edit(edited, ctx.resolve("s2:1"), "O");
  const bytes = JSON.stringify(manual);
  assert.throws(() => applyMechanism(manual, { ...sync, scope: "downstream" }, ctx), /s2/);
  assert.equal(JSON.stringify(manual), bytes);
  const harmless = {
    ...edited,
    atoms: edited.atoms.map((a) => ({
      ...a,
      location: [a.location[0], a.location[1] + 1, 0] as [number, number, number],
    })),
  };
  assert.doesNotThrow(() => applyMechanism(harmless, { ...sync, scope: "downstream" }, ctx));
});

test("an invalid bond delta, broken anchor or pentavalent carbon fails hard", () => {
  assert.throws(() =>
    applyMechanism(
      initial(),
      { op: "step.derive", id: "bad", reactants: ["c"], changes: [{ a: "ethyl", b: "bromine", order: 0 }] },
      context()
    )
  );
  const m = initial();
  m.bonds[0].type = 3;
  m.bonds[1].type = 2;
  m.arrows = [{ id: 1, kind: "curved", gpId: "broken", from: [0, 0], to: [1, 1], fromMissing: "unresolved" }];
  const codes = checkDrawing(m)
    .filter((i) => i.severity === "error")
    .map((i) => i.code);
  assert.ok(codes.includes("VALENCE"));
  assert.ok(codes.includes("MISSING_ANCHOR"));
});

test("the no-template Darzens batch produces three balanced panels and nine anchored or reaction arrows", async () => {
  assert.ok(!darzensExample().ops.some((op) => op.op === "template.insert"));
  const { mol } = await example();
  assert.equal(mol.gpMechanism?.steps.length, 3);
  assert.equal(mol.arrows!.length, 9);
  assert.equal(mol.captions!.length, 3);
  assert.ok(mol.arrows!.every((a) => a.kind === "reaction" || (a.fromOn && a.toOn)));
  for (const m of [mol, decodeDrawing(encodeDrawing(mol, "ghostpen"), "ghostpen").mol]) {
    assert.deepEqual(checkDrawing(m), []);
    assert.deepEqual(
      describeSteps(m).map((s) => s.edited),
      [[], [], []]
    );
    for (const [i, c] of m.captions!.entries()) assert.ok(stepIds(m, String(i + 1)).includes(c.gpId!));
  }
});

async function example() {
  const ctx = context();
  let mol: Mol = { atoms: [], bonds: [] };
  for (const op of darzensExample().ops) {
    mol = isMechanismOp(op.op) ? applyMechanism(mol, op, ctx) : await applyEdit(mol, op, ctx);
  }
  return { mol, ctx };
}
test("linked propagation replays each intermediate without deleting bromide, atom identities or arrow ties", async () => {
  const { mol, ctx } = await example();
  const stable = decodeDrawing(encodeDrawing(mol, "ghostpen"), "ghostpen").mol;
  const sync = { op: "step.sync", from: "s1", to: ["s2", "s3"], scope: "downstream" };
  const first = applyMechanism(stable, sync, ctx);
  assert.deepEqual(
    first.atoms.map((a) => a.gpId),
    stable.atoms.map((a) => a.gpId)
  );
  assert.deepEqual(new Set(first.bonds.map((b) => b.gpId)), new Set(stable.bonds.map((b) => b.gpId)));
  assert.deepEqual(
    first.arrows?.map((a) => [a.fromOn, a.toOn]),
    stable.arrows?.map((a) => [a.fromOn, a.toOn])
  );
  assert.deepEqual(checkDrawing(first), []);
  const edited = edit(edit(stable, ctx.resolve("br"), "Cl"), ctx.resolve("bromide1"), "Cl");
  const second = applyMechanism(edited, sync, ctx);
  assert.equal(second.atoms.filter((a) => a.label === "Cl").length, 6);
  assert.ok(!second.atoms.some((a) => a.label === "Br"));
  assert.deepEqual(
    checkDrawing(second).filter((i) => i.severity === "error"),
    []
  );
  const stale = edit(edited, ctx.resolve("leaving"), "I");
  const untouched = JSON.stringify(stale);
  assert.throws(() => applyMechanism(stale, sync, ctx), {
    code: "STEP_CONFLICT",
    step: "s3",
    ids: [ctx.resolve("leaving")],
  });
  assert.equal(JSON.stringify(stale), untouched);
  assert.throws(() => applyMechanism(stable, { ...sync, to: ["s3"] }, ctx), { code: "STEP_CONFLICT" });
  const lostPair = await applyEdit(stable, { op: "atom.set", atom: "anion", pairs: 0 }, ctx);
  assert.throws(() => applyMechanism(lostPair, sync, ctx), { code: "STEP_CONFLICT", step: "s2" });
});
test("omitting an alkoxide charge fails complete balance; an opposite electron path triggers a warning", async () => {
  const { mol, ctx } = await example();
  const wrong = await applyEdit(mol, { op: "atom.set", atom: "alkoxide", charge: 0 }, ctx);
  const issues = checkDrawing(wrong);
  for (const code of ["ATOM_BALANCE", "CHARGE_BALANCE"])
    assert.ok(
      issues.some((i) => i.severity === "error" && i.code === code && i.step === "s2"),
      JSON.stringify(issues)
    );
  assert.ok(issues.some((i) => i.code === "COPY_DIVERGED" && i.step === "s3"));
  const opposite = await applyEdit(mol, { op: "arrow.setAnchor", arrow: "e1", end: "to", atom: "br" }, ctx);
  assert.ok(checkDrawing(opposite).some((i) => i.code === "ARROW_DELTA" && i.severity === "warning"));
});

test("CLI Darzens: local step 2 Ph replacement preserves step 3 manual arrow; explicit sync and conflicts are atomic", async () => {
  const fresh = await run({
    cmd: "new",
    version: "test",
    args: [],
    flags: { ops: "-", out: "test.ghostpen" },
    batch: darzensExample(),
  });
  assert.ok(fresh.file, JSON.stringify(fresh.report));
  const reopen = (data: string) => decodeDrawing(decode(data), "ghostpen").mol;
  async function apply(data: string, ops: object[]) {
    const revision = await fileRevision(decode(data));
    return run({
      cmd: "apply",
      version: "test",
      args: ["test.ghostpen"],
      flags: { ops: "-" },
      data,
      revision,
      batch: { version: 1, base: revision, ops },
    });
  }
  const { methyl, e5 } = fresh.report.aliases;
  const edited = await apply(fresh.file, [{ op: "arrow.setBend", arrow: e5, point: [3.23, -8.4] }]);
  assert.ok(edited.file, JSON.stringify(edited.report));
  assert.deepEqual(edited.report.affectedSteps, ["s3"]);
  const before = reopen(edited.file),
    [, second, third] = before.gpMechanism!.steps;
  const arrow = (m: Mol) => m.arrows!.find((a) => a.gpId === e5);
  assert.notDeepEqual(arrow(before), arrow(reopen(fresh.file)));
  const product = new Map(second.mapping).get(methyl)!;
  const input3 = new Map(third.copies).get(product)!;
  const localOps = [methyl, product].map((atom) => ({ op: "atom.set", atom, label: "Ph" }));
  const local = await apply(edited.file, localOps);
  assert.ok(local.file, JSON.stringify(local.report));
  const after = reopen(local.file);
  assert.deepEqual(local.report.affectedSteps, ["s2", "s3"]);
  assert.deepEqual(arrow(after), arrow(before));
  assert.equal(after.atoms.filter((a) => a.text === "Ph").length, 2);
  assert.deepEqual(
    after.atoms.filter((a) => third.reactants.includes(a.gpId!)),
    before.atoms.filter((a) => third.reactants.includes(a.gpId!))
  );
  const sync = { op: "step.sync", from: "s2", to: ["s3"], scope: "downstream" };
  const linked = await apply(local.file, [sync]);
  assert.ok(linked.file, JSON.stringify(linked.report));
  assert.equal(reopen(linked.file).atoms.filter((a) => a.text === "Ph").length, 4);
  assert.deepEqual(arrow(reopen(linked.file)), arrow(before));
  const conflict = await apply(edited.file, [...localOps, { op: "atom.set", atom: input3, label: "Et" }, sync]);
  assert.equal(conflict.report.error.code, "STEP_CONFLICT");
  assert.equal(conflict.report.error.step, "s3");
  assert.deepEqual(conflict.report.error.ids, [input3]);
  assert.equal(conflict.file, undefined);
});

test("a manually edited reactant can explicitly replay only its own product; stale products block replay", async () => {
  const { mol, ctx } = await example();
  const input = await applyEdit(mol, { op: "atom.set", atom: "methyl", label: "Ph" }, ctx);
  const replay = { op: "step.replay", id: "s2" };
  const next = applyMechanism(input, replay, ctx);
  assert.equal(next.atoms.filter((a) => a.text === "Ph").length, 2);
  assert.ok(!next.atoms.some((a) => a.text === "Ph" && stepIds(next, "s3").includes(a.gpId!)));
  const second = mol.gpMechanism!.steps[1],
    product = new Map(second.mapping).get(ctx.resolve("methyl"))!;
  const conflict = await applyEdit(input, { op: "atom.set", atom: product, label: "Et" }, ctx);
  assert.throws(() => applyMechanism(conflict, replay, ctx), { code: "STEP_CONFLICT", step: "s2", ids: [product] });
});
test("copy drift includes bond-order changes; a missing linked atom remains loadable and blocks writes", () => {
  const { mol, ctx } = chain();
  const first = mol.gpMechanism!.steps[0];
  const changed = structuredClone(mol);
  const edge = changed.bonds.find((b) => b.atoms.every((i) => first.products.includes(changed.atoms[i].gpId!)))!;
  edge.type = 2;
  assert.ok(checkDrawing(changed).some((i) => i.code === "COPY_DIVERGED"));
  const removed = structuredClone(mol);
  const id = removed.gpMechanism!.steps[1].products.at(-1)!;
  const i = removed.atoms.findIndex((a) => a.gpId === id);
  assert.equal(i, removed.atoms.length - 1);
  removed.atoms.pop();
  removed.bonds = removed.bonds.filter((b) => !b.atoms.includes(i));
  const reopened = decodeDrawing(encodeDrawing(removed, "ghostpen"), "ghostpen").mol;
  assert.ok(checkDrawing(reopened).some((i) => i.code === "STEP_REFERENCE" && i.ids?.includes(id)));
  assert.throws(() => applyMechanism(reopened, { op: "step.sync", from: "s1", to: ["s2"], scope: "downstream" }, ctx), {
    code: "STEP_CONFLICT",
  });
});

test("electron flow must reach the right atom or shared bond even if global charge balances", async () => {
  const { mol, ctx } = await example();
  const wrongEnd = await applyEdit(mol, { op: "arrow.setAnchor", arrow: "e6", end: "to", atom: "ringO" }, ctx);
  assert.ok(checkDrawing(wrongEnd).some((i) => i.code === "ARROW_DELTA" && i.step === "s3"));
  const wrongCharge = await applyEdit(mol, { op: "arrow.setAnchor", arrow: "e6", end: "to", atom: "ringC" }, ctx);
  assert.ok(checkDrawing(wrongCharge).some((i) => i.code === "FLOW_CHARGE" && i.step === "s3"));
  const partial = structuredClone(mol);
  partial.gpMechanism!.steps[0].arrows = partial.gpMechanism!.steps[0].arrows.filter((id) => id !== ctx.resolve("e2"));
  assert.ok(checkDrawing(partial).some((i) => i.code === "PARTIAL_FLOW" && i.severity === "unchecked"));
});
