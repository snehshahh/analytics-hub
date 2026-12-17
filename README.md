# Analytics Hub

A private, read-only dashboard and MCP server for my own projects (Offload, IPO Milega, CrissKross, Plageryou):
Google Search Console + PostHog in one place, content opportunities, and a weekly "wins" draft for LinkedIn/X.
A free, self-hosted alternative to paid tools like Ryze AI.

- **Dashboard** at `/analytics`: project switcher, 7 / 28 / 90 days, compare vs previous period, GSC cards
  (clicks, impressions, CTR, avg position), PostHog cards (users, sessions, top event, conversions), top queries,
  pages, events and pages, opportunities, and an editable Weekly wins draft with a copy button. Nothing is posted anywhere.
- **Setup** at `/analytics/admin`: which env vars are set, which Search Console properties the service account can
  read, and your project mapping from `projects.json`.
- **No database.** Every number is fetched live from the Search Console and PostHog APIs when you open the
  dashboard or call a tool, and kept in memory for a few minutes (15 for GSC, 10 for PostHog) to save quota.
- **MCP server** at `/api/mcp` with 11 read-only tools (scope `analytics:read`).

Stack: Next.js 16 (App Router), `google-auth-library` (service account, `webmasters.readonly`
only), PostHog's query API with predefined HogQL only. All keys stay on the server.

## Honest numbers

- Search Console data lags 2-3 days; reports end at the newest day Google has final data for.
- Totals (clicks, impressions, CTR, position) are the property totals, the same as Search Console's overview.
- Google hides anonymized (rare) queries, so query and page lists don't add up to the totals. The UI and every MCP
  tool say so.
- Low-CTR opportunities compare each query against **this site's own** CTR at the same position, not an industry benchmark.
- Lists are capped at 5,000 rows per period (plenty for small sites). Nothing is estimated or invented.

## Setup

### 1. Install and list your projects
```bash
cp .env.example .env.local
npm install
```

Your projects live in `projects.json` (committed; nothing in it is secret):

```json
{ "slug": "ipo-milega", "name": "IPO Milega", "gsc_property": "sc-domain:ipomilega.com",
  "posthog_project_id": "12345", "posthog_conversion_event": "user_signed_up" }
```

Leave a value as `""` until you have it. To change it in production, commit and push (Railway redeploys). The Setup page
flags any entry it can't use.

### 2. Google Cloud: Search Console API + service account
1. Go to <https://console.cloud.google.com/>, create (or pick) a project.
2. **APIs & Services > Library**, search **Google Search Console API**, click **Enable**.
3. **IAM & Admin > Service Accounts > Create service account**. Any name (e.g. `analytics-hub-reader`). Skip the
   optional role and user-access steps: it needs **no** GCP roles.
4. Open the service account, **Keys > Add key > Create new key > JSON**. A `.json` file downloads.
5. Put it in env, either way:
   - one variable: `GOOGLE_SERVICE_ACCOUNT_JSON_BASE64` = the file, base64-encoded on one line:
     - macOS/Linux: `base64 -i key.json | tr -d '\n'`
     - PowerShell: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("key.json"))`
   - or two variables: `GOOGLE_SERVICE_ACCOUNT_EMAIL` (`client_email`) and `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY`
     (`private_key`; literal `\n` sequences are fine).
6. Delete the downloaded `.json` file once it's in your env (the `.gitignore` also ignores `*service-account*.json`).

The app only ever asks Google for `https://www.googleapis.com/auth/webmasters.readonly`.

### 3. Give the service account access to each property
For **each** property (Offload, IPO Milega, CrissKross, Plageryou):
1. Open <https://search.google.com/search-console>, pick the property.
2. **Settings > Users and permissions > Add user**.
3. Email: the service account's `client_email` (also shown on `/analytics/admin`). Permission: **Restricted**.

`/analytics/admin` then lists every property the service account can read; copy the exact name
(`sc-domain:example.com` for domain properties, `https://example.com/` for URL-prefix ones) into `gsc_property` in
`projects.json`.

### 4. PostHog personal API key
1. PostHog > avatar > **Settings > Personal API keys > Create personal API key** (US: <https://us.posthog.com/settings/user-api-keys>,
   EU: <https://eu.posthog.com/settings/user-api-keys>).
2. Scopes: **Query: Read** (`query:read`) is what the app uses; add **Project: Read** too. Nothing with write.
3. Limit it to the organization/projects these sites use.
4. `POSTHOG_HOST` = `https://us.posthog.com` or `https://eu.posthog.com`; `POSTHOG_PERSONAL_API_KEY` = the key.
5. Each project's PostHog project id: PostHog > **Project settings** > Project ID. Put it in
   `posthog_project_id` in `projects.json`, and optionally a `posthog_conversion_event` (e.g. `user_signed_up`).

The app sends only the fixed queries in `src/lib/posthog/queries.ts` (users, sessions, pageviews, daily active users,
top events, top pages, conversions). It never accepts SQL/HogQL from a caller. Results are cached for 10 minutes
because PostHog rate-limits its query API.

### 5. All environment variables

| Name | Required | What |
| --- | --- | --- |
| `ADMIN_PASSWORD` | yes | dashboard password |
| `GOOGLE_SERVICE_ACCOUNT_JSON_BASE64` | for GSC | base64 of the key JSON (or the next two) |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` / `_PRIVATE_KEY` | for GSC | alternative to the base64 JSON |
| `POSTHOG_HOST` | for PostHog | `https://us.posthog.com` or `https://eu.posthog.com` |
| `POSTHOG_PERSONAL_API_KEY` | for PostHog | personal key with `query:read` |
| `MCP_TOKEN_SECRET` | recommended | 32+ chars; seals MCP OAuth tokens. Change it to disconnect every AI app |
| `MCP_API_KEY` | optional | fixed Bearer token for Claude Code / curl (32+ chars) |
| `SESSION_SECRET` | optional | signs the login cookie instead of `ADMIN_PASSWORD` |
| `PUBLIC_URL` | recommended | your Railway URL, e.g. `https://analytics-hub-production.up.railway.app` |

Generate secrets with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`.

### 6. Deploy on Railway
1. Push the repo to GitHub (private is fine).
2. On <https://railway.com>: **New Project > Deploy from GitHub repo**, pick `analytics-hub`. Railway detects
   Next.js and runs `npm run build` then `npm start` (Node 22 from `package.json`). No config file needed.
3. Open the service's **Variables** tab and add the variables above (**Raw Editor** lets you paste them all at once).
4. **Settings > Networking > Generate Domain** to get a public `https://...up.railway.app` URL. Set `PUBLIC_URL` to it,
   so the MCP sign-in links always use the right address.
5. Railway redeploys on every push to `main`, which is also how `projects.json` changes go live.

There's no cron, database or volume to set up: the app keeps no data of its own. It runs as one always-on server,
so the in-memory cache and rate limits are shared by every request.

## MCP

Add `https://YOUR-APP/api/mcp` as a custom connector in Claude (Settings > Connectors > Add custom connector), ChatGPT
or Cursor. The app redirects you to sign in, then shows an Allow page for scope `analytics:read`. With `MCP_API_KEY`
set you can also use a fixed header, e.g. Claude Code:

```bash
claude mcp add --transport http analytics-hub https://YOUR-APP/api/mcp --header "Authorization: Bearer $MCP_API_KEY"
```

| Tool | Arguments | Returns |
| --- | --- | --- |
| `list_analytics_projects` | none | slugs, properties, PostHog ids, plus readable properties not in `projects.json` |
| `gsc_summary` | `project`, `days` | totals vs previous period, clicks/impressions per day |
| `gsc_top_queries` | `project`, `days`, `limit` | top queries with change vs previous |
| `gsc_top_pages` | `project`, `days`, `limit` | top pages with change vs previous |
| `gsc_compare_periods` | `project`, `days`, `dimension`, `limit` | totals plus biggest gainers/losers |
| `gsc_opportunities` | `project`, `days`, `limit` | quick wins (pos 8-20), low CTR, dropping queries/pages |
| `gsc_inspect_url` | `project`, `url` | live URL Inspection (URL must belong to the property) |
| `gsc_sitemaps` | `project` | submitted sitemaps, errors, warnings |
| `posthog_summary` | `project`, `days` | users, sessions, pageviews, events, conversions, DAU |
| `posthog_top_events` | `project`, `days`, `limit` | top events (with change) and top pages |
| `analytics_weekly_wins` | `project`, `days` (default 7) | highlights plus a plain-text post draft (never posted) |

`days` is 7, 28 or 90. All tools are read-only, return compact JSON with `caveats`, and reject unknown arguments.

## Security

- Secrets are read only on the server (`server-only` modules); the browser gets booleans about which are set, never values.
- Every page and `/api/analytics/*` route requires the session cookie; `/api/mcp`
  requires a sealed OAuth token or `MCP_API_KEY`.
- Error messages are rewritten into short sentences: no tokens, keys or connection strings in responses or logs.
- In-memory rate limits on the analytics API (30/min per IP), MCP (120/min per token), and OAuth endpoints. They reset when the
  server restarts.
- `.env*` (except `.env.example`) and service-account key files are gitignored.

## Development

```bash
npm run dev               # http://localhost:3000
npm run lint
npm run typecheck
npm test                  # unit tests (aggregation, comparison, opportunities, wins, GSC responses, PostHog queries, projects.json)
npm run build
```
