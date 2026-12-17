import "server-only";
import { posthogAccounts, serviceAccount } from "@/lib/env";
import { GscError } from "@/lib/gsc/client";
import { posthogPeriods, posthogSummary, PosthogError } from "@/lib/posthog/client";
import type { Project } from "@/lib/discover";
import { gscCompare } from "./gsc-report";
import { highlights, weeklyWinsText, type WinsInput } from "./weekly-wins";

/** The "Weekly wins" draft for one project: last 7 days vs the 7 before, fetched live. Read-only; never posts anywhere. */
export async function weeklyWins(project: Project, days = 7) {
  const notes: string[] = [];

  let queries: Awaited<ReturnType<typeof gscCompare>> | null = null;
  let pages: Awaited<ReturnType<typeof gscCompare>> | null = null;
  if (!project.gsc_property) notes.push("No Search Console property for this site.");
  else if (!serviceAccount()) notes.push("Search Console isn't connected (GOOGLE_SERVICE_ACCOUNT_* not set).");
  else {
    try {
      [queries, pages] = await Promise.all([gscCompare(project, days, "query", 5), gscCompare(project, days, "page", 3)]);
    } catch (e) {
      notes.push(e instanceof GscError ? e.message : "Search Console numbers couldn't be loaded.");
    }
  }

  let ph: WinsInput["posthog"] = null;
  if (project.posthog_project_id && posthogAccounts().length) {
    try {
      const s = await posthogSummary(project, days);
      ph = {
        users: s.users,
        sessions: s.sessions,
        conversions: s.conversions ? { event: s.conversions.event, current: s.conversions.current, previous: s.conversions.previous, change_pct: s.conversions.change_pct } : null,
      };
    } catch (e) {
      notes.push(e instanceof PosthogError ? e.message : "PostHog numbers couldn't be loaded.");
    }
  }

  const hasGscData = Boolean(queries && (queries.totals.impressions.current ?? 0) > 0);
  if (queries && !hasGscData) notes.push("Search Console has no impressions for this week, so the draft has no search numbers.");
  const fallback = posthogPeriods(days);
  const input: WinsInput = {
    projectName: project.name,
    period: queries?.window.current ?? fallback.current,
    previous: queries?.window.previous ?? fallback.previous,
    gsc: hasGscData ? queries!.totals : null,
    queryGainers: queries?.gainers ?? [],
    pageGainers: pages?.gainers ?? [],
    posthog: ph,
  };
  return {
    project: project.slug,
    period: input.period,
    previous_period: input.previous,
    highlights: highlights(input).map((h) => h.text),
    draft: weeklyWinsText(input),
    notes,
    caveats: hasGscData ? queries!.caveats : [],
    posted: false as const,
  };
}
