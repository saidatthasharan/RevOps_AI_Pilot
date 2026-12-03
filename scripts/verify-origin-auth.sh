#!/usr/bin/env bash
# POST-DEPLOYMENT check of origin authentication against the REAL ALB. Not run during review
# (nothing is deployed). Run after an approved apply, from any machine outside Cloudflare.
# Usage: scripts/verify-origin-auth.sh <alb-dns-name> <hostname>
# Pass criteria:
#   1. Direct request to the ALB without a client certificate is refused, either by the security
#      group (timeout: the caller is not a Cloudflare IP) or by mTLS (TLS alert).
#   2. Request through Cloudflare (https://<hostname>/api/healthz) returns 200.
set -uo pipefail
ALB="${1:?alb dns name}"
HOST="${2:?public hostname}"
FAIL=0

echo "1) Direct to origin, no client certificate (must be refused)"
OUT=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 10 --connect-timeout 5 \
  --resolve "$HOST:443:$(getent hosts "$ALB" | awk '{print $1; exit}')" "https://$HOST/api/healthz" 2>&1)
RC=$?
if [[ $RC -eq 0 ]]; then
  echo "   FAIL: origin answered HTTP $OUT without a client certificate"; FAIL=1
elif [[ $RC -eq 28 ]]; then
  echo "   PASS: connection timed out (security group allows Cloudflare IPs only)"
else
  echo "   PASS: refused during TLS (curl exit $RC: ${OUT:0:120})"
fi

echo "2) Through Cloudflare (must succeed)"
CODE=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 15 "https://$HOST/api/healthz")
if [[ "$CODE" == "200" ]]; then echo "   PASS: HTTP 200 via Cloudflare"; else echo "   FAIL: HTTP $CODE via Cloudflare"; FAIL=1; fi

echo "3) Optional deeper check (from a host inside the VPC, e.g. a temporary task):"
echo "   openssl s_client -connect <alb-private-ip>:443 -servername $HOST </dev/null"
echo "   expect: 'certificate required' alert; ALB connection logs show the rejected handshake."
exit $FAIL
