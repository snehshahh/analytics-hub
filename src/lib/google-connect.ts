import "server-only";
import { GSC_SCOPE } from "@/lib/gsc/client";
import { MAX_GOOGLE_ACCOUNTS } from "@/lib/env";

/**
 * "Connect Google" on the Setup page: a web OAuth flow (Google Cloud client type "Web application") that gives back a
 * read-only Search Console refresh token for you to paste into Railway. Nothing is stored server-side (no database).
 */

export const CALLBACK_PATH = "/api/google/callback";
export const STATE_COOKIE = "ah_google";
export const STATE_TTL = 10 * 60;
export type GoogleState = { n: number; v: string; s: string };

export const googleClient = () => {
  const id = process.env.GOOGLE_OAUTH_CLIENT_ID?.trim();
  const secret = process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim();
  return id && secret ? { id, secret } : null;
};

export const tokenVarName = (n: number) => (n === 1 ? "GOOGLE_OAUTH_REFRESH_TOKEN" : `GOOGLE_OAUTH_REFRESH_TOKEN_${n}`);

export function accountNumber(v: string | null): number | null {
  const n = Number(v ?? "1");
  return Number.isInteger(n) && n >= 1 && n <= MAX_GOOGLE_ACCOUNTS ? n : null;
}

export function authUrl(o: { clientId: string; redirectUri: string; state: string; challenge: string }): string {
  return (
    "https://accounts.google.com/o/oauth2/v2/auth?" +
    new URLSearchParams({
      client_id: o.clientId,
      redirect_uri: o.redirectUri,
      response_type: "code",
      scope: GSC_SCOPE,
      access_type: "offline",
      prompt: "consent select_account",
      include_granted_scopes: "false",
      code_challenge: o.challenge,
      code_challenge_method: "S256",
      state: o.state,
    })
  );
}
