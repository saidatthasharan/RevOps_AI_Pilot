#!/usr/bin/env python3
"""Run detect-secrets and fail on any finding that is not in the reviewed .secrets.baseline."""
import json, pathlib, subprocess, sys

root = pathlib.Path(__file__).resolve().parent.parent
scan = json.loads(subprocess.run(
    ["detect-secrets", "scan", "--all-files", "--exclude-files", r"(\.terraform/|\.terraform\.lock\.hcl|\.secrets\.baseline)"],
    cwd=root, capture_output=True, text=True, check=True).stdout)["results"]
baseline = json.loads((root / ".secrets.baseline").read_text())["results"]
known = {(f, x["hashed_secret"]) for f, xs in baseline.items() for x in xs}
new = [(f, x["type"], x["line_number"]) for f, xs in scan.items() for x in xs if (f, x["hashed_secret"]) not in known]
total = sum(len(v) for v in scan.values())
for f, t, n in new:
    print(f"NEW POSSIBLE SECRET: {f}:{n} ({t})")
print(f"detect-secrets: {total} finding(s), {total - len(new)} reviewed false positive(s), {len(new)} new")
sys.exit(1 if new else 0)
