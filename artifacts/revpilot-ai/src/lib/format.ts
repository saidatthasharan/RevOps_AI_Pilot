import { format, formatDistanceStrict, parseISO } from "date-fns";

/** Indian currency in familiar words: ₹25 lakh, ₹2.09 crore. Pass compact=false for full rupees. */
export function inr(v: number | null | undefined, compact = true): string {
  if (v == null || Number.isNaN(v)) return "—";
  const a = Math.abs(v);
  if (compact && a >= 1e7) return `₹${(v / 1e7).toFixed(2).replace(/\.?0+$/, "")} crore`;
  if (compact && a >= 1e5) return `₹${(v / 1e5).toFixed(a >= 1e6 ? 1 : 2).replace(/\.?0+$/, "")} lakh`;
  return `₹${Math.round(v).toLocaleString("en-IN")}`;
}

/** Short axis label: ₹25L, ₹2.1Cr */
export function inrAxis(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e7) return `₹${(v / 1e7).toFixed(1).replace(/\.0$/, "")}Cr`;
  if (a >= 1e5) return `₹${Math.round(v / 1e5)}L`;
  return `₹${Math.round(v).toLocaleString("en-IN")}`;
}

/** Probability may be stored 0..1 or 0..100. */
export function pct(p: number): number {
  return Math.round(p <= 1 ? p * 100 : p);
}

export function dt(s?: string, f = "d MMM yyyy, HH:mm"): string {
  if (!s) return "—";
  try {
    return format(parseISO(s), f);
  } catch {
    return s;
  }
}

export function ago(s: string | undefined, ref?: string): string {
  if (!s) return "—";
  try {
    return formatDistanceStrict(parseISO(s), ref ? parseISO(ref) : new Date(), { addSuffix: true });
  } catch {
    return s;
  }
}

export type Tone = "teal" | "amber" | "rose" | "steel" | "muted";

export function toneOf(status: string): Tone {
  const s = status.toLowerCase();
  if (/not[\s_-]?run|skipped|draft|observe/.test(s)) return "muted";
  if (/fail|reject|expire|error|critical|blocked|lost|high risk/.test(s)) return "rose";
  if (/pend|await|risk|warn|retry|stale|medium|hold|waiting|queued|attention|insufficient/.test(s)) return "amber";
  if (/pass|complete|approv|execut|success|healthy|done|ok|won|logged|sent|qualified|low/.test(s)) return "teal";
  return "steel";
}

export const toneClass: Record<Tone, string> = {
  teal: "text-teal bg-teal/[0.08]",
  amber: "text-amber bg-amber/[0.09]",
  rose: "text-rose bg-rose/[0.08]",
  steel: "text-steel bg-steel/[0.08]",
  muted: "text-muted-foreground bg-muted",
};

export const dotClass: Record<Tone, string> = {
  teal: "bg-teal",
  amber: "bg-amber",
  rose: "bg-rose",
  steel: "bg-steel",
  muted: "bg-muted-foreground/60",
};

/** Human-readable status copy. Underlying status value is unchanged. */
export function statusLabel(status: string): string {
  const s = status.toLowerCase().replace(/[_-]+/g, " ").trim();
  const map: Record<string, string> = {
    pending: "Waiting for you",
    "pending approval": "Waiting for you",
    "awaiting approval": "Waiting for you",
    running: "In progress",
    "at risk": "At risk",
    "needs attention": "Needs a look",
    healthy: "On track",
    "insufficient evidence": "Needs more info",
    executed: "Done",
    completed: "Done",
    complete: "Done",
    approved: "Approved",
    rejected: "Declined",
    expired: "Expired",
    failed: "Didn't go through",
    pass: "Passed",
    passed: "Passed",
    fail: "Failed",
    "not run": "Not run yet",
    high: "High priority",
    medium: "Medium priority",
    low: "Low priority",
  };
  if (map[s]) return map[s];
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Plain-English risk reasons (presentation only). */
export function plainRisk(r: string): string {
  let m = r.match(/No recorded customer activity for (\d+) days/i);
  if (m) return `No customer contact has been recorded for ${m[1]} days.`;
  if (/Expected close date has passed/i.test(r)) return "The planned closing date has already gone by.";
  m = r.match(/Recorded win probability is (\d+)%/i);
  if (m) return `The recorded chance of winning is ${m[1]}%.`;
  return r;
}

/** Plain-English lead evidence (presentation only). */
export function plainEvidence(e: string): string {
  let m = e.match(/^Industry: (.+?)( \(target segment\))?$/);
  if (m) return m[2] ? `Works in ${m[1]}, one of our target industries` : `Works in ${m[1]}`;
  m = e.match(/^Company size: (\d+) employees/);
  if (m) return `About ${Number(m[1]).toLocaleString("en-IN")} people work there`;
  m = e.match(/^Stated budget: ₹([\d,]+)/);
  if (m) return `Has shared a budget of ${inr(Number(m[1].replace(/,/g, "")))}`;
  m = e.match(/^Stated requirement: (.+)$/);
  if (m) return `Told us they need ${m[1].charAt(0).toLowerCase()}${m[1].slice(1)}`;
  m = e.match(/^Stated timeline: (\d+) days/);
  if (m) return `Wants to decide within ${m[1]} days`;
  m = e.match(/^Recorded engagement: (.+)$/);
  if (m) return `Has engaged with us: ${m[1].charAt(0).toLowerCase()}${m[1].slice(1)}`;
  return e;
}

export function errMsg(e: unknown): string {
  if (!e) return "Unknown error";
  const anyE = e as { data?: { error?: string; message?: string }; message?: string; status?: number };
  return anyE.data?.error || anyE.data?.message || anyE.message || "Request failed";
}

export function isProviderGemini(p: string) {
  return /gemini/i.test(p);
}
