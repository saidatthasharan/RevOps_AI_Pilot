# RevPilot integrations: current prototype boundary

This document describes what the demo actually does and what remains future
work. The connector catalogue is a product configuration surface; it is not
evidence that any vendor account is connected.

## Current capabilities

| Readiness label | Meaning in this prototype |
| --- | --- |
| **Demo/mock** | A local synthetic adapter is available. It never contacts the vendor. ClickUp, Jira practice actions and CRM examples create only local synthetic records after approval. |
| **Architecture ready** | The capability and prerequisites are catalogued, but there is no provider API adapter or authenticated connection. |
| **Connect required** | A live-capable adapter exists, but customer authorization, vendor app configuration and permissions are still needed. Jira is the only current example. |
| **Live verified** | Reserved for an authenticated provider connection with a completed end-to-end test. Jira can be connected and used, but no provider is claimed live-verified by the shared demo catalogue. |
| **Connection status** | Separately reports `demo_mock`, `scaffolded`, `credentials_required`, `connected`, `live_verified`, `error` or `disconnected`. “Connected” is only valid after an authenticated provider call; mock and catalogue state cannot set it. |

ClickUp and Jira support synthetic task/issue creation and approved updates to
status, owner, priority and due date, with account/opportunity linkage,
verification and audit history.
Salesforce, HubSpot and Dynamics 365 Sales have synthetic-only CRM examples;
their live provider adapters are not implemented. Zoho CRM is an architecture
slot. Microsoft 365 Graph (Outlook, Teams and SharePoint/OneDrive), SAP
S/4HANA, Oracle Fusion Cloud ERP, NetSuite, Dynamics 365 Business Central and
Dynamics 365 Finance & Operations are scaffolded catalogue entries only.
MyMark ERP Ops has tenant-scoped setup metadata and a proposed M2M contract;
there is no live MyMark adapter or handshake.
ERP write paths are explicitly rejected in demo mode; pricing, finance,
inventory, procurement and payment writes are not available.

The current integration page can enable/disable demo preferences, select
read/write permissions and relevant workflows, run a synthetic adapter check,
create an approval request from an opportunity, approve or reject it as the
designated Sales Manager demo persona, safely retry a simulated transient
failure, and inspect synthetic events and verified records. A successful
“test” is labelled synthetic. It is not a connection test or a sync. “Last
successful sync” therefore remains empty and data freshness says no live sync.
Connector field maps are saved as tenant-scoped setup metadata; they are not
applied to synthetic action payloads or a live provider transformation.

Every project-management or CRM mock write is bound to the connector, target
opportunity or existing work-item, exact payload hash, expiry and idempotency key. The server checks
the enabled connector, mock-only mode, write policy, workflow and source record
again at approval/execution. A verified synthetic record is stored only after
approval. A repeated approval/retry reuses the same idempotency key and cannot
create a second record. ERP actions have no write adapter and cannot be
configured for writes.

## Live Jira Cloud connection

Jira is the first live provider. The live API is separate from the shared demo
workspace and uses the signed-in Clerk organization ID as its tenant key.
The API resolves tenant and user IDs only from verified Clerk organization
claims; it does not accept tenant IDs or roles supplied by a browser. Clerk
`org:admin` maps to the least-privilege application `admin` role; other
organization roles map to `member`. The mapping is persisted in
`tenant_memberships`, and a suspended membership is rejected. Organization
admins connect or revoke Jira. Members can submit exact issue requests, but
only an active organization admin can approve them. The OAuth callback also
rechecks the initiating admin's stored membership.

Every live Jira data transaction sets its tenant and user scope from this
resolved identity before reading or writing connections, actions, or records.
SQL always includes tenant keys as an additional ownership check. The API's
Jira customer data tables and membership records are separate from the demo
repository and its signed synthetic personas.

The server uses Atlassian OAuth 2.0 (3LO). The callback exchanges the temporary
authorization code server-side, requests exactly one authorized Jira site,
and persists access and rotating refresh tokens as AES-256-GCM ciphertext.
Each encrypted value is authenticated to its organization and token purpose.
The encryption key and OAuth client secret are server environment secrets.
OAuth state is signed, user- and organization-bound, expires after ten minutes,
and is held in an HTTP-only, SameSite=Lax cookie. No token or ciphertext is
included in an API response. A user who grants multiple Jira sites must
re-authorize with only one site selected; the server never silently picks one.

Read-only consent requests `read:jira-work` and `offline_access`. The optional
write consent adds `write:jira-work`. An issue request is stored with its exact
payload hash and a 24-hour expiry. Approval checks the unchanged hash, active
connection, write scope and approver role before calling Jira. Create and
update operations are then read back from Jira and compared with the approved
summary and description. A failed or uncertain write is not automatically
retried after an ambiguous timeout or server error, avoiding duplicate issues
when Jira may have accepted a create. Explicit rate-limit responses follow the
bounded retry behavior below. The local revoke endpoint immediately erases both
stored tokens and blocks further calls; for immediate provider-side revocation,
the organization admin should also remove the app under Atlassian's Connected
apps settings.

Live endpoints are mounted under `/api/integrations/jira`:

- `POST /oauth/start` with `{ "scopeMode": "read" | "read_write" }` returns a
  short-lived authorization URL; organization admin only.
- `GET /oauth/callback` handles the provider redirect and stores the grant.
- `GET /connection` returns only connection status, site, and granted scopes.
- `DELETE /connection` revokes the local connection; organization admin only.
- `POST /actions` creates a pending create/update request; the exact payload
  fields are described by the server's strict input validation.
- `GET /actions` lists the organization's requests, correlation IDs, and
  persisted provider attempt history.
- `POST /actions/{id}/approve` with `{ "payloadHash": "..." }` performs the
  approval-bound Jira write; organization admin only.
- `POST /actions/{id}/retry` with the original `{ "payloadHash": "..." }`
  retries only a previously rate-limited approved action, after its stored
  retry time; organization admin only.
- `GET /issues/{issueKey}` reads an issue and requires read scope.
- `POST /webhook-secret` rotates the organization's webhook signing secret
  and returns it once. Configure the provider to send an
  `X-Hub-Signature-256` header containing `sha256=<hex HMAC-SHA256>` over the
  exact request body.
- `POST /webhook` validates that signature, resolves the Jira site to exactly
  one active organization connection, and stores a tenant-scoped event. A
  payload `cloudId` is preferred; otherwise the HTTPS origin in `issue.self`
  is matched against the connected site. The signed `eventId` or `deliveryId`
  is the replay key; when neither exists, the exact signed body hash is used.
  Duplicate delivery returns `202` with `duplicate: true` and does not create
  another record. The webhook stores only event type and limited issue
  identifiers, not the complete provider payload.

Jira issue calls honor numeric or HTTP-date `Retry-After` values for up to
three in-request retries, with a five-second maximum wait per retry. A longer
provider delay is not shortened; the request fails with a stored retry time.
Reads also retry bounded transient 5xx responses. Writes are not automatically
retried for 5xx responses or network timeouts because Jira may have accepted a
create before the connection failed. Explicit 429 responses are safe to retry;
if the bounded retries are exhausted, an admin can use the retry endpoint after
the stored provider delay. Each outbound attempt for an approved Jira write
records its status, provider HTTP status, correlation ID, retry hint, and
request path/method, including token refreshes. Successful approved writes or
verified webhook deliveries restore connection health to healthy; provider
failures set it to degraded with a bounded, credential-free error message.

Configure these server values before enabling OAuth:

- `JIRA_CLIENT_ID` and `JIRA_CLIENT_SECRET` from the shared Atlassian 3LO app.
- `JIRA_REDIRECT_URI` set to the public URL ending in
  `/api/integrations/jira/oauth/callback`, exactly matching the Atlassian app.
- `JIRA_TOKEN_ENCRYPTION_KEY` as a base64-encoded 32-byte random key.
- `JIRA_OAUTH_STATE_SECRET` as a separate long random secret.

Use Replit Secrets for `JIRA_CLIENT_SECRET`, `JIRA_TOKEN_ENCRYPTION_KEY`, and
`JIRA_OAUTH_STATE_SECRET`; never put their values in browser code, logs, or
checked-in files. `JIRA_CLIENT_ID` and `JIRA_REDIRECT_URI` are not credentials,
but must still be configured only on the server. Jira OAuth is unavailable
until all required values are present.

## Catalogue and extensibility

The server owns a narrow connector registry. UI labels, capabilities, minimum
scope guidance, readiness and available mock adapters are derived from that
registry. New providers should implement the existing adapter boundary and add
strict API schemas, provider-specific scopes, onboarding prerequisites,
operational health signals and tests; an LLM cannot select a provider, scope,
tool or permission.

The example workflows are configurable concepts, not claims of existing live
automation:

- Stalled opportunity → Jira issue or ClickUp task (synthetic, available).
- Approved sales follow-up → CRM activity (existing local simulation, no email
  or external CRM write).
- Customer commitment → delivery work (concept only).
- ERP delivery exception → Jira or ClickUp work item (concept only; no ERP
  read adapter).
- Approved commitment → MyMark work item (M2M contract only; no command adapter).
- Approved operations update → Teams notification (concept only; Graph adapter
  and app registration required).
- Order fulfilment visibility and inventory risk (read-only concepts only).
- Pricing review (concept only; financial writes disabled).

### MyMark ERP Ops machine-to-machine contract

The current setup form stores only an HTTPS API base URL ending in `/api/v1`,
service-principal identifier, selected scope names, event subscriptions and
field mappings. This metadata is tenant-scoped and persisted in
`integration_provider_setups`. The API rejects unknown fields, including
`accessToken`, `secret` and credential values. No token field or credential
vault exists in this prototype; the server does not contact the configured
endpoint. Saving a URL and principal therefore leaves the status at
**Credentials required**, with “Test handshake”, enable and revoke unavailable.
It is not evidence of a connection.

The proposed boundary for a later adapter is:

1. MyMark ERP issues an organisation-bound service-principal credential with an
   owner, expiry, revocation state and only selected scopes. MyMark stores a
   one-way hash of issued tokens and exposes an admin revocation operation.
   RevPilot must later store the returned secret only in a managed, encrypted
   server-side credential store; it must never be returned to a browser or
   logged. Do not pass or copy a user's browser session cookie.
2. The first provider call should be an authenticated read-only health/identity
   check that returns the organisation ID, service-principal ID and granted
   scopes. RevPilot must compare these against the expected organisation before
   it can report **Connected**. A real read plus read-back write test is still
   required before **Live verified**.
3. Candidate scopes are `projects:read`, `tasks:read`, `commitments:read`,
   `customers:read`, `orders:read` and `work_items:create`. Only the
   work-item command is in the future write contract; it requires exact
   payload approval and independent server-side permission checks. Payments,
   pricing, purchasing, inventory and finance writes remain disabled.
4. MyMark must provide an organisation-scoped webhook registration API and sign
   each outbound delivery with HMAC-SHA256 over the exact body plus a timestamp
   and event ID. RevPilot must verify the signature in constant time, enforce a
   replay window, deduplicate by tenant/event ID, redact sensitive payload
   fields and record delivery attempts.
5. The inbound command contract must require an idempotency key, source record
   ID, approval-bound payload hash, approver identity and correlation/trace ID.
   MyMark must persist and return the idempotent result and audit the
   service-principal caller, organization, action, source IDs and trace.
6. Both products need to retain revocation, retries, verification and audit
   history. An inbound action is sent only after RevPilot approval and is
   revalidated against the same target and payload immediately before the call.

Potential MyMark routes below `/api/v1` (for design discussion only, **not
existing API routes**) are `GET /integration/health`,
`POST /integration/webhook-subscriptions`,
`POST /integration/commands/work-items` and
`GET /integration/commands/{id}`. The MyMark backend owner must approve the
final routes, scopes, signing scheme and response contract. The current UI
allows managers to save setup metadata and mappings; it cannot provision a
principal, store a credential, subscribe to events or run a handshake.

## Identity, tenant boundaries and credentials

Demo roles are explicit, signed, short-lived persona selections. The Sales Rep
may inspect data and submit requests; only the fixed Sales Manager / Approver
demo persona can configure connectors and approve protected actions. This
mechanism is **not production authentication, not customer RBAC, and not tenant
isolation**. The demo uses one shared synthetic tenant, clearly labelled in the
UI and API response. Clerk identities are not silently mapped to approver
membership.

Integration configuration stores only non-secret mock preferences and
non-secret MyMark setup metadata. No MyMark credential is accepted or stored.
The shared demo workspace stores no vendor credentials. Live Jira grants are
stored separately in a tenant-scoped table and use the server-side encryption
and revocation behavior described above. The demo persona remains
non-production authorization and must never be used for live Jira routes.
Clerk organization membership is required for live connections; existing
shared-demo routes do not gain production roles from this integration.
The live Jira role mapping is based on current Clerk organization roles.
Administrative audit retention remains future work. Never expose a service-role
or connector secret in browser code, logs or demo preferences.

`docs/supabase-rls-ready.sql` now defines organization memberships and
membership-aware RLS for business records, integration connections, events,
action requests, Jira OAuth credentials, webhook deliveries, and retry
attempts. It has not been applied to a Supabase project or tested with an
external customer credential. The earlier policy set and smoke test were
tested together in a rollback-only transaction against development PostgreSQL
using a temporary non-owner `revpilot_customer` role; the new webhook lookup
and verified-ingress policies still require staging validation. Before enabling
this on a customer database, provision the non-owner role, run the smoke test
with that customer's memberships and perform a project-specific security
review. Its settings are intended for a trusted server transaction and must
never be accepted from an end user. The running app uses Replit PostgreSQL and
its shared synthetic demo tenant is not evidence of production RLS isolation.
The customer RLS reference is not automatically applied by the app's Replit
database schema push.

## Operational safety boundary

- Jira Cloud now has a narrow OAuth client and issue create/update/read path.
  Other providers still have no vendor HTTP client or general live sync.
- Jira signed webhook ingress is available only after an organization admin
  rotates its webhook secret and configures the provider delivery. It uses the
  connected Jira site to derive the tenant; the request body cannot choose an
  organization ID. Provider delivery identifiers (or a hash of the exact
  signed body) prevent duplicate event records.
- Jira provider `429` handling honors `Retry-After` with bounded retries.
  Non-idempotent writes are not retried after ambiguous network or server
  failures. Attempt records and current connection health are tenant-scoped.
- The shared demo workspace continues to use its separate synthetic retry
  simulation; it does not share live Jira health, events, or attempt records.
- Audit events include tenant-owned records, timestamps and correlation IDs.
  They are operational demo history, not tamper-evident compliance logs.
- Live read access and live write access must be separately configured in any
  future provider onboarding. Every provider write should be approval-bound
  until an authorized tenant administrator configures a stricter policy.
- ERP finance, pricing, purchasing, inventory and payments remain read-only or
  disabled in the demo. A future ERP write feature needs a separate threat and
  approval design; this catalogue alone does not authorize it.

## Industry and package setup

The Business setup section persists an illustrative industry, enabled modules,
plan-entitlement placeholders, workflow selections, role labels, usage limits
and pricing dimensions. These values do not create application roles, meter
usage, bill customers or change server permissions. “Illustrative starter” is
editable placeholder text only.
No price, packaging recommendation or willingness-to-pay research is claimed.

## Verification

Run the complete API/server suite:

```sh
pnpm --filter @workspace/api-server run test
pnpm --filter @workspace/api-server run typecheck
pnpm --filter @workspace/api-spec run codegen
pnpm --filter @workspace/db run push
```

The Jira adapter tests use an isolated fake Jira API sandbox to create and
update issues, verify writes by reading them back, simulate `429` recovery,
and confirm duplicate webhook delivery is stored once for the resolved tenant.
They do not use a live Atlassian account. The other integration tests cover
server-role separation, Clerk-role to tenant-membership mapping, strict
rejection of secret fields, tenant-scoped persistence, exact approval binding,
duplicate prevention, failure/retry/backoff, ERP write denial, and
synthetic-versus-live labels.

For a customer RLS check, apply `docs/supabase-rls-ready.sql` to a reviewed
staging database, provision a non-owner `revpilot_customer` credential, and run
`docs/supabase-rls-smoke-test.sql` with fixture tenant, member, admin and action
IDs. The smoke test rolls back its updates. Do not run this as the table owner,
as a superuser, or with a provider-wide bypass role.
