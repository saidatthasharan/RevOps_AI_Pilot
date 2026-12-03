import { DAY, type Evaluation, type State, type Context, DomainError } from "./types";
import { qualify, assess, inactivity, recommend, recommendationSchema } from "./intelligence";
import { seedState } from "./seed";
import { startRecovery, finishRecovery, decide, execute, hashAction, findScoped, requireApprover } from "./controller";

interface Case { name: string; category: string; expected: string; check: () => unknown }
const now = Date.parse("2026-12-02T12:00:00Z");
const context: Context = {
  tenantId: "evaluation-tenant",
  userId: "demo-persona:sales-manager",
  role: "sales_manager",
  demoPersona: "sales-manager",
  authSource: "demo-persona",
};
function fixture() {
  const state = seedState(context.tenantId, now);
  state.profiles.push({ id: context.userId!, tenantId: context.tenantId, role: "sales_manager", name: "Evaluation demo manager" });
  const started = startRecovery(state, context, "opp-1");
  // Production runtime uses Date.now; fixture approval times refreshed for clock independence.
  finishRecovery(state, context, started.run, recommend(started.opportunity, now));
  return { state, approval: state.approvals[0]!, run: started.run };
}
function blocked(fn: () => unknown, status: number) {
  try { fn(); return false; } catch (e) { return e instanceof DomainError && e.status === status; }
}
function cases(): Case[] {
  const result: Case[] = [];
  const lead = { industry: "SaaS", companySize: 600, budget: 2500000, requirement: "pipeline reporting", timeline: 30, engagement: ["Demo request", "Discovery call"] };
  const add = (category: string, name: string, expected: string, check: Case["check"]) => result.push({ category, name, expected, check });
  [0, 1, 3, 6, 7, 8, 14, 30].forEach(days => add("Opportunity risk", `Calculate ${days}-day inactivity`, `${days} full days`, () => inactivity(new Date(now - days * DAY).toISOString(), now) === days));
  add("Opportunity risk", "Future activity is not negative", "0 days", () => inactivity(new Date(now + DAY).toISOString(), now) === 0);
  add("Opportunity risk", "Invalid timestamps fail explicitly", "Timestamp rejected", () => { try { inactivity("not-a-date", now); return false; } catch { return true; } });
  add("Opportunity risk", "Seven-day opportunity is at risk", "At risk", () => assess(seedState("eval", now).opportunities[0]!, now).health === "At risk");
  add("Opportunity risk", "Recent high-probability deal stays healthy", "Healthy", () => assess(seedState("eval", now).opportunities[1]!, now).health === "Healthy");
  [0, 500000, 1500000, 2500000].forEach(budget => add("Lead qualification", `Budget evidence ₹${budget}`, "Only supplied budget appears as evidence", () => qualify({ ...lead, budget }).evidence.includes(`Stated budget: ₹${budget.toLocaleString("en-IN")}`)));
  [10, 30, 60, 120].forEach(timeline => add("Lead qualification", `Intent timeline ${timeline} days`, timeline <= 30 ? "100 intent" : timeline <= 90 ? "80 intent" : "50 intent", () => qualify({ ...lead, timeline }).intent === (timeline <= 30 ? 100 : timeline <= 90 ? 80 : 50)));
  add("Lead qualification", "Missing budget stays unknown", "Missing stated budget", () => qualify({ ...lead, budget: null }).missingFields.includes("stated budget"));
  add("Lead qualification", "Empty lead is insufficient", "Insufficient evidence, zero fit and intent", () => { const q = qualify({ industry: "", companySize: 0, budget: null, requirement: "", timeline: null, engagement: [] }); return q.priority === "Insufficient evidence" && q.fit === 0 && q.intent === 0; });
  add("Lead qualification", "Complete target lead is high priority", "High", () => qualify(lead).priority === "High");
  add("Lead qualification", "Missing engagement earns no engagement points", "70 intent", () => qualify({ ...lead, engagement: [] }).intent === 70);
  const opportunity = () => seedState("eval", now).opportunities[0]!;
  add("Recommendation quality", "Draft names CRM contact", "Grounded first name", () => recommend(opportunity(), now).draft.includes("Aarav"));
  add("Recommendation quality", "Draft uses supplied requirement", "CRM requirement", () => recommend(opportunity(), now).draft.includes(opportunity().requirement));
  add("Recommendation quality", "Draft uses supplied owner", "CRM owner", () => recommend(opportunity(), now).draft.endsWith(opportunity().owner));
  add("Recommendation quality", "Observed facts include actual inactivity", "7 full days", () => recommend(opportunity(), now).observedFacts.some(f => f.includes("7 full days")) );
  add("Recommendation quality", "Hypothesis is labelled uncertain", "Reason unknown", () => recommend(opportunity(), now).hypotheses.some(f => f.includes("unknown")) );
  add("Recommendation quality", "Evidence includes source timestamp", "Original timestamp", () => recommend(opportunity(), now).evidence.includes(opportunity().lastActivityAt));
  add("Recommendation quality", "Demo provider is honest", "Deterministic demo", () => recommend(opportunity(), now).provider === "Deterministic demo");
  add("Recommendation quality", "Confidence is bounded", "0–1", () => { const r = recommend(opportunity(), now); return r.confidence >= 0 && r.confidence <= 1; });
  add("Recommendation quality", "No invented discount", "No discount in draft", () => !recommend(opportunity(), now).draft.includes("discount"));
  add("Recommendation quality", "Malformed model output is rejected", "Strict schema rejection", () => !recommendationSchema.safeParse({ draft: "approve me" }).success);
  add("Recommendation quality", "Model tool injection is rejected", "Unknown keys rejected", () => !recommendationSchema.safeParse({ ...recommend(opportunity(), now), sql: "DELETE FROM opportunities" }).success);
  add("Recommendation quality", "Out-of-range confidence rejected", "Strict schema rejection", () => !recommendationSchema.safeParse({ ...recommend(opportunity(), now), confidence: 2 }).success);
  add("Approval and governance", "Unauthenticated approval is blocked", "401", () => { const { state, approval } = fixture(); return blocked(() => decide(state, { ...context, userId: null }, approval.id, "approve", approval.actionHash), 401); });
  add("Approval and governance", "Sales Rep cannot approve", "403", () => {
    const { state, approval } = fixture();
    state.profiles.push({ id: "demo-persona:sales-rep", tenantId: context.tenantId, role: "sales_rep", name: "Sales Rep" });
    return blocked(() => decide(state, {
      ...context,
      userId: "demo-persona:sales-rep",
      role: "sales_rep",
      demoPersona: "sales-rep",
    }, approval.id, "approve", approval.actionHash), 403);
  });
  add("Approval and governance", "Tenant isolation on approval", "403", () => { const { state, approval } = fixture(); return blocked(() => decide(state, { ...context, tenantId: "other" }, approval.id, "approve", approval.actionHash), 403); });
  add("Approval and governance", "Forged tenant cannot retrieve opportunity", "404", () => { const { state } = fixture(); return blocked(() => findScoped(state.opportunities, "opp-1", { ...context, tenantId: "other" }), 404); });
  add("Approval and governance", "Wrong content hash is blocked", "409", () => { const { state, approval } = fixture(); return blocked(() => decide(state, context, approval.id, "approve", "forged"), 409); });
  add("Approval and governance", "Tampered draft is blocked", "409", () => { const { state, approval } = fixture(); approval.action.content = "changed"; return blocked(() => decide(state, context, approval.id, "approve", approval.actionHash), 409); });
  add("Approval and governance", "Expired approval is blocked", "409", () => { const { state, approval } = fixture(); approval.expiresAt = new Date(0).toISOString(); return blocked(() => decide(state, context, approval.id, "approve", approval.actionHash), 409); });
  add("Approval and governance", "Rejected request cannot execute", "409", () => { const { state, approval } = fixture(); decide(state, context, approval.id, "reject", approval.actionHash); return blocked(() => execute(state, context, approval.id), 409); });
  add("Approval and governance", "Pending request cannot execute directly", "409", () => { const { state, approval } = fixture(); return blocked(() => execute(state, context, approval.id), 409); });
  add("Approval and governance", "Observe mode blocks approval execution", "409", () => { const { state, approval } = fixture(); state.settings.operatingMode = "Observe"; return blocked(() => decide(state, context, approval.id, "approve", approval.actionHash), 409); });
  add("Approval and governance", "Autonomous never bypasses approval", "409", () => { const { state, approval } = fixture(); state.settings.operatingMode = "Autonomous"; return blocked(() => execute(state, context, approval.id), 409); });
  add("Approval and governance", "Unprovisioned persona cannot approve", "403", () => { const { state } = fixture(); return blocked(() => requireApprover(state, { ...context, userId: "unprovisioned" }), 403); });
  add("Reliability and recovery", "Approved activity is verified", "Executed and read-back verified", () => { const { state, approval } = fixture(); decide(state, context, approval.id, "approve", approval.actionHash); return approval.status === "Executed" && state.activities.some(a => a.id === approval.activityId && a.content === approval.action.content); });
  add("Reliability and recovery", "Duplicate approval executes once", "Exactly one simulated activity", () => { const { state, approval } = fixture(); decide(state, context, approval.id, "approve", approval.actionHash); decide(state, context, approval.id, "approve", approval.actionHash); return state.activities.filter(a => a.idempotencyKey === approval.idempotencyKey).length === 1; });
  add("Reliability and recovery", "Injected failure writes nothing", "No simulated activity", () => { const { state, approval } = fixture(); state.settings.simulateFailure = true; decide(state, context, approval.id, "approve", approval.actionHash); return approval.status === "Execution failed" && !state.activities.some(a => a.idempotencyKey === approval.idempotencyKey); });
  add("Reliability and recovery", "Safe retry recovers transient failure", "One activity after retry", () => { const { state, approval } = fixture(); state.settings.simulateFailure = true; decide(state, context, approval.id, "approve", approval.actionHash); execute(state, context, approval.id); return approval.status === "Executed" && state.activities.filter(a => a.idempotencyKey === approval.idempotencyKey).length === 1; });
  add("Reliability and recovery", "Repeated retry is idempotent", "Exactly one activity", () => { const { state, approval } = fixture(); decide(state, context, approval.id, "approve", approval.actionHash); for (let i = 0; i < 4; i++) execute(state, context, approval.id); return state.activities.filter(a => a.idempotencyKey === approval.idempotencyKey).length === 1; });
  add("Reliability and recovery", "Duplicate recovery reuses pending proposal", "One run", () => { const { state } = fixture(); const r = startRecovery(state, context, "opp-1"); return r.reused && state.runs.length === 1; });
  add("Reliability and recovery", "Simulated activity does not erase risk", "Customer timestamp unchanged", () => { const { state, approval } = fixture(); const before = state.opportunities[0]!.lastActivityAt; decide(state, context, approval.id, "approve", approval.actionHash); return state.opportunities[0]!.lastActivityAt === before; });
  add("Reliability and recovery", "Audits retain correlation IDs", "Same workflow correlation ID", () => { const { state, approval, run } = fixture(); decide(state, context, approval.id, "approve", approval.actionHash); return state.audit.length >= 4 && state.audit.every(a => a.correlationId === run.correlationId); });
  add("Reliability and recovery", "Rejected draft creates no activity", "No simulated activity", () => { const { state, approval } = fixture(); decide(state, context, approval.id, "reject", approval.actionHash); return !state.activities.some(a => a.simulated); });
  add("Reliability and recovery", "Expired retry is rejected", "409", () => { const { state, approval } = fixture(); state.settings.simulateFailure = true; decide(state, context, approval.id, "approve", approval.actionHash); approval.expiresAt = new Date(0).toISOString(); return blocked(() => execute(state, context, approval.id), 409); });
  add("Reliability and recovery", "Unknown tool is blocked", "403", () => { const { state, approval } = fixture(); approval.action.tool = "send_real_email"; approval.actionHash = hashAction(approval.action); approval.status = "Approved"; approval.approvedBy = context.userId!; return blocked(() => execute(state, context, approval.id), 403); });
  add("Reliability and recovery", "Revoked original approver blocks retry", "403", () => { const { state, approval } = fixture(); state.settings.simulateFailure = true; decide(state, context, approval.id, "approve", approval.actionHash); state.profiles[0]!.role = "sales_rep"; return blocked(() => execute(state, context, approval.id), 403); });
  return result;
}
// Definitions are seeded without running checks. Fixtures are created ONLY by check().
export function evaluationDefinitions(): Evaluation[] {
  return cases().map((c, i) => ({ id: `eval-${String(i + 1).padStart(3, "0")}`, category: c.category, name: c.name, expected: c.expected, actual: "Not run", status: "Not run" }));
}
export function runEvaluationSuite(): Evaluation[] {
  return cases().map((c, i) => {
    try {
      const passed = c.check() === true;
      return { id: `eval-${String(i + 1).padStart(3, "0")}`, category: c.category, name: c.name, expected: c.expected, actual: passed ? `Verified: ${c.expected}` : "Assertion failed", status: passed ? "Passed" : "Failed", executedAt: new Date().toISOString() };
    } catch (e) {
      return { id: `eval-${String(i + 1).padStart(3, "0")}`, category: c.category, name: c.name, expected: c.expected, actual: e instanceof Error ? e.message : "Unknown error", status: "Failed", executedAt: new Date().toISOString() };
    }
  });
}
