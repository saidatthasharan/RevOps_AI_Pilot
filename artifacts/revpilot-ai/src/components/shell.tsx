import { useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { Show, useClerk } from "@clerk/react";
import { Menu, X } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetWorkspaceQueryKey, useSelectDemoPersona } from "@workspace/api-client-react";
import { cn } from "@/lib/utils";
import { useWorkspace } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/format";

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

const nav = [
  { href: "/dashboard", label: "Dashboard", key: "dash" },
  { href: "/leads", label: "Leads", key: "leads" },
  { href: "/opportunities", label: "Opportunities", key: "opps" },
  { href: "/agents", label: "AI Workspace", key: "runs" },
  { href: "/workflows", label: "Workflows", key: "workflows" },
  { href: "/approvals", label: "Approvals", key: "appr" },
  { href: "/audit", label: "Activity", key: "audit" },
  { href: "/evaluations", label: "Evaluations", key: "evals" },
  { href: "/integrations", label: "Integrations", key: "integrations" },
  { href: "/settings", label: "Settings", key: "settings" },
];

export function Shell({ children }: { children: ReactNode }) {
  const [loc] = useLocation();
  const [open, setOpen] = useState(false);
  const { data: ws } = useWorkspace();
  const qc = useQueryClient();
  const { toast } = useToast();
  const selectPersona = useSelectDemoPersona();
  const pending = ws?.approvals.filter((a) => a.status.toLowerCase().includes("pend")).length ?? 0;
  const active = (href: string) => loc === href || loc.startsWith(href + "/") || (href === "/dashboard" && loc === "/");
  const changePersona = (persona: "sales-rep" | "sales-manager" | null) => {
    selectPersona.mutate({ data: { persona } }, {
      onSuccess: () => { void qc.invalidateQueries({ queryKey: getGetWorkspaceQueryKey() }); },
      onError: (error) => toast({ title: "Persona selection failed", description: errMsg(error), variant: "destructive" }),
    });
  };

  const side = (
    <div className="flex min-h-full flex-col">
      <Link href="/" data-testid="link-home" className="px-6 pb-6 pt-7">
        <div className="text-[16px] font-semibold tracking-tight">RevPilot AI</div>
        <div className="mt-0.5 truncate text-[12.5px] text-muted-foreground" data-testid="text-tenant">{ws?.tenantName ?? "Loading…"}</div>
      </Link>
      <nav className="flex-1 space-y-0.5 px-3" aria-label="Main">
        {nav.map((n) => (
          <Link
            key={n.href}
            href={n.href}
            onClick={() => setOpen(false)}
            data-testid={`link-nav-${n.key}`}
            aria-current={active(n.href) ? "page" : undefined}
            className={cn(
              "flex items-center rounded-md px-3 py-2.5 text-[14.5px] transition-colors",
              active(n.href) ? "bg-card font-medium text-foreground shadow-sm" : "text-sidebar-foreground hover:bg-card/60 hover:text-foreground",
            )}
          >
            <span className="flex-1">{n.label}</span>
            {n.key === "appr" && pending > 0 && (
              <span className="num rounded-full bg-primary px-2 py-0.5 text-[11.5px] font-semibold text-primary-foreground" aria-label={`${pending} waiting`}>{pending}</span>
            )}
          </Link>
        ))}
      </nav>
      <div className="mx-4 mb-4 rounded-lg border border-sidebar-border bg-card/70 p-3" data-testid="panel-demo-persona">
        <label htmlFor="demo-persona-picker" className="block text-[12px] font-semibold">Demo persona</label>
        <select
          id="demo-persona-picker"
          data-testid="select-demo-persona"
          className="mt-2 h-9 w-full rounded-md border border-input bg-background px-2 text-[13px]"
          value={ws?.demoPersona ?? ""}
          disabled={selectPersona.isPending}
          onChange={(event) => changePersona(event.target.value === "sales-rep" ? "sales-rep" : event.target.value === "sales-manager" ? "sales-manager" : null)}
        >
          <option value="">No simulated role</option>
          <option value="sales-rep">Sales Rep</option>
          <option value="sales-manager">Sales Manager / Approver</option>
        </select>
        <p className="mt-2 text-[11.5px] leading-snug text-muted-foreground" data-testid="text-persona-notice">
          Synthetic role simulation only. Not production sign-in or customer authorization.
          {ws?.demoPersona === "sales-rep" && <span className="mt-1 block font-medium text-rose">Sales Rep cannot approve.</span>}
        </p>
      </div>
      <div className="space-y-3 p-4">
        <Account name={ws?.userName} canApprove={ws?.canApprove} />
      </div>
    </div>
  );

  return (
    <div className="min-h-[100dvh] lg:grid lg:grid-cols-[256px_1fr]">
      <aside className="sticky top-0 hidden h-[100dvh] overflow-y-auto border-r border-sidebar-border bg-sidebar lg:block">{side}</aside>
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button type="button" aria-label="Close navigation" data-testid="button-close-navigation" className="absolute inset-0 cursor-default bg-foreground/20" onClick={() => setOpen(false)} />
          <aside id="mobile-navigation" className="rise absolute left-0 top-0 h-full w-72 overflow-y-auto border-r border-sidebar-border bg-sidebar">{side}</aside>
        </div>
      )}
      <div className="min-w-0">
        <header className="sticky top-0 z-40 flex h-14 items-center gap-3 border-b border-border/70 bg-background/90 px-5 backdrop-blur md:px-10">
          <button className="rounded-md p-1 lg:hidden" onClick={() => setOpen(!open)} aria-label="Toggle navigation" aria-expanded={open} aria-controls="mobile-navigation" data-testid="button-menu">
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
          <span className="text-[13px] text-muted-foreground">
            Demo · synthetic data
          </span>
          <span className="ml-auto hidden text-[13px] text-muted-foreground md:block" title="No real customer email or CRM is connected.">
            No live CRM or email
          </span>
        </header>
        <main className="mx-auto max-w-[1180px] px-5 py-8 md:px-10 md:py-12">{children}</main>
      </div>
    </div>
  );
}

function Account({ name, canApprove }: { name?: string; canApprove?: boolean }) {
  return (
    <>
      <Show when="signed-in">
        <SignedInCard name={name} canApprove={canApprove} />
      </Show>
      <Show when="signed-out">
        <div className="flex gap-2">
          <Link href="/sign-in" data-testid="link-signin" className="flex-1 rounded-lg bg-primary py-2 text-center text-[14px] font-medium text-primary-foreground hover:brightness-110">Sign in</Link>
          <Link href="/sign-up" data-testid="link-signup" className="flex-1 rounded-lg border border-input bg-card py-2 text-center text-[14px] font-medium hover:bg-muted">Sign up</Link>
        </div>
        <p className="px-1 text-[12.5px] leading-snug text-muted-foreground">Demo actions use the persona selector above. Clerk sign-in does not grant demo approval permissions.</p>
      </Show>
    </>
  );
}

function SignedInCard({ name, canApprove }: { name?: string; canApprove?: boolean }) {
  const { signOut } = useClerk();
  const initials = (name || "U").split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
  return (
    <div className="flex items-center gap-3 rounded-xl bg-card p-3 shadow-sm">
      <div className="grid h-9 w-9 place-items-center rounded-full bg-accent text-[13px] font-semibold text-primary">{initials}</div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] font-medium" data-testid="text-username">{name || "Signed in"}</div>
        <div className="text-[12.5px] text-muted-foreground">{canApprove ? "Can approve" : "View only"}</div>
      </div>
      <button aria-label="Sign out" data-testid="button-signout" onClick={() => signOut({ redirectUrl: basePath || "/" })} className="rounded-md px-2 py-1.5 text-[13px] text-muted-foreground hover:bg-muted hover:text-foreground">
        Sign out
      </button>
    </div>
  );
}
