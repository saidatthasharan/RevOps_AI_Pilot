import { Link } from "wouter";
import { btn } from "@/components/kit";

export default function NotFound() {
  return (
    <div className="flex min-h-[60dvh] w-full flex-col items-center justify-center text-center" data-testid="page-not-found">
      <h1 className="text-[24px] font-semibold tracking-tight">This page doesn't exist</h1>
      <p className="mt-2 max-w-sm text-[15px] text-muted-foreground">The link may be old or mistyped. Your dashboard is a good place to start again.</p>
      <Link href="/dashboard" className={`${btn.primary} mt-6`}>Go to dashboard</Link>
    </div>
  );
}
