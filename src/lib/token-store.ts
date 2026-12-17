import "server-only";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { open, seal } from "@/lib/mcp/auth";

/**
 * Google refresh tokens saved by "Connect" on the Setup page, so connecting a Gmail needs no copy-paste or redeploy.
 * One small file, encrypted (AES-256-GCM, key from MCP_TOKEN_SECRET), on a persistent disk: on Railway attach a
 * Volume (its mount path comes in RAILWAY_VOLUME_MOUNT_PATH), or set DATA_DIR. Locally it's ./.data (gitignored).
 * Not a database: just { "1": token, "2": token }. Changing MCP_TOKEN_SECRET makes it unreadable: reconnect.
 */

const FILE = "google-tokens.sealed";
type Stored = { k: Record<string, string> };

export function dataDir(): string | null {
  const d = process.env.DATA_DIR?.trim() || process.env.RAILWAY_VOLUME_MOUNT_PATH?.trim();
  if (d) return d;
  return process.env.NODE_ENV === "production" ? null : ".data";
}

/** True when saved tokens survive a redeploy (a volume or DATA_DIR is set, or running locally). */
export const canSaveTokens = () => dataDir() !== null;

let cache: { at: number; tokens: Record<number, string> } | null = null;

export function savedTokens(): Record<number, string> {
  if (cache && Date.now() - cache.at < 30_000) return cache.tokens;
  const dir = dataDir();
  const tokens: Record<number, string> = {};
  if (dir) {
    try {
      const file = join(dir, FILE);
      if (existsSync(file)) {
        const body = open<Stored>("google_tokens", readFileSync(file, "utf8").trim());
        for (const [n, t] of Object.entries(body?.k ?? {})) if (typeof t === "string" && t) tokens[Number(n)] = t;
      }
    } catch {
      // Unreadable file: behave as if nothing is saved (reconnect fixes it).
    }
  }
  cache = { at: Date.now(), tokens };
  return tokens;
}

function write(tokens: Record<number, string>) {
  const dir = dataDir();
  if (!dir) throw new Error("No persistent disk: attach a Railway volume (or set DATA_DIR).");
  mkdirSync(dir, { recursive: true });
  const k = Object.fromEntries(Object.entries(tokens).map(([n, t]) => [String(n), t]));
  const tmp = join(dir, `${FILE}.tmp`);
  writeFileSync(tmp, seal("google_tokens", { k }), { mode: 0o600 });
  renameSync(tmp, join(dir, FILE));
  cache = { at: Date.now(), tokens: { ...tokens } };
}

export function saveToken(n: number, refreshToken: string) {
  cache = null;
  write({ ...savedTokens(), [n]: refreshToken });
}

/** Removes a saved token; returns it so the caller can revoke it at Google. */
export function removeToken(n: number): string | null {
  cache = null;
  const all = { ...savedTokens() };
  const t = all[n] ?? null;
  if (t) {
    delete all[n];
    write(all);
  }
  return t;
}
