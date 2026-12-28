import { strict as assert } from "node:assert";
import { test } from "node:test";
import { createArrow, editArrowEnd, nothing, putText, shiftSelection } from "../src/chemistry";
import { decodeDrawing, encodeDrawing } from "../src/document";
import { EMPTY, addCharge, addRing, deleteChosen, dragBond, pos, setElement, updateArrow } from "../src/octet/edit";
import { ARROW_KINDS, arrowShapes } from "../src/octet/render";
import { drawingView } from "../src/drawing";

function scheme() {
  let mol = addRing(EMPTY, 6, true, { point: [0, 0] });
  mol = dragBond(mol, 0, [-1, 1], { type: 1, stereo: 1 });
  mol = dragBond(mol, 2, [2, 1], { type: 1, stereo: 6 });
  mol = addCharge(setElement(mol, 6, "N"), 6, 1);
  mol = setElement(mol, 7, "O");
  const [withArrow, id] = createArrow(mol, "equilibrium", [4, 0], [8, 0], true);
  mol = updateArrow(withArrow, id, { ratio: 1.5 });
  mol = putText(mol, "H_{2}O", [4, 0], undefined, { arrow: id, side: "above" });
  mol = putText(mol, "25 °C", [4, 0], undefined, { arrow: id, side: "below" });
  mol = putText(mol, "X^{2+}", [6, -2]);
  return createArrow(mol, "fishhook", pos(mol, 0), [2, 3], true)[0];
}

test("all eleven arrow presets draw a visible SVG shape", () => {
  let mol = EMPTY;
  for (const kind of ARROW_KINDS) mol = createArrow(mol, kind, [0, 0], [3, 0], false)[0];
  const view = drawingView(mol);
  assert.equal(mol.arrows?.length, 11);
  for (const arrow of mol.arrows!) {
    const polygons = arrowShapes(arrow, view.style, 42);
    assert.ok(polygons.some(p => p.length >= 3), arrow.kind);
    assert.ok(polygons.flat(2).every(Number.isFinite), arrow.kind);
  }
});

test("attached arrow moves with its atom, detaches at an empty endpoint, and retains position on deletion", () => {
  const mol = scheme(), arrow = mol.arrows![1];
  const selection = nothing();
  selection.atoms.add(0);
  const moved = shiftSelection(mol, selection, [2, -1]);
  assert.deepEqual(moved.arrows![1].from, [arrow.from[0] + 2, arrow.from[1] - 1]);
  assert.deepEqual(moved.arrows![1].to, arrow.to);
  const detached = editArrowEnd(moved, moved.arrows![1], "from", [-6, 0], true);
  assert.equal(detached.arrows![1].fromOn, undefined);
  const removed = deleteChosen(moved, new Set([0]), new Set());
  assert.deepEqual(removed.arrows![1].from, moved.arrows![1].from);
  assert.equal(removed.arrows![1].fromOn, undefined);
});

for (const format of ["ghostpen", "cdxml", "cdx"] as const) {
  test(format + " reopens stereobonds, formatted captions and edited arrow geometry", () => {
    const mol = scheme();
    const encoded = encodeDrawing(mol, format);
    const decoded = decodeDrawing(encoded, format).mol;
    assert.equal(decoded.atoms.length, mol.atoms.length);
    assert.equal(decoded.bonds.length, mol.bonds.length);
    assert.ok(decoded.bonds.some(b => b.stereo === 1));
    assert.ok(decoded.bonds.some(b => b.stereo === 6));
    assert.ok(decoded.atoms.some(a => a.label === "N" && a.charge === 1));
    const equilibrium = decoded.arrows?.find(a => a.kind === "equilibrium");
    const fishhook = decoded.arrows?.find(a => a.kind === "fishhook");
    assert.ok(equilibrium);
    assert.ok(fishhook);
    assert.ok(Math.abs((equilibrium.ratio ?? 0) - 1.5) < 1e-3);
    assert.ok(Math.abs((fishhook.bend ?? 0) - .26) < .01);
    assert.ok(decoded.captions?.some(c => c.text === "H2O" && c.runs?.some(r => r.script === "sub") && c.on?.side === "above"));
    assert.ok(decoded.captions?.some(c => c.text === "25 °C" && c.on?.side === "below"));
    assert.ok(decoded.captions?.some(c => c.text === "X2+" && c.runs?.some(r => r.script === "super")));
    if (format === "ghostpen") assert.deepEqual(fishhook.fromOn, { atom: 0 });
  });
}
