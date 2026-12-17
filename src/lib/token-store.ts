import "server-only";
import { accessSync, constants, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { open, seal } from "@/lib/mcp/auth";

/**
 * Google refresh tokens saved by "Connect" on the Setup page, so connecting a Gmail needs no copy-paste or redeploy.
 * One small file, encrypted (AES-256-GCM, key from MCP_TOKEN_SECRET), on a persistent disk: on Railway attach a
 * Volume (its mount path comes in RAILWAY_VOLUME_MOUNT_PATH), or set DATA_DIR. Locally it's ./.data (gitignored).
 * Not a database: just { "1": token, "2": token }. Changing MCP_TOKEN_SECRET makes it unreadable: reconnect.
 */

const FILE = "google-tokens.sealed";
type Stored = { k: Record<string, string>; e?: Record<string, string> };

/** Where the volume is usually mounted. Used when it exists and is writable, even if no variable says so. */
const DEFAULT_MOUNT = "/data";

function writableDir(d: string): boolean {
  try {
    if (!statSync(d).isDirectory()) return false;
    accessSync(d, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export function dataDir(): string | null {
  const d = process.env.DATA_DIR?.trim() || process.env.RAILWAY_VOLUME_MOUNT_PATH?.trim();
  if (d) return d;
  if (writableDir(DEFAULT_MOUNT)) return DEFAULT_MOUNT;
  return process.env.NODE_ENV === "production" ? null : ".data";
}

/** True when saved tokens survive a redeploy (a volume or DATA_DIR is set, or running locally). */
export const canSaveTokens = () => dataDir() !== null;

type State = { tokens: Record<number, string>; emails: Record<number, string> };

/**
 * Cache keyed by the file's modification time, kept on globalThis: Next.js can load this module more than once
 * (pages, route handlers, server actions), and every copy must see a sign-in the moment it's saved.
 */
const g = globalThis as { __ahTokenCache?: { version: string; state: State } | null };
const getCache = () => g.__ahTokenCache ?? null;
const setCache = (c: { version: string; state: State } | null) => {
  g.__ahTokenCache = c;
};

/** Changes whenever the saved sign-ins change (on any copy of this module, or another process on the same disk). */
export function tokensVersion(): string {
  const dir = dataDir();
  if (!dir) return "none";
  try {
    return `${dir}|${statSync(join(dir, FILE)).mtimeMs}`;
  } catch {
    return `${dir}|empty`;
  }
}

function load(): State {
  const version = tokensVersion();
  const cache = getCache();
  if (cache && cache.version === version) return cache.state;
  const dir = dataDir();
  const state: State = { tokens: {}, emails: {} };
  if (dir) {
    try {
      const file = join(dir, FILE);
      if (existsSync(file)) {
        const body = open<Stored>("google_tokens", readFileSync(file, "utf8").trim());
        for (const [n, t] of Object.entries(body?.k ?? {})) if (typeof t === "string" && t) state.tokens[Number(n)] = t;
        for (const [n, e] of Object.entries(body?.e ?? {})) if (typeof e === "string" && state.tokens[Number(n)]) state.emails[Number(n)] = e;
      }
    } catch {
      // Unreadable file: behave as if nothing is saved (reconnect fixes it).
    }
  }
  setCache({ version, state });
  return state;
}

export const savedTokens = (): Record<number, string> => load().tokens;
/** Which Gmail each saved slot belongs to (when known). */
export const savedEmails = (): Record<number, string> => load().emails;

function write(state: State) {
  const dir = dataDir();
  if (!dir) throw new Error("No persistent disk: attach a Railway volume (or set DATA_DIR).");
  mkdirSync(dir, { recursive: true });
  const str = (r: Record<number, string>) => Object.fromEntries(Object.entries(r).map(([n, v]) => [String(n), v]));
  const tmp = join(dir, `${FILE}.tmp`);
  writeFileSync(tmp, seal("google_tokens", { k: str(state.tokens), e: str(state.emails) }), { mode: 0o600 });
  renameSync(tmp, join(dir, FILE));
  setCache({ version: tokensVersion(), state: { tokens: { ...state.tokens }, emails: { ...state.emails } } });
}

/** Saves slot n. The same Gmail in another slot is dropped, so one Gmail never fills two slots. */
export function saveToken(n: number, refreshToken: string, email?: string | null) {
  setCache(null);
  const { tokens, emails } = load();
  const next: State = { tokens: { ...tokens }, emails: { ...emails } };
  if (email) {
    for (const [m, e] of Object.entries(next.emails)) {
      if (e === email && Number(m) !== n) {
        delete next.tokens[Number(m)];
        delete next.emails[Number(m)];
      }
    }
    next.emails[n] = email;
  } else delete next.emails[n];
  next.tokens[n] = refreshToken;
  write(next);
}

/** Removes a saved token; returns it so the caller can revoke it at Google. */
export function removeToken(n: number): string | null {
  setCache(null);
  const { tokens, emails } = load();
  const t = tokens[n] ?? null;
  if (t) {
    const next: State = { tokens: { ...tokens }, emails: { ...emails } };
    delete next.tokens[n];
    delete next.emails[n];
    write(next);
  }
  return t;
}
