#!/usr/bin/env python3
"""Regression test for CI dependencies (CI failure: scripts/test_origin_mtls.py could not import
`cryptography` because the workflow installed only Checkov and detect-secrets).

Checks, without network access:
  1. every third-party module imported by scripts/*.py is pinned (`==`) in requirements-ci.in;
  2. every direct pin in requirements-ci.in appears with the same version in the lock file
     requirements-ci.txt, and every line of the lock file is an exact pin;
  3. the workflow installs from the lock file and installs nothing unpinned.
"""
import ast, pathlib, re, sys

root = pathlib.Path(__file__).resolve().parent.parent
FAIL = 0


def expect(cond, msg):
    global FAIL
    print(("PASS: " if cond else "FAIL: ") + msg)
    FAIL |= not cond


def pins(path):
    out = {}
    for line in path.read_text().splitlines():
        line = line.split("#")[0].strip()
        if not line or line.startswith("-"):
            continue
        m = re.fullmatch(r"([A-Za-z0-9_.\-]+)==([A-Za-z0-9_.\-+]+)", line)
        expect(m is not None, f"{path.name}: exact pin: {line}")
        if m:
            out[m.group(1).lower()] = m.group(2)
    return out


direct = pins(root / "requirements-ci.in")
locked = pins(root / "requirements-ci.txt")

local = {p.stem for p in (root / "scripts").glob("*.py")}
for script in sorted((root / "scripts").glob("*.py")):
    for node in ast.walk(ast.parse(script.read_text())):
        names = [a.name for a in node.names] if isinstance(node, ast.Import) else \
                [node.module] if isinstance(node, ast.ImportFrom) and node.module and node.level == 0 else []
        for name in names:
            top = name.split(".")[0]
            if top in sys.stdlib_module_names or top in local:
                continue
            dist = top.lower().replace("_", "-")  # import name == PyPI name for every current import
            expect(dist in direct, f"{script.name} imports '{top}' -> '{dist}' pinned in requirements-ci.in")

for dist, ver in direct.items():
    expect(locked.get(dist) == ver, f"lock file has {dist}=={ver} (found {locked.get(dist)})")

wf = (root / ".github/workflows/terraform-validate.yml").read_text()
installs = [l.strip() for l in wf.splitlines() if "pip install" in l]
expect(any("-r requirements-ci.txt" in l for l in installs), "workflow installs from requirements-ci.txt")
expect(all(re.search(r"pip install( --[a-z-]+)* -r requirements-ci\.txt\s*$", l.removeprefix("- run:").strip()) for l in installs),
       f"workflow has no unpinned pip installs: {installs}")

print("ALL PASSED" if not FAIL else "SOME FAILED")
sys.exit(FAIL)
