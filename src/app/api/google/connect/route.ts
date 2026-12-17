import { createHash, randomBytes } from "node:crypto";
import { requestSignedIn } from "@/lib/auth";
import { origin, page, seal } from "@/lib/mcp/auth";
import { accountNumber, authUrl, CALLBACK_PATH, googleClient, STATE_COOKIE, STATE_TTL } from "@/lib/google-connect";

export const dynamic = "force-dynamic";

/** Start "Connect Google account n": signed-in owner only. Sends you to Google's consent screen (read-only GSC). */
export async function GET(req: Request) {
  if (!requestSignedIn(req)) return Response.redirect(`${origin(req)}/login?next=${encodeURIComponent("/analytics/admin")}`, 303);
  const n = accountNumber(new URL(req.url).searchParams.get("n"));
  if (!n) return page({ title: "Pick account 1 to 5", body: "<p>Use the Connect buttons on the Setup page.</p>" }, 400);
  const client = googleClient();
  if (!client) {
    return page({ title: "Google isn't set up yet", body: `<p>Add <strong>GOOGLE_OAUTH_CLIENT_ID</strong> and <strong>GOOGLE_OAUTH_CLIENT_SECRET</strong> (a Web application client) to the app's variables first.</p><p><a href="/analytics/admin">Back to Setup</a></p>` }, 400);
  }
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(16).toString("hex");
  const redirectUri = `${origin(req)}${CALLBACK_PATH}`;
  const cookie = seal("google_state", { n, v: verifier, s: state }, STATE_TTL);
  const to = authUrl({ clientId: client.id, redirectUri, state, challenge: createHash("sha256").update(verifier).digest("base64url") });
  return new Response(null, {
    status: 303,
    headers: {
      location: to,
      "cache-control": "no-store",
      "set-cookie": `${STATE_COOKIE}=${cookie}; Path=/api/google; HttpOnly; SameSite=Lax; Max-Age=${STATE_TTL}${redirectUri.startsWith("https:") ? "; Secure" : ""}`,
    },
  });
}

