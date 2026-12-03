import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import {
  approveJiraActionRequest,
  buildJiraAuthorizationUrl,
  connectionResponse,
  createJiraActionRequest,
  decryptJiraToken,
  encryptJiraToken,
  getJiraConnection,
  jiraScopes,
  listJiraActionRequests,
  listAccessibleJiraSites,
  newJiraOAuthState,
  readJiraIssue,
  receiveJiraWebhook,
  revokeJiraConnection,
  retryRateLimitedJiraActionRequest,
  rotateJiraWebhookSecret,
  saveJiraOAuthGrant,
  signJiraOAuthState,
  validateJiraIssueInput,
  verifyJiraOAuthState,
  writeAndVerifyJiraIssue,
} from "./jira";

const testKey = Buffer.alloc(32, 23);

test("Jira read and write scopes are requested separately", () => {
  const read = jiraScopes("read");
  const write = jiraScopes("read_write");
  assert.ok(read.includes("read:jira-work"));
  assert.ok(read.includes("offline_access"));
  assert.ok(!read.includes("write:jira-work"));
  assert.ok(write.includes("write:jira-work"));
  assert.ok(write.includes("read:jira-work"));
});

test("Jira OAuth state is bound to its browser flow and expires", () => {
  const previous = process.env.JIRA_OAUTH_STATE_SECRET;
  process.env.JIRA_OAUTH_STATE_SECRET = "test-only-state-secret-value-that-is-long-enough";
  try {
    const state = { ...newJiraOAuthState("org_test", "user_test", "read"), issuedAt: 10_000 };
    const signed = signJiraOAuthState(state);
    assert.deepEqual(verifyJiraOAuthState(signed, state.nonce, 10_001), state);
    assert.throws(() => verifyJiraOAuthState(signed, "another-nonce", 10_001), /invalid or expired/i);
    assert.throws(() => verifyJiraOAuthState(signed, state.nonce, 10_000 + 10 * 60 * 1000 + 1), /invalid or expired/i);
  } finally {
    if (previous === undefined) delete process.env.JIRA_OAUTH_STATE_SECRET;
    else process.env.JIRA_OAUTH_STATE_SECRET = previous;
  }
});

test("Jira tokens are authenticated ciphertext bound to one organization and token purpose", () => {
  const cipher = encryptJiraToken("never-return-this-token", "org_one", "access", testKey);
  assert.notEqual(cipher, "never-return-this-token");
  assert.equal(decryptJiraToken(cipher, "org_one", "access", testKey), "never-return-this-token");
  assert.throws(() => decryptJiraToken(cipher, "org_two", "access", testKey), /cannot be opened safely/i);
  assert.throws(() => decryptJiraToken(cipher, "org_one", "refresh", testKey), /cannot be opened safely/i);
});

test("Jira authorization URL includes only the selected server-side scope grant", () => {
  const previous = {
    id: process.env.JIRA_CLIENT_ID,
    secret: process.env.JIRA_CLIENT_SECRET,
    redirect: process.env.JIRA_REDIRECT_URI,
    state: process.env.JIRA_OAUTH_STATE_SECRET,
    encryption: process.env.JIRA_TOKEN_ENCRYPTION_KEY,
  };
  process.env.JIRA_CLIENT_ID = "test-client-id";
  process.env.JIRA_CLIENT_SECRET = "test-client-secret";
  process.env.JIRA_REDIRECT_URI = "https://example.test/api/integrations/jira/oauth/callback";
  process.env.JIRA_OAUTH_STATE_SECRET = "test-only-state-secret-value-that-is-long-enough";
  process.env.JIRA_TOKEN_ENCRYPTION_KEY = testKey.toString("base64");
  try {
    const state = { ...newJiraOAuthState("org_test", "user_test", "read") };
    const url = new URL(buildJiraAuthorizationUrl(state));
    assert.equal(url.origin, "https://auth.atlassian.com");
    assert.equal(url.searchParams.get("client_id"), "test-client-id");
    assert.equal(url.searchParams.get("scope"), "read:jira-work offline_access");
    assert.equal(url.searchParams.has("client_secret"), false);
    assert.equal(url.searchParams.has("access_token"), false);
    const writeUrl = new URL(buildJiraAuthorizationUrl({ ...state, scopeMode: "read_write" }));
    assert.match(writeUrl.searchParams.get("scope") ?? "", /write:jira-work/);
  } finally {
    if (previous.id === undefined) delete process.env.JIRA_CLIENT_ID; else process.env.JIRA_CLIENT_ID = previous.id;
    if (previous.secret === undefined) delete process.env.JIRA_CLIENT_SECRET; else process.env.JIRA_CLIENT_SECRET = previous.secret;
    if (previous.redirect === undefined) delete process.env.JIRA_REDIRECT_URI; else process.env.JIRA_REDIRECT_URI = previous.redirect;
    if (previous.state === undefined) delete process.env.JIRA_OAUTH_STATE_SECRET; else process.env.JIRA_OAUTH_STATE_SECRET = previous.state;
    if (previous.encryption === undefined) delete process.env.JIRA_TOKEN_ENCRYPTION_KEY; else process.env.JIRA_TOKEN_ENCRYPTION_KEY = previous.encryption;
  }
});

test("Jira never silently chooses between multiple authorized sites", async () => {
  const manySites: typeof fetch = async () => new Response(JSON.stringify([
    { id: "one", url: "https://one.atlassian.net", name: "One" },
    { id: "two", url: "https://two.atlassian.net", name: "Two" },
  ]), { status: 200, headers: { "Content-Type": "application/json" } });
  await assert.rejects(listAccessibleJiraSites("sandbox-token", manySites), /Multiple sites are not selected automatically/i);
});

test("Jira sandbox adapter creates, updates, and reads back an issue", async () => {
  const issues = new Map<string, { key: string; fields: { summary: string; description: unknown; project: { key: string }; issuetype: { name: string } } }>();
  let nextId = 1;
  const sandboxFetch: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const issuePath = url.pathname.split("/rest/api/3")[1] ?? "";
    if (issuePath === "/issue" && init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as { fields: { summary: string; description: unknown; project: { key: string }; issuetype: { name: string } } };
      const key = `REV-${nextId++}`;
      issues.set(key, { key, fields: body.fields });
      return new Response(JSON.stringify({ id: key.split("-")[1], key }), { status: 201, headers: { "Content-Type": "application/json" } });
    }
    const match = issuePath.match(/^\/issue\/([^/]+)$/);
    if (!match) return new Response("not found", { status: 404 });
    const key = decodeURIComponent(match[1]!);
    const issue = issues.get(key);
    if (!issue) return new Response("not found", { status: 404 });
    if (init?.method === "PUT") {
      const body = JSON.parse(String(init.body)) as { fields: { summary: string; description: unknown } };
      issue.fields.summary = body.fields.summary;
      issue.fields.description = body.fields.description;
      return new Response(null, { status: 204 });
    }
    return new Response(JSON.stringify(issue), { status: 200, headers: { "Content-Type": "application/json" } });
  };

  const created = await writeAndVerifyJiraIssue({
    cloudId: "test-cloud-id",
    accessToken: "test-only-token",
    issue: {
      operation: "create",
      projectKey: "REV",
      issueType: "Task",
      summary: "Review stalled opportunity",
      description: "Follow up with the account owner.",
    },
    fetcher: sandboxFetch,
  });
  assert.equal(created.issueKey, "REV-1");
  assert.equal(created.summary, "Review stalled opportunity");

  const updated = await writeAndVerifyJiraIssue({
    cloudId: "test-cloud-id",
    accessToken: "test-only-token",
    issue: {
      operation: "update",
      issueKey: "REV-1",
      summary: "Review stalled opportunity today",
      description: "Add the latest approved follow-up details.",
    },
    fetcher: sandboxFetch,
  });
  assert.equal(updated.issueKey, "REV-1");
  assert.equal(updated.summary, "Review stalled opportunity today");
  assert.equal(issues.size, 1, "updating must not create a second work item");
});

test("Jira sandbox honors Retry-After and bounds transient retries", async () => {
  const delays: number[] = [];
  let writes = 0;
  const sandboxFetch: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    if (url.pathname.endsWith("/issue") && init?.method === "POST") {
      writes++;
      if (writes === 1) return new Response("rate limited", { status: 429, headers: { "Retry-After": "0.025" } });
      return new Response(JSON.stringify({ id: "11", key: "REV-11" }), { status: 201 });
    }
    if (url.pathname.endsWith("/issue/REV-11")) {
      return new Response(JSON.stringify({
        id: "11", key: "REV-11",
        fields: {
          summary: "Sandbox retry", description: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Verified retry." }] }] },
          project: { key: "REV" }, issuetype: { name: "Task" },
        },
      }), { status: 200 });
    }
    return new Response("unexpected", { status: 500 });
  };
  const attempts: number[] = [];
  const created = await writeAndVerifyJiraIssue({
    cloudId: "test-cloud-id",
    accessToken: "test-only-token",
    issue: { operation: "create", projectKey: "REV", issueType: "Task", summary: "Sandbox retry", description: "Verified retry." },
    fetcher: sandboxFetch,
    sleep: async ms => { delays.push(ms); },
    onAttempt: attempt => { attempts.push(attempt.httpStatus ?? 0); },
  });
  assert.equal(created.issueKey, "REV-11");
  assert.equal(writes, 2, "only the explicit provider rate-limit response is retried for a create");
  assert.deepEqual(delays, [25], "the provider Retry-After value is honored");
  assert.deepEqual(attempts, [429, 201, 200]);
});

test("Jira action validation rejects credentials and invalid update targets", () => {
  assert.throws(() => validateJiraIssueInput({
    operation: "create",
    projectKey: "REV",
    issueType: "Task",
    summary: "Approved task",
    description: "Details",
    accessToken: "must-not-be-accepted",
  }), /Unexpected Jira action fields/i);
  assert.throws(() => validateJiraIssueInput({
    operation: "update",
    issueKey: "not-a-key",
    summary: "Approved task",
    description: "Details",
  }), /valid existing Jira issue key/i);
});

test("Jira connection responses never contain token fields", () => {
  const response = connectionResponse({
    tenant_id: "org_test",
    connector_id: "jira",
    access_token_ciphertext: "encrypted-access",
    refresh_token_ciphertext: "encrypted-refresh",
    token_expires_at: new Date(),
    scopes: ["read:jira-work"],
    cloud_id: "cloud-test",
    site_url: "https://example.atlassian.net",
    site_name: "Example",
    connected_by: "user_test",
    revoked_at: null,
    updated_at: new Date(),
  });
  assert.equal(response.connected, true);
  assert.equal("accessToken" in response, false);
  assert.equal("refreshToken" in response, false);
  assert.equal("access_token_ciphertext" in response, false);
});

test("Jira database flow stores encrypted tenant tokens and approves, verifies, and revokes issue writes", async () => {
  const tenantId = `jira-e2e-${randomUUID()}`;
  const otherTenantId = `jira-e2e-${randomUUID()}`;
  await pool.query(
    "INSERT INTO tenants (id,name,data) VALUES ($1,$2,$3),($4,$5,$6)",
    [tenantId, "Jira test tenant", {}, otherTenantId, "Other Jira test tenant", {}],
  );
  await pool.query(
    "INSERT INTO tenant_memberships (tenant_id,user_id,role,status,source_role) VALUES ($1,'org-admin-test','admin','active','org:admin'),($1,'sales-user-test','member','active','org:member'),($2,'org-admin-test','admin','active','org:admin')",
    [tenantId, otherTenantId],
  );
  const previousKey = process.env.JIRA_TOKEN_ENCRYPTION_KEY;
  process.env.JIRA_TOKEN_ENCRYPTION_KEY = testKey.toString("base64");
  const issues = new Map<string, { key: string; fields: { summary: string; description: unknown; project: { key: string }; issuetype: { name: string } } }>();
  let createdCount = 0;
  const sandboxFetch: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const issuePath = url.pathname.split("/rest/api/3")[1] ?? "";
    if (issuePath === "/issue" && init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as { fields: { summary: string; description: unknown; project: { key: string }; issuetype: { name: string } } };
      const key = `REV-${++createdCount}`;
      issues.set(key, { key, fields: body.fields });
      return new Response(JSON.stringify({ id: `${createdCount}`, key }), { status: 201, headers: { "Content-Type": "application/json" } });
    }
    const match = issuePath.match(/^\/issue\/([^/]+)$/);
    if (!match) return new Response("not found", { status: 404 });
    const key = decodeURIComponent(match[1]!);
    const issue = issues.get(key);
    if (!issue) return new Response("not found", { status: 404 });
    if (init?.method === "PUT") {
      const body = JSON.parse(String(init.body)) as { fields: { summary: string; description: unknown } };
      issue.fields.summary = body.fields.summary;
      issue.fields.description = body.fields.description;
      return new Response(null, { status: 204 });
    }
    return new Response(JSON.stringify(issue), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const resourcesFetch: typeof fetch = async () => new Response(JSON.stringify([{
    id: "sandbox-cloud",
    url: "https://sandbox.atlassian.net",
    name: "Jira Sandbox",
    scopes: ["read:jira-work", "write:jira-work"],
  }]), { status: 200, headers: { "Content-Type": "application/json" } });
  const readOnlyResourcesFetch: typeof fetch = async () => new Response(JSON.stringify([{
    id: "read-only-cloud",
    url: "https://read-only.atlassian.net",
    name: "Read-only Jira",
    scopes: ["read:jira-work"],
  }]), { status: 200, headers: { "Content-Type": "application/json" } });

  try {
    await saveJiraOAuthGrant({
      tenantId,
      userId: "org-admin-test",
      scopeMode: "read_write",
      token: {
        access_token: "sandbox-access-token",
        refresh_token: "sandbox-refresh-token",
        expires_in: 3600,
        scope: "read:jira-work write:jira-work offline_access",
      },
      fetcher: resourcesFetch,
    });
    const stored = await pool.query<{ access_token_ciphertext: string; refresh_token_ciphertext: string }>(
      "SELECT access_token_ciphertext,refresh_token_ciphertext FROM jira_oauth_connections WHERE tenant_id=$1",
      [tenantId],
    );
    assert.equal(stored.rows.length, 1);
    assert.match(stored.rows[0]!.access_token_ciphertext, /^v1\./);
    assert.doesNotMatch(stored.rows[0]!.access_token_ciphertext, /sandbox-access-token/);
    assert.doesNotMatch(stored.rows[0]!.refresh_token_ciphertext, /sandbox-refresh-token/);
    assert.equal((await getJiraConnection(tenantId, "org-admin-test")).connected, true);
    assert.equal((await getJiraConnection(otherTenantId, "org-admin-test")).connected, false);

    await saveJiraOAuthGrant({
      tenantId: otherTenantId,
      userId: "other-org-admin",
      scopeMode: "read",
      token: {
        access_token: "read-only-access-token",
        refresh_token: "read-only-refresh-token",
        expires_in: 3600,
        scope: "read:jira-work offline_access",
      },
      fetcher: readOnlyResourcesFetch,
    });
    const readOnlyAction = await createJiraActionRequest(otherTenantId, "other-sales-user", validateJiraIssueInput({
      operation: "create",
      projectKey: "REV",
      issueType: "Task",
      summary: "Read-only scope must not write",
      description: "No write scope was granted.",
    }));
    await assert.rejects(
      approveJiraActionRequest(otherTenantId, "other-org-admin", String(readOnlyAction.id), String(readOnlyAction.payloadHash), sandboxFetch),
      /read-only/i,
    );
    assert.equal(issues.size, 0, "read-only grants must not authorize Jira writes");

    const create = await createJiraActionRequest(tenantId, "sales-user-test", validateJiraIssueInput({
      operation: "create",
      projectKey: "REV",
      issueType: "Task",
      summary: "Approved sandbox work",
      description: "A work item created only after approval.",
    }));
    assert.equal(create.status, "Pending approval");
    assert.equal(issues.size, 0, "submitting an action must not call Jira");
    await assert.rejects(
      approveJiraActionRequest(otherTenantId, "other-org-admin", String(create.id), String(create.payloadHash), sandboxFetch),
      /not found in this organization/i,
    );
    await assert.rejects(
      approveJiraActionRequest(tenantId, "org-admin-test", String(create.id), "0".repeat(64), sandboxFetch),
      /changed after it was submitted/i,
    );
    assert.equal(issues.size, 0, "invalid or cross-tenant approvals must not write to Jira");
    const created = await approveJiraActionRequest(tenantId, "org-admin-test", String(create.id), String(create.payloadHash), sandboxFetch);
    assert.equal(created.status, "Executed");
    assert.equal((created.result as { issueKey: string }).issueKey, "REV-1");
    assert.equal(issues.size, 1);

    const update = await createJiraActionRequest(tenantId, "sales-user-test", validateJiraIssueInput({
      operation: "update",
      issueKey: "REV-1",
      summary: "Approved sandbox update",
      description: "The same issue was updated and read back.",
    }));
    assert.equal(update.status, "Pending approval");
    const updated = await approveJiraActionRequest(tenantId, "org-admin-test", String(update.id), String(update.payloadHash), sandboxFetch);
    assert.equal(updated.status, "Executed");
    assert.equal((updated.result as { issueKey: string }).issueKey, "REV-1");
    assert.equal(issues.size, 1, "updates must not create duplicate Jira issues");
    assert.equal((await readJiraIssue(tenantId, "org-admin-test", "REV-1", sandboxFetch)).summary, "Approved sandbox update");
    await approveJiraActionRequest(tenantId, "org-admin-test", String(update.id), String(update.payloadHash), sandboxFetch);
    assert.equal(issues.size, 1, "repeated approval must not repeat the Jira write");

    const limitedAction = await createJiraActionRequest(tenantId, "sales-user-test", validateJiraIssueInput({
      operation: "create",
      projectKey: "REV",
      issueType: "Task",
      summary: "Recover after rate limit",
      description: "The same approved action should recover after the retry window.",
    }));
    let throttlesRemaining = 4;
    const throttledFetch: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
      if (url.pathname.endsWith("/issue") && init?.method === "POST" && throttlesRemaining > 0) {
        throttlesRemaining--;
        return new Response("rate limited", { status: 429, headers: { "Retry-After": "0" } });
      }
      return sandboxFetch(input, init);
    };
    await assert.rejects(
      approveJiraActionRequest(tenantId, "org-admin-test", String(limitedAction.id), String(limitedAction.payloadHash), throttledFetch),
      (error: unknown) => error instanceof Error && "code" in error && error.code === "jira_rate_limited",
    );
    const failedRecord = await pool.query<{ status: string; attempts: number; correlation_id: string; error_code: string }>(
      "SELECT status,attempts,correlation_id,error_code FROM jira_action_requests WHERE tenant_id=$1 AND id=$2",
      [tenantId, limitedAction.id],
    );
    assert.equal(failedRecord.rows[0]?.status, "Execution failed");
    assert.equal(failedRecord.rows[0]?.attempts, 4);
    assert.equal(failedRecord.rows[0]?.error_code, "jira_rate_limited");
    assert.ok(failedRecord.rows[0]?.correlation_id);
    const attemptRecords = await pool.query(
      "SELECT attempt_number FROM jira_action_attempts WHERE tenant_id=$1 AND action_id=$2 ORDER BY attempt_number",
      [tenantId, limitedAction.id],
    );
    assert.deepEqual(attemptRecords.rows.map(row => row.attempt_number), [1, 2, 3, 4]);
    assert.equal((await getJiraConnection(tenantId, "org-admin-test")).health, "degraded");

    const recovered = await retryRateLimitedJiraActionRequest(
      tenantId, "org-admin-test", String(limitedAction.id), String(limitedAction.payloadHash), sandboxFetch,
    );
    assert.equal(recovered.status, "Executed");
    assert.equal(recovered.attempts, 6, "the successful create and read-back are both recorded");
    assert.equal((await getJiraConnection(tenantId, "org-admin-test")).health, "healthy");
    assert.equal(issues.size, 2, "the rate-limited create is eventually written exactly once");
    const listedActions = await listJiraActionRequests(tenantId, "sales-user-test");
    const recoveredHistory = listedActions.find(item => item.id === limitedAction.id);
    assert.equal(recoveredHistory?.attemptHistory.length, 6);
    assert.equal(recoveredHistory?.correlationId, failedRecord.rows[0]?.correlation_id);

    const webhookSetup = await rotateJiraWebhookSecret(tenantId, "org-admin-test");
    const webhookBody = Buffer.from(JSON.stringify({
      cloudId: "sandbox-cloud",
      eventId: `event-${randomUUID()}`,
      webhookEvent: "jira:issue_updated",
      issue: { self: "https://sandbox.atlassian.net/rest/api/3/issue/11", id: "11", key: "REV-11" },
    }));
    const webhookSignature = createHmac("sha256", webhookSetup.signingSecret).update(webhookBody).digest("hex");
    const delivery = await receiveJiraWebhook(webhookBody, `sha256=${webhookSignature}`);
    assert.equal(delivery.accepted, true);
    assert.equal(delivery.duplicate, false);
    const duplicate = await receiveJiraWebhook(webhookBody, `sha256=${webhookSignature}`);
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.correlationId, delivery.correlationId);
    const conflictingPayload = Buffer.from(JSON.stringify({
      cloudId: "sandbox-cloud",
      eventId: JSON.parse(webhookBody.toString()).eventId,
      webhookEvent: "jira:issue_updated",
      issue: { self: "https://sandbox.atlassian.net/rest/api/3/issue/12", id: "12", key: "REV-12" },
    }));
    const conflictingSignature = createHmac("sha256", webhookSetup.signingSecret).update(conflictingPayload).digest("hex");
    await assert.rejects(
      receiveJiraWebhook(conflictingPayload, `sha256=${conflictingSignature}`),
      (error: unknown) => error instanceof Error && "code" in error && error.code === "jira_webhook_replay_conflict",
    );
    await assert.rejects(
      receiveJiraWebhook(webhookBody, "sha256=" + "0".repeat(64)),
      (error: unknown) => error instanceof Error && "code" in error && error.code === "jira_webhook_signature_invalid",
    );
    const storedDelivery = await pool.query(
      "SELECT tenant_id,event_id,correlation_id,event_type FROM jira_webhook_deliveries WHERE tenant_id=$1",
      [tenantId],
    );
    assert.equal(storedDelivery.rows.length, 1, "duplicate deliveries are stored once under the resolved tenant");
    assert.equal(storedDelivery.rows[0]?.event_type, "jira:issue_updated");
    assert.equal((await getJiraConnection(tenantId, "org-admin-test")).health, "healthy");

    assert.deepEqual(await revokeJiraConnection(tenantId, "org-admin-test"), { revoked: true });
    const revoked = await getJiraConnection(tenantId, "org-admin-test");
    assert.equal(revoked.connected, false);
    assert.equal(revoked.revoked, true);
    const cleared = await pool.query<{ access_token_ciphertext: string | null; refresh_token_ciphertext: string | null }>(
      "SELECT access_token_ciphertext,refresh_token_ciphertext FROM jira_oauth_connections WHERE tenant_id=$1",
      [tenantId],
    );
    assert.equal(cleared.rows[0]!.access_token_ciphertext, null);
    assert.equal(cleared.rows[0]!.refresh_token_ciphertext, null);
    const blockedAfterRevoke = await createJiraActionRequest(tenantId, "sales-user-test", validateJiraIssueInput({
      operation: "create",
      projectKey: "REV",
      issueType: "Task",
      summary: "Must remain unexecuted",
      description: "The connection has been revoked.",
    }));
    await assert.rejects(
      approveJiraActionRequest(tenantId, "org-admin-test", String(blockedAfterRevoke.id), String(blockedAfterRevoke.payloadHash), sandboxFetch),
      /Connect Jira for this organization/i,
    );
    assert.equal(issues.size, 2, "revoked connection must not write to Jira");
  } finally {
    await pool.query("DELETE FROM jira_action_attempts WHERE tenant_id=ANY($1::text[])", [[tenantId, otherTenantId]]);
    await pool.query("DELETE FROM jira_webhook_deliveries WHERE tenant_id=ANY($1::text[])", [[tenantId, otherTenantId]]);
    await pool.query("DELETE FROM jira_action_requests WHERE tenant_id=ANY($1::text[])", [[tenantId, otherTenantId]]);
    await pool.query("DELETE FROM jira_oauth_connections WHERE tenant_id=ANY($1::text[])", [[tenantId, otherTenantId]]);
    await pool.query("DELETE FROM tenant_memberships WHERE tenant_id=ANY($1::text[])", [[tenantId, otherTenantId]]);
    await pool.query("DELETE FROM tenants WHERE id=ANY($1::text[])", [[tenantId, otherTenantId]]);
    if (previousKey === undefined) delete process.env.JIRA_TOKEN_ENCRYPTION_KEY;
    else process.env.JIRA_TOKEN_ENCRYPTION_KEY = previousKey;
  }
});

test.after(async () => { await pool.end(); });
