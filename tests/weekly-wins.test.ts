import { describe, expect, it } from "vitest";
import { compareTotals } from "@/lib/analytics/aggregate";
import { highlights, weeklyWinsText, type WinsInput } from "@/lib/analytics/weekly-wins";

const base: WinsInput = {
  projectName: "IPO Milega",
  period: { start: "2026-12-08", end: "2026-12-14" },
  previous: { start: "2026-12-01", end: "2026-12-07" },
  gsc: compareTotals({ clicks: 1200, impressions: 40000, ctr: 0.03, position: 12.1 }, { clicks: 1000, impressions: 42000, ctr: 1000 / 42000, position: 13.4 }),
  queryGainers: [{ key: "ipo gmp today", clicks: 300, previous_clicks: 120, click_change: 180, click_change_pct: 150, impressions: 5000, previous_impressions: 3000, position: 4.2, previous_position: 6.1 }],
  pageGainers: [],
  posthog: { users: { current: 800, previous: 700, change_pct: 14.3 }, sessions: { current: 1000, previous: 1100, change_pct: -9.1 }, conversions: null },
};

describe("weekly wins", () => {
  it("ranks only metrics that went up", () => {
    const h = highlights(base).map((x) => x.label);
    expect(h).toContain("clicks");
    expect(h).toContain("users");
    expect(h).toContain("position");
    expect(h).not.toContain("impressions");
    expect(h).not.toContain("sessions");
    expect(h[0]).toBe("ctr"); // +26% is the biggest gain
  });

  it("writes a plain-text draft with the real numbers and no auto-post", () => {
    const text = weeklyWinsText(base);
    expect(text).toContain("IPO Milega: Dec 8 - Dec 14");
    expect(text).toContain("1,200 clicks (+20%)");
    expect(text).toContain('"ipo gmp today": 120 -> 300 clicks');
    expect(text).toContain("800 users (+14.3%)");
    expect(text).toContain("Draft only");
    expect(text).toContain("anonymized");
  });

  it("is honest when nothing improved", () => {
    const text = weeklyWinsText({ ...base, gsc: compareTotals({ clicks: 5, impressions: 50, ctr: 0.1, position: 20 }, { clicks: 10, impressions: 100, ctr: 0.1, position: 20 }), queryGainers: [], posthog: null });
    expect(text).toContain("No headline metric went up");
  });
});
