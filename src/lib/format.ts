/** Number formatting for the dashboard. Pure. */

export const fmtInt = (n: number | null | undefined) => (n === null || n === undefined ? "–" : new Intl.NumberFormat("en-US").format(Math.round(n)));

export const fmtCompact = (n: number | null | undefined) =>
  n === null || n === undefined ? "–" : new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);

/** 0..1 ratio as a percentage. */
export const fmtRatio = (r: number | null | undefined, digits = 1) => (r === null || r === undefined ? "–" : `${(r * 100).toFixed(digits)}%`);

export const fmtPos = (p: number | null | undefined) => (p === null || p === undefined || p === 0 ? "–" : p.toFixed(1));

export const fmtChange = (pct: number | null | undefined) => (pct === null || pct === undefined ? "new" : `${pct > 0 ? "+" : ""}${pct.toFixed(1)}%`);

export const fmtDay = (iso: string) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

export const fmtWhen = (iso: string) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC", timeZoneName: "short" }).format(new Date(iso));
