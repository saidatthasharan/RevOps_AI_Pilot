import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { GetIntegrationsResponse, SaveMyMarkSetupBody, UpdateIntegrationBody } from "@workspace/api-zod";
import { createIntegrationAction, decideIntegrationAction, executeMockIntegrationAction, getIntegrations, integrationRetryDelayMs, saveIntegrationPreference, saveMyMarkSetup, testMockConnector, updateBusinessConfig, verifyWebhookSignature } from "./integrations";
import { seedState } from "./seed";
import { type Context, DomainError } from "./types";
import { withState } from "./repository";
import { pool } from "@workspace/db";

const tenantId = () => `integration-unit-${randomUUID()}`;
const rep: Context = { tenantId: tenantId(), userId: "demo-persona:sales-rep", role: "sales_rep", demoPersona: "sales-rep", authSource: "demo-persona" };
const manager = (tenant: string): Context => ({ tenantId: tenant, userId: "demo-persona:sales-manager", role: "sales_manager", demoPersona: "sales-manager", authSource: "demo-persona" });
function fixture(tenant = rep.tenantId) {
  const state = seedState(tenant);
  state.profiles.push(
    { id: "demo-persona:sales-rep", tenantId: tenant, name: "Sales Rep", role: "sales_rep" },
    { id: "demo-persona:sales-manager", tenantId: tenant, name: "Sales Manager / Approver", role: "sales_manager" },
  );
  return { state, repContext: { ...rep, tenantId: tenant }, managerContext: manager(tenant) };
}
function configureJira(state: ReturnType<typeof seedState>, context: Context, simulateFailure = false) {
  return saveIntegrationPreference(state, context, "jira", {
    enabled: true, mode: "mock", readEnabled: true, writeEnabled: true,
    workflows: ["stalled-opportunity-to-work-item"], simulateFailure,
  });
}

test("connector catalog distinguishes synthetic readiness and never reports live verification", () => {
  const { state, repContext } = fixture();
  const result = getIntegrations(state, repContext);
  const parsed = GetIntegrationsResponse.parse(result);
  const byId = new Map(parsed.connectors.map(connector => [connector.id, connector]));
  assert.equal(byId.get("jira")?.readiness, "connect_required");
  assert.equal(byId.get("salesforce")?.readiness, "demo_mock");
  assert.equal(byId.get("salesforce")?.connectionStatus, "demo_mock");
  assert.equal(byId.get("sap-s4")?.readiness, "architecture_ready");
  assert.equal(byId.get("microsoft-365")?.connectionStatus, "scaffolded");
  assert.equal(byId.get("zoho-crm")?.mockAvailable, false, "architecture-only slots must not report a local mock adapter");
  assert.ok(parsed.connectors.every(connector => connector.liveVerified === false));
  assert.ok(parsed.connectors.every(connector => connector.lastSuccessfulSync === null));
  assert.match(parsed.notice, /shared synthetic demo/i);
  assert.equal("credentials" in parsed.connectors[0]!, false);
  assert.equal("accessToken" in parsed.connectors[0]!, false);
  const credentialAttempt = UpdateIntegrationBody.strict().safeParse({
    enabled: true, mode: "mock", readEnabled: true, writeEnabled: false, workflows: [], simulateFailure: false,
    accessToken: "must-not-be-accepted",
  });
  assert.equal(credentialAttempt.success, false);
});

test("connector capabilities label mock, scaffolded and credential-required operations honestly", () => {
  const { state, repContext } = fixture();
  const result = GetIntegrationsResponse.parse(getIntegrations(state, repContext));
  const byId = new Map(result.connectors.map(connector => [connector.id, connector]));
  assert.equal(byId.get("clickup")?.connectionStatus, "demo_mock");
  assert.equal(byId.get("jira")?.connectionStatus, "credentials_required");
  assert.equal(byId.get("microsoft-365")?.connectionStatus, "scaffolded");
  assert.equal(byId.get("mymark-erp-ops")?.connectionStatus, "scaffolded");
  assert.ok(byId.get("mymark-erp-ops")?.operations.some(operation =>
    operation.id === "work_items.create" && operation.requiresApproval && operation.disabledInDemo && !operation.demoAvailable,
  ));
  assert.ok(byId.get("sap-s4")?.operations.some(operation =>
    operation.access === "write" && operation.disabledInDemo && !operation.demoAvailable,
  ));
  assert.ok(result.connectors.every(connector => connector.liveVerified === false));
  assert.equal(result.providerSetups[0]?.credentialStatus, "not_provisioned");
  assert.equal(result.providerSetups[0]?.enabled, false);
});

test("MyMark setup is persisted as non-secret metadata and never marks a handshake connected", () => {
  const { state, repContext, managerContext } = fixture();
  const input = SaveMyMarkSetupBody.parse({
    apiBaseUrl: "https://erp.example.test/api/v1",
    servicePrincipalId: "revpilot-demo-principal",
    scopes: ["projects:read", "tasks:read", "work_items:create"],
    eventSubscriptions: ["project.updated", "task.updated"],
    fieldMappings: [{ sourceField: "project.code", targetField: "workItem.externalId" }],
  });
  assert.throws(
    () => saveMyMarkSetup(state, repContext, input),
    (error: unknown) => error instanceof DomainError && error.status === 403,
  );
  const saved = saveMyMarkSetup(state, managerContext, input);
  assert.equal(saved.connectionStatus, "credentials_required");
  assert.equal(saved.credentialStatus, "credentials_required");
  assert.equal(saved.enabled, false);
  assert.equal(saved.lastHandshakeAt, null);
  assert.equal(saved.lastSuccessfulSync, null);
  assert.deepEqual(saved.fieldMappings, input.fieldMappings);
  assert.equal("token" in saved, false);
  assert.equal("secret" in saved, false);
  assert.equal(state.providerSetups.length, 1);
  assert.equal("token" in state.providerSetups[0]!, false);
  assert.match(saved.notice, /no network request/i);
  assert.throws(
    () => saveMyMarkSetup(state, managerContext, { ...input, apiBaseUrl: "http://erp.example.test/api/v1" }),
    (error: unknown) => error instanceof DomainError && error.status === 400,
  );
  const secretAttempt = SaveMyMarkSetupBody.strict().safeParse({ ...input, accessToken: "not-accepted" });
  assert.equal(secretAttempt.success, false);
});

test("only the designated sales manager can configure permissions or business setup", () => {
  const { state, repContext, managerContext } = fixture();
  assert.throws(() => configureJira(state, repContext), (error: unknown) => error instanceof DomainError && error.status === 403);
  assert.throws(() => updateBusinessConfig(state, repContext, {
    ...state.businessConfig, modules: ["Sales recovery"],
  }), (error: unknown) => error instanceof DomainError && error.status === 403);
  configureJira(state, managerContext);
  const updated = updateBusinessConfig(state, managerContext, {
    ...state.businessConfig, industry: "Manufacturing", modules: ["Sales recovery", "Project delivery"],
  });
  assert.equal(updated.industry, "Manufacturing");
  assert.match(updated.pricingNote, /no prices/i);
});

test("connector field mappings can only be saved by the designated approver", () => {
  const { state, repContext, managerContext } = fixture();
  const input = {
    enabled: true,
    mode: "mock" as const,
    readEnabled: true,
    writeEnabled: true,
    workflows: ["stalled-opportunity-to-work-item"],
    simulateFailure: false,
    fieldMappings: [{ sourceField: "opportunity.owner", targetField: "assignee" }],
  };
  assert.throws(
    () => saveIntegrationPreference(state, repContext, "clickup", input),
    (error: unknown) => error instanceof DomainError && error.status === 403,
  );
  saveIntegrationPreference(state, managerContext, "clickup", input);
  const catalog = getIntegrations(state, managerContext);
  assert.deepEqual(catalog.connectors.find(connector => connector.id === "clickup")?.fieldMappings, input.fieldMappings);
});

test("ERP writes remain disabled and no ERP adapter is presented as available", () => {
  const { state, repContext, managerContext } = fixture();
  assert.throws(() => saveIntegrationPreference(state, managerContext, "sap-s4", {
    enabled: true, mode: "mock", readEnabled: true, writeEnabled: true, workflows: [], simulateFailure: false,
  }), (error: unknown) => error instanceof DomainError && error.status === 403);
  const result = testMockConnector(state, repContext, "sap-s4");
  assert.equal(result.synthetic, true);
  assert.equal(result.status, "failed");
  assert.match(result.message, /No local mock adapter/i);
  assert.throws(() => createIntegrationAction(state, repContext, { connectorId: "sap-s4", opportunityId: "opp-1", kind: "create_issue" }), (error: unknown) => error instanceof DomainError && error.status === 403);
});

test("approval binds connector, exact target and payload and duplicate approval is idempotent", () => {
  const { state, repContext, managerContext } = fixture();
  configureJira(state, managerContext);
  const action = createIntegrationAction(state, repContext, { connectorId: "jira", opportunityId: "opp-1", kind: "create_issue" });
  assert.throws(
    () => decideIntegrationAction(state, managerContext, action.id, "approve", "wrong-payload-hash"),
    (error: unknown) => error instanceof DomainError && error.status === 409,
  );
  const approved = decideIntegrationAction(state, managerContext, action.id, "approve", action.payloadHash);
  assert.equal(approved.status, "Executed");
  assert.equal(approved.approvedBy, managerContext.userId);
  assert.equal(state.mockWorkItems.length, 1);
  assert.equal(state.mockWorkItems[0]!.verified, true);
  decideIntegrationAction(state, managerContext, action.id, "approve", action.payloadHash);
  executeMockIntegrationAction(state, managerContext, action.id);
  assert.equal(state.mockWorkItems.length, 1);
  assert.ok(state.audit.some(entry => entry.action === "integration.duplicate_prevented"));
});

test("approved CRM mock activity requires explicit write configuration", () => {
  const { state, repContext, managerContext } = fixture();
  saveIntegrationPreference(state, managerContext, "salesforce", {
    enabled: true, mode: "mock", readEnabled: true, writeEnabled: true,
    workflows: ["approved-sales-followup-to-crm"], simulateFailure: false,
  });
  const action = createIntegrationAction(state, repContext, { connectorId: "salesforce", opportunityId: "opp-1", kind: "update_crm_note" });
  assert.equal(action.status, "Pending approval");
  const completed = decideIntegrationAction(state, managerContext, action.id, "approve", action.payloadHash);
  assert.equal(completed.status, "Executed");
  assert.equal(state.mockWorkItems.length, 1);
  assert.equal(state.mockWorkItems[0]!.payload.kind, "update_crm_note");
  assert.match(completed.outcome, /No vendor API was called/);
});

test("work-item updates revalidate target and apply status, owner, priority and due date only after approval", () => {
  const { state, repContext, managerContext } = fixture();
  configureJira(state, managerContext);
  const created = createIntegrationAction(state, repContext, { connectorId: "jira", opportunityId: "opp-1", kind: "create_issue" });
  decideIntegrationAction(state, managerContext, created.id, "approve", created.payloadHash);
  const item = state.mockWorkItems[0]!;
  assert.equal(item.status, "Open");
  const update = createIntegrationAction(state, repContext, {
    connectorId: "jira", opportunityId: "opp-1", kind: "update_issue", workItemId: item.id,
    status: "In progress", assignee: "Priya Sharma", priority: "Urgent", dueDate: new Date("2027-01-15T00:00:00.000Z"),
  });
  assert.equal(update.status, "Pending approval");
  assert.equal(item.status, "Open", "submission alone must not update the record");
  const result = decideIntegrationAction(state, managerContext, update.id, "approve", update.payloadHash);
  assert.equal(result.status, "Executed");
  assert.equal(state.mockWorkItems.length, 1, "an update must not duplicate the work item");
  assert.equal(item.status, "In progress");
  assert.equal(item.payload.assignee, "Priya Sharma");
  assert.equal(item.payload.priority, "Urgent");
  assert.equal(item.payload.dueDate, "2027-01-15");
  assert.equal(item.verified, true);
});

test("rejection records no mock work item and another tenant cannot access the action", () => {
  const { state, repContext, managerContext } = fixture();
  configureJira(state, managerContext);
  const action = createIntegrationAction(state, repContext, { connectorId: "jira", opportunityId: "opp-1", kind: "create_epic" });
  const otherTenant = manager(tenantId());
  assert.throws(() => decideIntegrationAction(state, otherTenant, action.id, "approve", action.payloadHash), /Tenant access denied/);
  const rejected = decideIntegrationAction(state, managerContext, action.id, "reject", action.payloadHash, "Not appropriate for this deal");
  assert.equal(rejected.status, "Rejected");
  assert.equal(state.mockWorkItems.length, 0);
  assert.ok(state.audit.some(entry => entry.action === "integration.action_rejected"));
});

test("approval is invalidated when its exact payload or enabled workflow changes", () => {
  const { state, repContext, managerContext } = fixture();
  configureJira(state, managerContext);
  const tampered = createIntegrationAction(state, repContext, { connectorId: "jira", opportunityId: "opp-1", kind: "create_issue" });
  tampered.payload.title = "Altered after request";
  assert.throws(
    () => decideIntegrationAction(state, managerContext, tampered.id, "approve", tampered.payloadHash),
    (error: unknown) => error instanceof DomainError && error.status === 409,
  );
  tampered.payload.title = `Follow up on ${tampered.payload.opportunityName}`;
  const disabled = createIntegrationAction(state, repContext, { connectorId: "jira", opportunityId: "opp-1", kind: "create_issue" });
  const config = state.integrationPreferences.find(p => p.connectorId === "jira")!;
  config.workflows = [];
  assert.throws(
    () => decideIntegrationAction(state, managerContext, disabled.id, "approve", disabled.payloadHash),
    (error: unknown) => error instanceof DomainError && error.status === 409,
  );
  assert.equal(state.mockWorkItems.length, 0);
});

test("expired cross-system approval cannot execute", () => {
  const { state, repContext, managerContext } = fixture();
  configureJira(state, managerContext);
  const action = createIntegrationAction(state, repContext, { connectorId: "jira", opportunityId: "opp-1", kind: "create_issue" });
  assert.throws(
    () => decideIntegrationAction(state, managerContext, action.id, "approve", action.payloadHash, "", Date.parse(action.expiresAt) + 1),
    (error: unknown) => error instanceof DomainError && error.status === 409,
  );
  assert.equal(action.status, "Expired");
  assert.equal(state.mockWorkItems.length, 0);
});

test("transient mock failures use bounded backoff and retry the same idempotency key", () => {
  const { state, repContext, managerContext } = fixture();
  configureJira(state, managerContext, true);
  const action = createIntegrationAction(state, repContext, { connectorId: "jira", opportunityId: "opp-1", kind: "create_issue" });
  const startedAt = Date.now();
  const failed = decideIntegrationAction(state, managerContext, action.id, "approve", action.payloadHash, "", startedAt);
  assert.equal(failed.status, "Execution failed");
  assert.equal(failed.attempts, 1);
  assert.ok(failed.nextRetryAt);
  assert.equal(integrationRetryDelayMs(1), 500);
  assert.equal(integrationRetryDelayMs(99), 30_000);
  assert.throws(
    () => executeMockIntegrationAction(state, managerContext, action.id, startedAt),
    (error: unknown) => error instanceof DomainError && error.status === 429,
  );
  const retried = executeMockIntegrationAction(state, managerContext, action.id, Date.parse(failed.nextRetryAt!) + 1);
  assert.equal(retried.status, "Executed");
  assert.equal(retried.attempts, 2);
  assert.equal(state.mockWorkItems.length, 1);
  assert.equal(state.mockWorkItems[0]!.idempotencyKey, action.idempotencyKey);
});

test("webhook HMAC validation accepts the exact body and rejects altered or malformed signatures", () => {
  const body = '{"event":"task.updated","id":"synthetic"}';
  const secret = "test-webhook-secret";
  const signature = createHmac("sha256", secret).update(body).digest("hex");
  assert.equal(verifyWebhookSignature(body, signature, secret), true);
  assert.equal(verifyWebhookSignature(`${body} `, signature, secret), false);
  assert.equal(verifyWebhookSignature(body, "not-a-signature", secret), false);
  assert.equal(verifyWebhookSignature(body, signature, ""), false);
});

test("integration preferences and mock writes remain tenant-scoped in PostgreSQL", async () => {
  const ctx = manager(tenantId());
  const other = manager(tenantId());
  await withState(ctx, state => {
    configureJira(state, ctx);
    saveMyMarkSetup(state, ctx, {
      apiBaseUrl: "https://tenant-one.example.test/api/v1",
      servicePrincipalId: "tenant-one-principal",
      scopes: ["projects:read", "tasks:read"],
      eventSubscriptions: ["project.updated"],
      fieldMappings: [],
    });
    state.profiles.push({ id: "demo-persona:sales-rep", tenantId: ctx.tenantId, name: "Sales Rep", role: "sales_rep" });
    const salesRep = { ...ctx, userId: "demo-persona:sales-rep", role: "sales_rep" as const, demoPersona: "sales-rep" as const };
    const item = createIntegrationAction(state, salesRep, { connectorId: "jira", opportunityId: "opp-1", kind: "create_issue" });
    decideIntegrationAction(state, ctx, item.id, "approve", item.payloadHash);
  });
  const firstTenant = await withState(ctx, state => getIntegrations(state, ctx));
  const secondTenant = await withState(other, state => getIntegrations(state, other));
  assert.equal(firstTenant.actions.length, 1);
  assert.equal(firstTenant.workItems.length, 1);
  assert.equal(firstTenant.providerSetups[0]?.apiBaseUrl, "https://tenant-one.example.test/api/v1");
  assert.equal(secondTenant.actions.length, 0);
  assert.equal(secondTenant.workItems.length, 0);
  assert.equal(secondTenant.providerSetups[0]?.apiBaseUrl, null);
});

test.after(async () => { await pool.end(); });
