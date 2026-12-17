"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { checkPassword, isSignedIn, safeNext, signOut, startSession } from "@/lib/auth";
import { refreshProjects } from "@/lib/projects";
import { removeToken } from "@/lib/token-store";
import { accountNumber } from "@/lib/google-connect";

export type Result = { ok: boolean; message: string };

export async function loginAction(_: Result | null, form: FormData): Promise<Result & { goto?: string }> {
  if (!process.env.ADMIN_PASSWORD) return { ok: false, message: "ADMIN_PASSWORD isn't set on the server. Add it (see .env.example) and restart." };
  if (!(await checkPassword(String(form.get("password") ?? "")))) return { ok: false, message: "Wrong password." };
  await startSession();
  return { ok: true, message: "Signed in.", goto: safeNext(form.get("next")) };
}

export async function logoutAction() {
  await signOut();
  redirect("/login");
}

/** Forgets the cached project list so it's looked up again (after adding a site or a PostHog project). */
export async function refreshProjectsAction() {
  if (!(await isSignedIn())) redirect("/login?next=/analytics/admin");
  refreshProjects();
  revalidatePath("/analytics", "layout");
}

/** Disconnects a Gmail saved via Connect: deletes the saved token and revokes it at Google. */
export async function disconnectGoogleAction(form: FormData) {
  if (!(await isSignedIn())) redirect("/login?next=/analytics/admin");
  const n = accountNumber(String(form.get("n") ?? ""));
  if (!n) return;
  const t = removeToken(n);
  if (t) {
    await fetch("https://oauth2.googleapis.com/revoke", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: t }), signal: AbortSignal.timeout(10_000) }).catch(() => {});
  }
  refreshProjects();
  revalidatePath("/analytics", "layout");
}
