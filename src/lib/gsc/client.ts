import "server-only";
import { JWT } from "google-auth-library";
import { serviceAccount } from "@/lib/env";
import { gscErrorMessage, type ApiRow } from "./rows";

/**
 * Google Search Console, read-only and live: every report is fetched from the API when asked (no database).
 * Signs in as a GCP service account with the webmasters.readonly scope ONLY, then calls the REST API directly.
 * Server-side only: the key never leaves this process.
 */

export const GSC_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const API = "https://www.googleapis.com/webmasters/v3";
const INSPECT = "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect";

export class GscError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "GscError";
  }
}

let jwt: { client: JWT; email: string } | null = null;

function client(): { client: JWT; email: string } {
  const sa = serviceAccount();
  if (!sa) throw new GscError("Search Console isn't set up: add GOOGLE_SERVICE_ACCOUNT_JSON_BASE64 (or _EMAIL and _PRIVATE_KEY).", 0);
  if (!jwt || jwt.email !== sa.email) jwt = { client: new JWT({ email: sa.email, key: sa.key, scopes: [GSC_SCOPE] }), email: sa.email };
  return jwt;
}

async function accessToken(): Promise<string> {
  const { client: c } = client();
  try {
    const { token } = await c.getAccessToken();
    if (!token) throw new Error("no token");
    return token;
  } catch {
    // The library's error can echo request details: keep it out of responses and logs.
    throw new GscError("Couldn't sign in to Google with the service account. Check the GOOGLE_SERVICE_ACCOUNT_* values and that the key isn't revoked.", 401);
  }
}

async function call<T>(url: string, property: string, init: { method?: "GET" | "POST"; body?: unknown } = {}): Promise<T> {
  const token = await accessToken();
  const res = await fetch(url, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) {
    let apiMessage: string | undefined;
    try {
      apiMessage = ((await res.json()) as { error?: { message?: string } }).error?.message;
    } catch {}
    throw new GscError(gscErrorMessage(res.status, apiMessage, property, jwt?.email ?? null), res.status);
  }
  return (await res.json()) as T;
}

const site = (property: string) => encodeURIComponent(property);

export type GscSite = { siteUrl: string; permissionLevel: string };

/** Every property the service account has been added to. */
export async function listSites(): Promise<GscSite[]> {
  const out = await call<{ siteEntry?: GscSite[] }>(`${API}/sites`, "your properties");
  return (out.siteEntry ?? []).sort((a, b) => a.siteUrl.localeCompare(b.siteUrl));
}

export type SearchAnalyticsBody = {
  startDate: string;
  endDate: string;
  dimensions?: ("date" | "query" | "page" | "country" | "device")[];
  rowLimit?: number;
  startRow?: number;
  type?: "web" | "image" | "video" | "news" | "discover" | "googleNews";
  dataState?: "final" | "all";
};

/** Answers are kept in memory for a while: GSC data changes at most daily, and this saves API quota. */
const TTL_MS = 15 * 60_000;
const cache = new Map<string, { at: number; rows: ApiRow[] }>();

/** One Search Analytics query (rowLimit up to 25,000). Web search, final data only. */
export async function searchAnalytics(property: string, body: SearchAnalyticsBody): Promise<ApiRow[]> {
  const full: SearchAnalyticsBody = { type: "web", dataState: "final", ...body };
  const key = `${property}|${JSON.stringify(full)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.rows;
  const out = await call<{ rows?: ApiRow[] }>(`${API}/sites/${site(property)}/searchAnalytics/query`, property, { method: "POST", body: full });
  const rows = out.rows ?? [];
  if (cache.size > 300) cache.clear();
  cache.set(key, { at: Date.now(), rows });
  return rows;
}

export type InspectionResult = {
  verdict?: string;
  coverageState?: string;
  indexingState?: string;
  robotsTxtState?: string;
  pageFetchState?: string;
  lastCrawlTime?: string;
  googleCanonical?: string;
  userCanonical?: string;
  crawledAs?: string;
  sitemap?: string[];
  referringUrls?: string[];
  mobileUsability?: string;
  richResults?: string;
  inspectionResultLink?: string;
};

/** URL Inspection for one page of the property (index status as Google last saw it). */
export async function inspectUrl(property: string, url: string): Promise<InspectionResult> {
  type Raw = {
    inspectionResult?: {
      inspectionResultLink?: string;
      indexStatusResult?: Record<string, unknown>;
      mobileUsabilityResult?: { verdict?: string };
      richResultsResult?: { verdict?: string };
    };
  };
  const out = await call<Raw>(INSPECT, property, { method: "POST", body: { inspectionUrl: url, siteUrl: property, languageCode: "en-US" } });
  const r = out.inspectionResult ?? {};
  const idx = (r.indexStatusResult ?? {}) as Record<string, unknown>;
  const s = (k: string) => (typeof idx[k] === "string" ? (idx[k] as string) : undefined);
  const list = (k: string) => (Array.isArray(idx[k]) ? (idx[k] as string[]).slice(0, 10) : undefined);
  return {
    verdict: s("verdict"),
    coverageState: s("coverageState"),
    indexingState: s("indexingState"),
    robotsTxtState: s("robotsTxtState"),
    pageFetchState: s("pageFetchState"),
    lastCrawlTime: s("lastCrawlTime"),
    googleCanonical: s("googleCanonical"),
    userCanonical: s("userCanonical"),
    crawledAs: s("crawledAs"),
    sitemap: list("sitemap"),
    referringUrls: list("referringUrls"),
    mobileUsability: r.mobileUsabilityResult?.verdict,
    richResults: r.richResultsResult?.verdict,
    inspectionResultLink: r.inspectionResultLink,
  };
}

export type Sitemap = {
  path: string;
  lastSubmitted?: string;
  lastDownloaded?: string;
  isPending?: boolean;
  isSitemapsIndex?: boolean;
  warnings?: string;
  errors?: string;
  // Google no longer reports indexed counts per sitemap (always 0), so only submitted is kept.
  contents?: { type?: string; submitted?: string }[];
};

export async function listSitemaps(property: string): Promise<Sitemap[]> {
  const out = await call<{ sitemap?: Sitemap[] }>(`${API}/sites/${site(property)}/sitemaps`, property);
  return (out.sitemap ?? []).map((m) => ({
    path: m.path,
    lastSubmitted: m.lastSubmitted,
    lastDownloaded: m.lastDownloaded,
    isPending: m.isPending,
    isSitemapsIndex: m.isSitemapsIndex,
    warnings: m.warnings,
    errors: m.errors,
    contents: m.contents?.map((c) => ({ type: c.type, submitted: c.submitted })),
  }));
}
