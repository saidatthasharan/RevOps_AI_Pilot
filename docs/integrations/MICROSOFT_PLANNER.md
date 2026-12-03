# Microsoft Planner (via Microsoft Graph) — connector specification

**Status:** research and specification only. **Not connected, not implemented, not live.**
**Research date:** 2026-12-03. **API:** Microsoft Graph **v1.0** (beta only where stated).
**Labels:** [F] fact from cited official source · [R] recommendation · [A] assumption to verify · [NC] not confirmed.

> "Project Planner" in the product requirements is treated as Microsoft Planner **provisionally** (product decision §5). This spec covers basic Planner only. See §1 for premium plans.

## Sources (official, accessed 2026-12-03)

| # | Source |
|---|---|
| S1 | Planner overview: https://learn.microsoft.com/en-us/graph/api/resources/planner-overview?view=graph-rest-1.0 |
| S2 | Create plannerTask: https://learn.microsoft.com/en-us/graph/api/planner-post-tasks?view=graph-rest-1.0 |
| S3 | Update plannerTask: https://learn.microsoft.com/en-us/graph/api/plannertask-update?view=graph-rest-1.0 |
| S4 | plannerTask resource: https://learn.microsoft.com/en-us/graph/api/resources/plannertask?view=graph-rest-1.0 |
| S5 | List plans in a group: https://learn.microsoft.com/en-us/graph/api/plannergroup-list-plans?view=graph-rest-1.0 |
| S6 | List tasks in a plan: https://learn.microsoft.com/en-us/graph/api/plannerplan-list-tasks?view=graph-rest-1.0 |
| S7 | plannerTask delta (**beta**): https://learn.microsoft.com/en-us/graph/api/plannertask-delta?view=graph-rest-beta |
| S8 | Change notifications overview (supported resources): https://learn.microsoft.com/en-us/graph/change-notifications-overview |
| S9 | Throttling limits: https://learn.microsoft.com/en-us/graph/throttling-limits |
| S10 | Permissions reference: https://learn.microsoft.com/en-us/graph/permissions-reference |
| S11 | Microsoft 365 Developer Program FAQ: https://learn.microsoft.com/en-us/office/developer-program/microsoft-365-developer-program-faq |

## 1. Product, editions and hosting
- [F] "Premium plans and tasks aren't available on the Planner API in Microsoft Graph. Only basic plans may be accessed using this API" (S1).
- [F] Plans are always contained by a resource (most commonly a Microsoft 365 group). The container decides authorisation and lifecycle: deleting the group deletes its plans (S1).
- [F] "For Project tasks that are replicated to Planner, only the `percentComplete` property can be updated" (S3).
- [NC] Planner in sovereign clouds (GCC High, DoD, China). [R] Commercial cloud only in Phase 1.

## 2. Authentication and OAuth flow
- [F] Microsoft identity platform (Entra ID) OAuth 2.0, using a multi-tenant app registration.
- **[R]** Two connection types:
  1. **Personal or delegated:** authorization code + PKCE, scopes `Tasks.ReadWrite offline_access`. The user can only touch plans in groups they belong to (S1).
  2. **Org-wide or application:** client credentials with `Tasks.ReadWrite.All` (S2). **Admin consent required** (S10).

  This is a powerful permission: read/write on all users' tasks and task lists in the organisation. [R] Offer it only when the tenant admin explicitly chooses org-wide routing. Document the blast radius to them.

## 3. Scopes, roles and consent (least privilege marked in Microsoft docs)

| Operation | Delegated (work/school) | Application | Admin consent |
|---|---|---|---|
| Create task (S2) | `Tasks.ReadWrite` (higher: `Group.ReadWrite.All`) | `Tasks.ReadWrite.All` | delegated: **No**; application: **Yes** (S10) |
| Update task (S3) | `Tasks.ReadWrite` | `Tasks.ReadWrite.All` | as above |
| List plans in group (S5) | `Tasks.Read` (higher: `Group.Read.All`, `Group.ReadWrite.All`, `Tasks.ReadWrite`) | `Tasks.Read.All`, `Tasks.ReadWrite.All` | `Tasks.Read.All` application: **Yes** (S10) |
| List tasks in plan (S6) | `Tasks.Read` | `Tasks.Read.All` | as above |

[R] Request `Tasks.Read` first for discovery, and step up to `Tasks.ReadWrite` only when the tenant enables write actions.

## 4. Tenant, organisation and workspace discovery
- [F] `GET /groups/{group-id}/planner/plans` (S5). [A] Find candidate groups with `GET /me/memberOf` (delegated) or admin selection. Group enumeration needs `GroupMember.Read.All` or `Group.Read.All`; verify against least privilege before adding.
- [A] Buckets: `GET /planner/plans/{plan-id}/buckets`. Details: `GET /planner/plans/{plan-id}/details`.
- [F] The user creating a plan must be a member of the containing group (S1). RevPilot does not create plans in Phase 1.

## 5. Objects and resources
`plannerPlan`, `plannerBucket`, `plannerTask`, `plannerTaskDetails` (description, checklist, references), `plannerAssignments`.

## 6. Create, read, update, assign, comment, transition

| Action | API [F] | Notes |
|---|---|---|
| create | `POST /planner/tasks` with `planId` (required, must be an existing plan), `bucketId`, `title`, `assignments`, `dueDateTime`, `priority` | S2 |
| read | `GET /planner/tasks/{id}` (+ `/details` for description) | |
| update | `PATCH /planner/tasks/{id}` with **`If-Match: <etag>` (required)** | S3 |
| assign | `PATCH` `assignments` (map of user IDs → `plannerAssignment`) | S4 |
| transition | `percentComplete` (0 / 50 / 100 represent not started / in progress / complete [A], conventional Planner UI semantics) | S4: `completedDateTime` is set when `percentComplete` is 100 |
| comment | **[NC]** No v1.0 comment API on `plannerTask`. `conversationThreadId` links to a group conversation thread (S4). [R] Comments are unsupported in Phase 1; declare `comment: unsupported` |
| priority | integer 0–10: 0–1 urgent, 2–4 important, 5–7 medium, 8–10 low | S4 |

- [F] Common errors to handle: 400, 403, 404, 409, 412 (S3).
- [F] 403 is also returned when a Planner service limit is exceeded. The error `code` names the limit, e.g. maximum tasks in a plan, maximum incomplete tasks in a plan, or maximum tasks assigned to a user (S1).

## 7. Webhooks and change notifications
- [F] Planner resources are **not** in the Graph change-notifications supported-resource list. `todoTask` is (that is Microsoft To Do, not Planner) (S8).
- [F] `GET /planner/tasks/delta` exists only in **beta**. Microsoft states that beta APIs are "not supported" for production use (S7).
- [R] **Polling** in Phase 1 (§8). Re-evaluate delta when it reaches v1.0.

## 8. Polling
- [R] For each tracked plan, `GET /planner/plans/{plan-id}/tasks` (S6). Compare each task's `@odata.etag` with the stored ETag. On a difference, re-read the task.
- [F] ETags of the same resource order by ordinal string comparison; ETags of different resources are not comparable (S1).
- [R] Interval of 5 min per plan by default. Only plans that contain RevPilot-tracked tasks.

## 9. Rate limits, pagination, retries and idempotency
- [F] "Service limits for Planner aren't available" on the Graph throttling page (S9). Global Graph throttling still applies. [R] Honour `Retry-After` on 429 and 503.
- [F] Every POST, PATCH and DELETE needs `If-Match` with the last known ETag. 412 means the ETag is stale: re-read and retry (S1).
- [A] Paging: `@odata.nextLink`.
- [NC] No idempotency key for `POST /planner/tasks`. [R] Contract §5. Correlation marker: a `plannerExternalReference` (task details `references`) whose URL is the RevPilot deep link. [A] Supported field; verify that it is searchable by listing.

## 10. Sandbox, developer and test accounts
- [F] **Microsoft 365 Developer Program:** a free E5 developer subscription (25 licences; an "instant sandbox" with Teams, SharePoint, Outlook, 24 test users plus 1 admin and sample data) **for qualifying members only** (S11):
  - Visual Studio Professional or Enterprise subscribers;
  - ISV Success or eligible Microsoft AI Cloud Partner Program tiers;
  - Premier or Unified Support customers (requested through their partner contact).
- [F] An existing enterprise subscription does not include or qualify for a developer sandbox (S11).
- [R] RevPilot needs one qualifying path, or a separate paid Microsoft 365 test tenant. **Never test in a customer or the company production tenant.**
- **Simulate locally:** ETag/If-Match/412 behaviour, the 403 limit-exceeded codes, polling diffs and 429 + `Retry-After`.

## 11. Field mapping

| Canonical | Planner |
|---|---|
| title | `title` |
| description | `plannerTaskDetails.description` (separate resource, own ETag) |
| assignees | `assignments` (Entra user object IDs) |
| due | `dueDateTime` |
| priority | `priority` 0–10 (p1→1, p2→3, p3→5, p4→9) [R] |
| status | `percentComplete` 0/50/100 [A] |
| destination | `planId`, `bucketId` |
| correlation | `details.references` entry with the RevPilot URL [R/A] |

## 12. Read-back verification
`GET /planner/tasks/{id}` plus `/details`, comparing title, assignments, due date, priority, `percentComplete` and `planId`/`bucketId`. Store the returned ETag for later updates.

## 13. Revocation and credential rotation
- [A] Delegated: the user removes consent in My Apps / account settings, or the admin removes the enterprise application in Entra. Application: the admin deletes the service principal or revokes admin consent. RevPilot deletes stored refresh tokens.
- [R] Use certificate credentials (not client secrets) for the app registration, rotated yearly, with overlapping certificates.

## 14. Subscription, regional and licensing restrictions
- [F] Basic plans only; premium Planner is inaccessible through Graph (S1).
- [F] Service limits apply per plan and per user (S1); exact numbers are documented in *Planner limits* (not read).
- [A] Users need a licence that includes Planner.

## 15. Known limitations and open questions
1. No change notifications; delta is beta only, so polling is required.
2. No v1.0 comment API.
3. `Tasks.ReadWrite.All` is tenant-wide; it needs an admin-consent conversation.
4. [NC] Sovereign cloud support.
5. Premium plans (Planner Premium / Project for the web) are out of reach through this API.
