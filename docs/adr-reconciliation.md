# Reconciliation with the RevPilot Cloud Architecture Decision Record v0.1

**Source limitation:** I haven't seen the ADR document itself. It isn't in the Replit project, Google Drive or Notion as of 2026-12-03. This reconciliation uses the target components listed in the Task 03 review: **API, workers, SQS with DLQ, PostgreSQL, private S3, KMS, Secrets Manager, CloudWatch.** Please attach the ADR so wording and any further components can be checked.

Rule applied: **nothing is provisioned just to match the diagram.** A component goes into Phase 1 only if the current application uses it. The Task 01 audit found no background workers, no queue consumers and no object-storage feature in the code.

| ADR component | Classification | In this package | Reason / trigger to move it forward |
|---|---|---|---|
| **API** (Node/Express, also serving the React app) | **Included in Phase 1** | `modules/ecs_service` (Fargate service behind the ALB), `modules/alb`, `modules/ecr` | It's the application |
| **PostgreSQL** | **Included in Phase 1** | `modules/rds` (RDS PostgreSQL 16, private, encrypted, TLS forced, backups) | 25 tables in use today |
| **KMS** | **Included in Phase 1** | `modules/kms` (one customer-managed key per environment, rotation on) | Encrypts RDS, secrets, logs, ECR, SNS |
| **Secrets Manager** | **Included in Phase 1** | `modules/secrets` (containers only; values loaded out of band) | Clerk, Jira, session and DB secrets |
| **CloudWatch** | **Included in Phase 1** | `modules/monitoring` (13 alarms, encrypted SNS email, budget), log groups in each module | Operations baseline |
| **Private S3** | **Phase 1 for logs only; app data bucket designed for a later phase** | Phase 1: ALB access/connection-log bucket and origin-CA bucket (both private). Later: `modules/private_bucket` (KMS, versioned, TLS-only, public access blocked; tested, **not wired in**) | Wire in when a feature stores files (exports, attachments, reports) |
| **SQS with DLQ** | **Designed for a later phase** | `modules/queue` (KMS-encrypted queue + DLQ, redrive after 5 attempts, 14-day DLQ retention, DLQ-not-empty and backlog-age alarms, least-privilege worker policy output; tested, **not wired in**) | Wire in when long Gemini/Jira work moves out of the request path. This is also the long-term fix for audit H1/H2 (locks and Jira writes inside DB transactions) |
| **Workers** | **Designed for a later phase** | Design below; no module yet (it would be a second `ecs_service`-style service) | Needs worker code in the app first |
| AWS WAF | **Not required** (Phase 1) | — | Cloudflare WAF + origin mTLS cover the edge; revisit if Cloudflare is ever removed |
| VPC interface endpoints | **Not required** (Phase 1) | Option in `modules/network`, off | Cost more than they save at this traffic level (`cost-estimate.md`) |
| NAT per AZ, Multi-AZ RDS | **Later phase** (resilient profile) | `resilient.tfvars.example` | Before paying customers rely on uptime |

## Worker design (for the later phase)

- **Same image** as the API, different command (e.g. `node dist/worker.mjs`). Same ECR repository and immutable Git-SHA tags, so API and worker always deploy the same commit.
- An ECS service with **no load balancer**, in the private app subnets and its own security group (egress 443 + 5432 only).
- Its own task role with exactly `module.queue.worker_policy_json` (receive/delete on one queue + KMS decrypt). The API task role gets only `sqs:SendMessage` on that queue.
- Scales on queue depth: a target-tracking policy on `ApproximateNumberOfMessagesVisible` per task, with minimum 0 in staging and 1 in production.
- **Idempotent handlers** (Jira issue creation must use an idempotency key stored in PostgreSQL before calling Jira). This is what makes the DLQ redrive safe and fixes H2.
- The DLQ is reviewed daily while the DLQ-not-empty alarm is active. Redrive uses the SQS console "start DLQ redrive" (permission limited to the source queue by `redrive_allow_policy`).
- Estimated extra cost: one 0.25 vCPU / 0.5 GB task ≈ $9.47/month, and SQS < $1/month at pilot scale (`cost-estimate.md`).
