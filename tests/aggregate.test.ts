import { describe, expect, it } from "vitest";
import {
  compareKeys, compareTotals, ctrBaseline, drops, findOpportunities, groupBy, lowCtrQueries, pctChange, quickWins, thresholdsFor, topMovers, totals,
  type KeyStats,
} from "@/lib/analytics/aggregate";

const ks = (key: string, clicks: number, impressions: number, position: number): KeyStats => ({ key, clicks, impressions, position, ctr: impressions ? clicks / impressions : null });

describe("totals", () => {
  it("sums clicks and impressions and weights position by impressions", () => {
    const t = totals([
      { clicks: 10, impressions: 100, position: 2 },
      { clicks: 0, impressions: 300, position: 10 },
    ]);
    expect(t.clicks).toBe(10);
    expect(t.impressions).toBe(400);
    expect(t.ctr).toBeCloseTo(0.025);
    expect(t.position).toBeCloseTo((2 * 100 + 10 * 300) / 400);
  });

  it("returns null CTR and position with no impressions instead of inventing 0", () => {
    expect(totals([])).toEqual({ clicks: 0, impressions: 0, ctr: null, position: null });
  });

  it("groups dimensioned rows by key", () => {
    const g = groupBy(
      [
        { q: "a", clicks: 1, impressions: 10, position: 4 },
        { q: "a", clicks: 3, impressions: 30, position: 8 },
        { q: "b", clicks: 2, impressions: 0, position: 0 },
      ],
      (r) => r.q,
    );
    const a = g.find((x) => x.key === "a")!;
    expect(a.clicks).toBe(4);
    expect(a.position).toBeCloseTo(7);
    expect(g.find((x) => x.key === "b")!.ctr).toBeNull();
  });
});

describe("period comparison", () => {
  it("computes percent change, null when the previous value is zero", () => {
    expect(pctChange(150, 100)).toBe(50);
    expect(pctChange(50, 100)).toBe(-50);
    expect(pctChange(5, 0)).toBeNull();
    expect(pctChange(1, 3)).toBe(-66.7);
  });

  it("compares totals, with position improvement as previous minus current", () => {
    const c = compareTotals({ clicks: 120, impressions: 2000, ctr: 0.06, position: 8.2 }, { clicks: 100, impressions: 2500, ctr: 0.04, position: 9.5 });
    expect(c.clicks.change_pct).toBe(20);
    expect(c.impressions.change_pct).toBe(-20);
    expect(c.ctr.current).toBe(6);
    expect(c.ctr.change_pct).toBe(50);
    expect(c.position.improved_by).toBe(1.3);
  });

  it("joins keys from both periods and ranks movers", () => {
    const deltas = compareKeys([ks("up", 50, 500, 3), ks("new", 5, 50, 9)], [ks("up", 20, 400, 5), ks("gone", 30, 300, 4)]);
    const byKey = Object.fromEntries(deltas.map((d) => [d.key, d]));
    expect(byKey.up.click_change).toBe(30);
    expect(byKey.new.click_change_pct).toBeNull();
    expect(byKey.gone.clicks).toBe(0);
    expect(byKey.gone.position).toBeNull();
    const m = topMovers(deltas, 1);
    expect(m.gainers.map((g) => g.key)).toEqual(["up"]);
    expect(m.losers.map((g) => g.key)).toEqual(["gone"]);
  });
});

describe("opportunities", () => {
  const t = thresholdsFor(28);

  it("scales thresholds with the window", () => {
    expect(thresholdsFor(7).quickWinImpressions).toBeLessThan(t.quickWinImpressions);
    expect(thresholdsFor(90).quickWinImpressions).toBeGreaterThan(t.quickWinImpressions);
  });

  it("finds quick wins at position 8-20 with enough impressions, biggest first", () => {
    const q = quickWins([ks("p5", 9, 900, 5), ks("p12-small", 0, 10, 12), ks("p12", 2, 400, 12), ks("p19", 1, 800, 19.4), ks("p25", 0, 999, 25)], t);
    expect(q.map((x) => x.query)).toEqual(["p19", "p12"]);
  });

  it("flags low CTR against the site's own CTR at that position only", () => {
    const queries = [ks("normal-1", 50, 500, 3), ks("normal-2", 55, 500, 3.2), ks("weak", 4, 400, 3.1), ks("no-baseline", 0, 1000, 15)];
    const base = ctrBaseline(queries, 500);
    expect(base.get(3)).toBeCloseTo(109 / 1400);
    expect(base.has(15)).toBe(true); // 1000 impressions
    const low = lowCtrQueries(queries, t);
    expect(low.map((l) => l.query)).toContain("weak");
    expect(low.find((l) => l.query === "weak")!.site_ctr_pct_at_position).toBeCloseTo(7.79, 1);
    // "no-baseline" is its own baseline: CTR equals expected, so it's not flagged.
    expect(low.map((l) => l.query)).not.toContain("no-baseline");
  });

  it("reports drops only with meaningful previous clicks", () => {
    const d = drops(compareKeys([ks("big-drop", 4, 100, 9), ks("tiny", 0, 10, 20), ks("flat", 30, 300, 4)], [ks("big-drop", 40, 200, 5), ks("tiny", 2, 20, 18), ks("flat", 31, 300, 4)]), t);
    expect(d.map((x) => x.key)).toEqual(["big-drop"]);
    expect(d[0].click_change_pct).toBe(-90);
  });

  it("bundles everything for a window", () => {
    const o = findOpportunities({ queries: [ks("q", 1, 300, 11)], previousQueries: [], pages: [ks("/a", 1, 50, 3)], previousPages: [ks("/a", 50, 300, 2)] }, 28);
    expect(o.quick_wins).toHaveLength(1);
    expect(o.dropping_pages[0].key).toBe("/a");
  });
});
