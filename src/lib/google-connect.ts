import "server-only";
import { GSC_SCOPE } from "@/lib/gsc/client";
import { gscAccounts, MAX_GOOGLE_ACCOUNTS } from "@/lib/env";
import { savedEmails } from "@/lib/token-store";

/**
 * Google sign-in for the app (client type "Web application"), two ways, one callback:
 *   - "login":   Continue with Google. Signs you in if the Gmail is in OWNER_EMAILS, and connects its Search Console.
 *   - "connect": Setup page, Connect Google n. Adds another Gmail's Search Console (you're already signed in).
 * Scopes: openid email (to know which Gmail it is) + webmasters.readonly. Nothing that can change anything.
 */

export const CALLBACK_PATH = "/api/google/callback";
export const STATE_COOKIE = "ah_google";
export const STATE_TTL = 10 * 60;
export type GoogleState = { m: "login" | "connect"; n: number; v: string; s: string; nx?: string };
export const SCOPES = ["openid", "email", GSC_SCOPE];

export const googleClient = () => {
  const id = process.env.GOOGLE_OAUTH_CLIENT_ID?.trim();
  const secret = process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim();
  return id && secret ? { id, secret } : null;
};

/** Gmails allowed to sign in with Google (OWNER_EMAILS, comma-separated). Empty = Google sign-in is off. */
export const ownerEmails = () =>
  (process.env.OWNER_EMAILS ?? "")
    .split(/[,\s]+/)
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.includes("@"));

export const googleLoginEnabled = () => googleClient() !== null && ownerEmails().length > 0;

export const tokenVarName = (n: number) => (n === 1 ? "GOOGLE_OAUTH_REFRESH_TOKEN" : `GOOGLE_OAUTH_REFRESH_TOKEN_${n}`);

export function accountNumber(v: string | null): number | null {
  const n = Number(v ?? "1");
  return Number.isInteger(n) && n >= 1 && n <= MAX_GOOGLE_ACCOUNTS ? n : null;
}

/** The slot a Gmail goes in: the one it already has, else the first free one. null when all 5 are taken. */
export function slotFor(email: string): number | null {
  const emails = savedEmails();
  for (const [n, e] of Object.entries(emails)) if (e === email) return Number(n);
  const used = new Set(gscAccounts().flatMap((a) => (a.mode === "oauth" ? [a.n] : [])));
  for (let n = 1; n <= MAX_GOOGLE_ACCOUNTS; n++) if (!used.has(n)) return n;
  return null;
}

/** The email in an ID token that came straight from Google's token endpoint over TLS (OIDC 3.1.3.7). */
export function idTokenEmail(idToken: string | undefined, clientId: string): string | null {
  try {
    const body = JSON.parse(Buffer.from(String(idToken).split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>;
    const issOk = body.iss === "https://accounts.google.com" || body.iss === "accounts.google.com";
    const audOk = body.aud === clientId;
    const fresh = typeof body.exp === "number" && body.exp * 1000 > Date.now();
    if (!issOk || !audOk || !fresh || body.email_verified !== true || typeof body.email !== "string") return null;
    return body.email.toLowerCase();
  } catch {
    return null;
  }
}

export function authUrl(o: { clientId: string; redirectUri: string; state: string; challenge: string; consent: boolean; hint?: string }): string {
  const p = new URLSearchParams({
    client_id: o.clientId,
    redirect_uri: o.redirectUri,
    response_type: "code",
    scope: SCOPES.join(" "),
    access_type: "offline",
    prompt: o.consent ? "consent select_account" : "select_account",
    code_challenge: o.challenge,
    code_challenge_method: "S256",
    state: o.state,
  });
  if (o.hint) p.set("login_hint", o.hint);
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}
