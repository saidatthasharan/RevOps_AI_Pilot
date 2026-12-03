import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { seedState } from "./seed";
import { evaluationDefinitions, runEvaluationSuite } from "./evaluations";
import { startRecovery, finishRecovery, decide, execute } from "./controller";
import { recommend } from "./intelligence";
import { workspace } from "./workspace";
import { type Context, DomainError } from "./types";
import { withState } from "./repository";
import { pool } from "@workspace/db";

const context: Context = {
  tenantId: "unit-test-tenant",
  userId: "demo-persona:sales-manager",
  role: "sales_manager",
  demoPersona: "sales-manager",
  authSource: "demo-persona",
};
function fixture() {
  const state = seedState(context.tenantId);
  state.profiles.push({ id: context.userId!, tenantId: context.tenantId, name: "Sales Manager", role: "sales_manager" });
  const { run, opportunity } = startRecovery(state, context, "opp-1");
  finishRecovery(state, context, run, recommend(opportunity));
  return { state, run, approval: state.approvals[0]! };
}
test("at least 50 scenarios are seeded honestly as not run", () => {
  const definitions = evaluationDefinitions();
  assert.ok(definitions.length >= 50);
  assert.ok(definitions.every(e => e.status === "Not run" && !e.executedAt));
});
// Executed independently by this test runner; does not update the UI evaluation table.
const results = runEvaluationSuite();
for (const result of results) test(`${result.category}: ${result.name}`, () => {
  assert.equal(result.status, "Passed", result.actual);
});
test("full recovery includes retrieval, reasoning, approval, execution, verification and audit", () => {
  const { state, run, approval } = fixture();
  assert.equal(state.activities.filter(a => a.simulated).length, 0);
  assert.equal(run.status, "Pending approval");
  decide(state, context, approval.id, "approve", approval.actionHash);
  assert.equal(run.status, "Completed");
  assert.equal(approval.approvedBy, context.userId);
  assert.ok(run.timeline.some(t => t.label === "Verify activity and record audit"));
  assert.ok(state.tools.some(t => t.tool === "verify_simulated_crm_activity"));
  assert.ok(state.audit.some(a => a.action === "approval.approved"));
});
test("dashboard values derive from source opportunities", () => {
  const { state } = fixture();
  const view = workspace(state, context);
  assert.equal(view.dashboard.pipelineValue, view.opportunities.reduce((sum, o) => sum + o.value, 0));
  assert.equal(view.opportunities[0]!.value, 2500000);
  assert.equal(view.opportunities[0]!.inactivityDays, 7);
});
test("failure then retry records both attempts with matching correlation", () => {
  const { state, run, approval } = fixture();
  state.settings.simulateFailure = true;
  decide(state, context, approval.id, "approve", approval.actionHash);
  execute(state, context, approval.id);
  const attempts = state.tools.filter(t => t.tool === "create_simulated_crm_activity");
  assert.deepEqual(attempts.map(t => t.status), ["Failed", "Succeeded"]);
  assert.deepEqual(attempts.map(t => t.attempts), [1, 2]);
  assert.ok(attempts.every(t => t.correlationId === run.correlationId));
});
test("persistence serializes concurrent approval and survives repository reload", async () => {
  const ctx: Context = {
    tenantId: `integration-${randomUUID()}`,
    userId: context.userId,
    role: "sales_manager",
    demoPersona: "sales-manager",
    authSource: "demo-persona",
  };
  const approval = await withState(ctx, state => {
    const { run, opportunity } = startRecovery(state, ctx, "opp-1");
    finishRecovery(state, ctx, run, recommend(opportunity));
    return state.approvals[0]!;
  });
  await Promise.all(Array.from({ length: 3 }, () => withState({ ...ctx }, state => decide(state, ctx, approval.id, "approve", approval.actionHash))));
  const persisted = await withState({ ...ctx }, state => state.activities.filter(a => a.idempotencyKey === approval.idempotencyKey));
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0]!.content, approval.action.content);
});
test("database tenant isolation uses independent records and ignores forged ids", async () => {
  const ctx: Context = {
    tenantId: `integration-${randomUUID()}`,
    userId: null,
    role: "sales_rep",
    demoPersona: null,
    authSource: "anonymous",
  };
  await withState(ctx, state => { state.leads[0]!.name = "Tenant isolation marker"; });
  const other: Context = { ...ctx, tenantId: `integration-${randomUUID()}` };
  assert.notEqual(await withState(other, state => state.leads[0]!.name), "Tenant isolation marker");
});
test("database audit persists rejected unauthenticated approval attempt", async () => {
  const ctx: Context = {
    tenantId: `integration-${randomUUID()}`,
    userId: null,
    role: "sales_rep",
    demoPersona: null,
    authSource: "anonymous",
  };
  await assert.rejects(withState(ctx, state => decide(state, ctx, "anything", "approve", "invalid")), (error: unknown) => error instanceof DomainError && error.status === 401);
  assert.ok(await withState(ctx, state => state.audit.some(a => a.action === "request.blocked")));
});
test.after(async () => { await pool.end(); });
