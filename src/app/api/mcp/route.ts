import { bearerScopes, CORS, json, MCP_PATH, origin, preflight } from "@/lib/mcp/auth";
import { handleRpc, type RpcRequest } from "@/lib/mcp/rpc";
import { rateLimit, tooMany } from "@/lib/ratelimit";

/**
 * MCP server (Streamable HTTP, stateless, JSON responses). Add https://<site>/api/mcp to Claude, ChatGPT or Cursor as a
 * custom connector: the first request gets a 401 pointing at the OAuth sign-in (app/oauth). Read-only analytics tools only.
 */

export const maxDuration = 120;

function unauthorized(req: Request) {
  const metadata = `${origin(req)}/.well-known/oauth-protected-resource${MCP_PATH}`;
  return json({ error: "invalid_token", error_description: "Connect Analytics Hub to get a token." }, 401, {
    "WWW-Authenticate": `Bearer error="invalid_token", scope="analytics:read", resource_metadata="${metadata}"`,
  });
}

export async function POST(req: Request) {
  const scopes = bearerScopes(req);
  if (!scopes) return unauthorized(req);
  const limit = rateLimit(`mcp:${(req.headers.get("authorization") ?? "").slice(-16)}`, 120, 60_000);
  if (!limit.ok) return tooMany(limit);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
  }
  const batch = Array.isArray(body);
  const msgs = ((batch ? body : [body]) as RpcRequest[]).slice(0, 20);
  const site = origin(req);
  const replies = [];
  for (const msg of msgs) {
    const r = await handleRpc(msg, scopes, site);
    if (r) replies.push(r);
  }
  if (!replies.length) return new Response(null, { status: 202, headers: CORS });
  return json(batch ? replies : replies[0]);
}

export function GET() {
  return new Response("This MCP server only takes POST requests.", { status: 405, headers: { Allow: "POST", ...CORS } });
}

export function DELETE() {
  return new Response(null, { status: 405, headers: { Allow: "POST", ...CORS } });
}

export const OPTIONS = preflight;
