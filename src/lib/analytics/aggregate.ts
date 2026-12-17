/**
 * Aggregation, period comparison and opportunity finding for Search Console data.
 * Pure: takes rows already fetched from the API and never invents numbers. Unit tested.
 */

export type Totals = {
  clicks: number;
  impressions: number;
  /** clicks / impressions, 0..1. Null when there were no impressions. */
  ctr: number | null;
  /** Impression-weighted average position. Null when there were no impressions. */
  position: number | null;
};

/** One row with GSC's four metrics. `position` is the row's own average position. */
export type MetricRow = { clicks: number; impressions: number; position: number };

/** Stats for one query or page over a period. */
export type KeyStats = MetricRow & { key: string; ctr: number | null };

const round = (n: number, digits = 2) => {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
};

export function totals(rows: MetricRow[]): Totals {
  let clicks = 0;
  let impressions = 0;
  let weighted = 0;
  for (const r of rows) {
    clicks += r.clicks;
    impressions += r.impressions;
    weighted += r.position * r.impressions;
  }
  return {
    clicks,
    impressions,
    ctr: impressions > 0 ? clicks / impressions : null,
    position: impressions > 0 ? weighted / impressions : null,
  };
}

/** Group rows by a key and total each group (impression-weighted position). */
export function groupBy<T extends MetricRow>(rows: T[], keyOf: (r: T) => string): KeyStats[] {
  const acc = new Map<string, { clicks: number; impressions: number; weighted: number }>();
  for (const r of rows) {
    const k = keyOf(r);
    const a = acc.get(k) ?? { clicks: 0, impressions: 0, weighted: 0 };
    a.clicks += r.clicks;
    a.impressions += r.impressions;
    a.weighted += r.position * r.impressions;
    acc.set(k, a);
  }
  return [...acc.entries()].map(([key, a]) => ({
    key,
    clicks: a.clicks,
    impressions: a.impressions,
    ctr: a.impressions > 0 ? a.clicks / a.impressions : null,
    position: a.impressions > 0 ? a.weighted / a.impressions : 0,
  }));
}

/** Percent change from prev to cur, rounded to 0.1. Null when there's nothing to compare against (prev is 0 or missing). */
export function pctChange(cur: number | null, prev: number | null): number | null {
  if (cur === null || prev === null || prev === 0) return null;
  return round(((cur - prev) / prev) * 100, 1);
}

export type MetricChange = { current: number | null; previous: number | null; change_pct: number | null };
export type TotalsComparison = {
  clicks: MetricChange;
  impressions: MetricChange;
  ctr: MetricChange;
  /** Lower position is better: `improved_by` is previous - current (positive = moved up). */
  position: MetricChange & { improved_by: number | null };
};

export function compareTotals(cur: Totals, prev: Totals): TotalsComparison {
  const pos = (v: number | null) => (v === null ? null : round(v, 1));
  const ctr = (v: number | null) => (v === null ? null : round(v * 100, 2));
  return {
    clicks: { current: cur.clicks, previous: prev.clicks, change_pct: pctChange(cur.clicks, prev.clicks) },
    impressions: { current: cur.impressions, previous: prev.impressions, change_pct: pctChange(cur.impressions, prev.impressions) },
    ctr: { current: ctr(cur.ctr), previous: ctr(prev.ctr), change_pct: pctChange(cur.ctr, prev.ctr) },
    position: {
      current: pos(cur.position),
      previous: pos(prev.position),
      change_pct: pctChange(cur.position, prev.position),
      improved_by: cur.position !== null && prev.position !== null ? round(prev.position - cur.position, 1) : null,
    },
  };
}

export type KeyDelta = {
  key: string;
  clicks: number;
  previous_clicks: number;
  click_change: number;
  click_change_pct: number | null;
  impressions: number;
  previous_impressions: number;
  position: number | null;
  previous_position: number | null;
};

/** Join this period's and last period's stats by key (query or page). Keys missing on one side count as zero. */
export function compareKeys(cur: KeyStats[], prev: KeyStats[]): KeyDelta[] {
  const before = new Map(prev.map((p) => [p.key, p]));
  const keys = new Set([...cur.map((c) => c.key), ...prev.map((p) => p.key)]);
  const now = new Map(cur.map((c) => [c.key, c]));
  return [...keys].map((key) => {
    const c = now.get(key);
    const p = before.get(key);
    const clicks = c?.clicks ?? 0;
    const previous = p?.clicks ?? 0;
    return {
      key,
      clicks,
      previous_clicks: previous,
      click_change: clicks - previous,
      click_change_pct: pctChange(clicks, previous),
      impressions: c?.impressions ?? 0,
      previous_impressions: p?.impressions ?? 0,
      position: c && c.impressions > 0 ? round(c.position, 1) : null,
      previous_position: p && p.impressions > 0 ? round(p.position, 1) : null,
    };
  });
}

/** Biggest gains and losses in clicks. */
export function topMovers(deltas: KeyDelta[], n = 5): { gainers: KeyDelta[]; losers: KeyDelta[] } {
  const gainers = deltas.filter((d) => d.click_change > 0).sort((a, b) => b.click_change - a.click_change).slice(0, n);
  const losers = deltas.filter((d) => d.click_change < 0).sort((a, b) => a.click_change - b.click_change).slice(0, n);
  return { gainers, losers };
}

// ---------- opportunities ----------

export type Thresholds = {
  /** Quick wins: average position in this range... */
  quickWinPosition: [number, number];
  /** ...with at least this many impressions in the period. */
  quickWinImpressions: number;
  /** Low CTR: at least this many impressions... */
  lowCtrImpressions: number;
  /** ...and CTR below this share of the site's own CTR at the same rounded position. */
  lowCtrRatio: number;
  /** Need this many impressions in a position bucket before using it as the site's baseline. */
  baselineImpressions: number;
  /** Drops: had at least this many clicks last period... */
  dropMinPreviousClicks: number;
  /** ...and lost at least this percentage. */
  dropPct: number;
};

/** Thresholds scale with the window so 7, 28 and 90 days behave alike. */
export function thresholdsFor(days: number): Thresholds {
  const scale = days / 28;
  return {
    quickWinPosition: [8, 20],
    quickWinImpressions: Math.max(20, Math.round(100 * scale)),
    lowCtrImpressions: Math.max(50, Math.round(300 * scale)),
    lowCtrRatio: 0.5,
    baselineImpressions: Math.max(100, Math.round(500 * scale)),
    dropMinPreviousClicks: Math.max(5, Math.round(10 * scale)),
    dropPct: -25,
  };
}

export type QuickWin = { query: string; position: number; impressions: number; clicks: number; ctr_pct: number | null };
export type LowCtr = QuickWin & { site_ctr_pct_at_position: number };
export type Drop = KeyDelta;

const pct = (v: number | null) => (v === null ? null : round(v * 100, 2));

/** Queries ranking just off (or low on) page one, with real demand: the easiest ones to push up. */
export function quickWins(queries: KeyStats[], t: Thresholds, n = 20): QuickWin[] {
  const [lo, hi] = t.quickWinPosition;
  return queries
    .filter((q) => q.impressions >= t.quickWinImpressions && q.position >= lo && q.position <= hi)
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, n)
    .map((q) => ({ query: q.key, position: round(q.position, 1), impressions: q.impressions, clicks: q.clicks, ctr_pct: pct(q.ctr) }));
}

/**
 * The site's own CTR at each rounded position (1, 2, 3...), from these queries. Positions with too few
 * impressions are left out, so a baseline is never built from a handful of rows.
 */
export function ctrBaseline(queries: KeyStats[], minImpressions: number): Map<number, number> {
  const acc = new Map<number, { c: number; i: number }>();
  for (const q of queries) {
    if (q.impressions <= 0) continue;
    const b = Math.max(1, Math.round(q.position));
    const a = acc.get(b) ?? { c: 0, i: 0 };
    a.c += q.clicks;
    a.i += q.impressions;
    acc.set(b, a);
  }
  const out = new Map<number, number>();
  for (const [b, a] of acc) if (a.i >= minImpressions) out.set(b, a.c / a.i);
  return out;
}

/** High-impression queries whose CTR is well below what this same site gets at that position. Title/meta rewrite candidates. */
export function lowCtrQueries(queries: KeyStats[], t: Thresholds, n = 20): LowCtr[] {
  const base = ctrBaseline(queries, t.baselineImpressions);
  const out: LowCtr[] = [];
  for (const q of queries) {
    if (q.impressions < t.lowCtrImpressions || q.ctr === null) continue;
    const expected = base.get(Math.max(1, Math.round(q.position)));
    if (expected === undefined || expected === 0) continue;
    if (q.ctr < expected * t.lowCtrRatio) {
      out.push({
        query: q.key,
        position: round(q.position, 1),
        impressions: q.impressions,
        clicks: q.clicks,
        ctr_pct: pct(q.ctr),
        site_ctr_pct_at_position: round(expected * 100, 2),
      });
    }
  }
  return out.sort((a, b) => b.impressions - a.impressions).slice(0, n);
}

/** Keys (queries or pages) that lost a meaningful share of their clicks versus the previous period. */
export function drops(deltas: KeyDelta[], t: Thresholds, n = 20): Drop[] {
  return deltas
    .filter((d) => d.previous_clicks >= t.dropMinPreviousClicks && d.click_change_pct !== null && d.click_change_pct <= t.dropPct)
    .sort((a, b) => a.click_change - b.click_change)
    .slice(0, n);
}

export type Opportunities = {
  thresholds: Thresholds;
  quick_wins: QuickWin[];
  low_ctr: LowCtr[];
  dropping_queries: Drop[];
  dropping_pages: Drop[];
};

export function findOpportunities(
  input: { queries: KeyStats[]; previousQueries: KeyStats[]; pages: KeyStats[]; previousPages: KeyStats[] },
  days: number,
  n = 20,
): Opportunities {
  const t = thresholdsFor(days);
  return {
    thresholds: t,
    quick_wins: quickWins(input.queries, t, n),
    low_ctr: lowCtrQueries(input.queries, t, n),
    dropping_queries: drops(compareKeys(input.queries, input.previousQueries), t, n),
    dropping_pages: drops(compareKeys(input.pages, input.previousPages), t, n),
  };
}
