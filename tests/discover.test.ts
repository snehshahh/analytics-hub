import { describe, expect, it } from "vitest";
import { buildProjects, domainOfHost, domainOfProperty, parseOverrides, siteLabel, type PhProject } from "@/lib/discover";

const ph = (id: string, name: string, hosts: [string, number][], account = 1): PhProject => ({ id, name, organization: "org", account, hosts: hosts.map(([host, views]) => ({ host, views })) });

describe("domains", () => {
  it("reads domains from properties and hosts", () => {
    expect(domainOfProperty("sc-domain:ipomilega.com")).toBe("ipomilega.com");
    expect(domainOfProperty("https://www.offload.app/")).toBe("offload.app");
    expect(domainOfHost("WWW.Example.com:443")).toBe("example.com");
    expect(domainOfHost("localhost:3000")).toBeNull();
    expect(domainOfHost("127.0.0.1")).toBeNull();
    expect(siteLabel("ipomilega.com")).toBe("ipomilega");
    expect(siteLabel("shop.example.co.uk")).toBe("example");
    expect(siteLabel("offload-five-mu.vercel.app")).toBe("offload-five-mu");
    expect(siteLabel("me.github.io")).toBe("me");
  });
});

describe("buildProjects", () => {
  it("pairs each Search Console site with the PostHog project that tracks it", () => {
    const { projects, problems } = buildProjects({
      sites: [
        { siteUrl: "sc-domain:ipomilega.com", permissionLevel: "siteRestrictedUser" },
        { siteUrl: "https://ipomilega.com/", permissionLevel: "siteRestrictedUser" },
        { siteUrl: "https://offload.app/", permissionLevel: "siteRestrictedUser" },
        { siteUrl: "https://notmine.com/", permissionLevel: "siteUnverifiedUser" },
      ],
      posthog: [
        ph("11", "IPO Milega", [["www.ipomilega.com", 900], ["localhost:3000", 50]]),
        ph("22", "Default project", [["offload.app", 300]]),
      ],
      overrides: [],
    });
    expect(problems).toEqual([]);
    expect(projects.map((p) => [p.slug, p.name, p.gsc_property, p.posthog_project_id, p.posthog_host_filter])).toEqual([
      ["ipomilega", "IPO Milega", "sc-domain:ipomilega.com", "11", null],
      ["offload", "offload.app", "https://offload.app/", "22", null],
    ]);
  });

  it("splits one PostHog project shared by several sites with a host filter", () => {
    const { projects } = buildProjects({
      sites: [{ siteUrl: "sc-domain:crisskross.in" }, { siteUrl: "sc-domain:plageryou.com" }],
      posthog: [ph("5", "All my apps", [["crisskross.in", 100], ["app.plageryou.com", 80]])],
      overrides: [],
    });
    expect(projects.map((p) => [p.slug, p.posthog_project_id, p.posthog_host_filter, p.name])).toEqual([
      ["crisskross", "5", "crisskross.in", "crisskross.in"],
      ["plageryou", "5", "plageryou.com", "plageryou.com"],
    ]);
  });

  it("keeps PostHog-only projects and sites with no PostHog data", () => {
    const { projects } = buildProjects({
      sites: [{ siteUrl: "sc-domain:blog.dev" }],
      posthog: [ph("7", "Side app", [["sideapp.io", 40]]), ph("8", "Fresh", [])],
      overrides: [],
    });
    expect(projects.map((p) => [p.slug, p.domain, p.gsc_property, p.posthog_project_id])).toEqual([
      ["blog", "blog.dev", "sc-domain:blog.dev", null],
      ["fresh", null, null, "8"],
      ["sideapp", "sideapp.io", null, "7"],
    ]);
  });

  it("applies overrides: rename, slug, pinned PostHog project, conversion event, hide, manual site", () => {
    const { overrides, problems: op } = parseOverrides({
      overrides: [
        { domain: "ipomilega.com", name: "IPO Milega", slug: "ipo-milega", posthog_project_id: "99", posthog_conversion_event: "user_signed_up" },
        { domain: "old.com", hide: true },
        { domain: "newsite.com", gsc_property: "https://newsite.com" },
      ],
    });
    expect(op).toEqual([]);
    const { projects } = buildProjects({
      sites: [{ siteUrl: "sc-domain:ipomilega.com" }, { siteUrl: "sc-domain:old.com" }],
      posthog: [ph("11", "Other", [["ipomilega.com", 500]])],
      overrides,
    });
    const ipo = projects.find((p) => p.slug === "ipo-milega")!;
    expect(ipo).toMatchObject({ name: "IPO Milega", posthog_project_id: "99", posthog_conversion_event: "user_signed_up", source: "discovered" });
    expect(projects.find((p) => p.domain === "old.com")).toBeUndefined();
    expect(projects.find((p) => p.domain === "newsite.com")).toMatchObject({ gsc_property: "https://newsite.com/", source: "projects.json" });
  });

  it("remembers which PostHog key reads each project, and pins by key", () => {
    const { overrides } = parseOverrides({ overrides: [{ domain: "pinned.com", posthog_project_id: "50", posthog_key: 3 }] });
    const { projects } = buildProjects({
      sites: [{ siteUrl: "sc-domain:offloadapp.space" }, { siteUrl: "sc-domain:ipomilega.in" }],
      posthog: [ph("636041", "IPO Milega", [["ipomilega.in", 500]], 1), ph("777", "Offload", [["offloadapp.space", 90]], 2)],
      overrides,
    });
    expect(projects.map((p) => [p.slug, p.posthog_project_id, p.posthog_account])).toEqual([
      ["ipomilega", "636041", 1],
      ["offloadapp", "777", 2],
      ["pinned", "50", 3],
    ]);
  });

  it("gives clashing labels full-domain slugs", () => {
    const { projects } = buildProjects({ sites: [{ siteUrl: "sc-domain:acme.com" }, { siteUrl: "sc-domain:acme.in" }], posthog: [], overrides: [] });
    expect(projects.map((p) => p.slug).sort()).toEqual(["acme-com", "acme-in"]);
  });

  it("reports bad overrides instead of guessing", () => {
    const { overrides, problems } = parseOverrides({ overrides: [{ domain: "not a domain" }, { domain: "a.com", slug: "Bad Slug", posthog_project_id: "x1", posthog_conversion_event: "x' or 1=1 --" }] });
    expect(overrides).toEqual([{ domain: "a.com" }]);
    expect(problems).toHaveLength(4);
  });
});

describe("several Google accounts", () => {
  it("remembers which account reads each site, preferring the higher permission", () => {
    const { projects } = buildProjects({
      sites: [
        { siteUrl: "sc-domain:a.com", permissionLevel: "siteRestrictedUser", account: 1 },
        { siteUrl: "sc-domain:a.com", permissionLevel: "siteOwner", account: 3 },
        { siteUrl: "https://b.com/", permissionLevel: "siteOwner", account: 2 },
      ],
      posthog: [],
      overrides: [],
    });
    expect(projects.map((p) => [p.domain, p.gsc_account])).toEqual([
      ["a.com", 3],
      ["b.com", 2],
    ]);
  });
});
