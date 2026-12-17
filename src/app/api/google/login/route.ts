import { safeNext } from "@/lib/auth";
import { origin } from "@/lib/mcp/auth";
import { googleLoginEnabled } from "@/lib/google-connect";
import { startGoogle } from "@/lib/google-start";
import { clientIp, rateLimit } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";

/** "Continue with Google": anyone can start it, but only Gmails in OWNER_EMAILS get signed in (checked on return). */
export async function GET(req: Request) {
  const next = safeNext(new URL(req.url).searchParams.get("next"));
  if (!googleLoginEnabled()) return Response.redirect(`${origin(req)}/login?error=google_off&next=${encodeURIComponent(next)}`, 303);
  if (!rateLimit(`google-login:${clientIp(req)}`, 20, 60_000).ok) return new Response("Too many attempts. Try again in a minute.", { status: 429 });
  return startGoogle(req, { m: "login", n: 0, nx: next }, { consent: false });
}
