import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

/**
 * One person: you. Sign in with ADMIN_PASSWORD; the session is an HMAC-signed cookie (same scheme as Swar).
 * Changing ADMIN_PASSWORD (or SESSION_SECRET) signs every session out.
 */

const COOKIE = "ah_session";
const MAX_AGE = 60 * 60 * 24 * 30;

function secret(): string | null {
  return process.env.SESSION_SECRET || process.env.ADMIN_PASSWORD || null;
}

export function same(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const sign = (key: string, payload: string) => createHmac("sha256", key).update(`analytics-hub-session-v1:${payload}`).digest("hex");

function encode(): string {
  const key = secret();
  if (!key) throw new Error("Set ADMIN_PASSWORD first.");
  const payload = Buffer.from(JSON.stringify({ u: "owner", iat: Math.floor(Date.now() / 1000) })).toString("base64url");
  return `${payload}.${sign(key, payload)}`;
}

function valid(value: string | undefined): boolean {
  const key = secret();
  if (!key || !value) return false;
  const [payload, sig] = value.split(".");
  if (!payload || !sig || !same(sig, sign(key, payload))) return false;
  try {
    const body = JSON.parse(Buffer.from(payload, "base64url").toString()) as { u?: string; iat?: number };
    return body.u === "owner" && typeof body.iat === "number" && Date.now() / 1000 - body.iat < MAX_AGE;
  } catch {
    return false;
  }
}

export async function isSignedIn(): Promise<boolean> {
  return valid((await cookies()).get(COOKIE)?.value);
}

/** Top of every page and server action. */
export async function requireAuth(next?: string): Promise<void> {
  if (!(await isSignedIn())) redirect(next ? `/login?next=${encodeURIComponent(next)}` : "/login");
}

/** For route handlers: true if the request carries a valid session cookie. */
export function requestSignedIn(req: Request): boolean {
  const raw = req.headers.get("cookie") ?? "";
  const m = raw.split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`));
  return valid(m ? decodeURIComponent(m.slice(COOKIE.length + 1)) : undefined);
}

/** Set-Cookie value for a fresh session, for route handlers that build their own Response. */
export function sessionCookieHeader(secure: boolean): string {
  return `${COOKIE}=${encodeURIComponent(encode())}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${secure ? "; Secure" : ""}`;
}

export async function startSession() {
  (await cookies()).set(COOKIE, encode(), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: MAX_AGE,
  });
}

export async function signOut() {
  (await cookies()).delete(COOKIE);
}

export async function checkPassword(password: string): Promise<boolean> {
  const pw = process.env.ADMIN_PASSWORD;
  if (!pw || !same(password, pw)) {
    await new Promise((r) => setTimeout(r, 800)); // slow down guessing
    return false;
  }
  return true;
}

/** Only same-site paths, so ?next= can't send you to another site after signing in. */
export function safeNext(v: unknown): string {
  if (typeof v !== "string" || !v.startsWith("/") || v.startsWith("//") || v.startsWith("/\\")) return "/analytics";
  return v;
}
