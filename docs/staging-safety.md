# Staging safety

The application currently has **shared demo data (one tenant, audit C2)** and **unauthenticated demo persona selection, including the approver (audit C1)**. Until the application workstream closes those findings, staging must be treated as **public-unsafe**. Anyone who reaches it can act as any persona.

## Rules

| # | Rule | How it is enforced |
|---|---|---|
| S1 | **Synthetic data only.** No real customer names, deals, Jira projects or exports. | `data_classification = "synthetic"` is required for staging; plan fails otherwise (`terraform_data.deployment_gates`, tested) |
| S2 | **No live provider credentials.** Clerk *development* instance keys; a separate Atlassian **test** OAuth app connected to a throwaway Jira site; **no Gemini key** (`enable_gemini = false`); a staging-only `SESSION_SECRET` and Jira encryption keys. | Gate `staging_no_live_credentials_confirmed` must be `true` before any staging task runs (tested). Secret containers are per environment, so production values can't be referenced. |
| S3 | **Access-controlled.** Staging is reachable only by named team members. | Gate `staging_access_control_confirmed` must be `true` before any staging task runs (tested). The control itself is Cloudflare Access (below), plus origin mTLS (below). |
| S4 | **Demo mode on, labelled.** | `REVPILOT_DEMO_MODE = "true"` in staging tfvars; production refuses demo mode (tested) |
| S5 | **Not indexed.** | Cloudflare Access login wall; additionally an `X-Robots-Tag: noindex` header via a Cloudflare Transform Rule |
| S6 | **Separate everything.** | Separate AWS account (recommended), VPC, KMS key, database, secrets, ECR repository and state file |

Infrastructure-only staging (`desired_count = 0`: network, database, ALB, no app) needs **no** gate, so the environment can be prepared safely.

## Access control design (Cloudflare changes are documented, not made)

1. **Cloudflare Access (Zero Trust) application** for `staging.<domain>`:
   - policy *Allow* for named emails, or a one-time PIN to an approved email list;
   - session length 8 hours.
   - Cloudflare advertises a free Zero Trust tier for small teams; check the current seat limit at cloudflare.com/plans/zero-trust-services.
2. **Bypass policy** only for `/api/integrations/jira/webhook` and `/api/integrations/jira/oauth/callback`, so the Atlassian **test** app can call back. These routes are still protected by origin mTLS, the app's webhook verification and OAuth `state`, and they only ever see the test Jira site.
3. **Origin mTLS** (`docs/origin-authentication.md`): the staging ALB only accepts connections carrying the **staging** origin-pull certificate, so Cloudflare Access can't be bypassed by going to the ALB directly.

## Before staging may run the app (gate checklist)

- [ ] Cloudflare Access application and policies in place for `staging.<domain>`; tested from a non-listed email (must be blocked)
- [ ] Origin-pull CA committed for staging; per-hostname AOP certificate active in Cloudflare
- [ ] All staging secrets loaded with **sandbox/test** values; reviewer has checked each one
- [ ] Staging database seeded with synthetic data only
- [ ] Reviewer sets `staging_access_control_confirmed = true` and `staging_no_live_credentials_confirmed = true` in a reviewed pull request

## When the app fixes land

After C1 (real approver authorisation), C2 (tenant isolation) and H3 (row-level security) are fixed and verified, staging may be opened to selected pilot users. It still uses synthetic data, unless a separate decision approves a data-handling policy.
