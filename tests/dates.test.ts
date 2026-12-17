import { describe, expect, it } from "vitest";
import { addDays, addMonths, daysBetween, eachDay, isIsoDate, parseRange, periods } from "@/lib/analytics/dates";

describe("dates", () => {
  it("adds days across month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2024-03-01", -1)).toBe("2024-02-29");
    expect(addMonths("2026-12-17", -16)).toBe("2025-08-17");
  });

  it("builds a current window and an equal previous window", () => {
    const { current, previous } = periods(7, "2026-12-14");
    expect(current).toEqual({ start: "2026-12-08", end: "2026-12-14" });
    expect(previous).toEqual({ start: "2026-12-01", end: "2026-12-07" });
    expect(eachDay(current)).toHaveLength(7);
    expect(daysBetween(previous.end, current.start)).toBe(1);
  });

  it("parses only 7, 28 or 90", () => {
    expect(parseRange("7")).toBe(7);
    expect(parseRange(["90"])).toBe(90);
    expect(parseRange("30")).toBe(28);
    expect(parseRange(undefined, 7)).toBe(7);
  });

  it("validates ISO dates strictly", () => {
    expect(isIsoDate("2026-02-28")).toBe(true);
    expect(isIsoDate("2026-02-30")).toBe(false);
    expect(isIsoDate("2026-2-3")).toBe(false);
    expect(isIsoDate("2026-02-28'; drop table x")).toBe(false);
  });

});
