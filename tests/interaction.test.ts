import { strict as assert } from "node:assert";
import { test } from "node:test";
import { createArrow, putText } from "../src/chemistry";
import { decodeDrawing, encodeDrawing } from "../src/document";
import { drawingView } from "../src/drawing";
import { EMPTY, dragBond, pos, withAtom, addRing, type P } from "../src/octet/edit";
import { reconcileEditor } from "../src/editorState";
import * as input from "../src/chemistry";
import * as gestures from "../src/gestures";
import { executeEdit } from "../src/commands";

test("typed P is the palette atom with implicit H, and accepts single and double bonds", () => {
  const typed = input.applyText(EMPTY, { point: [1, 2] }, "P");
  assert.deepEqual(typed, withAtom(EMPTY, [1, 2], "P")[0]);
  for (const type of [1, 2]) {
    const mol = dragBond(typed, 0, [1,1], { type });
    assert.equal(mol.atoms[0].label, "P");
    assert.equal(mol.bonds[0].type, type);
    assert.equal(drawingView(mol).molecule.labels.map(a => a.text).join(""), type === 1 ? "PH2" : "PH");
  }
});

test("group labels and elements retain their connecting bond across local formats", () => {
  for (const text of ["P","O","N","Cl","Br","Me","Ph","Bn","Boc","Et","t-Bu","OMe","CO2Et"]) {
    const m = input.applyText(EMPTY, { point: [0,0] }, text);
    assert.equal(m.atoms.length, 1, text);
    const bonded = dragBond(m, 0, [1,0], { type: 1 });
    for (const format of ["ghostpen","cdxml","cdx"] as const) {
      const read = decodeDrawing(encodeDrawing(bonded, format), format).mol;
      assert.equal(read.atoms[0].text ?? read.atoms[0].label, text, format);
      assert.deepEqual(read.bonds[0].atoms, [0,1]);
    }
  }
});

test("plain text, manual overrides and arrow conditions stay captions, old labels convert explicitly", () => {
  for (const text of ["中文", "notes", "hello world", "25 °C", "H_{2}O", "Xyz"])
    assert.equal(input.applyText(EMPTY, { point: [0,0] }, text).captions?.length, 1, text);
  const old = putText(EMPTY, "P", [2,1]);
  const draft = { point: [2,1] as P, caption: old.captions![0] };
  assert.equal(input.applyText(old, draft, "P", true).captions?.length, 1);
  const made = input.applyText(old, draft, "P", false);
  assert.equal(made.captions?.length ?? 0, 0);
  assert.deepEqual(pos(made, 0), [2,1]);
  assert.equal(made.atoms[0].label, "P");
  const [m, arrow] = createArrow(EMPTY, "reaction", [0,0], [2,0], false);
  const cond = input.applyText(m, { point: [1,1], on: { arrow, side: "above" } }, "P");
  assert.equal(cond.captions?.[0].on?.arrow, arrow);
  assert.equal(input.applyText(cond, { point: [1,1], caption: cond.captions![0] }, "Me").atoms.length, 0);
});

test("retyping on an existing atom preserves its position, identity and connectivity", () => {
  const before = reconcileEditor(undefined, dragBond(EMPTY, [0,0], [1,0]));
  for (const text of ["P","Me"]) {
    const after = input.applyText(before, { point: [.2,.1], atom: 0 }, text);
    assert.equal(after.atoms.length, 2);
    assert.equal(after.atoms[0].text ?? after.atoms[0].label, text);
    assert.equal(after.atoms[0].gpId, before.atoms[0].gpId);
    assert.deepEqual(pos(after, 0), [0,0]);
    assert.deepEqual(after.bonds, before.bonds);
  }
});


test("drag over four screen pixels points a full bond downward at any zoom, long strokes keep length", () => {
  const m = withAtom(EMPTY, [0,0], "P")[0];
  for (const zoom of [.2, 1, 2, 5]) {
    const stroke = (pixels: number) => gestures.drawBond(m, [0,0], [0,-pixels/(42*zoom)], zoom, { type: 2 }, 0);
    assert.ok(pos(stroke(4), 1)[1] > 0);
    for (const d of [5,6,10,11,12,23,84]) {
      const next = stroke(d);
      assert.equal(next.bonds[0].type, 2);
      assert.deepEqual(pos(next, 1), [0,-Math.max(1,d/(42*zoom))]);
    }
  }
});

test("dragging onto another label snaps, starting label is excluded, bond style is preserved", () => {
  const m = withAtom(withAtom(EMPTY, [0,0], "P")[0], [.8,0], "N")[0];
  for (const spec of [{ type: 1 }, { type: 2 }, { type: 3 }, { type: 1, stereo: 1 }, { type: 1, stereo: 6 }]) {
    const closed = gestures.drawBond(m, [0,0], [.78,.05], 1, spec, 0, 1);
    assert.equal(closed.atoms.length, 2);
    assert.deepEqual(closed.bonds[0], { ...spec, atoms: [0,1] });
    const free = gestures.drawBond(m, [.1,0], [.22,-.16], 1, spec, 0, 0);
    assert.ok(Math.hypot(pos(free,2)[0] - .6, pos(free,2)[1] + .8) < 1e-8);
  }
});

test("rotating a terminal atom keeps the pivot, length, electron dot and arrow attachment", () => {
  const m = reconcileEditor(undefined, dragBond(EMPTY, [0,0], [2,0], { type: 2 }));
  const withDot = input.applyText(m, { point: [2,0], atom: 1 }, "O");
  const marked = executeEdit(withDot, { command: "electron.add", atomId: m.atoms[1].gpId!, point: [2,.4] }).mol;
  const before = reconcileEditor(undefined, createArrow(marked, "curved", [2,0], [3,1], true)[0]);
  const next = gestures.rotateTerminal(before, 1, [0,-4]);
  assert.deepEqual(pos(next,0), [0,0]);
  assert.deepEqual(pos(next,1), [0,-2]);
  assert.deepEqual(next.bonds, before.bonds);
  assert.equal(next.atoms[1].gpId, before.atoms[1].gpId);
  assert.deepEqual(next.atoms[1].gpDots, before.atoms[1].gpDots);
  assert.deepEqual(next.arrows![0].from, [0,-2]);
  assert.equal(next.arrows![0].fromOn?.atom, 1);
});

test("rotation refuses rings, internal atoms and a flip across a double bond", () => {
  const ring = addRing(EMPTY, 6, false, { point: [0,0] });
  assert.equal(gestures.rotateTerminal(ring, 1, [1,-3]), ring);
  const chain = dragBond(dragBond(dragBond(EMPTY, [0,0], [1,0], { type: 2 }), 0, [-.5,1]), 1, [1.5,1]);
  assert.equal(gestures.rotateTerminal(chain, 1, [1,-2]), chain);
  assert.equal(gestures.rotateTerminal(chain, 3, [1.5,-1]), chain);
  assert.notEqual(gestures.rotateTerminal(chain, 3, [2,1]), chain);
});

test("straight arrows snap in all four directions through 7 degrees, Alt bypasses snapping", () => {
  const slope = Math.tan(7 * Math.PI / 180);
  for (const sign of [-1,1]) {
    assert.deepEqual(gestures.snapAxis([0,0],[sign,slope],false), [sign,0]);
    assert.deepEqual(gestures.snapAxis([0,0],[-slope,sign],false), [0,sign]);
    const diagonal: P = [sign,slope + .001];
    assert.deepEqual(gestures.snapAxis([0,0],diagonal,false), diagonal);
    assert.deepEqual(gestures.snapAxis([0,0],[sign,.03],true), [sign,.03]);
  }
  const [m] = createArrow(EMPTY, "equilibrium", [0,0], [2,1], false);
  const arrow = m.arrows![0];
  const edited = gestures.moveStraightEnd(m, arrow, "from", [.1, .9], false);
  assert.deepEqual(edited.arrows![0].from, [.1,1]);
  assert.deepEqual(edited.arrows![0].to, arrow.to);
  assert.deepEqual(gestures.moveStraightEnd(m, arrow, "to", [.1,2], true).arrows![0].to, [.1,2]);
});

test("dragging near chemical grid points snaps both ends in drawing coordinates", () => {
  for (const zoom of [.58, 1, 2]) {
    const x = Math.sqrt(3)/2;
    const m = gestures.drawBond(EMPTY, [.03,.01], [x+.04,.52], zoom, { type: 2 }, undefined, undefined, "chemical");
    assert.deepEqual(pos(m,0), [0,0]);
    assert.deepEqual(pos(m,1), [x,.5]);
    assert.equal(m.bonds[0].type, 2);
  }
});

test("square grid uses pointer position on long drags, respects short strokes, Alt and atom priority", () => {
  for (const spec of [{type:1},{type:2},{type:3},{type:1,stereo:1},{type:1,stereo:6}]) {
    const snap = gestures.drawBond(EMPTY,[.12,0],[1.39,0],1,spec,undefined,undefined,"square");
    assert.deepEqual(pos(snap,1), [1.5,0]);
    const free = gestures.drawBond(EMPTY,[.12,0],[1.39,0],1,spec);
    assert.deepEqual(pos(free,0), [.12,0]);
    assert.ok(Math.abs(pos(free,1)[0]-1.39) < 1e-9);
    const m = withAtom(withAtom(EMPTY,[.04,0],"N")[0],[1.45,0],"O")[0];
    const joined = gestures.drawBond(m,[0,0],[1.5,0],1,spec,0,1,"square");
    assert.deepEqual(joined.atoms,m.atoms);
    assert.deepEqual(joined.bonds[0],{...spec,atoms:[0,1]});
    assert.deepEqual(pos(gestures.drawBond(EMPTY,[0,0],[0,.18],1,spec,undefined,undefined,"square"),1),[0,1]);
  }
});
