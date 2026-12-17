import { describe, expect, it } from "vitest";
import { buildQuery, num, posthogErrorMessage, toObjects, type QueryName } from "@/lib/posthog/queries";

const period = { start: "2026-12-01", end: "2026-12-07" };

describe("predefined HogQL", () => {
  it("passes dates as placeholders with an exclusive end", () => {
    const q = buildQuery("summary", { period });
    expect(q.query.kind).toBe("HogQLQuery");
    expect(q.query.query).toContain("toDateTime({start})");
    expect(q.query.values).toEqual({ start: "2026-12-01 00:00:00", end: "2026-12-08 00:00:00" });
  });

  it("clamps LIMIT to an integer it writes itself", () => {
    expect(buildQuery("top_events", { period, limit: 1000 }).query.query).toMatch(/LIMIT 50$/);
    expect(buildQuery("top_pages", { period, limit: "5; DROP" as unknown as number }).query.query).toMatch(/LIMIT 20$/);
  });

  it("puts the conversion event in a placeholder and validates it", () => {
    const q = buildQuery("conversions", { period, event: "user_signed_up" });
    expect(q.query.query).toContain("event = {event}");
    expect(q.query.values.event).toBe("user_signed_up");
    expect(() => buildQuery("conversions", { period, event: "x' OR 1=1 --" })).toThrow();
    expect(() => buildQuery("conversions", { period })).toThrow();
  });

  it("refuses bad dates and unknown query names (no arbitrary HogQL)", () => {
    expect(() => buildQuery("summary", { period: { start: "2026-12-07", end: "2026-12-01" } })).toThrow();
    expect(() => buildQuery("summary", { period: { start: "1 OR 1", end: "2026-12-01" } })).toThrow();
    expect(() => buildQuery("SELECT * FROM persons" as QueryName, { period })).toThrow(/Unknown/);
  });

  it("turns a mocked /query/ response into objects", () => {
    const rows = toObjects({ columns: ["event", "count", "users"], results: [["$pageview", 1200, 300], ["signup", 12, null]] });
    expect(rows).toEqual([{ event: "$pageview", count: 1200, users: 300 }, { event: "signup", count: 12, users: null }]);
    expect(num(rows[1].users)).toBe(0);
    expect(toObjects({})).toEqual([]);
  });

  it("explains auth failures without the key", () => {
    expect(posthogErrorMessage(403)).toContain("query:read");
    expect(posthogErrorMessage(401)).not.toMatch(/phx_/);
  });
});
