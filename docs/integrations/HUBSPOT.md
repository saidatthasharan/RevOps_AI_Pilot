# HubSpot — connector specification

**Status:** research and specification only. **Not connected, not implemented, not live.**
**Research date:** 2026-12-03. **API:** HubSpot CRM APIs (developer platform 2025.2 / 2026.03 app model).
**Labels:** [F] fact from cited official source · [R] recommendation · [A] assumption to verify · [NC] not confirmed.

## Sources (official, accessed 2026-12-03)

| # | Source |
|---|---|
| S1 | Usage guidelines / rate limits: https://developers.hubspot.com/docs/developer-tooling/platform/usage-guidelines |
| S2 | Scopes: https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/scopes |
| S3 | Configure webhooks: https://developers.hubspot.com/docs/apps/developer-platform/add-features/configure-webhooks |
| S4 | Request validation: https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/request-validation |
| S5 | Working with OAuth: https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/oauth/working-with-oauth |
| S6 | Account types: https://developers.hubspot.com/docs/getting-started/account-types |

## 1. Product, editions and hosting
- [F] Rate limits depend on the distribution model and the customer's subscription tier (S1).
- [F] Sensitive and highly sensitive data scopes are Enterprise-only (S2).

## 2. Authentication and OAuth flow
- [F] OAuth 2.0 authorization code. Token endpoint `/oauth/v3/token` (S5).
- [F] Access tokens reflect the requested scopes, **not** the installing user's permissions (S5). [R] RevPilot must apply its own per-user permission checks before showing CRM data to a user.
- [R] Use a Marketplace-distributed (or privately distributed, for pilots) OAuth app. Never private-app access tokens from customers.

## 3. Scopes
- [F] (S2) `crm.objects.contacts.read/write`, `crm.objects.companies.read/write`, `crm.objects.deals.read/write`, `crm.objects.tickets.read/write` (`tickets` is legacy), `crm.objects.owners.read`, `crm.schemas.*.read`, `oauth` (added by default).
- [F] Scope types: required, conditionally required, optional (`optional_scope`), declared in `app-hsmeta.json` (S2).
- [R] Required: `oauth crm.objects.contacts.read crm.objects.companies.read crm.objects.deals.read crm.objects.owners.read`. Optional: the `.write` scopes and tickets, enabled per tenant.

## 4. Tenant discovery
[A] Portal (hub) ID from the token metadata; owners via the owners API; properties via the properties/schemas API.

## 5. Objects
Contacts, companies, deals, tickets, owners, pipelines and stages, properties, associations, notes/tasks (engagements).

## 6. Operations

| Action | Endpoint [A, standard CRM v3 pattern; verify] |
|---|---|
| create | `POST /crm/v3/objects/{objectType}` |
| read | `GET /crm/v3/objects/{objectType}/{id}` |
| update | `PATCH /crm/v3/objects/{objectType}/{id}` |
| assign | `hubspot_owner_id` property |
| transition | `dealstage` / `hs_pipeline_stage` |
| comment | note object associated with the record |

## 7. Webhooks
- [F] Configured in the app project (`src/app/webhooks/*-hsmeta.json`): `settings.targetUrl`, `maxConcurrentRequests`; subscriptions `crmObjects` (e.g. `object.creation`, `object.propertyChange`), `legacyCrmObjects`, `hubEvents` (S3).
- [F] Validation: `X-HubSpot-Signature-v3` = base64(HMAC-SHA256(client secret, method + URI + body + timestamp)); `X-HubSpot-Request-Timestamp`; reject if older than 5 minutes (S4).

## 8. Polling
[R] Backstop: search API filtering on `hs_lastmodifieddate` [A]; note that Search is excluded from the standard burst limit and has its own limit [F] (S1).

## 9. Rate limits, retries and idempotency
- [F] Marketplace-distributed apps: **110 requests per 10 s per installed account** (excluding Search); the API add-on does not raise this (S1).
- [F] Privately distributed apps: Free/Starter 100/10 s and 250,000/day; Professional 190/10 s and 625,000/day; Enterprise 190/10 s and 1,000,000/day; the API limit add-on gives 250/10 s and +1,000,000/day each, up to 2 (S1).
- [F] Marketplace apps must keep errors under 5%; treat 5xx like 429 (S1).
- [NC] Idempotency key. [R] A custom property `revpilot_correlation_id` (unique-value property [A]) plus search before retry.

## 10. Sandbox, developer and test accounts
- [F] **Developer test accounts:** up to 10 per developer account, free, with a 90-day Enterprise trial of many features; cannot sync with other accounts (S6). Sandbox account types also exist for customers (S6).
- **Simulate locally:** signature v3, 429 bursts, 5xx handling, optional-scope absence.

## 11. Field mapping
| Canonical | HubSpot |
|---|---|
| title | `dealname` / `subject` (tickets) |
| assignee | `hubspot_owner_id` |
| status | `dealstage` / `hs_pipeline_stage` |
| priority | `hs_ticket_priority` [A] |
| correlation | `revpilot_correlation_id` custom property [R] |

## 12. Read-back verification
`GET` by ID with explicit `properties=`; compare.

## 13. Revocation and credential rotation
- [NC] Token revocation and access-token lifetime were not confirmed in the text fetched. [A] The customer uninstalls the app in HubSpot.
- [R] Handle uninstall by deleting tokens and stopping jobs.

## 14. Subscription, regional and licensing restrictions
- [F] Tier-based limits (S1); sensitive-data scopes Enterprise-only (S2).
- [NC] EU data centre API host differences.

## 15. Known limitations and open questions
1. Tokens don't reflect user permissions; RevPilot must enforce visibility.
2. [NC] Revocation endpoint and token lifetime.
3. The CRM v3 paths in §6 need verification against fetched reference pages.
