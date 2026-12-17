import { describe, expect, it } from "vitest";
import { rateLimit } from "@/lib/ratelimit";

describe("rate limit", () => {
  it("allows max requests per window, then blocks until it resets", () => {
    const t0 = 1_000_000;
    expect(rateLimit("k", 2, 1000, t0).ok).toBe(true);
    expect(rateLimit("k", 2, 1000, t0 + 1).ok).toBe(true);
    const blocked = rateLimit("k", 2, 1000, t0 + 2);
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(1);
    expect(rateLimit("k", 2, 1000, t0 + 1000).ok).toBe(true);
    expect(rateLimit("other", 2, 1000, t0 + 2).ok).toBe(true);
  });
});
