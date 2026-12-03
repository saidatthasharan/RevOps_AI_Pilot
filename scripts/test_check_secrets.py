#!/usr/bin/env python3
"""Regression test for scripts/check_secrets.py (CI failure: `.git/FETCH_HEAD` reported as a secret).

Builds a throwaway directory containing:
  - `.git/FETCH_HEAD` with a quoted random hex string (what actions/checkout can write), which must
    NOT be reported, and
  - real source/config files (including `.github/` and `.gitignore`) with random hex strings, which
    MUST still be reported.
The random values are generated at run time, so no secret-like literal is stored in the repository.
"""
import pathlib, re, secrets, sys, tempfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import check_secrets  # noqa: E402

FAIL = 0


def expect(cond, msg):
    global FAIL
    print(("PASS: " if cond else "FAIL: ") + msg)
    FAIL |= not cond


# 1. Pattern unit checks.
pat = re.compile(check_secrets.EXCLUDE_FILES)
for p in [".git/FETCH_HEAD", ".git/objects/ab/cdef", "sub/.git/config", "scripts/__pycache__/x.pyc",
          "modules/a/.terraform/x", ".secrets.baseline"]:
    expect(pat.search(p) is not None, f"excluded: {p}")
for p in ["modules/rds/main.tf", ".github/workflows/terraform-validate.yml", ".gitignore",
          "scripts/gitutil.py", "docs/.gitkeep", "envs/staging/main.tf"]:
    expect(pat.search(p) is None, f"scanned: {p}")

# 2. Functional check with detect-secrets itself.
with tempfile.TemporaryDirectory() as d:
    root = pathlib.Path(d)
    (root / ".git").mkdir()
    (root / ".git/FETCH_HEAD").write_text(f"{secrets.token_hex(20)}\t\tbranch '{secrets.token_hex(20)}' of https://example.invalid/r\n")
    for rel in ["modules/x/main.tf", ".github/workflows/ci.yml", ".gitignore"]:
        f = root / rel
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(f'value = "{secrets.token_hex(20)}"\n')
    found = set(check_secrets.scan(root))
    expect(not any(f.startswith(".git/") for f in found), f".git/ metadata not reported (found: {sorted(found)})")
    for rel in ["modules/x/main.tf", ".github/workflows/ci.yml", ".gitignore"]:
        expect(rel in found, f"real file still scanned and reported: {rel}")

print("ALL PASSED" if not FAIL else "SOME FAILED")
sys.exit(FAIL)
