import { test } from "node:test";
import assert from "node:assert/strict";
import { context } from "../src/cli/protocol";
import { applyStyle } from "../src/cli/styleOps";
import { decodeDrawing, encodeDrawing } from "../src/document";
import { reconcileEditor } from "../src/editorState";
import { drawingView, fromPixels } from "../src/drawing";
import { run } from "../src/cli";
import { darzensExample } from "../src/cli/mechanismExample";
import { decode } from "../src/cli/query";
import { QUICK_STYLE } from "../src/octet/docstyle";
import { pos } from "../src/octet/edit";
import type { Mol } from "../src/octet/render";

const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-8, a + " != " + b);
const apply = (mol: Mol, op: object) => applyStyle(mol, op, context());
function drawing(): Mol {
  return reconcileEditor(undefined, {
    atoms: [
      { gpId: "a", label: "O", location: [0, 0, 0] },
      { gpId: "b", label: "C", location: [1, 0, 0] },
      { gpId: "c", label: "C", location: [1, 1, 0] },
      { gpId: "d", label: "N", location: [7, 0, 0] },
    ],
    bonds: [
      { gpId: "ab", atoms: [0, 1], type: 2 },
      { gpId: "bc", atoms: [1, 2], type: 1 },
    ],
    arrows: [
      { id: 1, gpId: "r1", kind: "reaction", from: [3, 0], to: [5, 0] },
      { id: 2, gpId: "e1", kind: "curved", bend: 0.3, from: [0.5, 0], to: [-0.2, 0],
        fromOn: { bond: [0, 1] }, toOn: { atom: 0 } },
    ],
    captions: [
      { id: 3, gpId: "note", text: "heat", x: 4, y: 0.5, on: { arrow: 1, side: "above" } },
    ],
  });
}

test("document style and targeted overrides survive native save without changing other objects", () => {
  const old = drawing();
  const base = apply(old, { op: "style.set", bondMm: 3.81, linePt: 0.55, captionPt: 5.5, labelPt: 6, spacingPct: 18 });
  close(base.style!.bond, 10.8);
  assert.equal(old.style, undefined);
  assert.equal(QUICK_STYLE.bond, 14.4);
  const next = apply(base, { op: "style.set", atoms: ["a"], bonds: ["ab"], captions: ["note"], arrows: ["e1"],
    linePt: 0.4, labelPt: 7, captionPt: 5, spacingPct: 20 });
  const saved = decodeDrawing(encodeDrawing(next, "ghostpen"), "ghostpen").mol;
  assert.equal(saved.style!.labelSize, 6);
  assert.equal(saved.style!.captionSize, 5.5);
  assert.equal(saved.style!.line, 0.55);
  assert.equal(saved.atoms[0].size, 7);
  assert.equal(saved.atoms[1].size, undefined);
  assert.equal(saved.captions![0].size, 5);
  assert.equal(saved.bonds[0].line, 0.4);
  assert.equal(saved.bonds[0].spacing, 20);
  assert.equal(saved.bonds[1].line, undefined);
  assert.equal(saved.arrows![0].width, undefined);
  assert.equal(saved.arrows![1].width, 0.4);
  assert.equal(base.atoms[0].size, undefined);
});

test("a single bond's length translates just one branch, preserving labels, angles and ties", () => {
  const old = drawing();
  const next = apply(old, { op: "bond.length", bond: "ab", lengthMm: 7.62 });
  close(pos(next, 0)[0], 0);
  close(pos(next, 1)[0], 1.5);
  close(pos(next, 2)[0], 1.5);
  close(pos(next, 2)[1], 1);
  close(next.arrows![1].from[0], 0.75);
  assert.deepEqual(next.arrows![1].fromOn, { bond: [0, 1] });
  assert.deepEqual(next.bonds, old.bonds);
  assert.deepEqual(next.atoms[3], old.atoms[3]);
  const other = apply(old, { op: "bond.length", bond: "ab", lengthMm: 7.62, fixed: "b" });
  close(pos(other, 0)[0], -0.5);
  close(pos(other, 1)[0], 1);
  const byStyle = apply(old, { op: "style.set", bonds: ["ab"], bondMm: 7.62, linePt: 0.42 });
  close(pos(byStyle, 2)[0], 1.5);
  assert.equal(byStyle.bonds[0].line, 0.42);
  assert.throws(() => apply(old, { op: "bond.length", bond: "ab", lengthMm: 5, fixed: "d" }), /端点/);
  const ring: Mol = { ...old, bonds: [...old.bonds, { gpId: "ca", atoms: [2, 0], type: 1 }] };
  assert.throws(() => apply(ring, { op: "bond.length", bond: "ab", lengthMm: 4 }), /环上/);
});

test("rigid turn and a geometry scale carry explicit marks and both ends of an internal arrow", () => {
  const old = drawing();
  old.atoms[0].angles = { charge: 0 };
  old.atoms[0].gpDots = [{ id: "dot1", offset: [0.5, 0] }];
  const next = apply(old, { op: "layout.transform", molecules: ["a"], pivot: [0, 0], degrees: 90, scale: 2, delta: [2, 3] });
  close(pos(next, 1)[0], 2);
  close(pos(next, 1)[1], 5);
  assert.deepEqual(next.atoms[3], old.atoms[3]);
  assert.equal(next.atoms[0].angles!.charge, 90);
  close(next.atoms[0].gpDots![0].offset![1], 0.5);
  close(next.arrows![1].from[1], 4);
  assert.deepEqual(next.arrows![1].toOn, { atom: 0 });
  assert.deepEqual(next.arrows![0], old.arrows![0]);
});

test("step layout keeps reaction conditions and only changes that step's appearance", () => {
  const old = drawing();
  old.gpMechanism = { steps: [{ id: "s1", mode: "define", complete: false, reactants: ["a", "b", "c"],
    products: ["d"], arrows: ["r1", "e1"], changes: [], baseline: [], copies: [], mapping: [] }] };
  old.atoms.push({ gpId: "other", label: "I", location: [8, 0, 0] });
  const moved = apply(old, { op: "layout.transform", step: 1, delta: [-2, -4] });
  assert.deepEqual(pos(moved, 3), [5, -4]);
  assert.deepEqual(moved.arrows![0].to, [3, -4]);
  assert.equal(moved.captions![0].on!.arrow, 1);
  const styled = apply(moved, { op: "style.set", step: "s1", labelPt: 8, linePt: 0.4, captionPt: 6 });
  assert.equal(styled.captions![0].size, 6);
  assert.equal(styled.bonds[0].line, 0.4);
  assert.equal(styled.arrows![0].width, 0.4);
  assert.deepEqual(styled.atoms[4], old.atoms[4]);
  assert.deepEqual(styled.gpMechanism, old.gpMechanism);
});

test("empty or mismatched scopes, partial structures and invalid sizes fail instead of falling back to global", () => {
  const old = drawing();
  for (const params of [
    { atoms: [], labelPt: 5 }, { arrows: ["r1"], labelPt: 6 }, { bonds: ["bad"], linePt: 1 },
    { labelPt: null }, { spacingPct: -1 }, { bondMm: Infinity }, { linePt: "2" }, {},
  ]) assert.throws(() => apply(old, { op: "style.set", ...params }));
  for (const params of [
    { atoms: ["b"], degrees: 90 }, { arrows: ["e1"], delta: [1, 0] }, { delta: [1, 2] },
    { molecules: ["a"], scale: -1 }, { molecules: ["a"], degrees: "20" }, { captions: ["note"], delta: [1,0] },
  ]) assert.throws(() => apply(old, { op: "layout.transform", ...params }));
});

test("a lone pair at an explicit angle still owns the arrow tail after a local or global font change", () => {
  const mol = drawing();
  mol.atoms[0].pairs = 1;
  mol.atoms[0].angles = { pair0: 90 };
  const mark = (m: Mol) => fromPixels(drawingView(m).molecule.electrons.find((e) => e.atom === 0 && e.key === "pair0")!.at);
  const arrow = mol.arrows![1];
  arrow.fromOn = { atom: 0, pair: "pair0" };
  arrow.from = mark(mol);
  for (const scope of [{}, { atoms: ["a"] }]) {
    const resized = apply(mol, { op: "style.set", labelPt: 15, ...scope });
    assert.notDeepEqual(mark(resized), arrow.from);
    close(resized.arrows![1].from[1], mark(resized)[1]);
    assert.equal(resized.atoms[0].angles!.pair0, 90);
  }
});

test("a step selector cannot silently change an object shared with another step", () => {
  const mol = drawing();
  const step = { id: "s1", mode: "define" as const, complete: false, reactants: ["a", "b", "c"],
    products: ["d"], arrows: ["r1", "e1"], changes: [], baseline: [], copies: [], mapping: [] };
  mol.gpMechanism = { steps: [step, { ...step, id: "s2", reactants: ["d"], products: ["a","b","c"], arrows: [] }] };
  assert.throws(() => apply(mol, { op: "layout.transform", step: 1, delta: [2, 3] }), /共享对象/);
  assert.throws(() => apply(mol, { op: "style.set", step: 1, labelPt: 7 }), /共享对象/);
  // Specific IDs are an explicit request for a shared object.
  assert.equal(apply(mol, { op: "style.set", atoms: ["a"], labelPt: 7 }).atoms[0].size, 7);
  assert.equal(apply(mol, { op: "style.set", step: 1, captionPt: 7 }).captions![0].size, 7);
});

test("moving adjacent rows independently leaves the previous step's lone pair arrows exactly in place", async () => {
  const ops = [
    { op: "style.set", bondMm: 4.3, labelPt: 7, captionPt: 5.1, linePt: 0.51, spacingPct: 19 },
    ...darzensExample().ops,
    { op: "layout.transform", step: "s2", delta: [0, 0.62] },
    { op: "layout.transform", step: "s3", delta: [0, 1.24] },
  ];
  const saved = await run({ cmd: "new", args: [], flags: { out: "x.ghostpen", ops: "-" }, version: "test", batch: { version: 1, ops } });
  assert.ok(saved.file, JSON.stringify(saved.report.error));
});

test("the CLI resolves batch aliases, resizes a branch and keeps wedge direction after rotation", async () => {
  const ops = [
    {
      op: "molecule.add", offset: [0,0],
      atoms: [
        { label: "C", as: "c", point: [0,0] }, { label: "F", as: "f", point: [1,0] },
        { label: "Cl", point: [-0.5,0.87] }, { label: "Br", point: [-0.5,-0.87] },
      ],
      bonds: [{ atoms: [0,1], as: "cf", stereo: 1 }, { atoms: [0,2] }, { atoms: [0,3] }],
    },
    { op: "style.set", bondMm: 4.3, labelPt: 7 },
    { op: "bond.length", bond: "cf", fixed: "c", lengthMm: 6.45 },
    { op: "layout.transform", molecules: ["f"], pivot: [0,0], degrees: 90 },
  ];
  const saved = await run({ cmd:"new", args:[], flags: {out:"x.ghostpen", ops:"-"}, version:"test", batch: { version:1, ops } });
  assert.ok(saved.file, JSON.stringify(saved.report));
  const m = decodeDrawing(decode(saved.file), "ghostpen").mol;
  assert.deepEqual(pos(m, 0), [0,0]);
  assert.deepEqual(pos(m, 1), [0,1.5]);
  assert.equal(m.bonds[0].stereo, 1);
  assert.deepEqual(m.bonds[0].atoms, [0,1]);
});
