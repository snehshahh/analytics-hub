#!/usr/bin/env node
/**
 * One-time Google sign-in for Search Console. Run on your own computer:
 *
 *   npm run google:auth          (first Gmail  -> GOOGLE_OAUTH_REFRESH_TOKEN)
 *   npm run google:auth -- 2     (second Gmail -> GOOGLE_OAUTH_REFRESH_TOKEN_2), up to 5
 *
 * Reads GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET from .env.local (or the environment), opens Google's
 * sign-in in your browser, asks ONLY for read-only Search Console access, and prints the refresh token to paste into
 * Railway. The token is also saved into .env.local (gitignored). Nothing is sent anywhere but Google.
 */
import { createServer } from "node:http";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { exec } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";

const SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const PORT = 53682;
const REDIRECT = `http://127.0.0.1:${PORT}/callback`;

const n = Number(process.argv[2] ?? 1);
if (!Number.isInteger(n) || n < 1 || n > 5) {
  console.error("Account number must be 1 to 5, e.g. npm run google:auth -- 2");
  process.exit(1);
}
const varName = n === 1 ? "GOOGLE_OAUTH_REFRESH_TOKEN" : `GOOGLE_OAUTH_REFRESH_TOKEN_${n}`;

const envFile = ".env.local";
const fileVars = {};
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) fileVars[m[1]] = m[2].trim().replace(/^"(.*)"$/, "$1");
  }
}
const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID || fileVars.GOOGLE_OAUTH_CLIENT_ID;
const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET || fileVars.GOOGLE_OAUTH_CLIENT_SECRET;
if (!clientId || !clientSecret) {
  console.error("Set GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET in .env.local first (see the README).");
  process.exit(1);
}

const verifier = randomBytes(32).toString("base64url");
const challenge = createHash("sha256").update(verifier).digest("base64url");
const state = randomBytes(16).toString("hex");
const url =
  "https://accounts.google.com/o/oauth2/v2/auth?" +
  new URLSearchParams({
    client_id: clientId,
    redirect_uri: REDIRECT,
    response_type: "code",
    scope: SCOPE,
    access_type: "offline",
    prompt: "consent select_account",
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
  });

const server = createServer(async (req, res) => {
  const u = new URL(req.url ?? "/", REDIRECT);
  if (u.pathname !== "/callback") return res.writeHead(404).end();
  const done = (msg, code = 0) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<p style="font-family:sans-serif">${msg}</p>`);
    server.close();
    setTimeout(() => process.exit(code), 100);
  };
  if (u.searchParams.get("state") !== state) return done("State mismatch. Run the command again.", 1);
  const code = u.searchParams.get("code");
  if (!code) return done(`Google said: ${u.searchParams.get("error") ?? "no code"}. Run the command again.`, 1);
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: REDIRECT, grant_type: "authorization_code", code_verifier: verifier }),
  });
  const t = await r.json().catch(() => ({}));
  if (!r.ok || !t.refresh_token) return done(`Couldn't get a token (${t.error ?? r.status}). Run the command again.`, 1);
  if (!String(t.scope ?? "").split(" ").includes(SCOPE)) return done("Search Console access wasn't granted. Run again and tick the Search Console box.", 1);

  let text = existsSync(envFile) ? readFileSync(envFile, "utf8") : "";
  const line = `${varName}=${t.refresh_token}`;
  text = new RegExp(`^${varName}=.*$`, "m").test(text) ? text.replace(new RegExp(`^${varName}=.*$`, "m"), line) : `${text.replace(/\s*$/, "")}\n${line}\n`;
  writeFileSync(envFile, text);
  console.log(`\nSigned in. Saved to .env.local. Add this to Railway Variables:\n\n${line}\n`);
  done("Signed in. You can close this tab and go back to the terminal.");
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Opening Google sign-in for account ${n} (${varName}).\nIf no browser opens, visit:\n\n${url}\n`);
  const open = process.platform === "win32" ? `start "" "${url}"` : process.platform === "darwin" ? `open "${url}"` : `xdg-open "${url}"`;
  exec(open);
});
