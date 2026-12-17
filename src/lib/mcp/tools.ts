import "server-only";
import { RANGES, type RangeDays } from "@/lib/analytics/dates";
import { gscCompare, gscOpportunities, gscSummary, gscTop } from "@/lib/analytics/gsc-report";
import { weeklyWins } from "@/lib/analytics/wins";
import { serviceAccount } from "@/lib/env";
import { inspectUrl, listSites, listSitemaps, GscError } from "@/lib/gsc/client";
import { urlInProperty } from "@/lib/gsc/rows";
import { posthogSummary, posthogTopEvents, posthogTopPages, PosthogError } from "@/lib/posthog/client";
import { getProjectBySlug, listProjects, type Project } from "@/lib/projects";
import type { Scope } from "./auth";

/**
 * MCP tools: read-only analytics for your own projects. No tool writes to Search Console or PostHog, and none
 * accepts SQL or HogQL: every query is predefined (see posthog/queries.ts and analytics/gsc-report.ts).
 */

export const MCP_INSTRUCTIONS = `Analytics Hub: read-only Google Search Console and PostHog numbers for the owner's projects.

Start with list_analytics_projects to get project slugs. Every other tool takes "project" (a slug) and most take
"days" (7, 28 or 90; compared with the previous period of the same length).

Report numbers exactly as returned; never estimate or invent metrics. Always pass on the caveats: Search Console
data lags 2-3 days, anonymized queries are missing from query and page lists, so those lists don't add up to the
totals. Numbers are fetched live from Search Console and PostHog. analytics_weekly_wins returns a draft post for the owner to edit; it is never posted.`;

type Args = Record<string, unknown>;

export class ToolInputError extends Error {}

export type Tool = {
  name: string;
  title: string;
  description: string;
  scope: Scope;
  inputSchema: Record<string, unknown>;
  run: (args: Args) => Promise<unknown>;
};

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const PROJECT = { type: "string", description: "Project slug from list_analytics_projects, e.g. ipo-milega." };
const DAYS = { type: "integer", enum: [...RANGES], description: "Window length in days (default 28). Compared with the previous window of the same length." };
const LIMIT = (max: number, def: number) => ({ type: "integer", minimum: 1, maximum: max, description: `How many rows (default ${def}, most ${max}).` });

const schema = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });

async function project(a: Args): Promise<Project> {
  if (typeof a.project !== "string" || !a.project.trim()) throw new ToolInputError('Give "project": a slug from list_analytics_projects.');
  const p = getProjectBySlug(a.project.trim().toLowerCase());
  if (!p) throw new ToolInputError(`No project "${a.project}". Call list_analytics_projects for the slugs.`);
  return p;
}

const needGsc = (p: Project) => {
  if (!p.gsc_property) throw new ToolInputError(`${p.name} has no gsc_property in projects.json.`);
  return p.gsc_property;
};
const needPosthog = (p: Project) => {
  if (!p.posthog_project_id) throw new ToolInputError(`${p.name} has no posthog_project_id in projects.json.`);
};

function days(a: Args, fallback: RangeDays = 28): RangeDays {
  if (a.days === undefined) return fallback;
  const n = Number(a.days);
  if (!(RANGES as readonly number[]).includes(n)) throw new ToolInputError("days must be 7, 28 or 90.");
  return n as RangeDays;
}

function limit(a: Args, max: number, def: number) {
  if (a.limit === undefined) return def;
  const n = Number(a.limit);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new ToolInputError(`limit must be a whole number from 1 to ${max}.`);
  return n;
}

const r1 = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);
const pct = (n: number | null) => (n === null ? null : Math.round(n * 10000) / 100);

export const TOOLS: Tool[] = [
  {
    name: "list_analytics_projects",
    title: "List analytics projects",
    description:
      "Your projects (from projects.json) with their slug, Search Console property and PostHog project id, plus any " +
      "Search Console properties the service account can read that no project uses yet.",
    scope: "analytics:read",
    inputSchema: schema({}),
    run: async () => {
      const projects = listProjects();
      let unmapped: string[] | string = "Search Console isn't connected.";
      if (serviceAccount()) {
        try {
          const used = new Set(projects.map((p) => p.gsc_property));
          unmapped = (await listSites()).map((s) => s.siteUrl).filter((u) => !used.has(u));
        } catch (e) {
          unmapped = e instanceof GscError ? e.message : "Couldn't list Search Console properties.";
        }
      }
      return {
        projects: projects.map((p) => ({
          slug: p.slug,
          name: p.name,
          gsc_property: p.gsc_property,
          posthog_project_id: p.posthog_project_id,
          posthog_conversion_event: p.posthog_conversion_event,
        })),
        unmapped_gsc_properties: unmapped,
      };
    },
  },
  {
    name: "gsc_summary",
    title: "Search Console summary",
    description: "Clicks, impressions, CTR and average position for the window vs the previous window, plus clicks and impressions per day.",
    scope: "analytics:read",
    inputSchema: schema({ project: PROJECT, days: DAYS }, ["project"]),
    run: async (a) => {
      const p = await project(a);
      needGsc(p);
      const s = await gscSummary(p, days(a));
      return { project: s.project, period: s.window.current, previous_period: s.window.previous, data_through: s.window.data_through, totals: s.totals, daily: s.daily, caveats: s.caveats };
    },
  },
  {
    name: "gsc_top_queries",
    title: "Top search queries",
    description: "Top queries by clicks with impressions, CTR, position and change vs the previous window.",
    scope: "analytics:read",
    inputSchema: schema({ project: PROJECT, days: DAYS, limit: LIMIT(100, 25) }, ["project"]),
    run: async (a) => topRows(await project(a), "query", days(a), limit(a, 100, 25)),
  },
  {
    name: "gsc_top_pages",
    title: "Top pages in search",
    description: "Top landing pages from Google search by clicks with impressions, CTR, position and change vs the previous window.",
    scope: "analytics:read",
    inputSchema: schema({ project: PROJECT, days: DAYS, limit: LIMIT(100, 25) }, ["project"]),
    run: async (a) => topRows(await project(a), "page", days(a), limit(a, 100, 25)),
  },
  {
    name: "gsc_compare_periods",
    title: "Compare search periods",
    description: "Totals for the window vs the previous window, with the queries (or pages) that gained and lost the most clicks.",
    scope: "analytics:read",
    inputSchema: schema(
      { project: PROJECT, days: DAYS, dimension: { type: "string", enum: ["query", "page"], description: "Movers by query (default) or page." }, limit: LIMIT(50, 10) },
      ["project"],
    ),
    run: async (a) => {
      const p = await project(a);
      needGsc(p);
      if (a.dimension !== undefined && a.dimension !== "query" && a.dimension !== "page") throw new ToolInputError('dimension must be "query" or "page".');
      const c = await gscCompare(p, days(a), (a.dimension as "query" | "page") ?? "query", limit(a, 50, 10));
      return { project: c.project, dimension: c.dimension, period: c.window.current, previous_period: c.window.previous, totals: c.totals, gainers: c.gainers, losers: c.losers, caveats: c.caveats };
    },
  },
  {
    name: "gsc_opportunities",
    title: "Search opportunities",
    description:
      "Content to-do list: quick wins (queries at average position 8-20 with real impressions), high-impression queries with " +
      "CTR far below this site's own CTR at that position (rewrite titles/descriptions), and queries and pages losing clicks.",
    scope: "analytics:read",
    inputSchema: schema({ project: PROJECT, days: DAYS, limit: LIMIT(50, 15) }, ["project"]),
    run: async (a) => {
      const p = await project(a);
      needGsc(p);
      const o = await gscOpportunities(p, days(a), limit(a, 50, 15));
      return { project: o.project, period: o.window.current, previous_period: o.window.previous, ...o.opportunities, caveats: o.caveats };
    },
  },
  {
    name: "gsc_inspect_url",
    title: "Inspect a URL in Search Console",
    description: "Live URL Inspection: whether Google has indexed a page of this project, its coverage state, canonical and last crawl.",
    scope: "analytics:read",
    inputSchema: schema({ project: PROJECT, url: { type: "string", description: "A full URL on this project's site (https://...)." } }, ["project", "url"]),
    run: async (a) => {
      const p = await project(a);
      const prop = needGsc(p);
      if (typeof a.url !== "string" || a.url.length > 2000) throw new ToolInputError("url must be a full URL.");
      if (!urlInProperty(a.url, prop)) throw new ToolInputError(`That URL isn't part of ${prop}.`);
      return { project: p.slug, url: a.url, inspection: await inspectUrl(prop, a.url), note: "Index status as Google last saw it, not a live fetch. URL Inspection quota: about 2,000 per property per day." };
    },
  },
  {
    name: "gsc_sitemaps",
    title: "List sitemaps",
    description: "Sitemaps submitted for the project's property, with last download time, pending state, errors, warnings and submitted URL counts.",
    scope: "analytics:read",
    inputSchema: schema({ project: PROJECT }, ["project"]),
    run: async (a) => {
      const p = await project(a);
      const prop = needGsc(p);
      return { project: p.slug, property: prop, sitemaps: await listSitemaps(prop), note: "Google no longer reports indexed counts per sitemap." };
    },
  },
  {
    name: "posthog_summary",
    title: "PostHog summary",
    description: "Users, sessions, pageviews, events (and the configured conversion event) for the window vs the previous one, plus daily active users.",
    scope: "analytics:read",
    inputSchema: schema({ project: PROJECT, days: DAYS }, ["project"]),
    run: async (a) => {
      const p = await project(a);
      needPosthog(p);
      return posthogSummary(p, days(a));
    },
  },
  {
    name: "posthog_top_events",
    title: "PostHog top events and pages",
    description: "Most frequent events (with change vs the previous window) and most viewed pages ($pageview by path).",
    scope: "analytics:read",
    inputSchema: schema({ project: PROJECT, days: DAYS, limit: LIMIT(50, 20) }, ["project"]),
    run: async (a) => {
      const p = await project(a);
      needPosthog(p);
      const d = days(a);
      const n = limit(a, 50, 20);
      const [events, pages] = await Promise.all([posthogTopEvents(p, d, n), posthogTopPages(p, d, n)]);
      return { project: p.slug, period: events.period, events: events.events, pages: pages.pages, caveats: events.caveats };
    },
  },
  {
    name: "analytics_weekly_wins",
    title: "Weekly wins draft",
    description:
      "A plain-text draft summarizing the best numbers and biggest movers (default: last 7 days vs the 7 before), for the owner " +
      "to edit into a LinkedIn or X post. Nothing is posted anywhere. Keep the numbers exactly as given.",
    scope: "analytics:read",
    inputSchema: schema({ project: PROJECT, days: { ...DAYS, description: "Window length in days (default 7)." } }, ["project"]),
    run: async (a) => weeklyWins(await project(a), days(a, 7)),
  },
];

async function topRows(p: Project, dim: "query" | "page", d: number, n: number) {
  needGsc(p);
  const t = await gscTop(p, dim, d, n);
  return {
    project: t.project,
    dimension: dim,
    period: t.window.current,
    previous_period: t.window.previous,
    rows: t.rows.map((r) => ({
      [dim]: r.key,
      clicks: r.clicks,
      impressions: r.impressions,
      ctr_pct: pct(r.ctr),
      position: r1(r.position),
      previous_clicks: r.previous_clicks,
      click_change_pct: r.click_change_pct,
      previous_position: r.previous_position,
    })),
    caveats: t.caveats,
  };
}

export const TOOL_ANNOTATIONS = READ_ONLY;

/** A tool failure as text safe to show the AI app: our own messages pass through, anything else is generic. */
export function toolErrorMessage(e: unknown): string {
  if (e instanceof ToolInputError || e instanceof GscError || e instanceof PosthogError) return e.message;
  return "Internal error. Check the server logs.";
}
