import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { isSignedIn, safeNext } from "@/lib/auth";
import { GoogleButton } from "@/components/google-button";
import { googleLoginEnabled } from "@/lib/google-connect";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const next = safeNext(sp.next);
  const google = googleLoginEnabled();
  if (await isSignedIn()) redirect(next);
  return (
    <main className="grid min-h-screen place-items-center px-4">
      <div className="card w-full max-w-sm">
        <h1 className="text-xl font-semibold tracking-tight">Analytics Hub</h1>
        <p className="muted mt-1">Search Console and PostHog for your projects.</p>
        {google && (
          <>
            <GoogleButton next={next} className="mt-5 w-full" />
            <div className="my-4 flex items-center gap-3 text-xs text-slate-400">
              <span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />or use the password<span className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
            </div>
          </>
        )}
        {sp.error === "google_off" && (
          <p role="alert" className="mt-4 text-sm text-amber-700 dark:text-amber-400">Google sign-in isn&apos;t set up: add OWNER_EMAILS (your Gmail) and the Google client to the app&apos;s variables.</p>
        )}
        <LoginForm next={next} />
      </div>
    </main>
  );
}
