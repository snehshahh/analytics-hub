import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Project } from "@/lib/discover";
import type { SearchAnalyticsBody } from "@/lib/gsc/client";

vi.mock("server-only", () => ({}));

// A fake Search Console: answers like the real searchAnalytics/query endpoint, by dimension and date range.
const calls: SearchAnalyticsBody[] = [];
vi.mock("@/lib/gsc/client", () => ({
  GscError: class GscError extends Error {},
  searchAnalytics: vi.fn(async (_property: string, body: SearchAnalyticsBody) => {
    calls.push(body);
    const current = body.startDate >= "2026-11-17"; // the 28-day window ending 2026-12-14
    const dim = body.dimensions?.[0];
    if (dim === "date") {
      return [
        { keys: ["2026-12-13"], clicks: 3, impressions: 80 },
        { keys: ["2026-12-14"], clicks: 5, impressions: 120 },
      ];
    }
    if (!dim) return current ? [{ clicks: 130, impressions: 5000, ctr: 0.026, position: 12.1 }] : [{ clicks: 100, impressions: 4000, ctr: 0.025, position: 14 }];
    if (dim === "query") {
      return current
        ? [
            { keys: ["ipo gmp"], clicks: 60, impressions: 1000, position: 3 },
            { keys: ["ipo allotment"], clicks: 4, impressions: 900, position: 12 },
          ]
        : [
            { keys: ["ipo gmp"], clicks: 40, impressions: 900, position: 4 },
            { keys: ["ipo allotment"], clicks: 20, impressions: 900, position: 9 },
          ];
    }
    return current ? [{ keys: ["https://x.com/a"], clicks: 64, impressions: 1900, position: 7 }] : [{ keys: ["https://x.com/a"], clicks: 60, impressions: 1800, position: 7 }];
  }),
}));

const { gscCompare, gscOpportunities, gscSummary, gscTop } = await import("@/lib/analytics/gsc-report");
const project: Project = {
  slug: "ipo-milega", name: "IPO Milega", domain: "x.com", gsc_property: "sc-domain:x.com", gsc_account: 1,
  posthog_project_id: null, posthog_project_name: null, posthog_account: null, posthog_host_filter: null, posthog_conversion_event: null, source: "discovered",
};

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-17T12:00:00Z"));
});
afterAll(() => vi.useRealTimers());

describe("live Search Console reports", () => {
  it("ends the window on the newest day Google has data for", async () => {
    const s = await gscSummary(project, 28);
    expect(s.window.data_through).toBe("2026-12-14");
    expect(s.window.current).toEqual({ start: "2026-11-17", end: "2026-12-14" });
    expect(s.window.previous).toEqual({ start: "2026-10-20", end: "2026-11-16" });
  });

  it("uses property totals and compares them with the previous period", async () => {
    const s = await gscSummary(project, 28);
    expect(s.totals.clicks).toMatchObject({ current: 130, previous: 100, change_pct: 30 });
    expect(s.totals.position.current).toBe(12.1);
    expect(s.caveats.join(" ")).toMatch(/anonymized/);
    expect(calls.every((c) => c.startDate <= c.endDate)).toBe(true);
  });

  it("joins top queries with the previous period", async () => {
    const t = await gscTop(project, "query", 28, 10);
    expect(t.rows[0]).toMatchObject({ key: "ipo gmp", clicks: 60, previous_clicks: 40, click_change_pct: 50 });
    expect(t.rows[1]).toMatchObject({ key: "ipo allotment", clicks: 4, previous_clicks: 20, click_change_pct: -80 });
  });

  it("lists gainers and losers", async () => {
    const c = await gscCompare(project, 28, "query", 5);
    expect(c.gainers.map((g) => g.key)).toEqual(["ipo gmp"]);
    expect(c.losers.map((g) => g.key)).toEqual(["ipo allotment"]);
  });

  it("finds a quick win and a dropping query", async () => {
    const o = await gscOpportunities(project, 28, 10);
    expect(o.opportunities.quick_wins.map((q) => q.query)).toContain("ipo allotment");
    expect(o.opportunities.dropping_queries.map((q) => q.key)).toContain("ipo allotment");
  });

  it("refuses a project without a property", async () => {
    await expect(gscSummary({ ...project, gsc_property: null }, 28)).rejects.toThrow(/Search Console property/);
  });
});
