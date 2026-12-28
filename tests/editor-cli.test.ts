import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import templates from "../templates/mechanisms.json";
import { decodeDrawing, encodeDrawing } from "../src/document";
import { slotsIn } from "../src/commands";
import type { Mol } from "../src/octet/render";
import { context } from "../src/cli/protocol";
import { inspect } from "../src/cli/query";
import { reverseArrow } from "../src/chemistry";
import { reconcileEditor } from "../src/editorState";
import { rotateTerminal } from "../src/gestures";
import { addRing, EMPTY } from "../src/octet/edit";
import { applyEdit } from "../src/cli/editor";
import type { Context } from "../src/cli/types";

function editor() {
  const ctx: Context = {
    issues: [],
    aliases: new Map(),
    bind(key, id) {
      if (this.aliases.has(key)) throw Error("Duplicate alias");
      this.aliases.set(key, id);
    },
    resolve(key) {
      return this.aliases.get(key) ?? key;
    },
    id(m, name, kind) {
      const id = this.resolve(name);
      const ids =
        kind === "caption"
          ? m.captions?.map((c) => c.gpId)
          : (kind === "atom" ? m.atoms : kind === "bond" ? m.bonds : m.arrows)?.map((a) => a.gpId);
      if (!ids?.includes(id)) throw Error("Unknown " + kind);
      return id;
    },
    template(id) {
      const doc = templates.find((t) => t.id === id)!.document;
      return decodeDrawing(new TextEncoder().encode(JSON.stringify(doc)), "ghostpen").mol;
    },
  };
  let mol: Mol = { atoms: [], bonds: [] };
  return {
    ctx,
    get mol() {
      return mol;
    },
    async run(op: object) {
      mol = await applyEdit(mol, op, ctx);
      return mol;
    },
  };
}

test("mapped SMILES, MOL and atom aliases can drive subsequent edits", async (t) => {
  // Run the browser Indigo binary offline. Only redirect its local wasm read.
  const globals = globalThis as any;
  const previous = { self: globals.self, location: globals.location, fetch: globals.fetch };
  t.after(() => Object.assign(globals, previous));
  globals.self = globalThis;
  globals.location = { origin: "file://" };
  globals.fetch = async (path: URL) => {
    assert.equal(path.protocol, "file:");
    assert.match(path.pathname, /\/indigo-ketcher-norender-[\d.]+\.wasm$/);
    return new Response(await readFile(path), { headers: { "Content-Type": "application/wasm" } });
  };
  const e = editor();
  await e.run({ op: "molecule.add", as: "ketone", smiles: "[CH3:1][C:2](=[O:3])[CH3:4]" });
  await e.run({ op: "atom.set", atom: "ketone:3", pairs: 2 });
  assert.equal(e.mol.atoms.find((a) => a.label === "O")?.pairs, 2);
  const molfile = [
    "test",
    "  GhostPen",
    "",
    "  2  1  0  0  0  0            999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.0000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "M  END",
    "",
  ].join("\n");
  const m = await e.run({ op: "molecule.add", molfile });
  assert.equal(m.atoms.length, 6);
  assert.equal(m.bonds.length, 4);
  await assert.rejects(e.run({ op: "molecule.add", smiles: "CC>>CO" }));
  await assert.rejects(e.run({ op: "molecule.add", molfile: molfile + "$$$$\n" + molfile }));
  await assert.rejects(e.run({ op: "molecule.add", as: "bad", smiles: "[OH:2][CH3:2]" }));
});

test("graph input, curve anchors, free electron, reaction conditions and caption edits", async () => {
  const e = editor();
  await e.run({
    op: "molecule.add",
    as: "a",
    atoms: [
      { label: "O", map: 1, point: [0, 0], pairs: 1 },
      { label: "C", as: "carbon", point: [1, 0] },
    ],
    bonds: [{ atoms: [0, 1], order: 1, as: "co" }],
  });
  await e.run({
    op: "arrow.create",
    kind: "curved",
    from: { atom: "a:1", pair: "pair0" },
    to: { bond: "co" },
    as: "e",
  });
  assert.deepEqual(e.mol.arrows![0].fromOn, { atom: 0, pair: "pair0" });
  assert.deepEqual(e.mol.arrows![0].toOn, { bond: [0, 1] });
  await e.run({ op: "electron.add", atom: "carbon", as: "dot" });
  await e.run({ op: "arrow.setAnchor", arrow: "e", end: "to", atom: "carbon", dot: "dot" });
  assert.deepEqual(e.mol.arrows![0].toOn, { atom: 1, pair: "dot-" + e.ctx.resolve("dot") });
  await e.run({ op: "arrow.create", kind: "reaction", from: [2, 0], to: [6, 0], as: "rxn" });
  await e.run({ op: "condition.add", arrow: "rxn", side: "above", text: "NaOH", as: "base" });
  await e.run({ op: "text.set", caption: "base", text: "KOH" });
  assert.equal(e.mol.captions![0].on?.arrow, e.mol.arrows![1].id);
  assert.equal(e.mol.captions![0].text, "KOH");
  await assert.rejects(e.run({ op: "arrow.create", kind: "curved", from: [0, 0], to: [0, 0] }));
  await assert.rejects(e.run({ op: "arrow.create", kind: "reaction", from: { atom: "a:1" }, to: [2, 0] }));
  await assert.rejects(e.run({ op: "selection.move", atoms: ["absent"], delta: [1, 2] }));
});

test("breaking a bond and removing an atom never silently prune adjacent carbon", async () => {
  const e = editor();
  await e.run({ op: "atom.add", label: "C", point: [0, 0], as: "a" });
  await e.run({ op: "atom.add", label: "C", point: [1, 0], as: "b" });
  const connect = { op: "bond.add", from: "a", to: "b" };
  await e.run({ ...connect, as: "ab" });
  await e.run({ op: "bond.set", bond: "ab", order: 2 });
  assert.equal(e.mol.bonds[0].type, 2);
  await assert.rejects(e.run(connect));
  await e.run({ op: "bond.delete", bond: "ab" });
  assert.equal(e.mol.atoms.length, 2);
  await e.run(connect);
  await e.run({ op: "atom.delete", atom: "a" });
  assert.deepEqual(
    e.mol.atoms.map((a) => a.gpId),
    [e.ctx.resolve("b")]
  );
  assert.equal(e.mol.bonds.length, 0);
});

test("group replacement is local by default and slot scope is explicit", async () => {
  const e = editor();
  const m = await e.run({ op: "template.insert", template: "sn1" });
  const { roots, indices } = slotsIn(m).find((g) => g.roots.length > 1 && g.slot.slotId.startsWith("R"))!;
  const target = roots[0].gpSlot!.occurrenceId;
  const local = await e.run({ op: "group.replace", target, value: "Ph" });
  assert.equal(local.atoms[indices[0]].text, "Ph");
  assert.deepEqual(local.atoms[indices[1]], roots[1]);
  const all = await e.run({ op: "group.replace", target, value: "Me", scope: "slot" });
  for (const i of indices) assert.equal(all.atoms[i].text, "Me");
  await assert.rejects(e.run({ op: "group.replace", target: "wrong", value: "Ph" }));
});

test("graph errors are rejected before adding anything", async () => {
  const e = editor();
  const op = { op: "molecule.add", atoms: [{ label: "O" }, { label: "C" }] };
  for (const bond of [{ atoms: [0, 0] }, { atoms: [0, 2] }, { atoms: [0, 1], order: -1 }])
    await assert.rejects(e.run({ ...op, bonds: [bond] }));
  assert.equal(e.mol.atoms.length, 0);
  const auto = await e.run({ ...op, bonds: [{ atoms: [0, 1] }] });
  const [a, b] = auto.atoms.map((a) => a.location);
  assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.9);
});

test("selection safety, typed groups and editable hand-drawn mechanism paths", async () => {
  const e = editor();
  await assert.rejects(e.run({ op: "atom.set", atom: "missing", charge: 1 }));
  await e.run({
    op: "molecule.add",
    as: "p",
    atoms: [
      { label: "P", as: "p1", point: [0, 0] },
      { label: "Ph", as: "ph", point: [1, 0] },
    ],
    bonds: [{ atoms: [0, 1], stereo: 1 }],
  });
  assert.equal(e.mol.atoms[1].text, "Ph");
  await assert.rejects(e.run({ op: "bond.set", bond: ["p1", "ph"], order: 2 }));
  await e.run({ op: "bond.set", bond: ["ph", "p1"], order: 2, stereo: 0 });
  assert.equal(e.mol.bonds[0].type, 2);
  await assert.rejects(e.run({ op: "scheme.clean", atoms: ["p1"] }));
  await e.run({
    op: "arrow.create",
    kind: "fishhook",
    from: { atom: "p1" },
    to: { bond: ["p1", "ph"] },
    samples: [
      [0, 1],
      [1, 1],
    ],
    as: "a",
  });
  await e.run({ op: "arrow.editNode", arrow: "a", index: 0, part: "split", t: 0.5 });
  await e.run({ op: "arrow.editNode", arrow: "a", index: 1, part: "at", point: [0.1, 1] });
  assert.deepEqual(e.mol.arrows![0].curve!.points[1].at, [0.1, 1]);
  await e.run({ op: "arrow.setHead", arrow: "a", kind: "double" });
  assert.equal(e.mol.arrows![0].kind, "double");
  const next = await e.run({ op: "selection.move", atoms: ["p1", "ph"], delta: [1, 2] });
  assert.deepEqual(next.atoms[0].location, [1, 2, 0]);
  assert.deepEqual(next.arrows![0].fromOn, { atom: 0 });
  assert.deepEqual(next.arrows![0].toOn, { bond: [0, 1] });
  await assert.rejects(e.run({ op: "selection.move", arrows: ["a"], delta: [1, 1] }));
  await e.run({ op: "arrow.create", kind: "reaction", from: [2, 0], to: [6, 0], as: "rxn" });
  await e.run({ op: "condition.add", arrow: "rxn", side: "below", text: "NaOH", as: "base" });
  await assert.rejects(e.run({ op: "selection.move", captions: ["base"], delta: [2, 1] }));
  await assert.rejects(e.run({ op: "arrow.delete", arrow: "rxn" }));
  const result = await e.run({ op: "selection.delete", arrows: ["rxn"], captions: ["base"] });
  assert.equal(result.arrows?.length, 1);
  assert.equal(result.captions?.length, 0);
});

test("lone-pair angles affect the anchored path, including later atom edits", async () => {
  const e = editor();
  await e.run({ op: "molecule.add", atoms: [{ label: "O", as: "o", point: [0, 0], pairs: 1, angles: { pair0: 90 } }] });
  await e.run({ op: "arrow.create", kind: "curved", from: { atom: "o", pair: "pair0" }, to: [2, 0] });
  assert.ok(e.mol.arrows![0].from[1] > 0);
  const edited = await e.run({ op: "atom.set", atom: "o", angles: { pair0: -90 } });
  assert.ok(edited.arrows![0].from[1] < 0);
  await assert.rejects(e.run({ op: "atom.set", atom: "o", angles: { pair4: 45 } }));
  await assert.rejects(e.run({ op: "atom.set", atom: "o", angles: { pair0: "45" } }));
});

test("ChemDraw exchange labels a paired carbanion without changing the native sketch", async () => {
  const e = editor();
  const m = await e.run({
    op: "molecule.add",
    atoms: [
      { label: "C", point: [0, 0], charge: -1, pairs: 1, angles: { pair0: 90 } },
      { label: "C", point: [-0.86, -0.5] },
      { label: "Br", point: [0.86, -0.5] },
    ],
    bonds: [{ atoms: [0, 1] }, { atoms: [0, 2] }],
  });
  const native = encodeDrawing(m, "ghostpen");
  for (const fmt of ["cdxml", "cdx"] as const) {
    const raw = encodeDrawing(m, fmt);
    if (fmt === "cdxml") {
      const xml = new TextDecoder().decode(raw);
      assert.match(xml, /<n\s[^>]*Charge="-1"[^>]*NumHydrogens="1"[^>]*>[\s\S]*?>CH<\/s>/);
    }
    const c = decodeDrawing(raw, fmt).mol.atoms[0];
    assert.equal(c.charge, -1);
    assert.equal(c.pairs, 1);
    assert.equal(c.radical, undefined);
  }
  assert.deepEqual(encodeDrawing(m, "ghostpen"), native);
});

test("ChemDraw exchange keeps every lone-pair symbol, with compact boxes for neighbouring pairs", async () => {
  const e = editor();
  const m = await e.run({
    op: "molecule.add",
    atoms: [
      { label: "O", point: [0, 0], charge: -1, pairs: 3, angles: { pair0: 160, pair1: 96, pair2: 36 } },
      { label: "C", point: [-0.86, -0.5] },
    ],
    bonds: [{ atoms: [0, 1] }],
  });
  const xml = new TextDecoder().decode(encodeDrawing(m, "cdxml"));
  const pairs = xml.match(/<graphic\s[^>]*SymbolType="LonePair"[^>]*>/g)!;
  assert.equal(pairs.length, 3);
  for (const p of pairs) {
    const [x, , v] = /BoundingBox="([^"]+)"/.exec(p)![1].split(" ").map(Number);
    assert.ok(Math.abs(x - v - 4.5) < 0.01);
  }
  for (const fmt of ["cdxml", "cdx"] as const) {
    const imported = decodeDrawing(encodeDrawing(m, fmt), fmt).mol;
    assert.equal(imported.atoms[0].pairs, 3);
    assert.equal(imported.atoms[0].radical, undefined);
  }
});

test("CLI ring fusion, fixed-length rotation, wedge direction and arrow styling match the editor", async () => {
  const ctx = context();
  let m = await applyEdit(EMPTY, {op:"atom.add",label:"C",point:[0,0],as:"a"},ctx);
  m = await applyEdit(m,{op:"atom.add",label:"C",point:[1,0],as:"b"},ctx);
  m = await applyEdit(m,{op:"bond.add",from:"a",to:"b",stereo:1,as:"k"},ctx);
  const rev = await applyEdit(m,{op:"bond.reverse",bond:"k"},ctx);
  assert.deepEqual(rev.bonds[0].atoms,[1,0]);
  assert.equal(rev.bonds[0].gpId,m.bonds[0].gpId);
  m = await applyEdit(m,{op:"bond.set",bond:"k",stereo:0},ctx);
  await assert.rejects(applyEdit(m,{op:"bond.reverse",bond:"k"},ctx));
  const rotated = await applyEdit(m,{op:"bond.rotate",atom:"b",toward:[0,4]},ctx);
  assert.deepEqual(rotated, reconcileEditor(m,rotateTerminal(m,1,[0,4])));
  assert.deepEqual(rotated.atoms[1].location,[0,1,0]);
  const ring = await applyEdit(m,{op:"ring.add",size:6,bond:"k",toward:[0,-2]},ctx);
  assert.deepEqual(ring.atoms.map(a=>a.location),addRing(m,6,false,{bond:0,toward:[0,-2]}).atoms.map(a=>a.location));
  assert.equal(ring.bonds[0].gpId,m.bonds[0].gpId);
  await assert.rejects(applyEdit(ring,{op:"bond.rotate",atom:"a",toward:[1,0]},ctx));
  await assert.rejects(applyEdit(m,{op:"ring.add",size:12,point:[0,0]},ctx));
  const attached = await applyEdit(m,{op:"ring.add",size:5,atom:"a"},ctx);
  assert.equal(attached.atoms.length,6);
  const line = await applyEdit(m,{op:"arrow.create",kind:"reaction",from:[2,0],to:[4,0],as:"r"},ctx);
  const styled = await applyEdit(line,{op:"arrow.style",arrow:"r",style:"dashed",start:"left",end:"full"},ctx);
  const reopened = decodeDrawing(encodeDrawing(styled,"ghostpen"),"ghostpen").mol;
  assert.equal(reopened.arrows![0].style,"dashed");
  assert.equal(reopened.arrows![0].start,"left");
  await assert.rejects(applyEdit(line,{op:"arrow.style",arrow:"r",ratio:2},ctx));
  const eq = await applyEdit(styled,{op:"arrow.style",arrow:"r",kind:"equilibrium",ratio:2},ctx);
  assert.equal(eq.arrows![0].kind,"equilibrium");
  assert.equal(eq.arrows![0].ratio,2);
});

test("desktop bond continuation, mark remapping, explicit detach and destructive eraser", async () => {
  const ctx = context();
  let m = await applyEdit(EMPTY,{op:"atom.add",label:"O",as:"oxygen",point:[0,0]},ctx);
  m = await applyEdit(m,{op:"bond.draw",from:"oxygen"},ctx);
  assert.equal(m.bonds.length,1);
  const snaps = await applyEdit(m,{op:"bond.draw",from:[7.02,.01],to:[8.03,.02],grid:"square"},ctx);
  assert.deepEqual(snaps.atoms.slice(-2).map(a=>a.location.slice(0,2)),[[7,0],[8,0]]);
  await assert.rejects(applyEdit(m,{op:"bond.draw",from:"oxygen",grid:"wrong"},ctx));
  const pair = {op:"atom.mark",atom:"oxygen",mark:"pair",action:"place"};
  m = await applyEdit(m,{...pair,point:[0,1]},ctx);
  m = await applyEdit(m,{...pair,point:[0,-1]},ctx);
  m = await applyEdit(m,{op:"arrow.create",kind:"curved",as:"e",from:{atom:"oxygen",pair:"pair1"},to:[3,0]},ctx);
  const kept = m.atoms[0].gpPairs!.pair1;
  m = await applyEdit(m,{...pair,action:"erase",mark:"pair0"},ctx);
  assert.equal(m.atoms[0].gpPairs!.pair0,kept);
  assert.equal((m.arrows![0].fromOn as any).pair,"pair0");
  await assert.rejects(applyEdit(m,{...pair,action:"erase",mark:"pair1"},ctx));
  await assert.rejects(applyEdit(m,{...pair,mark:"charge",delta:0},ctx));
  m = await applyEdit(m,{...pair,action:"move",mark:"pair0",point:[.5,1],snap:true},ctx);
  assert.equal(m.atoms[0].angles!.pair0 % 15,0);
  const before = m.arrows![0].from;
  m = await applyEdit(m,{op:"arrow.detach",arrow:"e"},ctx);
  assert.equal(m.arrows![0].fromOn,undefined);
  assert.deepEqual(m.arrows![0].from,before);
  const erased = await applyEdit(m,{op:"selection.erase",bonds:[m.bonds[0].gpId]},ctx);
  const strict = await applyEdit(m,{op:"selection.delete",bonds:[m.bonds[0].gpId]},ctx);
  assert.equal(strict.atoms.length,2);
  assert.equal(erased.atoms.length,1);
});

test("a reversed freehand arrow and its duplicate keep the correct anchors", async () => {
  const ctx = context();
  let m = await applyEdit(EMPTY, { op: "atom.add", label: "O", point: [0, 0], as: "a" }, ctx);
  m = await applyEdit(m, { op: "atom.add", label: "C", point: [4, 0], as: "b" }, ctx);
  m = await applyEdit(m, {
    op: "arrow.create", kind: "curved", from: { atom: "a" }, to: { atom: "b" },
    samples: [[1, 1], [2, .3], [3, -1]], as: "e",
  }, ctx);
  const arrow = m.arrows![0];
  const expected = reverseArrow(m, arrow).arrows![0];
  m = await applyEdit(m, { op: "arrow.reverse", arrow: "e" }, ctx);
  const actual = m.arrows![0];
  assert.equal(actual.gpId, arrow.gpId);
  assert.deepEqual(actual.curve, expected.curve);
  assert.deepEqual(actual.toOn, arrow.fromOn);
  m = await applyEdit(m, {
    op: "selection.duplicate", atoms: ["a", "b"], arrows: ["e"], delta: [6, 0],
  }, ctx);
  const reopened = decodeDrawing(encodeDrawing(m, "ghostpen"), "ghostpen").mol;
  const [first, second] = reopened.arrows!;
  assert.notEqual(first.gpId, second.gpId);
  assert.deepEqual(second.toOn, { atom: 2 });
  assert.deepEqual(second.fromOn, { atom: 3 });
});

test("old shapes can be inspected, moved, duplicated and erased by saved ID", async () => {
  const ctx = context();
  const drawing = reconcileEditor(undefined, { ...EMPTY, shapes: [{ id: 1, kind: "box", from: [0, 0], to: [2, 2] }] });
  const data = JSON.parse(new TextDecoder().decode(encodeDrawing(drawing, "ghostpen")));
  delete data.editor.shapes;
  const old = new TextEncoder().encode(JSON.stringify(data));
  const legacy = () => decodeDrawing(old, "ghostpen").mol;
  let m = legacy();
  const id = inspect(m, {}).shapes[0].id;
  assert.ok(id);
  assert.equal(id, legacy().shapes![0].gpId);
  m = await applyEdit(m, { op: "selection.move", shapes: [id], delta: [1, 1] }, ctx);
  m = await applyEdit(m, { op: "selection.duplicate", shapes: [id], delta: [3, 3] }, ctx);
  assert.equal(m.shapes!.length, 2);
  assert.equal(m.shapes![0].gpId, id);
  assert.notEqual(m.shapes![1].gpId, id);
  assert.deepEqual(m.shapes![0].from, [1, 1]);
  assert.deepEqual(m.shapes![1].from, [4, 4]);
  m = await applyEdit(m, { op: "selection.erase", shapes: [id] }, ctx);
  assert.equal(m.shapes!.length, 1);
  assert.deepEqual(m.shapes![0].from, [4, 4]);
});
