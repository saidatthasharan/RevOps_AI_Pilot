import { createHash, randomUUID } from "node:crypto";
import { DomainError, type State, type Context, type Opportunity, type Recommendation, type Run, type Approval } from "./types";
import { assess, recommendationSchema } from "./intelligence";
import { personaIdentity } from "./demo-personas";

export const id = (prefix: string) => `${prefix}-${randomUUID()}`;
const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
};
// PostgreSQL JSONB reorders object keys. Hash canonical key order so an
// unchanged stored action has the same digest after a database round-trip.
export const hashAction = (action: unknown) => createHash("sha256")
  .update(canonicalJson(action))
  .digest("hex");
export const TOOL_REGISTRY = Object.freeze({
  retrieve_crm_context: { protected: false, simulated: true },
  create_simulated_crm_activity: { protected: true, simulated: true },
  verify_simulated_crm_activity: { protected: false, simulated: true },
});
export function requireTenant(state: State, context: Context) {
  if (state.tenantId !== context.tenantId) throw new DomainError(403, "Tenant access denied");
}
export function requireSalesPersona(state: State, context: Context) {
  requireTenant(state, context);
  if (context.authSource !== "demo-persona" || !context.demoPersona || !context.userId) {
    throw new DomainError(401, "Choose a Sales Rep or Sales Manager demo persona first");
  }
  const expected = personaIdentity(context.demoPersona);
  if (context.userId !== expected.userId || context.role !== expected.role) {
    throw new DomainError(403, "Demo persona does not match the server-issued role");
  }
  const member = state.profiles.find(p => p.id === context.userId && p.tenantId === context.tenantId);
  if (!member || member.role !== expected.role) throw new DomainError(403, "Selected demo persona is not provisioned");
}
export function requireApprover(state: State, context: Context) {
  requireSalesPersona(state, context);
  if (context.demoPersona !== "sales-manager" || context.role !== "sales_manager") {
    throw new DomainError(403, "Only the designated Sales Manager demo persona can approve");
  }
}
export function findScoped<T extends { id: string; tenantId: string }>(records: T[], recordId: string, context: Context): T {
  const record = records.find(r => r.id === recordId && r.tenantId === context.tenantId);
  if (!record) throw new DomainError(404, "Record not found in your tenant");
  return record;
}
export function audit(state: State, context: Context, action: string, entityId: string, correlationId: string, status: string, detail: string) {
  state.audit.push({ id: id("audit"), tenantId: context.tenantId, timestamp: new Date().toISOString(), actor: context.userId ? `User ${context.userId.slice(-8)}` : "Demo visitor", action, entityId, correlationId, status, detail });
}
function step(run: Run, agent: string, label: string, input: string, output: string, status = "Completed") {
  run.updatedAt = new Date().toISOString();
  run.timeline.push({ id: id("step"), agent, label, input, output, status, timestamp: run.updatedAt });
}
function tool(state: State, run: Run, name: keyof typeof TOOL_REGISTRY, input: string, output: string, status = "Succeeded", attempts = 1) {
  state.tools.push({ id: id("tool"), tenantId: state.tenantId, runId: run.id, correlationId: run.correlationId, tool: name, input, output, status, attempts, timestamp: new Date().toISOString() });
}
export function startRecovery(state: State, context: Context, opportunityId: string): { run: State["runs"][number]; opportunity: Opportunity; reused: boolean } {
  requireSalesPersona(state, context);
  const opportunity = findScoped(state.opportunities, opportunityId, context);
  const active = state.runs.find(r => r.tenantId === context.tenantId && r.opportunityId === opportunityId && ["Running", "Pending approval", "Execution failed"].includes(r.status));
  if (active) {
    const approval = state.approvals.find(a => a.id === active.approvalId);
    if (!approval || Date.parse(approval.expiresAt) > Date.now()) return { run: active, opportunity, reused: true };
    approval.status = "Expired"; active.status = "Expired";
    audit(state, context, "approval.expired", approval.id, active.correlationId, "Blocked", "A fresh recovery proposal is required.");
  }
  const at = new Date().toISOString();
  const run: State["runs"][number] = { id: id("run"), tenantId: context.tenantId, correlationId: id("corr"), opportunityId, opportunityName: opportunity.name, status: "Running", provider: process.env.GEMINI_API_KEY ? "Gemini" : "Deterministic demo", startedAt: at, updatedAt: at, timeline: [] };
  state.runs.push(run);
  const account = findScoped(state.accounts, opportunity.accountId, context);
  const history = state.activities.filter(a => a.tenantId === context.tenantId && a.opportunityId === opportunityId);
  step(run, "Opportunity Intelligence", "Retrieve CRM context", opportunityId, `${account.name}; ${history.length} recorded activities; ₹${opportunity.value.toLocaleString("en-IN")}.`);
  tool(state, run, "retrieve_crm_context", opportunityId, `Retrieved account ${account.id}, opportunity and ${history.length} activities.`);
  const risk = assess(opportunity);
  step(run, "Opportunity Intelligence", "Calculate inactivity", `Last customer activity ${opportunity.lastActivityAt}`, `${risk.inactivityDays} full days inactive; ${risk.riskReasons.join(" ") || "No deterministic risk flag."}`);
  audit(state, context, "recovery.started", opportunityId, run.correlationId, "Succeeded", "Synthetic context retrieved. No protected action executed.");
  return { run, opportunity: { ...risk, activities: history }, reused: false };
}
export function finishRecovery(state: State, context: Context, run: Run, rawRecommendation: unknown) {
  requireSalesPersona(state, context);
  const rec: Recommendation = recommendationSchema.parse(rawRecommendation);
  const opportunity = findScoped(state.opportunities, run.opportunityId, context);
  run.recommendation = rec;
  run.provider = rec.provider;
  state.recommendations.push({ ...rec, tenantId: context.tenantId, id: id("rec"), runId: run.id });
  step(run, "Opportunity Intelligence", "Analyse risks", rec.observedFacts.join("\n"), `Facts and hypotheses separated. ${rec.hypotheses.join(" ")}`);
  step(run, "Sales Action", "Recommend next-best action", rec.evidence.join("\n"), rec.nextAction);
  step(run, "Sales Action", "Draft contextual follow-up", opportunity.requirement, `${rec.subject}\n\n${rec.draft}`);
  const action: Approval["action"] = { tool: "create_simulated_crm_activity", opportunityId: opportunity.id, recipient: opportunity.email, subject: rec.subject, content: rec.draft, simulated: true };
  const now = Date.now();
  const approval: State["approvals"][number] = {
    id: id("approval"), tenantId: context.tenantId, runId: run.id, opportunityId: opportunity.id, opportunityName: opportunity.name, account: opportunity.account, value: opportunity.value,
    status: "Pending", createdAt: new Date(now).toISOString(), expiresAt: new Date(now + 24 * 3600000).toISOString(), actionHash: hashAction(action), action, evidence: rec.evidence,
    idempotencyKey: `recovery:${run.id}`, outcome: "Awaiting authenticated human approval. No email will be sent.",
  };
  state.approvals.push(approval);
  run.approvalId = approval.id;
  run.status = "Pending approval";
  step(run, "Governance", "Require human approval", `Action SHA-256: ${approval.actionHash}`, "Protected action is bound to this exact draft and expires after 24 hours. Confidence does not grant permission.", "Pending");
  audit(state, context, "approval.requested", approval.id, run.correlationId, "Pending", "Exact simulated CRM action stored with content hash and idempotency key.");
  return run;
}
export function failRecovery(state: State, context: Context, run: Run, message: string) {
  run.status = "Failed"; run.error = message;
  step(run, "Governance", "Analysis failed safely", run.opportunityId, message, "Failed");
  audit(state, context, "recovery.failed", run.id, run.correlationId, "Failed", message);
}
export function decide(state: State, context: Context, approvalId: string, decision: "approve" | "reject", actionHash: string, reason = "", now = Date.now()) {
  requireApprover(state, context);
  const approval = findScoped(state.approvals, approvalId, context);
  const run = findScoped(state.runs, approval.runId, context);
  if (actionHash !== approval.actionHash || hashAction(approval.action) !== approval.actionHash) throw new DomainError(409, "Proposed action changed; approval hash does not match");
  if (approval.status === "Executed" && decision === "approve") return approval;
  if (approval.status !== "Pending") throw new DomainError(409, `Approval is ${approval.status}; no execution permitted`);
  if (Date.parse(approval.expiresAt) <= now) {
    approval.status = "Expired"; run.status = "Expired";
    audit(state, context, "approval.expired", approval.id, run.correlationId, "Blocked", "Approval has expired; create a new recovery proposal.");
    throw new DomainError(409, "Approval has expired");
  }
  if (decision === "approve" && state.settings.operatingMode === "Observe") throw new DomainError(409, "Observe mode blocks protected actions. Choose Approve mode first.");
  approval.decidedAt = new Date(now).toISOString();
  approval.approvedBy = context.userId!;
  approval.status = decision === "approve" ? "Approved" : "Rejected";
  audit(state, context, `approval.${decision === "approve" ? "approved" : "rejected"}`, approval.id, run.correlationId, approval.status, `${approval.actionHash}; ${reason || "No reviewer note."}`);
  const gate = run.timeline.find(t => t.label === "Require human approval");
  if (gate) { gate.status = approval.status; gate.output = `Decision by authenticated approver; ${reason || "no note"}`; gate.timestamp = approval.decidedAt; }
  if (decision === "reject") {
    approval.outcome = "Rejected by human reviewer. Nothing executed.";
    run.status = "Rejected";
    step(run, "Governance", "Action rejected", approval.id, approval.outcome, "Rejected");
    return approval;
  }
  return execute(state, context, approvalId, now);
}
// Narrow tool executor. Never accepts an arbitrary tool name, SQL or a model plan.
export function execute(state: State, context: Context, approvalId: string, now = Date.now()) {
  requireApprover(state, context);
  const approval = findScoped(state.approvals, approvalId, context);
  const run = findScoped(state.runs, approval.runId, context);
  if (approval.status === "Executed") return approval;
  if (!["Approved", "Execution failed"].includes(approval.status) || !approval.approvedBy) throw new DomainError(409, "A valid human approval is required");
  if (!state.profiles.some(p => p.tenantId === context.tenantId && p.id === approval.approvedBy && p.role === "sales_manager")) throw new DomainError(403, "Original demo approver no longer authorised");
  if (Date.parse(approval.expiresAt) <= now) { approval.status = "Expired"; run.status = "Expired"; throw new DomainError(409, "Approval has expired"); }
  if (state.settings.operatingMode === "Observe") throw new DomainError(409, "Observe mode blocks execution");
  if (hashAction(approval.action) !== approval.actionHash) throw new DomainError(409, "Action integrity check failed");
  if (approval.action.tool !== "create_simulated_crm_activity" || approval.action.simulated !== true) throw new DomainError(403, "Tool not permitted");
  const opp = findScoped(state.opportunities, approval.action.opportunityId, context);
  if (opp.id !== approval.opportunityId || approval.action.recipient !== opp.email) throw new DomainError(409, "Action target mismatch");
  const attempts = state.tools.filter(t => t.runId === run.id && t.tool === "create_simulated_crm_activity").length + 1;
  const prior = state.activities.find(a => a.tenantId === context.tenantId && a.idempotencyKey === approval.idempotencyKey);
  if (!prior && state.settings.simulateFailure && attempts === 1) {
    approval.status = "Execution failed"; approval.outcome = "Injected transient CRM failure before write. Safe to retry; no activity created.";
    run.status = "Execution failed";
    tool(state, run, "create_simulated_crm_activity", approval.actionHash, approval.outcome, "Failed", attempts);
    step(run, "Sales Action", "Execute simulated CRM activity", approval.actionHash, approval.outcome, "Failed");
    audit(state, context, "tool.failed", approval.id, run.correlationId, "Failed", approval.outcome);
    return approval;
  }
  const activity = prior ?? { id: id("activity"), tenantId: context.tenantId, opportunityId: opp.id, type: "Simulated follow-up", subject: approval.action.subject, content: approval.action.content, timestamp: new Date(now).toISOString(), simulated: true, idempotencyKey: approval.idempotencyKey };
  if (!prior) state.activities.push(activity);
  tool(state, run, "create_simulated_crm_activity", approval.actionHash, `${prior ? "Existing" : "Created"} simulated activity ${activity.id}. No email sent.`, "Succeeded", attempts);
  step(run, "Sales Action", "Execute simulated CRM activity", approval.actionHash, `Simulated CRM activity ${activity.id}; idempotency key ${approval.idempotencyKey}. No message sent.`);
  const verified = state.activities.find(a => a.tenantId === context.tenantId && a.id === activity.id);
  if (!verified || verified.content !== approval.action.content || verified.subject !== approval.action.subject || verified.idempotencyKey !== approval.idempotencyKey) throw new Error("Activity verification failed");
  tool(state, run, "verify_simulated_crm_activity", activity.id, "Read-back verified content, subject, tenant and idempotency key.");
  step(run, "Governance", "Verify activity and record audit", activity.id, "Read-back verification passed. Customer inactivity remains unchanged because a simulated note is not a customer response.");
  approval.activityId = activity.id; approval.status = "Executed"; approval.outcome = "Simulated CRM activity created and verified. No email sent; no external CRM modified.";
  run.status = "Completed";
  audit(state, context, attempts > 1 ? "tool.retry_succeeded" : "activity.verified", activity.id, run.correlationId, "Succeeded", approval.outcome);
  return approval;
}
