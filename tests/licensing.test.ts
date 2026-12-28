import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (file: string) => readFileSync(new URL("../" + file, import.meta.url), "utf8");

test("the project license and package metadata agree", () => {
  assert.equal(read("LICENSE"), read("licenses/Apache-2.0.txt"));
  assert.match(read("NOTICE"), /Copyright \(c\) 2026 GhostPen contributors/);
  assert.match(read("NOTICE"), /GhostPen.*licensed under the Apache License, Version 2\.0/);
  assert.equal(JSON.parse(read("package.json")).license, "Apache-2.0");
  assert.equal(JSON.parse(read("package-lock.json")).packages[""].license, "Apache-2.0");
  assert.match(read("src-tauri/Cargo.toml"), /^license = "Apache-2\.0"$/m);
});

test("the desktop carries the original Apache license and third-party notices", () => {
  const resources = JSON.parse(read("src-tauri/tauri.conf.json")).bundle.resources;
  for (const name of ["LICENSE", "NOTICE", "licenses/Apache-2.0.txt", "licenses/OPSIN.txt",
    "public/fonts/LICENSE-DejaVu.txt", "public/fonts/LICENSE-GhostPenSC.txt"]) {
    assert.ok(read(name).length > 0);
    assert.ok(resources["../" + name]?.startsWith("licenses/"), name);
  }
  // Exact upstream LICENSE from Octet Draw d5b9500.
  assert.equal(createHash("sha256").update(read("licenses/Apache-2.0.txt")).digest("hex"),
    "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30");
  assert.match(read("NOTICE"), /Octet Draw\nCopyright 2026 Sam Ellis/);
  assert.match(read("licenses/OPSIN.txt"), /Copyright 2017 Daniel Lowe/);
});
