import { Router, type Request, type Response, type NextFunction, type IRouter } from "express";
import { z } from "zod";
import {
  CreateIntegrationActionBody,
  CreateIntegrationActionResponse,
  CreateWorkflowDefinitionBody,
  CreateWorkflowDefinitionResponse,
  DecideIntegrationActionBody,
  DecideIntegrationActionParams,
  DecideIntegrationActionResponse,
  GetIntegrationsResponse,
  GetOperationsWorkspaceResponse,
  GetWorkspaceResponse,
  QualifyLeadParams,
  QualifyLeadResponse,
  RecoverOpportunityParams,
  RecoverOpportunityResponse,
  RetryExecutionParams,
  RetryExecutionResponse,
  RetryIntegrationActionParams,
  RetryIntegrationActionResponse,
  RunEvaluationsResponse,
  RunWorkflowDefinitionBody,
  RunWorkflowDefinitionParams,
  RunWorkflowDefinitionResponse,
  SelectDemoPersonaBody,
  SelectDemoPersonaResponse,
  SaveMyMarkSetupBody,
  SaveMyMarkSetupResponse,
  TestIntegrationParams,
  TestIntegrationResponse,
  TestWorkflowDefinitionBody,
  TestWorkflowDefinitionParams,
  TestWorkflowDefinitionResponse,
  UpdateAgentConfigurationBody,
  UpdateAgentConfigurationParams,
  UpdateAgentConfigurationResponse,
  UpdateBusinessConfigBody,
  UpdateBusinessConfigResponse,
  UpdateIntegrationBody,
  UpdateIntegrationParams,
  UpdateIntegrationResponse,
  UpdateWorkflowDefinitionBody,
  UpdateWorkflowDefinitionParams,
  UpdateWorkflowDefinitionResponse,
  DecideApprovalParams,
  DecideApprovalBody,
  DecideApprovalResponse,
  UpdateSettingsBody,
  UpdateSettingsResponse,
} from "@workspace/api-zod";
import { DEMO_TENANT, DomainError, type Context, type DemoPersona } from "../revpilot/types";
import { withState } from "../revpilot/repository";
import { workspace } from "../revpilot/workspace";
import { audit, decide, execute, failRecovery, findScoped, finishRecovery, requireApprover, requireSalesPersona, startRecovery } from "../revpilot/controller";
import { analyse, qualify } from "../revpilot/intelligence";
import { runEvaluationSuite } from "../revpilot/evaluations";
import {
  createIntegrationAction,
  decideIntegrationAction,
  executeMockIntegrationAction,
  getIntegrations,
  saveIntegrationPreference,
  saveMyMarkSetup,
  testMockConnector,
  updateBusinessConfig,
} from "../revpilot/integrations";
import { demoModeEnabled, issueDemoPersona, personaIdentity, readDemoPersona, type DemoPersonaId } from "../revpilot/demo-personas";
import {
  createWorkflowDefinition,
  getOperationsWorkspace,
  requireRecoveryAgentsReady,
  runWorkflowDefinition,
  syncWorkflowRunForApproval,
  syncWorkflowRunFromAgentRun,
  testWorkflowDefinition,
  updateAgentConfiguration,
  updateWorkflowDefinition,
} from "../revpilot/orchestration";

const router: IRouter = Router();
const context = (req: Request): Context => {
  const persona = readDemoPersona(req);
  const identity = persona ? personaIdentity(persona) : null;
  return {
    tenantId: DEMO_TENANT,
    userId: identity?.userId ?? null,
    role: identity?.role ?? "sales_rep",
    demoPersona: persona,
    authSource: identity ? "demo-persona" : "anonymous",
  };
};
// Only synthetic demo personas can submit demo writes; Clerk identity is not used for role grants.
// Bound public mutation rate: 30 per minute/IP. Production needs a distributed limiter.
const windows = new Map<string, { count: number; until: number }>();
router.use("/revpilot", (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "GET") { next(); return; }
  const origin = req.get("origin");
  const expectedHost = req.get("x-forwarded-host")?.split(",")[0]?.trim() || req.get("host");
  if (origin) {
    try { if (new URL(origin).host !== expectedHost) { res.status(403).json({ error: "Cross-origin mutation blocked" }); return; } }
    catch { res.status(403).json({ error: "Invalid request origin" }); return; }
  }
  const key = req.ip ?? "demo";
  const at = Date.now();
  const entry = windows.get(key);
  if (windows.size > 10000) for (const [ip, value] of windows) if (value.until <= at) windows.delete(ip);
  const current = entry && entry.until > at ? entry : { count: 0, until: at + 60000 };
  current.count++; windows.set(key, current);
  if (current.count > 30) { res.status(429).json({ error: "Demo request limit reached. Try again in a minute." }); return; }
  next();
});
router.use("/revpilot", (_req, res, next) => {
  if (!demoModeEnabled()) {
    res.status(503).json({ error: "The shared synthetic demo workspace is disabled outside demo mode. Production tenant onboarding is not configured." });
    return;
  }
  next();
});
router.post("/revpilot/demo-persona", (req: Request, res: Response): void => {
  const body = SelectDemoPersonaBody.strict().parse(req.body);
  const persona = body.persona as DemoPersona | null;
  if (!issueDemoPersona(req, res, persona)) {
    res.status(503).json({ error: "Demo personas are unavailable. Configure SESSION_SECRET and enable demo mode." });
    return;
  }
  const label = persona ? personaIdentity(persona as DemoPersonaId).label : "No persona selected";
  res.json(SelectDemoPersonaResponse.parse({
    demoPersona: persona,
    roleLabel: label,
    notice: "This signed demo persona simulates a role for synthetic practice actions only. It is not production authentication or tenant authorization.",
  }));
});
router.get("/revpilot/operations", async (req, res): Promise<void> => {
  const ctx = context(req);
  res.json(await withState(ctx, state => GetOperationsWorkspaceResponse.parse(getOperationsWorkspace(state, ctx))));
});
router.patch("/revpilot/agents/:agentId", async (req, res): Promise<void> => {
  const ctx = context(req);
  const params = UpdateAgentConfigurationParams.parse(req.params);
  const body = UpdateAgentConfigurationBody.strict().parse(req.body);
  res.json(await withState(ctx, state => UpdateAgentConfigurationResponse.parse(updateAgentConfiguration(state, ctx, params.agentId, body))));
});
router.post("/revpilot/workflows", async (req, res): Promise<void> => {
  const ctx = context(req);
  const body = CreateWorkflowDefinitionBody.strict().parse(req.body);
  const result = await withState(ctx, state => CreateWorkflowDefinitionResponse.parse(createWorkflowDefinition(state, ctx, body)));
  res.status(201).json(result);
});
router.patch("/revpilot/workflows/:workflowId", async (req, res): Promise<void> => {
  const ctx = context(req);
  const params = UpdateWorkflowDefinitionParams.parse(req.params);
  const body = UpdateWorkflowDefinitionBody.strict().parse(req.body);
  res.json(await withState(ctx, state => UpdateWorkflowDefinitionResponse.parse(updateWorkflowDefinition(state, ctx, params.workflowId, body))));
});
router.post("/revpilot/workflows/:workflowId/test", async (req, res): Promise<void> => {
  const ctx = context(req);
  const params = TestWorkflowDefinitionParams.parse(req.params);
  const body = TestWorkflowDefinitionBody.strict().parse(req.body);
  res.json(await withState(ctx, state => TestWorkflowDefinitionResponse.parse(testWorkflowDefinition(state, ctx, params.workflowId, body))));
});
router.post("/revpilot/workflows/:workflowId/run", async (req, res): Promise<void> => {
  const ctx = context(req);
  const params = RunWorkflowDefinitionParams.parse(req.params);
  const body = RunWorkflowDefinitionBody.strict().parse(req.body);
  res.json(await withState(ctx, async state => RunWorkflowDefinitionResponse.parse(await runWorkflowDefinition(state, ctx, params.workflowId, body))));
});
router.get("/revpilot/workspace", async (req, res): Promise<void> => {
  const ctx = context(req);
  res.json(await withState(ctx, state => GetWorkspaceResponse.parse(workspace(state, ctx))));
});
router.get("/revpilot/integrations", async (req, res): Promise<void> => {
  const ctx = context(req);
  res.json(await withState(ctx, state => GetIntegrationsResponse.parse(getIntegrations(state, ctx))));
});
router.patch("/revpilot/integrations/mymark/setup", async (req, res): Promise<void> => {
  const ctx = context(req);
  const body = SaveMyMarkSetupBody.strict().parse(req.body);
  res.json(await withState(ctx, state => SaveMyMarkSetupResponse.parse(saveMyMarkSetup(state, ctx, body))));
});
router.patch("/revpilot/integrations/:connectorId", async (req, res): Promise<void> => {
  const ctx = context(req);
  const params = UpdateIntegrationParams.parse(req.params);
  const body = UpdateIntegrationBody.strict().parse(req.body);
  res.json(await withState(ctx, state => UpdateIntegrationResponse.parse(saveIntegrationPreference(state, ctx, params.connectorId, body))));
});
router.post("/revpilot/integrations/:connectorId/test", async (req, res): Promise<void> => {
  const ctx = context(req);
  const params = TestIntegrationParams.parse(req.params);
  res.json(await withState(ctx, state => TestIntegrationResponse.parse(testMockConnector(state, ctx, params.connectorId))));
});
router.post("/revpilot/integration-actions", async (req, res): Promise<void> => {
  const ctx = context(req);
  const body = CreateIntegrationActionBody.strict().parse(req.body);
  res.json(await withState(ctx, state => CreateIntegrationActionResponse.parse(createIntegrationAction(state, ctx, body))));
});
router.post("/revpilot/integration-actions/:id/decision", async (req, res): Promise<void> => {
  const ctx = context(req);
  const params = DecideIntegrationActionParams.parse(req.params);
  const body = DecideIntegrationActionBody.strict().parse(req.body);
  res.json(await withState(ctx, state => DecideIntegrationActionResponse.parse(decideIntegrationAction(state, ctx, params.id, body.decision, body.payloadHash, body.reason))));
});
router.post("/revpilot/integration-actions/:id/retry", async (req, res): Promise<void> => {
  const ctx = context(req);
  const params = RetryIntegrationActionParams.parse(req.params);
  res.json(await withState(ctx, state => RetryIntegrationActionResponse.parse(executeMockIntegrationAction(state, ctx, params.id))));
});
router.patch("/revpilot/business-config", async (req, res): Promise<void> => {
  const ctx = context(req);
  const body = UpdateBusinessConfigBody.strict().parse(req.body);
  res.json(await withState(ctx, state => UpdateBusinessConfigResponse.parse(updateBusinessConfig(state, ctx, body))));
});
router.post("/revpilot/leads/:id/qualify", async (req, res): Promise<void> => {
  const ctx = context(req); const params = QualifyLeadParams.parse(req.params);
  res.json(await withState(ctx, state => {
    requireSalesPersona(state, ctx);
    const lead = findScoped(state.leads, params.id, ctx);
    lead.qualification = qualify(lead);
    const at = new Date().toISOString();
    const runId = `lead-run-${crypto.randomUUID()}`;
    const correlationId = `corr-${crypto.randomUUID()}`;
    state.runs.push({ id: runId, tenantId: ctx.tenantId, correlationId, opportunityId: "", opportunityName: `Qualify ${lead.company}`, status: "Completed", provider: "Deterministic demo", startedAt: at, updatedAt: at, timeline: [{ id: crypto.randomUUID(), agent: "Lead Intelligence", label: "Qualify synthetic lead", timestamp: at, status: "Completed", input: JSON.stringify({ industry: lead.industry, companySize: lead.companySize, budget: lead.budget, requirement: lead.requirement, timeline: lead.timeline, engagement: lead.engagement }), output: JSON.stringify(lead.qualification) }] });
    audit(state, ctx, "lead.qualified", lead.id, correlationId, "Succeeded", `${lead.qualification.priority}; scores grounded only in supplied fields.`);
    return QualifyLeadResponse.parse(lead);
  }));
});
router.post("/revpilot/opportunities/:id/recover", async (req, res): Promise<void> => {
  const ctx = context(req); const params = RecoverOpportunityParams.parse(req.params);
  res.json(await withState(ctx, async state => {
    requireSalesPersona(state, ctx);
    const workflow = state.workflowDefinitions.find(item => item.tenantId === ctx.tenantId && item.id === "workflow-stalled-recovery");
    if (!workflow || workflow.status !== "active") throw new DomainError(409, "The stalled-opportunity workflow is paused or disabled.");
    requireRecoveryAgentsReady(state, ctx);
    const { run, opportunity, reused } = startRecovery(state, ctx, params.id);
    if (!reused) {
      try { finishRecovery(state, ctx, run, await analyse(opportunity)); }
      catch (e) { failRecovery(state, ctx, run, e instanceof Error ? e.message.slice(0, 500) : "Analysis failed safely"); }
    }
    syncWorkflowRunFromAgentRun(state, workflow, run);
    return RecoverOpportunityResponse.parse(run);
  }));
});
router.post("/revpilot/approvals/:id/decision", async (req, res): Promise<void> => {
  const ctx = context(req); const params = DecideApprovalParams.parse(req.params);
  const body = DecideApprovalBody.strict().parse(req.body);
  res.json(await withState(ctx, state => {
    const approval = decide(state, ctx, params.id, body.decision, body.actionHash, body.reason);
    syncWorkflowRunForApproval(state, approval.id);
    return DecideApprovalResponse.parse(approval);
  }));
});
router.post("/revpilot/approvals/:id/retry", async (req, res): Promise<void> => {
  const ctx = context(req); const params = RetryExecutionParams.parse(req.params);
  res.json(await withState(ctx, state => {
    const approval = execute(state, ctx, params.id);
    syncWorkflowRunForApproval(state, approval.id);
    return RetryExecutionResponse.parse(approval);
  }));
});
router.patch("/revpilot/settings", async (req, res): Promise<void> => {
  const ctx = context(req); const body = UpdateSettingsBody.strict().parse(req.body);
  res.json(await withState(ctx, state => {
    requireApprover(state, ctx);
    state.settings.operatingMode = body.operatingMode;
    state.settings.simulateFailure = body.simulateFailure;
    audit(state, ctx, "settings.updated", "demo-settings", "configuration", "Succeeded", `Mode ${body.operatingMode}; first-write failure injection ${body.simulateFailure}. Approval is always required.`);
    return UpdateSettingsResponse.parse(workspace(state, ctx).settings);
  }));
});
router.post("/revpilot/evaluations/run", async (req, res): Promise<void> => {
  const ctx = context(req);
  res.json(await withState(ctx, state => {
    requireSalesPersona(state, ctx);
    const results = runEvaluationSuite();
    state.evaluations = results.map(r => ({ ...r, tenantId: ctx.tenantId }));
    audit(state, ctx, "evaluations.executed", "suite", `eval-${crypto.randomUUID()}`, results.every(r => r.status === "Passed") ? "Succeeded" : "Failed", `${results.filter(r => r.status === "Passed").length}/${results.length} isolated deterministic checks passed. No external APIs called.`);
    return RunEvaluationsResponse.parse(results);
  }));
});
router.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof DomainError) { res.status(error.status).json({ error: error.message }); return; }
  if (error instanceof z.ZodError) { res.status(400).json({ error: "Invalid request or schema mismatch", details: error.issues.map(i => ({ path: i.path, message: i.message })) }); return; }
  req.log.error({ error: error instanceof Error ? error.message : "Unknown server error" }, "RevPilot request failed");
  res.status(500).json({ error: "The operation failed safely. No external action was taken." });
});
export default router;
