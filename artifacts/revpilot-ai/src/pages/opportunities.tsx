import { useMemo, useState } from "react";
import { Link, useLocation, useParams } from "wouter";
import { useRecover, useWorkspace } from "@/lib/api";
import { ago, dt, errMsg, inr, pct, plainRisk } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Brief, Disclosure, Empty, ErrorState, Field, PageHeader, PageSkeleton, Panel, Pill, SearchInput, Seg, Tag, btn } from "@/components/kit";

const F = ["All", "At risk", "Healthy"] as const;

export default function Opportunities() {
  const params = useParams<{ id?: string }>();
  const q = useWorkspace();
  const [s, setS] = useState("");
  const [f, setF] = useState<(typeof F)[number]>("All");
  const list = useMemo(() => {
    const t = s.toLowerCase();
    return (q.data?.opportunities ?? [])
      .filter((o) => (f === "All" || (f === "At risk" ? o.riskReasons.length > 0 : o.riskReasons.length === 0)) && (!t || `${o.name} ${o.account} ${o.owner} ${o.stage}`.toLowerCase().includes(t)))
      .sort((a, b) => b.inactivityDays - a.inactivityDays);
  }, [q.data, s, f]);
  if (q.isLoading) return <PageSkeleton />;
  if (q.isError || !q.data) return <ErrorState error={errMsg(q.error)} onRetry={() => q.refetch()} />;
  if (params.id) return <Detail id={params.id} />;

  return (
    <div>
      <PageHeader title="Opportunities" sub="Open deals, sorted by time since last recorded contact." />
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center">
        <SearchInput value={s} onChange={setS} placeholder="Search deal, company or owner" testId="input-search-opps" />
        <Seg value={f} options={F} onChange={setF} testId="filter-risk" labels={{ Healthy: "On track" }} />
        <span className="text-[13px] text-muted-foreground sm:ml-auto">{list.length} deals · <span className="num">{inr(list.reduce((a, o) => a + o.value, 0))}</span></span>
      </div>
      <Panel bodyClass="p-2">
        {list.length === 0 ? <Empty title="No deals match" body="Try another search, or show all deals." action={<button className={btn.ghost} onClick={() => { setS(""); setF("All"); }}>Show all deals</button>} /> : (
          <table className="w-full text-[14px]">
            <thead><tr className="text-left text-[13px] text-muted-foreground"><th className="px-4 py-3 font-medium">Deal</th><th className="px-4 py-3 text-right font-medium">Value</th><th className="hidden px-4 py-3 font-medium md:table-cell">Last contact</th><th className="px-4 py-3 font-medium">Status</th></tr></thead>
            <tbody>
              {list.map((o) => (
                <tr key={o.id} className="hover:bg-muted/60">
                  <td className="rounded-l-lg px-4 py-3.5">
                    <Link href={`/opportunities/${o.id}`} data-testid={`link-opp-${o.id}`} className="font-medium hover:text-primary">{o.account}</Link>
                    <div className="text-[13px] text-muted-foreground">{o.name} · {o.stage}</div>
                  </td>
                  <td className="num px-4 text-right font-medium">{inr(o.value)}</td>
                  <td className={cn("hidden px-4 md:table-cell", o.inactivityDays >= 7 ? "text-amber" : "text-muted-foreground")}>{o.inactivityDays === 0 ? "Today" : `${o.inactivityDays} day${o.inactivityDays > 1 ? "s" : ""} ago`}</td>
                  <td className="rounded-r-lg px-4"><Pill status={o.health} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </div>
  );
}

function Detail({ id }: { id: string }) {
  const { data: ws } = useWorkspace();
  const [, nav] = useLocation();
  const recover = useRecover();
  const o = ws?.opportunities.find((x) => x.id === id);
  if (!ws || !o) return <Empty title="We couldn't find that deal" body={`There's no deal with the reference ${id}. It may have been removed.`} action={<Link href="/opportunities" className={btn.ghost}>Back to opportunities</Link>} />;
  const runs = ws.runs.filter((r) => r.opportunityId === o.id).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const approvals = ws.approvals.filter((a) => a.opportunityId === o.id);
  const acts = [...o.activities].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  const risky = o.riskReasons.length > 0;
  const startReview = () => recover.mutate({ id: o.id }, { onSuccess: (r) => nav(`/agents/${r.id}`) });

  return (
    <div>
      <Link href="/opportunities" data-testid="link-back-opps" className="mb-6 inline-flex text-[14px] text-muted-foreground hover:text-foreground">Back to opportunities</Link>
      <PageHeader
        eyebrow={o.account}
        title={o.name}
        sub={<>{inr(o.value)} · {o.stage} · owned by {o.owner}</>}
        actions={
          <>
            {runs[0] && <Link href={`/agents/${runs[0].id}`} data-testid="link-latest-run" className={btn.ghost}>See last review</Link>}
            <button data-testid="button-recover" disabled={recover.isPending} onClick={startReview} className={btn.primary}>
              {recover.isPending ? "Reviewing deal…" : "Review this deal"}
            </button>
          </>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <div className="space-y-6">
          <Panel title="Summary" meta={<Pill status={o.health} />}>
            <Brief
              testId="brief-opportunity"
              happened={risky ? <ul className="space-y-1">{o.riskReasons.map((r, i) => <li key={i}>{plainRisk(r)}</li>)}</ul> : <>The last customer contact was {o.inactivityDays === 0 ? "today" : `${o.inactivityDays} days ago`}. Nothing looks unusual.</>}
              matters={risky ? <>Deals that go quiet tend to slip. {inr(o.value)} is at stake, due to close {dt(o.closeDate, "d MMM yyyy")}.</> : <>This deal is moving normally toward its {dt(o.closeDate, "d MMM yyyy")} close date.</>}
              suggest={risky ? <>Check in with {o.contact} to confirm {o.requirement.toLowerCase()} is still a priority.</> : "No action needed right now. Keep the regular cadence going."}
              next={risky ? "Review this deal. RevPilot will draft an email for you to approve or decline." : "You can still review the deal any time for a fresh suggestion."}
            />
          </Panel>

          <Panel title="Conversation history" meta={`${acts.length} ${acts.length === 1 ? "entry" : "entries"}`}>
            {acts.length === 0 ? <p className="text-[14px] text-muted-foreground">No calls, emails or meetings have been logged for this deal.</p> : (
              <ol className="space-y-6">
                {acts.map((a) => (
                  <li key={a.id} className="border-l-2 border-border pl-5" data-testid={`activity-${a.id}`}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[15px] font-medium">{a.subject}</span>
                      {a.simulated && <Tag>Practice</Tag>}
                    </div>
                    <div className="mt-0.5 text-[13px] text-muted-foreground"><span className="capitalize">{a.type}</span> · {dt(a.timestamp, "d MMM yyyy")} · {ago(a.timestamp, ws.demoAsOf)}</div>
                    <p className="mt-2 whitespace-pre-wrap text-[14px] leading-relaxed text-foreground/85">{a.content}</p>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
        </div>

        <div className="space-y-6">
          <Panel title="Deal details">
            <div className="divide-y divide-border">
              <Field k="Value" v={inr(o.value)} mono />
              <Field k="Stage" v={o.stage} />
              <Field k="Chance of winning" v={`${pct(o.probability)}%`} mono />
              <Field k="Expected close" v={dt(o.closeDate, "d MMM yyyy")} />
              <Field k="Owner" v={o.owner} />
              <Field k="Contact" v={<>{o.contact}<div className="text-[13px] font-normal text-muted-foreground">{o.email}</div></>} />
              <Field k="Last contact" v={<span className={o.inactivityDays >= 7 ? "text-amber" : ""}>{o.inactivityDays} days ago</span>} />
            </div>
            <p className="mt-4 text-[14px] leading-relaxed text-muted-foreground">{o.requirement}</p>
          </Panel>

          <Panel title="Reviews and approvals">
            {runs.length === 0 && approvals.length === 0 ? <p className="text-[14px] text-muted-foreground">RevPilot hasn't reviewed this deal yet.</p> : (
              <div className="space-y-1">
                {runs.map((r) => <Link key={r.id} href={`/agents/${r.id}`} className="flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-[14px] hover:bg-muted/60"><span>Review · {ago(r.startedAt)}</span><Pill status={r.status} /></Link>)}
                {approvals.map((a) => <Link key={a.id} href={`/approvals/${a.id}`} className="flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-[14px] hover:bg-muted/60"><span>Email approval</span><Pill status={a.status} /></Link>)}
              </div>
            )}
            <Disclosure label="Technical references" className="mt-3">
              <div className="mono space-y-1 text-muted-foreground">
                <div>Opportunity {o.id}</div>
                {o.riskReasons.map((r, i) => <div key={i}>Rule: {r}</div>)}
                {runs.map((r) => <div key={r.id}>{r.id} · {r.correlationId}</div>)}
                {approvals.map((a) => <div key={a.id}>Approval {a.id}</div>)}
              </div>
            </Disclosure>
          </Panel>
        </div>
      </div>
    </div>
  );
}
