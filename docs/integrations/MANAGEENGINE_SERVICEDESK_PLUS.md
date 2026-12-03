# ManageEngine ServiceDesk Plus Cloud — connector specification

**Status:** research and specification only. **Not connected, not implemented, not live.**
**Research date:** 2026-12-03. **Scope:** ServiceDesk Plus **Cloud** (formerly "SDP On-Demand"), REST API **v3**. The on-premises edition and SDP MSP are out of scope.
**Labels:** [F] fact from cited official source · [R] recommendation · [A] assumption to verify · [NC] not confirmed.

## Sources (official, accessed 2026-12-03)

| # | Source |
|---|---|
| S1 | OAuth 2.0 (scopes, headers, api_domain): https://www.manageengine.com/products/service-desk/sdpod-v3-api/getting-started/oauth-2.0.html |
| S2 | Multiple data centres: https://www.manageengine.com/products/service-desk/sdpod-v3-api/getting-started/data-centers.html |
| S3 | Request API: https://www.manageengine.com/products/service-desk/sdpod-v3-api/requests/request.html |
| S4 | Request notes: https://www.manageengine.com/products/service-desk/sdpod-v3-api/requests/request_note.html |
| S5 | Portals: https://www.manageengine.com/products/service-desk/sdpod-v3-api/getting-started/portals.html |
| S6 | Pagination: https://www.manageengine.com/products/service-desk/sdpod-v3-api/getting-started/pagination.html |
| S7 | Common error codes: https://www.manageengine.com/products/service-desk/sdpod-v3-api/getting-started/common-error-code.html |
| S8 | Zoho Accounts, OAuth for server-based apps (token life, revocation): https://www.zoho.com/accounts/protocol/oauth/web-server-applications.html |
| S9 | ManageEngine page found via search (not fetched; describes business-rule custom actions including webhooks): https://www.manageengine.com/products/service-desk/customizations/custom-helpdesk-functions-triggers.html |

## 1. Product, editions and hosting
- [F] The Cloud API is versioned v3. Requests need `Accept: application/vnd.manageengine.sdp.v3+json` and `Authorization: Zoho-oauthtoken <token>` (S1).
  - Note: one sample on S1 shows `application/vnd.manageengine.v3+json`, which is inconsistent. [R] Use the `sdp.v3` form shown in most samples (S1, S3) and confirm in the trial.
- [F] Edition/plan gating of specific modules (projects, purchases, CMDB) is not stated on the API pages read. [NC] Ask ManageEngine: "Which SDP Cloud plans (Standard / Professional / Enterprise) expose the v3 Requests, Notes and Projects APIs to OAuth clients?"

## 2. Authentication and OAuth flow
- [F] SDP Cloud uses **Zoho Accounts OAuth 2.0**. Zoho supports server-based, client-based, mobile/desktop, limited-input-device and self-client app types (S1).
- [F] Authorization code flow: access tokens are valid **1 hour**, with an optional refresh token (S8).
- [F] **The data centre decides every host:**

  | Region | API domain | Accounts server |
  |---|---|---|
  | US | `sdpondemand.manageengine.com` | `accounts.zoho.com` |
  | EU | `sdpondemand.manageengine.eu` | `accounts.zoho.eu` |
  | India | `sdpondemand.manageengine.in` | `accounts.zoho.in` |
  | China | `servicedeskplus.cn` | `accounts.zoho.com.cn` |
  | Australia | `servicedeskplus.net.au` | `accounts.zoho.com.au` |
  | Japan | `servicedeskplus.jp` | `accounts.zoho.jp` |
  | Canada | `servicedeskplus.ca` | `accounts.zohocloud.ca` |
  | UK | `servicedeskplus.uk` | `accounts.zoho.uk` |
  | Saudi Arabia | `servicedeskplus.sa` | `accounts.zoho.sa` |

  Search results also mention a UAE data centre that was not in the fetched table [NC] (S2).
- [F] "Never hardcode a single region's URL. Always use the `api_domain` from the access token response" (S1).
- [R] The connect flow asks the admin for their region (or detects it from Zoho's response), then stores `accounts_server`, `api_domain` and `portal` per connection.

## 3. Scopes, roles and consent
- [F] Scope format: `SDPOnDemand.<module>.<operation>`, operation ∈ `ALL | CREATE | READ | UPDATE | DELETE`. Scopes are comma-separated (S1).
- [F] Documented modules include `requests`, `problems`, `changes`, `projects`, `releases`, `purchases`, `custommodule`, `solutions`, `setup` and `general` (S1).
- **[R] Minimum scope set for Phase 1:**
  - `SDPOnDemand.requests.CREATE`
  - `SDPOnDemand.requests.READ`
  - `SDPOnDemand.requests.UPDATE`
  - `SDPOnDemand.setup.READ` (to read templates, statuses, technicians and groups; [A] confirm which metadata endpoints need it)
  - Never `*.DELETE` or `*.ALL`.
- [F] Token scopes don't override SDP's own permissions. A 4002 error means "Forbidden / User not allowed to perform the operation" (S7). The authorising user's technician role therefore bounds what RevPilot can do.
- [R] Use a dedicated SDP technician account for org-wide connections.

## 4. Tenant, organisation and workspace discovery
- [F] With multiple portals (service desk instances), every request must include the portal: `<domain>/app/<portal>/api/v3/requests`. Portal URL names are listed in *ESM Directory > Service Desk Instances* (S5).
- [NC] An API endpoint that lists the portals available to the token. [R] Until confirmed, the admin selects or enters the portal during set-up, and `validate_connection` performs `GET /app/<portal>/api/v3/requests` with `row_count: 1`.
- [A] Request templates, statuses, priorities, groups and technicians are discoverable through the `setup` and `general` APIs. Confirm the exact endpoints in the trial.

## 5. Objects and resources
- [F] Requests: Add, Edit, Get, Get List, Delete, Add Attachment (S3). Notes (S4), worklogs, tasks and approvals also have pages under `requests/` in the API index.
- Phase 1 objects: **request**, plus **request note**.

## 6. Create, read, update, assign, comment, transition

| Action | Endpoint [F] | Notes |
|---|---|---|
| create | `POST <domain>/app/<portal>/api/v3/requests` with form field `input_data={"request":{...}}` | **Mandatory field: `subject`** (S3). The sample uses `Content-Type: application/x-www-form-urlencoded` |
| read | `GET .../api/v3/requests/{request_id}` | |
| list | `GET .../api/v3/requests` with `input_data={"list_info":{...}}` | §9 |
| update | `PUT .../api/v3/requests/{request_id}` | |
| assign | `PUT` with `technician` / `group` objects | [F] `technician` attribute exists (S3); [A] the `group` attribute name |
| status | `PUT` with `status` object (+ `status_change_comments`) | [F] attributes exist (S3). Error 4003 "closure rule violation" and 4009 (field allowed on add but not edit) are possible (S7) |
| comment | `POST .../api/v3/requests/{request_id}/notes` with `show_to_requester`, `notify_technician` | [F] (S4) |
| custom fields | `udf_fields` object | [F] (S3) |
| template | `template` object | [F] (S3). Templates can make more fields mandatory [A] |

## 7. Webhooks and change notifications
- [NC] The v3 API pages read don't document a webhook subscription API.
- [A] ManageEngine material (S9 and release notes found via search) describes **business rules / custom triggers** whose actions include **webhooks** and custom functions, configured by the SDP admin.
- [R] Treat as admin-configured outbound webhooks. Ask the admin to send `{request_id, portal, event}` with a per-connection shared-secret header; RevPilot re-reads the record.
- [NC] Payload format, signing and retry behaviour. **Ask ManageEngine:** "Do SDP Cloud webhook actions support HMAC signing or custom headers, and what are the retry semantics?"

## 8. Polling (default for Phase 1)
- [A] `list_info.search_criteria` on `last_updated_time` with `sort_field`/`sort_order`. Search-criteria syntax is documented on the *Search criteria* page. Verify the field name and operators in the trial.
- [R] Poll RevPilot-created requests (by correlation UDF) plus admin-selected groups every 5 min.

## 9. Rate limits, pagination, retries and idempotency
- [F] Pagination is via `list_info.row_count` (default 10) and `start_index` (default 1) (S6). [NC] Maximum `row_count` (not stated on the page read).
- [F] Too many requests → HTTP **429**, SDP status code **4021**, "Too many requests detected. Please try after some time." (S7). [NC] Numeric limits and the presence of `Retry-After` aren't documented on the pages read. [R] Exponential backoff starting at 30 s on 4021.
- [NC] No documented idempotency key. [R] Contract §5, with the correlation stored in a UDF `udf_revpilot_correlation_id` (admin-created) and a search before retrying.

## 10. Sandbox, developer and test accounts
- [NC] No dedicated developer sandbox programme was found in the documentation read.
- [A] ManageEngine offers free trials of SDP Cloud from its website. Confirm the length, the API availability during the trial, and whether a trial can be kept as a long-lived test portal.
- [R] Use a separate trial or test **portal** owned by RevPilot for integration tests, never a customer portal.
- **Simulate locally:** `input_data` form encoding, `list_info` pagination, 4021/429, 4002 permission errors, mandatory `subject`, template-driven required fields and regional `api_domain`.

## 11. Field mapping

| Canonical | SDP Cloud |
|---|---|
| title | `subject` [F, mandatory] |
| description | `description` [A] |
| requester | `requester` {id or email} [A] |
| priority / urgency / impact | `priority`, `urgency`, `impact` objects [A] |
| assignee / group | `technician`, `group` [F/A] |
| status | `status` {name or id} [F] |
| category | `category`, `subcategory`, `item` [A] |
| custom | `udf_fields` [F] |
| correlation | `udf_fields.udf_revpilot_correlation_id` [R] |

## 12. Read-back verification
`GET .../api/v3/requests/{id}`, comparing subject, status, technician/group and UDFs. Business rules may alter values, so record such diffs as `provider_transformed`.

## 13. Revocation and credential rotation
- [F] Zoho refresh tokens can be revoked by the user or programmatically with `POST <accounts_server>/oauth/v2/revoke/token`. Revoking an access token also revokes the refresh token it was issued from (S8). Use the region's accounts server.
- [R] On disconnect: revoke, delete stored tokens, ask the admin to disable any webhook business rule, then stop polling.

## 14. Subscription, regional and licensing restrictions
- [F] Ten regional domain sets; data stays in the customer's chosen data centre (S2).
- [NC] Plan gating and API usage quotas per plan.
- [R] China (`.cn`) connections need a separate legal and network review before support.

## 15. Known limitations and open questions
1. [NC] Portal discovery endpoint.
2. [NC] Rate-limit numbers, `Retry-After`, maximum page size.
3. [NC] Webhook signing and retries.
4. [NC] UAE data centre domains.
5. [A] Exact metadata endpoints for templates, statuses and groups.
6. Doc inconsistency in the `Accept` header (see §1).
