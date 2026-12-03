import { useMemo, useState } from "react";
import { useWorkspace } from "@/lib/api";
import { dt, errMsg, toneOf } from "@/lib/format";
import { Empty, ErrorState, PageHeader, PageSkeleton, Panel, Pill, SearchInput, Seg, btn } from "@/components/kit";

const TABS = ["Events", "Tool executions"] as const;
const STAT = ["All", "Success", "Attention", "Failed"] as const;
const match = (s: string, f: (typeof STAT)[number]) => f === "All" || (f === "Success" ? toneOf(s) === "teal" : f === "Failed" ? toneOf(s) === "rose" : toneOf(s) === "amber");
function activityTitle(action: string) {
  const labels: Record<string, string> = {
    "lead.qualified": "Lead reviewed",
    "recovery.started": "Deal review started",
    "recovery.failed": "Deal review could not finish",
    "approval.requested": "Follow-up ready for your review",
    "approval.approved": "Practice action approved",
    "approval.rejected": "Follow-up declined",
    "approval.expired": "Approval request expired",
    "activity.verified": "Practice CRM update checked and saved",
    "tool.failed": "Practice update did not go through",
    "tool.retry_succeeded": "Practice update succeeded on retry",
    "request.blocked": "Action blocked by a safety check",
    "settings.updated": "Demo settings changed",
    "evaluations.executed": "Demo checks completed",
    "demo.membership_created": "Demo reviewer access granted",
    retrieve_crm_context: "Read the deal's sales records",
    create_simulated_crm_activity: "Record a practice CRM update",
    verify_simulated_crm_activity: "Check the saved practice update",
  };
  return labels[action] ?? action.replace(/[._]/g, " ");
}

export default function Audit() {
  const q = useWorkspace();
  const [tab, setTab] = useState<(typeof TABS)[number]>("Events");
  const [s, setS] = useState("");
  const [f, setF] = useState<(typeof STAT)[number]>("All");
  const t = s.toLowerCase();
  const names = useMemo(() => {
    const map: Record<string, string> = {};
    q.data?.leads.forEach(l => { map[l.id] = `${l.name} · ${l.company}`; });
    q.data?.opportunities.forEach(o => { map[o.id] = `${o.account} · ${o.name}`; });
    q.data?.runs.forEach(r => { map[r.id] = map[r.opportunityId] || r.opportunityName; map[r.correlationId] = map[r.id]; });
    q.data?.approvals.forEach(a => { map[a.id] = `${a.account} · ${a.opportunityName}`; });
    return map;
  }, [q.data]);
  const events = useMemo(() => (q.data?.audit ?? []).filter((e) => match(e.status, f) && (!t || `${JSON.stringify(e)} ${activityTitle(e.action)} ${names[e.entityId] || names[e.correlationId] || ""}`.toLowerCase().includes(t))).sort((a, b) => b.timestamp.localeCompare(a.timestamp)), [q.data, t, f, names]);
  const tools = useMemo(() => (q.data?.toolExecutions ?? []).filter((e) => match(e.status, f) && (!t || `${JSON.stringify(e)} ${activityTitle(e.tool)} ${names[e.runId] || ""}`.toLowerCase().includes(t))).sort((a, b) => b.timestamp.localeCompare(a.timestamp)), [q.data, t, f, names]);
  if (q.isLoading) return <PageSkeleton />;
  if (q.isError || !q.data) return <ErrorState error={errMsg(q.error)} onRetry={() => q.refetch()} />;
  const rows = tab === "Events" ? events.length : tools.length;
  const nothingYet = q.data.audit.length + q.data.toolExecutions.length === 0;

  return (
    <div>
      <PageHeader title="Activity" sub="Recorded reviews, approvals and practice updates. Search below to follow a deal." />
      <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-center">
        <Seg value={tab} options={TABS} onChange={setTab} testId="tab-audit" labels={{ Events: "All activity", "Tool executions": "System steps" }} />
        <SearchInput value={s} onChange={setS} placeholder="Search names, people or reference IDs" testId="input-search-audit" />
        <Seg value={f} options={STAT} onChange={setF} testId="filter-status" labels={{ Success: "Done", Attention: "Waiting", Failed: "Problems" }} />
        <span className="text-[13px] text-muted-foreground lg:ml-auto">{rows} {rows === 1 ? "entry" : "entries"}</span>
      </div>
      <Panel bodyClass="p-2">
        {rows === 0 ? (
          <Empty title={nothingYet ? "Nothing recorded yet" : "No entries match"} body={nothingYet ? "Entries appear here as soon as RevPilot reviews a deal." : "Try a different search or show all statuses."}
            action={!nothingYet ? <button className={btn.ghost} onClick={() => { setS(""); setF("All"); }}>Clear search</button> : undefined} />
        ) : (
          <ul className="divide-y divide-border">
            {tab === "Events"
              ? events.map((e) => (
                  <li key={e.id} className="px-4 py-4" data-testid={`row-audit-${e.id}`}>
                    <Row time={e.timestamp} status={e.status} title={activityTitle(e.action)} who={names[e.entityId] || names[e.correlationId] || e.actor} body={e.detail}
                      tech={<>Event {e.action} · By {e.actor} · Reference <button className="underline-offset-2 hover:text-primary hover:underline" title="Show everything in this workflow" onClick={() => setS(e.correlationId)}>{e.correlationId}</button> · Item {e.entityId} · {dt(e.timestamp, "d MMM yyyy HH:mm:ss")}</>} />
                  </li>
                ))
              : tools.map((e) => (
                  <li key={e.id} className="px-4 py-4" data-testid={`row-tool-${e.id}`}>
                    <Row time={e.timestamp} status={e.status} title={activityTitle(e.tool)} who={`${names[e.runId] || "Practice workflow"} · ${e.attempts > 1 ? `Tried ${e.attempts} times` : "First try"}`} body={null}
                      tech={<>
                        <div>Tool {e.tool} · Reference <button className="underline-offset-2 hover:text-primary hover:underline" title="Show everything in this workflow" onClick={() => setS(e.correlationId)}>{e.correlationId}</button> · Attempts {e.attempts}</div>
                        <div className="mt-1 break-words">In: {e.input}</div>
                        <div className="mt-1 break-words">Out: {e.output}</div>
                      </>} />
                  </li>
                ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

function Row({ time, status, title, who, body, tech }: { time: string; status: string; title: React.ReactNode; who: string; body: React.ReactNode; tech: React.ReactNode }) {
  return (
    <div className="grid gap-x-6 gap-y-1 sm:grid-cols-[120px_1fr_auto]">
      <div className="num text-[13px] text-muted-foreground">{dt(time, "d MMM, HH:mm")}</div>
      <div className="min-w-0">
        <div className="text-[14.5px] font-medium">{title}</div>
        <div className="text-[13px] text-muted-foreground">{who}</div>
        {body && <p className="mt-1 text-[14px] leading-relaxed text-foreground/85">{body}</p>}
        <details className="disclose mt-1.5">
          <summary className="text-[13px] text-muted-foreground hover:text-foreground">Technical details</summary>
          <div className="mono mt-1.5 text-muted-foreground">{tech}</div>
        </details>
      </div>
      <div className="sm:text-right"><Pill status={status} /></div>
    </div>
  );
}
