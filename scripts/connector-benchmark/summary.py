"""Print per-profile medians for one sample.py file and optional bridge.mjs file."""
import json
import sys
from statistics import median
from pathlib import Path


def read(path):
    return [json.loads(line) for line in Path(path).read_text().splitlines()]


samples = read(sys.argv[1])
checks = read(sys.argv[2]) if len(sys.argv) > 2 else []
elapsed = samples[-1]["elapsed"] - samples[0]["elapsed"]
if elapsed <= 0:
    raise ValueError("Need multiple samples")
totals = [0.0] * len(samples)
for name in samples[0]["agents"]:
    rows = [s["agents"][name] for s in samples]
    if any("error" in row for row in rows):
        raise ValueError(f"Missing data for {name}. Review the sample before comparing.")
    processes = [r["processes"] for r in rows]
    if any(p.keys() != processes[0].keys() for p in processes):
        raise ValueError(f"Process turnover for {name}. Split the window first.")

    def series(field, role=None):
        return [sum(p[field] for p in group.values() if role is None or p[-1] == role)
                for group in processes]

    rss = [v / 1024 for v in series(1)]
    totals = [a + b for a, b in zip(totals, rss)]
    cpu = series(0)
    ages = sorted(max(0, s["time"] - r["sync"]) for s, r in zip(samples, rows))
    info = {
        "profile": name, "rssMiB": median(rss), "peakMiB": max(rss),
        "pythonMiB": median(series(1, "python")) / 1024,
        samples[0]["metric"] + "MiB": median(series(2)) / 1024,
        "cpuPercent": (cpu[-1] - cpu[0]) * 100 / elapsed,
        "ageP95Seconds": ages[(95 * len(ages) - 1) // 100],
        "maxPending": max(r["pending"] for r in rows),
        "retryRows": rows[-1]["retries"],
    }
    if checks:
        probes = [r for r in checks if r["profile"] + ("-social" if r["social"] else "-direct") == name]
        if sorted(p["round"] for p in probes) != [1, 2, 3] or any("error" in p for p in probes):
            raise ValueError(f"Incomplete bridge checks for {name}")
        info.update(coldMs=median(p["cold"] for p in probes),
                    warmMs=median(x for p in probes for x in p["warm"]))
    print(json.dumps({k: round(v, 3) if isinstance(v, float) else v for k, v in info.items()}))
print(json.dumps({"samples": len(samples), "seconds": elapsed,
                  "rssMiB": median(totals), "peakMiB": max(totals)}))
