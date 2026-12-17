import type { KeyStats, Totals } from "@/lib/analytics/aggregate";

/** Search Console API answers turned into the shapes the reports use. Pure, unit tested with mocked responses. */

export type ApiRow = { keys?: string[]; clicks?: number; impressions?: number; ctr?: number; position?: number };

/** The API's most rows per request. */
export const ROW_LIMIT = 25_000;

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** A query with no dimensions returns one row: the property totals. No rows means no data yet. */
export function rowsToTotals(rows: ApiRow[]): Totals {
  const r = rows[0];
  const clicks = n(r?.clicks);
  const impressions = n(r?.impressions);
  return {
    clicks,
    impressions,
    ctr: impressions > 0 ? clicks / impressions : null,
    position: impressions > 0 ? n(r?.position) : null,
  };
}

/** Rows with one dimension (query, page or date) as stats keyed by that dimension's value. */
export function rowsToStats(rows: ApiRow[]): KeyStats[] {
  const out: KeyStats[] = [];
  for (const r of rows) {
    const key = r.keys?.[0];
    if (typeof key !== "string") continue;
    const clicks = n(r.clicks);
    const impressions = n(r.impressions);
    out.push({ key, clicks, impressions, position: n(r.position), ctr: impressions > 0 ? clicks / impressions : null });
  }
  return out;
}

/** The newest date in rows with the date dimension, or null when there are none. */
export function newestDate(rows: ApiRow[]): string | null {
  let best: string | null = null;
  for (const r of rows) {
    const d = r.keys?.[0];
    if (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && (best === null || d > best) && n(r.impressions) > 0) best = d;
  }
  return best;
}

/** A Search Console property as typed by a person: "sc-domain:example.com" or a URL-prefix property ending in "/". */
export function normalizeProperty(v: string): string | null {
  const s = v.trim();
  if (!s) return null;
  if (/^sc-domain:[a-z0-9.-]+\.[a-z]{2,}$/i.test(s)) return s.toLowerCase();
  try {
    const u = new URL(s);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return u.href.endsWith("/") ? u.href : `${u.href}/`;
  } catch {
    return null;
  }
}

/** True if `url` belongs to `property` (so URL Inspection is only ever asked about this project's own pages). */
export function urlInProperty(url: string, property: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return false;
  if (property.startsWith("sc-domain:")) {
    const domain = property.slice("sc-domain:".length).toLowerCase();
    const host = u.hostname.toLowerCase();
    return host === domain || host.endsWith(`.${domain}`);
  }
  return u.href.startsWith(property);
}

/** A short, safe sentence for a Search Console API failure. Never includes tokens or keys. */
export function gscErrorMessage(status: number, apiMessage: string | undefined, property: string, serviceAccount: string | null, viaOAuth = false): string {
  if (viaOAuth) {
    if (status === 403) return `The connected Google account can't read ${property} in Search Console. Check it's an owner or user of that property.`;
    if (status === 401) return "Google rejected the saved sign-in. Run npm run google:auth again and update the refresh token variable.";
  }
  const who = serviceAccount ? `The service account ${serviceAccount}` : "The service account";
  if (status === 403) {
    return `${who} can't read ${property}. In Search Console open the property, Settings > Users and permissions > Add user, and add it as a Restricted user.`;
  }
  if (status === 404) return `Search Console has no property "${property}". Check the property name (sc-domain:example.com or https://example.com/).`;
  if (status === 401) return "Google rejected the service account sign-in. Check GOOGLE_SERVICE_ACCOUNT_* and that the Search Console API is enabled in the GCP project.";
  if (status === 429) return "Search Console API quota reached. Try again in a few minutes.";
  if (status === 400 && apiMessage) return `Search Console rejected the request: ${apiMessage.slice(0, 200)}`;
  return `Search Console API error ${status}${apiMessage ? `: ${apiMessage.slice(0, 200)}` : ""}.`;
}
