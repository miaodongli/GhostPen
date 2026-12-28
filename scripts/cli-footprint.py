"""Measure CLI discovery and a synthetic create-and-export job on Linux."""
import json
import os
from pathlib import Path
import shutil
import signal
import statistics
import subprocess
import sys
import tempfile
import time

exe = Path(shutil.which(sys.argv[1] if len(sys.argv) > 1 else "ghostpen")).resolve(strict=True)
children = set()


def memory(pid, visited):
    if pid in visited:
        return 0
    visited.add(pid)
    folder = Path("/proc", str(pid))
    try:
        name = (folder / "comm").read_text().strip()
        children.add((pid, name))
        rss = int((folder / "statm").read_text().split()[1]) * os.sysconf("SC_PAGE_SIZE")
        tasks = list((folder / "task").iterdir())
    except (OSError, IndexError):
        return 0
    for task in tasks:
        try:
            pids = (task / "children").read_text().split()
        except OSError:
            continue
        for child in pids:
            raise AssertionError(f"Unexpected CLI subprocess: {child}")
    return rss


def query(*args):
    # Measure end-to-end launches without the 20 ms sampling delay used for
    # file jobs. These queries must not require working temporary storage.
    elapsed = []
    for _ in range(5):
        start = time.monotonic()
        result = subprocess.run([exe, *args], cwd=folder, env={**env, "PATH": "", "TMPDIR": "/dev/null"},
                                capture_output=True, check=True, timeout=10)
        elapsed.append((time.monotonic() - start) * 1000)
        assert json.loads(result.stdout)["ok"]
    print(" ".join(args), "median of 5", round(statistics.median(elapsed), 1), "ms,", len(result.stdout), "bytes")


def command(*args):
    start = time.monotonic()
    peak = 0
    # Limit observation to the children of this command. The replies from
    # the small synthetic drawing fit in one pipe and contain no user data.
    with tempfile.TemporaryFile() as reply:
        proc = subprocess.Popen([exe, *args], cwd=folder, env=env, stdout=reply, stderr=subprocess.DEVNULL)
        while proc.poll() is None:
            peak = max(peak, memory(proc.pid, set()))
            time.sleep(.02)
        reply.seek(0)
        result = json.load(reply)
        assert proc.returncode == 0 and result["ok"], args[0]
    print(args[0], round(time.monotonic() - start, 2), "s, sampled process-tree RSS",
          round(peak / 1024**2, 1), "MiB (shared pages counted per process)")
    return result


def alive():
    active = []
    for pid, name in children:
        try:
            status = Path("/proc",str(pid),"status").read_text()
            if "State:\tZ" not in status and f"Name:\t{name}\n" in status:
                active.append(name)
        except OSError:
            continue
    return active


def cancel(sig, rendering=False):
    # Interrupt the CLI only. First wait on input, then cancel the real renderer.
    args = (["new", "--smiles", "c1ccccc1", "--out", "cancel.ghostpen"] if rendering else
            ["new", "--ops", "-", "--out", "cancel.ghostpen"])
    proc = subprocess.Popen([exe, *args],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        env=env, cwd=folder, start_new_session=True)
    try:
        deadline = time.monotonic() + 8
        while proc.poll() is None and time.monotonic() < deadline:
            size = memory(proc.pid, set())
            # After the interrupt handler starts, wait for stdin or real engine work.
            if len(list(Path("/proc", str(proc.pid), "task").iterdir())) >= 3 and (
                    not rendering or size > 24 * 1024**2):
                break
            time.sleep(.002)
        assert proc.poll() is None
        active = alive()
        start = time.monotonic()
        proc.send_signal(sig)
        assert proc.wait(timeout=7) != 0
        time.sleep(.5)
        print("CLI", sig.name, "seconds until check", round(time.monotonic() - start, 2),
              "at signal", sorted(active), "still active", alive(), "temporary entries", len(list(tmp.iterdir())))
        assert json.load(proc.stdout)["error"]["code"] == "CANCELLED"
        assert not alive() and not any(tmp.iterdir())
        assert not Path(folder,"cancel.ghostpen").exists()
    finally:
        # Even older launchers without cancellation will exit on EOF.
        proc.stdin.close()
        if proc.poll() is None:
            proc.wait(timeout=5)


with tempfile.TemporaryDirectory(prefix="gp-footprint-") as folder:
    tmp = Path(folder, "private")
    tmp.mkdir(mode=0o700)
    env = dict(HOME=folder, LANG="C.UTF-8", PATH=folder,TMPDIR=str(tmp))
    query("--version")
    query("help", "--json")
    query("help", "apply")
    query("schema", "arrow")
    query("schema", "arrow.reverse")
    sample = dict(version=1,ops=[{"op":"ring.add","point":[0,0],"size":6,"aromatic":True}])
    Path(folder,"batch.json").write_text(json.dumps(sample))
    doc = command("new","--ops","batch.json","--out","ring.ghostpen")
    command("export","ring.ghostpen","--base",doc["revision"],"--visual","--strict","--width-mm","83","--out","ring.svg")
    time.sleep(.5)
    remaining = alive()
    print("No child processes observed, still active", len(remaining))
    assert not remaining, remaining
    cancel(signal.SIGTERM)
    cancel(signal.SIGINT, rendering=True)
