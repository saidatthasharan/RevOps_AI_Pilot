import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { decide } from "./controller";
import {
  createWorkflowDefinition,
  getOperationsWorkspace,
  runWorkflowDefinition,
  syncWorkflowRunForApproval,
  testWorkflowDefinition,
  updateAgentConfiguration,
  updateWorkflowDefinition,
} from "./orchestration";
import { withState } from "./repository";
import { DomainError, type Context } from "./types";
import { pool } from "@workspace/db";

function context(role: "sales_rep" | "sales_manager", tenantId = `orchestration-${randomUUID()}`): Context {
  const demoPersona = role === "sales_manager" ? "sales-manager" : "sales-rep";
  return {
    tenantId,
    userId: `demo-persona:${demoPersona}`,
    role,
    demoPersona,
    authSource: "demo-persona",
  };
}

test("operation definitions and agent controls persist by tenant and enforce manager authorization", async () => {
  const manager = context("sales_manager");
  const rep = context("sales_rep", manager.tenantId);
  const initial = await withState(manager, state => getOperationsWorkspace(state, manager));
  assert.equal(initial.workflows.find(workflow => workflow.id === "workflow-stalled-recovery")?.status, "active");
  assert.ok(initial.agents.length >= 4);

  await assert.rejects(
    withState(rep, state => updateWorkflowDefinition(state, rep, "workflow-stalled-recovery", {
      name: "Unauthorized edit", status: "paused", minimumInactivityDays: 7,
    })),
    (error: unknown) => error instanceof DomainError && error.status === 403,
  );
  await assert.rejects(
    withState(rep, state => updateAgentConfiguration(state, rep, "sales-action", {
      enabled: false, allowedTools: ["create_simulated_crm_activity"],
    })),
    (error: unknown) => error instanceof DomainError && error.status === 403,
  );

  const created = await withState(manager, state => createWorkflowDefinition(state, manager, {
    name: "Persisted recovery copy", templateId: "stalled-opportunity-recovery", minimumInactivityDays: 5,
  }));
  const updated = await withState(manager, state => updateWorkflowDefinition(state, manager, created.id, {
    name: created.name, status: "paused", minimumInactivityDays: 4,
  }));
  assert.equal(updated.version, 2);
  const reloaded = await withState(manager, state => getOperationsWorkspace(state, manager));
  assert.equal(reloaded.workflows.find(workflow => workflow.id === created.id)?.minimumInactivityDays, 4);
  assert.equal(reloaded.workflows.find(workflow => workflow.id === created.id)?.status, "paused");
  assert.ok(reloaded.runs.length === 0);
});

test("workflow test is deterministic and never requests approval or writes an activity", async () => {
  const manager = context("sales_manager");
  const result = await withState(manager, state => testWorkflowDefinition(
    state, manager, "workflow-stalled-recovery", { opportunityId: "opp-1" },
  ));
  assert.equal(result.status, "Test passed");
  assert.equal(result.testRun, true);
  assert.ok(result.steps.some(step => step.label === "Wait for human approval" && step.status === "Required"));
  assert.ok(result.steps.some(step => step.label === "Create simulated CRM activity" && step.status === "Not run"));

  const reloaded = await withState(manager, state => ({
    runs: state.workflowRuns,
    approvals: state.approvals,
    activities: state.activities.filter(activity => activity.opportunityId === "opp-1" && activity.simulated),
  }));
  assert.ok(reloaded.runs.some(run => run.id === result.id && run.testRun));
  assert.equal(reloaded.approvals.length, 0);
  assert.equal(reloaded.activities.length, 0);
});

test("recovery workflow links persisted steps to the existing approval and updates after verified execution", async () => {
  const manager = context("sales_manager");
  const result = await withState(manager, state => runWorkflowDefinition(
    state, manager, "workflow-stalled-recovery", { opportunityId: "opp-1" },
  ));
  assert.equal(result.status, "Awaiting approval");
  assert.ok(result.agentRunId);
  assert.ok(result.approvalId);
  assert.ok(result.steps.some(step => step.label === "Require human approval"));

  const approval = await withState(manager, state => {
    const item = state.approvals.find(value => value.id === result.approvalId);
    assert.ok(item);
    decide(state, manager, item.id, "approve", item.actionHash);
    syncWorkflowRunForApproval(state, item.id);
    return item;
  });
  assert.equal(approval.status, "Executed");

  const operations = await withState(manager, state => getOperationsWorkspace(state, manager));
  const persisted = operations.runs.find(run => run.id === result.id);
  assert.equal(persisted?.status, "Completed");
  assert.ok(persisted?.steps.some(step => step.label === "Verify activity and record audit"));
  assert.equal(operations.summary.pendingApprovals, 0);
});

test("disabled required agent scopes safely block a live recovery workflow", async () => {
  const manager = context("sales_manager");
  await withState(manager, state => updateAgentConfiguration(state, manager, "sales-action", {
    enabled: false, allowedTools: ["create_simulated_crm_activity"],
  }));
  await assert.rejects(
    withState(manager, state => runWorkflowDefinition(state, manager, "workflow-stalled-recovery", { opportunityId: "opp-1" })),
    (error: unknown) => error instanceof DomainError && error.status === 409,
  );
});

test.after(async () => { await pool.end(); });
