import test from "node:test";
import assert from "node:assert/strict";
import templates from "../templates/mechanisms.json";
import { executeEdit, placementAfter, slotsIn } from "../src/commands";
import { anchorRef, reconcileEditor } from "../src/editorState";
import { drawingView, fromPixels } from "../src/drawing";
import { decodeDrawing, encodeDrawing, exchangeWarnings } from "../src/document";
import { eraseAtomMark, moveAtomMark } from "../src/marks";
import { deleteChosen, EMPTY, extent } from "../src/octet/edit";
import { holds } from "../src/octet/arrowlink";
import { arrowPath, headsOf, type Mol } from "../src/octet/render";

const encode = (data: unknown) => new TextEncoder().encode(JSON.stringify(data));
const step = (...args: Parameters<typeof executeEdit>) => executeEdit(...args).mol;
const seed = (id: string) => decodeDrawing(encode(templates.find(x => x.id === id)!.document), "ghostpen").mol;

test("each built-in mechanism opens as a complete editable drawing with valid anchors", () => {
  assert.equal(templates.length, 4);
  for (const t of templates) {
    const mol = seed(t.id);
    assert.ok(mol.atoms.length > 10);
    assert.ok(slotsIn(mol).some(g => g.roots.length > 1));
    for (const a of mol.arrows!.filter(x => x.kind === "curved")) {
      assert.ok(a.fromOn && holds(mol, a.fromOn));
      assert.ok(a.toOn && holds(mol, a.toOn));
    }
  }
  assert.deepEqual(seed("sn2").bonds.filter(b => b.stereo).map(b => b.stereo), [1, 6, 6, 1]);
  assert.ok(seed("sn1").atoms.some(a => a.charge === 1 && a.label === "C"));
});

test("Darzens import, replacement, expansion, selection, persistence and re-editing are isolated", () => {
  const drawing = seed("darzens");
  const snapshot = encodeDrawing(drawing, "ghostpen");
  const a = step(EMPTY, { command: "template.insert", drawing, offset: [0, 0] });
  const b = step(a, { command: "template.insert", drawing, offset: placementAfter(a, drawing) });
  const [x, y] = slotsIn(b).filter(g => g.slot.slotId === "R2");
  assert.notEqual(x.slot.instanceId, y.slot.instanceId);
  assert.equal(new Set(b.atoms.map(a => a.gpId)).size, b.atoms.length);
  const replace = { command: "group.replace", instanceId: x.slot.instanceId, slotId: "R2", replacement: { kind: "nickname", value: "Ph" } } as const;
  const changed = step(b, replace);
  assert.equal(changed.atoms.length, b.atoms.length);
  assert.deepEqual(changed.bonds, b.bonds);
  assert.ok(x.indices.every(i => changed.atoms[i].text === "Ph"));
  assert.ok(y.indices.every(i => changed.atoms[i].text === "R₂"));
  const root = x.roots[0].gpId!;
  const expanded = step(changed, { command: "group.expand", atomId: root });
  assert.equal(expanded.atoms.filter(a => a.gpGroupRoot === root).length, 5);
  assert.equal(expanded.bonds.length, changed.bonds.length + 6);
  assert.throws(() => step(expanded, replace), /已展开/);
  const reopened = decodeDrawing(encodeDrawing(expanded, "ghostpen"), "ghostpen").mol;
  assert.ok(reopened.atoms.find(a => a.gpId === root)?.gpExpanded);
  assert.deepEqual(slotsIn(reopened).map(g => g.slot), slotsIn(expanded).map(g => g.slot));
  const custom = step(reopened, {
    ...replace, confirmExpanded: true,
    replacement: { kind: "selection", atomIds: [root, ...reopened.atoms.filter(a => a.gpGroupRoot === root).map(a => a.gpId!)] },
  });
  assert.equal(custom.atoms.filter(a => a.gpGroupRoot === root).length, 5);
  assert.ok(y.roots.every(a => custom.atoms.find(v => v.gpId === a.gpId)?.text === "R₂"));
  assert.deepEqual(encodeDrawing(drawing, "ghostpen"), snapshot);
  assert.throws(() => step(b, { ...replace, replacement: { kind: "selection", atomIds: [b.atoms[0].gpId!, b.atoms[3].gpId!] } }));
});

test("arrow anchors persist through bend and head changes, movement, pair reindexing, and deletion", () => {
  const mol = reconcileEditor(undefined, {
    atoms: [{ label: "O", location: [0, 0, 0], pairs: 2, angles: { pair0: 110, pair1: 50 } },
      { label: "C", location: [2, 0, 0] }, { label: "Br", location: [3, 0, 0] }, { label: "Cl", location: [2, 1, 0] }],
    bonds: [{ atoms: [1, 2], type: 1 }, { atoms: [1, 3], type: 1 }],
  });
  const anchor = anchorRef(mol, { atom: 0, pair: "pair1" })!;
  const bond = anchorRef(mol, { bond: [1, 2] })!;
  let next = step(mol, { command: "arrow.create", kind: "curved", from: { point: [0, 0], anchor }, to: { point: [2.5, 0], anchor: bond } });
  const arrowId = next.arrows![0].gpId!;
  const original = next.arrows![0];
  next = step(next, { command: "arrow.setBend", arrowId, point: [1, -1] });
  next = step(next, { command: "arrow.setTangents", arrowId, end: "from", point: [.7, -.9] });
  next = step(next, { command: "arrow.setTangents", arrowId, end: "to", point: [2.1, -.7] });
  const path = arrowPath(next.arrows![0], 42);
  next = step(next, { command: "arrow.setHead", arrowId, kind: "fishhook" });
  assert.deepEqual(arrowPath(next.arrows![0], 42), path);
  assert.equal(headsOf(next.arrows![0]).end, "right");
  assert.deepEqual(next.arrows![0].from, original.from);
  assert.deepEqual(next.arrows![0].to, original.to);
  const moved = step(next, { command: "selection.move", atomIds: [next.atoms[0].gpId!], bondIds: [next.bonds[0].gpId!], arrowIds: [], delta: [1, 1] });
  assert.deepEqual(moved.arrows![0].to, [3.5, 1]);
  assert.ok(Math.abs(moved.arrows![0].from[0] - next.arrows![0].from[0] - 1) < 1e-9);
  const pairMoved = moveAtomMark(moved, { atom: 0, mark: "pair1" }, [1.15, 2.1], false);
  const position = drawingView(pairMoved).molecule.electrons.find(v => v.atom === 0 && v.key === "pair1")!;
  assert.ok(Math.hypot(...pairMoved.arrows![0].from.map((v, i) => v - fromPixels(position.at)[i])) < 1e-8);
  const compacted = reconcileEditor(pairMoved, eraseAtomMark(pairMoved, { atom: 0, mark: "pair0" }));
  assert.deepEqual(anchorRef(compacted, compacted.arrows![0].fromOn), anchor);
  const missing = reconcileEditor(compacted, deleteChosen(compacted, new Set(), new Set(), new Set([0])));
  assert.deepEqual(missing.arrows![0].toMissing, bond);
  assert.equal(missing.arrows![0].toOn, undefined);
  const reopened = decodeDrawing(encodeDrawing(missing, "ghostpen"), "ghostpen").mol;
  assert.equal(reopened.arrows![0].gpId, arrowId);
  assert.deepEqual(reopened.arrows![0].toMissing, bond);
  assert.deepEqual(reopened.arrows![0].tangents, next.arrows![0].tangents);
  const repaired = step(reopened, { command: "arrow.setAnchor", arrowId, end: "to", target: { point: [3, 1], anchor: anchorRef(reopened, { atom: 1 }) } });
  assert.equal(repaired.arrows![0].toMissing, undefined);
  for (const format of ["cdx", "cdxml"] as const) {
    const exchange = decodeDrawing(encodeDrawing(repaired, format), format).mol;
    assert.equal(exchange.arrows![0].curve?.points.length, 2);
    assert.equal(headsOf(exchange.arrows![0]).end, headsOf(repaired.arrows![0]).end);
    assert.ok(exchangeWarnings(repaired).some(w => w.includes("贝塞尔")));
  }
});

test("legacy and invalid editor records are handled explicitly", () => {
  const file = templates[1].document;
  const v1 = decodeDrawing(encode({ format: "ghostpen", version: 1, drawing: file.drawing }), "ghostpen");
  assert.equal(v1.version, 1);
  assert.ok(v1.mol.atoms.every(a => a.gpId));
  assert.equal(slotsIn(v1.mol).length, 0);
  assert.throws(() => decodeDrawing(encode({ ...file, editor: { ...file.editor, bonds: [] } }), "ghostpen"), /编辑数据/);
});

test("label sampling clips vertical single and double bonds while preserving bond geometry", () => {
  for (const type of [1, 2]) for (const sign of [1, -1]) {
    const mol: Mol = { atoms: [{ label: "C", location: [0, 0, 0] }, { label: "O", location: [0, sign, 0] }],
      bonds: [{ atoms: [0, 1], type }] };
    const { molecule } = drawingView(mol);
    const oxygen = molecule.label[1];
    assert.ok(oxygen);
    for (const polygon of molecule.polygons) {
      if (sign > 0) assert.ok(Math.min(...polygon.map(p => p[1])) > oxygen[3]);
      else assert.ok(Math.max(...polygon.map(p => p[1])) < oxygen[1]);
    }
    assert.deepEqual(extent(mol), [0, Math.min(0, sign), 0, Math.max(0, sign)]);
  }
});

test("R subscripts stay next to R when the bond approaches from the right", () => {
  const mol: Mol = { atoms: [{ label: "C", text: "R₂", location: [0, 0, 0] }, { label: "C", location: [1, 0, 0] }],
    bonds: [{ atoms: [0, 1], type: 1 }] };
  const label = drawingView(mol).molecule.labels.map(l => l.text).join("");
  assert.equal(label, "R₂");
  for (const format of ["cdx", "cdxml"] as const) {
    const reopened = decodeDrawing(encodeDrawing(mol, format), format).mol;
    assert.ok(reopened.atoms.some(a => a.text === "R2"));
  }
});

test("object-only arrow commands cover atom, bond and lone-pair combinations", () => {
  const diagram = reconcileEditor(undefined, {
    atoms: [{ label: "O", location: [0, 0, 0], pairs: 1 }, { label: "C", location: [1, 0, 0] },
      { label: "C", location: [3, 1, 0] }, { label: "N", location: [4, 1, 0] }],
    bonds: [{ atoms: [0, 1], type: 1 }, { atoms: [2, 3], type: 1 }],
  });
  for (const from of [{ atom: 0, pair: "pair0" }, { atom: 0 }, { bond: [0, 1] as [number, number] }]) {
    for (const to of [{ atom: 3 }, { bond: [2, 3] as [number, number] }]) {
      const mol = step(diagram, { command: "arrow.create", kind: "curved",
        from: { anchor: anchorRef(diagram, from)! }, to: { anchor: anchorRef(diagram, to)! } });
      assert.deepEqual(mol.arrows?.map(a => [a.fromOn, a.toOn]), [[from, to]]);
    }
  }
});

test("group expansion rotates new atoms away from an adjacent arrow", () => {
  const m = reconcileEditor(undefined, {
    atoms: [{ label: "C", location: [0, 0, 0] }, { label: "C", text: "R₂", location: [1, 0, 0],
      gpSlot: { instanceId: "copy", templateId: "darzens", revision: 1, slotId: "R2", occurrenceId: "site" } }],
    bonds: [{ atoms: [0, 1], type: 1 }],
    arrows: [{ id: 1, kind: "reaction", from: [2.1, -.1], to: [4, -.1] }],
  });
  const ph = step(m, { command: "group.replace", instanceId: "copy", slotId: "R2", replacement: { kind: "nickname", value: "Ph" } });
  const expanded = step(ph, { command: "group.expand", atomId: ph.atoms[1].gpId! });
  assert.deepEqual(expanded.atoms.slice(0, 2).map(a => a.location), m.atoms.map(a => a.location));
  assert.deepEqual(expanded.arrows, m.arrows);
  assert.equal(expanded.atoms.length, 7);
  assert.ok(expanded.atoms.slice(2).some(a => Math.abs(a.location[1]) > 1));
});

test("both carbonyl substituents follow the acceptor through aldol and Darzens", () => {
  for (const id of ["aldol", "darzens"]) {
    const template = seed(id);
    const grouped = slotsIn(template);
    const r2 = grouped.find(g => g.slot.slotId === "R2")!;
    const r3 = grouped.find(g => g.slot.slotId === "R3")!;
    const parent = (i: number) => template.bonds.find(b => b.atoms.includes(i))!.atoms.find(j => j !== i);
    assert.deepEqual(r2.indices.map(parent), r3.indices.map(parent));
    assert.ok(r3.indices.length >= 4);
    assert.ok(template.bonds.some(b => b.type === 2 && b.atoms.includes(parent(r3.indices[0])!) &&
      b.atoms.some(i => template.atoms[i].label === "O")));
    const h = step(template, { command: "group.replace", instanceId: r3.slot.instanceId, slotId: "R3",
      replacement: { kind: "nickname", value: "H" } });
    assert.ok(r3.indices.every(i => h.atoms[i].label === "H"));
    assert.ok(r2.indices.every(i => h.atoms[i].text === "R₂"));
    const me = step(h, { command: "group.replace", instanceId: r3.slot.instanceId, slotId: "R3",
      replacement: { kind: "nickname", value: "Me" } });
    assert.ok(r3.indices.every(i => me.atoms[i].text === "Me"));
    assert.deepEqual(me.bonds, template.bonds);
  }
});

test("SN1 and SN2 link reactant and product roles, preserving charges and electron anchors", () => {
  for (const id of ["sn1", "sn2"]) {
    const template = seed(id);
    const drawing = step(EMPTY, { command: "template.insert", drawing: template, offset: [0, 0] });
    const copies = step(drawing, { command: "template.insert", drawing: template, offset: placementAfter(drawing, template) });
    const slots = slotsIn(copies), a = slots[0].slot.instanceId;
    const role = (slot: string) => slots.find(g => g.slot.instanceId === a && g.slot.slotId === slot)!;
    const replace = (mol: Mol, slotId: string, value: string, confirmExpanded = false) =>
      step(mol, { command: "group.replace", instanceId: a, slotId, replacement: { kind: "nickname", value }, confirmExpanded });
    const lg = role("LG"), nu = role("Nu");
    assert.equal(lg.indices.length, 2);
    assert.equal(nu.indices.length, id === "sn1" ? 4 : 2);
    const chlorinated = replace(copies, "LG", "Cl");
    assert.deepEqual(lg.indices.map(i => [chlorinated.atoms[i].label, chlorinated.atoms[i].charge]), [["Cl", undefined], ["Cl", -1]]);
    const hydroxide = replace(chlorinated, "Nu", "OH");
    const cyanide = replace(hydroxide, "Nu", "CN");
    for (const i of nu.indices) {
      const { gpId, charge } = copies.atoms[i];
      assert.equal(hydroxide.atoms[i].implicitHCount, 1);
      assert.equal(hydroxide.atoms[i].charge, charge);
      assert.equal(cyanide.atoms[i].gpId, gpId);
      assert.equal(cyanide.atoms[i].charge, charge);
      assert.ok(cyanide.bonds.some(b => b.type === 3 && b.atoms.includes(i) && b.atoms.some(j => cyanide.atoms[j].label === "N")));
    }
    const reopened = decodeDrawing(encodeDrawing(cyanide, "ghostpen"), "ghostpen").mol;
    const arrows = reopened.arrows!.filter(a => a.fromOn && "atom" in a.fromOn && a.fromOn.pair && nu.indices.includes(a.fromOn.atom));
    assert.equal(arrows.length, id === "sn1" ? 2 : 1);
    for (const arrow of arrows) assert.ok(holds(reopened, arrow.fromOn!));
    const bromide = replace(reopened, "Nu", "Br", true);
    assert.ok(nu.roots.every(a => bromide.atoms.find(b => b.gpId === a.gpId)?.label === "Br"));
    assert.ok(slots.filter(g => g.slot.instanceId !== a && ["LG", "Nu"].includes(g.slot.slotId))
      .flatMap(g => g.roots).every(a => bromide.atoms.find(b => b.gpId === a.gpId)?.text === a.text));
    assert.deepEqual(bromide.bonds.filter(b => b.stereo), copies.bonds.filter(b => b.stereo));
  }
});

test("diagonal C–OH and C=O bonds stop short of the oxygen in all quadrants", () => {
  for (const type of [1, 2]) for (const [dx, dy] of [[.866, .5], [-.866, .5], [.6, -.8], [-.6, -.8]]) {
    const mol: Mol = { atoms: [{ label: "C", location: [0, 0, 0] }, { label: "O", location: [dx, dy, 0] }],
      bonds: [{ atoms: [0, 1], type }] };
    const { molecule } = drawingView(mol);
    assert.equal(molecule.polygons.length, type);
    if (type === 1) assert.ok(molecule.labels.some(l => l.text === "H"));
    const length = Math.hypot(dx, dy);
    for (const polygon of molecule.polygons) {
      const closest = Math.max(...polygon.map(([x, y]) => (x * dx - y * dy) / length));
      assert.ok(closest < 42 * length - 5);
    }
    assert.deepEqual(mol.atoms[1].location, [dx, dy, 0]);
  }
});
