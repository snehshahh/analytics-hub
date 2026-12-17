import type { Metadata } from "next";
import { refreshProjectsAction } from "@/app/actions";
import Link from "next/link";
import { Suspense } from "react";
import { CopyDraft } from "@/components/copy-draft";
import { Delta, Notice, Section, Skeleton, Sparkbars, StatCard, Table } from "@/components/ui";
import type { KeyDelta, LowCtr, QuickWin } from "@/lib/analytics/aggregate";
import { GSC_CAVEATS } from "@/lib/analytics/caveats";
import { parseRange, RANGES, type RangeDays } from "@/lib/analytics/dates";
import { gscOpportunities, gscSummary, gscTop, type TopRow } from "@/lib/analytics/gsc-report";
import { weeklyWins } from "@/lib/analytics/wins";
import { requireAuth } from "@/lib/auth";
import { envStatus } from "@/lib/env";
import { fmtChange, fmtDay, fmtInt, fmtPos, fmtRatio } from "@/lib/format";
import { GscError } from "@/lib/gsc/client";
import { posthogSummary, posthogTopEvents, posthogTopPages, PosthogError, type TopEvent, type TopPage } from "@/lib/posthog/client";
import { discover, type Project } from "@/lib/projects";

const gscMessage = (e: unknown) => (e instanceof GscError ? e.message : e instanceof Error && /Search Console property/.test(e.message) ? e.message : "Search Console request failed. Check the server logs.");

export const metadata: Metadata = { title: "Dashboard" };

type SP = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function AnalyticsPage({ searchParams }: { searchParams: SP }) {
  await requireAuth("/analytics");
  const sp = await searchParams;
  const env = envStatus();

  const { projects: active, problems } = await discover();
  if (!active.length) {
    return (
      <div className="space-y-4">
        <Notice title="No projects found yet">
          <p>
            Projects are found automatically from the Search Console properties your Google accounts can read and the PostHog
            projects your key can see. Connect at least one of them; <Link className="underline" href="/analytics/admin">Setup</Link> shows what&apos;s missing.
          </p>
        </Notice>
        {problems.map((p) => <Notice key={p} tone="error" title="Couldn't look up projects">{p}</Notice>)}
      </div>
    );
  }

  const project = active.find((p) => p.slug === one(sp.project)) ?? active[0];
  const days = parseRange(one(sp.days));
  const compare = one(sp.compare) !== "0";
  const href = (o: { project?: string; days?: number; compare?: boolean }) => {
    const q = new URLSearchParams({ project: o.project ?? project.slug, days: String(o.days ?? days) });
    if (!(o.compare ?? compare)) q.set("compare", "0");
    return `/analytics?${q}`;
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-2 text-2xl font-semibold tracking-tight">{project.name}</h1>
        <nav aria-label="Projects" className="flex flex-wrap gap-1">
          {active.map((p) => (
            <Link key={p.slug} href={href({ project: p.slug })} aria-current={p.slug === project.slug ? "page" : undefined}
              className={`pill ${p.slug === project.slug ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-800"}`}>
              {p.name}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-1 rounded-full bg-white p-1 ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800" role="group" aria-label="Date range">
          {RANGES.map((d) => (
            <Link key={d} href={href({ days: d })} aria-current={d === days ? "true" : undefined}
              className={`pill py-0.5 ${d === days ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900" : "text-slate-600 dark:text-slate-300"}`}>
              {d}d
            </Link>
          ))}
        </div>
        <Link href={href({ compare: !compare })} className="text-sm text-slate-500 underline-offset-4 hover:underline">
          {compare ? "Hide comparison" : "Compare vs previous period"}
        </Link>
      </div>

      {!env.gsc && (
        <Notice tone="warn" title={env.gscNeedsSignIn ? "Search Console: sign in with Google to finish" : env.gscBadJson ? "GOOGLE_SERVICE_ACCOUNT_JSON_BASE64 couldn't be read" : "Search Console isn't connected"}>
          <p>Connect your Google account (GOOGLE_OAUTH_* in <code>.env.example</code>, then <code>npm run google:auth</code>) to see Search Console numbers.</p>
        </Notice>
      )}
      {!env.posthog && (
        <Notice tone="warn" title={env.posthogProblems[0] ?? "PostHog isn't connected"}>
          <p>Add <code>POSTHOG_PERSONAL_API_KEY</code> (and <code>_2</code>, <code>_3</code>, ... for other PostHog logins) to see users, sessions and events.</p>
        </Notice>
      )}

      <Suspense fallback={<Skeleton className="h-72" />}>
        <GscSection project={project} days={days} compare={compare} />
      </Suspense>
      <Suspense fallback={<Skeleton className="h-56" />}>
        <PosthogSection project={project} days={days} compare={compare} posthogReady={env.posthog} />
      </Suspense>
      <Suspense fallback={<Skeleton className="h-64" />}>
        <OpportunitiesSection project={project} days={days} />
      </Suspense>
      <Suspense fallback={<Skeleton className="h-80" />}>
        <WinsSection project={project} />
      </Suspense>
    </div>
  );
}

// ---------- Search Console ----------

async function GscSection({ project, days, compare }: { project: Project; days: RangeDays; compare: boolean }) {
  const title = "Google Search";
  if (!project.gsc_property) {
    return (
      <Section title={title}>
        <Notice title="No Search Console property for this project">
          None of the connected Google accounts can read a Search Console property for {project.domain ?? "this site"}. <Link className="underline" href="/analytics/admin">Setup</Link> lists the properties they can read.
          <form action={refreshProjectsAction} className="mt-3">
            <button className="btn" type="submit">Just connected a Gmail? Refresh</button>
          </form>
        </Notice>
      </Section>
    );
  }
  let data;
  try {
    data = await Promise.all([gscSummary(project, days), gscTop(project, "query", days, 25), gscTop(project, "page", days, 25)]);
  } catch (e) {
    return <Section title={title}><Notice tone="error" title="Couldn't load Search Console data">{gscMessage(e)}</Notice></Section>;
  }
  const [s, queries, pages] = data;
  const t = s.totals;
  const w = s.window;
  const description = (
    <>
      {fmtDay(w.current.start)} – {fmtDay(w.current.end)}
      {compare && <> vs {fmtDay(w.previous.start)} – {fmtDay(w.previous.end)}</>} · <span className="font-mono text-xs">{project.gsc_property}</span>
    </>
  );

  if (!t.impressions.current && !t.impressions.previous) {
    return (
      <Section title={title} description={description}>
        <Notice title="No data yet">
          <p>Search Console has no impressions for this property in these dates. New properties take a few days to collect data.</p>
        </Notice>
      </Section>
    );
  }

  return (
    <Section title={title} description={description}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Clicks" value={fmtInt(t.clicks.current)} delta={<Delta hidden={!compare} pct={t.clicks.change_pct} />} sub={compare ? `prev ${fmtInt(t.clicks.previous)}` : undefined} />
        <StatCard label="Impressions" value={fmtInt(t.impressions.current)} delta={<Delta hidden={!compare} pct={t.impressions.change_pct} />} sub={compare ? `prev ${fmtInt(t.impressions.previous)}` : undefined} />
        <StatCard label="CTR" value={t.ctr.current === null ? "–" : `${t.ctr.current.toFixed(2)}%`} delta={<Delta hidden={!compare} pct={t.ctr.change_pct} />} sub={compare && t.ctr.previous !== null ? `prev ${t.ctr.previous.toFixed(2)}%` : undefined} />
        <StatCard label="Avg position" value={fmtPos(t.position.current)} hint="Impression-weighted. Lower is better."
          delta={<Delta hidden={!compare} pct={t.position.change_pct} invert />} sub={compare ? `prev ${fmtPos(t.position.previous)}` : undefined} />
      </div>
      <div className="card">
        <div className="mb-1 flex items-center justify-between"><span className="card-title">Clicks per day</span><span className="muted text-xs">data through {fmtDay(w.data_through)}</span></div>
        <Sparkbars label="Clicks per day" points={s.daily.map((d) => ({ date: d.date, value: d.clicks }))} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card">
          <div className="card-title mb-2">Top queries</div>
          <Table rows={queries.rows} columns={topColumns("Query", compare)} empty="No query rows in this window." />
        </div>
        <div className="card">
          <div className="card-title mb-2">Top pages</div>
          <Table rows={pages.rows} columns={topColumns("Page", compare, true)} empty="No page rows in this window." />
        </div>
      </div>
      <Caveats />
    </Section>
  );
}

function topColumns(label: string, compare: boolean, isPage = false) {
  const cols = [
    { label, cell: (r: TopRow) => <span className={`break-all ${isPage ? "font-mono text-xs" : ""}`}>{isPage ? r.key.replace(/^https?:\/\/[^/]+/, "") || "/" : r.key}</span> },
    { label: "Clicks", align: "right" as const, cell: (r: TopRow) => fmtInt(r.clicks) },
    ...(compare ? [{ label: "Δ", align: "right" as const, cell: (r: TopRow) => <Delta pct={r.click_change_pct} /> }] : []),
    { label: "Impr.", align: "right" as const, cell: (r: TopRow) => fmtInt(r.impressions) },
    { label: "CTR", align: "right" as const, cell: (r: TopRow) => fmtRatio(r.ctr) },
    { label: "Pos.", align: "right" as const, cell: (r: TopRow) => fmtPos(r.position) },
  ];
  return cols;
}

function Caveats() {
  return (
    <details className="text-sm text-slate-500 dark:text-slate-400">
      <summary className="cursor-pointer select-none">About these numbers</summary>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        <li>{GSC_CAVEATS.data_lag}</li>
        <li>{GSC_CAVEATS.anonymized_queries}</li>
        <li>{GSC_CAVEATS.totals_vs_lists}</li>
      </ul>
    </details>
  );
}

// ---------- PostHog ----------

async function PosthogSection({ project, days, compare, posthogReady }: { project: Project; days: RangeDays; compare: boolean; posthogReady: boolean }) {
  const title = "Product (PostHog)";
  if (!posthogReady) return null;
  if (!project.posthog_project_id) {
    return (
      <Section title={title}>
        <Notice title="No PostHog project matched">No PostHog project your key can see has pageviews from {project.domain ?? "this site"}. If it has one, pin it with <code>posthog_project_id</code> in <code>projects.json</code>.</Notice>
      </Section>
    );
  }
  let summary, events: TopEvent[], pages: TopPage[];
  try {
    const [s, e, p] = await Promise.all([posthogSummary(project, days), posthogTopEvents(project, days, 15), posthogTopPages(project, days, 15)]);
    summary = s;
    events = e.events;
    pages = p.pages;
  } catch (e) {
    return <Section title={title}><Notice tone="error" title="Couldn't load PostHog data">{e instanceof PosthogError ? e.message : "PostHog request failed. Check the server logs."}</Notice></Section>;
  }
  const top = events[0];
  return (
    <Section title={title} description={<>{fmtDay(summary.period.start)} – {fmtDay(summary.period.end)} (whole UTC days) · {project.posthog_project_name}{project.posthog_host_filter && <> · only {project.posthog_host_filter}</>}</>}>
      {project.posthog_host_filter && <Notice title="Shared PostHog project">This PostHog project tracks several of your sites, so these numbers count only events from {project.posthog_host_filter}. Server-side events without a $host are left out.</Notice>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Users" value={fmtInt(summary.users.current)} delta={<Delta hidden={!compare} pct={summary.users.change_pct} />} sub={compare ? `prev ${fmtInt(summary.users.previous)}` : undefined} />
        <StatCard label="Sessions" value={fmtInt(summary.sessions.current)} delta={<Delta hidden={!compare} pct={summary.sessions.change_pct} />} sub={compare ? `prev ${fmtInt(summary.sessions.previous)}` : undefined} />
        <StatCard label={top ? `Top event: ${top.event}` : "Top event"} value={top ? fmtInt(top.count) : "–"} delta={top ? <Delta hidden={!compare} pct={top.change_pct} /> : undefined} />
        {summary.conversions ? (
          <StatCard label={`Conversions: ${summary.conversions.event}`} value={fmtInt(summary.conversions.current)} delta={<Delta hidden={!compare} pct={summary.conversions.change_pct} />} sub={`${fmtInt(summary.conversions.converting_users)} users`} />
        ) : (
          <StatCard label="Pageviews" value={fmtInt(summary.pageviews.current)} delta={<Delta hidden={!compare} pct={summary.pageviews.change_pct} />} sub="set posthog_conversion_event in projects.json" />
        )}
      </div>
      <div className="card">
        <div className="card-title mb-1">Daily active users</div>
        <Sparkbars label="Daily active users" points={summary.daily_active_users.map((d) => ({ date: d.date, value: d.users }))} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card">
          <div className="card-title mb-2">Top events</div>
          <Table rows={events} empty="No events in this window." columns={[
            { label: "Event", cell: (r) => <span className="font-mono text-xs">{r.event}</span> },
            { label: "Count", align: "right", cell: (r) => fmtInt(r.count) },
            ...(compare ? [{ label: "Δ", align: "right" as const, cell: (r: TopEvent) => <Delta pct={r.change_pct} /> }] : []),
            { label: "Users", align: "right", cell: (r) => fmtInt(r.users) },
          ]} />
        </div>
        <div className="card">
          <div className="card-title mb-2">Top pages</div>
          <Table rows={pages} empty="No $pageview events in this window." columns={[
            { label: "Path", cell: (r) => <span className="break-all font-mono text-xs">{r.path}</span> },
            { label: "Views", align: "right", cell: (r) => fmtInt(r.views) },
            { label: "Visitors", align: "right", cell: (r) => fmtInt(r.visitors) },
          ]} />
        </div>
      </div>
    </Section>
  );
}

// ---------- Opportunities ----------

async function OpportunitiesSection({ project, days }: { project: Project; days: RangeDays }) {
  if (!project.gsc_property) return null;
  let o;
  try {
    o = await gscOpportunities(project, days, 10);
  } catch (e) {
    return <Section title="Opportunities"><Notice tone="error" title="Couldn't compute opportunities">{gscMessage(e)}</Notice></Section>;
  }
  const op = o.opportunities;
  const t = op.thresholds;
  const dropCols = (label: string, page = false) => [
    { label, cell: (r: KeyDelta) => <span className={`break-all ${page ? "font-mono text-xs" : ""}`}>{page ? r.key.replace(/^https?:\/\/[^/]+/, "") || "/" : r.key}</span> },
    { label: "Clicks", align: "right" as const, cell: (r: KeyDelta) => `${fmtInt(r.previous_clicks)} → ${fmtInt(r.clicks)}` },
    { label: "Change", align: "right" as const, cell: (r: KeyDelta) => <span className="text-rose-600 dark:text-rose-400">{fmtChange(r.click_change_pct)}</span> },
    { label: "Pos.", align: "right" as const, cell: (r: KeyDelta) => `${fmtPos(r.previous_position)} → ${fmtPos(r.position)}` },
  ];
  return (
    <Section title="Opportunities" description="Where a content or title change is most likely to pay off. Thresholds scale with the date range.">
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card">
          <div className="card-title">Quick wins</div>
          <p className="muted mb-2 text-xs">Average position {t.quickWinPosition[0]}-{t.quickWinPosition[1]}, at least {fmtInt(t.quickWinImpressions)} impressions.</p>
          <Table rows={op.quick_wins} empty="None in this window." columns={[
            { label: "Query", cell: (r: QuickWin) => r.query },
            { label: "Pos.", align: "right", cell: (r) => fmtPos(r.position) },
            { label: "Impr.", align: "right", cell: (r) => fmtInt(r.impressions) },
            { label: "Clicks", align: "right", cell: (r) => fmtInt(r.clicks) },
          ]} />
        </div>
        <div className="card">
          <div className="card-title">High impressions, low CTR</div>
          <p className="muted mb-2 text-xs">CTR under half of this site&apos;s own CTR at the same position, at least {fmtInt(t.lowCtrImpressions)} impressions. Try a better title and description.</p>
          <Table rows={op.low_ctr} empty="None in this window." columns={[
            { label: "Query", cell: (r: LowCtr) => r.query },
            { label: "Pos.", align: "right", cell: (r) => fmtPos(r.position) },
            { label: "Impr.", align: "right", cell: (r) => fmtInt(r.impressions) },
            { label: "CTR / site", align: "right", cell: (r) => `${r.ctr_pct ?? "–"}% / ${r.site_ctr_pct_at_position}%` },
          ]} />
        </div>
        <div className="card">
          <div className="card-title">Queries losing clicks</div>
          <p className="muted mb-2 text-xs">Down {Math.abs(t.dropPct)}% or more vs the previous {days} days, from at least {t.dropMinPreviousClicks} clicks.</p>
          <Table rows={op.dropping_queries} empty="No meaningful drops." columns={dropCols("Query")} />
        </div>
        <div className="card">
          <div className="card-title">Pages losing clicks</div>
          <p className="muted mb-2 text-xs">Same rule, per landing page.</p>
          <Table rows={op.dropping_pages} empty="No meaningful drops." columns={dropCols("Page", true)} />
        </div>
      </div>
    </Section>
  );
}

// ---------- Weekly wins ----------

async function WinsSection({ project }: { project: Project }) {
  let w;
  try {
    w = await weeklyWins(project, 7);
  } catch (e) {
    return <Section title="Weekly wins"><Notice tone="error" title="Couldn't build the draft">{e instanceof Error ? gscMessage(e) : "Unknown error."}</Notice></Section>;
  }
  return (
    <Section title="Weekly wins" description="Last 7 days vs the 7 before, whatever range is picked above. A draft for LinkedIn or X: edit, copy, post it yourself.">
      {w.notes.map((n) => <Notice key={n} tone="warn" title="Partial draft">{n}</Notice>)}
      <div className="card"><CopyDraft key={w.draft} draft={w.draft} /></div>
    </Section>
  );
}
