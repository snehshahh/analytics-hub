import { describe, expect, it } from "vitest";
import { gscErrorMessage, newestDate, normalizeProperty, rowsToStats, rowsToTotals, urlInProperty, type ApiRow } from "@/lib/gsc/rows";

// Shaped like real searchAnalytics/query responses.
const totalsResponse: { rows?: ApiRow[] } = { rows: [{ clicks: 120, impressions: 4000, ctr: 0.03, position: 9.4 }] };
const queryResponse: { rows?: ApiRow[] } = {
  rows: [
    { keys: ["ipo gmp today"], clicks: 50, impressions: 900, ctr: 0.0556, position: 4.2 },
    { keys: ["ipo allotment status"], clicks: 10, impressions: 1500, ctr: 0.0067, position: 11.8 },
    { clicks: 3, impressions: 10 }, // malformed: no keys
  ],
};
const dateResponse: { rows?: ApiRow[] } = {
  rows: [
    { keys: ["2026-12-12"], clicks: 4, impressions: 100 },
    { keys: ["2026-12-14"], clicks: 6, impressions: 140 },
    { keys: ["2026-12-15"], clicks: 0, impressions: 0 },
  ],
};

describe("live responses", () => {
  it("reads property totals from a no-dimension query", () => {
    const t = rowsToTotals(totalsResponse.rows!);
    expect(t).toEqual({ clicks: 120, impressions: 4000, ctr: 0.03, position: 9.4 });
  });

  it("treats an empty response as zero, without inventing a CTR or position", () => {
    expect(rowsToTotals(({} as { rows?: ApiRow[] }).rows ?? [])).toEqual({ clicks: 0, impressions: 0, ctr: null, position: null });
  });

  it("maps one-dimension rows to stats and drops malformed rows", () => {
    const s = rowsToStats(queryResponse.rows!);
    expect(s.map((r) => r.key)).toEqual(["ipo gmp today", "ipo allotment status"]);
    expect(s[1]).toMatchObject({ clicks: 10, impressions: 1500, position: 11.8 });
    expect(s[1].ctr).toBeCloseTo(10 / 1500);
  });

  it("finds the newest day that has data", () => {
    expect(newestDate(dateResponse.rows!)).toBe("2026-12-14");
    expect(newestDate([])).toBeNull();
  });
});

describe("properties", () => {
  it("normalizes domain and URL-prefix properties", () => {
    expect(normalizeProperty("sc-domain:Example.com")).toBe("sc-domain:example.com");
    expect(normalizeProperty("https://example.com")).toBe("https://example.com/");
    expect(normalizeProperty("ftp://example.com")).toBeNull();
    expect(normalizeProperty("example")).toBeNull();
  });

  it("only allows URL Inspection for the property's own URLs", () => {
    expect(urlInProperty("https://blog.example.com/x", "sc-domain:example.com")).toBe(true);
    expect(urlInProperty("https://evil-example.com/x", "sc-domain:example.com")).toBe(false);
    expect(urlInProperty("https://example.com/a", "https://example.com/")).toBe(true);
    expect(urlInProperty("https://example.com.evil.io/a", "https://example.com/")).toBe(false);
    expect(urlInProperty("javascript:alert(1)", "sc-domain:example.com")).toBe(false);
  });

  it("explains a missing permission without leaking secrets", () => {
    const m = gscErrorMessage(403, "User does not have sufficient permission", "sc-domain:example.com", "bot@proj.iam.gserviceaccount.com");
    expect(m).toContain("Restricted user");
    expect(m).toContain("bot@proj.iam.gserviceaccount.com");
    expect(m).not.toMatch(/PRIVATE KEY|Bearer/);
  });
});
