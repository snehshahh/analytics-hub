import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "ah-login-")));
vi.stubEnv("MCP_TOKEN_SECRET", "y".repeat(40));
vi.stubEnv("GOOGLE_OAUTH_CLIENT_ID", "cid");
vi.stubEnv("GOOGLE_OAUTH_CLIENT_SECRET", "secret");
for (let n = 1; n <= 5; n++) vi.stubEnv(n === 1 ? "GOOGLE_OAUTH_REFRESH_TOKEN" : `GOOGLE_OAUTH_REFRESH_TOKEN_${n}`, "");

const { idTokenEmail, ownerEmails, slotFor, googleLoginEnabled } = await import("@/lib/google-connect");
const { saveToken, savedEmails } = await import("@/lib/token-store");

const jwt = (body: object) => `x.${Buffer.from(JSON.stringify(body)).toString("base64url")}.sig`;
const ok = { iss: "https://accounts.google.com", aud: "cid", exp: Date.now() / 1000 + 600, email: "Me@Gmail.com", email_verified: true };

describe("Continue with Google", () => {
  it("is off until OWNER_EMAILS is set, and reads it case-insensitively", () => {
    vi.stubEnv("OWNER_EMAILS", "");
    expect(googleLoginEnabled()).toBe(false);
    vi.stubEnv("OWNER_EMAILS", " Me@Gmail.com, other@gmail.com ");
    expect(ownerEmails()).toEqual(["me@gmail.com", "other@gmail.com"]);
    expect(googleLoginEnabled()).toBe(true);
  });

  it("only trusts a verified email, for this client, from Google, not expired", () => {
    expect(idTokenEmail(jwt(ok), "cid")).toBe("me@gmail.com");
    expect(idTokenEmail(jwt({ ...ok, aud: "someone-else" }), "cid")).toBeNull();
    expect(idTokenEmail(jwt({ ...ok, iss: "https://evil.example" }), "cid")).toBeNull();
    expect(idTokenEmail(jwt({ ...ok, email_verified: false }), "cid")).toBeNull();
    expect(idTokenEmail(jwt({ ...ok, exp: 1 }), "cid")).toBeNull();
    expect(idTokenEmail("garbage", "cid")).toBeNull();
    expect(idTokenEmail(undefined, "cid")).toBeNull();
  });

  it("keeps a Gmail in its own slot and fills free slots in order", () => {
    expect(slotFor("a@gmail.com")).toBe(1);
    saveToken(1, "t-a", "a@gmail.com");
    expect(slotFor("a@gmail.com")).toBe(1);
    expect(slotFor("b@gmail.com")).toBe(2);
    saveToken(2, "t-b", "b@gmail.com");
    saveToken(3, "t-a2", "a@gmail.com"); // same Gmail reconnected elsewhere: old slot is dropped
    expect(savedEmails()).toEqual({ 2: "b@gmail.com", 3: "a@gmail.com" });
  });
});
