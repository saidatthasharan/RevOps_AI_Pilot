import { useMemo, useState } from "react";
import { useEvalRun, useWorkspace } from "@/lib/api";
import { dt, errMsg } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Empty, ErrorState, PageHeader, PageSkeleton, Panel, Pill, Seg, btn } from "@/components/kit";

const F = ["All", "Pass", "Fail", "Not run"] as const;
const norm = (s: string) => { const x = s.toLowerCase(); return x.includes("pass") ? "Pass" : x.includes("fail") ? "Fail" : "Not run"; };

export default function Evaluations() {
  const q = useWorkspace();
  const run = useEvalRun();
  const [f, setF] = useState<(typeof F)[number]>("All");
  const [cat, setCat] = useState<string>("All");
  const evals = q.data?.evaluations ?? [];
  const cats = useMemo(() => {
    const m = new Map<string, { pass: number; fail: number; nr: number }>();
    evals.forEach((e) => { const c = m.get(e.category) ?? { pass: 0, fail: 0, nr: 0 }; const n = norm(e.status); if (n === "Pass") c.pass++; else if (n === "Fail") c.fail++; else c.nr++; m.set(e.category, c); });
    return [...m.entries()];
  }, [evals]);
  if (q.isLoading) return <PageSkeleton />;
  if (q.isError || !q.data) return <ErrorState error={errMsg(q.error)} onRetry={() => q.refetch()} />;
  const pass = evals.filter((e) => norm(e.status) === "Pass").length, fail = evals.filter((e) => norm(e.status) === "Fail").length, nr = evals.length - pass - fail;
  const last = evals.map((e) => e.executedAt).filter(Boolean).sort().pop();
  const rows = evals.filter((e) => (f === "All" || norm(e.status) === f) && (cat === "All" || e.category === cat));

  return (
    <div>
      <PageHeader title="Evaluations" sub={`Run ${evals.length} checks on lead reviews, deal alerts, approvals and retries.`}
        actions={<button data-testid="button-run-evals" disabled={run.isPending} onClick={() => run.mutate()} className={btn.primary}>{run.isPending ? "Running checks…" : "Run all checks"}</button>} />

      <div className="mb-8 flex flex-wrap items-baseline gap-x-10 gap-y-3">
        <Stat k="Passed" v={pass} c="text-teal" />
        <Stat k="Failed" v={fail} c={fail ? "text-rose" : ""} />
        <Stat k="Not run yet" v={nr} c="text-muted-foreground" />
        <div className="text-[14px] text-muted-foreground">Last run <span className="font-medium text-foreground">{last ? dt(last) : "never"}</span></div>
      </div>

      {cats.length > 0 && (
        <div className="mb-6 flex flex-wrap gap-2">
          {cats.map(([c, v]) => (
            <button key={c} data-testid={`button-cat-${c}`} aria-pressed={cat === c} onClick={() => setCat(cat === c ? "All" : c)}
              className={cn("rounded-full border px-3.5 py-1.5 text-[13.5px] transition-colors", cat === c ? "border-primary bg-accent text-primary" : "border-input bg-card hover:bg-muted")}>
              {c} <span className="num ml-1 text-muted-foreground">{v.pass}/{v.pass + v.fail + v.nr}</span>
            </button>
          ))}
        </div>
      )}
      <div className="mb-4 flex flex-wrap items-center gap-3"><Seg value={f} options={F} onChange={setF} testId="filter-eval" labels={{ Pass: "Passed", Fail: "Failed" }} />{cat !== "All" && <button className="text-[13px] font-medium text-primary hover:underline" onClick={() => setCat("All")}>Clear {cat}</button>}</div>
      <Panel bodyClass="p-2">
        {rows.length === 0 ? <Empty title="No scenarios here" body="Nothing matches this filter. Try All." /> : (
          <ul className="divide-y divide-border">
            {rows.map((e) => (
              <li key={e.id} className="px-4 py-4" data-testid={`row-eval-${e.id}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[14.5px] font-medium">{e.name}</div>
                    <div className="text-[13px] text-muted-foreground">{e.category}</div>
                  </div>
                  <Pill status={e.status} />
                </div>
                {norm(e.status) === "Fail" && e.actual && <p className="mt-2 text-[14px] text-rose">Got: {e.actual}</p>}
                <details className="disclose mt-1.5">
                  <summary className="text-[13px] text-muted-foreground hover:text-foreground">Expected vs actual</summary>
                  <div className="mono mt-2 grid gap-2 text-muted-foreground md:grid-cols-2">
                    <div className="rounded-lg bg-muted/60 p-3"><div className="mb-1 font-sans text-[12.5px] font-semibold">Expected</div>{e.expected}</div>
                    <div className={cn("rounded-lg bg-muted/60 p-3", norm(e.status) === "Fail" && "text-rose")}><div className="mb-1 font-sans text-[12.5px] font-semibold text-muted-foreground">Actual</div>{e.actual || "Not run yet"}</div>
                  </div>
                  <div className="mono mt-2 text-muted-foreground">{e.id}{e.executedAt ? ` · ${dt(e.executedAt)}` : ""}</div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

function Stat({ k, v, c }: { k: string; v: number; c: string }) {
  return <div className="flex items-baseline gap-2"><span className={`num text-[28px] font-semibold ${c}`}>{v}</span><span className="text-[14px] text-muted-foreground">{k}</span></div>;
}
