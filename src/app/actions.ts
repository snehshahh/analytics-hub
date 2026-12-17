"use server";

import { redirect } from "next/navigation";
import { checkPassword, safeNext, signOut, startSession } from "@/lib/auth";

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
