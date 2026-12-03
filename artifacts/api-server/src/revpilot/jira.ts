import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { pool } from "@workspace/db";
import { hashAction } from "./controller";
import { verifyWebhookSignature } from "./integrations";

type PoolClient = {
  query<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<{ rows: T[]; rowCount: number | null }>;
};
type TenantScope = { tenantId: string; userId: string };
const READ_SCOPES = ["read:jira-work", "offline_access"] as const;
const WRITE_SCOPE = "write:jira-work";
const TOKEN_URL = "https://auth.atlassian.com/oauth/token";
const AUTHORIZE_URL = "https://auth.atlassian.com/authorize";
const ACCESSIBLE_RESOURCES_URL = "https://api.atlassian.com/oauth/token/accessible-resources";
const STATE_COOKIE = "revpilot_jira_oauth_state";
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const ACTION_TTL_MS = 24 * 60 * 60 * 1000;
const API_TIMEOUT_MS = 12_000;
const DESCRIPTION_MAX = 8_000;
const MAX_PROVIDER_RETRIES = 3;
const MAX_INLINE_RETRY_WAIT_MS = 5_000;

export type JiraScopeMode = "read" | "read_write";
export type JiraIssueOperation = "create" | "update";
export type JiraIssueInput = {
  operation: JiraIssueOperation;
  projectKey?: string;
  issueType?: string;
  issueKey?: string;
  summary: string;
  description: string;
};
export type JiraOAuthState = {
  nonce: string;
  tenantId: string;
  userId: string;
  scopeMode: JiraScopeMode;
  issuedAt: number;
};
export type JiraConnectionRow = {
  tenant_id: string;
  connector_id: string;
  access_token_ciphertext: string | null;
  refresh_token_ciphertext: string | null;
  token_expires_at: Date | string | null;
  scopes: string[];
  cloud_id: string;
  site_url: string;
  site_name: string;
  connected_by: string;
  webhook_secret_ciphertext?: string | null;
  health_status?: string;
  health_updated_at?: Date | string;
  last_successful_at?: Date | string | null;
  last_error?: string | null;
  revoked_at: Date | string | null;
  updated_at: Date | string;
};

export class JiraConnectorError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly providerStatus?: number,
    public readonly retryAfterMs?: number,
    public readonly attempts?: number,
  ) {
    super(message);
  }
}

async function beginTenantTransaction(client: PoolClient, scope: TenantScope, verifiedWebhook = false) {
  await client.query("BEGIN");
  await client.query(
    `SELECT set_config('app.tenant_id',$1,true), set_config('app.user_id',$2,true),
            set_config('app.webhook_verified',$3,true), set_config('app.webhook_route_lookup','false',true)`,
    [scope.tenantId, scope.userId, verifiedWebhook ? "true" : "false"],
  );
}

export function jiraScopes(mode: JiraScopeMode): string[] {
  return mode === "read_write" ? [...READ_SCOPES, WRITE_SCOPE] : [...READ_SCOPES];
}

function requiredEnv(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new JiraConnectorError(503, "jira_not_configured", `Jira connection is unavailable until ${name} is configured.`);
  return value;
}

function encryptionKey() {
  const encoded = requiredEnv("JIRA_TOKEN_ENCRYPTION_KEY");
  if (!/^[A-Za-z0-9+/]{43}=$/.test(encoded)) {
    throw new JiraConnectorError(503, "jira_not_configured", "Jira token encryption is not configured correctly.");
  }
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32 || key.toString("base64") !== encoded) {
    throw new JiraConnectorError(503, "jira_not_configured", "Jira token encryption is not configured correctly.");
  }
  return key;
}

export function encryptJiraToken(value: string, tenantId: string, purpose: "access" | "refresh" | "webhook", key = encryptionKey()) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(`revpilot:jira:${tenantId}:${purpose}`));
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return `v1.${iv.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}.${ciphertext.toString("base64url")}`;
}

export function decryptJiraToken(value: string, tenantId: string, purpose: "access" | "refresh" | "webhook", key = encryptionKey()) {
  const [version, ivText, tagText, cipherText, ...extra] = value.split(".");
  if (version !== "v1" || !ivText || !tagText || !cipherText || extra.length) {
    throw new JiraConnectorError(503, "jira_token_unavailable", "The stored Jira connection cannot be opened safely.");
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivText, "base64url"));
    decipher.setAAD(Buffer.from(`revpilot:jira:${tenantId}:${purpose}`));
    decipher.setAuthTag(Buffer.from(tagText, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(cipherText, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    throw new JiraConnectorError(503, "jira_token_unavailable", "The stored Jira connection cannot be opened safely.");
  }
}

function stateSecret() {
  const value = requiredEnv("JIRA_OAUTH_STATE_SECRET");
  if (value.length < 32) throw new JiraConnectorError(503, "jira_not_configured", "Jira OAuth state signing secret must be at least 32 characters.");
  return value;
}

function signStateBody(body: string) {
  return createHmac("sha256", stateSecret()).update(body).digest("base64url");
}

export function signJiraOAuthState(state: JiraOAuthState) {
  const body = Buffer.from(JSON.stringify(state)).toString("base64url");
  return `${body}.${signStateBody(body)}`;
}

export function verifyJiraOAuthState(signed: string, expectedNonce: string, now = Date.now()): JiraOAuthState {
  const [body, signature, ...extra] = signed.split(".");
  if (!body || !signature || extra.length) throw new JiraConnectorError(400, "invalid_oauth_state", "Jira authorization state is invalid or expired.");
  const expected = Buffer.from(signStateBody(body));
  const supplied = Buffer.from(signature);
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
    throw new JiraConnectorError(400, "invalid_oauth_state", "Jira authorization state is invalid or expired.");
  }
  let state: JiraOAuthState;
  try { state = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as JiraOAuthState; }
  catch { throw new JiraConnectorError(400, "invalid_oauth_state", "Jira authorization state is invalid or expired."); }
  if (
    state.nonce !== expectedNonce ||
    !state.tenantId ||
    !state.userId ||
    !Number.isSafeInteger(state.issuedAt) ||
    state.issuedAt > now ||
    now - state.issuedAt > OAUTH_STATE_TTL_MS ||
    !["read", "read_write"].includes(state.scopeMode)
  ) throw new JiraConnectorError(400, "invalid_oauth_state", "Jira authorization state is invalid or expired.");
  return state;
}

export function readJiraOAuthStateCookie(cookieHeader = "") {
  for (const part of cookieHeader.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === STATE_COOKIE) {
      try { return decodeURIComponent(rest.join("=")); } catch { return null; }
    }
  }
  return null;
}

export function jiraOAuthStateCookieName() {
  return STATE_COOKIE;
}

export function buildJiraAuthorizationUrl(state: JiraOAuthState) {
  const url = new URL(AUTHORIZE_URL);
  const redirectUri = configuredCallbackUri();
  requiredEnv("JIRA_CLIENT_SECRET");
  encryptionKey();
  stateSecret();
  url.search = new URLSearchParams({
    audience: "api.atlassian.com",
    client_id: requiredEnv("JIRA_CLIENT_ID"),
    scope: jiraScopes(state.scopeMode).join(" "),
    redirect_uri: redirectUri,
    state: state.nonce,
    response_type: "code",
    prompt: "consent",
  }).toString();
  return url.toString();
}

type Fetcher = typeof fetch;
type OAuthTokenResponse = { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string };
type AtlassianResource = { id: string; url: string; name: string; scopes?: string[] };

type ProviderAttempt = {
  attemptNumber: number;
  method: string;
  path: string;
  httpStatus: number | null;
  retryAfterMs: number | null;
  errorCode: string | null;
  startedAt: string;
  finishedAt: string;
};
type FetchJsonOptions = {
  onAttempt?: (attempt: ProviderAttempt) => Promise<void> | void;
  sleep?: (ms: number) => Promise<void>;
};

function parseRetryAfterMs(header: string | null, now = Date.now()) {
  if (!header) return null;
  const seconds = Number(header.trim());
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000);
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(0, date - now) : null;
}

function retryDelayMs(response: Response, attempt: number, now = Date.now()) {
  return parseRetryAfterMs(response.headers.get("retry-after"), now)
    ?? Math.min(2_000, 250 * (2 ** Math.max(0, attempt - 1)));
}

async function fetchJson<T>(
  url: string,
  init: RequestInit,
  fetcher: Fetcher = fetch,
  options: FetchJsonOptions = {},
): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  const path = new URL(url).pathname;
  const wait = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  for (let attempt = 1; attempt <= MAX_PROVIDER_RETRIES + 1; attempt++) {
    const startedAt = new Date().toISOString();
    let response: Response;
    try {
      response = await fetcher(url, { ...init, signal: init.signal ?? AbortSignal.timeout(API_TIMEOUT_MS) });
    } catch {
      await options.onAttempt?.({
        attemptNumber: attempt, method, path, httpStatus: null, retryAfterMs: null,
        errorCode: "jira_unreachable", startedAt, finishedAt: new Date().toISOString(),
      });
      throw new JiraConnectorError(502, "jira_unreachable", "Jira did not respond. No connection secret was returned.", undefined, undefined, attempt);
    }

    const headerDelay = parseRetryAfterMs(response.headers.get("retry-after"));
    const isRetryableStatus = response.status === 429 ||
      (method === "GET" && response.status >= 500 && response.status <= 599);
    const delay = isRetryableStatus ? retryDelayMs(response, attempt) : null;
    const canRetry = isRetryableStatus && attempt <= MAX_PROVIDER_RETRIES &&
      delay !== null && delay <= MAX_INLINE_RETRY_WAIT_MS;
    await options.onAttempt?.({
      attemptNumber: attempt, method, path, httpStatus: response.status,
      retryAfterMs: headerDelay, errorCode: response.ok ? null : response.status === 429 ? "jira_rate_limited" : "jira_request_failed",
      startedAt, finishedAt: new Date().toISOString(),
    });
    if (canRetry) {
      await wait(delay);
      continue;
    }

    if (!response.ok) {
      await response.text();
      const status = response.status === 401 || response.status === 403 ? 403 : 502;
      const code = response.status === 429 ? "jira_rate_limited" : "jira_request_failed";
      throw new JiraConnectorError(
        status,
        code,
        response.status === 429
          ? "Jira is rate limiting this organization. Wait before retrying the approved action."
          : "Jira rejected the request. Check the granted scopes and Jira project permissions.",
        response.status,
        delay ?? headerDelay ?? undefined,
        attempt,
      );
    }
    const text = await response.text();
    let data: unknown = null;
    if (text) {
      try { data = JSON.parse(text); }
      catch { throw new JiraConnectorError(502, "jira_invalid_response", "Jira returned an invalid response.", response.status, headerDelay ?? undefined, attempt); }
    }
    return data as T;
  }
  throw new JiraConnectorError(502, "jira_request_failed", "Jira request retry limit was reached.");
}

function configuredCallbackUri() {
  const uri = requiredEnv("JIRA_REDIRECT_URI");
  let parsed: URL;
  try { parsed = new URL(uri); }
  catch { throw new JiraConnectorError(503, "jira_not_configured", "Jira callback URL is not configured correctly."); }
  if (
    parsed.username ||
    parsed.password ||
    parsed.hash ||
    parsed.search ||
    parsed.pathname !== "/api/integrations/jira/oauth/callback" ||
    (parsed.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && parsed.protocol === "http:" && parsed.hostname === "localhost"))
  ) {
    throw new JiraConnectorError(503, "jira_not_configured", "Jira callback URL must use HTTPS and match the configured callback path.");
  }
  return uri;
}

async function tokenRequest(body: Record<string, string>, fetcher: Fetcher = fetch, options: FetchJsonOptions = {}) {
  const token = await fetchJson<OAuthTokenResponse>(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      ...body,
      client_id: requiredEnv("JIRA_CLIENT_ID"),
      client_secret: requiredEnv("JIRA_CLIENT_SECRET"),
    }),
  }, fetcher, options);
  if (!token.access_token || !token.refresh_token || !Number.isFinite(token.expires_in) || token.expires_in! <= 0) {
    throw new JiraConnectorError(502, "jira_token_exchange_failed", "Jira did not return a usable renewable authorization.");
  }
  return token;
}

export async function exchangeJiraAuthorizationCode(code: string, fetcher: Fetcher = fetch) {
  return tokenRequest({
    grant_type: "authorization_code",
    code,
    redirect_uri: configuredCallbackUri(),
  }, fetcher);
}

export async function refreshJiraToken(refreshToken: string, fetcher: Fetcher = fetch, options: FetchJsonOptions = {}) {
  return tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken }, fetcher, options);
}

export async function listAccessibleJiraSites(accessToken: string, fetcher: Fetcher = fetch) {
  const resources = await fetchJson<AtlassianResource[]>(ACCESSIBLE_RESOURCES_URL, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
  }, fetcher);
  if (!Array.isArray(resources) || resources.length === 0) {
    throw new JiraConnectorError(403, "jira_site_unavailable", "No Jira site was authorized for this connection.");
  }
  if (resources.length !== 1) {
    throw new JiraConnectorError(409, "jira_site_selection_required", "Authorize exactly one Jira site for this connection. Multiple sites are not selected automatically.");
  }
  const resource = resources.find(item => typeof item.id === "string" && typeof item.url === "string" && typeof item.name === "string");
  if (!resource) throw new JiraConnectorError(502, "jira_site_unavailable", "Jira did not return a usable site.");
  return resource;
}

export function connectionResponse(row: JiraConnectionRow | undefined) {
  if (!row) return {
    connected: false, revoked: false, siteName: null, siteUrl: null, accountName: null,
    scopes: [], updatedAt: null, health: "unknown", healthUpdatedAt: null,
    lastSuccessfulAt: null, lastError: null,
  };
  const revoked = Boolean(row.revoked_at);
  return {
    connected: !revoked && Boolean(row.access_token_ciphertext),
    revoked,
    siteName: row.site_name,
    siteUrl: row.site_url,
    connectedBy: "Organization admin",
    scopes: row.scopes,
    updatedAt: new Date(row.updated_at).toISOString(),
    health: revoked ? "revoked" : row.health_status ?? "unknown",
    healthUpdatedAt: row.health_updated_at ? new Date(row.health_updated_at).toISOString() : null,
    lastSuccessfulAt: row.last_successful_at ? new Date(row.last_successful_at).toISOString() : null,
    lastError: row.last_error ?? null,
  };
}

export async function saveJiraOAuthGrant(input: {
  tenantId: string;
  userId: string;
  scopeMode: JiraScopeMode;
  token: OAuthTokenResponse;
  fetcher?: Fetcher;
}) {
  if (!input.token.access_token || !input.token.refresh_token || !Number.isFinite(input.token.expires_in)) {
    throw new JiraConnectorError(502, "jira_token_exchange_failed", "Jira did not return a usable renewable authorization.");
  }
  const scopes = jiraScopes(input.scopeMode);
  if (input.token.scope) {
    const granted = new Set(input.token.scope.split(/\s+/));
    if (scopes.some(scope => !granted.has(scope))) {
      throw new JiraConnectorError(403, "jira_scope_missing", "Jira did not grant every requested permission.");
    }
  }
  const resource = await listAccessibleJiraSites(input.token.access_token, input.fetcher);
  let siteUrl: URL;
  try { siteUrl = new URL(resource.url); }
  catch { throw new JiraConnectorError(502, "jira_site_unavailable", "Jira returned an invalid site address."); }
  if (siteUrl.protocol !== "https:") {
    throw new JiraConnectorError(502, "jira_site_unavailable", "Jira returned an insecure site address.");
  }
  const requiredSiteScopes = scopes.filter(scope => scope !== "offline_access");
  if (resource.scopes && requiredSiteScopes.some(scope => !resource.scopes!.includes(scope))) {
    throw new JiraConnectorError(403, "jira_scope_missing", "The selected Jira site did not grant every requested permission.");
  }
  const access = encryptJiraToken(input.token.access_token, input.tenantId, "access");
  const refresh = encryptJiraToken(input.token.refresh_token, input.tenantId, "refresh");
  const expiresAt = new Date(Date.now() + input.token.expires_in! * 1000);
  const client = await pool.connect();
  try {
    await beginTenantTransaction(client, { tenantId: input.tenantId, userId: input.userId });
    await client.query(
      `INSERT INTO jira_oauth_connections
        (tenant_id,connector_id,access_token_ciphertext,refresh_token_ciphertext,token_expires_at,scopes,cloud_id,site_url,site_name,connected_by,revoked_at,updated_at)
       VALUES ($1,'jira',$2,$3,$4,$5,$6,$7,$8,$9,NULL,NOW())
       ON CONFLICT (tenant_id,connector_id) DO UPDATE SET
         access_token_ciphertext=EXCLUDED.access_token_ciphertext,
         refresh_token_ciphertext=EXCLUDED.refresh_token_ciphertext,
         token_expires_at=EXCLUDED.token_expires_at,
         scopes=EXCLUDED.scopes, cloud_id=EXCLUDED.cloud_id, site_url=EXCLUDED.site_url,
         site_name=EXCLUDED.site_name, connected_by=EXCLUDED.connected_by,
         health_status='unknown',health_updated_at=NOW(),last_successful_at=NULL,last_error=NULL,
         revoked_at=NULL, updated_at=NOW()`,
      [input.tenantId, access, refresh, expiresAt, JSON.stringify(scopes), resource.id, siteUrl.toString().replace(/\/+$/, ""), resource.name, input.userId],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}

async function getConnection(client: PoolClient, tenantId: string, lock = false) {
  const result = await client.query<JiraConnectionRow>(
    `SELECT * FROM jira_oauth_connections WHERE tenant_id=$1 AND connector_id='jira'${lock ? " FOR UPDATE" : ""}`,
    [tenantId],
  );
  return result.rows[0];
}

async function requireActiveConnection(client: PoolClient, tenantId: string, requiredScope: string) {
  const row = await getConnection(client, tenantId, true);
  if (!row || row.revoked_at || !row.access_token_ciphertext || !row.refresh_token_ciphertext) {
    throw new JiraConnectorError(409, "jira_not_connected", "Connect Jira for this organization before using live Jira actions.");
  }
  if (!row.scopes.includes(requiredScope)) {
    throw new JiraConnectorError(403, "jira_scope_missing", requiredScope === WRITE_SCOPE
      ? "This Jira connection is read-only. Reconnect and explicitly grant Jira write access before approval."
      : "This Jira connection does not include Jira read access.");
  }
  return row;
}

async function validAccessToken(
  client: PoolClient,
  tenantId: string,
  row: JiraConnectionRow,
  fetcher: Fetcher = fetch,
  options: FetchJsonOptions = {},
) {
  const expires = row.token_expires_at ? new Date(row.token_expires_at).getTime() : 0;
  if (expires > Date.now() + 60_000) {
    return decryptJiraToken(row.access_token_ciphertext!, tenantId, "access");
  }
  const refresh = decryptJiraToken(row.refresh_token_ciphertext!, tenantId, "refresh");
  const updated = await refreshJiraToken(refresh, fetcher, options);
  const accessCiphertext = encryptJiraToken(updated.access_token!, tenantId, "access");
  const refreshCiphertext = encryptJiraToken(updated.refresh_token!, tenantId, "refresh");
  const tokenExpiresAt = new Date(Date.now() + updated.expires_in! * 1000);
  await client.query(
    `UPDATE jira_oauth_connections SET access_token_ciphertext=$2,refresh_token_ciphertext=$3,token_expires_at=$4,updated_at=NOW()
     WHERE tenant_id=$1 AND connector_id='jira' AND revoked_at IS NULL`,
    [tenantId, accessCiphertext, refreshCiphertext, tokenExpiresAt],
  );
  row.access_token_ciphertext = accessCiphertext;
  row.refresh_token_ciphertext = refreshCiphertext;
  row.token_expires_at = tokenExpiresAt;
  return updated.access_token!;
}

function jiraApiUrl(cloudId: string, path: string) {
  return `https://api.atlassian.com/ex/jira/${encodeURIComponent(cloudId)}/rest/api/3${path}`;
}

async function jiraApi<T>(
  cloudId: string,
  accessToken: string,
  path: string,
  init: RequestInit = {},
  fetcher: Fetcher = fetch,
  options: FetchJsonOptions = {},
): Promise<T> {
  return fetchJson<T>(jiraApiUrl(cloudId, path), {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers ?? {}),
    },
  }, fetcher, options);
}

type JiraIssueFields = { summary?: string; description?: unknown; project?: { key?: string }; issuetype?: { name?: string } };
type JiraIssueResponse = { id: string; key: string; fields?: JiraIssueFields };
function descriptionText(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  const record = value as Record<string, unknown>;
  if (typeof record.text === "string") return record.text;
  return Array.isArray(record.content) ? record.content.map(descriptionText).join("") : "";
}
function descriptionDocument(text: string) {
  return { type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text }] }] };
}

export async function writeAndVerifyJiraIssue(input: {
  cloudId: string;
  accessToken: string;
  issue: JiraIssueInput;
  fetcher?: Fetcher;
  onAttempt?: FetchJsonOptions["onAttempt"];
  sleep?: FetchJsonOptions["sleep"];
}) {
  const fetcher = input.fetcher ?? fetch;
  const options = { onAttempt: input.onAttempt, sleep: input.sleep };
  let issueKey = input.issue.issueKey;
  if (input.issue.operation === "create") {
    const fields = {
      project: { key: input.issue.projectKey },
      summary: input.issue.summary,
      description: descriptionDocument(input.issue.description),
      issuetype: { name: input.issue.issueType },
    };
    const created = await jiraApi<JiraIssueResponse>(input.cloudId, input.accessToken, "/issue", {
      method: "POST", body: JSON.stringify({ fields }),
    }, fetcher, options);
    if (!created?.key) throw new JiraConnectorError(502, "jira_create_unverified", "Jira did not confirm the created issue.");
    issueKey = created.key;
  } else {
    if (!issueKey) throw new JiraConnectorError(400, "jira_issue_key_required", "Choose an existing Jira issue to update.");
    await jiraApi<unknown>(input.cloudId, input.accessToken, `/issue/${encodeURIComponent(issueKey)}`, {
      method: "PUT",
      body: JSON.stringify({ fields: { summary: input.issue.summary, description: descriptionDocument(input.issue.description) } }),
    }, fetcher, options);
  }
  const readBack = await jiraApi<JiraIssueResponse>(
    input.cloudId,
    input.accessToken,
    `/issue/${encodeURIComponent(issueKey!)}?fields=summary,description,project,issuetype`,
    {},
    fetcher,
    options,
  );
  const createTargetMismatch = input.issue.operation === "create" && (
    readBack.fields?.project?.key !== input.issue.projectKey ||
    readBack.fields?.issuetype?.name !== input.issue.issueType
  );
  if (
    readBack.key !== issueKey ||
    readBack.fields?.summary !== input.issue.summary ||
    descriptionText(readBack.fields?.description) !== input.issue.description ||
    createTargetMismatch
  ) {
    throw new JiraConnectorError(502, "jira_readback_mismatch", "Jira accepted the request but the saved issue did not match the approved content.");
  }
  return {
    issueKey: readBack.key,
    summary: readBack.fields.summary ?? input.issue.summary,
  };
}

function publicAction(row: Record<string, unknown>) {
  const payload = (row.payload ?? row.data) as JiraIssueInput;
  return {
    id: row.id,
    operation: payload.operation,
    issueKey: row.result && typeof row.result === "object" ? (row.result as Record<string, unknown>).issueKey ?? null : payload.issueKey ?? null,
    payload,
    payloadHash: row.payload_hash,
    status: row.status,
    createdAt: new Date(row.created_at as string | Date).toISOString(),
    expiresAt: new Date(row.expires_at as string | Date).toISOString(),
    approvedBy: row.approved_by ?? null,
    result: row.result ?? null,
    errorCode: row.error_code ?? null,
    lastError: row.last_error ?? null,
    correlationId: row.correlation_id ?? null,
    attempts: Number(row.attempts ?? 0),
    retryAfterAt: row.retry_after_at ? new Date(row.retry_after_at as string | Date).toISOString() : null,
    attemptHistory: Array.isArray(row.attempt_history) ? row.attempt_history : [],
  };
}

export async function createJiraActionRequest(tenantId: string, userId: string, issue: JiraIssueInput) {
  const normalized = {
    operation: issue.operation,
    ...(issue.projectKey ? { projectKey: issue.projectKey.toUpperCase() } : {}),
    ...(issue.issueType ? { issueType: issue.issueType.trim() } : {}),
    ...(issue.issueKey ? { issueKey: issue.issueKey.toUpperCase() } : {}),
    summary: issue.summary.trim(),
    description: issue.description.trim(),
  };
  const payloadHash = hashAction(normalized);
  const id = randomUUID();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ACTION_TTL_MS);
  const idempotencyKey = `jira:${randomUUID()}`;
  const correlationId = `jira-${randomUUID()}`;
  const client = await pool.connect();
  try {
    await beginTenantTransaction(client, { tenantId, userId });
    const inserted = await client.query(
      `INSERT INTO jira_action_requests
        (tenant_id,id,data,requested_by,payload_hash,status,expires_at,idempotency_key,correlation_id,attempts,last_error,retry_after_at,approved_by,result,error_code)
       VALUES ($1,$2,$3,$4,$5,'Pending approval',$6,$7,$8,0,NULL,NULL,NULL,NULL,NULL) RETURNING *`,
      [tenantId, id, JSON.stringify(normalized), userId, payloadHash, expiresAt, idempotencyKey, correlationId],
    );
    await client.query("COMMIT");
    return publicAction(inserted.rows[0]);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}

export async function listJiraActionRequests(tenantId: string, userId: string) {
  const client = await pool.connect();
  try {
    await beginTenantTransaction(client, { tenantId, userId });
    const result = await client.query(
      "SELECT id,data AS payload,payload_hash,status,created_at,expires_at,approved_by,result,error_code,last_error,correlation_id,attempts,retry_after_at FROM jira_action_requests WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 50",
      [tenantId],
    );
    const actionIds = result.rows.map(row => String(row.id));
    const attempts = actionIds.length
      ? await client.query(
        `SELECT action_id,attempt_number,status,http_status,retry_after_ms,error_code,started_at,finished_at,data
         FROM jira_action_attempts WHERE tenant_id=$1 AND action_id=ANY($2::text[]) ORDER BY attempt_number`,
        [tenantId, actionIds],
      )
      : { rows: [] };
    await client.query("COMMIT");
    return result.rows.map(row => publicAction({
      ...row,
      attempt_history: attempts.rows.filter(attempt => attempt.action_id === row.id).map(attempt => ({
        attemptNumber: attempt.attempt_number,
        status: attempt.status,
        httpStatus: attempt.http_status,
        retryAfterMs: attempt.retry_after_ms,
        errorCode: attempt.error_code,
        startedAt: new Date(attempt.started_at).toISOString(),
        finishedAt: new Date(attempt.finished_at).toISOString(),
        ...(attempt.data as Record<string, unknown>),
      })),
    }));
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}

export async function approveJiraActionRequest(
  tenantId: string,
  userId: string,
  actionId: string,
  payloadHash: string,
  fetcher: Fetcher = fetch,
  retryRateLimited = false,
) {
  const client = await pool.connect();
  let failure: JiraConnectorError | undefined;
  let response: ReturnType<typeof publicAction> | undefined;
  try {
    await beginTenantTransaction(client, { tenantId, userId });
    const actionResult = await client.query(
      "SELECT * FROM jira_action_requests WHERE tenant_id=$1 AND id=$2 FOR UPDATE",
      [tenantId, actionId],
    );
    const action = actionResult.rows[0] as Record<string, unknown> | undefined;
    if (!action) throw new JiraConnectorError(404, "jira_action_not_found", "Jira approval request was not found in this organization.");
    if (action.status === "Executed" && action.payload_hash === payloadHash) {
      await client.query("COMMIT");
      return publicAction(action);
    }
    const retryingRateLimit = retryRateLimited &&
      action.status === "Execution failed" &&
      action.error_code === "jira_rate_limited";
    if (action.status !== "Pending approval" && !retryingRateLimit) {
      throw new JiraConnectorError(409, "jira_action_not_pending", "This Jira action is no longer awaiting approval or eligible for a safe rate-limit retry.");
    }
    if (retryingRateLimit && action.retry_after_at && new Date(action.retry_after_at as string | Date).getTime() > Date.now()) {
      throw new JiraConnectorError(429, "jira_rate_limited", "Jira's retry window has not elapsed yet.");
    }
    const payload = action.data as JiraIssueInput;
    if (payloadHash !== action.payload_hash || hashAction(payload) !== action.payload_hash) {
      throw new JiraConnectorError(409, "jira_action_changed", "The Jira action changed after it was submitted for approval.");
    }
    if (new Date(action.expires_at as string | Date).getTime() <= Date.now()) {
      await client.query("UPDATE jira_action_requests SET status='Expired' WHERE tenant_id=$1 AND id=$2", [tenantId, actionId]);
      await client.query("COMMIT");
      throw new JiraConnectorError(409, "jira_action_expired", "This Jira approval expired. Submit a new request.");
    }
    const connection = await requireActiveConnection(client, tenantId, WRITE_SCOPE);
    if (!connection.scopes.includes(READ_SCOPES[0])) {
      throw new JiraConnectorError(403, "jira_scope_missing", "Jira read permission is also required to verify an approved write.");
    }
    let attemptCount = Number(action.attempts ?? 0);
    const recordAttempt: NonNullable<FetchJsonOptions["onAttempt"]> = async attempt => {
      attemptCount++;
      await client.query(
        `INSERT INTO jira_action_attempts
          (tenant_id,id,action_id,attempt_number,correlation_id,status,http_status,retry_after_ms,error_code,started_at,finished_at,data)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          tenantId, randomUUID(), actionId, attemptCount, action.correlation_id,
          attempt.httpStatus && attempt.httpStatus < 400 ? "Succeeded" : "Failed",
          attempt.httpStatus, attempt.retryAfterMs, attempt.errorCode,
          new Date(attempt.startedAt), new Date(attempt.finishedAt),
          JSON.stringify({ method: attempt.method, path: attempt.path }),
        ],
      );
      await client.query(
        "UPDATE jira_action_requests SET attempts=$3 WHERE tenant_id=$1 AND id=$2",
        [tenantId, actionId, attemptCount],
      );
    };
    try {
      const accessToken = await validAccessToken(client, tenantId, connection, fetcher, { onAttempt: recordAttempt });
      const result = await writeAndVerifyJiraIssue({
        cloudId: connection.cloud_id,
        accessToken,
        issue: payload,
        fetcher,
        onAttempt: recordAttempt,
      });
      const resultWithUrl = {
        ...result,
        issueUrl: `${connection.site_url.replace(/\/+$/, "")}/browse/${encodeURIComponent(result.issueKey)}`,
        verifiedAt: new Date().toISOString(),
      };
      const updated = await client.query(
        `UPDATE jira_action_requests SET status='Executed',approved_by=$3,result=$4,error_code=NULL,last_error=NULL,retry_after_at=NULL,attempts=$5
         WHERE tenant_id=$1 AND id=$2 RETURNING *`,
        [tenantId, actionId, userId, JSON.stringify(resultWithUrl), attemptCount],
      );
      await client.query(
        `UPDATE jira_oauth_connections SET health_status='healthy',health_updated_at=NOW(),last_successful_at=NOW(),last_error=NULL
         WHERE tenant_id=$1 AND connector_id='jira' AND revoked_at IS NULL`,
        [tenantId],
      );
      await client.query("COMMIT");
      response = publicAction(updated.rows[0]);
    } catch (error) {
      const safeError = error instanceof JiraConnectorError ? error : new JiraConnectorError(502, "jira_execution_failed", "Jira action could not be completed safely.");
      const retryAfterAt = safeError.code === "jira_rate_limited" && safeError.retryAfterMs !== undefined
        ? new Date(Date.now() + safeError.retryAfterMs)
        : null;
      await client.query(
        `UPDATE jira_action_requests SET status='Execution failed',approved_by=$3,error_code=$4,last_error=$5,retry_after_at=$6,attempts=$7
         WHERE tenant_id=$1 AND id=$2`,
        [tenantId, actionId, userId, safeError.code, safeError.message, retryAfterAt, attemptCount],
      );
      await client.query(
        `UPDATE jira_oauth_connections SET health_status='degraded',health_updated_at=NOW(),last_error=$2
         WHERE tenant_id=$1 AND connector_id='jira' AND revoked_at IS NULL`,
        [tenantId, safeError.message.slice(0, 500)],
      );
      await client.query("COMMIT");
      failure = safeError;
    }
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
  if (failure) throw failure;
  return response!;
}

export function retryRateLimitedJiraActionRequest(
  tenantId: string,
  userId: string,
  actionId: string,
  payloadHash: string,
  fetcher: Fetcher = fetch,
) {
  return approveJiraActionRequest(tenantId, userId, actionId, payloadHash, fetcher, true);
}

export async function readJiraIssue(tenantId: string, userId: string, issueKey: string, fetcher: Fetcher = fetch) {
  const client = await pool.connect();
  try {
    await beginTenantTransaction(client, { tenantId, userId });
    const connection = await requireActiveConnection(client, tenantId, READ_SCOPES[0]);
    const accessToken = await validAccessToken(client, tenantId, connection);
    const issue = await jiraApi<JiraIssueResponse>(
      connection.cloud_id,
      accessToken,
      `/issue/${encodeURIComponent(issueKey)}?fields=summary,description,project,issuetype`,
      {},
      fetcher,
    );
    await client.query("COMMIT");
    return {
      key: issue.key,
      summary: issue.fields?.summary ?? "",
      description: descriptionText(issue.fields?.description),
      projectKey: issue.fields?.project?.key ?? null,
      issueType: issue.fields?.issuetype?.name ?? null,
      issueUrl: `${connection.site_url.replace(/\/+$/, "")}/browse/${encodeURIComponent(issue.key)}`,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}

export async function revokeJiraConnection(tenantId: string, userId: string) {
  const client = await pool.connect();
  try {
    await beginTenantTransaction(client, { tenantId, userId });
    const result = await client.query(
      `UPDATE jira_oauth_connections SET access_token_ciphertext=NULL,refresh_token_ciphertext=NULL,
         token_expires_at=NULL,revoked_at=NOW(),updated_at=NOW()
       WHERE tenant_id=$1 AND connector_id='jira' AND revoked_at IS NULL RETURNING tenant_id`,
      [tenantId],
    );
    if (!result.rowCount) throw new JiraConnectorError(404, "jira_not_connected", "There is no active Jira connection to revoke.");
    await client.query("COMMIT");
    return { revoked: true };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}

export async function rotateJiraWebhookSecret(tenantId: string, userId: string) {
  const secret = randomBytes(32).toString("base64url");
  const client = await pool.connect();
  try {
    await beginTenantTransaction(client, { tenantId, userId });
    const connection = await requireActiveConnection(client, tenantId, READ_SCOPES[0]);
    const ciphertext = encryptJiraToken(secret, tenantId, "webhook");
    await client.query(
      `UPDATE jira_oauth_connections SET webhook_secret_ciphertext=$2
       WHERE tenant_id=$1 AND connector_id='jira' AND revoked_at IS NULL`,
      [tenantId, ciphertext],
    );
    await client.query("COMMIT");
    return {
      webhookUrl: "/api/integrations/jira/webhook",
      signingSecret: secret,
      signatureHeader: "X-Hub-Signature-256",
      signatureFormat: "sha256=<hex HMAC-SHA256 of the exact request body>",
      siteName: connection.site_name,
      notice: "Copy this secret into the Jira webhook configuration now. It is shown only once; rotating it invalidates the previous secret.",
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}

type JiraWebhookPayload = {
  cloudId?: unknown;
  eventId?: unknown;
  deliveryId?: unknown;
  webhookEvent?: unknown;
  eventType?: unknown;
  issue?: { self?: unknown; id?: unknown; key?: unknown };
};

function stringValue(value: unknown, maxLength = 255): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= maxLength ? value : null;
}

function issueSiteOrigin(payload: JiraWebhookPayload) {
  const issueSelf = stringValue(payload.issue?.self, 2048);
  if (!issueSelf) return null;
  try {
    const url = new URL(issueSelf);
    if (url.protocol !== "https:" || url.username || url.password || !url.pathname.includes("/rest/api/")) return null;
    return url.origin;
  } catch { return null; }
}

export async function receiveJiraWebhook(rawBody: Buffer, signatureHeader: string | undefined) {
  if (!rawBody.length || rawBody.length > 100_000) {
    throw new JiraConnectorError(413, "jira_webhook_body_invalid", "Webhook body is missing or too large.");
  }
  let payload: JiraWebhookPayload;
  try {
    const parsed = JSON.parse(rawBody.toString("utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid envelope");
    payload = parsed as JiraWebhookPayload;
  } catch {
    throw new JiraConnectorError(400, "jira_webhook_body_invalid", "Webhook body must be a JSON object.");
  }
  const cloudId = stringValue(payload.cloudId, 200);
  const siteOrigin = cloudId ? null : issueSiteOrigin(payload);
  if (!cloudId && !siteOrigin) {
    throw new JiraConnectorError(400, "jira_webhook_tenant_missing", "Webhook must identify its Jira site.");
  }
  const eventType = stringValue(payload.webhookEvent, 200) ?? stringValue(payload.eventType, 200);
  if (!eventType) throw new JiraConnectorError(400, "jira_webhook_event_missing", "Webhook event type is required.");
  const suppliedSignature = signatureHeader?.replace(/^sha256=/i, "") ?? "";
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `SELECT set_config('app.tenant_id','',true),set_config('app.user_id','jira-webhook',true),
              set_config('app.webhook_verified','false',true),set_config('app.webhook_route_lookup','true',true),
              set_config('app.webhook_cloud_id',$1,true),set_config('app.webhook_site_origin',$2,true)`,
      [cloudId ?? "", siteOrigin ?? ""],
    );
    const matches = await client.query<{
      tenant_id: string;
      cloud_id: string;
      site_url: string;
      webhook_secret_ciphertext: string | null;
    }>(
      `SELECT tenant_id,cloud_id,site_url,webhook_secret_ciphertext
       FROM jira_oauth_connections
       WHERE revoked_at IS NULL AND access_token_ciphertext IS NOT NULL
         AND (($1::text IS NOT NULL AND cloud_id=$1) OR ($2::text IS NOT NULL AND site_url=$2))`,
      [cloudId, siteOrigin],
    );
    const connection = matches.rows[0];
    const secretCiphertext = connection?.webhook_secret_ciphertext;
    if (matches.rows.length !== 1 || !connection || !secretCiphertext) {
      throw new JiraConnectorError(404, "jira_webhook_site_unavailable", "No uniquely configured Jira webhook destination matched this site.");
    }
    const secret = decryptJiraToken(secretCiphertext, connection.tenant_id, "webhook");
    if (!verifyWebhookSignature(rawBody, suppliedSignature, secret)) {
      throw new JiraConnectorError(401, "jira_webhook_signature_invalid", "Webhook signature is invalid.");
    }
    const eventId = stringValue(payload.eventId, 200) ??
      stringValue(payload.deliveryId, 200) ??
      createHashHex(rawBody);
    const bodyHash = createHashHex(rawBody);
    const correlationId = `jira-webhook-${randomUUID()}`;
    const issueKey = typeof payload.issue?.key === "string" && /^[A-Z][A-Z0-9_]*-\d+$/.test(payload.issue.key)
      ? payload.issue.key
      : null;
    await client.query(
      `SELECT set_config('app.tenant_id',$1,true),set_config('app.webhook_route_lookup','false',true),
              set_config('app.webhook_verified','true',true)`,
      [connection.tenant_id],
    );
    const inserted = await client.query(
      `INSERT INTO jira_webhook_deliveries
        (tenant_id,event_id,body_hash,correlation_id,event_type,status,received_at,data)
       VALUES ($1,$2,$3,$4,$5,'Received',NOW(),$6)
       ON CONFLICT (tenant_id,event_id) DO NOTHING
       RETURNING event_id,correlation_id`,
      [
        connection.tenant_id, eventId, bodyHash, correlationId, eventType,
        JSON.stringify({ cloudId: connection.cloud_id, issueKey, issueId: stringValue(payload.issue?.id, 100) }),
      ],
    );
    if (!inserted.rowCount) {
      const previous = await client.query<{ correlation_id: string; body_hash: string }>(
        "SELECT correlation_id,body_hash FROM jira_webhook_deliveries WHERE tenant_id=$1 AND event_id=$2",
        [connection.tenant_id, eventId],
      );
      if (previous.rows[0]?.body_hash !== bodyHash) {
        throw new JiraConnectorError(409, "jira_webhook_replay_conflict", "This webhook event identifier was already used for a different signed payload.");
      }
      await client.query("COMMIT");
      return { accepted: true, duplicate: true, eventId, correlationId: previous.rows[0]?.correlation_id ?? null };
    }
    await client.query(
      `UPDATE jira_oauth_connections SET health_status='healthy',health_updated_at=NOW(),last_successful_at=NOW(),last_error=NULL
       WHERE tenant_id=$1 AND connector_id='jira' AND revoked_at IS NULL`,
      [connection.tenant_id],
    );
    await client.query("COMMIT");
    return { accepted: true, duplicate: false, eventId, correlationId };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}

function createHashHex(value: Buffer) {
  return createHash("sha256").update(value).digest("hex");
}

export function validateJiraIssueInput(input: unknown): JiraIssueInput {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new JiraConnectorError(400, "invalid_jira_action", "A valid Jira action is required.");
  }
  const value = input as Record<string, unknown>;
  const allowed = new Set(["operation", "projectKey", "issueType", "issueKey", "summary", "description"]);
  if (Object.keys(value).some(key => !allowed.has(key))) throw new JiraConnectorError(400, "invalid_jira_action", "Unexpected Jira action fields were provided.");
  if (!["create", "update"].includes(value.operation as string)) throw new JiraConnectorError(400, "invalid_jira_action", "Choose create or update for the Jira action.");
  if (typeof value.summary !== "string" || !value.summary.trim() || value.summary.length > 255) {
    throw new JiraConnectorError(400, "invalid_jira_action", "Jira summary must be between 1 and 255 characters.");
  }
  if (typeof value.description !== "string" || value.description.length > DESCRIPTION_MAX) {
    throw new JiraConnectorError(400, "invalid_jira_action", `Jira description must be no longer than ${DESCRIPTION_MAX} characters.`);
  }
  const operation = value.operation as JiraIssueOperation;
  if (operation === "create") {
    if (typeof value.projectKey !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{1,20}$/.test(value.projectKey)) {
      throw new JiraConnectorError(400, "invalid_jira_action", "A valid Jira project key is required to create an issue.");
    }
    if (typeof value.issueType !== "string" || !value.issueType.trim() || value.issueType.length > 80) {
      throw new JiraConnectorError(400, "invalid_jira_action", "Choose a Jira issue type to create an issue.");
    }
    if (value.issueKey !== undefined) throw new JiraConnectorError(400, "invalid_jira_action", "A new Jira issue cannot include an existing issue key.");
  } else if (typeof value.issueKey !== "string" || !/^[A-Z][A-Z0-9_]*-\d+$/.test(value.issueKey)) {
    throw new JiraConnectorError(400, "invalid_jira_action", "A valid existing Jira issue key is required to update an issue.");
  }
  return {
    operation,
    ...(typeof value.projectKey === "string" ? { projectKey: value.projectKey } : {}),
    ...(typeof value.issueType === "string" ? { issueType: value.issueType } : {}),
    ...(typeof value.issueKey === "string" ? { issueKey: value.issueKey } : {}),
    summary: value.summary.trim(),
    description: value.description.trim(),
  };
}

export function newJiraOAuthState(tenantId: string, userId: string, scopeMode: JiraScopeMode): JiraOAuthState {
  return { nonce: randomBytes(32).toString("base64url"), tenantId, userId, scopeMode, issuedAt: Date.now() };
}

export function jiraStateCookieValue(state: JiraOAuthState) {
  return signJiraOAuthState(state);
}

export function getJiraCallbackUri() {
  return configuredCallbackUri();
}

export async function getJiraConnection(tenantId: string, userId: string) {
  const client = await pool.connect();
  try {
    await beginTenantTransaction(client, { tenantId, userId });
    const result = await client.query<JiraConnectionRow>(
      "SELECT * FROM jira_oauth_connections WHERE tenant_id=$1 AND connector_id='jira'",
      [tenantId],
    );
    await client.query("COMMIT");
    return connectionResponse(result.rows[0]);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}
