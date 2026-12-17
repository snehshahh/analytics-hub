import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const dir = mkdtempSync(join(tmpdir(), "ah-tokens-"));
vi.stubEnv("DATA_DIR", dir);
vi.stubEnv("MCP_TOKEN_SECRET", "x".repeat(40));

const { saveToken, savedTokens, removeToken, canSaveTokens } = await import("@/lib/token-store");
const { gscAccounts } = await import("@/lib/env");

describe("saved Google tokens", () => {
  it("saves encrypted, reads back, and wins over the variable", () => {
    expect(canSaveTokens()).toBe(true);
    saveToken(2, "refresh-two");
    expect(savedTokens()).toEqual({ 2: "refresh-two" });
    expect(readFileSync(join(dir, "google-tokens.sealed"), "utf8")).not.toContain("refresh-two");

    vi.stubEnv("GOOGLE_OAUTH_CLIENT_ID", "id");
    vi.stubEnv("GOOGLE_OAUTH_CLIENT_SECRET", "secret");
    vi.stubEnv("GOOGLE_OAUTH_REFRESH_TOKEN", "from-var");
    vi.stubEnv("GOOGLE_OAUTH_REFRESH_TOKEN_2", "older-var");
    const accounts = gscAccounts().flatMap((a) => (a.mode === "oauth" ? [[a.n, a.refreshToken, a.source]] : []));
    expect(accounts).toEqual([[1, "from-var", "variable"], [2, "refresh-two", "saved"]]);
  });

  it("removes a saved token and returns it for revoking", () => {
    expect(removeToken(2)).toBe("refresh-two");
    expect(savedTokens()).toEqual({});
    expect(removeToken(2)).toBeNull();
  });
});
