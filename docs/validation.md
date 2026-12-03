# Validation results (Task 03)

**Raw output:** `reports/validation-output.txt` is the complete, unedited output of `scripts/validate.sh`. Only local folder paths were replaced with `<repo>` and `<scratchpad>`.

- **Run:** 2026-12-03, inside an isolated container. **No AWS or Cloudflare credentials were present or used. Nothing was provisioned, applied or deployed.**
- **Final line:** `ALL CHECKS PASSED` (exit code 0, 38 `PASS` lines, 0 `FAIL`).
- **Tools:**
  - Terraform 1.16.7.
  - AWS provider 6.72.0, from a local copy because the public Terraform registry is blocked in the build environment.
  - checkov 3.4.14, detect-secrets 1.5.55, Python 3.13, OpenSSL 3.0.13.

Re-run it yourself (no cloud credentials needed):

```bash
scripts/validate.sh
```

## Summary

| # | Check | Result |
|---|---|---|
| 1 | `terraform fmt -check -recursive` | **Pass** |
| 2 | `terraform init -backend=false` + `terraform validate`: 12 modules, 2 environments, bootstrap | **Pass** (15/15) |
| 3 | `terraform test`: offline **plans** against a mocked AWS provider | **Pass**: 27 runs in 10 test files, 0 failed (listed below) |
| 4 | Module consistency (`scripts/check_consistency.py`): staging and production use identical code; only allowed values differ | **Pass**. Also checks that staging is `synthetic`, that origin mTLS is on in both environments, and that production `app_release_gate_confirmed` is still `false` |
| 5 | checkov | **386 passed, 0 failed, 43 skipped** (see the next section) |
| 6 | detect-secrets | **0 new findings**. 32 findings were reviewed one by one and recorded in `.secrets.baseline` as false positives: secret *names*, fake test ARNs, and a dummy `TESTONLY` certificate/key used by the tests |
| 7 | grep for secret-value resources, AWS access keys, private keys | **Pass** (none) |
| 8 | Origin mTLS functional test (`scripts/test_origin_mtls.py`) | **Pass**, 4/4 (see `origin-authentication.md`) |
| 9 | Cost document matches the cost model (`scripts/cost_model.py`) | **Pass** |
| 10 | `bash -n` syntax check on `run-migration.sh` and `verify-origin-auth.sh` | **Pass** (syntax only) |

## checkov: findings and skipped checks

- **Failed checks: 0.**
- **Skipped checks:** checkov reports 43 skipped but does not list them in its JSON or CLI output (checkov 3.4.14).
  - The only way a check is skipped in this repository is an inline `#checkov:skip=<ID>:<reason>` comment. There is no global skip list.
  - `scripts/checkov_report.py` therefore lists those comments. There are **32 unique documented skips**, each with its reason, in the raw report under "=== 4".
  - **Not determined:** why checkov counts 43 rather than 32. A likely cause is that resources inside modules are evaluated more than once, but this is **unverified**.
- **Skips by category:**
  - Logging/replication/event notifications on small buckets (ALB logs, origin-CA trust store, state, later-phase bucket).
  - Standard KMS key-policy wildcards.
  - Founder cost decisions behind variables: Multi-AZ, Performance Insights, enhanced monitoring, flow-log retention.
  - Deletion protection, which is a variable (on in production).
  - Cloudflare used instead of AWS WAF.
  - HTTP between the ALB and tasks inside private subnets.
  - Third-party secrets that AWS cannot auto-rotate.
  - Three security-group "not attached" false positives (checkov can't follow module outputs).

## Mocked plan tests (27 runs)

| File | Runs | What they prove |
|---|---|---|
| `envs/staging/tests/plan.tftest.hcl` | 6 | Plans when the gates are confirmed. Infrastructure-only (0 tasks) needs no gates. **Tasks blocked without access control + sandbox credentials. Customer data rejected. Tasks require origin mTLS.** `latest` image tag rejected |
| `envs/production/tests/plan.tftest.hcl` | 6 | Plans when the release gate is confirmed. **Blocked until the app security fixes are confirmed.** Infrastructure-only allowed. **Demo mode rejected.** `latest` rejected. Resilient profile plans |
| `modules/alb/tests/origin_auth.tftest.hcl` | 4 | Listener mTLS `verify`; expiry not ignored; trust store built from the RevPilot bundle. Missing bundle refused. **Bundle containing a private key refused.** Near-expiry warning fires |
| `modules/network/tests` | 3 | Three subnet tiers; DB route table has no routes; per-AZ NAT; a single zone is rejected |
| `modules/security_groups/tests` | 2 | Only Cloudflare reaches the ALB, only the app reaches the DB; an open-internet origin is detectable |
| `modules/ecs_service/tests` | 2 | Private tasks, secrets by ARN reference only, safe deploys; `latest` rejected |
| `modules/rds/tests` | 1 | Private, encrypted, TLS forced, backed up |
| `modules/secrets/tests` | 1 | Secret containers only (no values), encrypted with the environment key |
| `modules/queue/tests` (later phase) | 1 | SQS + DLQ, both KMS-encrypted, redrive, alarms |
| `modules/private_bucket/tests` (later phase) | 1 | Private, KMS-encrypted, TLS-only, versioned |

## What was NOT tested (and why)

| Not tested | Why | When / how it will be tested |
|---|---|---|
| A real `terraform plan` against AWS | Not allowed (no credentials, no AWS access) | First step after approval, with an administrator's credentials. Read-only |
| `terraform apply`, real resources, real costs | Not allowed | After approval; staging first, at desired count 0 |
| ALB mTLS on a **real** ALB and Cloudflare AOP end to end | Nothing deployed; Cloudflare must not be changed | `scripts/verify-origin-auth.sh` after an approved deployment. The local test proves the rule, not AWS's implementation |
| Whether ALB counts mTLS rejections in `ClientTLSNegotiationErrorCount`; whether mTLS changes LCU charges | AWS docs couldn't be fetched; not stated in the search results | Check connection logs and the bill after deployment |
| Cloudflare DNS, WAF, cache, rate-limit and Access rules | Plan only (`cloudflare-plan.md`, `staging-safety.md`); no Cloudflare changes allowed | Manually at go-live, after approval |
| Docker image build (`examples/Dockerfile.example`) and the app deploy workflow | Belong to the app repository, which must not be touched | App workstream, after review |
| Database migrations | The app has no versioned migrations yet (app finding M5) | App workstream |
| GitHub Actions workflows actually running | No push to GitHub happened during validation | Runs automatically once the repo is on GitHub (`terraform-validate.yml`, no credentials) |
| Cloudflare IP list currency | Cloudflare's site couldn't be fetched | Compare with cloudflare.com/ips before each apply (runbook step 1) |
| tflint, gitleaks, trivy, terraform-compliance | Not installed; downloads blocked | Optional additions to CI |
| Prices | Taken from the AWS Price List API (file dates in `cost-estimate.md`). Usage figures are assumptions | AWS Budgets + Cost Explorer after deployment |
