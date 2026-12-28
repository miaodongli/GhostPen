// Compare the desktop's original Indigo WASM and the packaged CLI on synthetic
// inputs. The IDs are intentionally random. Compare geometry and chemistry.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { applyEdit } from "../src/cli/editor.ts";
import { context } from "../src/cli/protocol.ts";
import { decodeDrawing, encodeDrawing } from "../src/document.ts";

const exe = resolve(process.argv[2]);
const cwd = await mkdtemp(join(tmpdir(), "ghostpen-chem-"));
globalThis.self = globalThis;
globalThis.location = { origin: "file://" };
globalThis.fetch = async url => {
  assert.equal(url.protocol, "file:");
  assert.match(url.pathname, /\/indigo-ketcher-norender-[\d.]+\.wasm$/);
  return new Response(await readFile(url), { headers: { "Content-Type": "application/wasm" } });
};
const examples = [
  { smiles: "[CH3:1][C@H:2]([F:3])[Cl:4]" },
  { smiles: "CC(=O)Oc1ccccc1C(=O)O" },
  { smiles: "[13CH3:1][C:2](=[O:3])[O-:4].[Na+]" },
  { smiles: "F/C=C/Br" },
  { smiles: "c1ccncc1" },
  { molfile: [
    "V2", "  GhostPen", "", "  2  1  0  0  0  0            999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.0000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  2  0  0  0  0", "M  END", "",
  ].join("\r\n") },
  { molfile: [
    "V3", "  GhostPen", "", "  0  0  0     0  0            999 V3000",
    "M  V30 BEGIN CTAB", "M  V30 COUNTS 2 1 0 0 0", "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0", "M  V30 2 N 1.5 0 0 0",
    "M  V30 END ATOM", "M  V30 BEGIN BOND", "M  V30 1 3 1 2", "M  V30 END BOND",
    "M  V30 END CTAB", "M  END", "",
  ].join("\n") },
];

function content(bytes) {
  const { mol } = decodeDrawing(bytes, "ghostpen");
  const atoms = mol.atoms.map(({label, map, isotope, charge, radical, implicitHCount, location}) =>
    [label, map, isotope, charge, radical, implicitHCount, ...location.map(v => Math.round(v * 1e5) || 0)]);
  const bonds = mol.bonds.map(({type,atoms,stereo}) => [type, ...atoms, stereo]);
  return { atoms, bonds };
}

function cli(...args) {
  const result = spawnSync(exe, args, { cwd, encoding:"utf8", timeout:92000, windowsHide:true });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return JSON.parse(result.stdout);
}

try {
  for (const [i, input] of examples.entries()) {
    const ref = await applyEdit({ atoms:[], bonds:[] }, { op:"molecule.add", ...input, as:"m" }, context());
    const want = content(encodeDrawing(ref, "ghostpen"));
    const output = i + ".ghostpen";
    const source = i + " 化学.mol";
    if (input.molfile) await writeFile(join(cwd,source),input.molfile);
    const result = input.molfile ? cli("import", source, "--out", output) :
      cli("new","--smiles",input.smiles,"--out",output);
    assert.ok(result.ok, (input.smiles || source) + " " + JSON.stringify(result).slice(0,400));
    const got = content(await readFile(join(cwd,output)));
    assert.deepEqual(got, want, input.smiles || source);
    assert.ok(got.atoms.length > 1 && got.bonds.length > 0);
  }
  const bad = cli("new","--smiles","C1CC","--out","bad.ghostpen");
  assert.equal(bad.ok,false);
  assert.match(bad.error.message,/\p{Script=Han}/u);
  await assert.rejects(readFile(join(cwd,"bad.ghostpen")), { code: "ENOENT" });
  console.log("PASS", process.platform, examples.length, "Indigo WASM vs CLI, V2000/V3000, invalid input");
} finally {
  await rm(cwd, { recursive:true, force:true });
}
