import type { ReactNode } from "react";
import { fmtChange } from "@/lib/format";

/** Server-rendered building blocks for the dashboard. */

export function Delta({ pct, invert = false, hidden = false }: { pct: number | null | undefined; invert?: boolean; hidden?: boolean }) {
  if (hidden) return null;
  if (pct === null || pct === undefined) return <span className="text-xs text-slate-400">no prior data</span>;
  const good = invert ? pct < 0 : pct > 0;
  const flat = pct === 0;
  const cls = flat ? "text-slate-500" : good ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400";
  return <span className={`text-xs font-medium tabular-nums ${cls}`}>{fmtChange(pct)} vs prev</span>;
}

export function StatCard({ label, value, sub, delta, hint }: { label: string; value: string; sub?: ReactNode; delta?: ReactNode; hint?: string }) {
  return (
    <div className="card" title={hint}>
      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">{value}</div>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        {delta}
        {sub && <span className="text-xs text-slate-500 dark:text-slate-400">{sub}</span>}
      </div>
    </div>
  );
}

export function Notice({ tone = "info", title, children }: { tone?: "info" | "warn" | "error"; title: string; children?: ReactNode }) {
  const cls =
    tone === "error"
      ? "border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
      : tone === "warn"
        ? "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
        : "border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-200";
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`rounded-xl border px-4 py-3 text-sm ${cls}`}>
      <div className="font-semibold">{title}</div>
      {children && <div className="mt-1 space-y-1 opacity-90">{children}</div>}
    </div>
  );
}

export type Column<T> = { label: string; cell: (row: T) => ReactNode; align?: "left" | "right"; className?: string };

export function Table<T>({ rows, columns, empty = "Nothing here yet." }: { rows: T[]; columns: Column<T>[]; empty?: string }) {
  if (!rows.length) return <p className="muted py-3">{empty}</p>;
  return (
    <div className="-mx-5 overflow-x-auto">
      <table className="w-full min-w-[520px] text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            {columns.map((c) => (
              <th key={c.label} scope="col" className={`px-5 py-2 font-medium ${c.align === "right" ? "text-right" : "text-left"}`}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-slate-100 last:border-0 dark:border-slate-800/60">
              {columns.map((c) => (
                <td key={c.label} className={`px-5 py-2 align-top ${c.align === "right" ? "text-right tabular-nums" : ""} ${c.className ?? ""}`}>
                  {c.cell(r)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A tiny bar chart of a daily series (server-rendered SVG, no client JS). */
export function Sparkbars({ points, label }: { points: { date: string; value: number }[]; label: string }) {
  if (points.length < 2) return null;
  const max = Math.max(1, ...points.map((p) => p.value));
  const w = 100 / points.length;
  return (
    <svg viewBox="0 0 100 24" preserveAspectRatio="none" className="h-12 w-full" role="img" aria-label={label}>
      {points.map((p, i) => {
        const h = (p.value / max) * 22;
        return (
          <rect key={p.date} x={i * w + w * 0.15} y={24 - h} width={w * 0.7} height={Math.max(h, 0.4)} rx={0.4} className="fill-slate-400 dark:fill-slate-500">
            <title>{`${p.date}: ${p.value}`}</title>
          </rect>
        );
      })}
    </svg>
  );
}

export function Section({ title, description, children, right }: { title: string; description?: ReactNode; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
          {description && <p className="muted mt-0.5">{description}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

export const Skeleton = ({ className = "h-40" }: { className?: string }) => <div className={`animate-pulse rounded-2xl bg-slate-200/70 dark:bg-slate-800/60 ${className}`} />;
