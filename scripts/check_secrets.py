#!/usr/bin/env python3
"""Run detect-secrets and fail on any finding that is not in the reviewed .secrets.baseline."""
import json, pathlib, subprocess, sys

# Paths that are generated metadata, not source or configuration. `.git/` holds Git internals
# (e.g. FETCH_HEAD written by actions/checkout contains commit hashes that look like hex secrets).
# The pattern is anchored to a whole path component so `.github/`, `.gitignore` etc. ARE scanned.
EXCLUDE_FILES = r"((^|/)\.git/|(^|/)__pycache__/|\.terraform/|\.terraform\.lock\.hcl|\.secrets\.baseline)"


def scan(root):
    out = subprocess.run(
        ["detect-secrets", "scan", "--all-files", "--exclude-files", EXCLUDE_FILES],
        cwd=root, capture_output=True, text=True, check=True).stdout
    return json.loads(out)["results"]


def main():
    root = pathlib.Path(__file__).resolve().parent.parent
    results = scan(root)
    baseline = json.loads((root / ".secrets.baseline").read_text())["results"]
    known = {(f, x["hashed_secret"]) for f, xs in baseline.items() for x in xs}
    new = [(f, x["type"], x["line_number"]) for f, xs in results.items() for x in xs if (f, x["hashed_secret"]) not in known]
    total = sum(len(v) for v in results.values())
    for f, t, n in new:
        print(f"NEW POSSIBLE SECRET: {f}:{n} ({t})")
    print(f"detect-secrets: {total} finding(s), {total - len(new)} reviewed false positive(s), {len(new)} new")
    return 1 if new else 0


if __name__ == "__main__":
    sys.exit(main())
