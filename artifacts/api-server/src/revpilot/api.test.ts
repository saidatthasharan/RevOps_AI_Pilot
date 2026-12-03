import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import app from "../app";
import { pool } from "@workspace/db";
import { GetIntegrationsResponse, GetOperationsWorkspaceResponse, GetWorkspaceResponse, TestWorkflowDefinitionResponse } from "@workspace/api-zod";

const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const address = server.address();
if (!address || typeof address === "string") throw new Error("Test server unavailable");
const base = `http://127.0.0.1:${address.port}/api/revpilot`;
const jiraBase = `http://127.0.0.1:${address.port}/api/integrations/jira`;
const jsonHeaders = { "Content-Type": "application/json" };
async function selectPersona(persona: "sales-rep" | "sales-manager") {
  const response = await fetch(`${base}/demo-persona`, {
    method: "POST", headers: jsonHeaders, body: JSON.stringify({ persona }),
  });
  assert.equal(response.status, 200);
  const cookie = response.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie, "expected a signed, HTTP-only demo persona cookie");
  return cookie;
}
async function integrationFetch(path: string, cookie: string, init?: RequestInit) {
  return fetch(`${base}${path}`, {
    ...init,
    headers: { Cookie: cookie, ...(init?.headers ?? {}) },
  });
}
test("HTTP workspace exposes synthetic data without approval permission", async () => {
  const response = await fetch(`${base}/workspace`);
  assert.equal(response.status, 200);
  const body = GetWorkspaceResponse.parse(await response.json());
  assert.equal(body.canApprove, false);
  assert.equal(body.authenticated, false);
  assert.equal(body.settings.demoMode, true);
  assert.equal(body.settings.crmConnected, false);
  assert.ok(body.evaluations.length >= 50);
});
test("operations screen is backed by persistent workflow data and manager-only controls", async () => {
  const anonymousOperations = await fetch(`${base}/operations`);
  assert.equal(anonymousOperations.status, 200);
  const operations = GetOperationsWorkspaceResponse.parse(await anonymousOperations.json());
  assert.ok(operations.workflows.some(workflow => workflow.id === "workflow-stalled-recovery" && workflow.status === "active"));
  assert.ok(operations.agents.some(agent => agent.id === "governance"));

  const repCookie = await selectPersona("sales-rep");
  const before = GetWorkspaceResponse.parse(await (await integrationFetch("/workspace", repCookie)).json());
  const repCannotConfigureAgent = await integrationFetch("/agents/sales-action", repCookie, {
    method: "PATCH", headers: jsonHeaders,
    body: JSON.stringify({ enabled: false, allowedTools: ["create_simulated_crm_activity"] }),
  });
  assert.equal(repCannotConfigureAgent.status, 403);
  const managerCookie = await selectPersona("sales-manager");
  const unknownToolScope = await integrationFetch("/agents/sales-action", managerCookie, {
    method: "PATCH", headers: jsonHeaders,
    body: JSON.stringify({ enabled: true, allowedTools: ["execute_arbitrary_sql"] }),
  });
  assert.equal(unknownToolScope.status, 400, "only the narrow generated tool registry can be configured");

  const testRunResponse = await integrationFetch("/workflows/workflow-stalled-recovery/test", repCookie, {
    method: "POST", headers: jsonHeaders, body: JSON.stringify({ opportunityId: "opp-1" }),
  });
  assert.equal(testRunResponse.status, 200);
  const testRun = TestWorkflowDefinitionResponse.parse(await testRunResponse.json());
  assert.equal(testRun.status, "Test passed");
  assert.equal(testRun.testRun, true);
  assert.equal(testRun.approvalId, null);
  assert.ok(testRun.steps.some(step => step.label === "Create simulated CRM activity" && step.status === "Not run"));
  const after = GetWorkspaceResponse.parse(await (await integrationFetch("/workspace", repCookie)).json());
  assert.equal(after.approvals.length, before.approvals.length, "workflow tests must not create approval requests");
  assert.equal(after.opportunities.find(opportunity => opportunity.id === "opp-1")?.activities.filter(activity => activity.simulated).length,
    before.opportunities.find(opportunity => opportunity.id === "opp-1")?.activities.filter(activity => activity.simulated).length,
    "workflow tests must not create simulated CRM activity records");
});
test("HTTP approval requires verified identity, not client-supplied headers", async () => {
  const response = await fetch(`${base}/approvals/forged/decision`, { method: "POST", headers: { "Content-Type": "application/json", "x-user-id": "fake-admin", "x-tenant-id": "other", "x-role": "approver" }, body: JSON.stringify({ decision: "approve", actionHash: "forged" }) });
  assert.equal(response.status, 401);
});
test("HTTP settings reject unauthenticated users", async () => {
  const response = await fetch(`${base}/settings`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ operatingMode: "Autonomous", simulateFailure: false }) });
  assert.equal(response.status, 401);
});
test("HTTP unknown payload fields cannot smuggle tenant or permissions", async () => {
  const response = await fetch(`${base}/approvals/forged/decision`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision: "approve", actionHash: "forged", tenantId: "other", approvedBy: "admin" }) });
  assert.equal(response.status, 400);
});
test("HTTP rejects cross-origin protected mutations", async () => {
  const response = await fetch(`${base}/approvals/forged/retry`, { method: "POST", headers: { Origin: "https://untrusted.example" } });
  assert.equal(response.status, 403);
});
test("Live Jira endpoints require a signed-in Clerk organization", async () => {
  const status = await fetch(`${jiraBase}/connection`);
  assert.equal(status.status, 401);
  const start = await fetch(`${jiraBase}/oauth/start`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ scopeMode: "read_write", tenantId: "forged-tenant" }),
  });
  assert.equal(start.status, 401);
});
test("Jira OAuth callback returns the user to Integrations without showing callback data", async () => {
  const response = await fetch(`${jiraBase}/oauth/callback?error=access_denied&state=ignored`, { redirect: "manual" });
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), "/integrations?jira=denied");
  assert.match(response.headers.get("set-cookie") ?? "", /revpilot_jira_oauth_state=;/);
});
test("Jira webhook ingress preserves raw JSON and accepts vendor origins without browser auth", async () => {
  const response = await fetch(`${jiraBase}/webhook`, {
    method: "POST",
    headers: { ...jsonHeaders, Origin: "https://jira.example" },
    body: JSON.stringify({ webhookEvent: "jira:issue_updated" }),
  });
  assert.equal(response.status, 400);
  const result = await response.json() as { code: string };
  assert.equal(result.code, "jira_webhook_tenant_missing", "the exact raw request body reached webhook validation");
});
test("HTTP demo personas enforce submit, approval, rejection, retry and duplicate protection end to end", async () => {
  const repCookie = await selectPersona("sales-rep");
  const repWorkspaceResponse = await integrationFetch("/workspace", repCookie);
  const repWorkspace = GetWorkspaceResponse.parse(await repWorkspaceResponse.json());
  assert.equal(repWorkspace.demoPersona, "sales-rep");
  assert.equal(repWorkspace.canApprove, false);

  const config = {
    enabled: true, mode: "mock", readEnabled: true, writeEnabled: true,
    workflows: ["stalled-opportunity-to-work-item"], simulateFailure: false,
  };
  const repConfig = await integrationFetch("/integrations/jira", repCookie, {
    method: "PATCH", headers: jsonHeaders, body: JSON.stringify(config),
  });
  assert.equal(repConfig.status, 403, "Sales Rep must not configure write permissions");

  const managerCookie = await selectPersona("sales-manager");
  const managerWorkspace = GetWorkspaceResponse.parse(await (await integrationFetch("/workspace", managerCookie)).json());
  assert.equal(managerWorkspace.demoPersona, "sales-manager");
  assert.equal(managerWorkspace.canApprove, true);
  const savedConfig = await integrationFetch("/integrations/jira", managerCookie, {
    method: "PATCH", headers: jsonHeaders, body: JSON.stringify(config),
  });
  assert.equal(savedConfig.status, 200);
  const before = GetIntegrationsResponse.parse(await (await integrationFetch("/integrations", managerCookie)).json());

  const submit = async (kind: "create_issue" | "create_epic") => {
    const response = await integrationFetch("/integration-actions", repCookie, {
      method: "POST", headers: jsonHeaders, body: JSON.stringify({ connectorId: "jira", opportunityId: "opp-1", kind }),
    });
    assert.equal(response.status, 200);
    return await response.json() as { id: string; payloadHash: string; status: string; idempotencyKey: string };
  };
  const approve = async (id: string, payloadHash: string, decision: "approve" | "reject" = "approve") =>
    integrationFetch(`/integration-actions/${id}/decision`, managerCookie, {
      method: "POST", headers: jsonHeaders, body: JSON.stringify({ decision, payloadHash }),
    });

  const action = await submit("create_issue");
  assert.equal(action.status, "Pending approval");
  const repCannotApprove = await integrationFetch(`/integration-actions/${action.id}/decision`, repCookie, {
    method: "POST", headers: jsonHeaders, body: JSON.stringify({ decision: "approve", payloadHash: action.payloadHash }),
  });
  assert.equal(repCannotApprove.status, 403);
  const wrongBinding = await approve(action.id, "wrong-hash");
  assert.equal(wrongBinding.status, 409);
  const executedResponse = await approve(action.id, action.payloadHash);
  assert.equal(executedResponse.status, 200);
  const executedBody = await executedResponse.json() as { status: string; workItemId: string };
  assert.equal(executedBody.status, "Executed");
  const updateResponse = await integrationFetch("/integration-actions", repCookie, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({
      connectorId: "jira", opportunityId: "opp-1", kind: "update_issue",
      workItemId: executedBody.workItemId, status: "In progress",
      assignee: "Priya Sharma", priority: "Urgent", dueDate: "2027-01-15",
    }),
  });
  assert.equal(updateResponse.status, 200);
  const updateAction = await updateResponse.json() as { id: string; payloadHash: string };
  const approvedUpdate = await approve(updateAction.id, updateAction.payloadHash);
  assert.equal(approvedUpdate.status, 200);
  assert.equal(((await approvedUpdate.json()) as { status: string }).status, "Executed");
  const duplicateApproval = await approve(action.id, action.payloadHash);
  assert.equal(duplicateApproval.status, 200);
  const duplicateRetry = await integrationFetch(`/integration-actions/${action.id}/retry`, managerCookie, { method: "POST" });
  assert.equal(duplicateRetry.status, 200);

  const rejectedAction = await submit("create_epic");
  const rejection = await approve(rejectedAction.id, rejectedAction.payloadHash, "reject");
  assert.equal(rejection.status, 200);
  assert.equal(((await rejection.json()) as { status: string }).status, "Rejected");

  const failingConfig = { ...config, simulateFailure: true };
  const configureFailure = await integrationFetch("/integrations/jira", managerCookie, {
    method: "PATCH", headers: jsonHeaders, body: JSON.stringify(failingConfig),
  });
  assert.equal(configureFailure.status, 200);
  const failingAction = await submit("create_issue");
  const failedWrite = await approve(failingAction.id, failingAction.payloadHash);
  assert.equal(failedWrite.status, 200);
  const failedBody = await failedWrite.json() as { status: string };
  assert.equal(failedBody.status, "Execution failed");
  await new Promise(resolve => setTimeout(resolve, 550));
  const retry = await integrationFetch(`/integration-actions/${failingAction.id}/retry`, managerCookie, { method: "POST" });
  assert.equal(retry.status, 200);
  assert.equal(((await retry.json()) as { status: string }).status, "Executed");
  const retryAgain = await integrationFetch(`/integration-actions/${failingAction.id}/retry`, managerCookie, { method: "POST" });
  assert.equal(retryAgain.status, 200);

  const after = GetIntegrationsResponse.parse(await (await integrationFetch("/integrations", managerCookie)).json());
  assert.ok(after.workItems.length >= before.workItems.length + 2);
  const updatedRecord = after.workItems.find(item => item.id === executedBody.workItemId);
  assert.equal(updatedRecord?.status, "In progress");
  assert.equal(updatedRecord?.payload.assignee, "Priya Sharma");
  assert.equal(updatedRecord?.payload.priority, "Urgent");
  assert.equal(updatedRecord?.payload.dueDate, "2027-01-15");
  assert.equal(after.workItems.filter(item => item.id === executedBody.workItemId).length, 1);
  assert.equal(after.workItems.filter(item => item.idempotencyKey === failingAction.idempotencyKey).length, 1);
  assert.ok(after.actions.find(item => item.id === rejectedAction.id)?.status === "Rejected");
  assert.ok(after.events.some(event => event.kind === "mock_action_verified"));
});
test.after(async () => { server.close(); await once(server, "close"); await pool.end(); });
