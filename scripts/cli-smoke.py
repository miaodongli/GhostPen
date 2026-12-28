"""Native CLI regression. Pass an absolute binary or use PATH."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

exe = str(Path(sys.argv[1]).resolve(strict=True)) if len(sys.argv) > 1 else "ghostpen"
env = {k: v for k, v in os.environ.items() if k not in {"DISPLAY", "WAYLAND_DISPLAY"}}


def invoke(*args, batch=None, check=True):
    proc = subprocess.run(
        [exe, *args], capture_output=True, env=env, cwd=folder, timeout=110,
        input=None if batch is None else json.dumps(batch).encode(),
    )
    if check and proc.returncode:
        raise RuntimeError(proc.stdout, proc.stderr)
    return json.loads(proc.stdout)


with tempfile.TemporaryDirectory(prefix="ghostpen-smoke-") as folder:
    doc = "test.ghostpen"
    path = Path(folder, doc)
    bak = Path(folder, doc + ".bak")
    batch = invoke("example", "darzens", "--json")
    invoke("new", "--ops", "-", "--out", doc, batch=batch)
    full = invoke("inspect", doc)
    assert full["style"]["pairMode"] == "reaction"
    active = {a["pairs"][key] for a in full["atoms"] for key in a["visiblePairs"]}
    sources = {t["pairId"] for a in full["arrows"] for t in (a.get("fromOn"), a.get("toOn"))
               if t and t["kind"] == "lonePair"}
    assert len(active) == 3 and active == sources
    assert any(a["visiblePairs"] == ["pair2"] and len(a["pairs"]) == 3 for a in full["atoms"])
    info = invoke("inspect", doc, "--step", "2")
    before = path.read_bytes()
    assert info["revision"] == hashlib.sha256(before).hexdigest()
    caption, = info["captions"]
    changes = dict(version=1, base=info["revision"], requestId="smoke",
                   ops=[dict(op="text.set", caption=caption["id"], text="Addition (ii)")])
    edit = ("apply", doc, "--ops", "-")
    dry = invoke(*edit, "--dry-run", "--preview", "changes.png", batch=changes)
    assert dry["affectedSteps"] == ["s2"] and path.read_bytes() == before and not bak.exists()
    competing = {**changes, "requestId": "other",
                 "ops": [{**changes["ops"][0], "text": "Addition B"}]}
    with ThreadPoolExecutor(2) as pool:
        replies = list(pool.map(lambda b: invoke(*edit, batch=b, check=False), [changes, competing]))
    winner, = [i for i, result in enumerate(replies) if result["ok"]]
    assert replies[1 - winner]["error"]["code"] == "STALE_REVISION"
    assert bak.read_bytes() == before
    assert invoke(*edit, batch=[changes, competing][winner])["replayed"]
    revision = replies[winner]["revision"]
    assert invoke("check", doc)["revision"] == revision
    assert bak.read_bytes() == before
    for ext in ("svg", "png", "cdx", "cdxml"):
        name = "test." + ext
        exported = invoke("export", doc, "--base", revision, "--out", name)
        assert Path(folder, name).stat().st_size > 100
        if ext == "svg":
            assert b"data-gp-number" not in Path(folder, name).read_bytes()
        if ext in ("cdx", "cdxml"):
            assert exported["exchange"]["localReadback"]["pairAnchors"] == [3, 3]
            result = invoke("import", name, "--out", name + ".ghostpen")
            assert result["counts"]["atoms"] == info["counts"]["atoms"]
    print("PASS", invoke("--version"), info["counts"])
