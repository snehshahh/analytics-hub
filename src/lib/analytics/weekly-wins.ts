import type { KeyDelta, TotalsComparison } from "./aggregate";
import type { Period } from "./dates";

/**
 * A plain-text draft of the week's best numbers, to edit into a LinkedIn or X post. Only uses numbers it is given;
 * when nothing went up, it says so instead of spinning. Pure, unit tested. Nothing is ever posted from here.
 */

export type WinsInput = {
  projectName: string;
  period: Period;
  previous: Period;
  gsc: TotalsComparison | null;
  queryGainers: KeyDelta[];
  pageGainers: KeyDelta[];
  posthog: {
    users: { current: number; previous: number; change_pct: number | null };
    sessions: { current: number; previous: number; change_pct: number | null };
    conversions?: { event: string; current: number; previous: number; change_pct: number | null } | null;
  } | null;
};

export type Highlight = { label: string; text: string; score: number };

const n = (v: number) => new Intl.NumberFormat("en-US").format(v);
const signed = (p: number | null) => (p === null ? "new" : `${p > 0 ? "+" : ""}${p}%`);
const shortDate = (iso: string) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

/** The metrics that improved, best first (by percent change). */
export function highlights(input: WinsInput): Highlight[] {
  const out: Highlight[] = [];
  const g = input.gsc;
  if (g) {
    if ((g.clicks.change_pct ?? 0) > 0) out.push({ label: "clicks", text: `${n(g.clicks.current ?? 0)} clicks from Google search (${signed(g.clicks.change_pct)})`, score: g.clicks.change_pct! });
    if ((g.impressions.change_pct ?? 0) > 0) out.push({ label: "impressions", text: `${n(g.impressions.current ?? 0)} search impressions (${signed(g.impressions.change_pct)})`, score: g.impressions.change_pct! });
    if ((g.position.improved_by ?? 0) > 0) out.push({ label: "position", text: `Average position ${g.position.current} (up ${g.position.improved_by} spots)`, score: Math.abs(g.position.change_pct ?? 0) });
    if ((g.ctr.change_pct ?? 0) > 0) out.push({ label: "ctr", text: `Search CTR ${g.ctr.current}% (${signed(g.ctr.change_pct)})`, score: g.ctr.change_pct! });
  }
  const p = input.posthog;
  if (p) {
    if ((p.users.change_pct ?? 0) > 0) out.push({ label: "users", text: `${n(p.users.current)} users (${signed(p.users.change_pct)})`, score: p.users.change_pct! });
    if ((p.sessions.change_pct ?? 0) > 0) out.push({ label: "sessions", text: `${n(p.sessions.current)} sessions (${signed(p.sessions.change_pct)})`, score: p.sessions.change_pct! });
    const c = p.conversions;
    if (c && (c.change_pct ?? 0) > 0) out.push({ label: "conversions", text: `${n(c.current)} ${c.event} (${signed(c.change_pct)})`, score: c.change_pct! });
  }
  return out.sort((a, b) => b.score - a.score);
}

export function weeklyWinsText(input: WinsInput): string {
  const lines: string[] = [];
  const range = `${shortDate(input.period.start)} - ${shortDate(input.period.end)}`;
  const before = `${shortDate(input.previous.start)} - ${shortDate(input.previous.end)}`;
  lines.push(`${input.projectName}: ${range} (compared with ${before})`);
  lines.push("");

  const best = highlights(input);
  if (best.length) {
    lines.push("What went up:");
    for (const h of best.slice(0, 5)) lines.push(`- ${h.text}`);
  } else {
    lines.push("No headline metric went up this period. Numbers, as they are:");
  }

  const g = input.gsc;
  if (g) {
    lines.push("");
    lines.push("Search (Google Search Console):");
    lines.push(`- ${n(g.clicks.current ?? 0)} clicks (${signed(g.clicks.change_pct)}), ${n(g.impressions.current ?? 0)} impressions (${signed(g.impressions.change_pct)})`);
    if (g.position.current !== null) lines.push(`- Average position ${g.position.current}${g.position.previous !== null ? ` (was ${g.position.previous})` : ""}`);
  }

  const movers = input.queryGainers.slice(0, 3);
  if (movers.length) {
    lines.push("");
    lines.push("Biggest movers in search:");
    for (const m of movers) lines.push(`- "${m.key}": ${m.previous_clicks} -> ${m.clicks} clicks`);
  }
  const pages = input.pageGainers.slice(0, 2);
  if (pages.length) {
    for (const m of pages) lines.push(`- ${m.key}: ${m.previous_clicks} -> ${m.clicks} clicks`);
  }

  const p = input.posthog;
  if (p) {
    lines.push("");
    lines.push("Product (PostHog):");
    lines.push(`- ${n(p.users.current)} users (${signed(p.users.change_pct)}), ${n(p.sessions.current)} sessions (${signed(p.sessions.change_pct)})`);
    if (p.conversions) lines.push(`- ${n(p.conversions.current)} ${p.conversions.event} (${signed(p.conversions.change_pct)})`);
  }

  lines.push("");
  lines.push("[Your take: what you shipped or changed that explains this, and what's next]");
  lines.push("");
  lines.push("---");
  lines.push("Draft only, not posted anywhere. Search data lags 2-3 days and leaves out anonymized queries.");
  return lines.join("\n");
}
