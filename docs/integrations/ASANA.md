# Asana — connector specification

**Status:** research and specification only. **Not connected, not implemented, not live.**
**Research date:** 2026-12-03. **API:** Asana REST API 1.0 (`https://app.asana.com/api/1.0`).
**Labels:** [F] fact from cited official source · [R] recommendation · [A] assumption to verify · [NC] not confirmed.

## Sources (official, accessed 2026-12-03)

| # | Source |
|---|---|
| S1 | OAuth: https://developers.asana.com/docs/oauth |
| S2 | OAuth scopes: https://developers.asana.com/docs/oauth-scopes |
| S3 | Rate limits: https://developers.asana.com/docs/rate-limits |
| S4 | Webhooks guide: https://developers.asana.com/docs/webhooks-guide |
| S5 | Pagination: https://developers.asana.com/docs/pagination |
| S6 | Errors: https://developers.asana.com/docs/errors |
| S7 | Developer sandbox: https://developers.asana.com/docs/developer-sandbox |

## 1. Product, editions and hosting
- [F] One multi-tenant SaaS API. Rate limits differ between free and paid domains (S3).
- [A] Some features (custom fields, portfolios, goals) depend on the customer's Asana plan. Discover them per workspace and do not assume they exist.

## 2. Authentication and OAuth flow
- [F] OAuth 2.0 authorization code grant, with PKCE supported (`code_challenge_method=S256`) (S1).
- [F] Access tokens expire after 3,600 s (`expires_in`); refresh tokens are issued (S1).
- [F] Personal access tokens exist, but they are for personal scripts. [R] RevPilot uses OAuth only.
- [R] Connection types: **personal** (the user's own token). For "org-wide", Asana has no app-only token in the documentation read, so [R] use a dedicated service user licensed in the customer's Asana domain who authorises RevPilot. [NC] Whether Asana offers a service-account product for the customer's plan; ask Asana.

## 3. Scopes, roles and consent
- [F] Scopes must be selected in the developer console for the app. Requesting a scope that isn't enabled gives `forbidden_scopes` (S1, S2).
- [F] Endpoints without a granular scope require "Full permissions" (`default`) (S2). [R] Avoid; check each Phase 1 endpoint has a scope.
- [F] Relevant scopes (S2):

  | Scope | Covers (examples from S2) |
  |---|---|
  | `workspaces:read` | `GET /workspaces` |
  | `projects:read` | list/get projects |
  | `tasks:read` | `GET /tasks`, `GET /tasks/{gid}`, `GET /projects/{gid}/tasks`, workspace task search |
  | `tasks:write` | `POST /tasks`, `PUT /tasks/{gid}`, `POST /sections/{gid}/addTask`, subtasks, dependencies |
  | `stories:read` / `stories:write` | `POST /tasks/{gid}/stories` (comments) |
  | `users:read` | users |
  | `custom_fields:read` | custom field definitions |
  | `webhooks:read` / `webhooks:write` / `webhooks:delete` | webhook management |
  | `teams:read` | teams |

- **[R] Phase 1 set:** `workspaces:read projects:read tasks:read tasks:write stories:write users:read custom_fields:read webhooks:read webhooks:write webhooks:delete`. Never `tasks:delete`, `projects:write` or `projects:delete`.
- [F] The token acts as the authorising user; Asana's own sharing rules apply.

## 4. Tenant, organisation and workspace discovery
- [F] `GET /workspaces` (S2). Then projects in a workspace, then sections within projects.
- [A] Exact list paths for sections: `GET /projects/{gid}/sections`. Verify the scope that covers it.

## 5. Objects and resources
Workspace, team, project, section, task, subtask, story (comment), custom field, user, webhook.

## 6. Create, read, update, assign, comment, transition

| Action | Endpoint [F, from S2 scope tables] | Notes |
|---|---|---|
| create | `POST /tasks` (with `projects` or `workspace`) | |
| read | `GET /tasks/{gid}` | |
| update | `PUT /tasks/{gid}` | |
| assign | `PUT /tasks/{gid}` with `assignee` [A field name] | |
| comment | `POST /tasks/{gid}/stories` (`stories:write`) | |
| transition | `completed` boolean [A] and/or moving between sections: `POST /sections/{gid}/addTask` | Asana has no single status field; status semantics are per project (sections or a custom status field) [A] |

## 7. Webhooks
- [F] Handshake: Asana sends `X-Hook-Secret`; the receiver echoes it back in the response header with 200/204 (S4).
- [F] Event deliveries carry `X-Hook-Signature`, an HMAC-SHA256 of the body using the secret (S4).
- [F] Delivery is **at most once**. There is no replay of missed events. Heartbeat events are sent; webhooks that fail for 24 hours are deleted. Retries use exponential back-off (S4).
- [F] Webhooks on higher-level resources (team, portfolio, goal, workspace) require **filters** (S4).
- [R] One webhook per tracked project, filtered to `task` changes. Because delivery is at most once, keep a low-frequency reconciliation poll (§8).

## 8. Polling
- [R] As a backstop: re-read tracked tasks (`GET /tasks/{gid}`) and compare `modified_at` [A field name] every 15–30 min. [A] Workspace search supports modified-since filters, but it is rate-limited at 60/min (S3). Use it sparingly.

## 9. Rate limits, pagination, retries and idempotency
- [F] Standard limit: **150 requests/min (free domains), 1,500 requests/min (paid domains)**, per token (S3).
- [F] Search API: 60 requests/min (S3).
- [F] Concurrency: 50 concurrent GET and 15 concurrent write requests per user (S3). Duplication and export jobs: 5 concurrent per user.
- [F] 429 with `Retry-After`. Rejected requests still count towards the limit (S3).
- [F] Pagination: `limit` (1–100) + `offset`; the response has `next_page`. Unpaginated requests may be truncated (around 1,000 items) (S5).
- [NC] No idempotency key is documented. [R] Contract §5. Correlation marker: a text custom field `RevPilot Correlation ID` (if the customer allows one) or a fixed line in `notes`.

## 10. Sandbox, developer and test accounts
- [F] **Asana developer sandbox:** a temporary domain for Asana customers on Starter or higher. Enterprise, Advanced or Starter features on request. Valid for up to one year; extensions need Legal review. Request via a form, with up to one week to provision (S7).
- [R] Request one for RevPilot (requires RevPilot or its parent company to be an Asana Starter+ customer). Until then, a free Asana domain is usable for basic tests, but with the 150/min limit and no paid features.
- **Simulate locally:** webhook handshake and signature verification, at-most-once gaps, 429 + `Retry-After`, `forbidden_scopes`.

## 11. Field mapping

| Canonical | Asana |
|---|---|
| title | `name` |
| description | `notes` / `html_notes` |
| assignee | `assignee` (user gid) |
| due | `due_on` / `due_at` [A] |
| status | `completed` + section membership or a custom status field [A] |
| priority | custom field (no native priority) [A] |
| destination | `projects[]`, `memberships[].section` [A] |
| correlation | text custom field or `notes` marker [R] |

## 12. Read-back verification
`GET /tasks/{gid}` with `opt_fields` for name, assignee, due date, completed, memberships and custom fields; compare.

## 13. Revocation and credential rotation
- [F] `POST https://app.asana.com/-/oauth_revoke` revokes a token (S1).
- [R] On disconnect: revoke, delete webhooks (`DELETE /webhooks/{gid}`), delete stored tokens.

## 14. Subscription, regional and licensing restrictions
- [F] Rate limits depend on free versus paid domain (S3). The sandbox requires Starter+ (S7).
- [NC] Data residency (EU/US) effect on API hosts. [A] Same API host.

## 15. Known limitations and open questions
1. No app-only (service) token found; org-wide connections need a service user [NC].
2. Webhooks are at most once, so a reconciliation poll is required.
3. No native priority or status field; mapping is per project.
4. [NC] Idempotency key.
