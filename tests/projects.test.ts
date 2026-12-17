import { describe, expect, it } from "vitest";
import { listProjects, parseProjects } from "@/lib/projects";

describe("projects.json", () => {
  it("loads the committed file without problems", () => {
    expect(listProjects().length).toBeGreaterThan(0);
  });

  it("normalizes good entries and empties become null", () => {
    const { projects, problems } = parseProjects({
      projects: [{ slug: "IPO-Milega", name: "IPO Milega", gsc_property: "sc-domain:IPOmilega.com", posthog_project_id: 12345, posthog_conversion_event: "" }],
    });
    expect(problems).toEqual([]);
    expect(projects[0]).toEqual({ slug: "ipo-milega", name: "IPO Milega", gsc_property: "sc-domain:ipomilega.com", posthog_project_id: "12345", posthog_conversion_event: null });
  });

  it("reports bad entries instead of using them", () => {
    const { projects, problems } = parseProjects({
      projects: [
        { slug: "bad slug!", name: "x" },
        { slug: "a", gsc_property: "not a property", posthog_project_id: "abc", posthog_conversion_event: "x' or 1=1 --" },
        { slug: "a", name: "dupe" },
      ],
    });
    expect(projects).toHaveLength(1);
    expect(projects[0]).toMatchObject({ slug: "a", name: "a", gsc_property: null, posthog_project_id: null, posthog_conversion_event: null });
    expect(problems).toHaveLength(5);
  });
});
