# Connector comparison matrix

**Status:** research only. No provider is connected or live.
**Research date:** 2026-12-03. Each cell is backed by the provider spec in this folder (with source URLs). [NC] = not confirmed in official documentation read.

## 1. Auth and access

| Provider | Auth | Org-wide option | Least-privilege scopes (Phase 1) | Admin consent | Revocation API |
|---|---|---|---|---|---|
| ServiceNow | OAuth 2.0 (instance OAuth plugin) | integration user + client | roles on the integration user (no scopes) | instance admin creates OAuth client | `oauth_revoke_token.do` |
| ManageEngine SDP Cloud | Zoho OAuth (region-specific) | dedicated technician | `SDPOnDemand.requests.CREATE/READ/UPDATE`, `setup.READ` | user consent; SDP role bounds access | Zoho `/oauth/v2/revoke/token` |
| Freshservice | API key (Basic) or OAuth [NC registration] | dedicated agent | `freshservice.tickets.create/view/edit` | [NC] | [NC] |
| Asana | OAuth + PKCE | service user [NC] | `tasks:read/write`, `stories:write`, `webhooks:*`, … | user | `/-/oauth_revoke` |
| Planner | Entra OAuth | `Tasks.ReadWrite.All` (application) | delegated `Tasks.Read` / `Tasks.ReadWrite` | application: yes | Entra (admin) |
| Teams | Entra OAuth + Bot | bot (app installed per team) | delegated `ChannelMessage.Send`; RSC | app install / RSC | uninstall app |
| Slack | OAuth v2 bot token | bot | `chat:write` (+ `chat:write.public`) | workspace approval [A] | `auth.revoke` |
| HubSpot | OAuth | app install | `crm.objects.*.read` (+ optional write) | installer | [NC] |
| Salesforce | OAuth (External Client App) | client credentials (run-as user) | `api refresh_token` | org admin installs ECA | [NC] endpoint |
| Dynamics 365 | Entra OAuth | application user + security role | `<env>/.default` + custom role | admin | Entra / deactivate app user |

## 2. Operations

| Provider | Create | Read | Update | Assign | Comment | Transition |
|---|---|---|---|---|---|---|
| ServiceNow | ✔ Table API | ✔ | ✔ | ✔ `assigned_to` [A field] | ✔ `work_notes`/`comments` [A field] | ✔ `state` [A values] |
| ManageEngine | ✔ | ✔ | ✔ | ✔ technician | ✔ notes | ✔ status (closure rules) |
| Freshservice | ✔ | ✔ | ✔ | ✔ [A field] | ✔ notes/reply | ✔ status |
| Asana | ✔ | ✔ | ✔ | ✔ | ✔ stories | ◐ completed/sections |
| Planner | ✔ | ✔ | ✔ (If-Match) | ✔ | ✘ no v1.0 API | ◐ percentComplete |
| Teams | ✔ post | ✔ | ◐ | n/a | ✔ replies | n/a |
| Slack | ✔ post | ◐ (non-Marketplace limit) | ✔ own msgs [A] | n/a | ✔ thread | n/a |
| HubSpot | ✔ | ✔ | ✔ | ✔ owner | ✔ notes [A] | ✔ stage |
| Salesforce | ✔ | ✔ | ✔ | ✔ OwnerId | ◐ CaseComment/Chatter [A] | ✔ picklists |
| Dynamics 365 | ✔ | ✔ | ✔ (If-Match) | ✔ ownerid | ✔ annotation | ✔ statecode/statuscode |

✔ documented · ◐ partial or with conditions · ✘ not available · [A] assumption to verify.

## 3. Events, limits, sandbox

| Provider | Events | Signature | Polling filter | Documented rate limit | Idempotency key | Sandbox |
|---|---|---|---|---|---|---|
| ServiceNow | none built-in; customer outbound REST | shared secret | `sys_updated_on` | admin-configured rules/hour | ✘ | ✔ free PDI |
| ManageEngine | business-rule webhook [A] | [NC] | `last_updated_time` [A] | 429/4021, numbers [NC] | ✘ | [NC] trial |
| Freshservice | Workflow Automator webhook [A] | [NC] | `updated_since` | 100–500/min by plan | ✘ | [NC] |
| Asana | ✔ webhooks (at-most-once) | ✔ HMAC | `modified_at` [A] | 150 / 1,500 per min | ✘ | ✔ (Starter+) |
| Planner | ✘ (delta beta only) | n/a | ETag diff | not published | ✘ (ETags for updates) | ◐ gated |
| Teams | ✔ chatMessage subscriptions; bot activities | clientState / bot auth | n/a | 1 msg/s per channel | ✘ | ◐ gated |
| Slack | ✔ Events API | ✔ HMAC | n/a | tiers; 1 msg/s per channel | ✘ | ✔ free |
| HubSpot | ✔ webhooks | ✔ v3 HMAC | `hs_lastmodifieddate` [A] | 110/10 s (Marketplace) | ✘ | ✔ free test accounts |
| Salesforce | ✔ CDC (allocation-bound) | platform auth | `SystemModstamp` | 15k/day dev; edition-based | ◐ external-ID upsert | ✔ free Developer Edition |
| Dynamics 365 | ✔ admin-registered webhooks | key/header | change tracking / `modifiedon` | 6,000 / 5 min per user | ◐ alternate-key upsert | ◐ trial; dev plan deprecated |
