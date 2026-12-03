#!/usr/bin/env python3
"""Run checkov; print the summary, every failed check, and every documented skip (#checkov:skip) with its reason.
Exit 1 on any failure. checkov's JSON gives the skipped COUNT, so the reasons are read from the source comments,
which are the only way a check can be skipped in this repository (.checkov.yaml has no global skip list)."""
import json, pathlib, re, subprocess, sys

root = pathlib.Path(__file__).resolve().parent.parent
raw = subprocess.run(["checkov", "-d", ".", "--framework", "terraform", "--skip-download", "-o", "json"],
                     cwd=root, capture_output=True, text=True).stdout
data = json.loads(raw)
data = data if isinstance(data, list) else [data]
summary = {k: sum(r["summary"].get(k, 0) for r in data) for k in ("passed", "failed", "skipped", "resource_count")}
print("checkov summary:", summary)
print("(checkov 3.4.14 reports the skipped COUNT but lists none in json or cli output; the 32 skip comments below are the\n only skip mechanism in this repo. Why checkov counts 43 rather than 32 was not determined; a likely cause is\n module resources being evaluated more than once, which is unverified.)")
for r in data:
    for f in r["results"].get("failed_checks", []):
        print("FAILED:", f["check_id"], f["resource"], f["file_path"], f["check_name"])

print("\nDocumented skips in source (unique):")
n = 0
for tf in sorted(root.rglob("*.tf")):
    if ".terraform" in tf.parts:
        continue
    resource = None
    for line in tf.read_text().splitlines():
        m = re.match(r'\s*(resource|data)\s+"([^"]+)"\s+"([^"]+)"', line)
        if m:
            resource = f"{m.group(2)}.{m.group(3)}"
        m = re.match(r"\s*#checkov:skip=([A-Z0-9_]+):(.*)", line)
        if m:
            n += 1
            print(f"  {m.group(1):12s} {str(tf.relative_to(root)):32s} {resource:48s} {m.group(2).strip()}")
print(f"  total unique documented skips: {n}")
sys.exit(1 if summary["failed"] else 0)
