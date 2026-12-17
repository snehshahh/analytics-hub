import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { posthogAccounts, posthogProblems } = await import("@/lib/env");

afterEach(() => vi.unstubAllEnvs());

const clear = () => {
  for (let n = 1; n <= 10; n++) {
    const s = n === 1 ? "" : `_${n}`;
    vi.stubEnv(`POSTHOG_PERSONAL_API_KEY${s}`, "");
    vi.stubEnv(`POSTHOG_HOST${s}`, "");
  }
};

describe("several PostHog keys", () => {
  it("reads numbered keys, each with its own or the shared host", () => {
    clear();
    vi.stubEnv("POSTHOG_PERSONAL_API_KEY", "phx_a");
    vi.stubEnv("POSTHOG_PERSONAL_API_KEY_2", "phx_b");
    vi.stubEnv("POSTHOG_PERSONAL_API_KEY_4", "phx_d");
    vi.stubEnv("POSTHOG_HOST_4", "https://eu.posthog.com/");
    expect(posthogAccounts()).toEqual([
      { n: 1, host: "https://us.posthog.com", key: "phx_a" },
      { n: 2, host: "https://us.posthog.com", key: "phx_b" },
      { n: 4, host: "https://eu.posthog.com", key: "phx_d" },
    ]);
    expect(posthogProblems()).toEqual([]);
  });

  it("never sends a key over plain http, and says which setting is wrong", () => {
    clear();
    vi.stubEnv("POSTHOG_PERSONAL_API_KEY_2", "phx_b");
    vi.stubEnv("POSTHOG_HOST_2", "http://evil.example");
    expect(posthogAccounts()).toEqual([]);
    expect(posthogProblems()).toEqual(["POSTHOG_HOST_2 must be an https URL like https://us.posthog.com or https://eu.posthog.com."]);
  });
});
