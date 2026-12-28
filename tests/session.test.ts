import test from "node:test";
import assert from "node:assert/strict";
import { DrawingSession } from "../src/session";
import { nothing } from "../src/chemistry";
import { executeEdit } from "../src/commands";
import { decodeDrawing, encodeDrawing } from "../src/document";

test("one live document protects manual selection, undo, and save acknowledgements", () => {
  const doc = new DrawingSession();
  const blank = doc.state;
  const first = executeEdit(blank.mol, {
    command: "arrow.create", kind: "reaction", from: { point: [0, 0] }, to: { point: [2, 0] }
  }).mol;
  doc.commit(first);
  const drawing = doc.state;
  const choice = { ...nothing(), items: new Set([drawing.mol.arrows![0].id]) };
  doc.select(choice);
  const selected = doc.state;
  assert.notEqual(selected.resultId, drawing.resultId);
  doc.select({ ...choice, items: new Set(choice.items) });
  assert.equal(doc.state, selected);
  assert.equal(doc.saved("a.ghostpen", drawing.version), false);
  assert.equal(doc.dirty, true);
  assert.equal(doc.saved("a.ghostpen", selected.version), true);
  assert.equal(doc.dirty, false);
  const second = executeEdit(selected.mol, {
    command: "arrow.create", kind: "reaction", from: { point: [0, 1] }, to: { point: [2, 1] }
  }).mol;
  doc.commit(second, {actor: "agent"});
  assert.equal(doc.dirty, true);
  assert.equal(doc.state.mol.arrows?.length, 2);
  doc.traverse(true);
  assert.equal(doc.state.mol, selected.mol);
  assert.equal(doc.dirty, false);
  doc.traverse(false);
  assert.equal(doc.state.mol.arrows?.length, 2);
  const other = decodeDrawing(encodeDrawing(first, "ghostpen"), "ghostpen").mol;
  doc.replace(other, "other.ghostpen");
  assert.equal(doc.canUndo || doc.canRedo, false);
  assert.equal(doc.dirty, false);
  assert.equal(doc.state.selection.items.size, 0);
  assert.equal(doc.saved("late.ghostpen", selected.version), false);
  assert.equal(doc.state.name, "other.ghostpen");
});
