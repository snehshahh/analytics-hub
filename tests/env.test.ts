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

describe("Google accounts for Search Console", async () => {
  const { gscAccounts } = await import("@/lib/env");
  const clearGoogle = () => {
    for (const k of ["GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET", "GOOGLE_SERVICE_ACCOUNT_JSON_BASE64", "GOOGLE_SERVICE_ACCOUNT_EMAIL", "GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY"]) vi.stubEnv(k, "");
    for (let n = 1; n <= 5; n++) vi.stubEnv(n === 1 ? "GOOGLE_OAUTH_REFRESH_TOKEN" : `GOOGLE_OAUTH_REFRESH_TOKEN_${n}`, "");
  };
  it("reads up to 5 signed-in Gmail accounts, keeping their numbers", () => {
    clearGoogle();
    vi.stubEnv("GOOGLE_OAUTH_CLIENT_ID", "id");
    vi.stubEnv("GOOGLE_OAUTH_CLIENT_SECRET", "secret");
    vi.stubEnv("GOOGLE_OAUTH_REFRESH_TOKEN", "t1");
    vi.stubEnv("GOOGLE_OAUTH_REFRESH_TOKEN_3", "t3");
    vi.stubEnv("GOOGLE_OAUTH_REFRESH_TOKEN_6", "ignored");
    expect(gscAccounts().map((a) => [a.n, a.mode])).toEqual([[1, "oauth"], [3, "oauth"]]);
  });
  it("needs the client id and secret, and has nothing without them", () => {
    clearGoogle();
    vi.stubEnv("GOOGLE_OAUTH_REFRESH_TOKEN", "t1");
    expect(gscAccounts()).toEqual([]);
  });
});
