import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { origin, seal } from "@/lib/mcp/auth";
import { authUrl, CALLBACK_PATH, googleClient, STATE_COOKIE, STATE_TTL, type GoogleState } from "@/lib/google-connect";

/** Redirect to Google with PKCE and a sealed, short-lived state cookie. */
export function startGoogle(req: Request, st: Omit<GoogleState, "v" | "s">, o: { consent: boolean; hint?: string }): Response {
  const client = googleClient()!;
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(16).toString("hex");
  const redirectUri = `${origin(req)}${CALLBACK_PATH}`;
  const cookie = seal("google_state", { ...st, v: verifier, s: state }, STATE_TTL);
  const to = authUrl({ clientId: client.id, redirectUri, state, challenge: createHash("sha256").update(verifier).digest("base64url"), ...o });
  return new Response(null, {
    status: 303,
    headers: {
      location: to,
      "cache-control": "no-store",
      "set-cookie": `${STATE_COOKIE}=${cookie}; Path=/api/google; HttpOnly; SameSite=Lax; Max-Age=${STATE_TTL}${redirectUri.startsWith("https:") ? "; Secure" : ""}`,
    },
  });
}
