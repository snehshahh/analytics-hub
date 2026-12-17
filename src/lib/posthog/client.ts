import "server-only";
import { addDays, isoDate, periods, type Period } from "@/lib/analytics/dates";
import { pctChange } from "@/lib/analytics/aggregate";
import { POSTHOG_CAVEAT_LIST } from "@/lib/analytics/caveats";
import { posthogAccount, posthogAccounts, type PosthogAccount } from "@/lib/env";
import type { PhProject, Project } from "@/lib/discover";
import { buildQuery, num, posthogErrorMessage, toObjects, type HogQLResponse, type QueryName, type QueryParams } from "./queries";

/**
 * PostHog, read-only, server-side only: POST /api/projects/{id}/query/ with one of the predefined queries in queries.ts.
 * Answers are cached in memory for a few minutes, because PostHog rate-limits the query API.
 */

export class PosthogError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "PosthogError";
  }
}

const TTL_MS = 10 * 60_000;
const cache = new Map<string, { at: number; rows: Record<string, string | number | null>[] }>();

// PostHog runs at most 3 queries at once per project; queue the rest instead of getting 429s.
const MAX_CONCURRENT = 3;
let running = 0;
const waiting: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT) await new Promise<void>((r) => waiting.push(r));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

const keyName = (n: number) => (n === 1 ? "POSTHOG_PERSONAL_API_KEY" : `POSTHOG_PERSONAL_API_KEY_${n}`);

function accountFor(n: number): PosthogAccount {
  const cfg = posthogAccount(n);
  if (!cfg) throw new PosthogError(`PostHog isn't set up: ${keyName(n)} is missing.`, 0);
  return cfg;
}

async function run(n: number, projectId: string, name: QueryName, params: QueryParams) {
  const cfg = accountFor(n);
  if (!/^\d{1,12}$/.test(projectId)) throw new PosthogError("Invalid PostHog project id.", 400);
  const body = buildQuery(name, params);
  const key = `${cfg.host}|${n}|${projectId}|${JSON.stringify(body.query.values)}|${name}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.rows;

  const res = await slot(() =>
    fetch(`${cfg.host}/api/projects/${projectId}/query/`, {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.key}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(60_000),
    }),
  );
  if (!res.ok) {
    let detail: string | undefined;
    try {
      detail = ((await res.json()) as { detail?: string }).detail;
    } catch {}
    throw new PosthogError(posthogErrorMessage(res.status, detail), res.status);
  }
  const rows = toObjects((await res.json()) as HogQLResponse);
  if (cache.size > 500) cache.clear();
  cache.set(key, { at: Date.now(), rows });
  return rows;
}

/** PostHog reports on whole UTC days ending yesterday. */
export function posthogPeriods(days: number, today = isoDate(new Date())) {
  return periods(days, addDays(today, -1));
}

/** GET a PostHog list endpoint and follow its pages, only ever on that key's host (the key is never sent anywhere else). */
async function list<T>(cfg: PosthogAccount, path: string, maxPages = 10): Promise<T[]> {
  const out: T[] = [];
  let url: string | null = `${cfg.host}${path}`;
  for (let i = 0; url && i < maxPages; i++) {
    if (!url.startsWith(`${cfg.host}/`)) break;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${cfg.key}` }, cache: "no-store", signal: AbortSignal.timeout(30_000) });
    if (!res.ok) {
      if (res.status === 403) throw new PosthogError("The PostHog key can't list your projects. Give it the organization:read and project:read scopes (plus query:read).", 403);
      throw new PosthogError(posthogErrorMessage(res.status), res.status);
    }
    const page = (await res.json()) as { results?: T[]; next?: string | null };
    out.push(...(page.results ?? []));
    url = page.next ?? null;
  }
  return out;
}

type ApiOrg = { id: string; name: string };
type ApiProject = { id: number; name: string; is_demo?: boolean; ingested_event?: boolean };

async function projectsFor(cfg: PosthogAccount): Promise<Omit<PhProject, "hosts">[]> {
  const orgs = (await list<ApiOrg>(cfg, "/api/organizations/")).filter((o) => /^[0-9a-f-]{36}$/i.test(String(o.id)));
  const perOrg = await Promise.all(
    orgs.map(async (o) => (await list<ApiProject>(cfg, `/api/organizations/${o.id}/projects/`)).map((p) => ({ ...p, organization: o.name }))),
  );
  return perOrg
    .flat()
    .filter((p) => Number.isInteger(p.id) && !p.is_demo && p.ingested_event !== false)
    .map((p) => ({ id: String(p.id), name: String(p.name ?? `Project ${p.id}`), organization: p.organization, account: cfg.n }));
}

/**
 * Every PostHog project any of your keys can see, across all their organizations (demo projects and ones with no
 * events left out). A project two keys can both see is listed once. A key that fails is reported, not fatal.
 */
export async function listPosthogProjects(): Promise<{ projects: Omit<PhProject, "hosts">[]; problems: string[] }> {
  const accounts = posthogAccounts();
  const problems: string[] = [];
  const results = await Promise.all(
    accounts.map((cfg) =>
      projectsFor(cfg).catch((e) => {
        problems.push(`PostHog (${keyName(cfg.n)}): ${e instanceof PosthogError ? e.message : "couldn't list projects."}`);
        return [];
      }),
    ),
  );
  const seen = new Set<string>();
  const projects: Omit<PhProject, "hosts">[] = [];
  results.forEach((list, i) => {
    for (const p of list) {
      const id = `${accounts[i].host}|${p.id}`;
      if (seen.has(id)) continue;
      seen.add(id);
      projects.push(p);
    }
  });
  return { projects: projects.slice(0, 60), problems };
}

/** The websites a PostHog project's pageviews came from in the last 30 days, busiest first. */
export async function posthogHosts(account: number, projectId: string): Promise<{ host: string; views: number }[]> {
  const today = isoDate(new Date());
  const rows = await run(account, projectId, "hosts", { period: { start: addDays(today, -30), end: today }, limit: 10 });
  return rows.filter((r) => typeof r.host === "string" && r.host).map((r) => ({ host: String(r.host), views: num(r.views) }));
}

const need = (p: Project) => {
  if (!p.posthog_project_id) throw new PosthogError(`No PostHog project found for ${p.name}. If it has one, pin it with posthog_project_id in projects.json.`, 0);
  return { n: p.posthog_account ?? 1, id: p.posthog_project_id };
};

const filterCaveat = (p: Project) =>
  p.posthog_host_filter
    ? [`This PostHog project tracks several of your sites, so these numbers count only events whose $host is ${p.posthog_host_filter} or a subdomain. Server-side events without $host are left out.`]
    : [];

type Counts = { users: number; sessions: number; pageviews: number; events: number };

type Ref = { n: number; id: string };

async function counts(ref: Ref, period: Period, domain: string | null): Promise<Counts> {
  const [r] = await run(ref.n, ref.id, "summary", { period, domain });
  return { users: num(r?.users), sessions: num(r?.sessions), pageviews: num(r?.pageviews), events: num(r?.events) };
}

async function conversions(ref: Ref, period: Period, event: string, domain: string | null) {
  const [r] = await run(ref.n, ref.id, "conversions", { period, event, domain });
  return { count: num(r?.count), users: num(r?.users) };
}

const change = (current: number, previous: number) => ({ current, previous, change_pct: pctChange(current, previous) });

export type PosthogSummary = {
  project: string;
  period: Period;
  previous_period: Period;
  users: ReturnType<typeof change>;
  sessions: ReturnType<typeof change>;
  pageviews: ReturnType<typeof change>;
  events: ReturnType<typeof change>;
  conversions: (ReturnType<typeof change> & { event: string; converting_users: number }) | null;
  daily_active_users: { date: string; users: number }[];
  caveats: string[];
};

export async function posthogSummary(p: Project, days: number): Promise<PosthogSummary> {
  const id = need(p);
  const { current, previous } = posthogPeriods(days);
  const ev = p.posthog_conversion_event;
  const domain = p.posthog_host_filter;
  const [cur, prev, dau, convCur, convPrev] = await Promise.all([
    counts(id, current, domain),
    counts(id, previous, domain),
    run(id.n, id.id, "daily_active_users", { period: current, domain }),
    ev ? conversions(id, current, ev, domain) : Promise.resolve(null),
    ev ? conversions(id, previous, ev, domain) : Promise.resolve(null),
  ]);
  return {
    project: p.slug,
    period: current,
    previous_period: previous,
    users: change(cur.users, prev.users),
    sessions: change(cur.sessions, prev.sessions),
    pageviews: change(cur.pageviews, prev.pageviews),
    events: change(cur.events, prev.events),
    conversions: ev && convCur && convPrev ? { event: ev, ...change(convCur.count, convPrev.count), converting_users: convCur.users } : null,
    daily_active_users: dau.map((r) => ({ date: String(r.day).slice(0, 10), users: num(r.users) })),
    caveats: [...POSTHOG_CAVEAT_LIST, ...filterCaveat(p)],
  };
}

export type TopEvent = { event: string; count: number; users: number; previous_count: number; change_pct: number | null };
export type TopPage = { path: string; views: number; visitors: number };

export async function posthogTopEvents(p: Project, days: number, limit = 20): Promise<{ project: string; period: Period; events: TopEvent[]; caveats: string[] }> {
  const id = need(p);
  const { current, previous } = posthogPeriods(days);
  const domain = p.posthog_host_filter;
  const [cur, prev] = await Promise.all([
    run(id.n, id.id, "top_events", { period: current, limit, domain }),
    run(id.n, id.id, "top_events", { period: previous, limit: 50, domain }),
  ]);
  const before = new Map(prev.map((r) => [String(r.event), num(r.count)]));
  return {
    project: p.slug,
    period: current,
    events: cur.map((r) => {
      const count = num(r.count);
      const previous_count = before.get(String(r.event)) ?? 0;
      return { event: String(r.event), count, users: num(r.users), previous_count, change_pct: pctChange(count, previous_count) };
    }),
    caveats: [...POSTHOG_CAVEAT_LIST, ...filterCaveat(p), "previous_count is 0 when the event wasn't in last period's top 50."],
  };
}

export async function posthogTopPages(p: Project, days: number, limit = 20): Promise<{ project: string; period: Period; pages: TopPage[] }> {
  const id = need(p);
  const { current } = posthogPeriods(days);
  const rows = await run(id.n, id.id, "top_pages", { period: current, limit, domain: p.posthog_host_filter });
  return { project: p.slug, period: current, pages: rows.map((r) => ({ path: String(r.path ?? "(none)"), views: num(r.views), visitors: num(r.visitors) })) };
}
