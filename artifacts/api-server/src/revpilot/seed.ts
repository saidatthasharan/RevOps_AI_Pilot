import { DAY, DEMO_TENANT, type State, type Lead, type Opportunity } from "./types";
import { assess, qualify } from "./intelligence";
import { evaluationDefinitions } from "./evaluations";
import { initialBusinessConfig } from "./integrations";

export function seedState(tenantId = DEMO_TENANT, now = Date.now()): State {
  const timestamp = new Date(now).toISOString();
  const companyData = [
    ["Meridian Technologies", "SaaS", "Revenue Intelligence Platform", "Aarav Mehta", "Priya Sharma", "Proposal", 2500000, 0.65, 7, "pipeline visibility and automated sales reporting"],
    ["Nexa Financial", "Financial Services", "Enterprise Revenue Suite", "Ishita Rao", "Rohan Kapoor", "Negotiation", 4800000, 0.8, 2, "revenue forecasting across regional teams"],
    ["Vertex Manufacturing", "Manufacturing", "Sales Operations Transformation", "Kabir Sethi", "Priya Sharma", "Discovery", 1800000, 0.35, 9, "centralised opportunity tracking"],
    ["CloudScale Systems", "Technology", "Revenue Operations Rollout", "Ananya Iyer", "Arjun Nair", "Qualification", 3200000, 0.25, 3, "lead qualification and follow-up consistency"],
    ["Lumina Health", "Healthcare", "Growth Intelligence Programme", "Vikram Shah", "Rohan Kapoor", "Proposal", 1600000, 0.6, 5, "sales activity reporting"],
    ["Orbit Logistics", "Logistics", "Pipeline Automation", "Diya Menon", "Arjun Nair", "Negotiation", 3600000, 0.75, 8, "account-level forecasting"],
    ["Prism Analytics", "SaaS", "RevOps Enterprise Expansion", "Riya Desai", "Priya Sharma", "Discovery", 2200000, 0.4, 1, "CRM data quality and pipeline reviews"],
    ["Evergreen Retail", "Retail", "Sales Enablement Pilot", "Neel Joshi", "Rohan Kapoor", "Qualification", 1200000, 0.2, 12, "regional sales visibility"],
  ] as const;
  const accounts = companyData.map((c, i) => ({ id: `account-${i + 1}`, tenantId, name: c[0], industry: c[1], requirement: c[9] }));
  const opportunities = companyData.map((c, i) => {
    const lastActivityAt = new Date(now - c[8] * DAY - 60000).toISOString();
    const opp: Opportunity = {
      id: `opp-${i + 1}`, name: c[2], account: c[0], accountId: `account-${i + 1}`, contact: c[3],
      email: `${c[3].toLowerCase().replaceAll(" ", ".")}@${c[0].split(" ")[0].toLowerCase()}.example`,
      owner: c[4], industry: c[1], value: c[6], stage: c[5], probability: c[7],
      closeDate: new Date(now + (i === 7 ? -3 : 14 + i * 3) * DAY).toISOString(), lastActivityAt,
      inactivityDays: c[8], health: "Healthy", riskReasons: [], requirement: c[9],
      activities: [
        { id: `history-${i + 1}-1`, opportunityId: `opp-${i + 1}`, type: "Discovery call", subject: "Requirements discovery", content: `${c[3]} discussed ${c[9]}. No commitment or approved budget was confirmed in this call.`, timestamp: new Date(now - (c[8] + 5) * DAY).toISOString(), simulated: false },
        { id: `history-${i + 1}-2`, opportunityId: `opp-${i + 1}`, type: "Meeting", subject: "Solution review", content: `Reviewed ${c[9]} with ${c[3]}. Awaiting confirmation of next steps.`, timestamp: lastActivityAt, simulated: false },
      ],
    };
    return { ...assess(opp, now), tenantId };
  });
  const leads = companyData.concat([]).map((c, i) => {
    const lead = {
      id: `lead-${i + 1}`, name: c[3], title: ["VP, Revenue Operations", "Chief Revenue Officer", "Director of Sales", "Head of Growth"][i % 4]!,
      company: c[0], industry: c[1], companySize: [650, 1200, 420, 180, 800, 320, 240, 90][i]!,
      budget: i === 4 || i === 7 ? null : c[6], requirement: i === 7 ? "" : c[9], timeline: i === 7 ? null : [30, 45, 90, 20, 60, 25, 30, 120][i]!,
      engagement: i === 7 ? [] : ["Attended requirements call", ...(i % 2 === 0 ? ["Requested product overview"] : [])], source: ["Inbound demo", "Partner referral", "Webinar", "Website"][i % 4]!,
    };
    return { ...lead, qualification: qualify(lead), tenantId } satisfies State["leads"][number];
  });
  return {
    tenantId, name: "Acme Revenue Labs", seededAt: timestamp,
    settings: { operatingMode: "Approve", simulateFailure: false, demoMode: true, provider: "Deterministic demo", geminiConfigured: false, approvalRequired: true, crmConnected: false,
      limitations: ["All companies, contacts, amounts and historical activity are fictional.", "All CRM writes are simulated records; no emails are sent.", "Demo personas are a signed role simulation, not production authentication or tenant authorization.", "The shared demo workspace does not provide customer tenant isolation.", "Autonomous mode never bypasses human approval. Observe mode blocks execution.", "Gemini is unavailable until GEMINI_API_KEY is configured server-side.", "No CRM, work-management or ERP vendor connection is live.", "ERP financial, pricing, purchasing and inventory writes are disabled in demo mode.", "Not production-ready or compliance-certified."] },
    profiles: [], accounts, leads, opportunities,
    activities: opportunities.flatMap(o => o.activities.map(a => ({ ...a, tenantId }))),
    runs: [], recommendations: [], approvals: [], tools: [], audit: [],
    evaluations: evaluationDefinitions().map(e => ({ ...e, tenantId })),
    integrationPreferences: [],
    providerSetups: [],
    integrationEvents: [],
    integrationActions: [],
    mockWorkItems: [],
    agentConfigurations: [
      { id: "lead-intelligence", name: "Lead Intelligence", purpose: "Qualify supplied lead facts and identify missing information.", enabled: true, allowedTools: ["retrieve_crm_context"], availableTools: ["retrieve_crm_context"], provider: process.env.GEMINI_API_KEY ? "Gemini when configured" : "Deterministic demo", updatedAt: timestamp, tenantId },
      { id: "opportunity-intelligence", name: "Opportunity Intelligence", purpose: "Retrieve deal context and calculate inactivity and risk from recorded activity.", enabled: true, allowedTools: ["retrieve_crm_context"], availableTools: ["retrieve_crm_context"], provider: process.env.GEMINI_API_KEY ? "Gemini when configured" : "Deterministic demo", updatedAt: timestamp, tenantId },
      { id: "sales-action", name: "Sales Action", purpose: "Draft a CRM-grounded follow-up; protected actions remain approval-bound.", enabled: true, allowedTools: ["create_simulated_crm_activity"], availableTools: ["create_simulated_crm_activity"], provider: "Deterministic action template", updatedAt: timestamp, tenantId },
      { id: "governance", name: "Governance", purpose: "Require human approval and verify the simulated activity.", enabled: true, allowedTools: ["verify_simulated_crm_activity"], availableTools: ["verify_simulated_crm_activity"], provider: "Deterministic controls", updatedAt: timestamp, tenantId },
    ],
    workflowDefinitions: [{
      id: "workflow-stalled-recovery", tenantId, name: "Stalled opportunity recovery",
      description: "Review a quiet deal, prepare a grounded follow-up, require approval, then verify a simulated CRM activity.",
      templateId: "stalled-opportunity-recovery", status: "active", version: 1,
      minimumInactivityDays: 7, requiresApproval: true, synthetic: true,
      stages: [
        { id: "retrieve-context", label: "Retrieve opportunity and activity history", kind: "retrieve", agent: "Opportunity Intelligence", tool: "retrieve_crm_context" },
        { id: "check-inactivity", label: "Check inactivity threshold", kind: "condition", agent: "Opportunity Intelligence", tool: null },
        { id: "analyse-risk", label: "Explain deal risk and next action", kind: "agent", agent: "Opportunity Intelligence", tool: null },
        { id: "draft-follow-up", label: "Draft a grounded follow-up", kind: "agent", agent: "Sales Action", tool: null },
        { id: "human-approval", label: "Wait for human approval", kind: "approval", agent: "Governance", tool: null },
        { id: "simulated-activity", label: "Create simulated CRM activity", kind: "action", agent: "Sales Action", tool: "create_simulated_crm_activity" },
        { id: "verify-activity", label: "Verify saved activity", kind: "verification", agent: "Governance", tool: "verify_simulated_crm_activity" },
      ],
      createdAt: timestamp, updatedAt: timestamp,
    }],
    workflowRuns: [],
    workflowSteps: [],
    businessConfig: initialBusinessConfig(),
  };
}
