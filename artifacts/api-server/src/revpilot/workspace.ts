import { DAY, type State, type Context, type Workspace } from "./types";
import { assess } from "./intelligence";

export function workspace(state: State, context: Context): Workspace {
  const opportunities = state.opportunities.filter(o => o.tenantId === context.tenantId).map(o => assess({ ...o, activities: state.activities.filter(a => a.tenantId === context.tenantId && a.opportunityId === o.id).sort((a, b) => a.timestamp.localeCompare(b.timestamp)) }));
  const pipelineValue = opportunities.reduce((s, o) => s + o.value, 0);
  const weightedForecast = opportunities.reduce((s, o) => s + o.value * o.probability, 0);
  const atRisk = opportunities.filter(o => o.health === "At risk");
  const pending = state.approvals.filter(a => a.tenantId === context.tenantId && a.status === "Pending").length;
  const forTenant = <T extends { tenantId: string }>(rows: T[]) => rows.filter(r => r.tenantId === context.tenantId);
  const provider = process.env.GEMINI_API_KEY ? "Gemini" : "Deterministic demo";
  const persona = context.demoPersona ? state.profiles.find(p => p.id === context.userId && p.tenantId === context.tenantId) : undefined;
  return {
    tenantName: state.name, demoAsOf: state.seededAt, authenticated: false,
    canApprove: Boolean(context.authSource === "demo-persona" && context.demoPersona === "sales-manager" && persona?.role === "sales_manager"),
    userName: persona?.name ?? "Demo visitor", demoPersona: context.demoPersona,
    settings: { ...state.settings, provider, geminiConfigured: Boolean(process.env.GEMINI_API_KEY) },
    dashboard: {
      pipelineValue, weightedForecast, openOpportunities: opportunities.length, atRiskDeals: atRisk.length, revenueAtRisk: atRisk.reduce((s, o) => s + o.value, 0),
      followUpBacklog: Math.max(pending, opportunities.filter(o => o.inactivityDays >= 7).length),
      // Explicit synthetic historical snapshots, not claimed as measured performance.
      trends: [0.62, 0.67, 0.65, 0.73, 0.78, 0.76, 0.83, 0.88, 0.86, 0.94, 0.96, 1].map((factor, i) => ({
        date: new Date(Date.parse(state.seededAt) - (11 - i) * DAY * 7).toISOString(), pipeline: Math.round(pipelineValue * factor), forecast: Math.round(weightedForecast * factor),
      })),
      stages: ["Qualification", "Discovery", "Proposal", "Negotiation"].map(stage => ({ stage, count: opportunities.filter(o => o.stage === stage).length, value: opportunities.filter(o => o.stage === stage).reduce((s, o) => s + o.value, 0) })),
    },
    opportunities, leads: forTenant(state.leads), runs: [...forTenant(state.runs)].reverse(), approvals: [...forTenant(state.approvals)].reverse().map(a => a.status === "Pending" && Date.parse(a.expiresAt) <= Date.now() ? { ...a, status: "Expired", outcome: "Approval expired. Generate a new proposal." } : a),
    audit: [...forTenant(state.audit)].reverse(), toolExecutions: [...forTenant(state.tools)].reverse(), evaluations: forTenant(state.evaluations),
  };
}
