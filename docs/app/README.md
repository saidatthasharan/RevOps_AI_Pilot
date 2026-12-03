# RevPilot AI

An **Autonomous Revenue Operations Operator** prototype for a Senior Product
Manager portfolio. It demonstrates a narrow workflow with evidence and human
control—not a generic chatbot, CRM replacement, production system or compliance
certification.

## Try the demonstration

1. Open the running app. The public command centre shows a fictional ₹2.09 crore
   pipeline and the flagship **₹25 lakh Meridian Technologies** opportunity.
2. Select **Run recovery**. Inspect source records, seven-day inactivity,
   observed facts, explicitly uncertain hypotheses, recommendation, grounded
   draft and the workflow timeline.
3. Open the resulting **Approval**. The proposal contains the exact immutable
   recipient, subject and draft, SHA-256 digest, expiry and idempotency key.
4. Use the **Demo persona** selector in the left navigation. Sales Rep can
   inspect deals and submit practice requests; only Sales Manager / Approver can
   configure or approve them. This signed role simulation is not production
   authentication or customer authorization. Clerk sign-in is separate and does
   not grant demo permissions.
5. Approve to create and read back a **simulated CRM activity only**. No email is
   sent. The audit trail links approval, tool execution and verification using
   a correlation ID. Customer inactivity is intentionally unchanged.
6. In Controls, enable failure injection. On a *new workflow*, the first approved
   write fails before creating an activity. Retry executes with the same
   idempotency key. Existing completed requests never create a second activity.
7. In Evaluations, execute the 60-case isolated suite. Seeded scenarios start
   **Not run**; results/timestamps are persisted only after an actual suite run.
8. In Integrations, configure synthetic ClickUp/Jira or CRM mock permissions,
   submit a work action, switch to the manager persona and approve/reject it.
   Any created record is local synthetic data, never a live vendor write. ERP
   writes remain unavailable.

## Implemented sections

- Command centre: computed pipeline, weighted forecast, open/at-risk counts,
  risk value, follow-up backlog, **explicitly synthetic** historical trends,
  stage distribution and real recorded demo-agent activity.
- Lead Intelligence: search/filter, deterministic fit and intent, evidence,
  missing information, priority and suggested action. A qualification action
  records a Lead Intelligence agent run.
- Opportunity Intelligence: search/filter, details, timestamp-based inactivity,
  observed risk reasons, activity history and recovery action.
- AI Agent Workspace: logical Lead Intelligence, Opportunity Intelligence,
  Sales Action and Governance agents; inputs/outputs, timestamps and timeline.
- Approval Centre: exact proposal, evidence, immutable draft, approve/reject,
  expiry, execution failure and safe retry.
- Audit & Monitoring: searchable runs, tool executions, failures, retry attempts,
  approval events and correlation IDs.
- Evaluations: 60 executable scenarios across five categories with expected
  versus actual, pass/fail, timestamps and category summaries.
- Integrations: connector readiness catalogue, separate read/write preferences,
  synthetic-only tests, approved task/issue/CRM-note simulations, verified local
  records, activity events and illustrative industry/module/entitlement/workflow/
  usage/package configuration. No connector is live verified.
- Controls: Observe/Approve/Autonomous, safe failure injection, AI/CRM connection
  status and explicit limitations. **Autonomous never bypasses human approval.**

## Architecture

```text
React + Vite + Wouter + TanStack Query
       │ same-origin, cookie-authenticated API
Express 5 + strict Zod boundaries; Clerk sign-in remains separate
       │ short-lived signed demo persona; shared synthetic tenant
Deterministic workflow controller
       ├── CRM retrieval / timestamp calculation / lead scoring
       ├── deterministic demo analysis OR server-side Gemini analysis
       ├── grounded follow-up template
       ├── hash-bound authenticated human approval
       ├── narrow simulated-tool registry → verification → audit
       └── connector registry → hash-bound approval → synthetic adapter
       │ transaction / tenant row lock / bound SQL parameters
PostgreSQL document-backed repository
```

Source locations:

- `lib/api-spec/openapi.yaml`: HTTP contract; Orval generates shared client hooks
  and Zod response/request schemas.
- `artifacts/revpilot-ai/src/`: UI, branded sign-in, routes and query invalidation.
- `artifacts/api-server/src/revpilot/`: controller, intelligence rules/provider,
  seed data, repository, workspace projections, executable evaluations and tests.
- `artifacts/api-server/src/routes/revpilot.ts`: API validation, rate limit,
  same-origin guard and identity-to-context resolution.
- `lib/db/src/schema/revpilot.ts`: PostgreSQL/Drizzle schema.
- `docs/supabase-rls-ready.sql`: **unapplied reference** PostgreSQL/RLS schema.
- `docs/integrations.md`: connector readiness, permission scope, mock/live and
  future production boundaries.

### Data model and persistence

Tables: `tenants`, `profiles`, `accounts`, `leads`, `opportunities`, `activities`,
`agent_runs`, `agent_recommendations`, `approval_requests`, `tool_executions`,
`audit_logs`, `evaluation_cases`, `integration_connections`, `integration_events`,
`integration_action_requests`, `mock_connector_records`.

Every business document has `tenantId`, and every business table has a relational
`tenant_id` foreign key plus a composite `(tenant_id,id)` primary key. Domain
fields are typed API documents in JSONB; this prototype does **not** claim fully
normalised production CRM tables or relational validation of every JSON field.
Activity idempotency is additionally backed by a unique
`(tenant_id,idempotency_key)` index. Connector preferences are unique per
tenant/provider; action requests and mock records have tenant-scoped unique
idempotency indexes.

The repository loads and saves tenant-scoped records inside a database
transaction. A `FOR UPDATE` lock on the tenant row serialises concurrent decisions
and retries across processes. Records survive browser refreshes and server
restarts. Audit inserts are append-only through this repository. They are not
cryptographically tamper-evident or immutable to the database owner.

### Governance and threat boundaries

- Tenant context comes from server code, never request bodies/headers.
- A signed demo cookie selects one of two fixed server-side demo identities.
  Clerk identities do not receive demo roles. Persona selection is not real
  user authentication or production role management.
- Only the fixed Sales Manager / Approver persona can approve or configure
  connectors; Sales Rep may submit a request but cannot approve it.
- The shared demo tenant is not production tenant isolation; its synthetic-only
  scope is explicit in the UI, API response and documentation.
- Approval binds the exact proposed action and the designated demo approver;
  object keys are canonicalised before hashing to survive JSONB key reordering.
- Pending, rejected and expired approvals cannot execute. A modified draft or
  recipient fails integrity checks. A revoked original approver blocks retry.
- No model SQL, dynamic tools, emails, external CRM writes or financial actions.
- Connector actions use fixed server-side mock adapters only. ERP writes are
  denied. No OAuth flow, vendor credential store, vendor API client, live sync
  or webhook ingress is configured. The HMAC helper is tested but is not an
  inbound integration endpoint.
- Models may analyse hypotheses and confidence. Observed facts and evidence
  always come from deterministic source records. The actual protected draft
  and recommended action remain CRM-grounded templates in either provider mode,
  preventing free-form model promises or invented details from entering execution.
- Gemini output must pass a strict schema; malformed output, API errors and
  timeouts produce a visible failed run with no approval/execution. There is no
  silent fallback pretending a connected provider succeeded.
- Public analyses are allowed only because all data is synthetic. A basic
  process-local mutation limiter and same-origin guard are included.

## Run locally / on Replit

Dependencies: Node 24, pnpm, PostgreSQL and provisioned Clerk configuration.

```sh
pnpm install
pnpm --filter @workspace/db run push       # development schema only
pnpm --filter @workspace/api-spec run codegen
pnpm run typecheck
pnpm --filter @workspace/api-server test
```

In Replit, use the existing **API Server** and **RevPilot AI web** workflows;
they supply service ports and base paths. Do not create duplicate servers.
For a local checkout, configure `DATABASE_URL`, server-side `CLERK_SECRET_KEY`,
`CLERK_PUBLISHABLE_KEY`, frontend `VITE_CLERK_PUBLISHABLE_KEY`, and service-specific
`PORT`/`BASE_PATH`; serve the API and frontend through a same-origin reverse proxy.
The workspace uses `/api` for Express and `/` for the frontend.

Clerk keys are provisioned through Replit Auth configuration. The client uses only
the publishable key; no server secret is included in the browser bundle.
Development and published authentication environments require their own users.

## Gemini configuration

**Default:** deterministic demo mode. No key is required and no AI request is
made. Lead scoring always uses transparent deterministic rules.

To explicitly enable live Gemini risk analysis later:

1. Add `GEMINI_API_KEY` using Replit **Secrets**, never source files or chat.
2. Restart API Server.
3. Run a new opportunity recovery. The provider label changes to Gemini.

Requests go only from the server to Google's `gemini-2.5-flash` endpoint. The API
key is not returned by settings, logs or workspace endpoints. Live provider usage
may incur provider costs; it is optional and was not invoked during the build.
No paid service or third-party CRM integration was connected.
`VITE_GEMINI_API_KEY` must **never** be created.

Live Gemini credentials, network responses and semantic reasoning quality were
not tested without a key. Deterministic evaluations do not claim to evaluate a
live LLM; their scope is visible in the suite and audit event.

## Dedicated Supabase connection later

**No existing Supabase project was connected, read or modified.**

Before any future connection, ask the owner for a **dedicated project URL** and
**public/anon key**. Store credentials through the appropriate configuration
controls. Never put a service-role key in browser code.

The app currently uses Replit PostgreSQL. A public/anon key alone does not replace
the server repository: a future Supabase adapter must map verified Clerk
identities to trusted tenant memberships and use a reviewed, authenticated
server-side database access strategy. Keep direct browser table access disabled
until appropriate JWT/RLS integration is explicitly configured.

`docs/supabase-rls-ready.sql` is an unapplied, one-time reference schema with
tenant-scoped RLS policies using `current_setting('app.tenant_id',true)`. It
requires a trusted server to set tenant context inside each transaction and a
**non-owner runtime role**. Database owners bypass ordinary RLS. The current
Replit demo enforces tenant filtering and authorization in the server DAL; it
does not claim active database-level RLS enforcement. Do not run the reference
against an existing project or re-run its one-time constraints/policies blindly.

Before production: replace demo personas with real invitations/RBAC and trusted
tenant membership; provision encrypted server-side OAuth credentials; implement
provider adapters, webhook ingress/signature handling and external retry rules;
review role grants and RLS with tenant isolation tests; use least privilege;
establish audit retention/monitoring; and perform security/load/accessibility
reviews. None of this implies compliance certification.

## Automated validation

`pnpm --filter @workspace/api-server run test` runs **85 tests**:

- 60 independently executed evaluation assertions (12 in each of five
  categories: lead qualification, opportunity risk, recommendation quality,
  approval/governance, reliability/recovery).
- Honest not-run seeding and full controller workflow tests.
- Dashboard aggregation and failed-write retry/attempt history.
- Real PostgreSQL concurrent approval, reload/persistence, tenant separation and
  blocked-action audit integration tests.
- HTTP public workspace, unauthorised approval/settings blocking, forged
  identity/tenant payload rejection and cross-origin mutation blocking.
- Connector readiness labels, credential-field rejection, role separation,
  tenant-scoped integration storage, ERP-write denial, approval binding,
  idempotency, failure/retry/backoff and webhook signature verification.

Latest executed result during implementation: **85 passed, 0 failed, 0 skipped**.
The first run found a JSONB key-order/hash bug; the canonical hashing fix passed
the database round-trip/concurrent approval regression.

The test suite seeds isolated synthetic integration tenants. It neither contacts
Gemini nor creates real Clerk sessions nor mutates external services. Executing
the standalone tests does not mark the UI's persistent evaluation results as run;
that happens only via **Run evaluations**.

The API test suite and API TypeScript check passed. The prior public dashboard
was visually reviewed at desktop and mobile sizes; this new integrations page
still needs a fresh browser visual check before demo. No real OAuth/vendor API,
live Gemini or Supabase connection was tested.

## Known prototype limitations

- A shared synthetic tenant and simulated role picker; no production tenant
  onboarding, authenticated customer RBAC or provider credential management.
- Per-tenant locking is deliberately simple and serialises all operations,
  including model analysis; it is not a high-throughput asynchronous job runner.
- Synthetic trend values are illustrative snapshots, not measured history or an
  external forecast. Confidence is a heuristic, not a calibrated probability.
- Retry handles a simulated pre-write transient failure. Full distributed
  queues, worker crash leases, external tool delivery and real CRM reconciliation
  are intentionally absent.
- JSONB domain documents, in-process rate limiting and server-only tenant guards
  need further hardening for production. Audit history is not a compliance product.
- No live integrations, webhooks, vendor sync, emails, customer records,
  destructive controls or payments. Integration OAuth/encrypted credential
  storage and provider API implementations are not built.
- This is a focused product demonstration, **not production-ready**.
