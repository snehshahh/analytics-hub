import { addDays, isIsoDate, type Period } from "@/lib/analytics/dates";

/**
 * The ONLY HogQL this app ever sends to PostHog. Each query is a fixed string; callers pick one by name and
 * pass a period (and, for conversions, the event name stored by the admin). Values go through HogQL placeholders,
 * never string concatenation, and are validated first. There is deliberately no way to send other SQL/HogQL.
 * Pure, unit tested.
 */

export type QueryName = "summary" | "daily_active_users" | "top_events" | "top_pages" | "conversions" | "hosts";

// {host_filter} becomes either nothing or a fixed condition on $host (see buildQuery); the domain itself is a placeholder value.
const RANGE = "timestamp >= toDateTime({start}) AND timestamp < toDateTime({end}){host_filter}";
const HOST_FILTER = " AND (properties.$host = {domain} OR endsWith(properties.$host, {dot_domain}))";

const SQL: Record<QueryName, string> = {
  summary: `SELECT count(DISTINCT person_id) AS users, count(DISTINCT properties.$session_id) AS sessions, countIf(event = '$pageview') AS pageviews, count() AS events FROM events WHERE ${RANGE}`,
  daily_active_users: `SELECT toDate(timestamp) AS day, count(DISTINCT person_id) AS users FROM events WHERE ${RANGE} GROUP BY day ORDER BY day`,
  top_events: `SELECT event, count() AS count, count(DISTINCT person_id) AS users FROM events WHERE ${RANGE} GROUP BY event ORDER BY count DESC LIMIT {limit}`,
  top_pages: `SELECT properties.$pathname AS path, count() AS views, count(DISTINCT person_id) AS visitors FROM events WHERE event = '$pageview' AND ${RANGE} GROUP BY path ORDER BY views DESC LIMIT {limit}`,
  conversions: `SELECT count() AS count, count(DISTINCT person_id) AS users FROM events WHERE event = {event} AND ${RANGE}`,
  // Which websites a project's pageviews come from: used to match PostHog projects to Search Console sites.
  hosts: `SELECT properties.$host AS host, count() AS views FROM events WHERE event = '$pageview' AND ${RANGE} GROUP BY host ORDER BY views DESC LIMIT {limit}`,
};

const DOMAIN = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export const EVENT_NAME = /^[\w$.:\- ]{1,200}$/;
export const MAX_LIMIT = 50;

/** domain: count only events whose $host is this domain or a subdomain of it (for a PostHog project shared by several sites). */
export type QueryParams = { period: Period; limit?: number; event?: string; domain?: string | null };

export type HogQLRequest = { query: { kind: "HogQLQuery"; query: string; values: Record<string, string | number> }; name: string };

/** Builds the request body for one predefined query. Throws on anything invalid. */
export function buildQuery(name: QueryName, params: QueryParams): HogQLRequest {
  let sql = SQL[name];
  if (!sql) throw new Error(`Unknown PostHog query: ${String(name)}`);
  const { start, end } = params.period;
  if (!isIsoDate(start) || !isIsoDate(end) || start > end) throw new Error("Invalid date range.");
  // The SQL's end is exclusive: the day after the period's last day, at midnight UTC.
  const values: Record<string, string | number> = { start: `${start} 00:00:00`, end: `${addDays(end, 1)} 00:00:00` };
  if (sql.includes("{limit}")) {
    // LIMIT takes a literal: an integer we clamp ourselves, so nothing from the caller reaches the SQL text.
    const n = Math.trunc(Number(params.limit ?? 20));
    const limit = Math.min(MAX_LIMIT, Math.max(1, Number.isFinite(n) ? n : 20));
    sql = sql.replace("{limit}", String(limit));
  }
  if (params.domain && name !== "hosts") {
    if (!DOMAIN.test(params.domain)) throw new Error("Invalid site domain.");
    sql = sql.replace("{host_filter}", HOST_FILTER);
    values.domain = params.domain;
    values.dot_domain = `.${params.domain}`;
  } else {
    sql = sql.replace("{host_filter}", "");
  }
  if (sql.includes("{event}")) {
    if (!params.event || !EVENT_NAME.test(params.event)) throw new Error("Invalid conversion event name.");
    values.event = params.event;
  }
  return { query: { kind: "HogQLQuery", query: sql, values }, name: `analytics-hub:${name}` };
}

export type HogQLResponse = { results?: unknown[][]; columns?: string[]; error?: string };

/** Rows as objects keyed by column name. Numbers stay numbers; missing values become null. */
export function toObjects(res: HogQLResponse): Record<string, string | number | null>[] {
  const cols = res.columns ?? [];
  return (res.results ?? []).map((row) => {
    const o: Record<string, string | number | null> = {};
    cols.forEach((c, i) => {
      const v = row[i];
      o[c] = typeof v === "number" || typeof v === "string" ? v : v === null || v === undefined ? null : String(v);
    });
    return o;
  });
}

export const num = (v: string | number | null | undefined) => (v === null || v === undefined || v === "" ? 0 : Number(v) || 0);

/** A short, safe sentence for a PostHog API failure. Never includes the key. */
export function posthogErrorMessage(status: number, detail?: string): string {
  if (status === 401) return "PostHog rejected the personal API key. Check POSTHOG_PERSONAL_API_KEY.";
  if (status === 403) return "The PostHog key can't do this. Give it the query:read, project:read and organization:read scopes, with access to your organizations.";
  if (status === 404) return "PostHog has no project with that id on this host. Check the project id and POSTHOG_HOST (us vs eu).";
  if (status === 429) return "PostHog rate limit reached. Try again in a few minutes.";
  return `PostHog API error ${status}${detail ? `: ${detail.slice(0, 200)}` : ""}.`;
}
