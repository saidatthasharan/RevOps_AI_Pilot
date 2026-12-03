import { useState, type ReactNode } from "react";
import { Link, useParams } from "wouter";
import type { AgentConfiguration, Run, WorkflowRun } from "@workspace/api-client-react";
import { z } from "zod";
import { useQueryClient } from "@tanstack/react-query";
import { getGetOperationsWorkspaceQueryKey, getGetWorkspaceQueryKey, useGetOperationsWorkspace, useUpdateAgentConfiguration } from "@workspace/api-client-react";
import { useWorkspace } from "@/lib/api";
import { ago, dt, errMsg, isProviderGemini } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Brief, Disclosure, Empty, ErrorState, PageHeader, PageSkeleton, Panel, Pill, Timeline, agentLabel, btn } from "@/components/kit";

const AGENTS = [
  { name: "Lead Intelligence", role: "Checks how well a new lead matches your customers and what's still unknown." },
  { name: "Opportunity Intelligence", role: "Spots deals that have gone quiet or slipped, using clear rules." },
  { name: "Sales Action", role: "Drafts a follow-up email. Never sends anything on its own." },
  { name: "Governance", role: "Locks the draft and sends it to you for approval." },
];

export default function Agents() {
  const { runId } = useParams<{ runId?: string }>();
  const q = useWorkspace();
  const ops = useGetOperationsWorkspace({ query: { queryKey: getGetOperationsWorkspaceQueryKey(), refetchInterval: 10000 } });
  if (q.isLoading) return <PageSkeleton />;
  if (q.isError || !q.data) return <ErrorState error={errMsg(q.error)} onRetry={() => q.refetch()} />;
  if (ops.isLoading) return <PageSkeleton />;
  if (ops.isError || !ops.data) return <ErrorState error={errMsg(ops.error)} onRetry={() => ops.refetch()} />;
  const runs = [...q.data.runs].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const selectedWorkflowRun = ops.data.runs.find((r) => r.id === runId);
  const workflowRun = selectedWorkflowRun ?? (!runId && runs.length === 0 ? ops.data.runs[0] : undefined);
  const run = workflowRun ? undefined : runs.find((r) => r.id === runId) ?? runs[0];
  const stepsBy = (agent: string) => q.data!.runs.flatMap((r) => r.timeline).filter((s) => s.agent.toLowerCase().includes(agent.split(" ")[0].toLowerCase()));

  return (
    <div>
      <PageHeader title="Agent runs" sub="Inspect the work behind a workflow, from its first check to its approval handoff." />
      <AgentConfigurationPanel configurations={ops.data.agents} manager={q.data.canApprove} />
      {runs.length === 0 && ops.data.runs.length === 0 ? (
        <Panel><Empty title="No reviews yet" body="Open a deal and choose Review this deal. The Meridian Technologies deal worth ₹25 lakh is a good place to start." action={<Link href="/opportunities/opp-1" className={btn.primary}>Open Meridian deal</Link>} /></Panel>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
          <nav aria-label="Reviews" className="space-y-1 lg:sticky lg:top-20 lg:self-start">
            <div className="mb-2 px-3 text-[13px] font-semibold text-muted-foreground">{runs.length + ops.data.runs.length} runs</div>
            <div className="max-h-[70vh] space-y-1 overflow-y-auto">
              {ops.data.runs.map((r) => (
                <Link key={r.id} href={`/agents/${r.id}`} data-testid={`link-workflow-run-${r.id}`} aria-current={workflowRun?.id === r.id ? "page" : undefined}
                  className={cn("block rounded-lg px-3 py-2.5 hover:bg-card", workflowRun?.id === r.id && "bg-card shadow-sm")}>
                  <div className="truncate text-[13px] font-medium">{r.workflowName}</div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-[12px] text-muted-foreground"><span>{r.testRun ? "Test" : "Run"} · {ago(r.startedAt)}</span><Pill status={r.status} /></div>
                </Link>
              ))}
              {runs.map((r) => (
                <Link key={r.id} href={`/agents/${r.id}`} data-testid={`link-run-${r.id}`} aria-current={run?.id === r.id ? "page" : undefined}
                  className={cn("block rounded-lg px-3 py-2.5 hover:bg-card", run?.id === r.id && "bg-card shadow-sm")}>
                  <div className="truncate text-[14.5px] font-medium">{r.opportunityName}</div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-[13px] text-muted-foreground"><span>{ago(r.startedAt)}</span><Pill status={r.status} /></div>
                </Link>
              ))}
            </div>
          </nav>
          {workflowRun ? <WorkflowRunDetail run={workflowRun} /> : run && <RunDetail run={run} />}
        </div>
      )}

      <Disclosure label="How RevPilot's helpers work" className="mt-12" testId="details-agents">
        <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
          {AGENTS.map((a) => {
            const st = stepsBy(a.name);
            const last = [...st].sort((x, y) => y.timestamp.localeCompare(x.timestamp))[0];
            return (
              <div key={a.name} data-testid={`card-agent-${a.name}`}>
                <div className="text-[15px] font-semibold">{agentLabel(a.name)} <span className="text-[13px] font-normal text-muted-foreground">({a.name})</span></div>
                <p className="mt-1 text-[14px] leading-relaxed text-muted-foreground">{a.role}</p>
                <div className="mt-1 text-[13px] text-muted-foreground">{st.length} steps so far · {last ? `last ${ago(last.timestamp)}` : "not used yet"}</div>
              </div>
            );
          })}
        </div>
      </Disclosure>
    </div>
  );
}

function AgentConfigurationPanel({ configurations, manager }: { configurations: AgentConfiguration[]; manager: boolean }) {
  const qc = useQueryClient();
  const update = useUpdateAgentConfiguration();
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const change = (agent: AgentConfiguration, patch: { enabled?: boolean; allowedTools?: AgentConfiguration["allowedTools"] }) => {
    setError(""); setSuccess("");
    update.mutate({ agentId: agent.id, data: { enabled: patch.enabled ?? agent.enabled, allowedTools: patch.allowedTools ?? agent.allowedTools } }, {
      onSuccess: () => {
        setSuccess(`${agent.name} configuration saved.`);
        void qc.invalidateQueries({ queryKey: getGetOperationsWorkspaceQueryKey() });
        void qc.invalidateQueries({ queryKey: getGetWorkspaceQueryKey() });
      },
      onError: (e) => setError(errMsg(e)),
    });
  };
  return <Panel title="Agent configuration" meta={manager ? "Manager controls" : "View only"} className="mb-6">
    {!manager && <p className="mb-3 rounded-lg bg-muted/70 px-3 py-2 text-[12px] text-muted-foreground" data-testid="text-agent-config-readonly">Configuration controls are available to the workspace manager persona. This does not grant access to protected actions.</p>}
    {configurations.length === 0 ? <Empty title="No registered agents" body="Agent configurations will appear here when available." /> : <div className="divide-y divide-border">
      {configurations.map((agent) => <div key={agent.id} data-testid={`agent-config-${agent.id}`} className="grid gap-3 py-4 first:pt-0 last:pb-0 md:grid-cols-[1fr_auto]">
        <div><div className="flex flex-wrap items-center gap-2"><span className="text-[14px] font-semibold">{agent.name}</span><Pill status={agent.enabled ? "enabled" : "disabled"} /><span className="mono text-muted-foreground">{agent.id}</span></div><p className="mt-1 text-[13px] text-muted-foreground">{agent.purpose}</p><div className="mt-1 text-[11px] text-muted-foreground">Provider: {agent.provider} · Updated {ago(agent.updatedAt)}</div></div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <label className="flex items-center gap-2 text-[12px] font-medium"><input type="checkbox" checked={agent.enabled} disabled={!manager || update.isPending} onChange={(e) => change(agent, { enabled: e.target.checked })} data-testid={`toggle-agent-enabled-${agent.id}`} className="h-4 w-4 accent-[hsl(var(--primary))]" />Enabled</label>
           <details className="relative"><summary data-testid={`button-agent-tools-${agent.id}`} className="cursor-pointer rounded-md border border-input bg-card px-3 py-1.5 text-[12px] font-medium">Allowed tools</summary><div className="absolute right-0 z-20 mt-1 w-72 rounded-lg border border-border bg-card p-3 shadow-md">
            {agent.availableTools.map((tool) => <label key={tool} className="flex items-start gap-2 py-1.5 text-[11px]"><input type="checkbox" disabled={!manager || update.isPending} checked={agent.allowedTools.includes(tool)} onChange={(e) => change(agent, { allowedTools: e.target.checked ? [...agent.allowedTools, tool] : agent.allowedTools.filter((item) => item !== tool) })} data-testid={`toggle-agent-tool-${agent.id}-${tool}`} className="mt-0.5 h-3.5 w-3.5 accent-[hsl(var(--primary))]" /><span className="mono break-all">{tool}</span></label>)}
            <p className="mt-2 border-t border-border pt-2 text-[10px] leading-relaxed text-muted-foreground">Only registered tools can be selected. These settings cannot grant additional permissions.</p>
          </div></details>
        </div>
      </div>)}
    </div>}
    {(error || success) && <div role={error ? "alert" : "status"} data-testid={error ? "text-agent-config-error" : "text-agent-config-success"} className={`mt-3 text-[12px] ${error ? "text-rose" : "text-teal"}`}>{error || success}</div>}
  </Panel>;
}

function WorkflowRunDetail({ run }: { run: WorkflowRun }) {
  return <div className="space-y-6" key={run.id} data-testid={`workflow-run-trace-${run.id}`}>
    <Panel>
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-[20px] font-semibold tracking-tight">{run.workflowName}</h2><div className="text-[13px] text-muted-foreground">{run.opportunityName || "Workflow run"} · {dt(run.startedAt, "d MMM yyyy, HH:mm")}</div></div><Pill status={run.status} /></div>
      {run.testRun && <div className="mt-4 rounded-lg bg-accent px-4 py-3 text-[13px] text-accent-foreground" data-testid="text-test-run-safety">Deterministic test run. No approval or activity was created.</div>}
      {run.error && <div className="mt-4 rounded-lg bg-rose/[0.07] px-4 py-3 text-[13px] text-rose">{run.error}</div>}
      <div className="mt-5 flex flex-wrap gap-2">
        {run.agentRunId && <Link href={`/agents/${run.agentRunId}`} className={btn.ghost} data-testid="link-trace-agent-run">Open agent run</Link>}
        {run.approvalId && <Link href={`/approvals/${run.approvalId}`} className={btn.primary} data-testid="link-trace-approval">Review approval</Link>}
        {run.opportunityId && <Link href={`/opportunities/${run.opportunityId}`} className={btn.ghost} data-testid="link-trace-opportunity">Open opportunity</Link>}
      </div>
    </Panel>
    <Panel title="Workflow trace" meta={`${run.steps.length} steps`}>
      <ol className="relative">{run.steps.map((step, index) => <li key={step.id} data-testid={`trace-step-${step.id}`} className="relative grid grid-cols-[20px_1fr] gap-4 pb-6 last:pb-0">{index < run.steps.length - 1 && <span className="absolute left-[9px] top-5 h-full w-px bg-border" />}<span className={`relative z-10 mt-1.5 h-[9px] w-[9px] translate-x-[5px] rounded-full ring-4 ring-card ${step.status.toLowerCase().includes("fail") ? "bg-rose" : "bg-teal"}`} /><div><div className="flex flex-wrap items-center gap-2"><span className="text-[14px] font-medium">{step.label}</span><Pill status={step.status} /><span className="num ml-auto text-[12px] text-muted-foreground">{dt(step.timestamp, "d MMM, HH:mm")}</span></div><div className="mt-0.5 text-[12px] text-muted-foreground">{step.agent} · {step.detail}</div></div></li>)}</ol>
      <div className="mt-5 grid gap-3 border-t border-border pt-4 sm:grid-cols-2"><TechnicalMeta label="Workflow run ID" value={run.id} /><TechnicalMeta label="Correlation ID" value={run.correlationId} /><TechnicalMeta label="Workflow version" value={String(run.workflowVersion)} /><TechnicalMeta label="Started" value={dt(run.startedAt, "d MMM yyyy HH:mm:ss")} /></div>
    </Panel>
  </div>;
}
function TechnicalMeta({ label, value }: { label: string; value: string }) { return <div><div className="text-[11px] text-muted-foreground">{label}</div><div className="mono mt-0.5 break-all">{value}</div></div>; }

function RunDetail({ run }: { run: Run }) {
  const rec = run.recommendation;
  const conf = rec ? Math.round(rec.confidence * (rec.confidence <= 1 ? 100 : 1)) : 0;
  const qualification = leadReviewResult(run);
  return (
    <div className="space-y-6" key={run.id}>
      <Panel>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <Link href={run.opportunityId ? `/opportunities/${run.opportunityId}` : "/leads"} className="text-[20px] font-semibold tracking-tight hover:text-primary">{run.opportunityName}</Link>
            <div className="text-[14px] text-muted-foreground">Reviewed {dt(run.startedAt, "d MMM yyyy, HH:mm")}</div>
          </div>
          <Pill status={run.status} />
        </div>
        {run.error && <div className="mt-4 rounded-lg bg-rose/[0.07] px-4 py-3 text-[14px] text-rose">Something went wrong during this review: {run.error}</div>}

        {rec ? (
          <div className="mt-6">
            <Brief
              testId="brief-run"
              happened={rec.observedFacts[0] ?? "RevPilot reviewed the deal's recent history."}
              matters={rec.hypotheses.length ? <>{rec.hypotheses[0]} <span className="text-muted-foreground">(This is a guess, not a confirmed fact.)</span></> : "The deal has gone quiet and may need a follow-up."}
              suggest={rec.nextAction}
              next={run.approvalId ? "Read the draft email below, then approve or decline it." : "No email was prepared for approval in this review."}
            />
            {run.approvalId && (
              <Link href={`/approvals/${run.approvalId}`} data-testid="link-run-approval" className={cn(btn.primary, "mt-6")}>Review the draft</Link>
            )}
          </div>
        ) : qualification ? (
          <div className="mt-6">
            <Brief
              testId="brief-lead-review"
              happened="Reviewed the lead's company, budget, needs, buying timeline and recorded engagement."
              matters={qualification.missingFields.length ? `Some key details are still missing: ${qualification.missingFields.join(", ")}.` : `The supplied details suggest ${qualification.priority.toLowerCase()} priority for follow-up.`}
              suggest={qualification.suggestedAction}
              next={<Link href="/leads" className="font-medium text-primary underline underline-offset-4">Open Leads to review the contact and supporting details.</Link>}
            />
          </div>
        ) : run.approvalId ? (
          <Link href={`/approvals/${run.approvalId}`} data-testid="link-run-approval" className={cn(btn.primary, "mt-6")}>Review the draft</Link>
        ) : null}
      </Panel>

      {rec && (
        <Panel title="Draft email">
          <div className="text-[14px] text-muted-foreground">Subject</div>
          <div className="text-[15px] font-medium">{rec.subject}</div>
          <pre className="mt-4 whitespace-pre-wrap font-sans text-[15px] leading-relaxed text-foreground/90">{rec.draft}</pre>
          <Disclosure label="Facts, guesses and certainty" className="mt-6" testId="details-recommendation">
            <div className="grid gap-6 md:grid-cols-2">
              <List title="Confirmed facts" items={rec.observedFacts} />
              <List title="Guesses (not confirmed)" items={rec.hypotheses} italic />
            </div>
            <p className="mt-5 text-[14px] text-muted-foreground">
              Certainty: <span className="num font-medium text-foreground">{conf}%</span>. This is how sure the assistant is about its reading. It never replaces your approval.
            </p>
            <div className="mt-4 text-[13px] font-semibold text-muted-foreground">Records used</div>
            <ul className="mono mt-1 space-y-1 text-muted-foreground">{rec.evidence.map((e) => <li key={e} className="break-words">{e}</li>)}</ul>
          </Disclosure>
        </Panel>
      )}

      <Panel title="Step by step" meta={`${run.timeline.length} steps`}>
        <Timeline steps={run.timeline} />
        <Disclosure label="Technical details" className="mt-6" testId="details-run">
          <div className="grid gap-3 text-[13px] sm:grid-cols-2">
            <Meta k="Review ID" v={run.id} />
            <Meta k="Correlation ID" v={run.correlationId} />
            <Meta k="Started" v={dt(run.startedAt, "d MMM yyyy HH:mm:ss")} />
            <Meta k="Updated" v={dt(run.updatedAt, "d MMM yyyy HH:mm:ss")} />
            <Meta k="Reasoning" v={isProviderGemini(run.provider) ? `Gemini (${run.provider})` : `Built-in rules (${run.provider})`} />
            {run.approvalId && <Meta k="Approval ID" v={run.approvalId} />}
          </div>
        </Disclosure>
      </Panel>
    </div>
  );
}

function leadReviewResult(run: Run) {
  const step = run.timeline.find(s => s.agent === "Lead Intelligence");
  if (!step) return null;
  try {
    const result = z.object({
      priority: z.string(),
      missingFields: z.array(z.string()),
      suggestedAction: z.string(),
    }).safeParse(JSON.parse(step.output));
    return result.success ? result.data : null;
  } catch { return null; }
}

function Meta({ k, v }: { k: string; v: ReactNode }) {
  return <div><div className="text-muted-foreground">{k}</div><div className="mono mt-0.5 break-all text-foreground">{v}</div></div>;
}
function List({ title, items, italic }: { title: string; items: string[]; italic?: boolean }) {
  return (
    <div>
      <div className="mb-2 text-[13px] font-semibold text-muted-foreground">{title}</div>
      {items.length ? <ul className="space-y-2">{items.map((x, i) => <li key={i} className={cn("flex gap-2.5 text-[14px]", italic && "italic text-foreground/80")}><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary/70" />{x}</li>)}</ul> : <p className="text-[14px] text-muted-foreground">None.</p>}
    </div>
  );
}
