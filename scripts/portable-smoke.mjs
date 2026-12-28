// Run the real executable with no helper programs or display server available.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const bin = resolve(process.argv[2]);
const cwd = mkdtempSync(join(tmpdir(), "gp-portable-"));
const env = { ...process.env };
for (const key of Object.keys(env)) if (key.toUpperCase() === "PATH") delete env[key];
env.PATH = cwd;
for (const key of ["DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "NODE_PATH", "NODE_OPTIONS"]) delete env[key];
const run = (...args) => {
  const { status, stdout, stderr, error } = spawnSync(bin, args, { cwd, env, encoding: "utf8", timeout: 92000, windowsHide: true });
  assert.ifError(error);
  assert.equal(status, 0, [args, stdout, stderr].join("\n"));
  return JSON.parse(stdout);
};
try {
  const file = "反应 test.ghostpen";
  assert.equal(Object.keys(run("help").commands).length, 7);
  const draft = run("new", "--template", "sn2", "--out", file);
  const info = run("inspect", file);
  assert.equal(info.revision, draft.revision);
  assert.ok(info.counts.atoms && info.counts.arrows);
  const png = run("export", file, "--out", "预览.png", "--width-mm", "83", "--dpi", "300");
  assert.equal(png.width, 980);
  assert.equal(readFileSync(join(cwd, "预览.png")).readUInt32BE(16), 980);
  run("export", file, "--out", "figure.svg");
  assert.match(readFileSync(join(cwd, "figure.svg"), "utf8"), /data:font\/ttf;base64/);
  run("new", "--smiles", "[CH3:1][C@H:2]([F:3])[Cl:4]", "--out", "stereo.ghostpen");
  const stereo = run("inspect", "stereo.ghostpen");
  assert.deepEqual(stereo.atoms.map(a => a.map).sort(), [1,2,3,4]);
  assert.ok(stereo.bonds.some(bond => [1, 6].includes(bond.stereo)));
  console.log("PASS", process.platform, run("--version").version, info.counts);
} finally {
  rmSync(cwd, { recursive: true });
}
