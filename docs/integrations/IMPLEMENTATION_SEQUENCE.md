# Connector implementation sequence

**Status:** recommendation only. Nothing is implemented, connected or live.
**Research date:** 2026-12-03. Evidence: the per-provider specs in this folder.
**Labels:** [F] fact (see the provider spec for the source) · [R] recommendation · [A] assumption.

## 1. Criteria and scoring

Scores are 1 (worst) to 3 (best), from the evidence in each spec. "Effort" and "security risk" are scored inversely (3 = low effort / low risk).

| Provider | Business use | API maturity | Auth simplicity | Sandbox | Webhooks | Effort | Security risk | Ops value | Total |
|---|---|---|---|---|---|---|---|---|---|
| ServiceNow | 3 | 3 | 2 (OAuth plugin + roles) | 3 (free PDI) | 1 (customer-built only) | 2 | 2 | 3 | 19 |
| Asana | 2 | 3 | 3 (PKCE, granular scopes) | 2 (Starter+ customers only) | 3 (signed) | 3 | 3 | 2 | 21 |
| Microsoft Planner | 2 | 2 (basic plans only) | 2 (tenant-wide app perm) | 1 (gated M365 dev program) | 1 (none; beta delta) | 2 | 2 | 2 | 14 |
| ManageEngine SDP Cloud | 2 | 2 | 2 (Zoho multi-DC) | 1 [NC] | 1 [NC] | 2 | 2 | 2 | 14 |
| Freshservice | 2 | 3 | 2 (OAuth registration [NC]) | 1 [NC] | 1 [NC] | 2 | 2 | 2 | 15 |
| Microsoft Teams | 3 | 3 | 1 (bot + Azure + app install) | 1 (gated) | 2 (bot callbacks) | 1 | 2 | 3 | 16 |
| Slack | 3 | 3 | 3 | 3 (free dev sandboxes) | 3 (signed) | 3 | 3 | 3 | 24 |
| HubSpot | 2 | 3 | 3 | 3 (free test accounts) | 3 (signed v3) | 3 | 2 (token ≠ user perms) | 2 | 21 |
| Salesforce | 3 | 3 | 1 (ECA transition) | 3 (free Developer Edition) | 2 (CDC, allocation-bound) | 2 | 2 | 3 | 19 |
| Dynamics 365 | 2 | 3 | 2 | 1 (dev plan deprecated) | 1 (admin-registered) | 2 | 2 | 2 | 15 |

## 2. Provisional order (from the assignment) and challenges

Provisional: 1 JSM, 2 ClickUp, 3 ServiceNow, 4 Planner, 5 Asana, 6 ManageEngine, 7 Teams, 8 Salesforce, 9 HubSpot, 10 Dynamics 365.

| Change | Evidence |
|---|---|
| **Asana before Planner** | Asana: signed webhooks, granular scopes, PKCE, sandbox (ASANA.md §§2, 7, 10). Planner: no change notifications, delta is beta only, polling with ETags, sandbox gated (MICROSOFT_PLANNER.md §§7, 10). |
| **Add Slack before Teams as the first collaboration channel** | Slack has free developer sandboxes, signed requests and a single bot token (SLACK.md §§7, 10). Teams needs a bot, Azure registration and per-tenant app installation; Incoming Webhook connectors were retired in May 2026 (MICROSOFT_TEAMS.md §1). Teams stays in the plan, because many target customers are Microsoft shops. |
| **ManageEngine stays in stage (a) but is gated** | Rate limits, webhooks and sandbox are all [NC] (MANAGEENGINE_SERVICEDESK_PLUS.md §15). Send the vendor questions now; start building once answered and a trial portal exists. |
| **HubSpot before Salesforce** | HubSpot: free developer test accounts, signed webhooks, clear OAuth (HUBSPOT.md). Salesforce: Spring '26 connected-app restriction means the ECA distribution model must be confirmed first (SALESFORCE.md §2). |
| **Dynamics 365 last** | The free developer plan is being retired (deleted 15 Jan 2027); a paid test tenant is required (DYNAMICS_365.md §10). |

## 3. Recommended order [R]

Stage (a) — tickets and requests
1. Jira Service Management — Replit (in progress; not touched here)
2. ClickUp — Replit (in progress; not touched here)
3. **ServiceNow** (polling first; customer-side outbound REST later)
4. **ManageEngine SDP Cloud**, once vendor answers and a trial portal exist; otherwise **Freshservice** if its OAuth registration is confirmed first

Stage (b) — projects, tasks and collaboration
5. **Asana**
6. **Slack** (notifications and approvals)
7. **Microsoft Planner** (polling + ETag)
8. **Microsoft Teams** (bot)

Stage (c) — CRM
9. **HubSpot**
10. **Salesforce**
11. **Dynamics 365 Sales**

Later phase (not researched in depth): Zendesk, Monday.com, Trello, Jira Software, Outlook, SharePoint, OneDrive, Confluence, Zoho CRM.

## 4. Dependencies

| Dependency | Needed by | Owner |
|---|---|---|
| Replit connector framework (capability manifest, outbox, audit, vault) merged | all | Replit |
| Secret vault per tenant/connection | all | platform |
| Public HTTPS webhook receiver with signature verification | Asana, Slack, HubSpot, Teams bot; shared-secret receivers for ServiceNow, SDP, Freshservice, Dataverse | platform |
| Polling scheduler with per-connection cursors and rate limiter | ServiceNow, Planner, SDP, Freshservice, Salesforce, Dynamics | platform |
| Entra multi-tenant app registration (+ certificate) | Planner, Teams, Dynamics | RevPilot admin |
| Azure Bot resource | Teams | RevPilot admin |
| Vendor developer/sandbox accounts | each provider (see SANDBOX_AND_TEST_STRATEGY.md) | RevPilot business owner |
| Slack Marketplace listing | Slack thread reads at scale | RevPilot business owner |
| Salesforce External Client App distribution model | Salesforce | confirm with Salesforce |
| Customer admin actions (custom correlation fields, webhook rules, app installs) | ServiceNow, SDP, Freshservice, Dynamics, Teams | customer |

## 5. Effort indications [A]
Relative sizes only, assuming the Replit framework exists: S = Slack, HubSpot, Asana; M = ServiceNow, Planner, Freshservice, SDP, Salesforce; L = Teams (bot lifecycle), Dynamics (admin setup + webhooks).
