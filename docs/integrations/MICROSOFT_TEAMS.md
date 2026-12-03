# Microsoft Teams — connector specification

**Status:** research and specification only. **Not connected, not implemented, not live.**
**Research date:** 2026-12-03. **APIs:** Microsoft Graph v1.0, Bot Framework / Teams platform, Workflows (Power Automate).
**Labels:** [F] fact from cited official source · [R] recommendation · [A] assumption to verify · [NC] not confirmed.

**RevPilot use:** notifications and approvals (post a message or Adaptive Card to a channel or person), and optionally reading channel replies. Teams is **not** a system of record for tickets or tasks.

## Sources (official, accessed 2026-12-03)

| # | Source |
|---|---|
| S1 | Send chatMessage in a channel: https://learn.microsoft.com/en-us/graph/api/channel-post-messages?view=graph-rest-1.0 |
| S2 | Proactive messages (bots): https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/send-proactive-messages |
| S3 | Incoming webhooks / Workflows: https://learn.microsoft.com/en-us/microsoftteams/platform/webhooks-and-connectors/how-to/add-incoming-webhook |
| S4 | Resource-specific consent: https://learn.microsoft.com/en-us/microsoftteams/platform/graph-api/rsc/resource-specific-consent |
| S5 | Throttling limits (Teams section): https://learn.microsoft.com/en-us/graph/throttling-limits |
| S6 | Change notifications overview: https://learn.microsoft.com/en-us/graph/change-notifications-overview |
| S7 | Permissions reference: https://learn.microsoft.com/en-us/graph/permissions-reference |
| S8 | Microsoft 365 Developer Program FAQ: https://learn.microsoft.com/en-us/office/developer-program/microsoft-365-developer-program-faq |

## 1. Options for posting into Teams

| Option | Who it posts as | Admin effort | Notes |
|---|---|---|---|
| A. Graph `POST /teams/{id}/channels/{id}/messages`, **delegated** | the signed-in user | none (`ChannelMessage.Send` needs no admin consent) [F] (S1, S7) | Posts appear as that person. [R] Only for "send as me" |
| B. Graph, **application** | — | — | [F] The only application permission, `Teamwork.Migrate.All`, is **for migration only** (importing history) and may carry future fees (S1). **Not usable for notifications.** |
| C. **Teams bot** (Bot Framework, proactive messaging) | the RevPilot app | the app must be installed in the team or for the user [F] (S2) | Store `tenantId`, `conversationId` and `serviceUrl` per conversation (S2). Supports Adaptive Cards and approval buttons. **[R] Preferred** |
| D. **Workflows** (Power Automate) "post to channel when a webhook request is received" | the flow | a customer user creates the flow [F] (S3) | Office 365 connectors in Teams, including connector-based Incoming Webhooks, **were retired in May 2026** per S3. Flows are owned by a user (risk of orphaned flows); 28 KB message limit; throttled above 4 requests/s [F] (S3). [R] Fallback for customers who won't install a bot |

## 2. Authentication and OAuth flow
- [F] Graph: Entra ID OAuth 2.0 (delegated auth code + PKCE; or client credentials).
- [F] Bot: an Entra app registration plus an Azure Bot resource. The bot authenticates to the Bot Connector service with its app credentials (S2). [A] Bot registration needs an Azure subscription. Confirm the Azure Bot resource pricing tier (standard channels are documented as free [NC]).

## 3. Scopes, roles and consent
- [F] Delegated `ChannelMessage.Send`: no admin consent. `Group.ReadWrite.All` is supported only for backward compatibility (S1).
- [F] `Channel.ReadBasic.All` and `Team.ReadBasic.All`: the application versions need admin consent; the delegated versions don't (S7).
- [F] **Resource-specific consent (RSC):** an app can request permissions scoped to a single team. Team members can grant delegated RSC; only admins or team owners can grant application RSC (S4). [R] Use RSC (for example to read channel messages for approval replies) instead of tenant-wide `ChannelMessage.Read.All`.
- [F] `TeamsActivity.Send.*` RSC permissions are always consented (S4). [A] Usable for activity-feed notifications; check the exact permission name in S4 before use.

## 4. Tenant, organisation and workspace discovery
- [F] Teams the user belongs to: `GET /me/joinedTeams` [A path]; channels: `GET /teams/{id}/channels` with `Channel.ReadBasic.All` (S7).
- [F] For a bot, the conversation reference is captured when the app is installed (the `conversationUpdate` event) (S2).

## 5. Objects
Team, channel, chatMessage (and replies), chat (1:1 and group), Adaptive Card, conversation reference (bot).

## 6. Create, read, update, assign, comment, transition

| Action | Support |
|---|---|
| create (post) | Option A, C or D (§1) |
| read | Graph channel messages (delegated or RSC) |
| update | [A] Bot can update its own message (`updateActivity`); Graph `PATCH` on chatMessage [NC] for the app's own messages |
| reply/comment | Graph `POST .../messages/{id}/replies`; bot reply to a conversation |
| assign / transition | **unsupported** (not applicable) |

## 7. Webhooks and change notifications
- [F] Graph change notifications support `chatMessage` on `/teams/{id}/channels/{id}/messages`, **one subscription per app per channel**, plus channels and membership. Teams-wide limit: 10,000 subscriptions per organisation (S6).
- [F] Bots receive activities (messages, card actions) pushed by the Bot Framework (S2). [R] For approvals, use Adaptive Card actions delivered to the bot. This avoids needing a channel message subscription.

## 8. Polling
[R] Not needed for posting. For approvals, use bot callbacks; no polling.

## 9. Rate limits, pagination, retries and idempotency
- [F] Graph channel messages (S5):
  - GET: 200 rps per app; 20 rps per app per tenant; 1 rps per channel.
  - POST message or reply: 500 rps per app; 50 rps per app per tenant; **1 rps per channel**; 1 rps per user.
  - Sustained traffic is limited to about 83% of these.
- [F] Workflows webhook: throttled above 4 requests/s (S3).
- [NC] Idempotency key. [R] Store the posted message ID per RevPilot notification ID; before re-posting after a timeout, read recent channel messages for the notification marker [A].

## 10. Sandbox, developer and test accounts
- [F] Microsoft 365 Developer Program E5 sandbox, for qualifying members only (S8). See MICROSOFT_PLANNER.md §10.
- [A] Teams app sideloading must be allowed in the test tenant.
- **Simulate locally:** Bot Framework Emulator [A] for bot conversations; 429 on channel posts; card-action callbacks.

## 11. Field mapping
Notification → Adaptive Card: title, summary, link to the provider record, approve/reject actions (bot only). No ticket fields stored in Teams.

## 12. Read-back verification
- [R] Graph `GET` on the posted message ID (delegated), or the bot's send response (activity ID). Workflows give **no message ID back** [A]; mark Option D notifications as `unverified_delivery`.

## 13. Revocation and credential rotation
- [A] The admin uninstalls the app from the team or tenant; the bot then can't post (403). Delete stored conversation references. Graph delegated: delete refresh tokens.
- [R] Use a certificate credential for the bot app, rotated yearly.

## 14. Subscription, regional and licensing restrictions
- [F] `Teamwork.Migrate.All` is migration-only, with possible fees (S1).
- [A] Teams app installation can be blocked by tenant app policies; a Teams admin must allow the RevPilot app.
- [NC] GCC/sovereign clouds.

## 15. Known limitations and open questions
1. No app-only Graph permission for sending notifications; requires a bot or Workflows.
2. Connector-based Incoming Webhooks are retired (May 2026), so existing customer webhooks won't work.
3. 1 message per second per channel.
4. [NC] Azure Bot pricing and Teams app store review requirements for a multi-tenant bot.
