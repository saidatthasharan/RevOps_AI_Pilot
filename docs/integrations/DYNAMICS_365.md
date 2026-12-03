# Microsoft Dynamics 365 Sales (Dataverse) — connector specification

**Status:** research and specification only. **Not connected, not implemented, not live.**
**Research date:** 2026-12-03. **API:** Dataverse Web API v9.2 (OData v4).
**Labels:** [F] fact from cited official source · [R] recommendation · [A] assumption to verify · [NC] not confirmed.

## Sources (official, accessed 2026-12-03)

| # | Source |
|---|---|
| S1 | Service protection API limits: https://learn.microsoft.com/en-us/power-apps/developer/data-platform/api-limits |
| S2 | Authenticate with OAuth: https://learn.microsoft.com/en-us/power-apps/developer/data-platform/authenticate-oauth |
| S3 | Use webhooks: https://learn.microsoft.com/en-us/power-apps/developer/data-platform/use-webhooks |
| S4 | Change tracking: https://learn.microsoft.com/en-us/power-apps/developer/data-platform/use-change-tracking-synchronize-data-external-systems |
| S5 | Request limits and allocations: https://learn.microsoft.com/en-us/power-platform/admin/api-request-limits-allocations |
| S6 | Trial environments: https://learn.microsoft.com/en-us/power-platform/admin/trial-environments |
| S7 | Power Apps Developer Plan: https://learn.microsoft.com/en-us/power-platform/developer/plan |
| S8 | Sandbox environments: https://learn.microsoft.com/en-us/power-platform/admin/sandbox-environments |

## 1. Product, editions and hosting
- [F] Each customer has one or more environments with their own URL, e.g. `https://<org>.crm.dynamics.com`.
- [F] Request allocations per 24 h depend on licences (e.g. 40,000 per Dynamics 365 Enterprise licence; 6,000 for Team Member and similar) and are pooled (S5).

## 2. Authentication
- [F] Entra ID OAuth. Scope `<environment-url>/user_impersonation` (delegated, public client) or `<environment-url>/.default` (confidential client) (S2).
- [F] **Application user:** an Entra app registered as an application user in the environment, with a custom security role; consumes no paid licence (S2).
- [R] Org-wide connection = application user with a minimal custom security role (read Account/Opportunity/Contact, create/update Task). The admin creates it; RevPilot never asks for System Administrator.

## 3. Scopes, roles and consent
- [F] Graph-style scopes are not used; access is the Dataverse security role (S2).
- [A] Admin consent is needed for the multi-tenant app in the customer's Entra tenant.

## 4. Discovery
- [A] Environments: Global Discovery Service or admin-entered URL. Entities: `GET [Org]/api/data/v9.2/EntityDefinitions` (S4 shows a filtered example) [F].

## 5. Objects
account, contact, opportunity, lead, task, incident (Customer Service), annotation (note), systemuser.

## 6. Operations

| Action | Endpoint [A, standard Web API; verify] |
|---|---|
| create | `POST /api/data/v9.2/{entitysetname}` (`Prefer: return=representation`) |
| read | `GET /api/data/v9.2/{entitysetname}({id})` |
| update | `PATCH ...({id})` with `If-Match` ETag |
| assign | `ownerid@odata.bind` |
| transition | `statecode` / `statuscode` |
| comment | `annotation` (note) |
| upsert by alternate key | `PATCH ...(key='value')` — [R] use an alternate key on `revpilot_correlationid` for idempotency |

## 7. Webhooks
- [F] Registered with the Plug-in Registration Tool on a message/entity step; auth options `WebhookKey`, `HttpHeader`, `HttpQueryString`; sync or async; 60-second timeout; async failures appear in System Jobs (S3).
- [R] Customer admin registers an async step pointing at the RevPilot receiver with an `HttpHeader` secret. RevPilot re-reads the record.

## 8. Polling / change tracking
- [F] Change tracking must be enabled per table and cannot be disabled afterwards; delta via `Prefer: odata.track-changes` and delta tokens. Check with `GET [Org]/api/data/v9.2/EntityDefinitions?$filter=ChangeTrackingEnabled eq true` (S4).
- [R] Use change tracking where enabled; otherwise poll `modifiedon gt <cursor>`.

## 9. Rate limits and retries
- [F] Service protection, per user per 5-minute sliding window: 6,000 requests; 20 minutes combined execution time; 52 concurrent requests (may be higher). 429 with `Retry-After` (S1).
- [F] `x-ms-ratelimit-*` headers are for debugging only (S1).
- [R] Contract §5 with alternate-key upsert.

## 10. Sandbox, developer and test accounts
- [F] **Trials:** 30 days, one self-service 30-day extension in the last 7 days; can be converted to production; can deploy Sales Pro, Customer Service Pro or all enterprise apps (S6).
- [F] **Power Apps Developer Plan:** unmanaged developer environments are deprecated. From 15 Nov 2026 sign-up no longer creates an environment; unmanaged developer environments are suspended on 15 Dec 2026 and deleted on 15 Jan 2027. Only managed developer environments remain (one per user; needs Managed Environments licensing) (S7).
- [F] Sandbox environments are non-production Dataverse environments created in the Power Platform admin center (S8); they need capacity in a paid tenant.
- [R] RevPilot needs a paid Dynamics 365 Sales test tenant (or partner benefits) with a sandbox environment. A 60-day trial is only useful for short spikes.

## 11. Field mapping
| Canonical | Dataverse |
|---|---|
| title | `subject` (task) / `name` (opportunity) |
| description | `description` |
| assignee | `ownerid` |
| status | `statecode` + `statuscode` |
| priority | `prioritycode` (task) [A] |
| due | `scheduledend` (task) / `estimatedclosedate` (opportunity) [A] |
| correlation | `revpilot_correlationid` custom column + alternate key [R] |

## 12. Read-back verification
`GET` by ID with `$select`; compare; plug-ins may change values (record as `provider_transformed`).

## 13. Revocation
- [A] The admin deactivates the application user or deletes the enterprise app in Entra; RevPilot deletes tokens and asks the admin to unregister the webhook step.

## 14. Licensing restrictions
- [F] Request allocations by licence (S5); developer plan deprecation (S7).

## 15. Known limitations and open questions
1. No free long-lived developer environment after Jan 2027.
2. Webhooks require customer admin registration with the Plug-in Registration Tool.
3. Change tracking is irreversible per table; customers may refuse to enable it.
4. The Web API paths in §6 are standard patterns that need verification in a test environment.
