import "server-only";
import { searchAnalytics, type Prop } from "@/lib/gsc/client";
import { newestDate, ROW_LIMIT, rowsToStats, rowsToTotals } from "@/lib/gsc/rows";
import type { Project } from "@/lib/discover";
import { compareKeys, compareTotals, findOpportunities, topMovers, type KeyStats, type Opportunities, type Totals, type TotalsComparison } from "./aggregate";
import { GSC_CAVEATS } from "./caveats";
import { addDays, GSC_LAG_DAYS, isoDate, periods, type Period } from "./dates";

/** Search Console reports, fetched live from the API each time (with a short in-memory cache in the client). */

export type Dimension = "query" | "page";

const need = (p: Project): Prop => {
  if (!p.gsc_property) throw new Error(`${p.name} has no Search Console property the connected Google account can read.`);
  return { account: p.gsc_account ?? 1, property: p.gsc_property };
};

const totalsFor = async (property: Prop, p: Period): Promise<Totals> => rowsToTotals(await searchAnalytics(property, { startDate: p.start, endDate: p.end }));

/** Per query or per page for a period. The API sorts by clicks; `order: "impressions"` re-sorts what came back. */
export async function byDimension(property: Prop, dim: Dimension, p: Period, limit: number, order: "clicks" | "impressions" = "clicks"): Promise<KeyStats[]> {
  const rows = rowsToStats(await searchAnalytics(property, { startDate: p.start, endDate: p.end, dimensions: [dim], rowLimit: Math.min(limit, ROW_LIMIT) }));
  return order === "impressions" ? rows.sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks) : rows;
}

export type DailyPoint = { date: string; clicks: number; impressions: number };

async function daily(property: Prop, p: Period): Promise<DailyPoint[]> {
  const rows = await searchAnalytics(property, { startDate: p.start, endDate: p.end, dimensions: ["date"], rowLimit: 500 });
  return rowsToStats(rows)
    .map((r) => ({ date: r.key, clicks: r.clicks, impressions: r.impressions }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export type GscWindow = { current: Period; previous: Period; data_through: string };

/** Windows ending on the newest day Search Console has final data for (asked from the API, usually 2-3 days ago). */
export async function gscWindow(property: Prop, days: number, today = isoDate(new Date())): Promise<GscWindow> {
  const recent = await searchAnalytics(property, { startDate: addDays(today, -10), endDate: addDays(today, -1), dimensions: ["date"], rowLimit: 20 });
  const end = newestDate(recent) ?? addDays(today, -GSC_LAG_DAYS);
  const { current, previous } = periods(days, end);
  return { current, previous, data_through: end };
}

const BASE_CAVEATS = [GSC_CAVEATS.data_lag, GSC_CAVEATS.anonymized_queries, GSC_CAVEATS.totals_vs_lists];

export type GscSummary = { project: string; window: GscWindow; totals: TotalsComparison; daily: DailyPoint[]; caveats: string[] };

export async function gscSummary(project: Project, days: number): Promise<GscSummary> {
  const prop = need(project);
  const w = await gscWindow(prop, days);
  const [cur, prev, points] = await Promise.all([totalsFor(prop, w.current), totalsFor(prop, w.previous), daily(prop, w.current)]);
  return { project: project.slug, window: w, totals: compareTotals(cur, prev), daily: points, caveats: [...BASE_CAVEATS] };
}

export type TopRow = KeyStats & { previous_clicks: number; click_change_pct: number | null; previous_position: number | null };

/** Wide pull for joining the previous period and for opportunities. */
const WIDE = 5000;

export async function gscTop(project: Project, dim: Dimension, days: number, limit = 25): Promise<{ project: string; dimension: Dimension; window: GscWindow; rows: TopRow[]; caveats: string[] }> {
  const prop = need(project);
  const w = await gscWindow(prop, days);
  const [cur, prev] = await Promise.all([byDimension(prop, dim, w.current, limit), byDimension(prop, dim, w.previous, WIDE)]);
  const deltas = new Map(compareKeys(cur, prev).map((d) => [d.key, d]));
  const rows = cur.map((c) => {
    const d = deltas.get(c.key)!;
    return { ...c, previous_clicks: d.previous_clicks, click_change_pct: d.click_change_pct, previous_position: d.previous_position };
  });
  return { project: project.slug, dimension: dim, window: w, rows, caveats: [...BASE_CAVEATS] };
}

export async function gscCompare(project: Project, days: number, dim: Dimension, n = 10) {
  const prop = need(project);
  const w = await gscWindow(prop, days);
  const [curT, prevT, cur, prev] = await Promise.all([
    totalsFor(prop, w.current),
    totalsFor(prop, w.previous),
    byDimension(prop, dim, w.current, WIDE),
    byDimension(prop, dim, w.previous, WIDE),
  ]);
  const movers = topMovers(compareKeys(cur, prev), n);
  return { project: project.slug, dimension: dim, window: w, totals: compareTotals(curT, prevT), gainers: movers.gainers, losers: movers.losers, caveats: [...BASE_CAVEATS] };
}

export async function gscOpportunities(project: Project, days: number, n = 20): Promise<{ project: string; window: GscWindow; opportunities: Opportunities; caveats: string[] }> {
  const prop = need(project);
  const w = await gscWindow(prop, days);
  const [queries, previousQueries, pages, previousPages] = await Promise.all([
    byDimension(prop, "query", w.current, WIDE, "impressions"),
    byDimension(prop, "query", w.previous, WIDE, "impressions"),
    byDimension(prop, "page", w.current, WIDE, "impressions"),
    byDimension(prop, "page", w.previous, WIDE, "impressions"),
  ]);
  return {
    project: project.slug,
    window: w,
    opportunities: findOpportunities({ queries, previousQueries, pages, previousPages }, days, n),
    caveats: [
      ...BASE_CAVEATS,
      "Low-CTR compares each query with this site's own CTR at the same rounded position (not an industry benchmark).",
    ],
  };
}
