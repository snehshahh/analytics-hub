import "server-only";
import overridesFile from "../../projects.json";
import { buildProjects, parseOverrides, SLUG, type PhProject, type Project, type Site } from "./discover";
import { gscAccounts, gscConnected, posthogAccounts } from "./env";
import { tokensVersion } from "./token-store";
import { listAllSites } from "./gsc/client";
import { listPosthogProjects, posthogHosts, PosthogError } from "./posthog/client";

export type { Project };

/**
 * Your projects, discovered live: Search Console properties your connected Google accounts can read, plus PostHog projects the
 * key can see, matched by domain (see discover.ts). projects.json only adds optional overrides.
 * The result is kept in memory for an hour (5 minutes if something failed). It's rebuilt at once when the connected
 * accounts change (a Gmail saved or removed, a key added), and refreshProjects() forgets it. The cache lives on
 * globalThis so every copy of this module (pages, route handlers, server actions) shares it.
 */

export type Discovery = { projects: Project[]; problems: string[]; discovered_at: string };

const TTL_MS = 60 * 60_000;
const RETRY_MS = 5 * 60_000;
type State = { at: number; ttl: number; key: string; promise: Promise<Discovery> };
const g = globalThis as { __ahDiscovery?: State | null };

/** Which accounts discovery ran with. Any change (new sign-in, removed key) means the list is out of date. */
function accountsKey(): string {
  const google = gscAccounts().map((a) => (a.mode === "oauth" ? `${a.n}:o:${a.refreshToken.slice(-8)}` : `${a.n}:sa:${a.email}`));
  const ph = posthogAccounts().map((a) => `${a.n}:${a.host}:${a.key.slice(-6)}`);
  return [tokensVersion(), ...google, "|", ...ph].join(",");
}

async function discoverNow(): Promise<Discovery> {
  const problems: string[] = [];
  const { overrides, problems: overrideProblems } = parseOverrides(overridesFile);
  problems.push(...overrideProblems);

  const gsc: Promise<Site[]> = gscConnected()
    ? listAllSites().then(({ sites, problems: siteProblems }) => {
        problems.push(...siteProblems);
        return sites;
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
  const key = accountsKey();
  const state = g.__ahDiscovery;
  if (state && state.key === key && Date.now() - state.at <= state.ttl) return state.promise;
  const s: State = { at: Date.now(), ttl: TTL_MS, key, promise: discoverNow() };
  s.promise.then(
    (d) => {
      if (d.problems.length) s.ttl = RETRY_MS;
    },
    () => {
      if (g.__ahDiscovery === s) g.__ahDiscovery = null;
    },
  );
  g.__ahDiscovery = s;
  return s.promise;
}

/** Forget the cached list, so the next request looks again (after adding a site or a PostHog project). */
export function refreshProjects() {
  g.__ahDiscovery = null;
}

export const listProjects = async (): Promise<Project[]> => (await discover()).projects;

export async function getProjectBySlug(slug: string): Promise<Project | null> {
  if (!SLUG.test(slug)) return null;
  return (await listProjects()).find((p) => p.slug === slug) ?? null;
}
