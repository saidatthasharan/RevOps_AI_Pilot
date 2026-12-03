# RevPilot AI — monorepo governance and workspace layout

This repository is the canonical home for the RevPilot product family: application, platform services, infrastructure, deployment automation, architecture, security and future clients.

## Source of truth
- `apps/web`: browser application (current React/Vite client)
- `apps/mobile`: future mobile client (not yet implemented)
- `apps/marketing-site`: future public website (not yet implemented)
- `services/api`: API service (current Express API)
- `services/worker`: asynchronous workers (future; do not claim implemented)
- `packages/contracts`: shared schemas, API contracts and generated client interfaces
- `packages/ui`: shared accessible UI primitives and design tokens
- `packages/auth`: authentication adapters and policy contracts; provider implementations must be explicitly configured
- `packages/integrations`: vendor connector contracts and adapters
- `packages/agent-runtime`: policy-controlled orchestration runtime (future)
- `infra/terraform`: AWS infrastructure-as-code, staging and production
- `infra/cloudflare`: Cloudflare rules and DNS operating procedures (no live credentials)
- `docs/architecture`: ADRs, system diagrams, domain model and dependency map
- `docs/security`: threat models, security review, tenant isolation and release gates
- `docs/product`: product requirements, workflows and capability matrix
- `docs/operations`: deployment, incident, backup, restore and runbooks
- `docs/integrations`: connector specifications and MyMark integration contract
- `docs/audits`: dated audits and evidence reports
- `tests/`: cross-workspace contract and end-to-end tests

The current application source is not yet committed here. Do not create placeholder application implementations or represent mock functionality as complete. When importing from Replit, preserve its real workspace and Git history where possible, put its existing frontend and API into the canonical app/service locations, and update workspace configuration, scripts, Docker and CI as one reviewed PR.

## Branch policy
- `main`: reviewed, releasable integration branch; protect it and require PR + CI.
- `feature/*`: feature work.
- `fix/*`: targeted fixes.
- `infra/*`: infrastructure work.
- `release/*`: release preparation.
Do not use branches as permanent folders or duplicate complete application trees across branches. Branches are change histories; directories are product structure.

## Multiple clients and authentication
Web, mobile and marketing site are separate deployable applications that share contracts and UI packages where appropriate. Authentication is a platform capability, not a page-specific implementation. Support provider adapters (e.g. Clerk/OIDC) with server-validated identities, organisation membership, RBAC/ABAC and tenant context. Do not create separate identity silos for web and mobile. Native clients must use secure OAuth/OIDC flows (authorization code + PKCE), never embed client secrets. Session, token, refresh, MFA and account-recovery policies must be centrally documented and tested.

## Engineering guardrails
- Never commit secrets, local environment files, Terraform state/plans, real tfvars or private certificates.
- Commit only `*.tfvars.example`; real `terraform.tfvars` stays local.
- Production data must be isolated from demo/synthetic data.
- Every tenant-owned data query must be tenant scoped and protected by database RLS.
- Every state-changing API must validate input, authorize server-side, write audit evidence and enforce idempotency where retries are possible.
- External network calls do not run inside database transactions/locks.
- No direct production deploy from a developer workstation. Use reviewed, commit-pinned CI.
- Never label mock, scaffolded, credentials-required, or untested integrations as live.
- No destructive migration, infrastructure apply, DNS change or production deploy without explicit approval.

## Current delivery status (3 December 2026)
The AWS Terraform foundation is committed under `infra/terraform` and passed its documented offline validation. It has not been applied to an AWS account. The RevPilot app audit found critical shared-demo-tenant and demo-approver issues; the app must not hold real customer data until release gates are satisfied. MCP, RAG and durable worker orchestration remain future platform capabilities unless later code and test evidence proves otherwise.
