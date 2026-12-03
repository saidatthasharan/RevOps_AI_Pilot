# Slack — connector specification

**Status:** research and specification only. **Not connected, not implemented, not live.**
**Research date:** 2026-12-03. **API:** Slack Web API + Events API.
**Labels:** [F] fact from cited official source · [R] recommendation · [A] assumption to verify · [NC] not confirmed.

**RevPilot use:** notifications and approvals in channels or DMs; optionally reading thread replies. Slack is not a system of record for tickets or tasks.

## Sources (official, accessed 2026-12-03)

| # | Source |
|---|---|
| S1 | chat.postMessage: https://docs.slack.dev/reference/methods/chat.postMessage |
| S2 | Rate limits: https://docs.slack.dev/apis/web-api/rate-limits |
| S3 | conversations.history: https://docs.slack.dev/reference/methods/conversations.history |
| S4 | Verifying requests: https://docs.slack.dev/authentication/verifying-requests-from-slack |
| S5 | auth.revoke: https://docs.slack.dev/reference/methods/auth.revoke |
| S6 | Token rotation: https://docs.slack.dev/authentication/using-token-rotation |
| S7 | Developer sandboxes: https://docs.slack.dev/tools/developer-sandboxes |
| S8 | Rate-limit changes for non-Marketplace apps (changelog, 2025-05-29): https://docs.slack.dev/changelog/2025/05/29/rate-limit-changes-for-non-marketplace-apps/ |

## 1. Product, editions and hosting
- [F] Single SaaS API; workspaces and Enterprise Grid orgs.
- [F] **Distribution status matters.** Commercially distributed apps that are **not** Slack Marketplace apps are limited to **1 request/min** (max/default 15 objects) for `conversations.history` and `conversations.replies`. This applies to apps created after 29 May 2025, and to existing installs from 3 March 2026. Internal (customer-built) and Marketplace apps are not affected (S8).
- [R] Plan for **Slack Marketplace listing** before RevPilot reads thread replies at any volume. Until then, design approvals around interactive buttons (no history reads).

## 2. Authentication and OAuth flow
- [F] OAuth v2 install flow; bot token (`xoxb-`) per workspace.
- [F] Token rotation is optional. With it on, access tokens expire after 12 hours (43,200 s), use the `xoxe.` prefix, and are refreshed with a refresh token (S6). [R] Enable rotation.

## 3. Scopes, roles and consent
- [F] `chat:write` to post as the bot. `chat:write.public` to post in public channels the bot hasn't joined (S1).
- [R] Phase 1 bot scopes: `chat:write`, plus `channels:read` [A] for channel picking. Add `channels:history` / `groups:history` only if thread reading is needed (see §1 limit).
- [A] Workspace admins may require app approval before installation.

## 4. Tenant and workspace discovery
- [A] `team.id` and `enterprise.id` from the OAuth response. Channels: `conversations.list` [A].

## 5. Objects
Workspace, channel/conversation, message, thread, Block Kit message, interactive payload.

## 6. Operations

| Action | Method | Notes |
|---|---|---|
| post | `chat.postMessage` [F] (S1) | `text` up to 4,000 characters recommended; truncated beyond 40,000 [F] |
| update | `chat.update` [A] | bot's own messages |
| read thread | `conversations.replies` / `conversations.history` [F] (S3) | see §1 limit |
| approval | Block Kit buttons → interactivity request URL [A] | signed (§7) |
| assign / transition | **unsupported** (not applicable) | |

## 7. Events and interactivity
- [F] Every request from Slack carries `X-Slack-Signature` (`v0=` HMAC-SHA256 of `v0:<timestamp>:<body>` with the signing secret) and `X-Slack-Request-Timestamp`. Reject requests older than 5 minutes (S4).
- [F] Events API: up to 30,000 event deliveries per workspace per app per 60 minutes; beyond that an `app_rate_limited` event is sent (S2).

## 8. Polling
Not used.

## 9. Rate limits, pagination, retries and idempotency
- [F] Tiers per method, per workspace, per app (S2): Tier 1 1+/min, Tier 2 20+/min, Tier 3 50+/min, Tier 4 100+/min. 429 with `Retry-After`.
- [F] `chat.postMessage`: special limit of about 1 message per second per channel, with workspace-wide limits of several hundred per minute (S1, S2).
- [F] `conversations.history`: Tier 3, cursor pagination, `limit` under 1,000 (200 recommended) (S3), except the §1 non-Marketplace restriction.
- [NC] Idempotency key for `chat.postMessage`. [R] Store the returned `ts` per RevPilot notification; do not repost on timeout without checking.

## 10. Sandbox, developer and test accounts
- [F] **Slack Developer Program sandboxes:** an Enterprise org for testing. Up to 10 sandboxes provisioned per 30 days, 2 active at a time. Lifespan 6 months (basic sandboxes 1 month), extendable. Up to 5 workspaces each; 20 integrations per workspace, 60 per sandbox. Data retained 3 months after archiving. PIN login; email-domain restrictions apply (S7).
- [R] Use a Slack developer sandbox for all automated tests.
- **Simulate locally:** signature verification (including stale timestamps), 429 + `Retry-After`, `app_rate_limited`, token refresh.

## 11. Field mapping
Notification → Block Kit: header, summary, provider link, approve/reject buttons with an opaque action ID (never raw record data).

## 12. Read-back verification
[F] `chat.postMessage` returns `ok`, `channel` and `ts` (S1). [R] Store them; optional `conversations.history` read-back is limited for non-Marketplace apps (§1).

## 13. Revocation and credential rotation
- [F] `auth.revoke` revokes a token (S5).
- [A] The workspace admin can also remove the app. RevPilot should handle the `app_uninstalled` / `tokens_revoked` events [A] by disabling the connection.

## 14. Subscription, regional and licensing restrictions
- [F] The non-Marketplace history limit (§1).
- [NC] Slack data residency effects on the API. [A] Same API host.

## 15. Known limitations and open questions
1. Reading history or threads at scale needs Marketplace approval.
2. 1 message per second per channel.
3. [NC] Marketplace review timeline and requirements for RevPilot.
