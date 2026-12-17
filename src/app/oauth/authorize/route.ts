import { isSignedIn } from "@/lib/auth";
import {
  backToClient, CODE_TTL, esc, FLOW_TTL, open, origin, page, parseScopes, seal,
  type Client, type CodeGrant, type Pending,
} from "@/lib/mcp/auth";

/**
 * Where an AI app sends you to connect Analytics Hub.
 * GET: check the app's request, sign in if needed (and come back), then ask Allow or Cancel.
 * POST: the answer. Allow sends the app an authorization code with the analytics:read scope.
 */

const invalid = (why: string) =>
  page({ title: "This link isn't valid", body: `<p>${esc(why)}</p><p>Start again from your AI app: remove the connector and add it again.</p>` }, 400);

export async function GET(req: Request) {
  const url = new URL(req.url);
  const q = url.searchParams;
  const clientId = q.get("client_id") || "";
  const client = open<Client>("client", clientId);
  if (!client) return invalid("The app that sent you here isn't registered.");
  const redirect = q.get("redirect_uri") || (client.r.length === 1 ? client.r[0] : "");
  if (!client.r.includes(redirect)) return invalid("The app that sent you here didn't register this return address.");
  const pending: Pending = { cid: clientId, r: redirect, s: q.get("state") || undefined, cc: q.get("code_challenge") || "", n: client.n, sc: parseScopes(q.get("scope")) };
  if (q.get("response_type") !== "code") {
    return backToClient(pending, { error: "unsupported_response_type", error_description: "Only response_type=code is supported." });
  }
  if (!pending.cc || q.get("code_challenge_method") !== "S256") {
    return backToClient(pending, { error: "invalid_request", error_description: "PKCE with S256 is required." });
  }

  if (!(await isSignedIn())) {
    const login = new URL("/login", origin(req));
    login.searchParams.set("next", `${url.pathname}${url.search}`);
    return new Response(null, { status: 303, headers: { Location: login.toString(), "cache-control": "no-store" } });
  }

  const app = esc(client.n || "Your AI app");
  const flow = seal("flow", pending, FLOW_TTL);
  return page({
    title: `Connect ${client.n || "your AI app"} to Analytics Hub?`,
    body:
      `<p>${app} is asking for <strong>${esc(pending.sc.join(", "))}</strong>. It will be able to:</p>` +
      "<ul>" +
      "<li>list your analytics projects</li>" +
      "<li>read Search Console numbers for your properties, and run URL Inspection and sitemap lookups for your properties</li>" +
      "<li>read predefined PostHog reports (users, sessions, top events and pages)</li>" +
      "</ul>" +
      "<p>It can't change anything in Search Console, PostHog or this app, and it can't run its own queries.</p>" +
      `<form method="post" action="/oauth/authorize">` +
      `<input type="hidden" name="flow" value="${esc(flow)}">` +
      `<button class="yes" name="decision" value="allow" autofocus>Allow</button>` +
      `<button class="no" name="decision" value="deny">Cancel</button>` +
      "</form>" +
      '<p style="font-size:13px;margin-top:16px">To disconnect every AI app, change MCP_TOKEN_SECRET.</p>',
  });
}

export async function POST(req: Request) {
  const from = req.headers.get("origin");
  if (from && from !== new URL(req.url).origin && from !== origin(req)) {
    return page({ title: "Can't connect", body: "<p>This request didn't come from Analytics Hub.</p>" }, 403);
  }
  const form = await req.formData().catch(() => null);
  const flow = open<Pending>("flow", String(form?.get("flow") ?? ""));
  if (!flow) return page({ title: "This sign-in expired", body: "<p>Go back to your AI app and connect again.</p>" }, 400);
  if (!(await isSignedIn())) return page({ title: "Signed out", body: "<p>Sign in, then connect again from your AI app.</p>" }, 403);
  if (form?.get("decision") !== "allow") {
    return backToClient(flow, { error: "access_denied", error_description: "The person cancelled." }, origin(req));
  }
  const code = seal("code", { cid: flow.cid, r: flow.r, cc: flow.cc, sc: flow.sc } satisfies CodeGrant, CODE_TTL);
  return backToClient(flow, { code }, origin(req));
}
