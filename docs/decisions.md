# Decision record: founder approvals

Status: **open, awaiting the founder's review.** Nothing is provisioned until D1 is approved. Every default below is already in the code; changing one is a one-line edit in `envs/<env>/terraform.tfvars`.
Costs are monthly USD **before GST**, from `scripts/cost_model.py` (AWS Price List, ap-south-1). They are estimates, not quotes.

Legend: **Founder input required.** The default can't be assumed, because it needs a business fact (a name, an email, a budget, a risk appetite) or a sign-off. **Default OK.** Engineering can proceed with the default unless the founder objects.

## Part A: the eight core decisions

### D1. Approve provisioning: **Founder input required**
- **Recommended default:** do **not** provision yet. Approve in two steps once D2–D8 are answered:
  1. **Infrastructure-only staging** (`desired_count = 0`: network, database, ALB; no app running) ≈ $103/month (staging total minus the app task).
  2. Staging app tasks only after the staging-safety gates pass (`docs/staging-safety.md`).
  3. **Production app tasks only after** the application workstream closes C1, C2, H1, H2, H3, versioned migrations, trust proxy and `/api/readyz`. This is enforced: production `plan` fails until `app_release_gate_confirmed = true`.
- **Trade-off:** waiting costs nothing. Provisioning staging infrastructure early lets the network, certificates and Cloudflare set-up be rehearsed.
- **Cost:** $0 until approved.

### D2. Domain and hostnames: **Founder input required**
- **Recommended default:** `app.<company-domain>` (production) and `staging.<company-domain>` (staging) on **one** Cloudflare zone.
- **Trade-off:** one zone means one Cloudflare plan covers both. A separate staging domain gives cleaner isolation but needs a second plan if Pro is wanted there.
- **Cost:** $0 extra (domain registration not included).
- **Needed from founder:** the exact domain, and confirmation that its DNS is (or will be) on Cloudflare.

### D3. AWS account structure: **Founder input required**
- **Recommended default:** **two AWS accounts** (staging, production) under AWS Organizations, billed together; root MFA and CloudTrail in both.
- **Trade-off:** separate accounts make it structurally impossible for staging credentials or mistakes to touch production, and give separate cost lines. One account is simpler, but isolation then rests only on naming and IAM.
- **Cost:** $0 for the accounts themselves. Note: the 100 GB/month free internet egress is shared across an Organization's consolidated bill.
- **Needed from founder:** who owns the root/billing account, and the billing address (this decides AISPL/GST invoicing).

### D4. Cloudflare plan and billing: **Founder input required**
- **Recommended default:** **Pro on the zone** (covers production and staging hostnames), **billed monthly for the first 2–3 months, then annually**.
- **Trade-off:** Free has only the *Free* managed ruleset, 5 custom rules and 1 rate-limit rule. Pro adds the full Cloudflare Managed Ruleset and the OWASP Core Ruleset, 20 custom rules and 2 rate-limit rules (figures via web search 2026-12-03; verify on cloudflare.com/plans). For an app holding sales pipeline data, the managed WAF is worth it.
- **Cost:** **+$25 billed monthly**, or **+$20 billed annually ($240 up front)**, plus GST.

### D5. Production size: **Founder input required**
- **Recommended default:** **Small production** for pilots: 2 tasks, 1 NAT, RDS db.t4g.small single-AZ, 14-day backups. **$179.90 AWS + Pro.**
- **Alternative:** **Resilient**: 3 zones, NAT per zone, 3 larger tasks, RDS db.t4g.medium Multi-AZ, 30-day backups. **$551.29 AWS + Pro (+$371.39/month).**
- **Trade-off:** small survives the loss of one task, but not the loss of a zone's NAT or the database host (RDS restore from backup takes roughly an hour; to be measured in a drill). Resilient survives a full zone outage.
- **Rule of thumb:** move to resilient before any customer contract promises uptime.

### D6. Database standby (RDS Multi-AZ) in production: **Founder input required**
- **Recommended default:** **off** for pilots, **on** before uptime commitments.
- **Trade-off:** Multi-AZ keeps a synchronous standby in another zone, with automatic failover typically in minutes. Without it, a host or zone failure means a point-in-time restore to a new instance (data loss limited to the last few minutes; downtime is the restore time).
- **Cost:** **+$37.21/month** on small production (db.t4g.small $30.66 → $61.32, gp3 storage 50 GB $6.55 → $13.10). Already included in resilient.

### D7. NAT gateway layout: **Default OK**
- **Recommended default:** **one NAT gateway** (staging and small production); **one per zone** in resilient.
- **Trade-off:** with one NAT, a zone outage in the NAT's zone cuts all outbound calls (Clerk login, Atlassian, Gemini) even though the app tasks in other zones are fine. Per-zone NAT removes that and avoids cross-zone NAT traffic.
- **Cost:** **+$44.53/month per extra zone** (NAT hours $40.88 + IPv4 $3.65). NAT data processing ($0.056/GB) is unchanged; cross-zone savings are small (~$1 per 100 GB).

### D8. Alert recipients, budgets and certificate owner: **Founder input required**
- **Recommended default:**
  - alerts to the founder plus one named engineer;
  - budgets **$150 staging, $250 small production** ($650 if resilient), with emails at 80% actual and 100% forecast;
  - one named **certificate owner** responsible for the origin-pull client certificate (1-year) and CA expiry reminders.
- **Trade-off:** too low a budget gives alert fatigue; too high hides a runaway cost (e.g. NAT data from a retry loop).
- **Cost:** alarms are inside the estimates (13 per environment, $1.30). Budgets assumed free (verify).
- **Needed from founder:** the email addresses, the budget figures and the certificate owner's name.

## Part B: full decision list (21 items)

| # | Decision | Options | Recommended default | Monthly cost impact | Founder input? |
|---|---|---|---|---|---|
| 1 | Approve provisioning (= D1) | now / staged / later | Staged, behind gates | $0 until approved | **Yes** |
| 2 | Domain names (= D2) | — | `app.` + `staging.` on one zone | $0 | **Yes** |
| 3 | AWS accounts (= D3) | one / two | Two, under Organizations | $0 | **Yes** |
| 4 | Cloudflare plan (= D4) | Free / Pro; monthly / annual | Pro, monthly then annual | +$25 or +$20 | **Yes** |
| 5 | Production size (= D5) | small / resilient | Small for pilots | resilient +$371.39 | **Yes** |
| 6 | RDS Multi-AZ (= D6) | off / on | Off for pilots | +$37.21 | **Yes** |
| 7 | NAT layout (= D7) | single / per zone | Single (per zone in resilient) | +$44.53 per zone | Default OK |
| 8 | Alerts, budgets, certificate owner (= D8) | — | Founder + engineer; $150/$250 | ~$0 | **Yes** |
| 9 | CPU architecture | x86 / ARM64 (Graviton) | x86 now; test ARM64 later | ARM64 saves $16.67 on 2 small tasks | Default OK |
| 10 | Log retention | 14/30/90/365 days | Staging 14, production 90 | 1 year ≈ +$2.70 | Default OK |
| 11 | Supabase for staging | RDS / Supabase | **RDS** (matches production, stays private) | ≈ same | Default OK |
| 12 | Gemini on day one | `enable_gemini` | Off; production only after a key is approved; never in staging | Gemini API cost not modelled | **Yes** (vendor/data decision) |
| 13 | GitHub org and repo names for OIDC deploy roles | — | `saidatthasharan/RevPilot-AWS-Infrastructure` + the app repository | $0 | **Yes** (confirm app repo) |
| 14 | Migration tooling | `drizzle-kit push` / versioned | Versioned migrations + `migrate` script (audit M5) | $0 | Default OK (app workstream) |
| 15 | Same-origin serving | — | Express serves the built SPA (required) | $0 | Default OK (app workstream) |
| 16 | Readiness endpoint | — | Add `/api/readyz`; switch the ALB check to it | $0 | Default OK (app workstream) |
| 17 | Clerk publishable key | per-environment build / runtime config | Per-environment build now; runtime config later | $0 | Default OK |
| 18 | **Origin authentication** | shared Cloudflare certificate / RevPilot certificate per hostname / secret header | **Per-hostname AOP with RevPilot CA → ALB mTLS verify** (now in code) | ~$0 (S3 cents; mTLS LCU effect unverified) | Default OK |
| 19 | Tighten the CI apply role | PowerUser + scoped IAM / hand-written | Hand-written after first apply | $0 | Default OK |
| 20 | Application blockers before production | — | C1, C2, H1, H2, H3, migrations, trust proxy, readiness: **enforced by the production deployment gate** | $0 | **Yes** (sign-off) |
| 21 | ADR v0.1 alignment | — | Phase 1 = API, PostgreSQL, KMS, Secrets Manager, CloudWatch, private log buckets. Workers, SQS+DLQ, app S3 bucket are designed for a later phase (`adr-reconciliation.md`) | later phase ≈ +$10–11 when wired | **Yes** (confirm phasing; share the ADR document) |

## Gate sign-offs (recorded in Git through reviewed pull requests)

| Gate variable | Environment | Signed off by | Meaning |
|---|---|---|---|
| `staging_access_control_confirmed` | staging | (named reviewer) | Cloudflare Access protects staging; tested from a non-listed email |
| `staging_no_live_credentials_confirmed` | staging | (named reviewer) | Only sandbox/test credentials and synthetic data in staging |
| `app_release_gate_confirmed` | production | (founder + app lead) | App fixes C1/C2/H1–H3, migrations, trust proxy, readiness merged and verified |
