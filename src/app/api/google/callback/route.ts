import { requestSignedIn } from "@/lib/auth";
import { esc, open, origin, page } from "@/lib/mcp/auth";
import { CALLBACK_PATH, googleClient, STATE_COOKIE, tokenVarName, type GoogleState } from "@/lib/google-connect";
import { GSC_SCOPE } from "@/lib/gsc/client";
import { refreshProjects } from "@/lib/projects";
import { canSaveTokens, saveToken } from "@/lib/token-store";

export const dynamic = "force-dynamic";

const clearCookie = `${STATE_COOKIE}=; Path=/api/google; HttpOnly; SameSite=Lax; Max-Age=0`;
const back = `<p><a href="/analytics/admin">Back to Setup</a></p>`;

function fail(title: string, msg: string, status = 400) {
  const r = page({ title, body: `<p>${esc(msg)}</p>${back}` }, status);
  r.headers.append("set-cookie", clearCookie);
  return r;
}

/** Google sends you back here. Swaps the code for a read-only refresh token and shows it once, for Railway. */
export async function GET(req: Request) {
  if (!requestSignedIn(req)) return fail("Sign in first", "Open the app, sign in, then use Connect Google on the Setup page.", 401);
  const url = new URL(req.url);
  const raw = (req.headers.get("cookie") ?? "").split(/;\s*/).find((c) => c.startsWith(`${STATE_COOKIE}=`));
  const st = open<GoogleState>("google_state", raw ? decodeURIComponent(raw.slice(STATE_COOKIE.length + 1)) : null);
  if (!st || url.searchParams.get("state") !== st.s) return fail("Link expired", "That sign-in link expired or was already used. Start again from Setup.");
  const err = url.searchParams.get("error");
  if (err) return fail("Google didn't connect", err === "access_denied" ? "You cancelled, or this Gmail isn't a test user of the Google app." : `Google said: ${err}.`);
  const code = url.searchParams.get("code");
  const client = googleClient();
  if (!code || !client) return fail("Google didn't connect", "Missing code or client settings.");

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: client.id, client_secret: client.secret, redirect_uri: `${origin(req)}${CALLBACK_PATH}`, grant_type: "authorization_code", code_verifier: st.v }),
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  const t = (await res.json().catch(() => ({}))) as { refresh_token?: string; access_token?: string; scope?: string; error?: string };
  if (!res.ok || !t.access_token) return fail("Google didn't connect", `Token exchange failed (${t.error ?? res.status}). Check the redirect URI and client secret.`, 502);
  if (!String(t.scope ?? "").split(" ").includes(GSC_SCOPE)) return fail("Search Console not allowed", "Tick the Search Console box on Google's screen. Start again from Setup.");
  if (!t.refresh_token) return fail("No long-term token", "Google didn't return one. Remove the app at myaccount.google.com/permissions and connect again.");

  let sites = "";
  try {
    const s = await fetch("https://www.googleapis.com/webmasters/v3/sites", { headers: { authorization: `Bearer ${t.access_token}` }, cache: "no-store", signal: AbortSignal.timeout(20_000) });
    const list = ((await s.json()) as { siteEntry?: { siteUrl: string; permissionLevel: string }[] }).siteEntry ?? [];
    const own = list.filter((x) => x.permissionLevel !== "siteUnverifiedUser");
    sites = own.length
      ? `<p>This Gmail can read <strong>${own.length}</strong> Search Console propert${own.length === 1 ? "y" : "ies"}:</p><ul>${own.slice(0, 30).map((x) => `<li>${esc(x.siteUrl)}</li>`).join("")}</ul>`
      : `<p><strong>Note:</strong> this Gmail has no Search Console properties. Did you pick the right account?</p>`;
  } catch {}

  if (canSaveTokens()) {
    try {
      saveToken(st.n, t.refresh_token);
      refreshProjects();
      const r = page({ title: `Google ${st.n} connected`, body: `<p>Saved on the server (encrypted). Search Console works right away: no redeploy needed.</p>${sites}${back}` });
      r.headers.append("set-cookie", clearCookie);
      return r;
    } catch {
      // Disk not writable: fall through and show the token to add as a variable.
    }
  }

  const name = tokenVarName(st.n);
  const body = `
<p><strong>Tip:</strong> attach a Railway volume to this service and Connect will save tokens itself, with no redeploys.</p>
<p>Google account ${st.n} connected (read-only Search Console).</p>${sites}
<p>Add this to <strong>Railway &gt; Variables</strong>, then let it redeploy:</p>
<p><strong>Name</strong></p><textarea readonly rows="1" style="width:100%;font:13px monospace" onclick="this.select()">${esc(name)}</textarea>
<p style="margin-top:12px"><strong>Value</strong></p><textarea readonly rows="3" style="width:100%;font:13px monospace" onclick="this.select()">${esc(t.refresh_token)}</textarea>
<p style="margin-top:12px">Shown once. It only allows reading Search Console; revoke any time at myaccount.google.com/permissions.</p>${back}`;
  const r = page({ title: "Google connected", body });
  r.headers.append("set-cookie", clearCookie);
  return r;
}
