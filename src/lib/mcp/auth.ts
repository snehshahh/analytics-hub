import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { same } from "@/lib/auth";

/**
 * Sign-in for the MCP server (OAuth 2.1 with dynamic client registration and PKCE, as the MCP spec asks), using
 * the same stateless scheme as Swar: client registrations, codes and tokens are sealed with AES-256-GCM and
 * handed to the AI app, so nothing is stored. Every token carries its scopes; the only scope is analytics:read.
 *
 * To disconnect every AI app at once, change MCP_TOKEN_SECRET (or ADMIN_PASSWORD when that's what derives the key).
 * Optional: MCP_API_KEY (32+ characters) is also accepted as a Bearer token with analytics:read, for clients
 * that send a fixed header (Claude Code, curl).
 */

export const SCOPES = ["analytics:read"] as const;
export type Scope = (typeof SCOPES)[number];

export const ACCESS_TTL = 60 * 60;
export const CODE_TTL = 5 * 60;
export const FLOW_TTL = 30 * 60;
export const MCP_PATH = "/api/mcp";

export type Client = { r: string[]; n?: string };
export type Pending = { cid: string; r: string; s?: string; cc: string; n?: string; sc: Scope[] };
export type Grant = { cid: string; sc: Scope[] };
export type CodeGrant = Grant & { r: string; cc: string };

let cachedKey: Buffer | null = null;
function key(): Buffer {
  if (cachedKey) return cachedKey;
  const own = process.env.MCP_TOKEN_SECRET;
  const fallback = process.env.SESSION_SECRET || process.env.ADMIN_PASSWORD;
  if (own && own.length >= 32) cachedKey = createHash("sha256").update(own).digest();
  else if (fallback) cachedKey = createHash("sha256").update(`analytics-hub-mcp-v1:${fallback}`).digest();
  else throw new Error("Set MCP_TOKEN_SECRET (32+ random characters) or ADMIN_PASSWORD first.");
  return cachedKey;
}

export function seal(t: string, payload: object, ttlSeconds?: number): string {
  const body: Record<string, unknown> = { ...payload, t };
  if (ttlSeconds) body.exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(body), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url");
}

export function open<T>(t: string, sealed: string | null | undefined): T | null {
  if (!sealed || typeof sealed !== "string" || sealed.length > 4000) return null;
  try {
    const raw = Buffer.from(sealed, "base64url");
    if (raw.length < 29) return null;
    const decipher = createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    const body = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8"));
    if (body.t !== t) return null;
    if (body.exp && body.exp < Math.floor(Date.now() / 1000)) return null;
    return body as T;
  } catch {
    return null;
  }
}

/** Scopes from an OAuth `scope` parameter. Empty or unknown-only means every scope this server has. */
export function parseScopes(v: string | null | undefined): Scope[] {
  const asked = (v ?? "").split(/\s+/).filter((s): s is Scope => (SCOPES as readonly string[]).includes(s));
  return asked.length ? [...new Set(asked)] : [...SCOPES];
}

const cleanScopes = (v: unknown): Scope[] => (Array.isArray(v) ? v.filter((s): s is Scope => (SCOPES as readonly string[]).includes(s)) : []);

/** The scopes a request's Bearer token grants, or null if it isn't a valid token. */
export function bearerScopes(req: Request): Scope[] | null {
  const m = (req.headers.get("authorization") ?? "").match(/^Bearer\s+(\S+)$/i);
  if (!m) return null;
  const staticKey = process.env.MCP_API_KEY;
  if (staticKey && staticKey.length >= 32 && same(m[1], staticKey)) return ["analytics:read"];
  const g = open<Grant>("access", m[1]);
  if (!g) return null;
  const sc = cleanScopes(g.sc);
  return sc.length ? sc : null;
}

export const tokenScopes = (g: Grant) => cleanScopes(g.sc);

// ---------- HTTP helpers ----------

export function origin(req: Request): string {
  const env = process.env.PUBLIC_URL;
  if (env) return env.replace(/\/$/, "");
  const url = new URL(req.url);
  const proto = req.headers.get("x-forwarded-proto") || url.protocol.replace(":", "");
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || url.host;
  return `${proto}://${host}`;
}

export const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id, Mcp-Protocol-Version",
  "Access-Control-Max-Age": "86400",
};

export const preflight = () => new Response(null, { status: 204, headers: CORS });

export function json(data: unknown, status = 200, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...CORS, ...extra },
  });
}

export const oauthError = (error: string, description: string, status = 400) => json({ error, error_description: description }, status);

export function pkceMatches(verifier: string, challenge: string): boolean {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  return createHash("sha256").update(verifier).digest("base64url") === challenge;
}

export function allowedRedirect(uri: string): boolean {
  try {
    const u = new URL(uri);
    if (u.hash) return false;
    if (u.protocol === "https:") return true;
    return u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  } catch {
    return false;
  }
}

export function backToClient(p: Pick<Pending, "r" | "s">, params: Record<string, string>, iss?: string) {
  const url = new URL(p.r);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  if (p.s) url.searchParams.set("state", p.s);
  if (iss) url.searchParams.set("iss", iss);
  return new Response(null, { status: 303, headers: { Location: url.toString(), "cache-control": "no-store" } });
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function page(o: { title: string; body: string }, status = 200) {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(o.title)} · Analytics Hub</title>
<style>
  :root { --bg:#f6f7f9; --card:#fff; --text:#0f172a; --muted:#64748b; --line:#e2e8f0; --accent:#0f172a; }
  @media (prefers-color-scheme: dark) { :root { --bg:#0b1020; --card:#111827; --text:#e5e7eb; --muted:#9ca3af; --line:#1f2937; --accent:#e5e7eb; } }
  * { box-sizing: border-box; }
  body { margin:0; min-height:100vh; display:grid; place-items:center; padding:24px 16px; background:var(--bg); color:var(--text); font:16px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  main { width:100%; max-width:440px; background:var(--card); border:1px solid var(--line); border-radius:16px; padding:28px; }
  h1 { font-size:21px; line-height:1.25; margin:0 0 12px; }
  p, li { color:var(--muted); } p { margin:0 0 12px; } ul { margin:0 0 12px; padding-left:20px; } strong { color:var(--text); }
  form { margin:20px 0 0; display:grid; gap:10px; }
  button { font:inherit; font-weight:600; padding:11px 16px; border-radius:10px; border:1px solid var(--line); cursor:pointer; }
  button.yes { background:var(--accent); color:var(--card); } button.no { background:transparent; color:var(--text); }
</style></head>
<body><main><h1>${esc(o.title)}</h1>${o.body}</main></body></html>`;
  return new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY" } });
}
