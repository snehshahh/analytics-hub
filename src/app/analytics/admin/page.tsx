import type { Metadata } from "next";
import { Suspense } from "react";
import { Notice, Section, Skeleton, Table } from "@/components/ui";
import { requireAuth } from "@/lib/auth";
import { envStatus, gscAccounts, MAX_GOOGLE_ACCOUNTS } from "@/lib/env";
import { googleClient, ownerEmails } from "@/lib/google-connect";
import { canSaveTokens, dataDir, savedEmails } from "@/lib/token-store";
import { listAllSites } from "@/lib/gsc/client";
import { disconnectGoogleAction, refreshProjectsAction } from "@/app/actions";
import { fmtWhen } from "@/lib/format";
import { discover } from "@/lib/projects";

export const metadata: Metadata = { title: "Setup" };

export default async function AdminPage() {
  await requireAuth("/analytics/admin");
  const env = envStatus();
  const checks: { ok: boolean; label: string; fix: string }[] = [
    { ok: env.auth, label: "Dashboard password (ADMIN_PASSWORD)", fix: "Any long password." },
    {
      ok: env.gsc,
      label: env.gscMode === "oauth" ? `Search Console (${env.gscGoogleAccounts} Google account${env.gscGoogleAccounts === 1 ? "" : "s"})` : env.gscMode === "service_account" ? "Search Console (service account)" : "Search Console",
      fix: env.gscNeedsSignIn
        ? "Client ID and secret are set. Run npm run google:auth on your computer and add GOOGLE_OAUTH_REFRESH_TOKEN."
        : env.gscBadJson
          ? "GOOGLE_SERVICE_ACCOUNT_JSON_BASE64 isn't valid base64 JSON with client_email and private_key."
          : "GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET and GOOGLE_OAUTH_REFRESH_TOKEN (more Gmails: _2 ... _5). See the README.",
    },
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

      <GoogleConnect />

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
  const { sites, problems } = await listAllSites();
  return (
    <Section title="Search Console properties" description="Every property your connected Google accounts can read. Each becomes a project automatically.">
      {problems.map((p) => <Notice key={p} tone="error" title="Couldn't list some properties">{p}</Notice>)}
      <div className="card">
        {sites.length ? (
          <ul className="space-y-1 font-mono text-sm">
            {sites.map((s) => <li key={`${s.account}|${s.siteUrl}`}>{s.siteUrl} <span className="badge ml-2 font-sans">{s.permissionLevel}</span><span className="badge ml-1 font-sans">Google {s.account}</span></li>)}
          </ul>
        ) : (
          <p className="muted">None found. Check the connected Google account has sites in Search Console.</p>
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
          { label: "Search Console", cell: (p) => p.gsc_property ? <><span className="font-mono text-xs">{p.gsc_property}</span>{p.gsc_account && p.gsc_account > 1 && <span className="muted text-xs"> · Google {p.gsc_account}</span>}</> : <span className="text-slate-400">none</span> },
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

function GoogleConnect() {
  const accounts = new Map(gscAccounts().flatMap((a) => (a.mode === "oauth" ? [[a.n, a.source] as const] : [])));
  const ready = googleClient() !== null;
  const persistent = canSaveTokens();
  const emails = savedEmails();
  const owners = ownerEmails();
  return (
    <Section title="Google accounts (Search Console)" description="Connect up to 5 Gmails. Each one's Search Console sites show up automatically. Read-only.">
      {ready && !persistent && (
        <Notice tone="warn" title="Attach a Railway volume to skip copy-paste">
          Without a persistent disk, Connect can&apos;t save the sign-in, so it shows a token to add as a variable (and Railway redeploys).
          In Railway: right-click the service, <b>Attach volume</b>, mount path <code>/data</code>. Then Connect saves it here, instantly.
        </Notice>
      )}
      {ready && persistent && (
        <p className="muted">Sign-ins are saved encrypted on the server disk ({dataDir()}): Connect and Continue with Google work instantly, no redeploys.</p>
      )}
      {ready && (
        <p className="muted">
          {owners.length
            ? <>Continue with Google signs in: {owners.join(", ")} (OWNER_EMAILS).</>
            : <>Add <code>OWNER_EMAILS</code> (your Gmail, comma-separated for more) to turn on Continue with Google.</>}
        </p>
      )}
      <div className="card space-y-3">
        {!ready ? (
          <p className="muted">Add GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET (Google Cloud, client type Web application) to the app&apos;s variables, then come back here.</p>
        ) : (
          <ul className="divide-y divide-slate-100 text-sm dark:divide-slate-800">
            {Array.from({ length: MAX_GOOGLE_ACCOUNTS }, (_, i) => i + 1).map((n) => {
              const source = accounts.get(n);
              return (
                <li key={n} className="flex flex-wrap items-center gap-3 py-2">
                  <span className="w-20 font-medium">Google {n}</span>
                  {source ? <span className="badge bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">connected</span> : <span className="text-slate-400">not connected</span>}
                  {emails[n] && <span className="text-xs text-slate-600 dark:text-slate-300">{emails[n]}</span>}
                  {source === "variable" && <span className="muted text-xs">from a Railway variable</span>}
                  <span className="ml-auto flex gap-2">
                    <a className={`btn ${source ? "" : "btn-primary"}`} href={`/api/google/connect?n=${n}`}>{source ? "Reconnect" : "Connect"}</a>
                    {source === "saved" && (
                      <form action={disconnectGoogleAction}>
                        <input type="hidden" name="n" value={n} />
                        <button className="btn" type="submit">Disconnect</button>
                      </form>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Section>
  );
}
