import { useState } from "react";
import { Link, useParams } from "wouter";
import type { Approval } from "@workspace/api-client-react";
import { useDecide, useRetry, useWorkspace } from "@/lib/api";
import { ago, dt, errMsg, inr } from "@/lib/format";
import { cn } from "@/lib/utils";
import { AuthCta, Brief, Disclosure, Empty, ErrorState, Field, PageHeader, PageSkeleton, Panel, Pill, btn } from "@/components/kit";

export default function Approvals() {
  const { id } = useParams<{ id?: string }>();
  const q = useWorkspace();
  if (q.isLoading) return <PageSkeleton />;
  if (q.isError || !q.data) return <ErrorState error={errMsg(q.error)} onRetry={() => q.refetch()} />;
  const ws = q.data;
  const list = [...ws.approvals].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const sel = list.find((a) => a.id === id) ?? list[0];

  return (
    <div>
      <PageHeader title="Approvals" sub="Review follow-up drafts. Approval records a practice CRM activity; no email is sent." />
      {!ws.canApprove && <div className="mb-6"><AuthCta authenticated={ws.authenticated} what="approve, decline or retry practice actions" /></div>}
      {list.length === 0 ? (
        <Panel><Empty title="Nothing waiting for you" body="Review a quiet deal to create a follow-up draft here." action={<Link href="/opportunities/opp-1" className={btn.primary}>Open Meridian deal</Link>} /></Panel>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
          <nav aria-label="Approvals" className="lg:sticky lg:top-20 lg:self-start">
            <div className="mb-2 px-3 text-[13px] font-semibold text-muted-foreground">{list.length} drafts</div>
            <div className="space-y-1">
              {list.map((a) => (
                <Link key={a.id} href={`/approvals/${a.id}`} data-testid={`link-approval-${a.id}`} aria-current={sel?.id === a.id ? "page" : undefined}
                  className={cn("block rounded-lg px-3 py-2.5 hover:bg-card", sel?.id === a.id && "bg-card shadow-sm")}>
                  <div className="truncate text-[14.5px] font-medium">{a.account}</div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-[13px] text-muted-foreground"><span className="num">{inr(a.value)} · {ago(a.createdAt)}</span><Pill status={a.status} /></div>
                </Link>
              ))}
            </div>
          </nav>
          {sel && <Detail a={sel} canApprove={ws.canApprove} key={sel.id} />}
        </div>
      )}
    </div>
  );
}

function Detail({ a, canApprove }: { a: Approval; canApprove: boolean }) {
  const [reason, setReason] = useState("");
  const decide = useDecide();
  const retry = useRetry();
  const st = a.status.toLowerCase();
  const pending = st.includes("pend");
  const expired = new Date(a.expiresAt).getTime() < Date.now();
  const failed = /fail/.test(st) || /fail/i.test(a.outcome);
  const send = (decision: "approve" | "reject") => decide.mutate({ id: a.id, data: { decision, actionHash: a.actionHash, reason: reason.trim() || undefined } });

  return (
    <div className="space-y-6">
      <Panel>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[20px] font-semibold tracking-tight">Follow-up to {a.account}</h2>
            <div className="text-[14px] text-muted-foreground"><Link href={`/opportunities/${a.opportunityId}`} className="hover:text-primary">{a.opportunityName}</Link> · <span className="num">{inr(a.value)}</span></div>
          </div>
          <Pill status={a.status} />
        </div>
        <div className="mt-6">
          <Brief
            testId="brief-approval"
            happened="RevPilot reviewed this deal's recorded history and prepared the follow-up below."
            matters={<>{inr(a.value)} is at stake. A timely, polite check-in keeps the conversation alive.</>}
            suggest={<>Use this draft to check in with {a.action.recipient}. In this demo, approval records a practice activity only.</>}
            next={pending ? (expired ? "This request has expired. Run a new review from the deal to get a fresh draft." : <>Approve this exact draft or decline it. Please decide by {dt(a.expiresAt, "d MMM, HH:mm")}.</>) : failed ? "The practice CRM update failed. Retry safely; it won't be recorded twice." : "No action needed. The decision is recorded below."}
          />
        </div>
      </Panel>

      <Panel title="The email">
        <div className="text-[14px] text-muted-foreground">To <span className="text-foreground">{a.action.recipient}</span></div>
        <div className="mt-1 text-[14px] text-muted-foreground">Subject <span className="font-medium text-foreground">{a.action.subject}</span></div>
        <pre data-testid="text-draft" className="mt-5 whitespace-pre-wrap rounded-xl bg-muted/60 p-5 font-sans text-[15px] leading-relaxed">{a.action.content}</pre>
        <p className="mt-3 text-[13px] text-muted-foreground">Practice mode: no real email will be sent. The draft is read-only, so the exact content you approve is what gets recorded.</p>
      </Panel>

      <Panel title={pending ? "Your decision" : "Decision"}>
        {pending && (
          <div className="space-y-4">
            <label className="block">
              <span className="text-[14px] font-medium">Note <span className="font-normal text-muted-foreground">(optional)</span></span>
              <textarea data-testid="input-reason" maxLength={500} disabled={!canApprove} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="Why are you approving or declining?" className="mt-1.5 w-full rounded-lg border border-input bg-card px-3.5 py-2.5 text-[14px] outline-none focus:border-primary focus:ring-2 focus:ring-primary/15 disabled:opacity-50" />
            </label>
            {expired && <p className="text-[14px] text-rose">This request has expired, so it can no longer be approved.</p>}
            <div className="flex flex-wrap gap-2">
              <button data-testid="button-approve" disabled={!canApprove || expired || decide.isPending} onClick={() => send("approve")} className={btn.primary}>Approve practice action</button>
              <button data-testid="button-reject" disabled={!canApprove || expired || decide.isPending} onClick={() => send("reject")} className={btn.danger}>Decline</button>
            </div>
          </div>
        )}
        {!pending && (
          <div className="divide-y divide-border">
            <Field k="Result" v={a.outcome || "—"} />
            {a.approvedBy && <Field k="Decided by" v={a.approvedBy} />}
            {a.decidedAt && <Field k="Decided on" v={dt(a.decidedAt)} />}
          </div>
        )}
        {failed && (
          <button data-testid="button-retry" disabled={!canApprove || expired || retry.isPending} onClick={() => retry.mutate({ id: a.id })} className={cn(btn.ghost, "mt-4")}>
            {retry.isPending ? "Retrying…" : "Retry practice update"}
          </button>
        )}

        <Disclosure label="Evidence and technical details" className="mt-6" testId="details-approval">
          <div className="mb-2 text-[13px] font-semibold text-muted-foreground">What the draft is based on</div>
          <ul className="space-y-1.5">{a.evidence.map((e, i) => <li key={i} className="flex gap-2.5 text-[14px]"><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary/70" />{e}</li>)}</ul>
          <div className="mt-5 divide-y divide-border">
            <Field k="Tool" v={<span className="mono">{a.action.tool}</span>} />
            <Field k="Created" v={dt(a.createdAt)} />
            <Field k="Expires" v={<span className={expired && pending ? "text-rose" : ""}>{dt(a.expiresAt)}</span>} />
            <Field k="Review" v={<Link href={`/agents/${a.runId}`} className="mono hover:text-primary">{a.runId}</Link>} />
            {a.activityId && <Field k="CRM entry (practice)" v={<span className="mono">{a.activityId}</span>} />}
            {pending && a.outcome && <Field k="Outcome" v={a.outcome} />}
          </div>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <div className="rounded-lg bg-muted/60 px-3.5 py-2.5"><div className="text-[12.5px] text-muted-foreground">Action fingerprint (hash)</div><div className="mono break-all" data-testid="text-action-hash">{a.actionHash}</div></div>
            <div className="rounded-lg bg-muted/60 px-3.5 py-2.5"><div className="text-[12.5px] text-muted-foreground">Idempotency key</div><div className="mono break-all">{a.idempotencyKey}</div></div>
          </div>
        </Disclosure>
      </Panel>
    </div>
  );
}
