import { ACCESS_TTL, json, oauthError, open, pkceMatches, preflight, seal, tokenScopes, type CodeGrant, type Grant } from "@/lib/mcp/auth";
import { clientIp, rateLimit, tooMany } from "@/lib/ratelimit";

/** Token endpoint: swaps an authorization code or a refresh token for an access token. Scopes carry over unchanged. */
export async function POST(req: Request) {
  const limit = rateLimit(`token:${clientIp(req)}`, 30, 60_000);
  if (!limit.ok) return tooMany(limit);
  const type = req.headers.get("content-type") || "";
  let params: URLSearchParams;
  if (type.includes("application/json")) {
    const body = await req.json().catch(() => ({}));
    params = new URLSearchParams(Object.entries(body ?? {}).map(([k, v]) => [k, String(v)]));
  } else {
    params = new URLSearchParams(await req.text());
  }
  const clientId = params.get("client_id");

  if (params.get("grant_type") === "authorization_code") {
    const code = open<CodeGrant>("code", params.get("code"));
    if (!code) return oauthError("invalid_grant", "The authorization code is invalid or expired.");
    if (clientId && clientId !== code.cid) return oauthError("invalid_grant", "The code was issued to another client.");
    if (params.has("redirect_uri") && params.get("redirect_uri") !== code.r) return oauthError("invalid_grant", "redirect_uri doesn't match.");
    if (!pkceMatches(params.get("code_verifier") || "", code.cc)) return oauthError("invalid_grant", "PKCE verification failed.");
    return tokens(code);
  }

  if (params.get("grant_type") === "refresh_token") {
    const grant = open<Grant>("refresh", params.get("refresh_token"));
    if (!grant) return oauthError("invalid_grant", "The refresh token is invalid.");
    if (clientId && clientId !== grant.cid) return oauthError("invalid_grant", "The refresh token was issued to another client.");
    return tokens(grant);
  }

  return oauthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
}

function tokens(g: Grant) {
  const sc = tokenScopes(g);
  if (!sc.length) return oauthError("invalid_scope", "No scopes were granted.");
  const grant: Grant = { cid: g.cid, sc };
  return json({
    access_token: seal("access", grant, ACCESS_TTL),
    token_type: "Bearer",
    expires_in: ACCESS_TTL,
    refresh_token: seal("refresh", grant),
    scope: sc.join(" "),
  });
}

export const OPTIONS = preflight;
