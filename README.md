# Analytics Hub

A private, read-only dashboard and MCP server for my own projects (Offload, IPO Milega, CrissKross, Plageryou):
Google Search Console + PostHog in one place, content opportunities, and a weekly "wins" draft for LinkedIn/X.
A free, self-hosted alternative to paid tools like Ryze AI.

- **Dashboard** at `/analytics`: project switcher, 7 / 28 / 90 days, compare vs previous period, GSC cards
  (clicks, impressions, CTR, avg position), PostHog cards (users, sessions, top event, conversions), top queries,
  pages, events and pages, opportunities, and an editable Weekly wins draft with a copy button. Nothing is posted anywhere.
- **Projects are found automatically.** Every Search Console property your connected Gmail accounts can read is a project, and
  each PostHog project is matched to the site its pageviews come from. Add a site to Search Console or PostHog and it
  shows up; nothing to list by hand.
- **Setup** at `/analytics/admin`: which env vars are set, which properties your Google accounts can read, the
  projects it found (and how they were matched), and a **Refresh list** button.
- **No database.** Every number is fetched live from the Search Console and PostHog APIs when you open the
  dashboard or call a tool, and kept in memory for a few minutes (15 for GSC, 10 for PostHog) to save quota.
- **MCP server** at `/api/mcp` with 11 read-only tools (scope `analytics:read`).

Stack: Next.js 16 (App Router), `google-auth-library` (your Gmail via OAuth or a service account, `webmasters.readonly`
only), PostHog's query API with predefined HogQL only. All keys stay on the server.

## Honest numbers

- Search Console data lags 2-3 days; reports end at the newest day Google has final data for.
- Totals (clicks, impressions, CTR, position) are the property totals, the same as Search Console's overview.
- Google hides anonymized (rare) queries, so query and page lists don't add up to the totals. The UI and every MCP
  tool say so.
- Low-CTR opportunities compare each query against **this site's own** CTR at the same position, not an industry benchmark.
- Lists are capped at 5,000 rows per period (plenty for small sites). Nothing is estimated or invented.

## Setup

### 1. Install
```bash
cp .env.example .env.local
npm install
```

### How projects are found
1. **Search Console:** each property your connected Google accounts can read becomes a project, one per domain (a domain
   property like `sc-domain:example.com` wins over URL-prefix ones for the same site).
2. **PostHog:** for each project your key can see (all organizations), the app asks which `$host` its pageviews came
   from in the last 30 days and pairs it with the matching site. `www.` and subdomains count as the same site.
3. A PostHog project with no Search Console property becomes a project of its own, named after its busiest host.
4. If **one PostHog project tracks several of your sites**, each site's PostHog numbers are filtered to its own domain.
5. Slugs (used by the MCP tools) come from the domain: `ipomilega.com` → `ipomilega`.

The list is cached for an hour. After adding a site, click **Refresh list** on `/analytics/admin`.

**Optional overrides** go in `projects.json` (committed; nothing in it is secret). Only add what you want to change:

```json
{
  "overrides": [
    { "domain": "ipomilega.com", "name": "IPO Milega", "slug": "ipo-milega", "posthog_conversion_event": "user_signed_up" },
    { "domain": "crisskross.in", "posthog_project_id": "12345" },
    { "domain": "old-site.com", "hide": true }
  ]
}
```

`name`, `slug`, `gsc_property` and `posthog_project_id` (pin a match the app couldn't make, e.g. a project with
no pageviews yet; add `"posthog_key": 2` if it belongs to `POSTHOG_PERSONAL_API_KEY_2`), `posthog_conversion_event` (shown as a conversions card), and `hide`. Push to deploy changes.

### 2. Google: connect your Gmail accounts (recommended)
The app reads Search Console **as you**: every site your Gmail can open shows up, no per-site setup. Up to 5 Gmails.
Read-only: it only ever asks for `webmasters.readonly`.

1. <https://console.cloud.google.com/> > pick a project > **APIs & Services > Library** > **Google Search Console API** > **Enable**.
2. **APIs & Services > OAuth consent screen** (Google Auth Platform): **Get started**, app name `analytics-hub`,
   your email, Audience **External**, finish. Then **Audience > Publish app** (so tokens don't expire after 7 days;
   no review needed for a personal app). Google will show "Google hasn't verified this app": click **Continue**.
3. **Clients > Create client**, type **Web application**. Under **Authorized redirect URIs** add
   `https://YOUR-APP.up.railway.app/api/google/callback` (and `http://localhost:3000/api/google/callback` for local dev).
   Copy the **Client ID** and **Client secret**.
4. Railway **Variables**: `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `PUBLIC_URL`. Let it redeploy.
5. Set `OWNER_EMAILS` to your Gmail(s), comma-separated. Then **Continue with Google** (landing and login page)
   signs you in and connects that Gmail's Search Console in one go. Other Gmails are refused.
   Or open the app > **Setup** > **Google accounts** > **Connect** next to Google 1. Pick the Gmail, allow Search Console.
   The page shows `GOOGLE_OAUTH_REFRESH_TOKEN` and its value: add it to Railway Variables. Repeat for Google 2 ... 5.
6. If the Google app is in **Testing** (not published), add each Gmail under **Audience > Test users**. Testing-mode
   tokens expire after 7 days, so **Publish app** for a lasting connection (no review needed for read-only use by you).

Without a server, `npm run google:auth [-- n]` does the same sign-in from your computer (Desktop app client).

**No redeploys:** attach a Railway **volume** to the service (right-click the service > Attach volume, mount path
`/data`). Connect then saves each sign-in on that disk, encrypted with `MCP_TOKEN_SECRET`, and it works instantly;
Disconnect removes and revokes it. Without a volume, Connect shows the token to add as a variable instead.
(Browser localStorage can't work: Claude calls the MCP server from its own servers, so the token must live server-side.)

A site visible to two Gmails is read with whichever has the higher permission. To disconnect a Gmail, remove its
variable (or revoke at <https://myaccount.google.com/permissions>).

### 2b. Alternative: Search Console API + service account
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

### 3. (Service account only) give it access to each property
For **each** property you want in the app:
1. Open <https://search.google.com/search-console>, pick the property.
2. **Settings > Users and permissions > Add user**.
3. Email: the service account's `client_email` (also shown on `/analytics/admin`). Permission: **Restricted**.

It shows up as a project automatically (click **Refresh list** on `/analytics/admin` if it was added in the last hour).

### 4. PostHog personal API key
1. PostHog > avatar > **Settings > Personal API keys > Create personal API key** (US: <https://us.posthog.com/settings/user-api-keys>,
   EU: <https://eu.posthog.com/settings/user-api-keys>).
2. Scopes, all read-only: **Query: Read** (`query:read`) to read numbers, plus **Organization: Read** and
   **Project: Read** (`organization:read`, `project:read`) so it can find your projects. Nothing with write.
3. Give it access to every organization your apps are in (on the free plan, each app is often its own organization).
4. Put it in `POSTHOG_PERSONAL_API_KEY`. `POSTHOG_HOST` is optional: `https://us.posthog.com` by default,
   `https://eu.posthog.com` for EU Cloud.
5. **Apps under other PostHog logins?** A personal key only reaches its own login's organizations. Sign in to
   each other login, make a key the same way, and add it as `POSTHOG_PERSONAL_API_KEY_2`, `_3`, ... (up to `_10`).
   A key on another region also gets `POSTHOG_HOST_2` etc. The app searches every key and remembers which key
   reads which project; a project two keys can both see is listed once.
6. Projects are matched to your sites automatically (see "How projects are found" above).

The app sends only the fixed queries in `src/lib/posthog/queries.ts` (users, sessions, pageviews, daily active users,
top events, top pages, conversions, and which hosts send pageviews). It never accepts SQL/HogQL from a caller. Results are cached for 10 minutes
because PostHog rate-limits its query API.

### 5. All environment variables

| Name | Required | What |
| --- | --- | --- |
| `ADMIN_PASSWORD` | yes | dashboard password |
| `GOOGLE_OAUTH_CLIENT_ID` / `_SECRET` | for GSC | OAuth client (Desktop app) from Google Cloud |
| `GOOGLE_OAUTH_REFRESH_TOKEN`, `_2` ... `_5` | for GSC | from `npm run google:auth [-- n]`, one per Gmail |
| `GOOGLE_SERVICE_ACCOUNT_JSON_BASE64` | alternative | base64 of the key JSON (used only if no Gmail is connected) |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` / `_PRIVATE_KEY` | for GSC | alternative to the base64 JSON |
| `POSTHOG_PERSONAL_API_KEY` | for PostHog | personal key with `query:read`, `project:read`, `organization:read` |
| `POSTHOG_HOST` | optional | `https://us.posthog.com` (default) or `https://eu.posthog.com` |
| `POSTHOG_PERSONAL_API_KEY_2` ... `_10` | optional | keys for other PostHog logins (each may set `POSTHOG_HOST_2` ...) |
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
5. Railway redeploys on every push to `main`, which is also how `projects.json` overrides go live.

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
| `list_analytics_projects` | none | every project found: slug, domain, GSC property, matched PostHog project, problems |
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
npm test                  # unit tests (aggregation, comparison, opportunities, wins, GSC responses, PostHog queries, project discovery)
npm run build
```
