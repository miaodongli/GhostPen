"""Copy the Octet Draw module closure from the pinned source checkout."""
from pathlib import Path
import re
import shutil
import sys

upstream = Path(sys.argv[1]).resolve()
source = upstream / "src"
target = Path("src/octet")
pending = [source / (name + ".ts") for name in (
    "render", "edit", "hit", "arrowlink", "file", "oct", "arial", "docstyle"
)]
seen = set()
imports = re.compile(r'''(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)["']([^"'\n]+)["']''')
while pending:
    path = pending.pop().resolve()
    if path in seen:
        continue
    seen.add(path)
    rel = path.relative_to(source)
    out = target / rel
    out.parent.mkdir(parents=True, exist_ok=True)
    if path.suffix not in (".ts", ".tsx"):
        shutil.copyfile(path, out)
        continue
    original = contents = path.read_text(encoding="utf-8")
    for name in imports.findall(contents):
        if name == "../package.json" and path.parent == source:
            # GhostPen's product version is used in exchanged files.
            contents = contents.replace('"../package.json"', '"../../package.json"')
            continue
        if not name.startswith("."):
            continue
        base = (path.parent / name).resolve()
        match = next((p for p in (base, base.with_suffix(".ts"), base.with_suffix(".tsx")) if p.is_file()), None)
        if match and match.is_relative_to(source):
            pending.append(match)
    if rel == Path("nmr.ts"):
        # The original editor uses this table in its NMR prediction controls.
        contents = contents.replace('new URL("../data/nmr/shifts.bin.gz",', 'new URL(/* @vite-ignore */ "../data/nmr/shifts.bin.gz",')
    if contents != original:
        contents = "// Octet Draw (Apache-2.0). Modified by GhostPen contributors to adapt resource paths.\n" + contents
    out.write_text(contents, encoding="utf-8")
shutil.copyfile(source / "vite-env.d.ts", target / "vite-env.d.ts")
print(f"Copied {len(seen)} source files and the upstream declarations.")
