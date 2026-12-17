import { requestSignedIn } from "@/lib/auth";
import { origin, page } from "@/lib/mcp/auth";
import { accountNumber, googleClient } from "@/lib/google-connect";
import { startGoogle } from "@/lib/google-start";

export const dynamic = "force-dynamic";

/** Setup page, "Connect Google n": signed-in owner only. Always shows Google's consent so a refresh token comes back. */
export async function GET(req: Request) {
  if (!requestSignedIn(req)) return Response.redirect(`${origin(req)}/login?next=${encodeURIComponent("/analytics/admin")}`, 303);
  const n = accountNumber(new URL(req.url).searchParams.get("n"));
  if (!n) return page({ title: "Pick account 1 to 5", body: "<p>Use the Connect buttons on the Setup page.</p>" }, 400);
  if (!googleClient()) {
    return page({ title: "Google isn't set up yet", body: `<p>Add <strong>GOOGLE_OAUTH_CLIENT_ID</strong> and <strong>GOOGLE_OAUTH_CLIENT_SECRET</strong> (a Web application client) to the app's variables first.</p><p><a href="/analytics/admin">Back to Setup</a></p>` }, 400);
  }
  return startGoogle(req, { m: "connect", n }, { consent: true, hint: new URL(req.url).searchParams.get("hint") ?? undefined });
}
