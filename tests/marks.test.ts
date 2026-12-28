import { strict as assert } from "node:assert";
import { test } from "node:test";
import { createArrow } from "../src/chemistry";
import { decodeDrawing, encodeDrawing } from "../src/document";
import { drawingView } from "../src/drawing";
import { eraseAtomMark, markPosition, moveAtomMark, placeCharge, placePair } from "../src/marks";
import { EMPTY, atomAt, bondAt, withAtom } from "../src/octet/edit";

const oxygen = withAtom(EMPTY, [0, 0], "O")[0];

test("a charge follows its atom and can move or disappear independently", () => {
  const placed = placeCharge(oxygen, 0, -1, [-1, -.5]);
  assert.equal(placed.atoms[0].charge, -1);
  assert.deepEqual(placed.atoms[0].sign?.at, [-1, -.5]);
  const moved = moveAtomMark(placed, { atom: 0, mark: "charge" }, [1, -1], false);
  assert.deepEqual(moved.atoms[0].sign?.at, [1, -1]);
  assert.equal(moved.atoms[0].charge, -1);
  assert.equal(eraseAtomMark(moved, { atom: 0, mark: "charge" }).atoms[0].charge, undefined);
});

test("a curved arrow follows a repositioned lone pair and remains in place when it is erased", () => {
  const mol = placePair(placePair(oxygen, 0, [-1, 0]), 0, [0, 1]);
  const marks = drawingView(mol).molecule.electrons;
  const start = markPosition(marks, 0, "pair1")!;
  const [drawing] = createArrow(mol, "curved", start, [2, 2], true, { marks, atom: atomAt, bond: bondAt });
  assert.deepEqual(drawing.arrows![0].fromOn, { atom: 0, pair: "pair1" });
  const moved = moveAtomMark(drawing, { atom: 0, mark: "pair1" }, [0, -1], false);
  const expected = markPosition(drawingView(moved).molecule.electrons, 0, "pair1")!;
  assert.ok(Math.hypot(moved.arrows![0].from[0] - expected[0], moved.arrows![0].from[1] - expected[1]) < 1e-8);
  const reindexed = eraseAtomMark(moved, { atom: 0, mark: "pair0" });
  assert.deepEqual(reindexed.arrows![0].fromOn, { atom: 0, pair: "pair0" });
  const removed = eraseAtomMark(reindexed, { atom: 0, mark: "pair0" });
  assert.equal(removed.arrows![0].fromOn, undefined);
  assert.deepEqual(removed.arrows![0].from, reindexed.arrows![0].from);
});

for (const format of ["ghostpen", "cdx", "cdxml"] as const) {
  test(format + " retains the charge position, lone pair and its arrow anchor", () => {
    const marked = placePair(placeCharge(oxygen, 0, -1, [-1.4, -.65]), 0, [1, 0]);
    const marks = drawingView(marked).molecule.electrons;
    const [drawing] = createArrow(marked, "fishhook", markPosition(marks, 0, "pair0")!, [2, 2], true,
      { marks, atom: atomAt, bond: bondAt });
    const { mol } = decodeDrawing(encodeDrawing(drawing, format), format);
    assert.equal(mol.atoms[0].charge, -1);
    assert.ok(Math.abs(mol.atoms[0].sign!.at![0] + 1.4) < .03);
    assert.ok(Math.abs(mol.atoms[0].sign!.at![1] + .65) < .03);
    assert.equal(mol.atoms[0].pairs, 1);
    assert.deepEqual(mol.arrows![0].fromOn, { atom: 0, pair: "pair0" });
  });
}


test("ChemDraw interchange restores a distant charge only while its compatible sign stays in place", () => {
  const drawing = placeCharge(oxygen, 0, -1, [-1.4, -.65]);
  const xml = new TextDecoder().decode(encodeDrawing(drawing, "cdxml")).replace(/\sOctet="[^"]*"/g, "");
  const reopen = (source: string) => decodeDrawing(new TextEncoder().encode(source), "cdxml").mol.atoms[0];
  assert.match(xml, /GhostPen\/charge-position/);
  assert.deepEqual(reopen(xml).sign?.at, [-1.4, -.65]);

  const moved = xml.replace(/(<graphic[^<>]*BoundingBox=")([^"]+)("[^<>]*SymbolType="Minus")/,
    (_match, start: string, points: string, end: string) =>
      start + points.split(" ").map((n, i) => i % 2 ? Number(n) - 3 : n).join(" ") + end);
  assert.notEqual(moved, xml);
  const atom = reopen(moved);
  assert.equal(atom.charge, -1);
  assert.ok(atom.sign?.at);
  assert.ok(Math.hypot(...atom.sign.at) < .7);
});
