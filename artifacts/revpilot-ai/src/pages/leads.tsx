import { useMemo, useState } from "react";
import type { Lead } from "@workspace/api-client-react";
import { useQualify, useWorkspace } from "@/lib/api";
import { errMsg, inr, plainEvidence } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Bar, Brief, Disclosure, Empty, ErrorState, Field, PageHeader, PageSkeleton, Panel, Pill, SearchInput, Seg, btn } from "@/components/kit";

const PRI = ["All", "High", "Medium", "Low"] as const;

export default function Leads() {
  const q = useWorkspace();
  const [s, setS] = useState("");
  const [p, setP] = useState<(typeof PRI)[number]>("All");
  const [sel, setSel] = useState<string | null>(null);
  const qualify = useQualify();
  const leads = useMemo(() => {
    const t = s.toLowerCase();
    return (q.data?.leads ?? []).filter(
      (l) => (p === "All" || l.qualification.priority.toLowerCase() === p.toLowerCase()) && (!t || `${l.name} ${l.company} ${l.industry} ${l.title}`.toLowerCase().includes(t)),
    );
  }, [q.data, s, p]);
  if (q.isLoading) return <PageSkeleton />;
  if (q.isError || !q.data) return <ErrorState error={errMsg(q.error)} onRetry={() => q.refetch()} />;
  const lead = q.data.leads.find((l) => l.id === sel) ?? leads[0];

  return (
    <div>
      <PageHeader title="Leads" sub="Review new contacts and their recorded buying details." />
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center">
        <SearchInput value={s} onChange={setS} placeholder="Search by name, company or industry" testId="input-search-leads" />
        <Seg value={p} options={PRI} onChange={setP} testId="filter-priority" />
        <span className="text-[13px] text-muted-foreground sm:ml-auto">Showing {leads.length} of {q.data.leads.length}</span>
      </div>
      <div className="grid gap-6 lg:grid-cols-[1fr_1.1fr]">
        <Panel bodyClass="p-2">
          {leads.length === 0 ? <Empty title="No leads match" body="Try a different name, or set the priority filter back to All." action={<button className={btn.ghost} onClick={() => { setS(""); setP("All"); }}>Clear filters</button>} /> : (
            <table className="w-full text-[14px]">
              <thead><tr className="text-left text-[13px] text-muted-foreground"><th className="px-4 py-3 font-medium">Lead</th><th className="px-2 py-3 font-medium">Priority</th><th className="hidden px-4 py-3 text-right font-medium sm:table-cell">Info missing</th></tr></thead>
              <tbody>
                {leads.map((l) => (
                  <tr key={l.id} data-testid={`row-lead-${l.id}`} onClick={() => setSel(l.id)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && setSel(l.id)} aria-selected={lead?.id === l.id}
                    className={cn("cursor-pointer transition-colors hover:bg-muted/60", lead?.id === l.id && "bg-accent hover:bg-accent")}>
                    <td className="rounded-l-lg px-4 py-3"><div className="font-medium">{l.name}</div><div className="text-[13px] text-muted-foreground">{l.company}</div></td>
                    <td className="px-2 py-3"><Pill status={l.qualification.priority} /></td>
                    <td className="hidden rounded-r-lg px-4 py-3 text-right text-[13px] text-muted-foreground sm:table-cell">{l.qualification.missingFields.length ? `${l.qualification.missingFields.length} item${l.qualification.missingFields.length > 1 ? "s" : ""}` : "None"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
        {lead && <Detail lead={lead} pending={qualify.isPending && qualify.variables?.id === lead.id} onQualify={() => qualify.mutate({ id: lead.id })} />}
      </div>
    </div>
  );
}

function Detail({ lead, pending, onQualify }: { lead: Lead; pending: boolean; onQualify: () => void }) {
  const qf = lead.qualification;
  const missing = qf.missingFields;
  return (
    <Panel className="lg:sticky lg:top-20 lg:self-start" key={lead.id}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[20px] font-semibold tracking-tight">{lead.name}</h2>
          <div className="text-[14px] text-muted-foreground">{lead.title}, {lead.company}</div>
        </div>
        <Pill status={qf.priority} />
      </div>

      <div className="mt-6">
        <Brief
          testId="brief-lead"
          happened={<>{lead.name} from {lead.company} came in via {lead.source.toLowerCase()}.{lead.requirement ? ` They are interested in ${lead.requirement.charAt(0).toLowerCase() + lead.requirement.slice(1)}.` : " Their needs have not been recorded yet."}</>}
          matters={missing.length ? <>We can't judge this lead fully yet. We don't know their {missing.join(", ")}.</> : <>The key details are filled in. They look like a {qf.fit >= 70 ? "strong" : "reasonable"} match based on the recorded information.</>}
          suggest={qf.suggestedAction}
          next="Reach out yourself, or refresh the score after the lead's details are updated."
        />
      </div>

      <div className="mt-6 grid grid-cols-2 gap-4">
        <Score k="Match with your customers" v={qf.fit} />
        <Score k="Readiness to buy" v={qf.intent} />
      </div>

      <div className="mt-6">
        <div className="mb-2 text-[13px] font-semibold text-muted-foreground">Why we think so</div>
        <ul className="space-y-2">{qf.evidence.map((e, i) => <li key={i} className="flex gap-2.5 text-[14px]"><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />{plainEvidence(e)}</li>)}</ul>
      </div>

      <button data-testid={`button-qualify-${lead.id}`} onClick={onQualify} disabled={pending} className={cn(btn.primary, "mt-6 w-full")}>
        {pending ? "Updating score…" : "Refresh score"}
      </button>
      <p className="mt-2 text-center text-[12.5px] text-muted-foreground">Uses practice data only. Nothing is written to your CRM.</p>

      <Disclosure label="Lead details and how scoring works" className="mt-5" testId="details-lead">
        <div className="divide-y divide-border">
          <Field k="Industry" v={lead.industry} />
          <Field k="Company size" v={`${lead.companySize.toLocaleString("en-IN")} people`} mono />
          <Field k="Budget" v={lead.budget == null ? <span className="text-amber">Not shared yet</span> : inr(lead.budget)} mono />
          <Field k="Timeline" v={lead.timeline == null ? <span className="text-amber">Not shared yet</span> : `${lead.timeline} days`} mono />
          <Field k="Source" v={lead.source} />
          {lead.engagement.length > 0 && <Field k="Engagement" v={lead.engagement.join(", ")} />}
          <Field k="Fit / intent score" v={`${qf.fit} / ${qf.intent}`} mono />
        </div>
        <p className="mt-3 text-[13px] leading-relaxed text-muted-foreground">{qf.explanation}</p>
        <ul className="mono mt-3 space-y-1 text-muted-foreground">{qf.evidence.map((e, i) => <li key={i}>{e}</li>)}</ul>
      </Disclosure>
    </Panel>
  );
}

function Score({ k, v }: { k: string; v: number }) {
  return (
    <div className="rounded-xl bg-muted/60 p-4">
      <div className="text-[13px] text-muted-foreground">{k}</div>
      <div className="num my-1.5 text-[24px] font-semibold">{v}<span className="text-[14px] font-normal text-muted-foreground"> / 100</span></div>
      <Bar value={v} tone="steel" />
    </div>
  );
}
