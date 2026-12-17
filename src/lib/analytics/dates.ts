/**
 * Date ranges, all in UTC calendar days ("YYYY-MM-DD"). Periods are inclusive on both ends.
 * Pure: no I/O, so it's unit tested.
 */

/** Search Console's final data usually lands 2-3 days after the day it describes. */
export const GSC_LAG_DAYS = 3;

export const RANGES = [7, 28, 90] as const;
export type RangeDays = (typeof RANGES)[number];

export type Period = { start: string; end: string };

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(v: unknown): v is string {
  if (typeof v !== "string" || !ISO.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

export const isoDate = (d: Date): string => d.toISOString().slice(0, 10);

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return isoDate(d);
}

export function addMonths(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return isoDate(d);
}

/** Whole days from a to b (b - a). */
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** Every day from start to end, inclusive. */
export function eachDay(p: Period): string[] {
  const out: string[] = [];
  for (let d = p.start; d <= p.end; d = addDays(d, 1)) out.push(d);
  return out;
}

/** 7, 28 or 90 from a query string or tool argument. Anything else falls back to `fallback`. */
export function parseRange(v: unknown, fallback: RangeDays = 28): RangeDays {
  const n = Number(Array.isArray(v) ? v[0] : v);
  return (RANGES as readonly number[]).includes(n) ? (n as RangeDays) : fallback;
}

/** The current window ending on `end`, and the window of the same length right before it. */
export function periods(days: number, end: string): { current: Period; previous: Period } {
  const start = addDays(end, -(days - 1));
  return {
    current: { start, end },
    previous: { start: addDays(start, -days), end: addDays(start, -1) },
  };
}
