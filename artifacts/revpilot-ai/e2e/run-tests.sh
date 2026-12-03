#!/usr/bin/env bash
set +e

export REVPILOT_E2E=1
fixture_file=/tmp/revpilot-e2e-fixtures.json
user_file=/tmp/revpilot-e2e-user.json

pnpm --filter @workspace/api-server exec tsx src/revpilot/e2e-fixtures.ts > "$fixture_file"
seed_status=$?
if [ "$seed_status" -ne 0 ]; then
  exit "$seed_status"
fi

pnpm exec playwright test -c e2e/playwright.config.ts
test_status=$?

pnpm --filter @workspace/api-server exec tsx src/revpilot/e2e-fixtures.ts --cleanup "$fixture_file" "$user_file"
cleanup_status=$?
rm -f "$fixture_file" "$user_file"

if [ "$test_status" -ne 0 ]; then
  exit "$test_status"
fi
exit "$cleanup_status"
