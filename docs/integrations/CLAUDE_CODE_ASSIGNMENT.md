# Connector expansion research — branch assignment

Branch: `docs/connector-expansion-specs`  
Owner: Claude Code  
Scope: official-provider research and documentation only.

Replit currently owns the active application workspace and is implementing the platform/security foundation plus first connector vertical slices (Jira Service Management and ClickUp). Do not edit application code, package manifests, database schemas, Terraform, generated clients or existing routes.

Prepare implementation-ready, source-grounded connector specifications for the next integration wave:
1. ServiceNow ITSM
2. ManageEngine ServiceDesk Plus Cloud
3. Asana
4. Microsoft Planner via Microsoft Graph
5. Microsoft Teams via Microsoft Graph
6. Salesforce
7. HubSpot
8. Microsoft Dynamics 365 Sales

The deliverable must cite current official documentation URLs and distinguish confirmed API facts from recommendations or assumptions. Include product edition/cloud availability, authentication, OAuth scopes/roles, organisation/tenant consent, API resources and operations, webhooks/change notifications or polling, idempotency/retries/rate limits, sandbox/test options, provider-side permissions, field mapping, read-back verification, revocation, regional constraints and open questions.

Do not claim all provider features are available to every tenant or subscription tier. Do not infer API behaviour from marketing pages. Where a point is not documented, say "not confirmed" and provide the exact vendor documentation or support question needed.

Each connector must follow the common RevPilot connector contract described in the product decision, with system-of-record ownership retained by the source provider. Prioritise two-phase staged delivery: (a) ticket/request providers, (b) project/task/collaboration providers, (c) CRM providers.

Do not implement or connect providers in this task. Do not request or use credentials. Do not create fake live integrations. Do not modify the active Replit workspace.

Expected output:
- `docs/integrations/README.md`: connector research index and status legend.
- One detailed spec per provider.
- `docs/integrations/CONNECTOR_COMPARISON.md`: cross-provider capability matrix.
- `docs/integrations/IMPLEMENTATION_SEQUENCE.md`: dependencies, risk, complexity and recommended sequence.
- PR to `main` from this branch, with citations/URLs and an explicit known-limitations section.
