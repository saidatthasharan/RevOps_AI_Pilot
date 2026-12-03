import { Link, useLocation } from "wouter";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Workspace } from "@workspace/api-client-react";
import { getGetOperationsWorkspaceQueryKey, useGetOperationsWorkspace } from "@workspace/api-client-react";
import { useRecover, useWorkspace } from "@/lib/api";
import { ago, dt, errMsg, inr, inrAxis, plainRisk } from "@/lib/format";
import { Brief, Disclosure, Empty, ErrorState, PageHeader, PageSkeleton, Panel, Pill, btn } from "@/components/kit";

export default function Dashboard() {
  const q = useWorkspace();
  const operations = useGetOperationsWorkspace({ query: { queryKey: getGetOperationsWorkspaceQueryKey(), refetchInterval: 10000 } });
  if (q.isLoading) return <PageSkeleton />;
  if (q.isError || !q.data) return <ErrorState error={errMsg(q.error)} onRetry={() => q.refetch()} />;
  return <Body ws={q.data} operations={operations.data} operationsError={operations.isError ? errMsg(operations.error) : ""} retryOperations={() => operations.refetch()} />;
}

function Body({ ws, operations, operationsError, retryOperations }: { ws: Workspace; operations?: import("@workspace/api-client-react").OperationsWorkspace; operationsError: string; retryOperations: () => void }) {
  const d = ws.dashboard;
  const [, nav] = useLocation();
  const recover = useRecover();
  const flagship = ws.opportunities.find((o) => o.id === "opp-1") ?? [...ws.opportunities].sort((a, b) => b.inactivityDays - a.inactivityDays)[0];
  const flagRun = flagship && ws.runs.find((r) => r.opportunityId === flagship.id);
  const atRisk = ws.opportunities.filter((o) => o.riskReasons.length).sort((a, b) => b.value - a.value).slice(0, 5);
  const pending = ws.approvals.filter((a) => a.status.toLowerCase().includes("pend"));
  const maxStage = Math.max(1, ...d.stages.map((s) => s.value));
  const runRecovery = (id: string) => recover.mutate({ id }, { onSuccess: (run) => nav(`/agents/${run.id}`) });

  return (
    <div>
      <PageHeader
        title="Sales dashboard"
        sub="Deals that need a follow-up and clear next steps."
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <Kpi k="Total value of open deals" v={inr(d.pipelineValue)} id="pipeline" hint={`${d.openOpportunities} deals in progress`} />
        <Kpi k="Expected to close" v={inr(d.weightedForecast)} id="forecast" hint="Deal values adjusted by each deal's chance of winning" />
        <Kpi k="Value at risk" v={inr(d.revenueAtRisk)} id="rar" hint={`${d.atRiskDeals} deals have gone quiet or slipped`} tone="text-rose" />
      </div>
      <Disclosure label="More numbers" className="mt-4" testId="details-kpis">
        <div className="flex flex-wrap gap-x-10 gap-y-3 text-[14px]">
          <span className="text-muted-foreground">Open deals <span className="num ml-2 font-semibold text-foreground" data-testid="kpi-open">{d.openOpportunities}</span></span>
          <span className="text-muted-foreground">Deals at risk <span className="num ml-2 font-semibold text-foreground" data-testid="kpi-atrisk">{d.atRiskDeals}</span></span>
          <span className="text-muted-foreground">Follow-ups overdue <span className="num ml-2 font-semibold text-foreground" data-testid="kpi-backlog">{d.followUpBacklog}</span></span>
        </div>
      </Disclosure>

      <OperationsOverview operations={operations} error={operationsError} onRetry={retryOperations} />

      <section className="mt-12">
        <h2 className="text-[20px] font-semibold tracking-tight">What needs attention today?</h2>
        <p className="mt-1 text-[14px] text-muted-foreground">Start at the top. Each item explains itself.</p>

        {flagship && (
          <div className="panel rise mt-5 p-6 md:p-7">
            <div className="mb-5 flex flex-wrap items-center gap-3">
              <span className="text-[16px] font-semibold">{flagship.name}</span>
              <span className="text-[14px] text-muted-foreground">{flagship.account} · {inr(flagship.value)}</span>
            </div>
            <Brief
              testId="brief-flagship"
              happened={<>No customer contact has been recorded for <strong className="font-semibold">{flagship.inactivityDays} days</strong> on this {flagship.stage.toLowerCase()}-stage deal.</>}
              matters={<>{inr(flagship.value)} could slip away quietly if nobody follows up with {flagship.contact}.</>}
              suggest="Let RevPilot review the deal and draft a short, polite check-in email for you."
              next="Start the review, read the draft, then approve or decline the practice CRM update."
            />
            <div className="mt-6 flex flex-wrap gap-2">
              <button data-testid="button-flagship-recover" disabled={recover.isPending} onClick={() => runRecovery(flagship.id)} className={btn.primary}>
                {recover.isPending ? "Reviewing deal…" : "Review this deal"}
              </button>
              {flagRun && <Link href={`/agents/${flagRun.id}`} data-testid="link-flagship-run" className={btn.ghost}>See last review</Link>}
            </div>
          </div>
        )}

        <ul className="mt-4 grid gap-3 md:grid-cols-2">
          <AttentionItem href="/approvals" testId="link-attention-approvals" title={pending.length ? `${pending.length} follow-up draft${pending.length > 1 ? "s" : ""} to review` : "No follow-ups to review"} body={pending.length ? "Approve or decline each draft." : "Drafts appear after a deal review."} />
          <AttentionItem href="/opportunities" testId="link-attention-risk" title={`${d.atRiskDeals} deals at risk`} body={`Together worth ${inr(d.revenueAtRisk)}. Most simply need a follow-up.`} />
        </ul>
      </section>

      <div className="mt-12 grid gap-6 xl:grid-cols-[1.5fr_1fr]">
        <Panel title="Pipeline over time" meta={<Legend />}>
          <div className="h-60">
            <ResponsiveContainer>
              <AreaChart data={d.trends} margin={{ left: 0, right: 8, top: 8 }}>
                <defs>
                  <linearGradient id="gp" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="hsl(var(--chart-1))" stopOpacity={0.14} /><stop offset="100%" stopColor="hsl(var(--chart-1))" stopOpacity={0} /></linearGradient>
                </defs>
                <CartesianGrid stroke="hsl(var(--border))" vertical={false} />
                <XAxis dataKey="date" tickFormatter={(v) => dt(v, "d MMM")} tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={(v) => inrAxis(v)} width={56} tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 12 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ background: "hsl(var(--popover))", color: "hsl(var(--popover-foreground))", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 13 }} labelFormatter={(v) => dt(String(v), "d MMM yyyy")} formatter={(v: number, n: string) => [inr(v), n === "pipeline" ? "Open deals" : "Expected to close"]} />
                <Area type="monotone" dataKey="pipeline" stroke="hsl(var(--chart-1))" strokeWidth={2} fill="url(#gp)" />
                <Area type="monotone" dataKey="forecast" stroke="hsl(var(--chart-2))" strokeWidth={2} strokeDasharray="4 4" fill="transparent" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Panel>
        <Panel title="Where deals are">
          <div className="space-y-4">
            {d.stages.map((s) => (
              <div key={s.stage} data-testid={`stage-${s.stage}`}>
                <div className="mb-1.5 flex justify-between text-[14px]"><span>{s.stage} <span className="text-muted-foreground">· {s.count}</span></span><span className="num font-medium">{inr(s.value)}</span></div>
                <div className="h-2 rounded-full bg-muted"><div className="h-full rounded-full bg-primary/80" style={{ width: `${(s.value / maxStage) * 100}%` }} /></div>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Panel title="Deals that need a follow-up" meta={<Link href="/opportunities" className="font-medium text-primary hover:underline">See all</Link>} bodyClass="px-3 pb-3">
          {atRisk.length === 0 ? <Empty title="Everything is on track" body="No deal has gone quiet or missed its closing date." /> : (
            <ul>
              {atRisk.map((o) => (
                <li key={o.id}>
                  <Link href={`/opportunities/${o.id}`} data-testid={`link-risk-${o.id}`} className="flex items-center gap-4 rounded-lg px-3 py-3 hover:bg-muted/60">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14.5px] font-medium">{o.account}</div>
                      <div className="truncate text-[13px] text-muted-foreground">{plainRisk(o.riskReasons[0])}</div>
                    </div>
                    <span className="num text-[14px] font-medium">{inr(o.value)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Recent AI reviews" meta={<Link href="/agents" className="font-medium text-primary hover:underline">See all</Link>} bodyClass="px-3 pb-3">
          {ws.runs.length === 0 ? (
            <Empty title="No reviews yet" body="Review the deal above to see how RevPilot works through it, step by step." />
          ) : (
            <ul>
              {[...ws.runs].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 5).map((r) => (
                <li key={r.id}>
                  <Link href={`/agents/${r.id}`} data-testid={`link-run-${r.id}`} className="flex items-center gap-4 rounded-lg px-3 py-3 hover:bg-muted/60">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14.5px] font-medium">{r.opportunityName}</div>
                      <div className="truncate text-[13px] text-muted-foreground">{ago(r.startedAt)}</div>
                    </div>
                    <Pill status={r.status} />
                    <span className="text-muted-foreground" aria-hidden="true">→</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}

function OperationsOverview({ operations, error, onRetry }: { operations?: import("@workspace/api-client-react").OperationsWorkspace; error: string; onRetry: () => void }) {
  if (error) return <div className="mt-6 flex flex-wrap items-center gap-3 rounded-xl border border-rose/20 bg-rose/[0.04] px-4 py-3 text-[13px] text-rose" role="alert" data-testid="operations-load-error"><span className="flex-1">Operations queues could not refresh: {error}</span><button className={btn.ghost} onClick={onRetry} data-testid="button-retry-operations">Try again</button></div>;
  if (!operations) return <div className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-5" aria-label="Loading operations queues" data-testid="operations-loading">{Array.from({length:5}).map((_, i) => <div key={i} className="h-[76px] animate-pulse rounded-xl bg-muted" />)}</div>;
  const summary = operations.summary;
  const indicators = [
    ["Approvals waiting", summary.pendingApprovals, "/approvals", "text-amber"],
    ["At-risk deals", summary.atRiskOpportunities, "/opportunities", "text-rose"],
    ["Failed workflows", summary.failedWorkflowRuns, "/workflows", summary.failedWorkflowRuns ? "text-rose" : "text-teal"],
    ["Failed events", summary.failedWebhookEvents, "/integrations", summary.failedWebhookEvents ? "text-rose" : "text-teal"],
    ["Active workflows", summary.activeWorkflows, "/workflows", "text-primary"],
  ] as const;
  const failed = operations.runs.filter((run) => run.status.toLowerCase().includes("fail")).slice(0, 3);
  const latest = [...operations.runs].sort((a,b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 4);
  return <section className="mt-8" aria-label="Operations queues" data-testid="operations-overview">
    <div className="mb-3 flex items-end justify-between gap-3"><div><h2 className="text-[17px] font-semibold">Operations pulse</h2><p className="text-[13px] text-muted-foreground">Queues and workflow health, refreshed every 10 seconds.</p></div><Link href="/workflows" data-testid="link-all-workflows" className="text-[13px] font-medium text-primary hover:underline">Open control centre</Link></div>
    <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
      {indicators.map(([label, value, href, tone]) => <Link href={href} key={label} data-testid={`queue-${label.toLowerCase().replaceAll(" ", "-")}`} className="panel px-4 py-3 transition-colors hover:border-primary/35">
        <div className={`num text-[23px] font-semibold ${tone}`}>{value}</div><div className="mt-0.5 text-[12px] text-muted-foreground">{label}</div>
      </Link>)}
    </div>
    <div className="mt-3 grid gap-3 lg:grid-cols-2">
      <div className="panel p-4">
        <div className="flex items-center justify-between"><h3 className="text-[14px] font-semibold">Workflow status</h3><Link href="/workflows" className="text-[12px] font-medium text-primary hover:underline">Manage</Link></div>
        {operations.workflows.length ? <ul className="mt-2 divide-y divide-border">{operations.workflows.slice(0,4).map((workflow) => <li key={workflow.id} data-testid={`dashboard-workflow-${workflow.id}`} className="flex items-center gap-2 py-2"><span className={`h-2 w-2 rounded-full ${workflow.status === "active" ? "bg-teal" : "bg-muted-foreground/50"}`} /><span className="min-w-0 flex-1 truncate text-[13px] font-medium">{workflow.name}</span><Pill status={workflow.status} /></li>)}</ul> : <p className="mt-2 text-[13px] text-muted-foreground">No workflows defined yet.</p>}
      </div>
      <div className="panel p-4">
        <div className="flex items-center justify-between"><h3 className="text-[14px] font-semibold">{failed.length ? "Failed workflow events" : "Recent workflow events"}</h3><Link href="/workflows" className="text-[12px] font-medium text-primary hover:underline">View history</Link></div>
        {latest.length ? <ul className="mt-2 divide-y divide-border">{(failed.length ? failed : latest).map((run) => <li key={run.id} data-testid={`dashboard-event-${run.id}`} className="flex items-center gap-3 py-2"><div className="min-w-0 flex-1"><div className="truncate text-[13px] font-medium">{run.workflowName}{run.testRun ? " · test" : ""}</div><div className="truncate text-[11px] text-muted-foreground">{run.opportunityName || run.correlationId}</div></div><Pill status={run.status} /><Link href={run.agentRunId ? `/agents/${run.agentRunId}` : "/workflows"} className="text-[12px] font-medium text-primary">Inspect</Link></li>)}</ul> : <p className="mt-2 text-[13px] text-muted-foreground">No workflow events yet.</p>}
      </div>
    </div>
  </section>;
}

function Legend() {
  return (
    <span className="flex items-center gap-4 text-[12.5px]">
      <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-chart-1" /> Open deals</span>
      <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 border-t-2 border-dashed border-chart-2" /> Expected to close</span>
    </span>
  );
}

function AttentionItem({ href, title, body, testId }: { href: string; title: string; body: string; testId: string }) {
  return (
    <li>
      <Link href={href} data-testid={testId} className="panel flex items-center gap-4 p-5 transition-colors hover:border-primary/40">
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-semibold">{title}</div>
          <div className="mt-0.5 text-[14px] text-muted-foreground">{body}</div>
        </div>
      </Link>
    </li>
  );
}

function Kpi({ k, v, id, tone, hint }: { k: string; v: string; id: string; tone?: string; hint: string }) {
  return (
    <div className="panel rise p-6">
      <div className="text-[14px] text-muted-foreground">{k}</div>
      <div className={`num mt-2 text-[30px] font-semibold tracking-tight ${tone ?? ""}`} data-testid={`kpi-${id}`}>{v}</div>
      <div className="mt-1 text-[13px] text-muted-foreground">{hint}</div>
    </div>
  );
}
