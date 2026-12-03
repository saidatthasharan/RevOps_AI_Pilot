# RevPilot connector expansion — research and specifications

**Status: research and specifications only. No provider in this folder is connected, implemented or live.**
**Research date:** 2026-12-03. **Authority:** official vendor documentation only; every spec lists source URLs and access dates.

This folder is the Claude Code workstream described in [`CLAUDE_CODE_ASSIGNMENT.md`](CLAUDE_CODE_ASSIGNMENT.md). It runs in parallel with Replit, which owns the connector framework and the first slices (**Jira Service Management** and **ClickUp**). Nothing here duplicates or changes that work, the application code, database schemas, Terraform or existing PRs.

## Labels used in every document

| Label | Meaning |
|---|---|
| [F] | Fact taken from the cited official source |
| [R] | Recommendation by this research |
| [A] | Assumption — must be verified before implementation |
| [NC] | Not confirmed in official documentation; the spec gives the question to ask the vendor |

## Documents

| Document | Purpose |
|---|---|
| [CANONICAL_CONNECTOR_CONTRACT.md](CANONICAL_CONNECTOR_CONTRACT.md) | The 13 lifecycle operations, capability manifest, idempotency, events and security rules every adapter must meet |
| [CONNECTOR_COMPARISON.md](CONNECTOR_COMPARISON.md) | Side-by-side matrix of auth, operations, events, limits and sandboxes |
| [IMPLEMENTATION_SEQUENCE.md](IMPLEMENTATION_SEQUENCE.md) | Scored criteria, challenges to the provisional order, recommended order and dependencies |
| [SANDBOX_AND_TEST_STRATEGY.md](SANDBOX_AND_TEST_STRATEGY.md) | How to obtain each sandbox, what to simulate locally, and the no-production rule |

### Provider specifications (each follows the same 15-point template)

| Stage | Provider | Spec | Status |
|---|---|---|---|
| (a) Tickets | ServiceNow | [SERVICENOW.md](SERVICENOW.md) | Researched – not connected |
| (a) Tickets | ManageEngine ServiceDesk Plus Cloud | [MANAGEENGINE_SERVICEDESK_PLUS.md](MANAGEENGINE_SERVICEDESK_PLUS.md) | Researched – not connected |
| (a) Tickets | Freshservice | [FRESHSERVICE.md](FRESHSERVICE.md) | Researched – not connected |
| (b) Work | Asana | [ASANA.md](ASANA.md) | Researched – not connected |
| (b) Work | Microsoft Planner | [MICROSOFT_PLANNER.md](MICROSOFT_PLANNER.md) | Researched – not connected |
| (b) Collaboration | Microsoft Teams | [MICROSOFT_TEAMS.md](MICROSOFT_TEAMS.md) | Researched – not connected |
| (b) Collaboration | Slack | [SLACK.md](SLACK.md) | Researched – not connected |
| (c) CRM | Salesforce | [SALESFORCE.md](SALESFORCE.md) | Researched – not connected |
| (c) CRM | HubSpot | [HUBSPOT.md](HUBSPOT.md) | Researched – not connected |
| (c) CRM | Dynamics 365 Sales | [DYNAMICS_365.md](DYNAMICS_365.md) | Researched – not connected |

The 15 points: editions; auth flow; scopes/roles/consent; tenant discovery; objects; create/read/update/assign/comment/transition; webhooks; polling; limits/pagination/retries/idempotency; sandbox; field mapping; read-back; revocation/rotation; licensing/regional restrictions; limitations and open questions.

## Later phase (requested, not yet researched in depth)
Deferred because they materially increase scope (allowed by the assignment): **Zendesk, Monday.com, Trello, Jira Software, Outlook, SharePoint, OneDrive, Confluence, Zoho CRM.** Network access to several of their documentation hosts is already allowed in the research environment, so they can be added in a follow-up PR using the same template.

## Unresolved providers

These names appear in the requirements but could not be identified with confidence. **They are not guessed.**

| Name as given | What is unknown | Information required to proceed |
|---|---|---|
| **Newton** | Several unrelated products use this name (e.g. HR/recruiting software and other tools). Which product, vendor and category is meant is unknown. | Vendor's company name and website; product category (ITSM, HR, CRM, project?); the customer who uses it; which edition/plan; whether it is cloud or on-premises; a link to its API documentation if the customer has one. |
| **Teamsboard** | No vendor or public API for a product with this exact name was identified. It may be a misspelling (e.g. of Microsoft Teams, a Teams-based board app, or another "team board" tool) or a niche/internal product. | Exact spelling; vendor and website; a screenshot or URL of the product; whether it is a Microsoft Teams app; whether an API exists and where it is documented. |

## Cross-cutting findings (summary)
- No provider in this wave documents a create-request idempotency key → RevPilot implements outbox + correlation marker + reconcile (contract §5).
- ITSM tools (ServiceNow, SDP, Freshservice) and Dynamics need **customer-admin configuration** for outbound events; polling is the Phase 1 default.
- Microsoft Planner has no change notifications in Graph v1.0 (delta is beta only).
- Microsoft Teams connector-based Incoming Webhooks were retired in May 2026; app-only posting needs a bot.
- Slack limits history reads for non-Marketplace commercial apps to 1 request/min.
- Salesforce restricts creation of new connected apps from Spring '26; External Client Apps are the path.
- The Power Apps Developer Plan's unmanaged environments are being deleted on 15 Jan 2027.
