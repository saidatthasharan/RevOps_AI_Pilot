# Claude Code — RevPilot Application Completion Mandate

**Owner:** Claude Code  
**Branch:** `claude/application-completion`  
**Repository:** `saidatthasharan/RevOps_AI_Pilot`  
**Application:** Replit project `93549741-0a39-4355-98f4-4b55088e922e`  
**Target:** Complete a credible, working enterprise UAT application. This is not approval for production deployment.

This mandate consolidates the product decision, connector research, prior technical audit, and the founder's latest requirements. It supersedes earlier fragmented implementation prompts where they conflict. Read the source documents on this branch and the open PRs before starting.

## 0. Ownership and single-writer rule

Replit's last read-only report said the application had not changed since commit `652fd8d12573d30a781898cc450a742e615f365d`, had no GitHub remote, and had no new test evidence. Its Task #15 remained marked Active, but no new edits were visible.

You are now the lead implementation engineer for the application. Before editing:
1. Inspect the actual Replit workspace, active agent/task state, current Git branch, commit, dirty files and logs.
2. Ensure Replit Agent is paused/stopped or otherwise not writing to the same workspace. If you cannot establish a single writer, do not edit concurrently; report the exact blocker.
3. Preserve any changes newer than the previously audited HEAD. Never assume the old commit is still current.
4. Do not force-push, reset, clean, overwrite, or discard user/agent changes.
5. Work in small phases and commit after each verified milestone.

You may use Replit access to the existing app. Do not create a replacement app or a new repository.

## 1. Canonical GitHub source — first release gate

The canonical repository is `https://github.com/saidatthasharan/RevOps_AI_Pilot`.

The pre-created branch `app/revpilot-source-import` still points to the initial repository commit and is not the active implementation branch. Use `claude/application-completion` as the single application source-import and implementation branch. Do not create competing copies or push conflicting histories to `app/revpilot-source-import`.

Requirements:
- Preserve every real source package, API service, database schema, migration if present, UI asset, test, script, configuration example and deployment descriptor needed to reproduce the app.
- Preserve the existing Replit app behaviour and history as far as practical. Do not substitute generated placeholder source.
- Keep infrastructure, product docs and connector specs already in the repository intact.
- Adopt a clean monorepo path layout only when safe. Preferred target:
  - `apps/web`
  - `services/api`
  - `services/worker` (only if implemented)
  - `packages/contracts`, `packages/ui`, `packages/auth`, `packages/integrations` (only when real shared code exists)
  - `infra/terraform` (existing Terraform consolidation is a separate reviewed change; do not move or overwrite it in this app-import task)
  - `docs/`, `tests/`
- If the current package workspace has an existing `artifacts/` structure, map it deliberately and update every workspace script, import, Docker context, CI path and deployment config in the same change. Do not move folders only to make the tree look tidy.
- Add root workspace commands for install, dev, typecheck, lint, test and production build. Pin package manager and runtime versions.
- Update CI so it tests the actual app workspaces as well as the existing infrastructure checks.
- Never commit secrets, `.env` values, provider tokens, database credentials, generated build output, Terraform state/plans, real `terraform.tfvars`, private keys or certificates.
- Push the imported source and all application completion work to `claude/application-completion`, open one reviewed PR into `main` when the UAT acceptance gates pass, and report commit SHA, remote, branch, changed-file count and CI run URL.

If GitHub authorisation or Replit-to-GitHub access prevents the push, stop and give the exact user action required. Do not route code through a different public repository.

## 2. Repair repository CI before relying on it

The current shared Terraform validation workflow has failed on existing PRs. The inspected failures were:
- `detect-secrets` scanned `.git/FETCH_HEAD` and reported a new high-entropy finding.
- `scripts/test_origin_mtls.py` could not import `cryptography` because the workflow did not install it.

Fix these in a separate small commit/PR or a clearly isolated commit on your branch, without weakening the scan:
- Exclude Git metadata and generated build/runtime directories from secret scanning, but continue to scan all source/config files.
- Add a pinned/reproducible Python dependency definition including `cryptography`.
- Do not add the Git metadata false positive to the reviewed secret baseline.
- Re-run the full Terraform validation workflow and confirm the failure is resolved.
- Ensure CI also checks app typecheck, lint (if configured), unit/API tests, database tests and app builds.

Do not claim CI is green until the checks actually pass.

## 3. Product definition

RevPilot is an **Enterprise Work Orchestration Hub** above existing business applications. It is not only an opportunity-recovery dashboard and does not replace Jira, ServiceNow, ClickUp, Asana, Planner, Salesforce, HubSpot or ERP systems of record.

Core cycle:
**CONNECT → UNDERSTAND → INTAKE → CLASSIFY → ROUTE → APPROVE → EXECUTE → VERIFY → SYNCHRONISE → LEARN**

The employee experience must make cross-system work easy. Administrators control connections, access and policies. Developers get a separate technical console. UAT testers can generate and simulate realistic work in an isolated environment.

Read and follow:
- `docs/product/OPERATIONS_CONTROL_PLANE_PRODUCT_DECISION.md` on `product/operations-control-plane` (PR #2).
- `docs/integrations/CANONICAL_CONNECTOR_CONTRACT.md` and the provider specifications on `docs/connector-expansion-specs` (PR #3).
- The original technical audit and security findings.
- The existing AWS architecture documentation where relevant; no AWS provisioning is authorised.

## 4. Stage 1 — security and tenancy before feature expansion

The earlier audit identified critical/high risks. Verify each against current code and remediate them before exposing real customer connections or data.

### Identity and access
- Remove selectable demo personas from the normal application and every production route.
- Require verified sign-in and server-side organisation membership for all employee and administrator routes; no anonymous shared demo tenant.
- Derive tenant, actor and role from verified server identity, never request fields, query parameters or client-controlled cookies.
- Implement explicit RBAC for employee, manager/approver, workspace admin, integration admin, developer and UAT tester.
- Enforce separation of duties for privileged approvals. A requester cannot approve their own high-risk action.
- Protect developer diagnostics and credentials from employee roles.

### Database isolation
- Implement actual PostgreSQL Row-Level Security for tenant-owned tables.
- Use a runtime DB role that cannot bypass RLS; migrations use a separate privileged role.
- Set tenant context transaction-locally and safely; avoid session-context leakage with pooled connections.
- Add negative cross-tenant SELECT/INSERT/UPDATE/DELETE tests for every tenant-owned domain, including search and workflow history.
- Replace Drizzle schema push/push-force deployment practices with versioned, reviewed migrations. Do not run automatic schema push after merge.
- Do not claim RLS exists because records carry a `tenant_id` or application queries filter by tenant.

### External action reliability
- Move external provider/API calls out of DB transactions and row locks.
- Persist an action/outbox intent before provider call; use unique tenant-scoped idempotency keys.
- After timeout or uncertain result, reconcile against provider correlation markers before retrying creates.
- Verify provider writes by reading back the resulting record.
- Add common audit records for connection, consent, token rotation/revocation, approval, execution, error and reconciliation.
- Add per-tenant and per-connection rate limiting using a shared store for multi-instance runtime.
- Make health readiness database-aware and implement graceful shutdown.

### Security acceptance
Test unauthenticated access, role escalation, tenant crossover, RLS bypass, approval self-approval, connection credential exposure, provider write replay/crash, webhook spoofing/replay and revocation. No production connection or real customer data is allowed until these pass.

## 5. Stage 2 — product-wide UX reset

Redesign the full employee-facing application, not just one dashboard.

Visual direction:
- Premium, welcoming, modern enterprise application with consumer-grade visual appeal.
- Confident typography, visual hierarchy, an attractive but restrained palette (deep navy/charcoal, violet/indigo/blue and restrained accent colours), tasteful gradients, meaningful icons/illustrations, subtle micro-interactions, rich activity timelines and responsive layouts.
- Borrow the clarity and liveliness of well-designed consumer/social apps without copying them or using manipulative engagement patterns.
- Use the full viewport well; eliminate cramped narrow central panels and large unused space.
- Do not solve this with a grid of repetitive white cards, charts, or decorative connector logos.
- Keep accessibility, keyboard support, focus, contrast and reduced-motion handling.
- Every visible action must work against persisted state or be explicitly disabled with an explanation.

Employee navigation:
1. **Home** — personal work overview, connected applications, create ticket/task actions, approvals, activity, due work and operational attention.
2. **Work** — cross-system work items with source, owner, status, priority, due date, freshness and deep link.
3. **Requests & Tickets** — guided IT, incident, access, customer, engineering, facilities and operations requests.
4. **Projects & Tasks** — choose destination, workspace/project/list/plan, create and track tasks.
5. **Automations** — approved workflows, inputs, permissions, history and result.
6. **Integrations** — employee-facing app catalogue, connection/capability states and access-request path for non-admins.
7. **Approvals** — actionable, evidence-rich decision queue.
8. **Knowledge** — permission-aware cross-source search once the RAG gate passes.

Home must have a prominent Connected Applications section with truthful per-tenant/per-connection/per-action states:
Not configured; Admin consent needed; Connected (read test passed); Write verified in sandbox; Live verified; Expired/revoked; Sync degraded; Error; Sandbox simulation; Mock/scaffold.

Do not show raw OAuth scopes, webhook payloads, API keys, MCP inspectors or ingestion diagnostics to normal employees. Put those in a separate permission-gated Developer Console.

Production tenants with no connected data must show polished empty states, not seeded fake work.

## 6. Stage 3 — real, isolated sandbox and UAT

The sandbox is an environment boundary, not a visual toggle or merely a different tenant label.

Required environments:
- Development
- Integration Sandbox
- UAT/Staging
- Production

Use separate databases or an equivalently strong environment boundary for sandbox and production. At minimum isolate secrets, credentials, signing keys, storage, webhook queues/events and execution history. The sandbox must not be able to reach production destinations. Fail closed if isolation cannot be guaranteed.

Sandbox features:
- Authorised UAT testers only.
- Test users/roles.
- Provider simulators and, where available, genuine vendor sandbox instances.
- Synthetic Data Studio.
- Dataset generation jobs, progress, cancellation, reset, reseed and version.
- Scenario library.
- Simulation controls and execution timeline.
- Test reports, errors and traces.
- No actual emails, payroll, money movement, purchases or production ERP writes during simulation.

Environment indicator can be visible to authorised testers inside the UAT environment. Do not make fake data look like customer production data. Normal production must contain no seed records. Do not display an always-visible synthetic-data banner on the customer portal.

## 7. Stage 4 — large, relational synthetic data

Build a dedicated Synthetic Data Studio for the UAT environment.

Profiles:
- Quick: 1,000 operational records + 500 documents.
- Standard: 20,000 operational records + 5,000 documents.
- Stress: 100,000 operational records + 10,000 documents.

Generate deterministic, interconnected fictional organisations, employees, teams, customers, accounts, contacts, leads, opportunities, projects, tasks, service requests, incidents, comments, approvals, meetings, policies, SOPs, specifications, incident reports, architecture documents, vendor agreements, audit events and workflow runs.

Do not generate random disconnected rows. Enforce referential integrity and business plausibility:
- tasks belong to projects/workstreams;
- tickets have valid requesters and destination sources;
- assignees exist;
- approvals reference valid pending actions;
- CRM activity links to the right accounts;
- source documents relate to appropriate records;
- audit events reference real synthetic actions.

Every synthetic record/document must carry internal provenance: dataset ID/version, tenant, source system, source record ID, type, owner, ACL, version and timestamps. Use fictional names and reserved example domains only.

Run generation in bounded background batches. Never use one blocking HTTP request to generate large datasets. Add progress, pause/cancel safely, retry, reset and validation.

## 8. Stage 5 — working RAG pipeline and evaluation

Build an actual retrieval pipeline over the synthetic multi-source corpus:
1. source registry
2. ingestion jobs
3. extraction and normalisation
4. chunking
5. metadata and ACL enrichment
6. configurable embeddings provider
7. vector storage (evaluate PostgreSQL/pgvector in the existing stack)
8. keyword/full-text retrieval
9. hybrid ranking
10. tenant and source permission filtering
11. context construction
12. grounded generation
13. cited answers with source links/excerpts
14. evaluation and traceability

Do not create random vectors and call them embeddings. If Gemini or another embedding provider is not configured, mark semantic embedding as credentials-required/unavailable and keep the retrieval implementation honest. Never expose provider keys to the browser.

Preserve source and tenant ACLs. Re-check permission before retrieval and before rendering a citation. Do not index private messages/files unless tenant admin selected them and scopes allow it.

RAG should answer cross-system questions such as:
- current customer escalation status;
- engineering blockers for a project;
- unresolved incidents by theme;
- decisions in project reviews;
- SLA breaches;
- outstanding customer commitments;
- onboarding SOP lookup.

When evidence is insufficient, say so. Never invent citations.

Build at least 500 deterministic golden questions with expected source references. Measure Recall@K, MRR, citation correctness, groundedness, latency, ACL filtering and cross-tenant leakage. Separate ingestion success from answer quality.

## 9. Stage 6 — integrations and work execution

Do not build a catalogue full of nonfunctional logos.

Implement a reusable provider adapter contract with:
- connect/authenticate;
- validate connection via permission-scoped read;
- discover destinations and objects;
- capability manifest per tenant/connection/action;
- field mapping and required-field validation;
- typed approved actions;
- execution intent/outbox;
- read-back verification;
- webhooks or bounded polling with freshness;
- idempotency and reconciliation;
- revocation;
- audit.

The provider remains the system of record. Store normalized references, source IDs/links, permitted metadata, correlation IDs, last-sync timestamps, approvals and audit. Do not clone entire provider databases by default.

Initial end-to-end slices:
1. Jira Service Management ticket/request creation and read-back in a vendor sandbox or faithful local simulator.
2. ClickUp task creation and read-back in a vendor sandbox or faithful local simulator.

Clarify that generic Jira Software issue APIs are not JSM request APIs.

Then sequence ServiceNow, Asana, Microsoft Planner, ManageEngine ServiceDesk Plus/Freshservice and Teams/Slack according to the existing connector research. Teams is collaboration; Planner is task management. Do not confuse them.

Each connector status is per connection and per action. Never mark it live after only a logo, OAuth callback or successful local mock. Require authenticated connect, permitted operation, read-back, status sync, revoke, audit and tenant-isolation tests.

### Required end-to-end scenarios
A. Employee submits an IT request → classify → route to approved destination → create provider request → read back → link in Work → synchronise status.
B. Employee creates a project task → select ClickUp list/Planner plan/Asana project → field mapping → create → read back → track status.
C. Customer escalation → ticket in ITSM + engineering task in project tool + Teams/Slack notification → correlate → wait → verify → update originating CRM only with approved permission.

## 10. Developer Console and platform diagnostics

Separate, role-protected technical workspace for:
- API app registrations/keys (secrets stored in vault, values shown once where appropriate).
- OAuth scopes and consent status.
- Webhook endpoints, signatures, replay, retries and DLQ.
- MCP server/tool registry, typed schemas, auth scopes and test console.
- RAG source configuration, ingestion, embedding and retrieval diagnostics.
- Connector test console and redacted traces.
- OpenAPI docs, SDK/client generation.
- Rate-limit and operational health.

Do not claim MCP or webhook capabilities are complete until they execute real authenticated tests. No arbitrary SQL, shell, URL fetch or LLM-selected action.

## 11. Scope discipline — what "complete" means

The immediate release target is a **working UAT release candidate**, not a production SaaS launch and not every provider in the market.

Must be complete for UAT:
- real application source committed to canonical GitHub;
- secure identity and tenant isolation;
- responsive redesigned employee experience;
- honest production empty states;
- isolated sandbox;
- relational Quick and Standard synthetic datasets (Stress profile available as a controlled job);
- multi-source ingestion and genuine retrieval when embedding credentials are configured;
- permission-aware citations and golden evaluation;
- connector capability catalogue;
- two working JSM and ClickUp vertical slices against vendor sandbox or faithful simulator;
- ticket and task intake;
- approvals, audit, idempotency, read-back, failure reconciliation;
- developer console and test diagnostics;
- automated tests and a repeatable UAT setup/reset.

Not required for this UAT gate:
- all researched providers live;
- native mobile application;
- public marketing website;
- production AWS deployment;
- production customer data;
- unrestricted autonomous ERP/finance/payroll/purchasing writes.

## 12. Test and evidence gates

Run using explicitly disposable databases and isolated test tenants only:
- typecheck and lint;
- unit and API tests;
- PostgreSQL integration tests;
- RLS/tenant isolation positive and negative tests;
- auth, role escalation and approval separation tests;
- provider simulator contract and failure tests;
- JSM/ClickUp sandbox integration tests when credentials/accounts exist;
- webhook signature and replay tests;
- idempotency/crash-after-provider-write/reconciliation tests;
- synthetic data integrity and volume/performance tests;
- RAG 500-question evaluation and ACL leakage tests;
- browser E2E across Home, Work, ticket intake, task intake, Integrations, Sandbox, Data Studio, Knowledge and Developer Console;
- aggregate build and production build.

Every report must include:
- branch and exact commit SHA;
- dirty/clean state;
- changed files;
- commands actually executed;
- total/passed/failed/skipped counts;
- test DB/environment used;
- external credentials/accounts missing;
- what is simulated vs sandbox-tested vs live-verified;
- known defects and release blockers.

Do not reuse historical test counts as current proof.

## 13. Release and deployment restrictions

- Do not provision AWS resources.
- Do not run Terraform apply/destroy.
- Do not change Cloudflare DNS/WAF or domain records.
- Do not publish the Replit app or deploy production without explicit founder approval.
- Do not use real customer data in UAT.
- Do not request or expose secrets in chat or commit.
- Do not close or merge existing PRs blindly. Reconcile their content and CI first.
- Do not call the UAT application production-ready.

## 14. Required execution behaviour

Do not stop after producing a plan or a design report.

Start with a short audit of the live Replit workspace and establish single-writer ownership. Then implement Stage 1 and push the source. Continue through the stages in dependency order, committing verified milestones. Keep a live `docs/operations/BUILD_STATUS.md` with:
- completed scope;
- active milestone;
- blocked scope;
- exact commit;
- tests/evidence;
- credentials needed;
- next task.

Use the existing product and connector docs as the specification. If a requested feature cannot be completed because of missing vendor credentials, external service access, database availability or platform limits, implement the simulator/fallback where safe, document the limitation and continue with independent work.

**Final standard:** the user must be able to open the UAT app and actually create, route, simulate, search, track and verify operational work across connected/simulated business systems. An attractive screen without working data and workflows is not complete; a working backend without a pleasant usable experience is not complete either.
