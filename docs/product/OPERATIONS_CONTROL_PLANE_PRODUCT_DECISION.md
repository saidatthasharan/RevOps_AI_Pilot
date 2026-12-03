# RevPilot AI — Product Decision: Enterprise Work Orchestration Hub

**Decision date:** 3 December 2026  
**Status:** Product direction approved for design and implementation planning; no claim that these capabilities are implemented.  
**Evidence basis:** Independent read-only RevPilot audit dated 3 December 2026, current connector documentation and founder direction in this conversation.

## 1. Product decision

RevPilot should evolve from a narrow revenue-opportunity recovery demonstration into an **Enterprise Work Orchestration Hub**.

RevPilot is the common operating layer across an organisation's existing systems. Employees use it to discover connected tools, create and route requests, service tickets, projects and tasks, follow work across systems, and invoke controlled automations. RevPilot coordinates work; it does not replace the systems of record.

The product cycle is:

**CONNECT → DISCOVER → INTAKE → CLASSIFY → ROUTE → APPROVE → EXECUTE → VERIFY → SYNCHRONISE → LEARN**

This decision changes the primary product experience. A developer-centric integration registry is not the employee-facing integrations experience. The ordinary employee must see connected business applications and useful actions on Home. Developer diagnostics remain in a separate, permission-gated Developer Console.

### Why the current build is insufficient

The audit describes one opportunity-recovery workflow, synthetic CRM/ClickUp actions, a Jira Cloud connector still requiring credentials and lacking an in-app screen, and no real MCP gateway, RAG, durable workers or queue. Authentication/RBAC and tenant boundaries are not suitable for real customer use. The workflow's hash-bound approval and read-back verification are good foundations, but they do not make the whole product an enterprise orchestration platform.

This means the next release should not simply add more connector tiles. It must add a reusable integration and work-routing foundation, then prove complete vertical workflows.

## 2. Users and product surfaces

### A. Employee / operations user
Default landing page is **Home**. They should not need to understand APIs, OAuth scopes, MCP, webhook payloads or connector internals.

Primary employee navigation:
1. **Home** — work overview, connected-app summary, quick actions, approvals assigned to me, recent activity, attention/errors.
2. **Work** — cross-system tasks and work items assigned to or followed by the user; filters by source system, status, priority, owner, due date and project.
3. **Requests & Tickets** — create and track service requests, incidents, customer issues and operational tickets.
4. **Projects & Tasks** — create projects/tasks in connected destination systems and follow progress in one view.
5. **Automations** — approved workflows available to the user's role, run history relevant to them.
6. **Integrations** — employee-facing connected-app marketplace, connection state, available actions, and a guided request for administrator connection/consent when required.
7. **Approvals** — explicit approval queue for actions the user is authorised to review.
8. **Knowledge** — permission-aware search across connected sources when RAG exists and passes its access-control tests.

### B. Workspace / integration administrator
Admin surfaces:
- Connect/disconnect organisation-wide applications.
- Manage OAuth grants, service accounts, credential rotation and provider consent.
- Select permitted sites, tenants, projects, service desks, spaces, lists, teams, plans and queues.
- Map RevPilot's canonical fields to provider-specific required/custom fields.
- Configure routing policies, allowed actions, user/role access, rate limits and sync policy.
- Inspect sync health, failed events, revoked/expired permissions, mapping conflicts and connection ownership.
- Review audit logs and approval policy.

### C. Developer / platform operator
Separate **Developer Console**, not the employee Home or standard Integrations page:
- API credentials and application registrations.
- Webhook endpoints, signatures, replay, retries and dead-letter queues.
- MCP server/tool registration, tool schemas, scopes and authorization test console.
- RAG ingestion configuration, source permissions, chunking/embeddings and retrieval diagnostics.
- Connector test console, sandbox payloads, OAuth callback logs and redacted traces.
- OpenAPI docs, SDK/client generation, idempotency inspection and health diagnostics.
- Environment switch and test fixture management for authorised users only.

Developer-only controls must never appear as ordinary employee quick actions.

## 3. Home page: required experience

Home is an operational work surface, not merely a KPI dashboard.

It must contain:
- **Create request/ticket** action.
- **Create project/task** action.
- Search across connected work (permission-aware).
- My open work, due/overdue work, recently updated work and approvals pending from me.
- **Connected applications** area with installed/available connectors, each showing a meaningful state: Connected, Needs admin approval, Expired, Sync issue, Disconnected, Sandbox, or Not configured.
- For connected apps, show enabled capabilities (e.g. read tickets, create request, add comment, assign, update status) and available destinations.
- A single action to browse/add apps (subject to admin permissions).
- Recent cross-system activity with source application, source record ID, owner, last sync and link back to the source.

Do not show a false green "connected" status because a registry entry exists. A connection is live only after credential validation and a permission-scoped API read test. A write capability is live only after a safe create/update test in a designated sandbox and verified read-back.

## 4. Unified workflows

### Workflow A — create service request or ticket
1. User selects **Create request/ticket**.
2. Select category: IT service request, incident, access request, customer issue, facilities/operations issue, engineering defect, other configured types.
3. Enter summary, description, urgency/impact, requester, business unit, attachments and relevant context.
4. RevPilot recommends a routing destination based on admin policy (e.g. IT requests → ServiceNow; product defects → Jira; workplace support → ServiceDesk Plus).
5. User can select another destination only where their role/policy permits.
6. RevPilot previews required destination fields and mapping; missing required provider fields are requested before submission.
7. Risk-sensitive or external side-effect actions require approval according to policy.
8. Execute via provider adapter with an idempotency/correlation key.
9. Verify by reading the created item back from the source provider.
10. Store provider instance, provider record ID/key, canonical link, status, sync cursor, correlation/trace ID and audit record.
11. Show the ticket in RevPilot's Work/Requests view; source system remains authoritative.

### Workflow B — create project or task
1. User selects **Create project/task**.
2. Choose destination provider and organisation-approved workspace/team/project/space/list/plan.
3. Enter title, description, owner/assignees, due dates, priority, status, tags and dependencies supported by that provider.
4. Preview provider field mapping and permissions.
5. Execute only permitted operations; read back and verify.
6. Show progress in RevPilot's cross-system Work view, with deep link to the source.
7. Track subsequent changes via provider webhooks when available, otherwise bounded polling with explicit last-sync time and staleness.

### Workflow C — cross-system orchestration
Example: A CRM customer escalation arrives → classify impact → create a ServiceNow/Jira Service Management ticket → create a ClickUp/Asana/Planner task for engineering → notify the responsible Teams channel → wait for both workstreams → verify completion → update the originating CRM record only if permitted.

This is a future end-to-end acceptance scenario, not current functionality. It must be durable, replay-safe, observable and approval-aware. Failure in one destination must not silently duplicate work in another.

## 5. Connector catalogue and implementation priority

Provider availability must be capability-based. A provider can support read but not create; one tenant may grant a capability while another does not. Do not show a binary vendor-wide "integrated" label.

### Tier 1 — initial operational connector set

| Domain | Provider | First useful capabilities | Notes |
|---|---|---|---|
| ITSM / service desk | Jira Service Management Cloud | Discover service desks/request types; create/read request; comment; transition; read SLA/status | Separate from Jira Software project/task connector. Use JSM request API where appropriate. |
| ITSM / enterprise workflow | ServiceNow | Read/create/update incidents and service requests; assignment/status | Respect table roles, ACLs and customer instance configuration. |
| ITSM / service desk | ManageEngine ServiceDesk Plus Cloud | Read/create/update requests; assign; status; comments where supported | API-key/OAuth mechanics and regional API domains vary by product configuration; credentials must be scoped. |
| Project/work management | ClickUp | Read workspaces/spaces/folders/lists; create/read/update tasks; assignees/status/comments | Resolve custom fields and list-level requirements. |
| Project/work management | Asana | Read workspaces/projects; create/read/update tasks; assignees/status/dates | Workspace/project membership and OAuth scopes constrain actions. |
| Microsoft work management | Microsoft Planner (via Graph) | Discover groups/plans/buckets; create/read/update tasks | Distinct product/API surface from Teams messaging. |
| Collaboration | Microsoft Teams (via Graph) | Select teams/channels; send approved notifications/messages; receive supported events | Treat as collaboration/notification surface, not the canonical project-task store. |

### Tier 2 — CRM and customer-work context

| Provider | Intended capabilities |
|---|---|
| Salesforce | Read/create/update leads, accounts, contacts, cases/tasks; activity timeline |
| HubSpot | Read/create/update contacts, companies, deals, tickets and activities |
| Microsoft Dynamics 365 | Read/create/update accounts, contacts, opportunities, cases and tasks |
| Zoho CRM | Read/create/update leads, contacts, accounts, deals and activities |

### Tier 3 — ERP and business operations

| Provider | Intended capabilities |
|---|---|
| MyMark ERP Ops | Read/create/update organisation-approved projects, tasks, commitments and operational records through a dedicated machine-to-machine contract |
| SAP S/4HANA | Approved read and workflow actions by business object; begin read-only |
| Oracle Fusion Cloud | Approved service/business-object actions; begin read-only |
| NetSuite | Approved records/workflows; begin read-only |

### Additional future connectors
Freshservice, Zendesk, Jira Software, Monday.com, Trello, GitHub Issues, Slack, Outlook/Calendar, SharePoint, OneDrive, Confluence and Google Workspace are candidates after the first connector foundation. Prioritise by customer demand and repeatable capability, not by logo count.

**Unresolved provider names:** the founder mentioned "Newton" and "Teamsboard". These names must be confirmed before adding provider adapters; do not silently reinterpret them as another vendor. "Project Planner" is treated here as Microsoft Planner only provisionally, not as a separately verified product.

### Release scope recommendation
Do not try to make every Tier 1–3 connector live in one build. Deliver:
- a reusable connector SDK/contract, credential vault, capability manifests, health/sync model, tenant permissions and audit;
- two complete Tier 1 vertical slices: Jira Service Management ticket creation and ClickUp task creation;
- then ServiceNow and Microsoft Planner;
- then Asana and ManageEngine ServiceDesk Plus;
- then CRM and ERP destinations based on real pilot use cases.

A connector is not complete until connect, connection-test, discover-destination, field mapping, least-privilege action, read-back verification, status update/webhook or polling, revoke, audit and tenant-isolation tests all pass.

## 6. Connector architecture and status model

Every connector adapter must declare:
- provider ID, product edition/cloud region and API version;
- authentication type (OAuth 2.0, OIDC, service account or API token) and token rotation/revocation model;
- scopes and required admin/user consent;
- supported entities and per-action capabilities;
- read/write, webhook, attachments, comments, custom fields and pagination support;
- rate limits, retries, backoff, timeout, idempotency support and known provider constraints;
- provider sandbox availability and safe test mode;
- source-of-truth rules and field mapping.

Connection states:
- Not configured
- Awaiting administrator consent
- Connected (read test passed)
- Write tested (sandbox create/read-back passed)
- Live verified (production credentials, allowed scope, approved test and operational monitoring)
- Expired / revoked
- Sync degraded / error
- Sandbox simulation
- Mock / scaffold (developer-only, never marketed as connected)

A brand or logo in the catalogue is not evidence of connectivity. Capability state is recorded per tenant, per connected instance and per action.

## 7. Sandboxes and synthetic-data policy

Create a deliberate environment model:
- **Development:** developer-owned, disposable fixtures and mock adapters.
- **Integration Sandbox:** isolated tenant/database or isolated schema/environment, synthetic records, provider sandbox tenants where the vendor offers them, simulator for providers without a sandbox.
- **Staging:** production-like topology, synthetic data only, access restricted to approved testers, test credentials only.
- **Production:** customer-authorised data and real connected systems only; no generic demo seed data.

Rules:
1. Synthetic records must never be mixed into production customer records.
2. The employee/customer portal must not show fake operational records as real work, nor display an awkward "synthetic data" banner to normal customers.
3. Sandbox must be visibly identified at the environment/tenant boundary for authorised testers, but the normal production portal should not expose developer sandbox controls or synthetic-data labels.
4. A sandbox tenant must not share secrets, tokens, database, object storage prefixes or webhook signing keys with production.
5. Tests must refuse production credentials and production destinations.
6. Use vendor sandbox tenants/test instances when supported. Otherwise use an adapter simulator implementing the same connector contract, with all side effects captured locally.
7. Sandbox create/update tests must not send real email, move money, alter payroll, create real purchase orders or mutate real ERP/CRM customer data.
8. Seed data must be deterministic, labelled internally with provenance and safely resettable.
9. A production tenant with no live connector must see an honest empty state, not seeded fake tickets or made-up sync activity.

The end-user portal should represent real authorised work. Synthetic test activity belongs in the isolated sandbox environment and developer/test tools, not in customer production.

## 8. Data architecture and synthesis decision

RevPilot is a federated orchestration and work-index layer, not a second hidden copy of every source database.

### Systems of record
The provider that owns the record remains authoritative. For example, a ticket is owned by Jira Service Management or ServiceNow; a task by ClickUp, Asana or Planner; a lead by Salesforce/HubSpot/Dynamics.

### What RevPilot stores centrally
- Tenant and connection metadata, provider instance and granted capabilities.
- Normalised work-item reference (provider, entity type, provider ID/key, canonical URL, title/summary where permitted, status, priority, assignee reference, due date, provider-updated-at and last-synced-at).
- Correlation IDs connecting tickets/tasks/projects and workflow runs.
- Idempotency keys and execution state.
- Approval records, actor/decision, policy version and evidence hash.
- Audit events, webhook cursor/delivery IDs, sync errors, retry state and trace IDs.
- Optional content snapshots only when the tenant admin enables them and source permissions allow them.

### Data rules
- Every record is tenant-scoped; database RLS is mandatory.
- Store provider IDs and source links, not copies of full content by default.
- For search/RAG, preserve source IDs, source permissions, tenant ID, ACL version, timestamp and provenance. Re-check current permissions at query time and before showing/opening content.
- Never infer a user's right to read a provider record merely because RevPilot holds a connector token.
- Do not index messages, documents, attachments or private channels unless an administrator explicitly selects the source and approves least-privilege scope.
- Connector sync must expose freshness. If a webhook is delayed or polling is stale, show "last synced" and stale status, never pretend it is live.
- Maintain field-level mapping and data retention configuration.

### Data synthesis should create useful relationships, not duplicate systems
Build a normalized work graph of people, organisations, projects, tasks, tickets, CRM records and workflow executions, with typed relationships and provenance. Each node must retain its source system and permission context. This powers cross-system views without claiming RevPilot owns the underlying records.

## 9. Security and governance requirements

- Server-validated user identity and organisation membership; no selectable demo persona for production.
- Real tenant isolation with database RLS and negative cross-tenant tests.
- Distinguish personal OAuth connections from organisation-wide admin connections.
- Least-privilege scopes and provider ACL preservation.
- No direct LLM-selected URLs, SQL, shell commands or arbitrary connector actions.
- All actions pass a deterministic policy engine and typed action registry.
- Human approval for privileged or irreversible actions; requester cannot approve own high-risk action.
- Idempotent execution, durable outbox/inbox, retry, dead-letter, reconciliation and read-back verification.
- Sensitive CRM/ERP/finance/purchasing/payroll/pricing writes are disabled until separately threat-modelled and approved.
- Audit actor, tenant, provider connection, source/target record, approval, policy version, request/trace ID, input/output hashes and outcome.
- Encrypt tokens, secrets and sensitive data; support revocation and rotation.
- External API calls happen outside database transactions.
- Rate limits are per tenant/connection/provider, with shared-store enforcement across instances.

## 10. Product success criteria

The next product acceptance tests must be real workflows, not screenshots:
1. An employee submits an IT request in RevPilot; a real sandbox Jira Service Management request is created, read back and linked.
2. An employee creates a project task from RevPilot; it lands in the chosen ClickUp list, with correct assignee, date and status, and is read back.
3. A ServiceNow/JSM ticket can be routed to an engineering task in ClickUp or Planner with a parent-child correlation, no duplicate on retry.
4. Provider status changes flow back into RevPilot using signed webhooks or bounded polling and show their actual sync time.
5. Revoking the provider consent removes the connection's access and stops its workflows safely.
6. User A cannot discover or open User B's tenant records or provider content, including through search/RAG.
7. A normal employee cannot access developer credential, webhook, MCP or RAG diagnostic consoles.
8. Sandbox test data, events and credentials cannot appear in the production tenant.
9. Failed provider writes are reconciled; the UI never reports success before read-back.
10. Every button and action is either operational against persisted state or clearly disabled with a reason.

## 11. Explicit non-goals for the next release

- Do not build a connector catalogue containing dozens of nonfunctional logos.
- Do not claim all Tier 1–3 integrations are live.
- Do not expose raw developer diagnostics to employees.
- Do not replicate every provider's database into RevPilot.
- Do not create a second task/ticket system that competes with the source providers.
- Do not add autonomous write access to ERP/finance/payroll/purchasing.
- Do not add MCP/RAG branding before the respective gateways and permission filters exist and pass tests.

## 12. Product owner decision

The existing opportunity-recovery workflow remains a useful sales use case and becomes one orchestration template inside a broader product. It is no longer the product's entire identity.

**The next meaningful release is not "more dashboard". It is a working employee-facing integration and work intake experience with two real, end-to-end connectors, isolated sandbox simulation, verifiable routing and cross-system status tracking.**
