import type { Metadata } from "next";
import { Suspense } from "react";
import { Notice, Section, Skeleton, Table } from "@/components/ui";
import { requireAuth } from "@/lib/auth";
import { envStatus } from "@/lib/env";
import { GscError, listSites } from "@/lib/gsc/client";
import { listProjects, projectProblems } from "@/lib/projects";

export const metadata: Metadata = { title: "Setup" };

export default async function AdminPage() {
  await requireAuth("/analytics/admin");
  const env = envStatus();
  const checks: { ok: boolean; label: string; fix: string }[] = [
    { ok: env.auth, label: "Dashboard password (ADMIN_PASSWORD)", fix: "Any long password." },
    { ok: env.gsc, label: "Search Console service account", fix: env.gscBadJson ? "GOOGLE_SERVICE_ACCOUNT_JSON_BASE64 isn't valid base64 JSON with client_email and private_key." : "GOOGLE_SERVICE_ACCOUNT_JSON_BASE64, or _EMAIL and _PRIVATE_KEY." },
    { ok: env.posthog, label: "PostHog (POSTHOG_HOST, POSTHOG_PERSONAL_API_KEY)", fix: env.posthogBadHost ? "POSTHOG_HOST must be https://us.posthog.com or https://eu.posthog.com." : "Host plus a personal API key with query:read." },
  ];

  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-semibold tracking-tight">Setup</h1>

      <Section title="Setup checklist" description="Only whether each variable is set is shown here, never its value.">
        <div className="card">
          <ul className="space-y-2 text-sm">
            {checks.map((c) => (
              <li key={c.label} className="flex gap-3">
                <span aria-hidden className={c.ok ? "text-emerald-600" : "text-amber-600"}>{c.ok ? "✓" : "!"}</span>
                <span><b className="font-medium">{c.label}</b>{c.ok ? <span className="text-slate-500"> set</span> : <span className="text-slate-500">: {c.fix}</span>}</span>
              </li>
            ))}
          </ul>
          {env.serviceAccountEmail && (
            <p className="muted mt-4">
              Add <code className="rounded bg-slate-100 px-1 py-0.5 text-slate-800 dark:bg-slate-800 dark:text-slate-200">{env.serviceAccountEmail}</code> as a
              <b> Restricted</b> user to each property: Search Console, Settings, Users and permissions, Add user.
            </p>
          )}
        </div>
      </Section>

      {env.gsc && (
        <Suspense fallback={<Skeleton className="h-32" />}>
          <SitesSection />
        </Suspense>
      )}

      <ProjectsSection />
    </div>
  );
}

async function SitesSection() {
  let sites;
  try {
    sites = await listSites();
  } catch (e) {
    return <Notice tone="error" title="Couldn't list Search Console properties">{e instanceof GscError ? e.message : "Search Console request failed."}</Notice>;
  }
  return (
    <Section title="Properties the service account can read" description="Copy a property into gsc_property in projects.json. If one is missing, add the service account to it in Search Console.">
      <div className="card">
        {sites.length ? (
          <ul className="space-y-1 font-mono text-sm">
            {sites.map((s) => <li key={s.siteUrl}>{s.siteUrl} <span className="badge ml-2 font-sans">{s.permissionLevel}</span></li>)}
          </ul>
        ) : (
          <p className="muted">None yet. Add the service account&apos;s email as a Restricted user in each property (it can take a minute to show up).</p>
        )}
      </div>
    </Section>
  );
}

function ProjectsSection() {
  const projects = listProjects();
  const problems = projectProblems();
  return (
    <Section title="Projects" description="Read from projects.json at the repo root. To change a mapping, edit that file and redeploy (or restart npm run dev).">
      {problems.map((p) => <Notice key={p} tone="warn" title="projects.json">{p}</Notice>)}
      <div className="card">
        <Table rows={projects} empty="projects.json has no projects." columns={[
          { label: "Project", cell: (p) => <><b className="font-medium">{p.name}</b> <span className="badge ml-1 font-mono">{p.slug}</span></> },
          { label: "Search Console property", cell: (p) => p.gsc_property ? <span className="font-mono text-xs">{p.gsc_property}</span> : <span className="text-amber-600">not set</span> },
          { label: "PostHog project", cell: (p) => p.posthog_project_id ?? <span className="text-amber-600">not set</span> },
          { label: "Conversion event", cell: (p) => p.posthog_conversion_event ? <span className="font-mono text-xs">{p.posthog_conversion_event}</span> : "–" },
        ]} />
      </div>
    </Section>
  );
}
