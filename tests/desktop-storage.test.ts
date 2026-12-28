import { test } from "node:test";
import assert from "node:assert/strict";
import { readDrawing, writeDrawing } from "../src/desktop";
import * as document from "../src/document";
import { cloneIdentity, reconcileEditor } from "../src/editorState";
import type { Mol } from "../src/octet/render";

const json = (data: unknown) => new TextEncoder().encode(JSON.stringify(data));
const parse = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes));
const reopen = (m: Mol) => document.decodeDrawing(document.encodeDrawing(m, "ghostpen"), "ghostpen").mol;
const drawing = (): Mol => ({
  atoms: [{ label: "N", location: [0, 0, 0] }],
  bonds: [],
  captions: [
    { id: 9, text: "Ethanol", x: 0, y: 2, gpId: "c-nine" },
    { id: 3, text: "加热", x: 0, y: 3, gpId: "c-three" },
  ],
});

test("desktop revision is the SHA-256 of input bytes, including whitespace", async () => {
  const source = new TextEncoder().encode("xabc ");
  assert.equal(
    await document.fileRevision(source.subarray(1, 4)),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
  );
  assert.notEqual(await document.fileRevision(source), await document.fileRevision(source.slice(0, 4)));
});

test("caption IDs follow Octet's sorted caption order and survive edits and cloning", () => {
  const first = reopen(drawing());
  assert.deepEqual(
    first.captions?.map((c) => [c.gpId, c.text]),
    [
      ["c-three", "加热"],
      ["c-nine", "Ethanol"],
    ]
  );
  const clone = cloneIdentity(first);
  assert.ok(clone.captions?.every((c) => c.gpId && !first.captions?.some((x) => x.gpId === c.gpId)));
  const renamed = { ...first, captions: first.captions?.slice(1).map((c) => ({ ...c, text: "Water" })) };
  assert.equal(reopen(renamed).captions?.[0].gpId, "c-nine");
});

test("legacy v2/v3 captions acquire repeatable, collision-free identities before the first edit", () => {
  const raw = parse(document.encodeDrawing(drawing(), "ghostpen"));
  delete raw.editor.captions;
  for (const version of [2, 3]) {
    const load = () => document.decodeDrawing(json({ ...raw, version }), "ghostpen").mol;
    const m = load();
    const ids = (m: Mol) => m.captions?.map((c) => c.gpId);
    assert.ok(ids(m)?.every(Boolean));
    assert.equal(new Set(ids(m)).size, 2);
    assert.deepEqual(ids(m), ids(load()));
    assert.deepEqual(ids(m), ids(reopen(m)));
    raw.editor.atoms[0].id = ids(m)![0];
    assert.ok(!ids(load())!.includes(raw.editor.atoms[0].id));
  }
});

test("caption metadata rejects duplicates and incomplete entries", () => {
  const raw = parse(document.encodeDrawing(drawing(), "ghostpen"));
  for (const captions of [["same", "same"], ["only"], [raw.editor.atoms[0].id, "other"], [null, 1], {}]) {
    const bytes = json({ ...raw, editor: { ...raw.editor, captions } });
    assert.throws(() => document.decodeDrawing(bytes, "ghostpen"), /编辑数据/);
  }
});

test("v4 cannot silently drop malformed or mis-versioned mechanism metadata", () => {
  const file = parse(document.encodeDrawing(reconcileEditor(undefined, drawing()), "ghostpen"));
  for (const data of [
    { ...file, version: 4 },
    { ...file, version: 4, mechanism: {} },
    { ...file, version: 3, mechanism: {} },
  ])
    assert.throws(() => document.decodeDrawing(json(data), "ghostpen"));
});

test("v4 retains step evidence, stable identities and a desktop hand edit across repeated saves", () => {
  const m: Mol = {
    ...drawing(),
    atoms: [
      { gpId: "before", label: "C", location: [0, 0, 0] },
      { gpId: "after", label: "C", location: [3, 0, 0] },
    ],
    gpMechanism: {
      steps: [
        {
          id: "addition",
          mode: "derive",
          complete: false,
          reactants: ["before"],
          products: ["after"],
          arrows: [],
          copies: [],
          mapping: [["before", "after"]],
          changes: [{ atom: "before", charge: -1 }],
          baseline: [
            ["before", "was neutral"],
            ["after", "was negative"],
          ],
        },
      ],
    },
  };
  const bytes = document.encodeDrawing(m, "ghostpen");
  const file = parse(bytes);
  assert.equal(file.version, 4);
  assert.deepEqual(file.mechanism, m.gpMechanism);
  const opened = document.decodeDrawing(bytes, "ghostpen").mol;
  const edited = reconcileEditor(opened, {
    ...opened,
    atoms: opened.atoms.map((a) => (a.gpId === "after" ? { ...a, charge: 1 } : a)),
  });
  const reloaded = reopen(edited);
  assert.equal(reloaded.atoms[1].charge, 1);
  assert.equal(reloaded.atoms[1].gpId, "after");
  assert.deepEqual(reloaded.gpMechanism, m.gpMechanism);
  assert.deepEqual(reopen({ ...reloaded, atoms: reloaded.atoms.slice(0, 1) }).gpMechanism, m.gpMechanism);
  assert.ok(document.exchangeWarnings(reloaded).some((w) => w.includes("步骤")));
  delete file.editor.captions;
  assert.throws(() => document.decodeDrawing(json(file), "ghostpen"), /标注/);
});

test("desktop read and save forward the original revision, Save As sends a separate intent", async () => {
  const path = "/tmp/only a mocked path/加热.ghostpen";
  const data = document.encodeDrawing(reconcileEditor(undefined, drawing()), "ghostpen");
  // An older, pretty-printed document must be compared to bytes as read.
  const source = new TextEncoder().encode(JSON.stringify(parse(data), null, 2));
  const writes: Record<string, string>[] = [];
  const win = Object.getOwnPropertyDescriptor(globalThis, "window");
  const invoke = async (command: string, args: unknown, opts: { headers: Record<string, string> }) => {
    if (command === "read_drawing") {
      assert.deepEqual(args, { path });
      return source.buffer;
    }
    assert.equal(command, "write_drawing");
    writes.push(opts.headers);
  };
  try {
    Object.defineProperty(globalThis, "window", { configurable: true, value: { __TAURI_INTERNALS__: { invoke } } });
    const opened = await readDrawing(path);
    assert.equal(opened.revision, await document.fileRevision(source));
    assert.notEqual(opened.revision, await document.fileRevision(data));
    // Saving untouched legacy documents must not reformat them, orphan a
    // request receipt, or replace the previous .bak with an identical draft.
    assert.equal(await writeDrawing(path, data, opened.revision, true), opened.revision);
    await assert.rejects(writeDrawing(path, data, "outdated", true), /REVISION_CONFLICT/);
    await writeDrawing(path, data, opened.revision);
    await writeDrawing("copy.ghostpen", data);
    assert.deepEqual(writes, [
      { "x-ghostpen-path": encodeURIComponent(path), "x-ghostpen-revision": opened.revision },
      { "x-ghostpen-path": "copy.ghostpen", "x-ghostpen-save-as": "1" },
    ]);
  } finally {
    if (win) Object.defineProperty(globalThis, "window", win);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("a native .bak is read as a recovered copy and never written back directly", async () => {
  const path = "/tmp/机理.ghostpen.bak";
  assert.equal(document.formatOf(path), "ghostpen");
  assert.throws(() => document.formatOf("/tmp/unrelated.bak"));
  const opened = document.openTarget(path, 4, "revision");
  assert.equal(opened.name, "机理-recovered.ghostpen");
  assert.equal(opened.file, undefined);
  assert.equal(opened.backup, true);
  assert.deepEqual(document.openTarget("/tmp/A.ghostpen", 3, "revision").file, {
    path: "/tmp/A.ghostpen",
    version: 3,
    revision: "revision",
  });
  assert.equal(document.openTarget("/tmp/A.ghostpen", 1, "revision").file, undefined);
  await assert.rejects(writeDrawing(path, new Uint8Array()), /备份/);
});
