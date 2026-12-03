import "./_group.css";
import type { ReactNode } from "react";

// Exact copy of PageHeader from artifacts/revpilot-ai/src/components/kit.tsx (pre-redesign baseline)
function PageHeader({ eyebrow, title, sub, actions }: { eyebrow: string; title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="rise mb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
      <div className="max-w-2xl">
        <div className="eyebrow mb-2">{eyebrow}</div>
        <h1 className="display text-[34px] leading-[1.05] text-foreground md:text-[40px]">{title}</h1>
        {sub && <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Current() {
  return (
    <div className="rp-before min-h-screen p-8">
      <PageHeader
        eyebrow="Revenue Command Centre"
        title={<>The pipeline, <em className="text-primary">with receipts.</em></>}
        sub="Every number below is computed from synthetic CRM records. Every agent action shows its evidence, and nothing leaves the building without a human approval."
      />
    </div>
  );
}

export default Current;
