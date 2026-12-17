import "server-only";
import { JWT, OAuth2Client } from "google-auth-library";
import { gscAccount, gscAccounts } from "@/lib/env";
import { gscErrorMessage, type ApiRow } from "./rows";

/**
 * Google Search Console, read-only and live: every report is fetched from the API when asked (no database).
 * Reads as your own Google accounts (OAuth refresh tokens, up to 5) or, as a fallback, a GCP service account; always
 * with the webmasters.readonly scope ONLY, then calls the REST API directly. Server-side only: secrets stay here.
 * Every call names the account (1-5) that can read the property, as found by project discovery.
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

/** A property and the account (1-5) that reads it. */
export type Prop = { account: number; property: string };

type Signer = { id: string; client: JWT | OAuth2Client; oauth: boolean; email: string | null };
const signers = new Map<number, Signer>();
const tokenName = (n: number) => (n === 1 ? "GOOGLE_OAUTH_REFRESH_TOKEN" : `GOOGLE_OAUTH_REFRESH_TOKEN_${n}`);

function signer(n: number): Signer {
  const a = gscAccount(n);
  if (!a) throw new GscError(n === 1 ? "Search Console isn't connected: sign in with Google (npm run google:auth, see the README)." : `Google account ${n} isn't connected (${tokenName(n)} is missing).`, 0);
  const id = a.mode === "oauth" ? `oauth|${a.clientId}|${a.refreshToken.slice(-12)}` : `sa|${a.email}`;
  let s = signers.get(n);
  if (s?.id !== id) {
    if (a.mode === "oauth") {
      const c = new OAuth2Client({ clientId: a.clientId, clientSecret: a.clientSecret });
      c.setCredentials({ refresh_token: a.refreshToken });
      s = { id, client: c, oauth: true, email: null };
    } else {
      s = { id, client: new JWT({ email: a.email, key: a.key, scopes: [GSC_SCOPE] }), oauth: false, email: a.email };
    }
    signers.set(n, s);
  }
  return s;
}

async function accessToken(n: number): Promise<{ token: string; s: Signer }> {
  const s = signer(n);
  try {
    const { token } = await s.client.getAccessToken();
    if (!token) throw new Error("no token");
    return { token, s };
  } catch {
    // The library's error can echo request details: keep it out of responses and logs.
    throw new GscError(
      s.oauth
        ? `Google rejected the saved sign-in for account ${n} (${tokenName(n)}): it was revoked or expired. Run npm run google:auth -- ${n} again and update the variable.`
        : "Couldn't sign in to Google with the service account. Check the GOOGLE_SERVICE_ACCOUNT_* values and that the key isn't revoked.",
      401,
    );
  }
}

async function call<T>(n: number, url: string, property: string, init: { method?: "GET" | "POST"; body?: unknown } = {}): Promise<T> {
  const { token, s } = await accessToken(n);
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
    throw new GscError(gscErrorMessage(res.status, apiMessage, property, s.email, s.oauth), res.status);
  }
  return (await res.json()) as T;
}

const site = (property: string) => encodeURIComponent(property);

export type GscSite = { siteUrl: string; permissionLevel: string; account: number };

/** Every property one account can read. */
export async function listSites(n: number): Promise<GscSite[]> {
  const out = await call<{ siteEntry?: Omit<GscSite, "account">[] }>(n, `${API}/sites`, "your properties");
  return (out.siteEntry ?? []).map((s) => ({ ...s, account: n })).sort((a, b) => a.siteUrl.localeCompare(b.siteUrl));
}

/** Every property across all connected accounts. An account that fails is reported, not fatal. */
export async function listAllSites(): Promise<{ sites: GscSite[]; problems: string[] }> {
  const problems: string[] = [];
  const lists = await Promise.all(
    gscAccounts().map((a) =>
      listSites(a.n).catch((e) => {
        problems.push(`Search Console (Google account ${a.n}): ${e instanceof GscError ? e.message : "couldn't list properties."}`);
        return [];
      }),
    ),
  );
  return { sites: lists.flat(), problems };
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
export async function searchAnalytics({ account, property }: Prop, body: SearchAnalyticsBody): Promise<ApiRow[]> {
  const full: SearchAnalyticsBody = { type: "web", dataState: "final", ...body };
  const key = `${account}|${property}|${JSON.stringify(full)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.rows;
  const out = await call<{ rows?: ApiRow[] }>(account, `${API}/sites/${site(property)}/searchAnalytics/query`, property, { method: "POST", body: full });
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
export async function inspectUrl({ account, property }: Prop, url: string): Promise<InspectionResult> {
  type Raw = {
    inspectionResult?: {
      inspectionResultLink?: string;
      indexStatusResult?: Record<string, unknown>;
      mobileUsabilityResult?: { verdict?: string };
      richResultsResult?: { verdict?: string };
    };
  };
  const out = await call<Raw>(account, INSPECT, property, { method: "POST", body: { inspectionUrl: url, siteUrl: property, languageCode: "en-US" } });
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

export async function listSitemaps({ account, property }: Prop): Promise<Sitemap[]> {
  const out = await call<{ sitemap?: Sitemap[] }>(account, `${API}/sites/${site(property)}/sitemaps`, property);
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
