import { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import type { SettingsInputOperatingMode } from "@workspace/api-client-react";
import { Switch } from "@/components/ui/switch";
import { useSaveSettings, useWorkspace } from "@/lib/api";
import { errMsg, isProviderGemini } from "@/lib/format";
import { cn } from "@/lib/utils";
import { AuthCta, Disclosure, ErrorState, Field, PageHeader, PageSkeleton, Panel, btn } from "@/components/kit";

const MODES: { m: SettingsInputOperatingMode; d: string }[] = [
  { m: "Observe", d: "Review deals and drafts without recording any practice CRM activities." },
  { m: "Approve", d: "Review each draft and approve it before a practice CRM activity is recorded." },
  { m: "Autonomous", d: "RevPilot prepares the follow-up, but still needs your approval to record a practice activity." },
];

export default function SettingsPage() {
  const { theme, setTheme } = useTheme();
  const q = useWorkspace();
  const save = useSaveSettings();
  const [mode, setMode] = useState<SettingsInputOperatingMode>("Approve");
  const [fail, setFail] = useState(false);
  const st = q.data?.settings;
  useEffect(() => {
    if (st) { setMode(st.operatingMode as SettingsInputOperatingMode); setFail(st.simulateFailure); }
  }, [st?.operatingMode, st?.simulateFailure]); // eslint-disable-line react-hooks/exhaustive-deps
  if (q.isLoading) return <PageSkeleton />;
  if (q.isError || !q.data || !st) return <ErrorState error={errMsg(q.error)} onRetry={() => q.refetch()} />;
  const can = q.data.canApprove;
  const dirty = mode !== st.operatingMode || fail !== st.simulateFailure;
  const selectedTheme = theme ?? "light";

  return (
    <div>
      <PageHeader title="Settings" sub="Set your display and review preferences." />
      {!can && <div className="mb-6"><AuthCta authenticated={q.data.authenticated} what="change how RevPilot works or try a failed practice update" /></div>}
      <div className="max-w-3xl space-y-6">
        <Panel title="Appearance" meta="Saved on this device">
          <fieldset>
            <legend className="mb-3 text-[14px] text-muted-foreground">Color theme</legend>
            <div role="group" aria-label="Color theme options" className="flex flex-wrap gap-2">
              {(["light", "dark", "system"] as const).map((choice) => (
                <button
                  key={choice}
                  type="button"
                  aria-pressed={selectedTheme === choice}
                  data-testid={`theme-${choice}`}
                  onClick={() => setTheme(choice)}
                  className={cn(
                    "min-w-24 rounded-md border px-4 py-2 text-[14px] capitalize transition-colors",
                    selectedTheme === choice
                      ? "border-primary bg-accent font-medium text-accent-foreground"
                      : "border-border text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {choice}
                </button>
              ))}
            </div>
            <p className="mt-3 text-[13px] text-muted-foreground">
              {selectedTheme === "system" ? "Follows your device's appearance setting." : `Always use the ${selectedTheme} theme.`}
            </p>
          </fieldset>
        </Panel>

        <Panel title="How much should RevPilot do?">
          <div role="radiogroup" aria-label="Operating mode" className="divide-y divide-border">
            {MODES.map(({ m, d }) => (
              <button key={m} role="radio" aria-checked={mode === m} disabled={!can} data-testid={`radio-mode-${m}`} onClick={() => setMode(m)}
                className={cn("flex w-full gap-3 py-4 text-left transition-colors first:pt-1 last:pb-1 disabled:cursor-not-allowed", mode === m && "text-primary")}>
                <span className={cn("mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full border", mode === m ? "border-primary" : "border-muted-foreground/50")}>{mode === m && <span className="h-2 w-2 rounded-full bg-primary" />}</span>
                <span><span className="block text-[15px] font-medium">{m}</span><span className="text-[14px] text-muted-foreground">{d}</span></span>
              </button>
            ))}
          </div>
        </Panel>

        <Panel title="Practice a failure">
          <div className="flex items-start justify-between gap-4">
            <div><div className="text-[15px] font-medium">Try a failed practice update</div><p className="text-[14px] text-muted-foreground">The first approved update fails before it is recorded. Retry safely to see recovery in action.</p></div>
            <Switch data-testid="switch-failure" checked={fail} disabled={!can} onCheckedChange={setFail} />
          </div>
        </Panel>
        <div className="flex items-center gap-3">
          <button data-testid="button-save-settings" disabled={!can || !dirty || save.isPending} onClick={() => save.mutate({ data: { operatingMode: mode, simulateFailure: fail } })} className={btn.primary}>{save.isPending ? "Saving…" : "Save changes"}</button>
          {dirty && can && <button className={btn.ghost} onClick={() => { setMode(st.operatingMode as SettingsInputOperatingMode); setFail(st.simulateFailure); }}>Discard</button>}
        </div>

        <Disclosure label="Connection and demo details">
          <Panel className="mt-4">
            <Field k="Suggestions powered by" v={isProviderGemini(st.provider) ? "Gemini" : "Built-in rules"} />
            <Field k="Gemini connected" v={st.geminiConfigured ? "Yes" : "No"} />
            <Field k="Demo mode" v={st.demoMode ? "Practice data" : "Off"} />
            <Field k="Approval needed" v={st.approvalRequired ? "Always" : "No"} />
            <Field k="CRM" v={st.crmConnected ? "Connected" : "Not connected"} />
            <Field k="Email sending" v="Simulated; nothing is sent" />
            <Field k="Calendar / Slack" v="Not connected" />
          </Panel>
        </Disclosure>
        <Disclosure label="Safety limits">
          <ul className="mt-3 list-disc space-y-2 pl-5 text-[14px] leading-relaxed text-muted-foreground">{st.limitations.map((l, i) => <li key={i}>{l}</li>)}</ul>
        </Disclosure>
      </div>
    </div>
  );
}
