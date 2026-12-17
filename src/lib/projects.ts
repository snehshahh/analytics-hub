import config from "../../projects.json";
import { normalizeProperty } from "./gsc/rows";

/**
 * Your projects, from projects.json at the repo root. No database: edit the file and redeploy.
 * None of these values are secret (a property name and a PostHog project number), so the file is committed.
 *
 *   slug                      short id used in URLs and MCP tools, e.g. "ipo-milega"
 *   gsc_property              "sc-domain:example.com" or "https://example.com/", exactly as Search Console shows it
 *   posthog_project_id        the number from PostHog Project settings
 *   posthog_conversion_event  optional, e.g. "user_signed_up"
 */

export type Project = {
  slug: string;
  name: string;
  gsc_property: string | null;
  posthog_project_id: string | null;
  posthog_conversion_event: string | null;
};

export type RawProject = {
  slug?: unknown;
  name?: unknown;
  gsc_property?: unknown;
  posthog_project_id?: unknown;
  posthog_conversion_event?: unknown;
};

export const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
const EVENT = /^[\w$.:\- ]{1,200}$/;

const text = (v: unknown) => (typeof v === "string" ? v.trim() : v === null || v === undefined ? "" : String(v).trim());

/** Checks every entry. Bad entries are left out and explained in `problems` (shown on the setup page). Pure, unit tested. */
export function parseProjects(raw: { projects?: RawProject[] }): { projects: Project[]; problems: string[] } {
  const projects: Project[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const [i, r] of (Array.isArray(raw?.projects) ? raw.projects : []).entries()) {
    const where = `projects.json entry ${i + 1}`;
    const slug = text(r.slug).toLowerCase();
    const name = text(r.name);
    if (!SLUG.test(slug)) {
      problems.push(`${where}: slug must be lowercase letters, numbers and dashes.`);
      continue;
    }
    if (seen.has(slug)) {
      problems.push(`${where}: slug "${slug}" is used twice.`);
      continue;
    }
    const gscRaw = text(r.gsc_property);
    const gsc = gscRaw ? normalizeProperty(gscRaw) : null;
    if (gscRaw && !gsc) problems.push(`${slug}: gsc_property must look like "sc-domain:example.com" or "https://example.com/". Ignored.`);
    const ph = text(r.posthog_project_id);
    if (ph && !/^\d{1,12}$/.test(ph)) problems.push(`${slug}: posthog_project_id must be the number from PostHog Project settings. Ignored.`);
    const ev = text(r.posthog_conversion_event);
    if (ev && !EVENT.test(ev)) problems.push(`${slug}: posthog_conversion_event isn't a valid event name. Ignored.`);
    seen.add(slug);
    projects.push({
      slug,
      name: name || slug,
      gsc_property: gsc,
      posthog_project_id: ph && /^\d{1,12}$/.test(ph) ? ph : null,
      posthog_conversion_event: ev && EVENT.test(ev) ? ev : null,
    });
  }
  return { projects, problems };
}

const loaded = parseProjects(config as { projects?: RawProject[] });

export const listProjects = (): Project[] => loaded.projects;
export const projectProblems = (): string[] => loaded.problems;
export const getProjectBySlug = (slug: string): Project | null => (SLUG.test(slug) ? (loaded.projects.find((p) => p.slug === slug) ?? null) : null);
