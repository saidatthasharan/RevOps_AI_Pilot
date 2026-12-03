import {
  CreateWorkflowDefinitionBody,
  GetOperationsWorkspaceResponse,
  TestWorkflowDefinitionBody,
  UpdateAgentConfigurationBody,
  UpdateWorkflowDefinitionBody,
} from "@workspace/api-zod";
import { z } from "zod";
import {
  audit,
  failRecovery,
  findScoped,
  finishRecovery,
  id,
  requireApprover,
  requireSalesPersona,
  startRecovery,
} from "./controller";
import { analyse, assess, recommend } from "./intelligence";
import { DomainError, type AgentConfiguration, type Context, type State, type WorkflowDefinition, type WorkflowRunRecord, type WorkflowRunView, type WorkflowStepRecord } from "./types";

type AgentConfigurationInput = z.infer<typeof UpdateAgentConfigurationBody>;
type WorkflowCreateInput = z.infer<typeof CreateWorkflowDefinitionBody>;
type WorkflowUpdateInput = z.infer<typeof UpdateWorkflowDefinitionBody>;
type WorkflowRunInput = z.infer<typeof TestWorkflowDefinitionBody>;

const stageDefinitions: WorkflowDefinition["stages"] = [
  { id: "retrieve-context", label: "Retrieve opportunity and activity history", kind: "retrieve", agent: "Opportunity Intelligence", tool: "retrieve_crm_context" },
  { id: "check-inactivity", label: "Check inactivity threshold", kind: "condition", agent: "Opportunity Intelligence", tool: null },
  { id: "analyse-risk", label: "Explain deal risk and next action", kind: "agent", agent: "Opportunity Intelligence", tool: null },
  { id: "draft-follow-up", label: "Draft a grounded follow-up", kind: "agent", agent: "Sales Action", tool: null },
  { id: "human-approval", label: "Wait for human approval", kind: "approval", agent: "Governance", tool: null },
  { id: "simulated-activity", label: "Create simulated CRM activity", kind: "action", agent: "Sales Action", tool: "create_simulated_crm_activity" },
  { id: "verify-activity", label: "Verify saved activity", kind: "verification", agent: "Governance", tool: "verify_simulated_crm_activity" },
];

const requiredAgentTools: Record<string, string> = {
  "opportunity-intelligence": "retrieve_crm_context",
  "sales-action": "create_simulated_crm_activity",
  governance: "verify_simulated_crm_activity",
};

function workflowById(state: State, context: Context, workflowId: string) {
  return findScoped(state.workflowDefinitions, workflowId, context);
}

function agentToolChoices(agent: AgentConfiguration) {
  return new Set(agent.availableTools);
}

export function getOperationsWorkspace(state: State, context: Context) {
  const agents = state.agentConfigurations
    .filter(agent => agent.tenantId === context.tenantId)
    .map(({ tenantId: _tenantId, ...agent }) => ({
      ...agent,
      provider: agent.id === "sales-action" ? "Deterministic action template"
        : agent.id === "governance" ? "Deterministic controls"
          : process.env.GEMINI_API_KEY ? "Gemini when configured" : "Deterministic demo",
    }));
  const workflows = state.workflowDefinitions
    .filter(workflow => workflow.tenantId === context.tenantId)
    .map(({ tenantId: _tenantId, ...workflow }) => workflow);
  const stepsByRun = new Map<string, WorkflowStepRecord[]>();
  for (const step of state.workflowSteps) {
    if (step.tenantId !== context.tenantId) continue;
    const group = stepsByRun.get(step.workflowRunId) ?? [];
    group.push(step);
    stepsByRun.set(step.workflowRunId, group);
  }
  const runs: WorkflowRunView[] = state.workflowRuns
    .filter(run => run.tenantId === context.tenantId)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .slice(0, 100)
    .map(({ tenantId: _tenantId, ...run }) => ({
      ...run,
      steps: (stepsByRun.get(run.id) ?? [])
        .sort((a, b) => a.sequence - b.sequence)
        .map(({ workflowRunId: _workflowRunId, tenantId: _tenantId, ...step }) => step),
    }));
  const now = Date.now();
  return GetOperationsWorkspaceResponse.parse({
    agents,
    workflows,
    runs,
    summary: {
      pendingApprovals: state.approvals.filter(approval => approval.tenantId === context.tenantId && approval.status === "Pending" && Date.parse(approval.expiresAt) > now).length,
      atRiskOpportunities: state.opportunities.filter(opportunity => opportunity.tenantId === context.tenantId && assess(opportunity, now).riskReasons.length > 0).length,
      failedWorkflowRuns: state.workflowRuns.filter(run => run.tenantId === context.tenantId && ["Failed", "Action failed"].includes(run.status)).length,
      failedWebhookEvents: state.integrationEvents.filter(event => event.tenantId === context.tenantId && event.kind.toLowerCase().includes("webhook") && event.status.toLowerCase().includes("fail")).length,
      activeWorkflows: workflows.filter(workflow => workflow.status === "active").length,
    },
  });
}

export function updateAgentConfiguration(
  state: State,
  context: Context,
  agentId: string,
  input: AgentConfigurationInput,
) {
  requireApprover(state, context);
  const agent = findScoped(state.agentConfigurations, agentId, context);
  const available = agentToolChoices(agent);
  if (input.allowedTools.some(tool => !available.has(tool))) {
    throw new DomainError(400, "This helper cannot be granted a tool outside its registered capabilities.");
  }
  const allowedTools = [...new Set(input.allowedTools)];
  const changed = agent.enabled !== input.enabled || JSON.stringify([...agent.allowedTools].sort()) !== JSON.stringify([...allowedTools].sort());
  agent.enabled = input.enabled;
  agent.allowedTools = allowedTools;
  if (changed) agent.updatedAt = new Date().toISOString();
  audit(state, context, "agent.configuration_changed", agent.id, id("corr"), "Succeeded", `Enabled ${agent.enabled}; approved tool scopes: ${allowedTools.join(", ") || "none"}. Existing runs are unchanged.`);
  return { ...agent, provider: agent.id === "sales-action" ? "Deterministic action template" : agent.id === "governance" ? "Deterministic controls" : process.env.GEMINI_API_KEY ? "Gemini when configured" : "Deterministic demo" };
}

export function createWorkflowDefinition(state: State, context: Context, input: WorkflowCreateInput) {
  requireApprover(state, context);
  const name = input.name.trim();
  if (!name) throw new DomainError(400, "Workflow name is required.");
  if (state.workflowDefinitions.some(workflow => workflow.tenantId === context.tenantId && workflow.name.toLowerCase() === name.toLowerCase())) {
    throw new DomainError(409, "A workflow with that name already exists.");
  }
  const now = new Date().toISOString();
  const workflow: State["workflowDefinitions"][number] = {
    id: id("workflow"), tenantId: context.tenantId, name,
    description: "A synthetic stalled-opportunity recovery flow. Every proposed action still requires human approval.",
    templateId: input.templateId, status: "disabled", version: 1,
    minimumInactivityDays: input.minimumInactivityDays, requiresApproval: true, synthetic: true,
    stages: stageDefinitions.map(stage => ({ ...stage })), createdAt: now, updatedAt: now,
  };
  state.workflowDefinitions.push(workflow);
  audit(state, context, "workflow.created", workflow.id, id("corr"), "Succeeded", "Created a disabled synthetic recovery workflow from the approved template.");
  const { tenantId: _tenantId, ...response } = workflow;
  return response;
}

export function updateWorkflowDefinition(
  state: State,
  context: Context,
  workflowId: string,
  input: WorkflowUpdateInput,
) {
  requireApprover(state, context);
  const workflow = workflowById(state, context, workflowId);
  const name = input.name.trim();
  if (!name) throw new DomainError(400, "Workflow name is required.");
  if (state.workflowDefinitions.some(other => other.tenantId === context.tenantId && other.id !== workflowId && other.name.toLowerCase() === name.toLowerCase())) {
    throw new DomainError(409, "A workflow with that name already exists.");
  }
  const changed = workflow.name !== name || workflow.status !== input.status || workflow.minimumInactivityDays !== input.minimumInactivityDays;
  workflow.name = name;
  workflow.status = input.status;
  workflow.minimumInactivityDays = input.minimumInactivityDays;
  workflow.updatedAt = new Date().toISOString();
  if (changed) workflow.version += 1;
  audit(state, context, "workflow.updated", workflow.id, id("corr"), "Succeeded", `Workflow version ${workflow.version}; state ${workflow.status}; inactivity threshold ${workflow.minimumInactivityDays} days. Human approval remains required.`);
  const { tenantId: _tenantId, ...response } = workflow;
  return response;
}

export function requireRecoveryAgentsReady(state: State, context: Context) {
  for (const [agentId, tool] of Object.entries(requiredAgentTools)) {
    const agent = state.agentConfigurations.find(item => item.tenantId === context.tenantId && item.id === agentId);
    if (!agent?.enabled) throw new DomainError(409, `The ${agent?.name ?? agentId} helper is disabled. Enable it before running this workflow.`);
    if (!agent.allowedTools.includes(tool as AgentConfiguration["allowedTools"][number])) {
      throw new DomainError(409, `The ${agent.name} helper is missing its registered ${tool} scope.`);
    }
  }
}

function runStatus(agentRun: State["runs"][number]): string {
  if (agentRun.status === "Pending approval") return "Awaiting approval";
  if (agentRun.status === "Execution failed") return "Action failed";
  if (agentRun.status === "Completed") return "Completed";
  if (agentRun.status === "Rejected") return "Rejected";
  if (agentRun.status === "Expired") return "Expired";
  if (agentRun.status === "Failed") return "Failed";
  return agentRun.status;
}

export function syncWorkflowRunFromAgentRun(
  state: State,
  workflow: WorkflowDefinition,
  agentRun: State["runs"][number],
) {
  let workflowRun = state.workflowRuns.find(run => run.tenantId === agentRun.tenantId && run.agentRunId === agentRun.id);
  const now = new Date().toISOString();
  if (!workflowRun) {
    workflowRun = {
      id: id("workflow-run"), tenantId: agentRun.tenantId,
      workflowId: workflow.id, workflowName: workflow.name, workflowVersion: workflow.version,
      status: runStatus(agentRun), synthetic: true, testRun: false,
      opportunityId: agentRun.opportunityId || null, opportunityName: agentRun.opportunityName || null,
      agentRunId: agentRun.id, approvalId: agentRun.approvalId ?? null,
      correlationId: agentRun.correlationId, error: agentRun.error ?? null,
      startedAt: agentRun.startedAt, updatedAt: now,
    };
    state.workflowRuns.push(workflowRun);
  } else {
    workflowRun.status = runStatus(agentRun);
    workflowRun.approvalId = agentRun.approvalId ?? workflowRun.approvalId;
    workflowRun.error = agentRun.error ?? null;
    workflowRun.updatedAt = now;
  }
  agentRun.timeline.forEach((timelineStep, sequence) => {
    const id = `workflow-step-${agentRun.id}-${timelineStep.id}`;
    const existing = state.workflowSteps.find(step => step.tenantId === agentRun.tenantId && step.id === id);
    const detail = [timelineStep.input, timelineStep.output].filter(Boolean).join(" → ").slice(0, 3000);
    const record: WorkflowStepRecord = {
      id, workflowRunId: workflowRun!.id, tenantId: agentRun.tenantId,
      sequence: sequence + 1, label: timelineStep.label, agent: timelineStep.agent,
      status: timelineStep.status, detail, timestamp: timelineStep.timestamp,
    };
    if (existing) Object.assign(existing, record);
    else state.workflowSteps.push(record);
  });
  return workflowRun;
}

function viewRun(state: State, record: WorkflowRunRecord): WorkflowRunView {
  const { tenantId: _tenantId, ...run } = record;
  return {
    ...run,
    steps: state.workflowSteps
      .filter(step => step.tenantId === record.tenantId && step.workflowRunId === record.id)
      .sort((a, b) => a.sequence - b.sequence)
      .map(({ tenantId: _stepTenant, workflowRunId: _workflowRunId, ...step }) => step),
  };
}

function writeTestStep(
  state: State,
  run: WorkflowRunRecord,
  sequence: number,
  label: string,
  agent: string,
  status: string,
  detail: string,
  timestamp: string,
) {
  state.workflowSteps.push({
    id: id("workflow-step"), workflowRunId: run.id, tenantId: run.tenantId,
    sequence, label, agent, status, detail: detail.slice(0, 3000), timestamp,
  });
}

export function testWorkflowDefinition(
  state: State,
  context: Context,
  workflowId: string,
  input: WorkflowRunInput,
) {
  requireSalesPersona(state, context);
  const workflow = workflowById(state, context, workflowId);
  const opportunity = findScoped(state.opportunities, input.opportunityId, context);
  const assessed = assess(opportunity);
  const qualifies = assessed.inactivityDays >= workflow.minimumInactivityDays;
  const now = new Date().toISOString();
  const correlationId = id("corr");
  const record: WorkflowRunRecord = {
    id: id("workflow-test"), tenantId: context.tenantId,
    workflowId: workflow.id, workflowName: workflow.name, workflowVersion: workflow.version,
    status: qualifies ? "Test passed" : "Test skipped", synthetic: true, testRun: true,
    opportunityId: opportunity.id, opportunityName: opportunity.name, agentRunId: null,
    approvalId: null, correlationId, error: null, startedAt: now, updatedAt: now,
  };
  state.workflowRuns.push(record);
  const history = state.activities.filter(activity => activity.tenantId === context.tenantId && activity.opportunityId === opportunity.id);
  writeTestStep(state, record, 1, "Retrieve opportunity and activity history", "Opportunity Intelligence", "Completed", `Retrieved ${opportunity.name}, ${history.length} recorded activities, and the synthetic account context.`, now);
  writeTestStep(state, record, 2, "Check inactivity threshold", "Opportunity Intelligence", qualifies ? "Passed" : "Skipped", `${assessed.inactivityDays} full days inactive; configured minimum is ${workflow.minimumInactivityDays} days.`, now);
  if (qualifies) {
    const rec = recommend({ ...assessed, activities: history }, Date.now());
    writeTestStep(state, record, 3, "Explain deal risk and next action", "Opportunity Intelligence", "Completed", `${rec.observedFacts.join(" ")} Suggested: ${rec.nextAction}`, now);
    writeTestStep(state, record, 4, "Draft a grounded follow-up", "Sales Action", "Completed", `${rec.subject}. Draft prepared from supplied CRM fields only.`, now);
    writeTestStep(state, record, 5, "Wait for human approval", "Governance", "Required", "A real run would create an approval request. Test runs never submit one.", now);
    writeTestStep(state, record, 6, "Create simulated CRM activity", "Sales Action", "Not run", "Test mode performs no CRM write and creates no activity.", now);
    writeTestStep(state, record, 7, "Verify saved activity", "Governance", "Not run", "Nothing was written, so no read-back was attempted.", now);
  } else {
    writeTestStep(state, record, 3, "Stop before analysis", "Governance", "Skipped", "The inactivity condition was not met; no draft or approval was created.", now);
  }
  audit(state, context, "workflow.tested", workflow.id, correlationId, qualifies ? "Succeeded" : "Skipped", `Synthetic deterministic test for ${opportunity.id}; no approval or activity created.`);
  return viewRun(state, record);
}

export async function runWorkflowDefinition(
  state: State,
  context: Context,
  workflowId: string,
  input: WorkflowRunInput,
) {
  requireSalesPersona(state, context);
  const workflow = workflowById(state, context, workflowId);
  if (workflow.status !== "active") throw new DomainError(409, "This workflow is paused or disabled. Resume it before starting a run.");
  requireRecoveryAgentsReady(state, context);
  const opportunity = findScoped(state.opportunities, input.opportunityId, context);
  const assessed = assess(opportunity);
  if (assessed.inactivityDays < workflow.minimumInactivityDays) {
    const now = new Date().toISOString();
    const record: WorkflowRunRecord = {
      id: id("workflow-run"), tenantId: context.tenantId,
      workflowId: workflow.id, workflowName: workflow.name, workflowVersion: workflow.version,
      status: "Skipped", synthetic: true, testRun: false,
      opportunityId: opportunity.id, opportunityName: opportunity.name, agentRunId: null,
      approvalId: null, correlationId: id("corr"), error: null, startedAt: now, updatedAt: now,
    };
    state.workflowRuns.push(record);
    writeTestStep(state, record, 1, "Check inactivity threshold", "Opportunity Intelligence", "Skipped", `${assessed.inactivityDays} full days inactive; configured minimum is ${workflow.minimumInactivityDays} days. No approval or activity was created.`, now);
    audit(state, context, "workflow.skipped", workflow.id, record.correlationId, "Skipped", `Opportunity ${opportunity.id} did not meet the configured inactivity threshold.`);
    return viewRun(state, record);
  }
  const { run, opportunity: recoveryOpportunity, reused } = startRecovery(state, context, opportunity.id);
  if (!reused) {
    try {
      finishRecovery(state, context, run, process.env.NODE_ENV === "test" ? recommend(recoveryOpportunity) : await analyse(recoveryOpportunity));
    } catch (error) {
      failRecovery(state, context, run, error instanceof Error ? error.message.slice(0, 500) : "Analysis failed safely");
    }
  }
  const record = syncWorkflowRunFromAgentRun(state, workflow, run);
  return viewRun(state, record);
}

export function syncWorkflowRunForApproval(state: State, approvalId: string) {
  const approval = state.approvals.find(item => item.id === approvalId);
  if (!approval) return;
  const agentRun = state.runs.find(item => item.tenantId === approval.tenantId && item.id === approval.runId);
  if (!agentRun) return;
  const workflowRun = state.workflowRuns.find(item => item.tenantId === approval.tenantId && item.agentRunId === agentRun.id);
  if (!workflowRun) return;
  const definition = state.workflowDefinitions.find(item => item.tenantId === approval.tenantId && item.id === workflowRun.workflowId);
  if (!definition) return;
  syncWorkflowRunFromAgentRun(state, definition, agentRun);
}
