# Deployment and operations runbook

**Nothing in this runbook has been executed.** It describes how the infrastructure *would* be operated after the founder approves the package.

## 0. One-time setup (per AWS account, after approval)

1. Create two AWS accounts, staging and production (recommended), under AWS Organizations. Enable MFA on root and CloudTrail.
2. An administrator applies `bootstrap/` locally, with their own short-lived credentials, once per account. This creates the state bucket and the GitHub OIDC roles.
3. In GitHub, create Environments `staging` and `production`. Production requires a reviewer. Store the role ARNs as environment **variables**; they are not secrets.
4. Copy `envs/<env>/backend.hcl.example` to `backend.hcl` and fill in the bucket name.
5. Replace every `REPLACE` value in `envs/<env>/terraform.tfvars`.
6. Create the environment's origin-pull CA and Cloudflare client certificate; commit `envs/<env>/origin-ca/ca-bundle.pem` (public certificate only); set the two expiry dates (`docs/origin-authentication.md`).
7. Staging only: complete the checklist in `docs/staging-safety.md` before setting the two staging gate variables to `true`.

## 1. First deploy of an environment

| Step | Command / action | Check |
|---|---|---|
| 1 | Check Cloudflare IP ranges against the defaults in `modules/stack/main.tf` | Lists match |
| 2 | `terraform init -backend-config=backend.hcl` | |
| 3 | `terraform plan -var image_tag=<sha> -out tfplan`. A human reviews the plan. | No unexpected deletes |
| 4 | **First apply, with ECS desired count 0:** `terraform apply -var image_tag=<sha> -var desired_count=0 -var autoscaling_min=0`. This creates the network, DB, ECR, secret containers and ALB, but no running app yet. | apply succeeds |
| 5 | Put `certificate_validation_records` into Cloudflare as DNS-only. Wait for the certificate to show "Issued". | ACM console |
| 6 | **Load secret values** (below). | each secret has a value |
| 7 | **Create database users** (below). | |
| 8 | CI builds and pushes the image `revpilot/app-<env>:<sha>`. | image scan has no criticals |
| 9 | Run the migration (§3). | exit code 0 |
| 10 | `terraform apply -var image_tag=<sha>` with the normal counts and `wait_for_certificate_validation = true`. **The plan refuses to run app tasks until the deployment gates pass** (staging: access control + sandbox credentials; production: app security fixes). | service steady, targets healthy |
| 11 | Enable per-hostname AOP in Cloudflare, then create the proxied Cloudflare CNAME and settings (`cloudflare-plan.md`). | `https://<domain>/api/healthz` returns 200 |
| 11a | `scripts/verify-origin-auth.sh <alb_dns_name> <domain>` | direct request refused; via Cloudflare 200 |
| 12 | Confirm the SNS subscription emails. | |

### Loading secret values (out of band; never through Terraform or Git)

An administrator runs this for each secret from their own terminal. The value is read from standard input (paste it, press Enter, then Ctrl-D), so it never appears in the command line or shell history:

```bash
aws secretsmanager put-secret-value --secret-id revpilot-staging/session-secret --secret-string file:///dev/stdin
```

Secrets per environment: `database-url`, `database-migration-url`, `session-secret`, `clerk-secret-key`, `clerk-publishable-key`, `jira-client-id`, `jira-client-secret`, `jira-token-encryption-key`, `jira-oauth-state-secret`, and `gemini-api-key` only when `enable_gemini = true`. **Staging and production must use different values**, including separate Clerk instances and Jira OAuth apps.

### Database users (least privilege)

The RDS admin password lives in the secret shown by `db_master_user_secret_arn`. Use it **once**, from a temporary ECS task or bastion inside the VPC (the DB isn't reachable from the internet), to create:

- `revpilot_migrator`: owns the schema; used only by the migration task (`database-migration-url`).
- `revpilot_app`: `SELECT/INSERT/UPDATE/DELETE` on the tables, with no DDL (`database-url`).

Both connection strings must include `sslmode=require`.

## 2. Routine deploy (every merge to main)

1. CI runs tests and builds the image tagged with the **full Git SHA**, then pushes it. ECR refuses to overwrite a tag.
2. CI (staging automatically; production after reviewer approval):
   1. `scripts/run-migration.sh <env> <sha>` (release stage). If it fails, the deploy stops and the running version is untouched.
   2. `terraform apply -var image_tag=<sha>`.
3. ECS performs a rolling deploy. New tasks must pass the ALB health check before old ones are drained (30 s). If new tasks keep failing, the **circuit breaker rolls back automatically**.
4. Smoke test: `/api/healthz`, log in, open the Approvals page, check the Jira connection status.

Migrations must be **backward compatible** (expand → deploy → contract), because old and new tasks run side by side during a rolling deploy.

## 3. Rollback

| Situation | Action |
|---|---|
| New tasks never become healthy | Automatic: the circuit breaker restores the previous task definition. Confirm in the ECS service "Deployments" tab. |
| New version is healthy but wrong | `terraform apply -var image_tag=<previous-sha>`. The previous images are kept (the last 30). This takes about 2–5 minutes. |
| Emergency, Terraform unavailable | `aws ecs update-service --cluster revpilot-<env> --service revpilot-<env>-app --task-definition revpilot-<env>-app:<previous-revision>`, then reconcile with Terraform afterwards. |
| A migration broke data | Restore the DB (§4) to a new instance. Expand/contract migrations avoid most cases. |

## 4. Backup and restore

- **Automated backups:** daily, 7 days (staging) or 14 days (production; 30 in the resilient profile), with point-in-time recovery to any second in that window. The backup window is 02:00–03:00 IST.
- **Final snapshot** on deletion; automated backups are kept after deletion.
- **Restore** (always to a **new** instance; never overwrite):
  1. RDS console → Automated backups → *Restore to point in time*, or `aws rds restore-db-instance-to-point-in-time`. Use the same subnet group, security group, parameter group and KMS key.
  2. Check the data in the new instance.
  3. Update the `database-url` and `database-migration-url` secret values to the new endpoint, then force a new deployment: `aws ecs update-service … --force-new-deployment`.
  4. Afterwards, bring Terraform back in line (import the new instance, or rename it).
- **Restore drill:** once per quarter, restore staging into a scratch instance and time it. Target: under 1 hour (estimate, to be measured).

## 5. Logging, alerting and incident response

- **Logs:** app logs go to `/revpilot/<env>/app` (pino JSON), the migration task to the `migrate/` stream, plus `/revpilot/<env>/vpc-flow-logs`, RDS `postgresql` logs and ALB access logs in S3.
- **Alarms** go to SNS email: ALB 5xx, target 5xx, unhealthy targets, p95 latency, ECS CPU/memory, running tasks below minimum, RDS CPU/storage/memory/connections.

### Incident checklist

1. **Acknowledge** in the team channel. Note the start time.
2. **Triage** by alarm:
   - *Unhealthy targets / tasks low:* ECS → service → Events and stopped-task reasons. Common causes: a secret is missing, a bad deploy (roll back), or the DB is unreachable.
   - *5xx spike:* app logs in CloudWatch Logs Insights:
     ```
     fields @timestamp, level, msg, err.message | filter level >= 50 | sort @timestamp desc | limit 50
     ```
   - *DB connections high / latency high:* likely audit H1 (locks held during Gemini/Jira calls). Scale tasks *down* if the pool is exhausted, check `pg_stat_activity`, and kill long-idle transactions.
   - *Jira sync broken:* check Cloudflare Security Events for blocks on `/api/integrations/jira/webhook`.
3. **Mitigate first** (roll back, scale, or block abusive traffic in Cloudflare), then find the root cause.
4. **Communicate** to affected pilot customers if the outage lasts more than 15 minutes.
5. **Postmortem** within 5 working days.

### Secret rotation (manual)

Put the new value in the secret, then run `aws ecs update-service … --force-new-deployment`. Tasks read secrets only at start-up. Revoke the old key at the provider **after** the deploy is healthy. Rotate the DB app password quarterly, and rotate any key immediately if it might be exposed.

## 6. Cost monitoring

Budget emails arrive at 80% of actual and 100% of forecast. Check Cost Explorer weekly in month 1, then monthly. See `cost-estimate.md` for the levers.
