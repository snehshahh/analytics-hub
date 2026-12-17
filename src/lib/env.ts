import "server-only";
import { savedTokens } from "./token-store";

/**
 * Which integrations are configured. Reports only whether a variable is set: never a value.
 * Every secret is read on the server only; nothing here is ever sent to the browser except these booleans and names.
 */

export type ServiceAccount = { email: string; key: string };

/** The GCP service account: GOOGLE_SERVICE_ACCOUNT_JSON_BASE64, or GOOGLE_SERVICE_ACCOUNT_EMAIL + _PRIVATE_KEY. */
export function serviceAccount(): ServiceAccount | null {
  const e = process.env;
  if (e.GOOGLE_SERVICE_ACCOUNT_JSON_BASE64) {
    try {
      const json = JSON.parse(Buffer.from(e.GOOGLE_SERVICE_ACCOUNT_JSON_BASE64, "base64").toString("utf8"));
      if (typeof json.client_email === "string" && typeof json.private_key === "string") {
        return { email: json.client_email, key: json.private_key };
      }
    } catch {
      // fall through: reported as not configured
    }
    return null;
  }
  if (e.GOOGLE_SERVICE_ACCOUNT_EMAIL && e.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY) {
    // Env vars often hold the PEM with literal "\n": turn those back into newlines.
    return { email: e.GOOGLE_SERVICE_ACCOUNT_EMAIL, key: e.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY.replace(/\\n/g, "\n") };
  }
  return null;
}

export const MAX_GOOGLE_ACCOUNTS = 5;

/**
 * A Google account Search Console is read as. "oauth": your own Gmail, signed in once with `npm run google:auth`
 * (GOOGLE_OAUTH_CLIENT_ID + _SECRET, and one refresh token per account: GOOGLE_OAUTH_REFRESH_TOKEN, _2 ... _5).
 * "service_account": the fallback when no Gmail is connected. Every token is read-only (webmasters.readonly).
 */
export type GscAccount =
  | { n: number; mode: "oauth"; clientId: string; clientSecret: string; refreshToken: string; source: "saved" | "variable" }
  | { n: number; mode: "service_account"; email: string; key: string };

const tokenVar = (n: number) => (n === 1 ? "GOOGLE_OAUTH_REFRESH_TOKEN" : `GOOGLE_OAUTH_REFRESH_TOKEN_${n}`);

export function gscAccounts(): GscAccount[] {
  const e = process.env;
  const clientId = e.GOOGLE_OAUTH_CLIENT_ID?.trim();
  const clientSecret = e.GOOGLE_OAUTH_CLIENT_SECRET?.trim();
  const out: GscAccount[] = [];
  if (clientId && clientSecret) {
    // Tokens saved by "Connect" on the Setup page win over the variables (they're the newer sign-in).
    const saved = savedTokens();
    for (let n = 1; n <= MAX_GOOGLE_ACCOUNTS; n++) {
      if (saved[n]) out.push({ n, mode: "oauth", clientId, clientSecret, refreshToken: saved[n], source: "saved" });
      else {
        const refreshToken = e[tokenVar(n)]?.trim();
        if (refreshToken) out.push({ n, mode: "oauth", clientId, clientSecret, refreshToken, source: "variable" });
      }
    }
  }
  if (!out.length) {
    const sa = serviceAccount();
    if (sa) out.push({ n: 1, mode: "service_account", ...sa });
  }
  return out;
}

export const gscAccount = (n: number) => gscAccounts().find((a) => a.n === n) ?? null;
export const gscConnected = () => gscAccounts().length > 0;

export type PosthogAccount = { n: number; host: string; key: string };

export const MAX_POSTHOG_KEYS = 10;
const DEFAULT_HOST = "https://us.posthog.com";
// Only PostHog Cloud (or a self-hosted https host): a personal key is never sent over plain http.
const HOST = /^https:\/\/[a-z0-9.-]+(:\d+)?$/i;

const suffix = (n: number) => (n === 1 ? "" : `_${n}`);
const hostFor = (n: number) => (process.env[`POSTHOG_HOST${suffix(n)}`] || process.env.POSTHOG_HOST || DEFAULT_HOST).trim().replace(/\/+$/, "");

/**
 * Every PostHog personal API key you've set, one per PostHog login:
 *   POSTHOG_PERSONAL_API_KEY   (+ optional POSTHOG_HOST)
 *   POSTHOG_PERSONAL_API_KEY_2 (+ optional POSTHOG_HOST_2; defaults to POSTHOG_HOST, then US Cloud)
 *   ... up to _10. Gaps are fine. Keys with a non-https host are skipped (see posthogProblems).
 */
export function posthogAccounts(): PosthogAccount[] {
  const out: PosthogAccount[] = [];
  for (let n = 1; n <= MAX_POSTHOG_KEYS; n++) {
    const key = process.env[`POSTHOG_PERSONAL_API_KEY${suffix(n)}`]?.trim();
    const host = hostFor(n);
    if (key && HOST.test(host)) out.push({ n, host, key });
  }
  return out;
}

export const posthogAccount = (n: number) => posthogAccounts().find((a) => a.n === n) ?? null;

/** Names of PostHog settings that are set but unusable. Never values. */
export function posthogProblems(): string[] {
  const out: string[] = [];
  for (let n = 1; n <= MAX_POSTHOG_KEYS; n++) {
    if (process.env[`POSTHOG_PERSONAL_API_KEY${suffix(n)}`]?.trim() && !HOST.test(hostFor(n))) {
      out.push(`POSTHOG_HOST${suffix(n)} must be an https URL like https://us.posthog.com or https://eu.posthog.com.`);
    }
  }
  return out;
}

export type EnvStatus = {
  auth: boolean;
  gsc: boolean;
  gscMode: "oauth" | "service_account" | null;
  /** How many Gmail accounts are connected (0 when using a service account or nothing). */
  gscGoogleAccounts: number;
  /** GOOGLE_OAUTH_CLIENT_ID and _SECRET are set but no account has signed in yet: run npm run google:auth. */
  gscNeedsSignIn: boolean;
  gscBadJson: boolean;
  posthog: boolean;
  posthogKeys: number;
  posthogProblems: string[];
  serviceAccountEmail: string | null;
};

export function envStatus(): EnvStatus {
  const e = process.env;
  const sa = serviceAccount();
  return {
    auth: Boolean(e.ADMIN_PASSWORD),
    gsc: gscConnected(),
    gscMode: gscAccounts()[0]?.mode ?? null,
    gscGoogleAccounts: gscAccounts().filter((a) => a.mode === "oauth").length,
    gscNeedsSignIn: Boolean(e.GOOGLE_OAUTH_CLIENT_ID && e.GOOGLE_OAUTH_CLIENT_SECRET) && !gscAccounts().some((a) => a.mode === "oauth"),
    gscBadJson: Boolean(e.GOOGLE_SERVICE_ACCOUNT_JSON_BASE64) && !sa,
    posthog: posthogAccounts().length > 0,
    posthogKeys: posthogAccounts().length,
    posthogProblems: posthogProblems(),
    // The service account's email isn't a secret: you need it to grant access in Search Console.
    serviceAccountEmail: gscAccounts()[0]?.mode === "service_account" ? (sa?.email ?? null) : null,
  };
}
