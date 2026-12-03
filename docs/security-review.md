# Security review

Scope: this Terraform package only. Application-level findings are in the Task 01 audit and are referenced where they affect infrastructure.

## Requirement-by-requirement

| Requirement | How it is met | Evidence |
|---|---|---|
| Public ingress only via the intended edge/LB | Three layers: (1) ALB SG allows only TCP 443 from Cloudflare IPv4/IPv6 ranges; (2) **ALB mutual TLS in `verify` mode trusting only RevPilot's own origin-pull CA** (Cloudflare Authenticated Origin Pulls), so other Cloudflare customers and direct connections fail the TLS handshake; (3) ALB default action = 404, only `Host: <domain>` is forwarded. No port-80 listener. | `modules/security_groups`, `modules/alb`; tests `only_edge_reaches_alb_and_only_app_reaches_db`, `listener_requires_cloudflare_client_certificate`, functional `scripts/test_origin_mtls.py`; `docs/origin-authentication.md` |
| App and DB in private subnets | Tasks run in app subnets with `assign_public_ip = false`. DB in a separate tier whose route table has **no routes** (`route = []` also removes any route added by hand). | `modules/network`, `modules/ecs_service`; tests `subnet_tiers_and_isolated_database_routes`, `tasks_private_secrets_by_reference_and_safe_deploys` |
| DB ingress only from app SG | One rule: 5432 from the app SG. No CIDR rules. | test asserts `cidr_ipv4 == null` |
| Least-privilege IAM | Execution role: pull from **this** repo, write to **this** log group, read **this environment's** secrets, decrypt with **this** key. Task role: **no permissions** (the app calls no AWS APIs). ECS Exec off. CI uses OIDC roles, not stored keys; ECR push role is limited to one repo and the `main` branch. | `modules/ecs_service`, `bootstrap/main.tf` |
| No secrets in state, Git, logs or images | Terraform creates secret **containers only**; there are no `aws_secretsmanager_secret_version` resources (enforced by `validate.sh`). RDS generates the admin password itself (`manage_master_user_password`). Secrets reach containers by ARN reference at start-up. `.gitignore` excludes state, plans and `backend.hcl`. | test `Secrets must be injected by ARN reference`; detect-secrets scan |
| Encrypted storage and backups | One KMS key per environment (rotation on) for RDS (and its snapshots), Secrets Manager, CloudWatch logs, ECR, SNS. ALB log bucket uses SSE-S3, the only option ALB supports. State bucket: SSE-KMS + versioning + TLS-only policy. | `modules/kms`, test `database_is_private_encrypted_and_backed_up` |
| Separate staging/production secrets and DBs | Everything is named and keyed per environment (`revpilot-<env>/…`), separate KMS keys, separate state files, and separate AWS accounts recommended. | `modules/stack`, `check_consistency.py` |
| No public DB access | `publicly_accessible = false`, no internet route, SG from app only, `rds.force_ssl = 1`. | test |

## Other controls

- **TLS:** Cloudflare SSL mode **Full (strict)** to an ACM certificate on the ALB, which uses policy `ELBSecurityPolicy-TLS13-1-2-2021-06`. `drop_invalid_header_fields` is on.
- **Images:** ECR tags are immutable; `image_tag` must be a Git SHA (`latest` is rejected by validation and by a test). Scan on push. Runs as the non-root `node` user with a read-only root filesystem (writable `/tmp` only).
- **Deploys:** rolling with 100% minimum healthy; the circuit breaker rolls back automatically.
- **DB hygiene:** `idle_in_transaction_session_timeout = 60s` limits the damage from audit H1 (locks held across external calls). Statements over 1 s are logged.
- **Guard rails:** `allowed_account_ids` stops Terraform running against the wrong AWS account. Production has deletion protection on the ALB and RDS, a final snapshot, and automated backups that are kept after deletion.
- **Locked-down default SG** in every VPC.
- **VPC flow logs** (rejected traffic) go to an encrypted log group.

## Residual risks and accepted exceptions

All checkov exceptions are written next to the code as `#checkov:skip=<ID>:<reason>`.

| Risk / exception | Why accepted for now | How to close |
|---|---|---|
| App egress is 443 to any address | Clerk, Atlassian and Gemini use large, changing IP ranges | AWS Network Firewall domain allow-list (a significant extra hourly cost per zone; price not checked for this package) or an egress proxy |
| No AWS WAF on the ALB | Cloudflare is the WAF, and only Cloudflare can reach the ALB | Add AWS WAF if Cloudflare is ever bypassed or for defence in depth |
| ALB → task traffic is HTTP inside the VPC | Private subnets, SG-restricted | Terminate TLS in the container (self-signed certificate) if compliance requires it |
| ~~Anyone with a Cloudflare account can send traffic from Cloudflare IPs to the ALB~~ | **Closed in Task 03**: per-hostname AOP with a RevPilot CA + ALB mTLS verify | Remaining: verify on the real ALB with `scripts/verify-origin-auth.sh` after an approved deployment |
| Staging exposes unauthenticated persona selection (audit C1) and shared demo data (C2) | Staging is gated: synthetic data only, sandbox credentials only, Cloudflare Access required before tasks run (`docs/staging-safety.md`) | App fixes C1/C2 |
| Secrets not auto-rotated | They are third-party keys | Rotation procedure in the runbook; rotate the DB app password quarterly |
| Multi-AZ RDS off in small production | Cost (founder decision) | `db_multi_az = true` |
| Bootstrap apply role uses `PowerUserAccess` + scoped IAM | Practical starting point | Replace with a hand-written policy after the first successful apply |
| **Application:** approver persona spoofing (C1), single tenant (C2), no RLS (H3) | Infrastructure can't fix these | Must be fixed in the app before real customer data is used |
| **Application:** rate limiter keys on the proxy IP (M1) | Every user would share one bucket behind ALB + Cloudflare | `trust proxy` setting (app change) |
| Cloudflare IP list is hard-coded | It changes rarely | Check https://www.cloudflare.com/ips before each apply (in the runbook) |
