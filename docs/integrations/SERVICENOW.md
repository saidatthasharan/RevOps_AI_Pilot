# ServiceNow (ITSM) — connector specification

**Status:** research and specification only. **Not connected, not implemented, not live.**
**Research date:** 2026-12-03. Docs release read: **Brazil** (ServiceNow marks it `latest`; API Reference map last published 2026-11-19). Topics cited show "Updated September 10, 2026".
**Labels:**
- **[F]** fact from the cited official source;
- **[R]** recommendation;
- **[A]** assumption that must be verified on a Personal Developer Instance (PDI);
- **[NC]** not confirmed by official documentation (an exact question is listed).

## Sources (official, accessed 2026-12-03)

| # | Source |
|---|---|
| S1 | Table API: https://www.servicenow.com/docs/r/api-reference/rest-apis/c_TableAPI.html |
| S2 | Enable OAuth with inbound REST: https://www.servicenow.com/docs/r/api-reference/rest-api-explorer/t_EnableOAuthWithREST.html |
| S3 | REST OAuth example: https://www.servicenow.com/docs/r/api-reference/rest-api-explorer/r_RESTOAuthExample.html |
| S4 | OAuth inbound (grant types, roles): https://www.servicenow.com/docs/r/platform-security/authentication/oauth-inbound.html |
| S5 | Client credentials grant: https://www.servicenow.com/docs/r/platform-security/authentication/client-credential-grant.html |
| S6 | Create an endpoint for clients to access the instance: https://www.servicenow.com/docs/r/platform-security/authentication/t_CreateEndpointforExternalClients.html |
| S7 | Revoke an OAuth token: https://www.servicenow.com/docs/r/platform-security/authentication/t_RevokeOAuthToken.html |
| S8 | Inbound REST API rate limiting: https://www.servicenow.com/docs/r/api-reference/rest-api-explorer/inbound-REST-API-rate-limiting.html |
| S9 | Attachment API: https://www.servicenow.com/docs/r/api-reference/rest-apis/c_AttachmentAPI.html |
| S10 | Activate a plugin on a PDI: https://www.servicenow.com/docs/r/platform-administration/activate-plugin-pdi.html |
| S11 | ServiceNow Support KB3140725, *Understanding PDI Reclamation* (support article, found via search; not read in full): https://support.servicenow.com/kb?id=kb_article_view&sysparm_article=KB3140725 |

*Method note:* the ServiceNow docs site renders client-side. Topic text was read through the site's own content API (`/docs/api/khub/maps/<map>/topics/<id>/content`). The canonical page URLs are given above.

## 1. Product, editions and hosting
- [F] ServiceNow is a per-customer instance: `https://<instance>.service-now.com` (S3 example URL). Each RevPilot connection therefore targets one customer instance.
- [F] The Table API gives CRUD on "existing tables", and "the calling user must have sufficient roles to access the data in the table" (S1).
- [A] Target objects are the ITSM tables `incident` (incidents) and `sc_request`/`sc_req_item` (service catalog requests). Customers can rename, extend or restrict them. Confirm per instance through discovery (§4).
- [NC] Which ServiceNow subscription SKUs include REST API access for a non-interactive integration user. **Ask the customer's ServiceNow account team:** "Does an integration-only user calling the Table API require a fulfiller or ITIL licence under our subscription?"

## 2. Authentication and OAuth flow
- [F] Inbound OAuth requires the OAuth 2.0 plugin (`com.snc.platform.security.oauth.is.active`) to be active. Configuring it needs `admin` (S2). Managing OAuth integrations needs one of `oauth_admin`, `mi_admin` or `admin` (S4).
- [F] Supported inbound grant types:
  - authorization code (confidential clients, or public clients with PKCE);
  - client credentials;
  - third-party ID token;
  - JWT bearer;
  - resource owner password;
  - implicit (legacy) (S4).
- [F] The admin creates the client in *System OAuth > Application Registry > Create an OAuth API endpoint for external clients*. This yields a `client_id` and `client_secret` (S6).
- [F] The token endpoint is `https://<instance>.service-now.com/oauth_token.do`. The sample response includes `access_token`, `refresh_token`, `expires_in: 1799` and `scope: "useraccount"` (S3). The 1799 s value is an example; lifespans are configured per OAuth application [A].
- **[R] Recommended model, two options:**
  1. **Org-wide connection:** client credentials grant (S5) bound to a dedicated integration user that holds only the roles and ACLs needed. This suits background sync and policy-routed ticket creation. [NC] How the client-credentials grant maps to a user identity and roles in the Brazil UI: verify in the "Configure an OAuth Client credential grant" topic and on a PDI before implementation.
  2. **Personal connection:** authorization code + PKCE, so that actions run with the end user's own ACLs. Use this when tickets must show the real caller as the actor.
- [R] Never use the resource owner password grant: it puts user passwords in RevPilot.

## 3. Scopes, roles and consent
- [F] OAuth scopes in ServiceNow restrict a token to specific REST APIs (S4 overview). [NC] The exact scope names for restricting a token to Table API access only: confirm in the "OAuth scopes" / "REST API auth scope" topics on a PDI.
- [F] Rate-limit examples reference the `itil` role for incident access (S8 example). [A] The integration user needs `itil` (or a narrower custom role plus table ACLs) for `incident` create/read/update. Catalog requests may require additional roles.
- [R] Ask the customer admin to create a custom role (`x_revpilot_integration`) with ACLs limited to the agreed tables and fields, rather than granting `itil` broadly.
- [F] Admin consent is effectively the admin creating the Application Registry entry (S6). There is no end-user consent screen for client credentials.

## 4. Tenant, organisation and workspace discovery
- [F] One instance per customer; the base URL comes from the admin during connect.
- [F] Tables can be listed in *System Definition > Tables* (S1). [A] Programmatic discovery: `GET /api/now/table/sys_db_object?sysparm_query=name=incident` and `GET /api/now/table/sys_dictionary?sysparm_query=name=incident^mandatory=true` to find mandatory fields. Requires read ACLs on these system tables; many customers won't grant them. Fall back to admin-entered mappings.
- [A] Destinations: assignment groups (`sys_user_group`), categories and request catalog items. Discover them with Table API reads on those tables, if the role permits.

## 5. Objects and resources

| Operation | Endpoint [F] (S1) | Notes |
|---|---|---|
| List / query | `GET /api/now/table/{tableName}` | `sysparm_query` (encoded query, `ORDERBY`/`ORDERBYDESC`), `sysparm_fields`, `sysparm_limit`, `sysparm_offset`, `sysparm_display_value`, `sysparm_exclude_reference_link` |
| Read one | `GET /api/now/table/{tableName}/{sys_id}` | read-back verification |
| Create | `POST /api/now/table/{tableName}` | supports `sysparm_input_display_value`; header `X-no-response-body` exists |
| Update | `PATCH /api/now/table/{tableName}/{sys_id}` (also `PUT`) | |
| Delete | `DELETE /api/now/table/{tableName}/{sys_id}` | **not exposed** by RevPilot |
| Versioned path | `/api/now/{api_version}/table/...` | [R] pin a version path once confirmed on PDI |
| Attachments | Attachment API (S9) | Phase 2 |

## 6. Create, read, update, assign, comment, transition

| RevPilot action | ServiceNow mechanism | Label |
|---|---|---|
| create | `POST /api/now/table/incident` with `short_description`, `description`, `caller_id`, `category`, `impact`, `urgency` | [F] endpoint; [A] field names are base-system defaults |
| read | `GET .../incident/{sys_id}` | [F] |
| update | `PATCH .../incident/{sys_id}` | [F] |
| assign | `PATCH` `assignment_group` / `assigned_to` (reference sys_ids) | [A] base fields |
| comment | `PATCH` journal field `comments` (customer-visible) or `work_notes` (internal) | [A] base fields; confirm on PDI that a journal write via Table API appends rather than replaces |
| transition | `PATCH state` (base incident states are integers) | [A] state values and allowed transitions are instance-configurable (business rules, UI policies). Discover them from `sys_choice`, and verify by reading back |

[R] Use `sysparm_input_display_value=false` and send sys_ids for reference fields, so that mapping is deterministic.

## 7. Webhooks and change notifications
- [NC] The base platform has **no generic, self-service outbound webhook subscription API** comparable to Graph or Asana.
- [A] Outbound notifications require the **customer admin** to build them:
  - a Business Rule (after insert/update on `incident`) calling an Outbound REST Message (`sn_ws.RESTMessageV2`); or
  - a Flow Designer flow with a REST step that posts to the RevPilot receiver.

  The docs index lists these features (*Business rules*, *Outbound REST authentication*); the configuration is customer-side.
- [R] Ship an optional, reviewed "RevPilot notification" update set for customers, posting only `{table, sys_id, sys_updated_on}` plus a per-connection shared secret header. RevPilot always re-reads the record.

## 8. Polling (default for Phase 1)
- [F] Order with `ORDERBY` in `sysparm_query`; paginate with `sysparm_offset`/`sysparm_limit`. A `Link` header gives next/prev (S1).
- [R] Query: `sys_updated_on>=<cursor-2min>^ORDERBYsys_updated_on`, restricted to records RevPilot created (correlation field) or to the admin-selected assignment groups. Interval 2–5 min, per connection.
- [F] `sysparm_limit` is applied **before** ACL evaluation, so a page can come back short or empty even when records exist (S1). Paginate until the `Link` header has no `next`; don't stop at the first empty page.

## 9. Rate limits, pagination, retries and idempotency
- [F] Rate limits are **customer-configured** rules (`sys_rate_limit_rules`), set per user, per role or for all users, in **requests per hour**. Counts are committed every 30 s, so enforcement can lag by up to 30 s (S8).
- [F] Response headers: `X-RateLimit-Limit`, `X-RateLimit-Reset`, `X-RateLimit-Rule`. On excess: **429** with `Retry-After` (S8).
- [R] Ask the customer to create a dedicated rate-limit rule for the integration user, so RevPilot neither starves nor is starved.
- [NC] Idempotency keys for `POST` are not documented in the Table API topic. **[R]** Use the contract §5 approach. Store `correlation_id` in a custom field `u_revpilot_correlation_id` (preferred, needs admin) or in `correlation_id`. [A] `correlation_id` exists on `task`-derived tables in the base system; verify on PDI.

## 10. Sandbox, developer and test accounts
- [F] A **Personal Developer Instance (PDI)** exists; plugins can be activated on it without purchase, though "some plugins aren't available for activation on PDIs" (S10).
- [F, support KB] PDIs are reclaimed after inactivity. The ServiceNow Support KB (S11, via search) states:
  - reclamation after **10 consecutive idle days**, or when the PDI is ≥90 days old and idle for 10 days;
  - only a **direct login to the instance** counts as activity (API traffic does not);
  - reclaimed data is permanently deleted.

  [R] Keep all test fixtures as code (an update set or scripted seed), never only in the PDI.
- [F] Customer sub-production instances ("sandbox"/"dev"/"test" clones) are customer-licensed; RevPilot can't obtain one.
- **Simulate locally:** a Table API simulator implementing `POST/GET/PATCH /api/now/table/incident` with encoded-query subset, `Link` pagination, 429 + `Retry-After`, ACL "short page" behaviour and journal fields.

## 11. Field mapping

| Canonical | ServiceNow (base, [A]) |
|---|---|
| title | `short_description` |
| description | `description` |
| requester | `caller_id` (sys_user sys_id) |
| priority | derived from `impact` + `urgency` (base priority lookup); [A] don't write `priority` directly |
| assignee / group | `assigned_to` / `assignment_group` |
| status | `state` (+ `close_code` and `close_notes` when resolving, [A] often mandatory) |
| correlation | `u_revpilot_correlation_id` (custom) or `correlation_id` |
| key | `number` (display) + `sys_id` (identity) |

Mandatory fields are instance-specific: discover them (§4) or have the admin declare them.

## 12. Read-back verification
`GET /api/now/table/incident/{sys_id}?sysparm_fields=<mapped fields>,sys_updated_on,number`. Compare against the request. Business rules may legitimately change values (e.g. auto-assignment); record those diffs as `provider_transformed`, not failures.

## 13. Revocation and credential rotation
- [F] `oauth_revoke_token.do?token=<access or refresh token>` marks the token expired. It needs no authentication, and configuring it needs `oauth_admin` (S7).
- [R] On disconnect:
  1. revoke the refresh token;
  2. delete stored tokens;
  3. ask the admin to deactivate the Application Registry entry;
  4. stop polling.
- [R] Rotate the client secret by creating a new secret in the registry, then swapping it in the vault.

## 14. Subscription, regional and licensing restrictions
- [F] Data residency is the customer's instance location; RevPilot just calls the instance URL.
- [NC] Licensing of integration users (see §1).
- [A] Some customers restrict inbound REST by IP allow-list. RevPilot must publish stable egress IPs (the AWS NAT IP from the infrastructure package).

## 15. Known limitations and open questions
1. [NC] Exact OAuth scope configuration to restrict a token to the Table API only.
2. [NC] How a client-credentials token's user context and roles are assigned (Brazil UI).
3. [NC] Licence requirements for the integration user.
4. [A] Base field names and state values: validate on a PDI.
5. No vendor-provided webhook subscription; events need customer-side configuration.
6. `sysparm_limit` is applied before ACLs, so short pages are expected.
