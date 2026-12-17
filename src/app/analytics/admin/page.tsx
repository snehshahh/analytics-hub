import type { Metadata } from "next";
import { Suspense } from "react";
import { Notice, Section, Skeleton, Table } from "@/components/ui";
import { requireAuth } from "@/lib/auth";
import { envStatus } from "@/lib/env";
import { GscError, listSites } from "@/lib/gsc/client";
import { refreshProjectsAction } from "@/app/actions";
import { fmtWhen } from "@/lib/format";
import { discover } from "@/lib/projects";

export const metadata: Metadata = { title: "Setup" };

export default async function AdminPage() {
  await requireAuth("/analytics/admin");
  const env = envStatus();
  const checks: { ok: boolean; label: string; fix: string }[] = [
    { ok: env.auth, label: "Dashboard password (ADMIN_PASSWORD)", fix: "Any long password." },
    { ok: env.gsc, label: "Search Console service account", fix: env.gscBadJson ? "GOOGLE_SERVICE_ACCOUNT_JSON_BASE64 isn't valid base64 JSON with client_email and private_key." : "GOOGLE_SERVICE_ACCOUNT_JSON_BASE64, or _EMAIL and _PRIVATE_KEY." },
    {
      ok: env.posthog && !env.posthogProblems.length,
      label: env.posthogKeys > 1 ? `PostHog (${env.posthogKeys} keys)` : "PostHog (POSTHOG_PERSONAL_API_KEY)",
      fix: env.posthogProblems.join(" ") || "A personal API key with query:read, project:read and organization:read. More PostHog logins: POSTHOG_PERSONAL_API_KEY_2, _3, ...",
    },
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

      <Suspense fallback={<Skeleton className="h-64" />}>
        <ProjectsSection />
      </Suspense>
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
    <Section title="Properties the service account can read" description="Each of these becomes a project automatically. If one is missing, add the service account to it in Search Console, then refresh the list below.">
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

async function ProjectsSection() {
  const { projects, problems, discovered_at } = await discover();
  return (
    <Section
      title="Projects"
      description={<>Found automatically and matched by domain (PostHog by where its pageviews come from). Optional overrides go in <code>projects.json</code>: see the README. Looked up {fmtWhen(discovered_at)}.</>}
    >
      {problems.map((p) => <Notice key={p} tone="warn" title="Heads up">{p}</Notice>)}
      <div className="card space-y-3">
        <Table rows={projects} empty="Nothing found yet. Connect Search Console or PostHog above." columns={[
          { label: "Project", cell: (p) => <><b className="font-medium">{p.name}</b> <span className="badge ml-1 font-mono">{p.slug}</span>{p.source === "projects.json" && <span className="badge ml-1">projects.json</span>}</> },
          { label: "Search Console", cell: (p) => p.gsc_property ? <span className="font-mono text-xs">{p.gsc_property}</span> : <span className="text-slate-400">none</span> },
          { label: "PostHog", cell: (p) => p.posthog_project_id ? <>{p.posthog_project_name} <span className="muted text-xs">#{p.posthog_project_id}{p.posthog_account && p.posthog_account > 1 ? ` · key ${p.posthog_account}` : ""}</span>{p.posthog_host_filter && <span className="badge ml-1">only {p.posthog_host_filter}</span>}</> : <span className="text-slate-400">none</span> },
          { label: "Conversion event", cell: (p) => p.posthog_conversion_event ? <span className="font-mono text-xs">{p.posthog_conversion_event}</span> : "–" },
        ]} />
        <form action={refreshProjectsAction}>
          <button className="btn" type="submit">Refresh list</button>
        </form>
      </div>
    </Section>
  );
}
