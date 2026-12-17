import { requestSignedIn, safeNext, sessionCookieHeader } from "@/lib/auth";
import { esc, open, origin, page } from "@/lib/mcp/auth";
import { CALLBACK_PATH, googleClient, idTokenEmail, ownerEmails, slotFor, STATE_COOKIE, tokenVarName, type GoogleState } from "@/lib/google-connect";
import { startGoogle } from "@/lib/google-start";
import { GSC_SCOPE } from "@/lib/gsc/client";
import { refreshProjects } from "@/lib/projects";
import { canSaveTokens, saveToken, savedEmails } from "@/lib/token-store";

export const dynamic = "force-dynamic";

const clearCookie = `${STATE_COOKIE}=; Path=/api/google; HttpOnly; SameSite=Lax; Max-Age=0`;

function fail(title: string, msg: string, status = 400, backTo = "/analytics/admin") {
  const r = page({ title, body: `<p>${esc(msg)}</p><p><a href="${esc(backTo)}">Back</a></p>` }, status);
  r.headers.append("set-cookie", clearCookie);
  return r;
}

type TokenResponse = { refresh_token?: string; access_token?: string; id_token?: string; scope?: string; error?: string };

async function sitesList(accessToken: string): Promise<string> {
  try {
    const s = await fetch("https://www.googleapis.com/webmasters/v3/sites", { headers: { authorization: `Bearer ${accessToken}` }, cache: "no-store", signal: AbortSignal.timeout(20_000) });
    const list = ((await s.json()) as { siteEntry?: { siteUrl: string; permissionLevel: string }[] }).siteEntry ?? [];
    const own = list.filter((x) => x.permissionLevel !== "siteUnverifiedUser");
    return own.length
      ? `<p>This Gmail can read <strong>${own.length}</strong> Search Console propert${own.length === 1 ? "y" : "ies"}:</p><ul>${own.slice(0, 30).map((x) => `<li>${esc(x.siteUrl)}</li>`).join("")}</ul>`
      : `<p><strong>Note:</strong> this Gmail has no Search Console properties. Did you pick the right account?</p>`;
  } catch {
    return "";
  }
}

/** Google sends you back here, for both Continue with Google (login) and Connect (Setup page). */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const raw = (req.headers.get("cookie") ?? "").split(/;\s*/).find((c) => c.startsWith(`${STATE_COOKIE}=`));
  const st = open<GoogleState>("google_state", raw ? decodeURIComponent(raw.slice(STATE_COOKIE.length + 1)) : null);
  if (!st || url.searchParams.get("state") !== st.s) return fail("Link expired", "That sign-in link expired or was already used. Try again.", 400, "/login");
  const login = st.m === "login";
  const home = login ? "/login" : "/analytics/admin";
  if (!login && !requestSignedIn(req)) return fail("Sign in first", "Sign in, then use Connect on the Setup page.", 401, "/login");

  const err = url.searchParams.get("error");
  if (err) return fail("Google didn't sign you in", err === "access_denied" ? "You cancelled, or this Gmail isn't a test user of the Google app yet." : `Google said: ${err}.`, 400, home);
  const code = url.searchParams.get("code");
  const client = googleClient();
  if (!code || !client) return fail("Google didn't sign you in", "Missing code or client settings.", 400, home);

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: client.id, client_secret: client.secret, redirect_uri: `${origin(req)}${CALLBACK_PATH}`, grant_type: "authorization_code", code_verifier: st.v }),
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  const t = (await res.json().catch(() => ({}))) as TokenResponse;
  if (!res.ok || !t.access_token) return fail("Google didn't sign you in", `Token exchange failed (${t.error ?? res.status}). Check the redirect URI and client secret.`, 502, home);

  const email = idTokenEmail(t.id_token, client.id);
  const gscGranted = String(t.scope ?? "").split(" ").includes(GSC_SCOPE);
  const secure = origin(req).startsWith("https:");

  if (login) {
    if (!email || !ownerEmails().includes(email)) {
      return fail("Not allowed", `${email ?? "This Google account"} can't sign in to this app. Only the Gmails in OWNER_EMAILS can.`, 403, "/login");
    }
    const headers = new Headers({ "cache-control": "no-store" });
    headers.append("set-cookie", clearCookie);
    headers.append("set-cookie", sessionCookieHeader(secure));
    let to = safeNext(st.nx);
    if (gscGranted && canSaveTokens()) {
      const slot = slotFor(email);
      if (t.refresh_token && slot) {
        try {
          saveToken(slot, t.refresh_token, email);
          refreshProjects();
        } catch {}
      } else if (slot && !Object.values(savedEmails()).includes(email)) {
        // Google only returns a long-lived token on the consent screen: ask once, then you're set for good.
        const consent = startGoogle(req, { m: "connect", n: slot }, { consent: true, hint: email });
        consent.headers.append("set-cookie", sessionCookieHeader(secure));
        return consent;
      }
    } else if (!gscGranted) {
      to = "/analytics/admin";
    }
    headers.set("location", `${origin(req)}${to}`);
    return new Response(null, { status: 303, headers });
  }

  // Connect (Setup page, already signed in)
  if (!gscGranted) return fail("Search Console not allowed", "Tick the Search Console box on Google's screen. Start again from Setup.");
  if (!t.refresh_token) return fail("No long-term token", "Google didn't return one. Remove the app at myaccount.google.com/permissions and connect again.");
  const sites = await sitesList(t.access_token);

  if (canSaveTokens()) {
    try {
      saveToken(st.n, t.refresh_token, email);
      refreshProjects();
      const r = page({ title: `Google ${st.n} connected`, body: `<p>${email ? `<strong>${esc(email)}</strong> is` : "It's"} saved on the server (encrypted). Search Console works right away: no redeploy needed.</p>${sites}<p><a href="/analytics/admin">Back to Setup</a></p>` });
      r.headers.append("set-cookie", clearCookie);
      return r;
    } catch {
      // Disk not writable: fall through and show the token to add as a variable.
    }
  }

  const name = tokenVarName(st.n);
  const body = `
<p><strong>Tip:</strong> attach a Railway volume (mount path /data) and Connect will save sign-ins itself, with no redeploys.</p>
<p>Google account ${st.n}${email ? ` (${esc(email)})` : ""} connected (read-only Search Console).</p>${sites}
<p>Add this to <strong>Railway &gt; Variables</strong>, then let it redeploy:</p>
<p><strong>Name</strong></p><textarea readonly rows="1" style="width:100%;font:13px monospace" onclick="this.select()">${esc(name)}</textarea>
<p style="margin-top:12px"><strong>Value</strong></p><textarea readonly rows="3" style="width:100%;font:13px monospace" onclick="this.select()">${esc(t.refresh_token)}</textarea>
<p style="margin-top:12px">Shown once. It only allows reading Search Console; revoke any time at myaccount.google.com/permissions.</p><p><a href="/analytics/admin">Back to Setup</a></p>`;
  const r = page({ title: "Google connected", body });
  r.headers.append("set-cookie", clearCookie);
  return r;
}
