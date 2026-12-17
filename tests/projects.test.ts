import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const gsc = { listSites: vi.fn() };
const ph = { listPosthogProjects: vi.fn(), posthogHosts: vi.fn() };

vi.mock("@/lib/env", () => ({ serviceAccount: () => ({ client_email: "x", private_key: "y" }), posthogAccounts: () => [{ n: 1, host: "https://us.posthog.com", key: "k" }] }));
vi.mock("@/lib/gsc/client", () => ({ GscError: class GscError extends Error {}, listSites: (...a: unknown[]) => gsc.listSites(...a) }));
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
  gsc.listSites.mockResolvedValue([{ siteUrl: "sc-domain:ipomilega.com", permissionLevel: "siteRestrictedUser" }]);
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
    expect(d.projects.map((p) => [p.slug, p.gsc_property, p.posthog_project_id, p.posthog_account])).toEqual([
      ["ipomilega", "sc-domain:ipomilega.com", "11", 1],
      ["offload", null, "22", 2],
    ]);
    expect(ph.posthogHosts).toHaveBeenCalledWith(2, "22");
    expect((await getProjectBySlug("offload"))?.name).toBe("Offload");
    expect(await getProjectBySlug("../etc")).toBeNull();
  });

  it("caches the list until refreshed", async () => {
    await discover();
    await discover();
    expect(gsc.listSites).toHaveBeenCalledTimes(1);
    refreshProjects();
    await discover();
    expect(gsc.listSites).toHaveBeenCalledTimes(2);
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
