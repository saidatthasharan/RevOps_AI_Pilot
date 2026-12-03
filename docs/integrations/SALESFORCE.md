# Salesforce (Sales Cloud) — connector specification

**Status:** research and specification only. **Not connected, not implemented, not live.**
**Research date:** 2026-12-03. **API:** Salesforce REST API (current release at research time; pin the version per connection).
**Labels:** [F] fact from cited official source · [R] recommendation · [A] assumption to verify · [NC] not confirmed.

**RevPilot use (CRM stage):** read accounts, opportunities, contacts and cases for context; create or update tasks and cases only after approval.

## Sources (official, accessed 2026-12-03)

| # | Source |
|---|---|
| S1 | API limits cheat sheet: https://developer.salesforce.com/docs/platform/salesforce-app-limits-cheatsheet/guide/salesforce-app-limits-platform-api.html |
| S2 | OAuth and connected apps (REST API guide): https://developer.salesforce.com/docs/platform/api-rest/guide/intro-oauth-and-connected-apps.html |
| S3 | Change Data Capture intro: https://developer.salesforce.com/docs/platform/change-data-capture/guide/cdc-intro.html |
| S4 | CDC allocations: https://developer.salesforce.com/docs/platform/change-data-capture/guide/cdc-allocations.html |
| S5 | OAuth scopes and refresh token behaviour (Salesforce Help; found via web search, the page did not render in the research browser, so values are [F] from the search excerpt only and must be re-checked): https://help.salesforce.com/ (topic "OAuth Tokens and Scopes") |

## 1. Product, editions and hosting
- [F] API access and limits depend on the edition. Developer Edition: 15,000 API calls per 24 h. Enterprise / Professional with API: 100,000 + 1,000 per Salesforce licence + add-ons. Unlimited / Performance: 5,000 per licence (S1).
- [F] Concurrent long-running requests (20 s or longer): 5 on Developer Edition and trials; 25 on production and sandboxes (S1). API timeout 10 minutes (S1).
- [A] Professional Edition needs the API add-on for API access.
- [F] Each customer org has its own instance URL (`instance_url` in the token response) [A from standard OAuth response; confirm].

## 2. Authentication and OAuth flow
- [F] **As of Spring '26, creation of new connected apps is restricted; use External Client Apps (ECA).** Existing connected apps continue to work. ECAs support optional DPoP (S2).
- [R] Distribute RevPilot as an External Client App (packaged for multi-org installation [NC]; confirm the ECA distribution model for an ISV).
- [R] Authorization code + PKCE for user connections. [F] Client-credentials flow exists, issues no refresh token, and runs as a configured "run as" user (S5, search excerpt). [R] Use it only for org-wide connections where the admin chooses an integration user.

## 3. Scopes, roles and consent
- [F] `api` (REST access), `refresh_token` / `offline_access`. `full` does not return a refresh token (S5).
- [R] Request `api refresh_token`. Never `full`.
- [F] Data access is governed by the running user's profile, permission sets and sharing rules. [R] Use a dedicated integration user with the "Salesforce Integration" licence [NC] and a minimal permission set.

## 4. Tenant and org discovery
- [A] `instance_url` and the identity URL from the token response; `GET /services/data/` lists API versions; `GET /services/data/vXX.X/sobjects/` lists objects.

## 5. Objects
Account, Contact, Opportunity, Case, Task, User; custom objects discovered via describe.

## 6. Operations

| Action | Endpoint [A, standard REST API] | Notes |
|---|---|---|
| create | `POST /services/data/vXX.X/sobjects/{Object}/` | |
| read | `GET /services/data/vXX.X/sobjects/{Object}/{id}` | |
| update | `PATCH /services/data/vXX.X/sobjects/{Object}/{id}` | |
| upsert by external ID | `PATCH .../sobjects/{Object}/{ExternalIdField}/{value}` | **[R] Best idempotency option:** an admin-created external-ID field `RevPilot_Correlation_Id__c` |
| assign | `OwnerId` | |
| comment | Case: `CaseComment` object [A]; Chatter feed [A] | |
| transition | `Status` / `StageName` picklists | discover via describe |
| query | SOQL `GET .../query?q=` | **[R] RevPilot builds SOQL from fixed templates only (contract §1.5)** |

> The paths above are standard REST API patterns, labelled [A] because the reference pages were not fetched in this session. Verify in a Developer Edition before implementation.

## 7. Events
- [F] **Change Data Capture:** available in Enterprise, Performance, Unlimited and Developer editions. Up to 5 entities without the add-on. 24-hour delivery allocations: Unlimited 50,000; Enterprise 25,000; Developer 10,000. Exceeding the allocation disconnects subscribers. The add-on adds 100,000 per day. Delivered via Pub/Sub API (gRPC) or CometD (S3, S4).
- [R] CDC is a later optimisation. Phase 1 uses polling, because CDC needs a long-lived gRPC subscriber and counts against org allocations.

## 8. Polling
[R] SOQL template `WHERE SystemModstamp > :cursor` on tracked objects every 5–15 min, within the daily API budget.

## 9. Rate limits, retries and idempotency
- [F] Daily limits and concurrency per §1 (S1).
- [A] Exceeding the limit gives `REQUEST_LIMIT_EXCEEDED`.
- [R] Upsert by external ID for idempotency.

## 10. Sandbox, developer and test accounts
- [A] **Developer Edition orgs** are free (sign-up on developer.salesforce.com) with a 15,000 calls/day limit (S1).
- [A] Customer sandboxes (Developer, Partner Developer, Full) exist for customers; ISVs may get Partner orgs through the Partner Program [NC].
- **Simulate locally:** `REQUEST_LIMIT_EXCEEDED`, validation-rule errors, required fields, sharing-denied reads, ECA token refresh.

## 11. Field mapping
| Canonical | Salesforce |
|---|---|
| title | `Subject` (Task/Case) / `Name` (Opportunity) |
| description | `Description` |
| assignee | `OwnerId` |
| status | `Status` / `StageName` (picklist, per org) |
| priority | `Priority` (Task/Case) |
| due | `ActivityDate` (Task) / `CloseDate` (Opportunity) |
| correlation | `RevPilot_Correlation_Id__c` (external ID) [R] |

## 12. Read-back verification
`GET` the record by ID and compare; validation rules and flows may change values, so record diffs as `provider_transformed`.

## 13. Revocation and credential rotation
- [NC] Token revocation endpoint (`/services/oauth2/revoke`): standard, but not verified in fetched text in this session.
- [F] Refresh tokens are valid until revoked by default; the admin can set expiry (30 days or less is recommended) and rotation (S5).

## 14. Subscription, regional and licensing restrictions
- [F] Edition-dependent API access and limits (S1); CDC editions and allocations (S3, S4).
- [NC] Hyperforce regions and their effect on instance hosts.

## 15. Known limitations and open questions
1. New connected apps are restricted; the ECA ISV distribution model needs confirmation.
2. The REST paths in §6 need verification against fetched reference pages.
3. [NC] Revocation endpoint.
4. Integration user licence availability per edition.
