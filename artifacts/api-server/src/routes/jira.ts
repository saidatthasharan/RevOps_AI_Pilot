import { Router, type IRouter, type Request, type Response } from "express";
import { getAuth } from "@clerk/express";
import {
  approveJiraActionRequest,
  buildJiraAuthorizationUrl,
  createJiraActionRequest,
  exchangeJiraAuthorizationCode,
  getJiraConnection,
  getJiraCallbackUri,
  JiraConnectorError,
  jiraOAuthStateCookieName,
  jiraScopes,
  jiraStateCookieValue,
  listJiraActionRequests,
  newJiraOAuthState,
  readJiraIssue,
  readJiraOAuthStateCookie,
  receiveJiraWebhook,
  revokeJiraConnection,
  retryRateLimitedJiraActionRequest,
  rotateJiraWebhookSecret,
  saveJiraOAuthGrant,
  validateJiraIssueInput,
  verifyJiraOAuthState,
} from "../revpilot/jira";
import { assertActiveTenantAdmin, resolveTenantPrincipal } from "../revpilot/tenant-auth";

const router: IRouter = Router();
const cookieOptions = () => ({
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
});

async function identity(req: Request) {
  return resolveTenantPrincipal(getAuth(req));
}

async function requireOrganizationAdmin(req: Request) {
  const current = await identity(req);
  if (current.role !== "admin") {
    throw new JiraConnectorError(403, "organization_admin_required", "Only an organization admin can connect Jira or approve live Jira writes.");
  }
  return current;
}

function requireSameOrigin(req: Request, res: Response, next: (error?: unknown) => void) {
  const origin = req.get("origin");
  if (!origin) { next(); return; }
  const host = req.get("x-forwarded-host")?.split(",")[0]?.trim() || req.get("host");
  try {
    if (new URL(origin).host !== host) {
      res.status(403).json({ error: "Cross-origin Jira request blocked." });
      return;
    }
  } catch {
    res.status(403).json({ error: "Invalid Jira request origin." });
    return;
  }
  next();
}

router.use((req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET" && req.path !== "/oauth/callback" && req.path !== "/webhook") requireSameOrigin(req, res, next);
  else next();
});

router.post("/oauth/start", async (req, res, next) => {
  try {
    const current = await requireOrganizationAdmin(req);
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body) ||
      Object.keys(req.body).some(key => key !== "scopeMode") ||
      !["read", "read_write"].includes(req.body.scopeMode)) {
      throw new JiraConnectorError(400, "invalid_scope_mode", "Choose read-only or read-and-write Jira access.");
    }
    const state = newJiraOAuthState(current.tenantId, current.userId, req.body.scopeMode);
    const signed = jiraStateCookieValue(state);
    const authorizationUrl = buildJiraAuthorizationUrl(state);
    res.cookie(jiraOAuthStateCookieName(), signed, { ...cookieOptions(), maxAge: 10 * 60 * 1000 });
    res.json({ authorizationUrl, requestedScopes: jiraScopes(state.scopeMode), expiresInSeconds: 600 });
  } catch (error) { next(error); }
});

router.get("/oauth/callback", async (req, res) => {
  const cookieName = jiraOAuthStateCookieName();
  const stateCookie = readJiraOAuthStateCookie(req.headers.cookie);
  res.clearCookie(cookieName, cookieOptions());
  try {
    if (typeof req.query.error === "string") {
      throw new JiraConnectorError(400, "jira_authorization_denied", "Jira authorization was cancelled or denied.");
    }
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const stateValue = typeof req.query.state === "string" ? req.query.state : "";
    if (!stateCookie || !code || !stateValue) {
      throw new JiraConnectorError(400, "invalid_oauth_callback", "Jira authorization could not be completed. Start the connection again.");
    }
    const state = verifyJiraOAuthState(stateCookie, stateValue);
    await assertActiveTenantAdmin(state.tenantId, state.userId);
    const token = await exchangeJiraAuthorizationCode(code);
    await saveJiraOAuthGrant({
      tenantId: state.tenantId,
      userId: state.userId,
      scopeMode: state.scopeMode,
      token,
    });
    res.redirect(303, "/integrations?jira=connected");
  } catch (error) {
    const result = error instanceof JiraConnectorError && error.code === "jira_authorization_denied" ? "denied" : "error";
    res.redirect(303, `/integrations?jira=${result}`);
  }
});

router.get("/connection", async (req, res, next) => {
  try {
    const current = await identity(req);
    res.json(await getJiraConnection(current.tenantId, current.userId));
  } catch (error) { next(error); }
});

router.post("/webhook-secret", async (req, res, next) => {
  try {
    const current = await requireOrganizationAdmin(req);
    res.status(201).json(await rotateJiraWebhookSecret(current.tenantId, current.userId));
  } catch (error) { next(error); }
});

router.post("/webhook", async (req, res, next) => {
  try {
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
    if (!rawBody) throw new JiraConnectorError(400, "jira_webhook_body_missing", "The exact signed webhook body is unavailable.");
    res.status(202).json(await receiveJiraWebhook(rawBody, req.get("x-hub-signature-256")));
  } catch (error) { next(error); }
});

router.delete("/connection", async (req, res, next) => {
  try {
    const current = await requireOrganizationAdmin(req);
    res.json(await revokeJiraConnection(current.tenantId, current.userId));
  } catch (error) { next(error); }
});

router.post("/actions", async (req, res, next) => {
  try {
    const current = await identity(req);
    const input = validateJiraIssueInput(req.body);
    res.status(201).json(await createJiraActionRequest(current.tenantId, current.userId, input));
  } catch (error) { next(error); }
});

router.get("/actions", async (req, res, next) => {
  try {
    const current = await identity(req);
    res.json({ actions: await listJiraActionRequests(current.tenantId, current.userId) });
  } catch (error) { next(error); }
});

router.post("/actions/:id/approve", async (req, res, next) => {
  try {
    const current = await requireOrganizationAdmin(req);
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body) ||
      Object.keys(req.body).some(key => key !== "payloadHash") ||
      typeof req.body.payloadHash !== "string" || !/^[a-f0-9]{64}$/.test(req.body.payloadHash)) {
      throw new JiraConnectorError(400, "invalid_approval", "The approved Jira action hash is required.");
    }
    const actionId = req.params.id;
    if (!/^[0-9a-f-]{36}$/i.test(actionId)) throw new JiraConnectorError(400, "invalid_action_id", "Jira action identifier is invalid.");
    res.json(await approveJiraActionRequest(current.tenantId, current.userId, actionId, req.body.payloadHash));
  } catch (error) { next(error); }
});

router.post("/actions/:id/retry", async (req, res, next) => {
  try {
    const current = await requireOrganizationAdmin(req);
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body) ||
      Object.keys(req.body).some(key => key !== "payloadHash") ||
      typeof req.body.payloadHash !== "string" || !/^[a-f0-9]{64}$/.test(req.body.payloadHash)) {
      throw new JiraConnectorError(400, "invalid_retry", "The original approved Jira action hash is required.");
    }
    const actionId = req.params.id;
    if (!/^[0-9a-f-]{36}$/i.test(actionId)) throw new JiraConnectorError(400, "invalid_action_id", "Jira action identifier is invalid.");
    res.json(await retryRateLimitedJiraActionRequest(current.tenantId, current.userId, actionId, req.body.payloadHash));
  } catch (error) { next(error); }
});

router.get("/issues/:issueKey", async (req, res, next) => {
  try {
    const current = await identity(req);
    if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(req.params.issueKey)) {
      throw new JiraConnectorError(400, "invalid_issue_key", "Jira issue key is invalid.");
    }
    res.json(await readJiraIssue(current.tenantId, current.userId, req.params.issueKey));
  } catch (error) { next(error); }
});

router.use((error: unknown, _req: Request, res: Response, _next: (error?: unknown) => void) => {
  if (error instanceof JiraConnectorError) {
    if (error.retryAfterMs !== undefined) {
      res.setHeader("Retry-After", String(Math.ceil(error.retryAfterMs / 1000)));
    }
    res.status(error.status).json({ error: error.message, code: error.code });
    return;
  }
  res.status(500).json({ error: "The Jira operation failed safely. No credential was returned." });
});

export default router;
