import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { isSignedIn } from "@/lib/auth";
import { GoogleButton } from "@/components/google-button";
import { googleLoginEnabled } from "@/lib/google-connect";

export const metadata: Metadata = { title: { absolute: "Analytics Hub · Search Console + PostHog, in one place" } };

const TOOLS: [string, string][] = [
  ["list_analytics_projects", "Every site found across your Google and PostHog accounts"],
  ["gsc_summary", "Clicks, impressions, CTR and position vs the previous period"],
  ["gsc_top_queries", "What people search to find you"],
  ["gsc_top_pages", "Which pages Google sends traffic to"],
  ["gsc_compare_periods", "Biggest winners and losers between two periods"],
  ["gsc_opportunities", "Page-2 keywords and low-CTR pages worth fixing"],
  ["gsc_inspect_url", "Is this page indexed? Canonical, last crawl"],
  ["gsc_sitemaps", "Submitted sitemaps, errors and warnings"],
  ["posthog_summary", "Users, sessions and pageviews with change"],
  ["posthog_top_events", "Top events and pages from PostHog"],
  ["analytics_weekly_wins", "A LinkedIn-ready draft of the week's wins (never posted)"],
];

const FEATURES = [
  { title: "Search Console, all sites", body: "Connect up to 5 Gmails. Every property they can see becomes a project, with no per-site setup." },
  { title: "PostHog, every login", body: "Up to 10 PostHog keys. Projects are matched to their site by where the pageviews come from." },
  { title: "Ask Claude", body: "An MCP server with 11 read-only tools. Ask “how did IPO Milega do this week?” and get real numbers." },
  { title: "Find the next win", body: "Page-2 keywords, pages with low CTR, movers up and down. What to fix next, not just charts." },
];

const PRIVACY = [
  "Read-only everywhere: Search Console readonly scope, PostHog query keys.",
  "No database. Data is fetched live and cached in memory for minutes.",
  "Keys stay on the server. Saved sign-ins are encrypted at rest.",
  "Predefined queries only: no arbitrary SQL or HogQL from anyone.",
];

async function baseUrl(): Promise<string> {
  const env = process.env.PUBLIC_URL?.trim();
  if (env && !env.includes("REPLACE")) return env.replace(/\/$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

export default async function Home() {
  const [signedIn, base] = await Promise.all([isSignedIn(), baseUrl()]);
  const mcpUrl = `${base}/api/mcp`;
  const google = !signedIn && googleLoginEnabled();
  const cta = signedIn ? { href: "/analytics", label: "Open dashboard" } : { href: "/login?next=/analytics", label: "Sign in" };

  return (
    <div className="relative overflow-hidden">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-40 h-[520px] bg-[radial-gradient(ellipse_at_top,rgba(16,185,129,0.18),transparent_60%)]" />

      <header className="relative mx-auto flex max-w-6xl items-center gap-4 px-4 py-5 sm:px-6">
        <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
          <span aria-hidden className="grid h-7 w-7 place-items-center rounded-lg bg-slate-900 text-xs font-bold text-white dark:bg-white dark:text-slate-900">AH</span>
          Analytics Hub
        </Link>
        <nav aria-label="Main" className="ml-auto flex items-center gap-2 text-sm">
          <a href="#mcp" className="hidden rounded-md px-2.5 py-1 text-slate-600 hover:text-slate-900 sm:block dark:text-slate-300 dark:hover:text-white">MCP</a>
          <a href="#privacy" className="hidden rounded-md px-2.5 py-1 text-slate-600 hover:text-slate-900 sm:block dark:text-slate-300 dark:hover:text-white">Privacy</a>
          <Link href={cta.href} className="btn btn-primary">{cta.label}</Link>
        </nav>
      </header>

      <main className="relative">
        <section className="mx-auto max-w-6xl px-4 pb-16 pt-12 sm:px-6 sm:pt-20">
          <p className="badge mb-5 bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">Search Console + PostHog · live · read-only</p>
          <h1 className="max-w-3xl text-4xl font-semibold tracking-tight text-balance sm:text-6xl">
            Every site&apos;s search and product numbers, in one place.
          </h1>
          <p className="mt-5 max-w-2xl text-lg text-pretty text-slate-600 dark:text-slate-300">
            Analytics Hub pulls Google Search Console and PostHog for all your projects, finds what to fix next,
            and lets Claude answer questions about it over MCP. A free, private alternative to paid SEO dashboards.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            {google ? <GoogleButton className="px-5 py-2.5 text-base" /> : <Link href={cta.href} className="btn btn-primary px-5 py-2.5 text-base">{cta.label}</Link>}
            <a href="#mcp" className="btn px-5 py-2.5 text-base">Connect to Claude</a>
          </div>

          <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map((f) => (
              <div key={f.title} className="card">
                <h2 className="card-title">{f.title}</h2>
                <p className="muted mt-2">{f.body}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="mcp" className="border-y border-slate-200 bg-white/60 dark:border-slate-800 dark:bg-slate-900/40">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 py-16 sm:px-6 lg:grid-cols-[1fr_1.2fr]">
            <div>
              <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Ask Claude about your traffic</h2>
              <p className="mt-3 text-slate-600 dark:text-slate-300">Add this as a custom connector in Claude. You sign in once with your dashboard password and click Allow.</p>
              <div className="mt-5">
                <span className="label">MCP server URL</span>
                <code className="block rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-sm break-all dark:border-slate-700 dark:bg-slate-950">{mcpUrl}</code>
              </div>
              <ol className="mt-5 list-decimal space-y-1.5 pl-5 text-sm text-slate-600 dark:text-slate-300">
                <li>Claude: Settings, Connectors, <b>Add custom connector</b>.</li>
                <li>Paste the URL above, then sign in and allow.</li>
                <li>Ask: &ldquo;What were my top Search Console queries last week?&rdquo;</li>
              </ol>
            </div>
            <div className="card p-0">
              <div className="border-b border-slate-200 px-5 py-3 text-sm font-medium dark:border-slate-800">11 read-only tools</div>
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {TOOLS.map(([name, what]) => (
                  <li key={name} className="flex flex-col gap-0.5 px-5 py-2.5 sm:flex-row sm:items-baseline sm:gap-4">
                    <code className="shrink-0 font-mono text-xs text-emerald-700 sm:w-52 dark:text-emerald-400">{name}</code>
                    <span className="text-sm text-slate-600 dark:text-slate-300">{what}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section id="privacy" className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Private by design</h2>
          <ul className="mt-6 grid gap-3 sm:grid-cols-2">
            {PRIVACY.map((p) => (
              <li key={p} className="flex gap-3 text-slate-600 dark:text-slate-300">
                <span aria-hidden className="mt-0.5 text-emerald-600">✓</span>
                {p}
              </li>
            ))}
          </ul>
          <div className="card mt-12 flex flex-col items-start gap-4 sm:flex-row sm:items-center">
            <div>
              <h2 className="card-title text-base">Your numbers are a click away</h2>
              <p className="muted mt-1">Sign in to see every project, or open Setup to connect another Gmail or PostHog login.</p>
            </div>
            {google ? <GoogleButton className="sm:ml-auto" /> : <Link href={cta.href} className="btn btn-primary sm:ml-auto">{cta.label}</Link>}
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 py-6 text-center text-xs text-slate-500 dark:border-slate-800">
        Analytics Hub · personal, self-hosted, read-only
      </footer>
    </div>
  );
}
