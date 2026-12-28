"""Exercise all registered batch operations with a synthetic, isolated CLI.

Checks batch acceptance and representative effects, not all parameter combinations.
"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


exe = Path(shutil.which(sys.argv[1] if len(sys.argv) > 1 else "ghostpen")).resolve(strict=True)
exercised = set()
commands = set()


def call(cmd, *args, ops=None, ok=True):
    data = json.dumps(dict(version=1, ops=ops)) if ops is not None else None
    run = subprocess.run([exe, *cmd.split(), *args], cwd=root, env=env, capture_output=True,
                         input=data, text=True, encoding='utf-8', timeout=100)
    result = json.loads(run.stdout)
    if (run.returncode == 0) != ok:
        raise RuntimeError(cmd, result.get("error"), result.get("errors"))
    if ok:
        if not cmd.startswith("--") and "--help" not in args:
            commands.add(cmd)
        if ops:
            exercised.update(op["op"] for op in ops)
    return result


def drawing(name, ops):
    doc = name + ".ghostpen"
    result = call("new", "--ops", "-", "--out", doc, ops=ops)
    return call("inspect", doc, "--base", result["revision"])


with tempfile.TemporaryDirectory(prefix="gp-ops-") as home:
    root = Path(home)
    env = {**os.environ, "HOME": home, "PATH": home}
    for key in ("DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR"):
        env.pop(key, None)
    # Static replies must also work without a usable temporary directory.
    blocked = root / "not-a-directory"
    blocked.touch()
    env["TMPDIR"] = str(blocked)
    catalog = call("help", "--json")
    assert list(catalog["commands"]) == ["new", "import", "inspect", "apply", "preview", "check", "export"]
    assert "operations" not in catalog and "capabilities" not in catalog
    assert catalog == call("--help") and len(json.dumps(catalog, ensure_ascii=False).encode()) < 1200
    manifest = call("help", "--full", "--json")
    assert manifest == call("schema", "--full")
    assert manifest["version"] == catalog["version"] == call("version")["version"]
    assert call("apply", "--help") == call("help", "apply")
    for cmd, spec in manifest["capabilities"]["commands"].items():
        page = call("help", *cmd.split())
        assert page["command"] == cmd and page["parameters"] == spec["parameters"]
        assert "operations" not in page and len(json.dumps(page, ensure_ascii=False).encode()) < 3000
    groups = call("schema")["groups"]
    assert groups == call("help", "apply")["groups"]
    names = [op for g in groups for op in call("schema", g)["operations"]]
    assert sorted(names) == sorted(manifest["operations"])
    for op in names:
        page = call("schema", op)
        assert page["operation"] == op and page["example"] == manifest["operations"][op]["example"]
        assert page["parameters"] == manifest["capabilities"]["operations"][op]["parameters"]
    assert call("example", "darzens", "--json")["ops"]
    for cmd, *args in [("help", "unknown"), ("schema", "arrow.bad"), ("help", "apply", "--full"),
                       ("version", "--full"), ("example", "other"), ("help", "--ops", "-"),
                       ("inspect", "missing.ghostpen", "--full")]:
        assert call(cmd, *args, ok=False)["error"]["code"] == "INVALID_REQUEST"
    assert "canvas" not in manifest["commands"] and "canvas" not in manifest["capabilities"]
    assert "未知命令" in call("canvas", ok=False)["error"]["message"]
    assert "未知选项" in call("version", "--socket", "unused", ok=False)["error"]["message"]
    assert call("version")["protocol"] == 1
    assert call("schema", "arrow.reverse")["required"] == ["arrow"]
    assert call("template list")["templates"]
    del env["TMPDIR"]
    gestures = drawing("gestures", [
        {"op":"atom.add","label":"O","point":[0,0],"as":"o"},
        {"op":"atom.mark","atom":"o","mark":"pair","action":"place","point":[0,1]},
        {"op":"atom.mark","atom":"o","mark":"pair0","action":"move","point":[1,1],"snap":True},
        {"op":"atom.mark","atom":"o","mark":"charge","action":"place","delta":-1},
        {"op":"atom.mark","atom":"o","mark":"charge","action":"erase"},
        {"op":"bond.draw","from":"o","to":[1,0],"grid":"square"},
        {"op":"arrow.create","kind":"curved","from":{"atom":"o","pair":"pair0"},"to":[2,1],"as":"e"},
        {"op":"arrow.detach","arrow":"e","delta":[0,1]},
        {"op":"text.add","text":"erasable","point":[1,2],"as":"n"},
        {"op":"selection.erase","captions":["n"]},
    ])
    assert gestures["counts"]["bonds"] == 1 and not gestures["captions"]
    assert not gestures["arrows"][0].get("fromOn")
    atoms = drawing("atoms", [
        {"op":"atom.add","label":"C","point":[0,0],"as":"a"},
        {"op":"atom.add","label":"C","point":[1,0],"as":"b"},
        {"op":"atom.add","label":"N","point":[2,0],"as":"c"},
        {"op":"atom.set","atom":"b","label":"O"},
        {"op":"bond.add","from":"a","to":"b","stereo":1,"as":"k"},
        {"op":"bond.reverse","bond":"k"},
        {"op":"bond.set","bond":"k","stereo":0},
        {"op":"bond.rotate","atom":"b","toward":[0,4]},
        {"op":"bond.length","bond":"k","lengthMm":4.5,"fixed":"a"},
        {"op":"bond.add","from":"a","to":"c","as":"h"},
        {"op":"bond.delete","bond":"h"},
        {"op":"atom.delete","atom":"c"},
        {"op":"electron.add","atom":"b","point":[0,2],"as":"dot"},
        {"op":"electron.move","atom":"b","dot":"dot","point":[0,2.1]},
        {"op":"electron.remove","atom":"b","dot":"dot"},
        {"op":"structure.clean","atoms":["a","b"]},
        {"op":"layout.transform","molecules":["a"],"degrees":30},
        {"op":"selection.move","atoms":["a","b"],"delta":[1,0]},
        {"op":"selection.duplicate","atoms":["a","b"],"delta":[6,0]},
        {"op":"ring.add","size":6,"aromatic":True,"point":[-4,0]},
        {"op":"scheme.clean"},
        {"op":"style.set","labelPt":7},
    ])
    assert atoms["counts"]["atoms"] == 10 and atoms["style"]["labelPt"] == 7
    arrows = drawing("arrows", [
        {"op":"atom.add","label":"O","point":[0,0],"as":"a"},
        {"op":"atom.add","label":"C","point":[4,0],"as":"b"},
        {"op":"arrow.create","kind":"curved","from":{"atom":"a"},"to":{"atom":"b"},"as":"e"},
        {"op":"arrow.setRoute","arrow":"e","route":{"side":"right","curvature":.3}},
        {"op":"arrow.setAnchor","arrow":"e","end":"to","atom":"b"},
        {"op":"arrow.setBend","arrow":"e","point":[2,1]},
        {"op":"arrow.setTangents","arrow":"e","end":"from","point":[1,1]},
        {"op":"arrow.setPath","arrow":"e","samples":[[1,1],[2,1],[3,-1]]},
        {"op":"arrow.editNode","arrow":"e","index":0,"part":"split","t":.5},
        {"op":"arrow.setHead","arrow":"e","kind":"fishhook"},
        {"op":"arrow.reverse","arrow":"e"},
        {"op":"arrow.create","kind":"reaction","from":[6,0],"to":[9,0],"as":"r"},
        {"op":"arrow.style","arrow":"r","style":"dashed","end":"left"},
        {"op":"condition.add","text":"test","arrow":"r","as":"t"},
        {"op":"text.set","text":"changed","caption":"t"},
        {"op":"text.add","text":"note","point":[1,2],"as":"n"},
        {"op":"text.delete","caption":"n"},
        {"op":"text.add","text":"delete","point":[1,2],"as":"d"},
        {"op":"selection.delete","captions":["d"]},
        {"op":"arrow.create","kind":"reaction","from":[6,2],"to":[9,2],"as":"q"},
        {"op":"arrow.delete","arrow":"q"},
    ])
    assert arrows["captions"][0]["text"] == "changed" and arrows["arrows"][0]["curve"]
    assert arrows["arrows"][0]["toOn"]["atomId"] == arrows["atoms"][0]["id"]
    groups = drawing("groups", [
        {"op":"template.insert","template":"sn1","as":"s"},
        {"op":"group.replace","target":"s:R1:1","value":"Ph"},
        {"op":"group.expand","target":"s:R1:1"},
        {"op":"group.unlink","target":"s:R1:1"},
    ])
    assert groups["counts"]["atoms"] > 6
    defined = drawing("defined", [
        {"op":"molecule.add","atoms":[{"label":"C","map":1}],"as":"m"},
        {"op":"molecule.add","atoms":[{"label":"C","map":1}],"as":"p"},
        {"op":"step.define","id":"s","reactants":["m"],"products":["p"],"complete":True},
    ])
    assert defined["counts"]["steps"] == 1
    example = call("example","darzens","--json")["ops"]
    linked = drawing("example", example + [
        {"op":"step.replay","id":"s2"},
        {"op":"step.sync","from":"s1","to":["s2","s3"],"scope":"downstream"},
    ])
    assert linked["counts"]["steps"] == 3
    call("draw","--smiles","CO","--out","draw.ghostpen")
    call("clean","atoms.ghostpen","--base",atoms["revision"],"--out","clean.ghostpen")
    call("group replace","groups.ghostpen","--id",next(a["id"] for a in groups["atoms"]
         if a.get("slot",{}).get("slotId","").startswith("R")),"--with","Me","--base",groups["revision"],
         "--out","replaced.ghostpen")
    call("arrow edit","arrows.ghostpen","--id",arrows["arrows"][0]["id"],"--base",arrows["revision"],
         "--to","atom:" + arrows["atoms"][0]["id"],"--out","retied.ghostpen")
    call("apply","arrows.ghostpen","--ops","-","--base",arrows["revision"],"--out","edit.ghostpen",
         ops=[{"op":"text.add","point":[4,2],"text":"ok"}])
    call("preview","arrows.ghostpen","--out","preview.png")
    call("check","arrows.ghostpen")
    call("export","atoms.ghostpen","--out","part.cdxml")
    call("import","part.cdxml","--out","fresh.ghostpen")
    call("new","--out","failed.ghostpen","--ops","-",ops=[{"op":"ring.add","size":9,"point":[0,0]}],ok=False)
    assert not (root / "failed.ghostpen").exists()
    assert set(manifest["operations"]) == exercised, set(manifest["operations"]) - exercised
    assert set(manifest["commands"]) == commands, set(manifest["commands"]) - commands
    print("PASS", len(commands), "CLI commands and", len(exercised), "batch operations, synthetic inputs")
