"""Read-only Hermes connector sample. Output includes profile labels and process IDs."""
import argparse
import ctypes
import json
import os
import platform
import sqlite3
import subprocess
import time
from collections import defaultdict
from contextlib import closing
from pathlib import Path


def counters(pid):
    """Cumulative CPU seconds, resident KiB and platform-specific memory KiB."""
    if mac:
        # rusage_info_v0 begins with a 16-byte UUID, then 64-bit fields.
        info = (ctypes.c_uint64 * 64)()
        if lib.proc_pid_rusage(pid, 0, ctypes.byref(info)) != 0:
            raise OSError("rusage unavailable")
        return [(info[2] + info[3]) * seconds_per_tick, info[8] // 1024, info[9] // 1024]
    root = Path("/proc") / str(pid)
    stat = (root / "stat").read_text().rsplit(")", 1)[1].split()
    cpu = (int(stat[11]) + int(stat[12])) / os.sysconf("SC_CLK_TCK")
    mem = {}
    for line in (root / "smaps_rollup").read_text().splitlines():
        if line.startswith(("Rss:", "Pss:")):
            mem[line.split(":")[0]] = int(line.split()[1])
    return [cpu, mem["Rss"], mem["Pss"]]


def sample(path, social, children, names):
    pid = int(json.loads((path / "connector.lock").read_text())["pid"])
    ids = [pid]
    processes = {}
    for i in ids:
        ids.extend(children[i])
        role = "root" if i == pid else "python" if "python" in names.get(i, "").lower() else "other"
        processes[str(i)] = counters(i) + [role]
    record = {"pid": pid, "processes": processes}
    uri = (path / "activity.json.sqlite").as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True, timeout=0.25)) as db:
        def val(key):
            row = db.execute("SELECT value FROM local_state WHERE key=?", (key,)).fetchone()
            return json.loads(row[0]) if row else None

        if social:
            status = json.loads((path / "hermes-social-status.json").read_text())
            record["sync"] = status["lastSyncedAt"] / 1000
            record["healthy"] = status["runnerReady"] and status["syncHealthy"]
            record["pending"] = db.execute(
                """SELECT count(*) FROM runtime_tasks WHERE status='running'
                   OR (status='pending' AND (json_extract(value,'$.kind')='dm' OR available_at<=?))""",
                (int(time.time() * 1000),)
            ).fetchone()[0]
        else:
            ns = val("hermes_control_namespace")
            record["sync"] = val(f"hermes_mirror:{ns}:caught-up-at") / 1000
            record["pending"] = sum(len(val(f"{p}:{ns}:queue") or [])
                                    for p in ("hermes_control", "hermes_commands"))
        record["retries"] = db.execute("SELECT count(*) FROM encrypted_retry").fetchone()[0]
    return record


parser = argparse.ArgumentParser()
parser.add_argument("--seconds", type=int, default=300)
parser.add_argument("--interval", type=int, default=5)
parser.add_argument("configs", type=Path, nargs="+")
args = parser.parse_args()
if args.interval < 1 or args.seconds < args.interval or args.seconds % args.interval:
    parser.error("Duration must be a positive multiple of a positive interval.")
mac = platform.system() == "Darwin"
if mac:
    lib = ctypes.CDLL("/usr/lib/libproc.dylib")
    lib.proc_pid_rusage.argtypes = [ctypes.c_int, ctypes.c_int, ctypes.c_void_p]
    ratio = (ctypes.c_uint32 * 2)()
    if ctypes.CDLL(None).mach_timebase_info(ctypes.byref(ratio)) or not ratio[1]:
        raise OSError("Missing Mach timebase")
    seconds_per_tick = ratio[0] / ratio[1] / 1e9
stores = {}
for config in args.configs:
    if config.name not in ("hermes-connection.json", "hermes-social.json"):
        parser.error("Expected a Hermes connection or social config.")
    social = config.name == "hermes-social.json"
    name = json.loads(config.read_text())["profile"] + ("-social" if social else "-direct")
    if name in stores:
        parser.error("Duplicate profile and channel.")
    stores[name] = (config.absolute().parent, social)

start = time.monotonic()
for tick in range(0, args.seconds + 1, args.interval):
    time.sleep(max(0, start + tick - time.monotonic()))
    children, names = defaultdict(list), {}
    for line in subprocess.check_output(["ps", "-axo", "pid=,ppid=,comm="], text=True).splitlines():
        cols = line.split(None, 2)
        if len(cols) == 3:
            children[int(cols[1])].append(int(cols[0]))
            names[int(cols[0])] = cols[2]
    agents = {}
    for name, (path, social) in stores.items():
        try:
            agents[name] = sample(path, social, children, names)
        except (OSError, ValueError, TypeError, KeyError, sqlite3.Error) as error:
            agents[name] = {"error": type(error).__name__}
    print(json.dumps({"time": time.time(), "elapsed": time.monotonic() - start,
                      "metric": "footprint" if mac else "PSS", "agents": agents}), flush=True)
