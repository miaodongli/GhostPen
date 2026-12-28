"""Refresh the bundled Chinese glyphs from Noto Sans CJK SC Regular 2.004.

Maintainer tool only. Requires fonttools. Pass an OTF or a TTC with
--font-number set to the Simplified Chinese face index.
"""
import argparse
from pathlib import Path
import re

from fontTools import subset
from fontTools.ttLib import TTFont

parser = argparse.ArgumentParser()
parser.add_argument("font", type=Path)
parser.add_argument("--font-number", type=int, default=-1)
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
font = TTFont(args.font, fontNumber=args.font_number, recalcTimestamp=False)
if font["name"].getDebugName(1) != "Noto Sans CJK SC" or font["name"].getDebugName(2) != "Regular":
    raise ValueError("Expected Noto Sans CJK SC Regular")

files = [root / "templates/mechanisms.json", root / "src/cli/mechanismExample.ts", root / "src/octet/check.ts"]
for path in [root / "src", root / "src/cli", root / "sps-plugin/src"]:
    files.extend(path.glob("*.ts*"))
chars = set("，。！？；：（）【】、中文化学反应机理绘图")
for f in files:
    chars.update(re.findall(r"[\u3400-\u9fff]", f.read_text(encoding="utf8")))
missing = chars.difference(map(chr, font.getBestCmap()))
if missing:
    raise ValueError(f"Missing glyphs: {sorted(missing)}")

options = subset.Options()
options.layout_features = []
options.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14]
options.drop_tables += ["BASE", "vhea", "vmtx", "VORG"]
sub = subset.Subsetter(options=options)
sub.populate(text="".join(sorted(chars)))
sub.subset(font)
names = {1: "GhostPen SC", 3: "GhostPen SC Regular 2.004", 4: "GhostPen SC Regular", 6: "GhostPenSC-Regular"}
for entry in font["name"].names:
    if entry.nameID in names:
        entry.string = names[entry.nameID].encode(entry.getEncoding())
cff = font["CFF "].cff
cff.fontNames[0] = names[6]
cff.topDictIndex[0].FamilyName = names[1]
cff.topDictIndex[0].FullName = names[4]
out = root / "public/fonts/GhostPenSC-Regular.otf"
font.save(out)
out.with_name("GhostPenSC.txt").write_text("".join(sorted(chars))+"\n", encoding="utf8")
print(f"{len(chars)} glyphs, {out.stat().st_size} bytes")
