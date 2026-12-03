#!/usr/bin/env bash
# Static validation — needs NO cloud credentials and creates NOTHING.
# Usage: scripts/validate.sh            (uses `terraform` on PATH and the public registry)
#        TF_PLUGIN_DIR=/path/to/mirror scripts/validate.sh   (offline provider mirror)
set -uo pipefail
cd "$(dirname "$0")/.."
TF="${TERRAFORM:-terraform}"
INIT_ARGS=(-backend=false -input=false)
[[ -n "${TF_PLUGIN_DIR:-}" ]] && INIT_ARGS+=(-plugin-dir="$TF_PLUGIN_DIR")
FAIL=0
step() { echo; echo "=== $*"; }
check() { echo "\$ $*"; if "$@"; then echo "PASS: $*"; else echo "FAIL: $*"; FAIL=1; fi; }

step "1. Formatting"
check "$TF" fmt -check -recursive

step "2. Init + validate + mocked plan tests (every module, both environments, bootstrap)"
for dir in modules/* envs/staging envs/production bootstrap; do
  ( cd "$dir" && "$TF" init "${INIT_ARGS[@]}" >/dev/null ) || { echo "FAIL: init $dir"; FAIL=1; continue; }
  check bash -c "cd '$dir' && '$TF' validate -no-color"
  if [[ -d "$dir/tests" ]]; then check bash -c "cd '$dir' && '$TF' test -no-color"; fi
done

step "3. Module consistency"
check python3 scripts/check_consistency.py

step "4. Security scan (checkov): failed and skipped checks with reasons"
if command -v checkov >/dev/null; then
  check python3 scripts/checkov_report.py
else echo "SKIP: checkov not installed (pip install checkov)"; fi

step "5. Secret scan"
if command -v detect-secrets >/dev/null; then
  # .secrets.baseline lists findings already reviewed as false positives (secret NAMES and fake
  # test ARNs). Any finding not in the baseline fails the check.
  check python3 scripts/check_secrets.py
else echo "SKIP: detect-secrets not installed (pip install detect-secrets)"; fi
check bash -c "! grep -rIlE 'resource \"aws_secretsmanager_secret_version\"|AKIA[0-9A-Z]{16}|BEGIN (RSA|EC|OPENSSH) PRIVATE KEY' --exclude-dir=.terraform --exclude-dir=.git --exclude-dir=reports --exclude=validate.sh --exclude=check_consistency.py ."

step "6. Origin authentication functional test (local TLS server, throwaway certificates)"
check python3 scripts/test_origin_mtls.py

step "7. Cost document is up to date with the cost model"
check bash -c "python3 scripts/cost_model.py | diff -q - docs/cost-estimate.md"

step "8. Script syntax"
check bash -n scripts/run-migration.sh
check bash -n scripts/verify-origin-auth.sh

step "9. CI regression checks"
check python3 scripts/test_ci_dependencies.py
if command -v detect-secrets >/dev/null; then
  check python3 scripts/test_check_secrets.py
else echo "SKIP: detect-secrets not installed (pip install -r requirements-ci.txt)"; fi

echo
if [[ $FAIL -eq 0 ]]; then echo "ALL CHECKS PASSED"; else echo "SOME CHECKS FAILED"; fi
exit $FAIL
