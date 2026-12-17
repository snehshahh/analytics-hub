import { normalizeProperty } from "./gsc/rows";

/**
 * Works out your projects from what the keys can see, so nothing has to be listed by hand:
 *   - every Search Console property your connected Google accounts can read is a site (grouped by domain),
 *   - every PostHog project is matched to the site whose domain its pageviews ($host) come from,
 *   - PostHog projects with no Search Console property become projects of their own.
 * projects.json only holds optional overrides (a nicer name or slug, a fixed PostHog project, a conversion event,
 * hiding a site). Pure: no I/O, unit tested.
 */

/** account: which connected Google account (1-5) can read the property. */
export type Site = { siteUrl: string; permissionLevel?: string; account?: number };
/** account: which PostHog key (1 = POSTHOG_PERSONAL_API_KEY, 2 = _2, ...) can read the project. */
export type PhProject = { id: string; name: string; organization: string; account: number; hosts: { host: string; views: number }[] };

export type Override = {
  domain: string;
  slug?: string;
  name?: string;
  gsc_property?: string;
  posthog_project_id?: string;
  /** Which PostHog key a pinned posthog_project_id belongs to (default 1). */
  posthog_key?: number;
  posthog_conversion_event?: string;
  hide?: boolean;
};

export type Project = {
  slug: string;
  name: string;
  /** The site's domain, e.g. "ipomilega.com". Null only for a PostHog project with no pageviews yet. */
  domain: string | null;
  gsc_property: string | null;
  /** Which connected Google account (1-5) reads gsc_property. */
  gsc_account: number | null;
  posthog_project_id: string | null;
  posthog_project_name: string | null;
  /** Which PostHog key reads this project (1 = POSTHOG_PERSONAL_API_KEY, 2 = POSTHOG_PERSONAL_API_KEY_2, ...). */
  posthog_account: number | null;
  /** Set when one PostHog project tracks several of your sites: PostHog numbers then count only this domain's $host. */
  posthog_host_filter: string | null;
  posthog_conversion_event: string | null;
  source: "discovered" | "projects.json";
};

export const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
export const DOMAIN = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const EVENT = /^[\w$.:\- ]{1,200}$/;

/** "sc-domain:example.com" → "example.com"; "https://www.example.com/blog/" → "example.com". */
export function domainOfProperty(property: string): string | null {
  if (property.startsWith("sc-domain:")) return domainOfHost(property.slice("sc-domain:".length));
  try {
    return domainOfHost(new URL(property).hostname);
  } catch {
    return null;
  }
}

/** A PostHog $host as a site domain: lowercased, no port, no leading "www.". Local and IP hosts aren't sites. */
export function domainOfHost(host: string): string | null {
  const h = host.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "").replace(/^www\./, "");
  if (!DOMAIN.test(h) || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return null;
  return h;
}

export const hostInDomain = (host: string, domain: string) => {
  const h = domainOfHost(host);
  return h !== null && (h === domain || h.endsWith(`.${domain}`));
};

const SECOND_LEVEL = new Set(["co", "com", "org", "net", "gov", "ac", "edu", "ltd", "plc", "nic", "gen", "firm", "ind"]);

/** "ipomilega.com" → "ipomilega", "shop.example.co.uk" → "example". */
/** Shared hosting domains: the site's name is the part before them (offload-five-mu.vercel.app -> offload-five-mu). */
const HOSTED = ["vercel.app", "netlify.app", "github.io", "pages.dev", "up.railway.app", "web.app", "firebaseapp.com", "onrender.com", "fly.dev", "herokuapp.com", "surge.sh", "workers.dev"];

export function siteLabel(domain: string): string {
  const host = HOSTED.find((h) => domain.endsWith(`.${h}`));
  if (host) return domain.slice(0, -(host.length + 1)).split(".").pop() || domain;
  const parts = domain.split(".");
  if (parts.length >= 3 && SECOND_LEVEL.has(parts[parts.length - 2]) && parts[parts.length - 1].length === 2) return parts[parts.length - 3];
  return parts.length >= 2 ? parts[parts.length - 2] : parts[0];
}

export function slugify(s: string): string {
  const out = s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 63).replace(/-+$/, "");
  return SLUG.test(out) ? out : "project";
}

const text = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

/** projects.json → overrides. Bad entries are skipped and explained, never guessed at. */
export function parseOverrides(raw: unknown): { overrides: Override[]; problems: string[] } {
  const list = (raw as { overrides?: unknown })?.overrides;
  const overrides: Override[] = [];
  const problems: string[] = [];
  if (list !== undefined && !Array.isArray(list)) return { overrides, problems: ['projects.json: "overrides" must be a list.'] };
  for (const [i, r] of ((list as Record<string, unknown>[] | undefined) ?? []).entries()) {
    const where = `projects.json override ${i + 1}`;
    const domain = domainOfHost(text(r?.domain));
    if (!domain) {
      problems.push(`${where}: "domain" must be a site domain like "example.com". Skipped.`);
      continue;
    }
    const o: Override = { domain };
    const slug = text(r.slug).toLowerCase();
    if (slug && SLUG.test(slug)) o.slug = slug;
    else if (slug) problems.push(`${where} (${domain}): slug must be lowercase letters, numbers and dashes. Ignored.`);
    const name = text(r.name);
    if (name) o.name = name.slice(0, 80);
    const gsc = text(r.gsc_property);
    if (gsc) {
      const p = normalizeProperty(gsc);
      if (p) o.gsc_property = p;
      else problems.push(`${where} (${domain}): gsc_property must look like "sc-domain:example.com" or "https://example.com/". Ignored.`);
    }
    const ph = text(r.posthog_project_id);
    if (ph && /^\d{1,12}$/.test(ph)) o.posthog_project_id = ph;
    else if (ph) problems.push(`${where} (${domain}): posthog_project_id must be a number. Ignored.`);
    const keyN = r.posthog_key === undefined ? "" : text(r.posthog_key);
    if (keyN && /^([1-9]|10)$/.test(keyN)) o.posthog_key = Number(keyN);
    else if (keyN) problems.push(`${where} (${domain}): posthog_key must be a number from 1 to 10. Ignored.`);
    const ev = text(r.posthog_conversion_event);
    if (ev && EVENT.test(ev)) o.posthog_conversion_event = ev;
    else if (ev) problems.push(`${where} (${domain}): posthog_conversion_event isn't a valid event name. Ignored.`);
    if (r.hide === true) o.hide = true;
    if (overrides.some((x) => x.domain === domain)) problems.push(`${where}: "${domain}" has two overrides; the first one wins.`);
    else overrides.push(o);
  }
  return { overrides, problems };
}

type Draft = {
  key: string;
  domain: string | null;
  gsc_property: string | null;
  gsc_account: number | null;
  gsc_rank: number;
  ph: PhProject | null;
  override: Override | null;
};

const isDomainProperty = (p: string) => p.startsWith("sc-domain:");
const PERMISSION_RANK: Record<string, number> = { siteOwner: 3, siteFullUser: 2, siteRestrictedUser: 1 };

/** Merges Search Console sites, PostHog projects and overrides into one project list. */
export function buildProjects(input: { sites: Site[]; posthog: PhProject[]; overrides: Override[] }): { projects: Project[]; problems: string[] } {
  const problems: string[] = [];
  const drafts = new Map<string, Draft>();
  // Sites only projects.json knows about (not found in Search Console or PostHog).
  const manual = new Set<string>();

  // 1. Search Console properties (from every connected Google account), one site per domain. A domain property beats
  //    URL-prefix ones; among URL-prefix properties the shortest (the site root) wins. The same property seen by two
  //    accounts is read with the account that has the higher permission.
  for (const s of input.sites) {
    if (s.permissionLevel === "siteUnverifiedUser") continue;
    const prop = normalizeProperty(s.siteUrl);
    const domain = prop && domainOfProperty(prop);
    if (!prop || !domain) continue;
    const rank = PERMISSION_RANK[s.permissionLevel ?? ""] ?? 0;
    const account = s.account ?? 1;
    const d = drafts.get(domain);
    if (!d) {
      drafts.set(domain, { key: domain, domain, gsc_property: prop, gsc_account: account, gsc_rank: rank, ph: null, override: null });
    } else if (!d.gsc_property || (!isDomainProperty(d.gsc_property) && (isDomainProperty(prop) || prop.length < d.gsc_property.length))) {
      Object.assign(d, { gsc_property: prop, gsc_account: account, gsc_rank: rank });
    } else if (d.gsc_property === prop && rank > d.gsc_rank) {
      Object.assign(d, { gsc_account: account, gsc_rank: rank });
    }
  }

  // 2. Overrides: attach to a found site, or add a site that wasn't found.
  for (const o of input.overrides) {
    if (!drafts.has(o.domain)) manual.add(o.domain);
    const d = drafts.get(o.domain) ?? { key: o.domain, domain: o.domain, gsc_property: null, gsc_account: null, gsc_rank: 0, ph: null, override: null };
    d.override = o;
    if (o.gsc_property && o.gsc_property !== d.gsc_property) {
      // A property found by discovery keeps its account; one only named here is read with account 1.
      const found = input.sites.find((s) => normalizeProperty(s.siteUrl) === o.gsc_property);
      d.gsc_property = o.gsc_property;
      d.gsc_account = found?.account ?? 1;
    }
    drafts.set(o.domain, d);
  }

  // 3. PostHog: a fixed project from an override first, otherwise the project with the most pageviews on the domain.
  const used = new Set<string>();
  for (const d of drafts.values()) {
    const id = d.override?.posthog_project_id;
    if (!id) continue;
    const n = d.override?.posthog_key;
    d.ph = input.posthog.find((p) => p.id === id && (!n || p.account === n)) ?? { id, name: `PostHog project ${id}`, organization: "", account: n ?? 1, hosts: [] };
    used.add(id);
  }
  for (const d of drafts.values()) {
    if (d.ph || !d.domain) continue;
    let best: { p: PhProject; views: number } | null = null;
    for (const p of input.posthog) {
      const views = p.hosts.filter((h) => hostInDomain(h.host, d.domain!)).reduce((a, h) => a + h.views, 0);
      if (views > 0 && (!best || views > best.views)) best = { p, views };
    }
    if (best) {
      d.ph = best.p;
      used.add(best.p.id);
      if (!d.override?.posthog_project_id && manual.has(d.key)) manual.delete(d.key);
    }
  }

  // 4. PostHog projects that match no Search Console site are projects of their own, named after their busiest host.
  for (const p of input.posthog) {
    if (used.has(p.id)) continue;
    const top = p.hosts.map((h) => domainOfHost(h.host)).find((x): x is string => Boolean(x));
    const key = top ?? `posthog:${p.id}`;
    if (drafts.has(key)) continue;
    drafts.set(key, { key, domain: top ?? null, gsc_property: null, gsc_account: null, gsc_rank: 0, ph: p, override: null });
  }

  const visible = [...drafts.values()].filter((d) => !d.override?.hide);

  // 5. One PostHog project behind several sites: filter its numbers by each site's domain.
  const sharing = new Map<string, number>();
  for (const d of visible) if (d.ph) sharing.set(d.ph.id, (sharing.get(d.ph.id) ?? 0) + 1);

  // 6. Names and slugs. A slug is the site's label ("ipomilega") unless two sites share it.
  const base = (d: Draft) => (d.domain ? siteLabel(d.domain) : slugify(d.ph?.name ?? "project"));
  const labelCount = new Map<string, number>();
  for (const d of visible) if (!d.override?.slug) labelCount.set(base(d), (labelCount.get(base(d)) ?? 0) + 1);
  const taken = new Set(visible.map((d) => d.override?.slug).filter((s): s is string => Boolean(s)));
  if (taken.size < visible.filter((d) => d.override?.slug).length) problems.push("projects.json: two overrides use the same slug; slugs must be unique.");

  const projects: Project[] = visible.map((d) => {
    let slug = d.override?.slug;
    if (!slug) {
      const b = slugify(base(d));
      let s = (labelCount.get(base(d)) ?? 0) > 1 && d.domain ? slugify(d.domain) : b;
      for (let n = 2; taken.has(s); n++) s = `${slugify(d.domain ?? b).slice(0, 58)}-${n}`;
      slug = s;
      taken.add(slug);
    }
    const shared = d.ph ? (sharing.get(d.ph.id) ?? 0) > 1 : false;
    const phName = d.ph && !/^default project$/i.test(d.ph.name) && !shared ? d.ph.name : null;
    return {
      slug,
      name: d.override?.name || phName || d.domain || d.ph?.name || slug,
      domain: d.domain,
      gsc_property: d.gsc_property,
      gsc_account: d.gsc_property ? (d.gsc_account ?? 1) : null,
      posthog_project_id: d.ph?.id ?? null,
      posthog_project_name: d.ph?.name ?? null,
      posthog_account: d.ph?.account ?? null,
      posthog_host_filter: shared && d.domain ? d.domain : null,
      posthog_conversion_event: d.override?.posthog_conversion_event ?? null,
      source: manual.has(d.key) ? "projects.json" : "discovered",
    };
  });

  projects.sort((a, b) => a.name.localeCompare(b.name));
  return { projects, problems };
}
