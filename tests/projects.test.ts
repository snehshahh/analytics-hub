import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const gsc = { listAllSites: vi.fn() };
const ph = { listPosthogProjects: vi.fn(), posthogHosts: vi.fn() };

const acct = { google: [{ n: 1, mode: "oauth", refreshToken: "token-one" }] as { n: number; mode: string; refreshToken: string }[] };
vi.mock("@/lib/env", () => ({ gscConnected: () => true, gscAccounts: () => acct.google, posthogAccounts: () => [{ n: 1, host: "https://us.posthog.com", key: "k" }] }));
vi.mock("@/lib/token-store", () => ({ tokensVersion: () => "v1" }));
vi.mock("@/lib/gsc/client", () => ({ listAllSites: (...a: unknown[]) => gsc.listAllSites(...a) }));
vi.mock("@/lib/posthog/client", () => ({
  PosthogError: class PosthogError extends Error {},
  listPosthogProjects: (...a: unknown[]) => ph.listPosthogProjects(...a),
  posthogHosts: (...a: unknown[]) => ph.posthogHosts(...a),
}));

const { discover, getProjectBySlug, refreshProjects } = await import("@/lib/projects");
const { PosthogError } = await import("@/lib/posthog/client");

beforeEach(() => {
  refreshProjects();
  vi.clearAllMocks();
  gsc.listAllSites.mockResolvedValue({ sites: [{ siteUrl: "sc-domain:ipomilega.com", permissionLevel: "siteRestrictedUser", account: 2 }], problems: [] });
  ph.listPosthogProjects.mockResolvedValue({
    projects: [
      { id: "11", name: "IPO Milega", organization: "A", account: 1 },
      { id: "22", name: "Offload", organization: "B", account: 2 },
    ],
    problems: [],
  });
  ph.posthogHosts.mockImplementation(async (_n: number, id: string) => (id === "11" ? [{ host: "ipomilega.com", views: 500 }] : [{ host: "offload.app", views: 90 }]));
});

describe("project discovery", () => {
  it("finds Search Console sites and PostHog projects and pairs them", async () => {
    const d = await discover();
    expect(d.problems).toEqual([]);
    expect(d.projects.map((p) => [p.slug, p.gsc_property, p.gsc_account, p.posthog_project_id, p.posthog_account])).toEqual([
      ["ipomilega", "sc-domain:ipomilega.com", 2, "11", 1],
      ["offload", null, null, "22", 2],
    ]);
    expect(ph.posthogHosts).toHaveBeenCalledWith(2, "22");
    expect((await getProjectBySlug("offload"))?.name).toBe("Offload");
    expect(await getProjectBySlug("../etc")).toBeNull();
  });

  it("caches the list until refreshed", async () => {
    await discover();
    await discover();
    expect(gsc.listAllSites).toHaveBeenCalledTimes(1);
    refreshProjects();
    await discover();
    expect(gsc.listAllSites).toHaveBeenCalledTimes(2);
  });

  it("rebuilds the list as soon as a Gmail is connected, without a manual refresh", async () => {
    await discover();
    expect(gsc.listAllSites).toHaveBeenCalledTimes(1);
    acct.google = [...acct.google, { n: 2, mode: "oauth", refreshToken: "token-two" }];
    await discover();
    expect(gsc.listAllSites).toHaveBeenCalledTimes(2);
    await discover();
    expect(gsc.listAllSites).toHaveBeenCalledTimes(2);
    acct.google = acct.google.slice(0, 1);
  });

  it("keeps going when one source fails, and says why", async () => {
    ph.listPosthogProjects.mockResolvedValue({ projects: [{ id: "11", name: "IPO Milega", organization: "A", account: 1 }], problems: ["PostHog (POSTHOG_PERSONAL_API_KEY_2): The PostHog key can't list your projects."] });
    const d = await discover();
    expect(d.projects.map((p) => p.slug)).toEqual(["ipomilega"]);
    expect(d.problems.join(" ")).toMatch(/can't list your projects/);
  });

  it("still lists a PostHog project whose host lookup failed", async () => {
    ph.posthogHosts.mockImplementation(async (_n: number, id: string) => {
      if (id === "22") throw new PosthogError("rate limited", 429);
      return [{ host: "ipomilega.com", views: 500 }];
    });
    const d = await discover();
    expect(d.projects.find((p) => p.posthog_project_id === "22")?.name).toBe("Offload");
    expect(d.problems.join(" ")).toMatch(/Offload.*rate limited/);
  });
});
