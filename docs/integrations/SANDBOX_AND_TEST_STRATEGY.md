# Sandbox and test strategy for connectors

**Status:** plan only. No accounts have been created; no tests have been run against any provider.
**Research date:** 2026-12-03.
**Labels:** [F] fact (source in the provider spec) · [R] recommendation · [A] assumption · [NC] not confirmed.

## 1. Rules (non-negotiable)
1. **Never use production accounts for automated tests** — not RevPilot's, not a customer's.
2. Test credentials live only in the Integration Sandbox environment's secret store, never in Git, CI logs or fixtures.
3. Every adapter refuses to run test fixtures unless the connection is flagged `environment = sandbox` (CANONICAL_CONNECTOR_CONTRACT.md §7).
4. A provider action may be described as working only after the 9-step definition of done (contract §8) passes against a vendor sandbox or the local simulator, with evidence stored.
5. Sandbox results are labelled `sandbox_simulation` or `write_tested`; never `live_verified`.

## 2. Per-provider sandbox plan

| Provider | How to obtain | Credentials / consent | Supported test operations | Data reset | Limits | Simulate locally |
|---|---|---|---|---|---|---|
| ServiceNow | [F] Personal Developer Instance (PDI) from developer.servicenow.com; reclaimed after 10 idle days (only direct login counts) | OAuth client in the PDI (`oauth_admin`), integration user with minimal roles | full Table API on incident/task | re-request or reset the PDI [A] | instance rate-limit rules set by the admin | rate-limit 429s, ACL-filtered results, business-rule field changes |
| ManageEngine SDP Cloud | [A] free trial portal [NC] | Zoho OAuth client (region-specific) | requests, notes | new trial [A] | [NC] | 4021/429, `input_data` encoding, regional domains |
| Freshservice | [NC] trial/dev account | API key of a test agent or OAuth [NC] | tickets, notes | [NC] | plan limits (Starter 100/min) | plan 429s, 30-day list window |
| Asana | [F] Developer sandbox (Starter+ customers; up to 1 year; ~1 week to provision); fallback: free domain | OAuth app in the developer console | tasks, stories, webhooks | delete test projects | free 150/min; paid 1,500/min | webhook handshake/signature, at-most-once gaps |
| Microsoft Planner / Teams | [F] M365 Developer Program E5 sandbox (qualifying members only); otherwise a paid test tenant | Entra app; admin consent in the test tenant; Teams app sideloading | Planner tasks; bot messages and cards | instant sandbox has sample data [F]; delete test plans | Graph throttling; 1 msg/s per channel | ETag/412, 403 limit codes, bot callbacks (Bot Framework Emulator [A]) |
| Slack | [F] Developer Program sandbox (6 months, up to 2 active) | app installed in the sandbox workspace | post, update, interactivity | archive/re-provision | tiers; 1 msg/s per channel | signatures, 429, `app_rate_limited` |
| HubSpot | [F] developer test accounts (up to 10, free, 90-day Enterprise trial features) | OAuth app in the developer account | CRM objects, webhooks | delete test records / new test account | private app tiers | signature v3, 429 bursts |
| Salesforce | [A] free Developer Edition org | ECA in the org; integration user | sObjects, SOQL templates | delete test records | 15,000 calls/day; 5 long-running concurrent [F] | `REQUEST_LIMIT_EXCEEDED`, validation rules |
| Dynamics 365 | [F] 30-day trial (+30); developer plan deprecated; paid tenant sandbox env | application user + custom role | task/opportunity CRUD | sandbox reset/copy in PPAC [A] | 6,000 req / 5 min per user | 429 + `Retry-After`, plug-in transforms |

## 3. Test layers
1. **Contract tests (local, no network):** each adapter against recorded or hand-written fixtures derived from vendor documentation samples. Covers mapping, required fields, error parsing.
2. **Simulator tests (local):** a fake provider server per vendor that reproduces documented behaviour — 429 + `Retry-After`, ETag 412, signature verification, at-most-once webhook gaps, timeouts after a successful create (to test reconcile).
3. **Sandbox integration tests (Integration Sandbox env):** run on demand or nightly against vendor sandboxes; read-back verification; revocation test; tenant-isolation negative tests.
4. **No production tests.** `live_verified` is a separate, manual, approved process (product decision §6).

## 4. Accounts the business must obtain [R]
- ServiceNow PDI (free).
- Asana: confirm an Asana Starter+ subscription, then request the developer sandbox.
- Slack Developer Program membership (free).
- HubSpot developer account (free) → test accounts.
- Salesforce Developer Edition (free); ask Salesforce about ECA distribution for ISVs.
- Microsoft: qualify for the M365 Developer Program (Visual Studio subscription or Partner) **or** buy a small M365 E3/E5 test tenant; Azure subscription for the bot.
- Dynamics 365: paid test tenant or partner benefits with a sandbox environment.
- ManageEngine and Freshservice: trial portals, after vendor confirmation of API access during trial.
