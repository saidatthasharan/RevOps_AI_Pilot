# Canonical RevPilot connector contract

**Status:** specification only. Nothing here is implemented, connected or live.
**Applies to:** every provider adapter under `packages/integrations` (see `docs/REPOSITORY_GOVERNANCE.md`).
**Derived from:** `docs/product/OPERATIONS_CONTROL_PLANE_PRODUCT_DECISION.md` (PR #2), §§4–9.

This contract is the boundary between RevPilot's orchestration core and each vendor adapter. Replit owns the first implementation (connector framework, plus Jira Service Management and ClickUp slices). This document describes what every adapter must expose so that later providers (ServiceNow, Planner, Asana, ...) can plug in without changing the core. If Replit's framework already defines equivalent names, **Replit's code is authoritative**: treat this as a requirements checklist, not a competing interface.

## 1. Principles (non-negotiable)

1. **The provider is the system of record.** RevPilot never becomes a second ticket or task database. It stores references, correlation IDs, permitted metadata, workflow state and audit evidence (product decision §8).
2. **Everything is tenant-scoped.**
   - Every connection, credential, cursor, event, mapping and audit row carries `tenant_id` and `connection_id`.
   - Database RLS applies.
   - An adapter call always executes within exactly one tenant connection.
3. **Capabilities are per tenant, per connection and per action**, never vendor-wide. "ServiceNow is integrated" is not a valid state. "Connection X can `create` on `incident` (write-tested 2027-01-10)" is.
4. **Nothing reports success before read-back.** A write is complete only when the adapter has read the record back from the provider and verified the intended fields.
5. **No arbitrary actions.** Adapters expose a typed, closed action registry. No LLM-chosen URLs, tables, SOQL/SOSL, OData filters or raw HTTP passthrough.
6. **Least privilege.** Request the narrowest scopes and roles documented in each provider spec. Never infer a user's right to see a record from the fact that RevPilot holds a token.
7. **External calls never run inside a database transaction or lock.** Use the outbox/inbox pattern.

## 2. Lifecycle operations

Every adapter implements all thirteen operations. "Unsupported" is a legal answer, but it must be declared in the capability manifest; it must never be silently faked.

| # | Operation | Input | Output | Notes |
|---|---|---|---|---|
| 1 | `connect` | tenant, actor, connection type (org-wide admin or personal), provider region/instance hint | authorization URL or credential-capture form; then a stored encrypted credential reference | OAuth 2.0 authorization code (+PKCE where supported) preferred. API keys only where the provider offers nothing else (e.g. Freshservice key auth), and stored only in the secret vault. |
| 2 | `validate_connection` | connection | `{ok, granted_scopes, identity, instance_url, region, checked_at}` | Must do a **permission-scoped read** (not just a token introspection). The state becomes `Connected (read test passed)` only after this succeeds. |
| 3 | `discover_destinations` | connection, optional parent | list of `Destination{provider_id, kind, name, parent, url}` | e.g. ServiceNow instance + table, Planner group → plan → bucket, Asana workspace → project, Teams team → channel, SDP portal/instance. Paginated; respects provider ACLs. |
| 4 | `discover_objects` | connection, destination | list of `ObjectType{kind, fields[], required_fields[], picklists[]}` | Reads provider metadata (e.g. ServiceNow dictionary, Dataverse `EntityDefinitions`, HubSpot properties, SDP request templates). Cache with a TTL; never hard-code tenant custom fields. |
| 5 | `declare_capabilities` | connection | `CapabilityManifest` (§3) | Recomputed after `validate_connection`, after scope changes and on a schedule. |
| 6 | `map_fields` | canonical payload, destination, tenant mapping config | provider payload + list of unresolved required fields | Mapping must fail closed: if a provider-required field has no value, ask the user (product decision Workflow A step 6). |
| 7 | `execute_action` | approved `ActionRequest{action, destination, payload, idempotency_key, correlation_id, approval_ref}` | `ActionResult{provider_record_id, provider_key, url, raw_status}` | Only actions in the manifest. Only after the policy engine and approval (where required). Idempotency per §5. |
| 8 | `verify_result` | `ActionResult`, expected fields | `Verification{verified, diffs[], read_at}` | Read back by provider ID; compare mapped fields. A mismatch moves the run to `needs_reconciliation`, not `succeeded`. |
| 9 | `receive_event` | raw inbound HTTP request | normalised `ProviderEvent[]` or rejection | Verify signature or shared secret **before** parsing. Deduplicate on the provider delivery or event ID. Enqueue; never process inline. |
| 10 | `sync_status` | connection, cursor | changed `WorkItemRef[]`, next cursor, `staleness` | Webhook-first. Bounded polling where no webhook exists. Always records `last_synced_at` and shows staleness (product decision §8 data rules). |
| 11 | `reconcile` | failed or uncertain run | resolution: `confirmed_created` / `not_created` / `duplicate_found` / `manual` | Searches the provider for the correlation marker (§5) before any retry. |
| 12 | `revoke` | connection | `{revoked_at, provider_confirmation}` | Calls the provider's revocation endpoint where one exists, deletes stored tokens, deletes webhook subscriptions, and stops queued jobs for that connection. |
| 13 | `write_audit` | any of the above | audit event | Actor, tenant, connection, provider, action, target record, approval ref, policy version, request/trace ID, input/output hashes, outcome. Never raw secrets or tokens. |

## 3. Capability manifest

The manifest is stored per connection and shown, simplified, on the employee Integrations page and the Home "Connected applications" area.

```yaml
provider: servicenow            # stable provider id
product_edition: "ITSM (customer instance)"
api_version: "Table API (Brazil docs)"
instance: "https://<tenant>.service-now.com"
region: null                    # or e.g. "eu" for SDP Cloud / Zoho-based providers
auth:
  type: oauth2_authorization_code | oauth2_client_credentials | api_key | jwt_bearer
  connection_scope: organization | personal
  scopes_granted: [ ... ]       # exactly as returned by the provider
  token_expires_at: ...
  revocation: supported | manual_only
objects:
  - kind: incident
    actions:
      read:   {state: write_tested | connected | not_granted | unsupported, tested_at: ...}
      create: {...}
      update: {...}
      assign: {...}
      comment: {...}
      transition: {...}
    required_fields: [short_description]      # discovered, not assumed
events:
  mode: webhook | provider_change_notifications | polling | none
  poll_interval_seconds: 300
  last_event_at: ...
limits:
  documented: "rate-limit rules per instance (customer-configured)"
  observed_retry_after_seconds: ...
sandbox: vendor_sandbox | trial | simulator_only
status: not_configured | awaiting_admin_consent | connected | write_tested | live_verified | expired_revoked | sync_degraded | sandbox_simulation | mock_scaffold
```

The status values are exactly the connection states in the product decision §6. `live_verified` requires production credentials, the allowed scope, an approved test and operational monitoring. This research does not set any connection to any state.

## 4. Canonical work-item model

| Canonical field | Meaning | Stored centrally? |
|---|---|---|
| `tenant_id`, `connection_id` | ownership | yes |
| `provider`, `object_kind`, `provider_record_id`, `provider_key` | identity, e.g. ServiceNow `sys_id` + `number` | yes |
| `canonical_url` | deep link back to the source | yes |
| `title` | summary/subject/name | yes, if the tenant permits |
| `status_canonical` | `new`, `in_progress`, `waiting`, `resolved`, `closed`, `cancelled` | yes |
| `status_provider` | raw provider status value | yes |
| `priority_canonical` | `p1`–`p4` | yes |
| `assignee_ref` | provider user ID + display name (not email by default) | yes, as a reference |
| `due_at`, `provider_updated_at`, `last_synced_at` | timing and freshness | yes |
| `correlation_id`, `parent_correlation_id` | cross-system links (Workflow C) | yes |
| `description`, comments, attachments | content | **no**, unless the tenant admin enables content snapshots and source permissions allow it |

Status mapping is per connection and per object type, because providers let customers rename or add statuses. Every spec lists the documented defaults. The admin confirms the mapping during set-up.

## 5. Idempotency, retries and reconciliation

Most providers in this wave **do not document a request idempotency key** for create calls (each spec states what was found). The adapter therefore implements idempotency itself:

1. **Before calling the provider:** persist `ActionRequest` with a unique `(tenant_id, idempotency_key)` in the outbox, state `pending`.
2. **Correlation marker:** write the RevPilot `correlation_id` into a provider field that can be searched:
   - a dedicated custom field where the tenant allows one (best);
   - otherwise a provider-supported external ID or correlation field;
   - otherwise a fixed-format line in the description.

   Each spec names the best available field.
3. **Timeout or 5xx on create:** do **not** blindly retry. Run `reconcile`: search the provider for the marker created after `request_started_at`.
   - Found: adopt that record (`confirmed_created`).
   - Not found after a bounded wait: retry once with the same key.
   - Still uncertain: move to `manual`.
4. **Updates** use provider concurrency controls where documented: Planner `If-Match` ETags (required), Dataverse `If-Match`. Otherwise read, compare and write, then verify.
5. **Retries:** honour `Retry-After` on 429 and 503. Exponential backoff with jitter, capped. A per-tenant, per-connection limiter is held in a shared store (product decision §9).
6. **Dead letter:** after the retry budget is spent the job goes to the DLQ with the full redacted context, and the UI shows an honest failure.

## 6. Events and sync

- **Webhook receivers:**
  - Respond 2xx fast.
  - Verify signatures where the provider signs: Slack `X-Slack-Signature`, HubSpot `X-HubSpot-Signature-v3`, Asana `X-Hook-Signature`, Microsoft Graph `clientState` + validation token.
  - Where the provider only supports a shared secret in a header or URL (ServiceNow outbound REST, Dataverse `WebhookKey`/`HttpHeader`, SDP or Freshservice webhook actions configured by the customer admin), use a per-connection random secret. Rotate it with the connection.
- **Events are hints, not truth.** On every event, re-read the record from the provider before changing RevPilot state. This covers at-most-once delivery (Asana states this explicitly), reordering and spoofing.
- **Polling** uses provider "updated since" filters with an overlap window (cursor minus 2 minutes) and de-duplication. The interval is admin-configurable within the provider's rate budget.
- **Staleness:** if `now - last_synced_at` exceeds 3× the expected interval, set the connection to `sync_degraded` and show "last synced <time>".

## 7. Security requirements for every adapter

- Tokens and keys live in the secret vault, encrypted, per tenant and per connection; never in logs, audit payloads, URLs or LLM prompts.
- Org-wide admin connections are separate from personal OAuth connections (product decision §9). Personal connections never act for other users.
- Sandbox connections can never point at production instances, and production connections can never be used by automated tests. The adapter refuses to run test fixtures when `environment != sandbox` (product decision §7 rule 5).
- Revocation is testable: a test revokes and then asserts that the next call fails and that no queued job runs.
- Tenant-isolation tests: tenant B can never discover, read, sync or receive events for tenant A's connection (product decision §10 test 6).

## 8. Definition of done (per provider, per action)

A provider action may be described as working only when **all** of these have passed against a vendor sandbox or a simulator in the Integration Sandbox environment, with the evidence recorded:

1. Authenticated connection (`validate_connection` passes).
2. Destination and object discovery.
3. Field mapping with required-field enforcement.
4. The permitted operation, least-privilege.
5. Read-back verification.
6. Status synchronisation (webhook or bounded polling) with visible freshness.
7. Revocation stops access and workflows.
8. Audit events written.
9. Tenant-isolation negative tests.

"Live verified" additionally requires production credentials, the approved scope, an approved test and monitoring (product decision §6).
