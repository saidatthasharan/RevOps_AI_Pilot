# Architecture — RevPilot AI on AWS (ap-south-1, Mumbai)

Status: **design for review. Nothing has been provisioned.**

## Diagram

```mermaid
flowchart LR
  user([Users' browsers]) -->|HTTPS| cf
  atl([Atlassian Jira<br/>webhooks + OAuth callback]) -->|HTTPS| cf
  subgraph cf[Cloudflare edge]
    dns[DNS, proxied record] --> waf[WAF + rate limits]
    waf --> cache[Cache: /assets/* only]
  end
  cf -->|HTTPS, Full strict, Cloudflare IPs only,<br/>client certificate = RevPilot origin-pull cert (mTLS)| alb

  subgraph aws[AWS account per environment — ap-south-1]
    subgraph vpc[VPC 10.x.0.0/16, 2-3 zones]
      subgraph pub[Public subnets]
        alb[Application Load Balancer<br/>:443 only, TLS 1.2/1.3, mTLS verify<br/>Host rule → app, else 404]
        nat[NAT gateway]
      end
      subgraph app[Private app subnets — no public IPs]
        ecs[ECS Fargate service<br/>Node/Express API + built React app<br/>image tag = Git SHA]
        mig[One-off migration task]
      end
      subgraph db[Private DB subnets — no internet route]
        rds[(RDS PostgreSQL 16<br/>encrypted, TLS forced,<br/>automated backups)]
      end
    end
    ecr[(ECR<br/>immutable tags, scan on push)]
    sm[Secrets Manager<br/>one container per secret]
    kms[KMS key per environment]
    cw[CloudWatch logs, alarms<br/>SNS email, Budgets]
  end

  alb --> ecs
  ecs -->|5432 TLS| rds
  mig -->|5432 TLS| rds
  ecs -->|outbound HTTPS| nat --> ext([Clerk, Atlassian API, Gemini])
  ecr -. image pull .-> ecs
  sm -. injected at start .-> ecs
  kms -. encrypts .-> rds & sm & cw & ecr
  ecs -. logs/metrics .-> cw
```

## Request path

1. A browser or Atlassian calls `https://<domain>`. Cloudflare resolves the name, applies WAF and rate-limit rules, and serves cached `/assets/*` files directly.
2. Everything else is forwarded to the ALB over HTTPS. The ALB security group only accepts Cloudflare's published IP ranges. Cloudflare must also present RevPilot's origin-pull client certificate (Authenticated Origin Pulls), which the ALB verifies with mutual TLS; without it the TLS handshake fails. The ALB only forwards requests whose `Host` header is the approved domain; everything else gets a 404.
3. The ALB forwards to healthy Fargate tasks in private subnets. One Express process serves both `/api/*` and the React app, so cookies and the Origin checks keep working (same origin).
4. Tasks reach PostgreSQL in isolated DB subnets. They reach Clerk, Atlassian and Gemini through the NAT gateway, which has a fixed public IP.

## Environment separation

| | Staging | Production |
|---|---|---|
| Terraform root | `envs/staging` | `envs/production` |
| State file | `staging/terraform.tfstate` | `production/terraform.tfstate` |
| VPC CIDR | 10.20.0.0/16 | 10.30.0.0/16 |
| KMS key, secrets, DB, ECR repo, cluster | `revpilot-staging*` | `revpilot-production*` |
| Recommended AWS account | separate | separate |
| Demo mode | on | off |
| Deletion protection | off | on |

Both environments use **identical code** (`modules/stack`). Only `terraform.tfvars` differs; `scripts/check_consistency.py` enforces this.

## Repository layout

```
revpilot-infra/
├── modules/
│   ├── kms/              customer-managed key, rotation on
│   ├── network/          VPC, 3 subnet tiers, NAT (single|per_az), S3 endpoint, flow logs
│   ├── security_groups/  ALB ← Cloudflare only; app ← ALB only; DB ← app only
│   ├── ecr/              immutable tags, scan on push, lifecycle
│   ├── alb/              ALB, ACM cert, HTTPS listener, host rule, access logs
│   ├── rds/              PostgreSQL, managed master password, force_ssl, backups
│   ├── secrets/          secret containers only (never values)
│   ├── ecs_service/      cluster, roles, task defs (app + migration), service, autoscaling
│   ├── monitoring/       SNS (encrypted), 13 alarms (incl. TLS errors, certificate expiry), monthly budget
│   ├── stack/            wires the Phase 1 modules into one environment
│   ├── queue/            LATER PHASE: SQS + DLQ (tested, not wired in)
│   └── private_bucket/   LATER PHASE: private KMS S3 bucket (tested, not wired in)
├── envs/{staging,production}/   root configs, tfvars, deployment gates, origin-ca/, mocked plan tests
├── bootstrap/            state bucket + GitHub OIDC roles (one-time, not applied)
├── examples/             Dockerfile + app deploy workflow (for the app repo, after review)
├── scripts/              validate.sh, check_consistency.py, check_secrets.py, cost_model.py,
│                         test_origin_mtls.py, verify-origin-auth.sh, run-migration.sh
├── reports/              raw validation output (validation-output.txt)
├── .github/workflows/    terraform-validate.yml (no credentials)
└── docs/                 this file and the rest of the handoff
```

## Health checks

- **ALB target check:** `GET /api/healthz` every 15 s. 2 passes mark a task healthy, 3 failures mark it unhealthy. This endpoint exists today but **does not check the database**. Recommended: add `/api/readyz` (runs `SELECT 1`) and set `health_check_path = "/api/readyz"`.
- **Container check (liveness):** the same path, called from inside the container with Node's `fetch`. ECS replaces the container after 3 failures.
- **Deploy gate:** the ECS deployment circuit breaker rolls back automatically if new tasks never become healthy.

## Required application changes (not made; outside this task)

1. Express must serve the built React app with an SPA fallback, for same-origin serving.
2. Add `app.set("trust proxy", …)` so the rate limiter sees real client IPs (audit M1). Cloudflare sends `CF-Connecting-IP`, and the ALB appends to `X-Forwarded-For`.
3. Add `/api/readyz`.
4. Replace `drizzle-kit push` with versioned migrations plus a `migrate` script (audit M5). Until then the migration task's command is a placeholder.
5. Fix the audit P0/P1 findings (C1, C2, H1–H3) before real customer data is used.
