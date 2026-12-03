import type { ReactNode } from "react";
import { Link, useLocation } from "wouter";
import type { TimelineStep } from "@workspace/api-client-react";
import { cn } from "@/lib/utils";
import { dotClass, dt, statusLabel, toneClass, toneOf } from "@/lib/format";

export function Pill({ status, className }: { status: string; className?: string }) {
  const t = toneOf(status);
  return (
    <span
      data-testid={`status-${status}`}
      title={status}
      className={cn("inline-flex items-center whitespace-nowrap rounded px-2 py-0.5 text-[12px] font-medium", toneClass[t], className)}
    >
      {statusLabel(status)}
    </span>
  );
}

export function Tag({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-[12px] text-muted-foreground", className)}>{children}</span>;
}

export function PageHeader({ eyebrow, title, sub, actions }: { eyebrow?: string; title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="rise mb-8 flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
      <div className="max-w-2xl">
        {eyebrow && <div className="mb-2 text-[13px] font-medium text-primary">{eyebrow}</div>}
        <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.02em] text-foreground md:text-[32px]">{title}</h1>
        {sub && <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Panel({ title, meta, children, className, bodyClass }: { title?: ReactNode; meta?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={cn("panel rise overflow-hidden", className)}>
      {title && (
        <header className="flex items-center justify-between gap-3 px-6 pt-5">
          <h2 className="text-[16px] font-semibold tracking-tight text-foreground">{title}</h2>
          {meta && <div className="text-[13px] text-muted-foreground">{meta}</div>}
        </header>
      )}
      <div className={cn("p-6", title && "pt-4", bodyClass)}>{children}</div>
    </section>
  );
}

/** Collapsible area for technical detail (native details/summary, keyboard accessible). */
export function Disclosure({ label, children, className, testId, defaultOpen }: { label: ReactNode; children: ReactNode; className?: string; testId?: string; defaultOpen?: boolean }) {
  return (
    <details className={cn("disclose group", className)} data-testid={testId} open={defaultOpen}>
      <summary className="inline-flex items-center gap-1.5 rounded-md py-1 text-[13px] font-medium text-muted-foreground hover:text-foreground">
        {label}
      </summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}

/** Shared four-question summary for every AI recommendation. */
export function Brief({ happened, matters, suggest, next, testId }: { happened: ReactNode; matters: ReactNode; suggest: ReactNode; next: ReactNode; testId?: string }) {
  const rows: [string, ReactNode][] = [
    ["What happened", happened],
    ["Why it matters", matters],
    ["What we suggest", suggest],
    ["What you can do", next],
  ];
  return (
    <dl className="divide-y divide-border" data-testid={testId}>
      {rows.map(([k, v], i) => (
        <div key={k} className="grid gap-1 py-4 first:pt-0 last:pb-0 sm:grid-cols-[150px_1fr] sm:gap-6">
          <dt className={cn("text-[13px] font-semibold", i === 2 ? "text-primary" : "text-muted-foreground")}>{k}</dt>
          <dd className="text-[15px] leading-relaxed text-foreground">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Skel({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-lg bg-muted", className)} />;
}

export function PageSkeleton() {
  return (
    <div className="space-y-6" data-testid="state-loading">
      <Skel className="h-9 w-72 max-w-full" />
      <Skel className="h-4 w-96 max-w-full" />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
        {Array.from({ length: 3 }).map((_, i) => <Skel key={i} className="h-28" />)}
      </div>
      <Skel className="h-72" />
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <div className="panel mx-auto mt-16 max-w-md p-8 text-center" data-testid="state-error">
      <div className="text-[16px] font-semibold">We couldn't load your workspace</div>
      <p className="mt-1 text-[14px] text-muted-foreground">{error}</p>
      <button data-testid="button-retry-load" onClick={onRetry} className={cn(btn.ghost, "mt-5")}>
        Try again
      </button>
    </div>
  );
}

export function Empty({ title, body, action }: { title: string; body: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center" data-testid="state-empty">
      <div className="text-[16px] font-semibold">{title}</div>
      <div className="mt-1 max-w-sm text-[14px] leading-relaxed text-muted-foreground">{body}</div>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function AuthCta({ authenticated, what }: { authenticated: boolean; what: string }) {
  const [location] = useLocation();
  const redirect = `?redirect_url=${encodeURIComponent(location)}`;
  return (
    <div className="flex flex-col gap-4 rounded-xl bg-accent px-5 py-4 sm:flex-row sm:items-center sm:justify-between" data-testid="cta-auth">
      <div className="flex gap-3">
        <div>
          <div className="text-[14px] font-semibold">{authenticated ? "You can view, but not approve yet" : "Sign in to take action"}</div>
          <p className="text-[14px] leading-relaxed text-muted-foreground">
            {authenticated
              ? `Your account isn't set up as an approver for this workspace, so you can't ${what}. This is checked on the server too.`
              : `Anyone can look around this demo. To ${what}, please sign in — signed-in users get demo approver access.`}
          </p>
        </div>
      </div>
      {!authenticated && (
        <div className="flex shrink-0 gap-2">
          <Link href={`/sign-in${redirect}`} data-testid="link-signin-cta" className={btn.primary}>Sign in</Link>
          <Link href={`/sign-up${redirect}`} data-testid="link-signup-cta" className={btn.ghost}>Create account</Link>
        </div>
      )}
    </div>
  );
}

export function Bar({ value, tone = "steel" }: { value: number; tone?: "amber" | "teal" | "steel" | "rose" }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <div className={cn("h-full origin-left rounded-full transition-transform duration-700", dotClass[tone])} style={{ width: "100%", transform: `scaleX(${v / 100})` }} />
    </div>
  );
}

/** Plain-English names for the four logical agents. */
export function agentLabel(agent: string) {
  const a = agent.toLowerCase();
  if (a.includes("lead")) return "Lead review";
  if (a.includes("opportunity")) return "Deal review";
  if (a.includes("action")) return "Follow-up writer";
  if (a.includes("govern")) return "Safety check";
  return agent;
}

export function agentTone(_agent: string) {
  return "text-muted-foreground";
}

export function Timeline({ steps }: { steps: TimelineStep[] }) {
  if (!steps.length) return <p className="text-[14px] text-muted-foreground">No steps recorded yet.</p>;
  return (
    <ol className="relative">
      {steps.map((s, i) => {
        const t = toneOf(s.status);
        return (
          <li key={s.id} className="relative grid grid-cols-[20px_1fr] gap-4 pb-7 last:pb-0" data-testid={`timeline-step-${s.id}`}>
            {i < steps.length - 1 && <span className="absolute left-[9px] top-5 h-full w-px bg-border" />}
            <span className={cn("relative z-10 mt-1.5 h-[9px] w-[9px] translate-x-[5px] rounded-full ring-4 ring-card", dotClass[t])} />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-[15px] font-medium">{s.label}</span>
                <Pill status={s.status} />
                <span className="num ml-auto text-[13px] text-muted-foreground">{dt(s.timestamp, "d MMM, HH:mm")}</span>
              </div>
              <div className="mt-0.5 text-[13px] text-muted-foreground">{agentLabel(s.agent)}</div>
              <Disclosure label="Show what went in and out" className="mt-1">
                <div className="grid gap-2 md:grid-cols-2">
                  <IO label="Input" text={s.input} />
                  <IO label="Output" text={s.output} />
                </div>
                <div className="mono mt-2 text-muted-foreground">{s.agent} · {s.id} · {dt(s.timestamp, "d MMM HH:mm:ss")}</div>
              </Disclosure>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function IO({ label, text }: { label: string; text: string }) {
  return (
    <div className="rounded-lg bg-muted/70 px-3 py-2.5">
      <div className="eyebrow mb-1">{label}</div>
      <div className="mono break-words leading-relaxed text-foreground/85">{text || "—"}</div>
    </div>
  );
}

export function Field({ k, v, mono }: { k: string; v: ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5">
      <span className="text-[14px] text-muted-foreground">{k}</span>
      <span className={cn("text-right text-[14px] font-medium", mono && "num")}>{v}</span>
    </div>
  );
}

export function SearchInput({ value, onChange, placeholder, testId }: { value: string; onChange: (v: string) => void; placeholder: string; testId: string }) {
  return (
    <input
      type="search"
      aria-label={placeholder}
      data-testid={testId}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className="h-10 w-full rounded-lg border border-input bg-card px-3.5 text-[14px] outline-none placeholder:text-muted-foreground/80 focus:border-primary focus:ring-2 focus:ring-primary/15 sm:w-72"
    />
  );
}

export function Seg<T extends string>({ value, options, onChange, testId, disabled, labels }: { value: T; options: readonly T[]; onChange: (v: NoInfer<T>) => void; testId: string; disabled?: boolean; labels?: Partial<Record<T, string>> }) {
  return (
    <div role="radiogroup" className="inline-flex flex-wrap gap-1 rounded-lg bg-muted p-1">
      {options.map((o) => (
        <button
          key={o}
          role="radio"
          aria-checked={value === o}
          disabled={disabled}
          data-testid={`${testId}-${o}`}
          onClick={() => onChange(o)}
          className={cn(
            "rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors disabled:opacity-50",
            value === o ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {labels?.[o] ?? o}
        </button>
      ))}
    </div>
  );
}

export const btn = {
  primary: "inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-[14px] font-medium text-primary-foreground transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50",
  ghost: "inline-flex items-center justify-center gap-2 rounded-lg border border-input bg-card px-4 py-2 text-[14px] font-medium text-foreground transition hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50",
  danger: "inline-flex items-center justify-center gap-2 rounded-lg border border-rose/30 bg-card px-4 py-2 text-[14px] font-medium text-rose transition hover:bg-rose/[0.06] disabled:cursor-not-allowed disabled:opacity-50",
};
