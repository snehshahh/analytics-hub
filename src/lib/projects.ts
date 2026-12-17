import "server-only";
import overridesFile from "../../projects.json";
import { buildProjects, parseOverrides, SLUG, type PhProject, type Project, type Site } from "./discover";
import { posthogAccounts, serviceAccount } from "./env";
import { GscError, listSites } from "./gsc/client";
import { listPosthogProjects, posthogHosts, PosthogError } from "./posthog/client";

export type { Project };

/**
 * Your projects, discovered live: Search Console properties the service account can read, plus PostHog projects the
 * key can see, matched by domain (see discover.ts). projects.json only adds optional overrides.
 * The result is kept in memory for an hour (5 minutes if something failed); refreshProjects() forgets it.
 */

export type Discovery = { projects: Project[]; problems: string[]; discovered_at: string };

const TTL_MS = 60 * 60_000;
const RETRY_MS = 5 * 60_000;
let state: { at: number; ttl: number; promise: Promise<Discovery> } | null = null;

async function discoverNow(): Promise<Discovery> {
  const problems: string[] = [];
  const { overrides, problems: overrideProblems } = parseOverrides(overridesFile);
  problems.push(...overrideProblems);

  const gsc: Promise<Site[]> = serviceAccount()
    ? listSites().catch((e) => {
        problems.push(`Search Console: ${e instanceof GscError ? e.message : "couldn't list properties."}`);
        return [];
      })
    : Promise.resolve([]);

  const posthog: Promise<PhProject[]> = posthogAccounts().length
    ? listPosthogProjects().then(
        ({ projects, problems: listProblems }) => {
          problems.push(...listProblems);
          return Promise.all(
            projects.map((p) =>
              posthogHosts(p.account, p.id)
                .then((hosts) => ({ ...p, hosts }))
                .catch((e) => {
                  problems.push(`PostHog project "${p.name}": ${e instanceof PosthogError ? e.message : "couldn't read its sites."}`);
                  return { ...p, hosts: [] };
                }),
            ),
          );
        },
        (e) => {
          problems.push(`PostHog: ${e instanceof PosthogError ? e.message : "couldn't list projects."}`);
          return [];
        },
      )
    : Promise.resolve([]);

  const [sites, phProjects] = await Promise.all([gsc, posthog]);
  const built = buildProjects({ sites, posthog: phProjects, overrides });
  return { projects: built.projects, problems: [...problems, ...built.problems], discovered_at: new Date().toISOString() };
}

export function discover(): Promise<Discovery> {
  if (!state || Date.now() - state.at > state.ttl) {
    const s = { at: Date.now(), ttl: TTL_MS, promise: discoverNow() };
    s.promise.then(
      (d) => {
        if (d.problems.length) s.ttl = RETRY_MS;
      },
      () => {
        if (state === s) state = null;
      },
    );
    state = s;
  }
  return state.promise;
}

/** Forget the cached list, so the next request looks again (after adding a site or a PostHog project). */
export function refreshProjects() {
  state = null;
}

export const listProjects = async (): Promise<Project[]> => (await discover()).projects;

export async function getProjectBySlug(slug: string): Promise<Project | null> {
  if (!SLUG.test(slug)) return null;
  return (await listProjects()).find((p) => p.slug === slug) ?? null;
}
