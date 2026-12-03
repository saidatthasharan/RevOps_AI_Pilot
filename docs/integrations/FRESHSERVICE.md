# Freshservice — connector specification

**Status:** research and specification only. **Not connected, not implemented, not live.**
**Research date:** 2026-12-03. **Scope:** Freshservice API **v2** (also covers "Freshservice for Business Teams" and "Freshservice for MSPs" where noted).
**Labels:** [F] fact from cited official source · [R] recommendation · [A] assumption to verify · [NC] not confirmed.

## Sources (official, accessed 2026-12-03)

| # | Source |
|---|---|
| S1 | Freshservice API v2 reference (single page): https://api.freshservice.com/ — sections *Authentication*, *Rate limit*, *Pagination*, *Tickets*, *What's New* |

## 1. Product, editions and hosting
- [F] Base URL: `https://<domain>.freshservice.com/api/v2/...`. Only HTTPS. Only Freshservice domains work, not custom CNAMEs. JSON only (S1).
- [F] Plans named in the rate-limit tables: **Starter, Growth, Pro, Enterprise**. Separate rows cover Freshservice for Business Teams (Pro) and for MSPs (Core) (S1).
- [F] Multi-workspace accounts use `workspace_id`; MSPs call workspaces "clients" (S1).

## 2. Authentication and OAuth flow
- [F] **API key** over HTTP Basic (`<api_key>:X`). Each user's key is in their profile settings. Username/password Basic auth has been deprecated since 31 May 2023 (S1).
- [F] Since April 2024 the "Freshservice APIs support OAuth authentication. Refer scopes required against the respective APIs." Errors include `access_token_expired` and `access_token_invalid` (S1).
- [NC] The OAuth authorisation server, app registration process and redirect flow. Freshworks documents these on its developer platform (not read here). **Ask:** "How does a third-party SaaS register a public OAuth client for Freshservice, and is marketplace listing required?"
- [R] Prefer OAuth once registration is confirmed. Otherwise use an API key from a **dedicated agent account** with a restricted role, stored only in the vault.

## 3. Scopes, roles and consent
- [F] Per-endpoint OAuth scopes include `freshservice.tickets.create`, `freshservice.tickets.view` and `freshservice.tickets.edit` (S1).
- [F] "Your ability to access data depends on the permissions available for your Freshservice profile" (agent role) (S1).
- [R] Phase 1 scopes: `freshservice.tickets.create`, `.view` and `.edit`. No delete.

## 4. Tenant, organisation and workspace discovery
- [F] Workspace-scoped resources take `workspace_id`. Group listing returns the primary workspace's groups if `workspace_id` is omitted (S1).
- [A] Discover workspaces, groups, agents and ticket fields with the documented list endpoints (*List All Groups*, *List All Agents*, ticket form fields). Confirm the exact paths in a trial.

## 5. Objects and resources
Tickets (incidents and service requests), notes, replies, child tickets. Problems, changes, assets and service catalog are later phases.

## 6. Create, read, update, assign, comment, transition

| Action | Endpoint [F] (S1) | Notes |
|---|---|---|
| create | `POST /api/v2/tickets` | Sample body: `subject`, `description`, `email`, `priority`, `status`. A requester identifier is required: "any of the five attributes is mandatory" (requester_id, email, phone, ...) [F]; `description` is mandatory (`missing_field` example) [F] |
| read | `GET /api/v2/tickets/{id}` (`?include=requester` optional) | |
| list | `GET /api/v2/tickets` | **By default only tickets created in the past 30 days are returned; use `updated_since` for older ones** [F] |
| update | `PUT /api/v2/tickets/{id}` | `bypass_mandatory=true` exists [F]. [R] Never use it: it bypasses customer business rules |
| assign | `PUT` with `responder_id` / `group_id` | [A] field names |
| comment | `POST /api/v2/tickets/{id}/notes` (private/public note); `POST /api/v2/tickets/{id}/reply` (reply to requester) | [F] paths from samples |
| transition | `PUT` with `status` | [F] "#status property is mandatory" in some update samples |

## 7. Webhooks and change notifications
- [NC] The API reference doesn't document a webhook subscription API.
- [A] Freshservice's Workflow Automator can call webhooks as an action, configured by the admin.
- [R] Use it as admin-configured outbound events with a per-connection secret header; RevPilot re-reads the ticket.

## 8. Polling
- [F] `GET /api/v2/tickets?updated_since=<ISO8601>` (S1). [R] Use a cursor with a 2-minute overlap; every 2–5 min.

## 9. Rate limits, pagination, retries and idempotency
- [F] Accounts created on or after 1 Sep 2020 have per-minute limits by plan (S1):

  | Limit (per minute) | Starter | Growth | Pro | Enterprise |
  |---|---|---|---|---|
  | Overall | 100 | 200 | 400 | 500 |
  | List all tickets | 40 | 70 | 120 | 140 |
  | View / create / update ticket | 50 | 80 | 140 | 160 |

  Paid add-ons (Pro and Enterprise only) raise the overall limit to 1,000 or 2,000 per minute.
- [F] Headers: `X-RateLimit-Total`, `-Remaining`, `-Used-CurrentRequest`, `Retry-After` (on limit). Newer account/sub-limit headers: `X-RateLimit-Account-*` and `X-RateLimit-Sublimit-*` with window start/end (S1). [R] Throttle on the sub-limit headers.
- [F] Pagination: `page` and `per_page`, up to 100 (S1).
- [NC] Idempotency key. [R] Contract §5, with a custom ticket field `cf_revpilot_correlation_id` (admin-created) and a search before retrying.

## 10. Sandbox, developer and test accounts
- [F] The API mentions an account "sandbox" module type (`sandbox_job`) in the audit APIs. That is Freshservice's own configuration-sandbox feature, **not** a developer tenant (S1).
- [NC] Whether a free developer account or free trial with API access exists, and for how long. **Ask Freshworks.**
- **Simulate locally:** plan-based 429 with `Retry-After`, the 30-day default list window, requester-identifier rules and the `missing_field` error.

## 11. Field mapping

| Canonical | Freshservice |
|---|---|
| title | `subject` |
| description | `description` (mandatory) |
| requester | `requester_id` or `email` |
| priority | `priority` (integer) [A: 1–4] |
| status | `status` (integer) [A: base values; discover from ticket fields] |
| group / assignee | `group_id` / `responder_id` [A] |
| workspace | `workspace_id` |
| custom | `custom_fields{}` |
| correlation | `custom_fields.cf_revpilot_correlation_id` [R] |

## 12. Read-back verification
`GET /api/v2/tickets/{id}` and compare. The response `Location` header on create gives the ticket URL [F, sample].

## 13. Revocation and credential rotation
- API key: the agent regenerates it in their profile [A]. RevPilot deletes it from the vault.
- [NC] OAuth revocation endpoint.

## 14. Subscription, regional and licensing restrictions
- [F] Limits vary by plan; add-ons only on Pro and Enterprise (S1).
- [NC] Regional data centres and their effect on API hostnames.

## 15. Known limitations and open questions
1. [NC] OAuth client registration and revocation.
2. [NC] Webhook signing.
3. [NC] Developer or test account availability.
4. List endpoints default to 30 days: always pass `updated_since`.
