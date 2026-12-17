/**
 * A small fixed-window rate limiter kept in memory. On serverless each instance counts on its own, so this is a
 * speed bump against loops and runaway clients, not a hard quota. Pure apart from the clock, unit tested.
 */

type Window = { start: number; count: number };
const windows = new Map<string, Window>();

export type Limit = { ok: boolean; remaining: number; retryAfterSeconds: number };

export function rateLimit(key: string, max: number, windowMs: number, now = Date.now()): Limit {
  const w = windows.get(key);
  if (!w || now - w.start >= windowMs) {
    if (windows.size > 5000) windows.clear();
    windows.set(key, { start: now, count: 1 });
    return { ok: true, remaining: max - 1, retryAfterSeconds: 0 };
  }
  w.count++;
  if (w.count > max) return { ok: false, remaining: 0, retryAfterSeconds: Math.ceil((w.start + windowMs - now) / 1000) };
  return { ok: true, remaining: max - w.count, retryAfterSeconds: 0 };
}

/** The caller's IP as the hosting proxy (Railway, Vercel, ...) reports it. */
export function clientIp(req: Request): string {
  return req.headers.get("x-real-ip") || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

export function tooMany(l: Limit) {
  return Response.json({ error: "rate_limited", retry_after_seconds: l.retryAfterSeconds }, { status: 429, headers: { "Retry-After": String(l.retryAfterSeconds) } });
}
