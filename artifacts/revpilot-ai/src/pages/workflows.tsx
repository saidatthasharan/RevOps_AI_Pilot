import { useEffect, useState, type FormEvent } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetOperationsWorkspaceQueryKey, getGetWorkspaceQueryKey,
  useCreateWorkflowDefinition, useGetOperationsWorkspace, useRunWorkflowDefinition,
  useTestWorkflowDefinition, useUpdateWorkflowDefinition,
  type WorkflowDefinition, type WorkflowRun, type Opportunity, type WorkflowUpdateInput,
} from "@workspace/api-client-react";
import { useWorkspace } from "@/lib/api";
import { ago, dt, errMsg } from "@/lib/format";
import { Empty, ErrorState, PageHeader, PageSkeleton, Panel, Pill, btn } from "@/components/kit";

export default function Workflows() {
  const ops = useGetOperationsWorkspace({ query: { queryKey: getGetOperationsWorkspaceQueryKey(), refetchInterval: 10000 } });
  const workspace = useWorkspace();
  const qc = useQueryClient();
  const create = useCreateWorkflowDefinition();
  const update = useUpdateWorkflowDefinition();
  const test = useTestWorkflowDefinition();
  const runNow = useRunWorkflowDefinition();
  const [name, setName] = useState("");
  const [threshold, setThreshold] = useState("7");
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: getGetOperationsWorkspaceQueryKey() });
    void qc.invalidateQueries({ queryKey: getGetWorkspaceQueryKey() });
  };
  const busy = create.isPending || update.isPending || test.isPending || runNow.isPending;
  const saveError = (e: unknown) => setError(errMsg(e));
  const onCreate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(""); setMessage("");
    create.mutate({ data: { name: name.trim(), templateId: "stalled-opportunity-recovery", minimumInactivityDays: Number(threshold) } }, {
      onSuccess: () => { setName(""); setMessage("Workflow created."); invalidate(); }, onError: saveError,
    });
  };
  if (ops.isLoading || workspace.isLoading) return <PageSkeleton />;
  if (ops.isError || !ops.data) return <ErrorState error={errMsg(ops.error)} onRetry={() => ops.refetch()} />;
  if (workspace.isError || !workspace.data) return <ErrorState error={errMsg(workspace.error)} onRetry={() => workspace.refetch()} />;
  const opportunities = workspace.data.opportunities;
  const action = (kind: "test" | "run", workflowId: string) => {
    const opportunityId = selected[workflowId] || opportunities[0]?.id;
    if (!opportunityId) { setError("Add a synthetic opportunity before running this workflow."); return; }
    setError(""); setMessage("");
    const done = () => { setMessage(kind === "test" ? "Test completed. No approval or activity was created." : "Workflow started. Any proposed action remains approval-bound."); invalidate(); };
    const failed = (e: unknown) => saveError(e);
    if (kind === "test") test.mutate({ workflowId, data: { opportunityId } }, { onSuccess: done, onError: failed });
    else runNow.mutate({ workflowId, data: { opportunityId } }, { onSuccess: done, onError: failed });
  };
  return <div>
    <PageHeader title="Workflows" sub="Set the rules for safe, synthetic deal recovery. Every real run still waits for approval." />
    <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
      <MiniStat label="Active workflows" value={ops.data.summary.activeWorkflows} testId="metric-active-workflows" />
      <MiniStat label="Runs in history" value={ops.data.runs.length} testId="metric-workflow-runs" />
      <MiniStat label="Failed runs" value={ops.data.summary.failedWorkflowRuns} testId="metric-failed-workflows" />
      <MiniStat label="At-risk deals" value={ops.data.summary.atRiskOpportunities} testId="metric-workflow-risk" />
    </div>
    <Panel title="Create workflow" meta="Synthetic template">
      <form onSubmit={onCreate} className="grid gap-3 md:grid-cols-[1fr_170px_auto] md:items-end" data-testid="form-create-workflow">
        <label className="text-[13px] font-medium">Workflow name
          <input required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Quiet deal check-in" data-testid="input-workflow-name" className="mt-1 block h-10 w-full rounded-lg border border-input bg-card px-3 text-[14px] focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15" />
        </label>
        <label className="text-[13px] font-medium">Inactive for (days)
          <input type="number" min="1" max="365" required value={threshold} onChange={(e) => setThreshold(e.target.value)} data-testid="input-workflow-threshold" className="num mt-1 block h-10 w-full rounded-lg border border-input bg-card px-3 text-[14px] focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15" />
        </label>
        <button disabled={busy || !workspace.data.canApprove || !name.trim()} className={btn.primary} data-testid="button-create-workflow">{create.isPending ? "Creating…" : "Create workflow"}</button>
      </form>
      {!workspace.data.canApprove && <p className="mt-3 text-[12px] text-muted-foreground" data-testid="text-workflow-config-readonly">Choose the Sales Manager / Approver demo persona to create or change workflows.</p>}
      <StatusMessage message={message} error={error} />
    </Panel>
    <section className="mt-6 space-y-4" aria-label="Workflow definitions">
      {ops.data.workflows.length === 0 ? <Panel><Empty title="No workflows configured" body="Create a stalled-deal recovery workflow to begin." /></Panel> : ops.data.workflows.map((workflow) =>
        <WorkflowCard key={workflow.id} workflow={workflow} runs={ops.data.runs.filter((r) => r.workflowId === workflow.id)} opportunities={opportunities} selected={selected[workflow.id] || opportunities[0]?.id || ""} setSelected={(value: string) => setSelected((old) => ({ ...old, [workflow.id]: value }))} onAction={action} busy={busy} manager={workspace.data.canApprove} canRun={!!workspace.data.demoPersona} onSave={async (values: WorkflowUpdateInput) => {
          setError(""); setMessage("");
          try {
            await update.mutateAsync({ workflowId: workflow.id, data: values });
            setMessage("Workflow settings saved.");
            invalidate();
          } catch (e) {
            saveError(e);
            throw e;
          }
        }} />
      )}
    </section>
    <Panel title="Workflow history" meta={`${ops.data.runs.length} runs`} className="mt-6">
      {ops.data.runs.length === 0 ? <Empty title="No workflow runs yet" body="Tests and live runs will appear here with their correlation details." /> : <div className="divide-y divide-border">
        {[...ops.data.runs].sort((a,b) => b.startedAt.localeCompare(a.startedAt)).map((run) => <div key={run.id} data-testid={`row-workflow-run-${run.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
          <div className="min-w-[180px] flex-1"><div className="text-[14px] font-medium">{run.workflowName}{run.testRun && <span className="ml-2 text-[11px] font-semibold uppercase tracking-wide text-primary">Test</span>}</div><div className="mt-0.5 text-[12px] text-muted-foreground">{run.opportunityName || "No opportunity"} · {ago(run.startedAt)}</div></div>
          <Pill status={run.status} />
          <span className="mono text-muted-foreground">{run.correlationId}</span>
          {run.agentRunId && <Link className={btn.ghost} href={`/agents/${run.agentRunId}`} data-testid={`link-workflow-agent-run-${run.id}`}>Agent trace</Link>}
          {run.approvalId && <Link className={btn.ghost} href={`/approvals/${run.approvalId}`} data-testid={`link-workflow-approval-${run.id}`}>Approval</Link>}
          {run.error && <div className="w-full text-[13px] text-rose" data-testid={`text-workflow-error-${run.id}`}>{run.error}</div>}
          <details className="w-full"><summary className="cursor-pointer text-[12px] font-medium text-muted-foreground">Run steps ({run.steps.length})</summary><ol className="mt-2 space-y-2 border-l border-border pl-4">{run.steps.map((step) => <li key={step.id} data-testid={`workflow-step-${step.id}`}><div className="flex flex-wrap items-center gap-2 text-[13px] font-medium">{step.label}<Pill status={step.status} /><span className="num ml-auto text-muted-foreground">{dt(step.timestamp, "d MMM, HH:mm")}</span></div><div className="text-[12px] text-muted-foreground">{step.agent} · {step.detail}</div></li>)}</ol></details>
        </div>)}
      </div>}
    </Panel>
  </div>;
}

function WorkflowCard({ workflow, runs, opportunities, selected, setSelected, onAction, busy, manager, canRun, onSave }: {
  workflow: WorkflowDefinition; runs: WorkflowRun[]; opportunities: Opportunity[]; selected: string;
  setSelected: (value: string) => void; onAction: (kind: "test" | "run", workflowId: string) => void;
  busy: boolean; manager: boolean; canRun: boolean; onSave: (values: WorkflowUpdateInput) => Promise<void>;
}) {
  const [name, setName] = useState(workflow.name);
  const [days, setDays] = useState(String(workflow.minimumInactivityDays));
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    setName(workflow.name);
    setDays(String(workflow.minimumInactivityDays));
  }, [workflow.name, workflow.minimumInactivityDays, workflow.version]);
  const nextStatus = workflow.status === "active" ? "paused" : "active";
  return <Panel className="overflow-visible" title={workflow.name} meta={<Pill status={workflow.status} />}>
    <div className="grid gap-5 xl:grid-cols-[1fr_1fr]">
      <div>
        <p className="text-[13px] leading-relaxed text-muted-foreground">{workflow.description}</p>
        <div className="mt-3 flex flex-wrap gap-2 text-[12px] text-muted-foreground"><span className="rounded-md bg-muted px-2 py-1">Version {workflow.version}</span><span className="rounded-md bg-muted px-2 py-1">At least {workflow.minimumInactivityDays} inactive days</span><span className="rounded-md bg-accent px-2 py-1 text-accent-foreground">Approval required</span><span className="rounded-md bg-muted px-2 py-1">Synthetic only</span></div>
        <ol className="mt-4 grid gap-2 sm:grid-cols-2">{workflow.stages.map((stage, i) => <li key={stage.id} data-testid={`workflow-stage-${workflow.id}-${stage.id}`} className="flex items-center gap-2 rounded-lg border border-border/80 px-3 py-2"><span className="num grid h-5 w-5 place-items-center rounded-full bg-accent text-[11px] font-semibold text-accent-foreground">{i + 1}</span><span className="min-w-0 flex-1 truncate text-[12px] font-medium">{stage.label}</span><span className="text-[10px] uppercase tracking-wide text-muted-foreground">{stage.kind}</span></li>)}</ol>
      </div>
      <div className="rounded-xl bg-muted/55 p-4">
        {editing ? <div className="space-y-3">
          <label className="block text-[12px] font-medium">Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} data-testid={`input-edit-workflow-name-${workflow.id}`} className="mt-1 h-9 w-full rounded-md border border-input bg-card px-2 text-[13px]" /></label>
          <label className="block text-[12px] font-medium">Minimum inactivity days<input type="number" min="1" max="365" value={days} onChange={(e) => setDays(e.target.value)} data-testid={`input-edit-workflow-days-${workflow.id}`} className="num mt-1 h-9 w-full rounded-md border border-input bg-card px-2 text-[13px]" /></label>
           <div className="flex gap-2"><button className={btn.primary} disabled={busy || !manager || !name.trim() || Number(days) < 1 || Number(days) > 365} data-testid={`button-save-workflow-${workflow.id}`} onClick={() => { void onSave({ name: name.trim(), status: workflow.status, minimumInactivityDays: Number(days) }).then(() => setEditing(false)).catch(() => {}); }}>Save changes</button><button className={btn.ghost} disabled={busy} data-testid={`button-cancel-edit-workflow-${workflow.id}`} onClick={() => setEditing(false)}>Cancel</button></div>
        </div> : <>
          <div className="text-[12px] font-semibold text-muted-foreground">Run against a synthetic opportunity</div>
          <select aria-label={`Opportunity for ${workflow.name}`} value={selected} onChange={(e) => setSelected(e.target.value)} data-testid={`select-opportunity-${workflow.id}`} className="mt-2 h-10 w-full rounded-lg border border-input bg-card px-3 text-[13px]">
           {opportunities.map((o) => <option key={o.id} value={o.id}>{o.account} · {o.inactivityDays} inactive days</option>)}
          </select>
          <div className="mt-3 flex flex-wrap gap-2">
             <button className={btn.primary} disabled={busy || workflow.status !== "active" || !canRun} title={!canRun ? "Choose a demo persona to run workflows." : undefined} data-testid={`button-run-workflow-${workflow.id}`} onClick={() => onAction("run", workflow.id)}>Run now</button>
             <button className={btn.ghost} disabled={busy || !canRun} title={!canRun ? "Choose a demo persona to test workflows." : undefined} data-testid={`button-test-workflow-${workflow.id}`} onClick={() => onAction("test", workflow.id)}>Test safely</button>
             <button className={btn.ghost} disabled={busy || !manager} data-testid={`button-edit-workflow-${workflow.id}`} onClick={() => setEditing(true)}>Edit</button>
             <button className={btn.ghost} disabled={busy || !manager} data-testid={`button-toggle-workflow-${workflow.id}`} onClick={() => { void onSave({ name: workflow.name, status: nextStatus, minimumInactivityDays: workflow.minimumInactivityDays }).catch(() => {}); }}>{workflow.status === "active" ? "Pause" : "Enable"}</button>
          </div>
           {!canRun && <p className="mt-2 text-[11px] text-muted-foreground">Choose Sales Rep or Sales Manager / Approver to test or run workflows.</p>}
          <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground" data-testid={`text-test-safety-${workflow.id}`}>Test safely is deterministic and creates no approval or activity. Run now follows the existing approval path.</p>
          <div className="mt-3 border-t border-border pt-3 text-[12px] text-muted-foreground">{runs.length} recent {runs.length === 1 ? "run" : "runs"}</div>
        </>}
      </div>
    </div>
  </Panel>;
}

function MiniStat({ label, value, testId }: { label: string; value: number; testId: string }) {
  return <div className="panel px-4 py-3" data-testid={testId}><div className="num text-[22px] font-semibold">{value}</div><div className="text-[12px] text-muted-foreground">{label}</div></div>;
}
function StatusMessage({ message, error }: { message: string; error: string }) {
  if (!message && !error) return null;
  return <div role={error ? "alert" : "status"} data-testid={error ? "text-workflow-error" : "text-workflow-success"} className={`mt-3 text-[13px] ${error ? "text-rose" : "text-teal"}`}>{error || message}</div>;
}
