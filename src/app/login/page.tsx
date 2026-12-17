import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { isSignedIn, safeNext } from "@/lib/auth";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const next = safeNext((await searchParams).next);
  if (await isSignedIn()) redirect(next);
  return (
    <main className="grid min-h-screen place-items-center px-4">
      <div className="card w-full max-w-sm">
        <h1 className="text-xl font-semibold tracking-tight">Analytics Hub</h1>
        <p className="muted mt-1">Search Console and PostHog for your projects.</p>
        <LoginForm next={next} />
      </div>
    </main>
  );
}
