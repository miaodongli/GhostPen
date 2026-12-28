"""Run with python3 scripts/cli-publication-smoke.py [path/to/ghostpen]. No desktop required."""
import json
import math
import os
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
import zlib

exe = str(Path(sys.argv[1]).resolve(strict=True)) if len(sys.argv) > 1 else "ghostpen"
env = {k: v for k, v in os.environ.items() if k not in {"DISPLAY", "WAYLAND_DISPLAY"}}


def invoke(*args, batch=None, ok=True):
    p = subprocess.run(
        [exe, *args], cwd=folder, env=env, timeout=110, capture_output=True,
        input=None if batch is None else json.dumps(batch).encode(),
    )
    if (p.returncode == 0) != ok:
        raise RuntimeError(args, p.returncode, p.stdout, p.stderr)
    report = json.loads(p.stdout)
    assert report["ok"] is ok, (args, report)
    return report


def read_png(name, dpi):
    data = (folder / name).read_bytes()
    assert data[:8] == b"\x89PNG\r\n\x1a\n"
    # Validate the file itself, including the density chunk after canvas encoding.
    chunks = {}
    pos = 8
    while pos < len(data):
        length, tag = struct.unpack_from(">I4s", data, pos)
        end = pos + length + 8
        crc, = struct.unpack_from(">I", data, end)
        assert zlib.crc32(data[pos + 4:end]) == crc, (name, tag)
        chunks.setdefault(tag, []).append(data[pos + 8:end])
        pos = end + 4
    density, = chunks[b"pHYs"]
    ppm = round(dpi / 0.0254)
    assert struct.unpack(">IIB", density) == (ppm, ppm, 1)
    assert b"IEND" in chunks
    width, height = struct.unpack_from(">II", chunks[b"IHDR"][0])
    assert width == round(83 * dpi / 25.4), (width, dpi)
    return width, height


with tempfile.TemporaryDirectory(prefix="ghostpen-publication-") as tmp:
    folder = Path(tmp)
    doc = "carbonyl.ghostpen"
    path, backup = folder / doc, folder / (doc + ".bak")
    fragment = dict(op="molecule.add", atoms=[dict(label="C", point=[0, 0]), dict(label="O", point=[1, 0])],
                    bonds=[dict(atoms=[0, 1], order=2)])
    invoke("new", "--ops", "-", "--out", doc, batch=dict(version=1, ops=[fragment]))
    info = invoke("inspect", doc, "--element", "O")
    oxygen, = info["atoms"]
    old = path.read_bytes()
    base = info["revision"]
    edits = dict(version=1, base=base, ops=[dict(op="style.set", atoms=[oxygen["id"]], labelPt=8)])
    paper = ("--width-mm", "83")
    strict = ("--visual", "--strict", *paper)
    apply = ("apply", doc, "--ops", "-")
    dry = invoke(*apply, "--dry-run", "--labels", "none", "--preview", "dry.png",
                 *paper, "--dpi", "300", batch=edits)
    assert dry["labels"] == [] and dry["changes"]["modified"] == [oxygen["id"]]
    assert old == path.read_bytes() and not backup.exists()
    draft = read_png("dry.png", 300)

    rev = invoke(*apply, batch=edits)["revision"]
    assert rev != base and backup.read_bytes() == old
    stale = invoke("export", doc, "--base", base, *strict, "--out", "stale.svg", ok=False)
    assert stale["error"]["code"] == "STALE_REVISION" and not (folder / "stale.svg").exists()

    pinned = (doc, "--base", rev, *strict)
    checked = invoke("check", *pinned)["visual"]
    assert checked["passed"] and checked["revision"] == rev
    metrics = checked["metrics"]
    assert metrics["widthMm"] == 83 and metrics["labels"][0]["id"] == oxygen["id"]
    assert draft == (metrics["pixelWidth"], metrics["pixelHeight"])

    # Reuse the same revision but change the permitted page height.
    clipped = invoke("export", *pinned, "--height-mm", "1", "--out", "clipped.png", ok=False)["visual"]
    assert not clipped["passed"] and not (folder / "clipped.png").exists()
    assert any(e["code"] == "VISUAL_HEIGHT_OVERFLOW" and oxygen["id"] in e["ids"] for e in clipped["errors"])

    svg = invoke("export", *pinned, "--out", "figure.svg")
    root = ET.parse(folder / "figure.svg").getroot()
    assert root.get("width") == "83mm" and root.get("height").endswith("mm")
    assert math.isclose(float(root.get("height")[:-2]), metrics["heightMm"])
    assert root.get("viewBox") and root.find(".//*[@data-gp-number]") is None
    assert svg["visual"]["passed"]

    png = invoke("export", *pinned, "--dpi", "600", "--out", "figure.png")
    size = read_png("figure.png", 600)
    assert size == (png["width"], png["height"]) and png["visual"]["passed"]
    assert png["visual"]["metrics"]["labels"][0]["fontPt"] == metrics["labels"][0]["fontPt"]

    # A valid editable draft can still fail the ink check: two identical captions at the same point.
    note = dict(op="text.add", text="test", point=[0, 2])
    invoke("new", "--ops", "-", "--out", "covered.ghostpen", batch=dict(version=1, ops=[fragment, note, note]))
    issue = invoke("check", "covered.ghostpen", *strict, ok=False)["visual"]
    assert any(e["code"] == "TEXT_COVERED" and len(e["ids"]) == 2 for e in issue["errors"])
    print("PASS", invoke("--version")["version"], "SVG 83 mm, PNG 300/600 DPI", draft, size,
          "dry-run, stale revision, height overflow, hidden text")
