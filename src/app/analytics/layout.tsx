import Link from "next/link";
import { logoutAction } from "@/app/actions";
import { requireAuth } from "@/lib/auth";

export default async function AnalyticsLayout({ children }: { children: React.ReactNode }) {
  await requireAuth("/analytics");
  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-200 bg-white/80 backdrop-blur dark:border-slate-800 dark:bg-slate-950/80">
        <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-3 sm:px-6">
          <Link href="/analytics" className="font-semibold tracking-tight">Analytics Hub</Link>
          <nav aria-label="Main" className="flex gap-1 text-sm">
            <Link href="/analytics" className="rounded-md px-2.5 py-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800">Dashboard</Link>
            <Link href="/analytics/admin" className="rounded-md px-2.5 py-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800">Setup</Link>
          </nav>
          <form action={logoutAction} className="ml-auto">
            <button className="text-sm text-slate-500 hover:text-slate-900 dark:hover:text-slate-100">Sign out</button>
          </form>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">{children}</main>
    </div>
  );
}
