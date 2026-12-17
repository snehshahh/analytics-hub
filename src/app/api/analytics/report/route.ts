import { parseRange } from "@/lib/analytics/dates";
import { gscOpportunities, gscSummary, gscTop } from "@/lib/analytics/gsc-report";
import { requestSignedIn } from "@/lib/auth";
import { posthogAccounts } from "@/lib/env";
import { GscError } from "@/lib/gsc/client";
import { posthogSummary, posthogTopEvents, PosthogError } from "@/lib/posthog/client";
import { getProjectBySlug } from "@/lib/projects";
import { clientIp, rateLimit, tooMany } from "@/lib/ratelimit";

/**
 * GET /api/analytics/report?project=<slug>&days=7|28|90  (session cookie required)
 * Everything the dashboard shows for one project, fetched live, as JSON. Read-only.
 */
export async function GET(req: Request) {
  if (!requestSignedIn(req)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const limit = rateLimit(`api:${clientIp(req)}`, 30, 60_000);
  if (!limit.ok) return tooMany(limit);

  const q = new URL(req.url).searchParams;
  const days = parseRange(q.get("days"));
  const project = await getProjectBySlug(String(q.get("project") ?? ""));
  if (!project) return Response.json({ error: "unknown project" }, { status: 404 });

  let gsc: unknown = null;
  if (project.gsc_property) {
    try {
      const [summary, queries, pages, opportunities] = await Promise.all([
        gscSummary(project, days), gscTop(project, "query", days, 25), gscTop(project, "page", days, 25), gscOpportunities(project, days, 15),
      ]);
      gsc = { summary, top_queries: queries.rows, top_pages: pages.rows, opportunities: opportunities.opportunities };
    } catch (e) {
      gsc = { error: e instanceof GscError ? e.message : "Search Console request failed." };
    }
  }
  let posthog: unknown = null;
  if (project.posthog_project_id && posthogAccounts().length) {
    try {
      const [summary, events] = await Promise.all([posthogSummary(project, days), posthogTopEvents(project, days, 20)]);
      posthog = { summary, top_events: events.events };
    } catch (e) {
      posthog = { error: e instanceof PosthogError ? e.message : "PostHog request failed." };
    }
  }
  return Response.json({ project: project.slug, days, gsc, posthog }, { headers: { "cache-control": "no-store" } });
}
