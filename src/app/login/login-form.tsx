"use client";

import { useActionState } from "react";
import { loginAction, type Result } from "@/app/actions";

export function LoginForm({ next }: { next: string }) {
  const [result, action, pending] = useActionState(async (prev: Result | null, form: FormData) => {
    form.set("next", next);
    const res = await loginAction(prev, form);
    if (res.goto) window.location.assign(res.goto);
    return res;
  }, null);
  return (
    <form action={action} className="mt-5 space-y-3">
      <div>
        <label htmlFor="password" className="label">Password</label>
        <input id="password" name="password" type="password" required autoFocus autoComplete="current-password" className="input" />
      </div>
      <button className="btn btn-primary w-full" disabled={pending}>{pending ? "Signing in…" : "Sign in"}</button>
      {result && !result.ok && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{result.message}</p>}
    </form>
  );
}
