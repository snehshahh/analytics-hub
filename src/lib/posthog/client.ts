import "server-only";
import { addDays, isoDate, periods, type Period } from "@/lib/analytics/dates";
import { pctChange } from "@/lib/analytics/aggregate";
import { POSTHOG_CAVEAT_LIST } from "@/lib/analytics/caveats";
import { posthogConfig } from "@/lib/env";
import type { Project } from "@/lib/projects";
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

async function run(projectId: string, name: QueryName, params: QueryParams) {
  const cfg = posthogConfig();
  if (!cfg) throw new PosthogError("PostHog isn't set up: add POSTHOG_HOST and POSTHOG_PERSONAL_API_KEY.", 0);
  if (!/^\d{1,12}$/.test(projectId)) throw new PosthogError("Invalid PostHog project id.", 400);
  const body = buildQuery(name, params);
  const key = `${projectId}|${JSON.stringify(body.query.values)}|${name}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.rows;

  const res = await fetch(`${cfg.host}/api/projects/${projectId}/query/`, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.key}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(60_000),
  });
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

const need = (p: Project) => {
  if (!p.posthog_project_id) throw new PosthogError(`No PostHog project id set for ${p.name}. Set posthog_project_id in projects.json.`, 0);
  return p.posthog_project_id;
};

type Counts = { users: number; sessions: number; pageviews: number; events: number };

async function counts(id: string, period: Period): Promise<Counts> {
  const [r] = await run(id, "summary", { period });
  return { users: num(r?.users), sessions: num(r?.sessions), pageviews: num(r?.pageviews), events: num(r?.events) };
}

async function conversions(id: string, period: Period, event: string) {
  const [r] = await run(id, "conversions", { period, event });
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
  const [cur, prev, dau, convCur, convPrev] = await Promise.all([
    counts(id, current),
    counts(id, previous),
    run(id, "daily_active_users", { period: current }),
    ev ? conversions(id, current, ev) : Promise.resolve(null),
    ev ? conversions(id, previous, ev) : Promise.resolve(null),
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
    caveats: [...POSTHOG_CAVEAT_LIST],
  };
}

export type TopEvent = { event: string; count: number; users: number; previous_count: number; change_pct: number | null };
export type TopPage = { path: string; views: number; visitors: number };

export async function posthogTopEvents(p: Project, days: number, limit = 20): Promise<{ project: string; period: Period; events: TopEvent[]; caveats: string[] }> {
  const id = need(p);
  const { current, previous } = posthogPeriods(days);
  const [cur, prev] = await Promise.all([run(id, "top_events", { period: current, limit }), run(id, "top_events", { period: previous, limit: 50 })]);
  const before = new Map(prev.map((r) => [String(r.event), num(r.count)]));
  return {
    project: p.slug,
    period: current,
    events: cur.map((r) => {
      const count = num(r.count);
      const previous_count = before.get(String(r.event)) ?? 0;
      return { event: String(r.event), count, users: num(r.users), previous_count, change_pct: pctChange(count, previous_count) };
    }),
    caveats: [...POSTHOG_CAVEAT_LIST, "previous_count is 0 when the event wasn't in last period's top 50."],
  };
}

export async function posthogTopPages(p: Project, days: number, limit = 20): Promise<{ project: string; period: Period; pages: TopPage[] }> {
  const id = need(p);
  const { current } = posthogPeriods(days);
  const rows = await run(id, "top_pages", { period: current, limit });
  return { project: p.slug, period: current, pages: rows.map((r) => ({ path: String(r.path ?? "(none)"), views: num(r.views), visitors: num(r.visitors) })) };
}
