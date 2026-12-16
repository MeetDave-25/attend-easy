import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** Building blocks for the phone-app style "Me" screens (admin + faculty). */

export const ProfileCard = ({ name, lines, chips, stats }: {
  name: string;
  lines: string[];
  chips?: { label: string; tone?: "brand" | "violet" | "green" | "amber" }[];
  stats?: { value: ReactNode; label: string }[];
}) => (
  <section className="brand-hero relative overflow-hidden rounded-2xl p-5 text-white">
    <div className="relative z-10 flex items-center gap-4">
      <div className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-white/95 text-xl font-extrabold text-[#301c79] shadow-lg">
        {name.split(/\s+/).filter(Boolean).map(n => n[0]).join("").slice(0, 2).toUpperCase()}
      </div>
      <div className="min-w-0">
        <p className="text-xl font-bold leading-tight truncate">{name}</p>
        {lines.map(l => <p key={l} className="text-sm text-white/75 truncate">{l}</p>)}
        {chips && chips.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {chips.map(c => (
              <span key={c.label} className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-semibold",
                c.tone === "violet" ? "bg-violet-200 text-violet-900" : c.tone === "green" ? "bg-emerald-200 text-emerald-900"
                  : c.tone === "amber" ? "bg-amber-200 text-amber-900" : "bg-white/20 text-white")}>{c.label}</span>
            ))}
          </div>
        )}
      </div>
    </div>
    {stats && stats.length > 0 && (
      <div className="relative z-10 mt-4 grid gap-2" style={{ gridTemplateColumns: `repeat(${stats.length}, minmax(0, 1fr))` }}>
        {stats.map(s => (
          <div key={s.label} className="rounded-xl bg-white/12 border border-white/15 px-2 py-2.5 text-center">
            <p className="text-xl font-bold tabular-nums leading-none">{s.value}</p>
            <p className="mt-1 text-[11px] text-white/75 leading-tight">{s.label}</p>
          </div>
        ))}
      </div>
    )}
  </section>
);

export const Group = ({ title, children }: { title?: string; children: ReactNode }) => (
  <section>
    {title && <p className="px-1 pb-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{title}</p>}
    <div className="overflow-hidden rounded-2xl border border-border bg-card divide-y divide-border">{children}</div>
  </section>
);

interface RowProps {
  icon: LucideIcon;
  label: string;
  sub?: ReactNode;
  to?: string;
  onClick?: () => void;
  right?: ReactNode;
  badge?: number;
  danger?: boolean;
  chevron?: boolean;
}

/** One tappable settings-style row. Renders a Link (to), a button (onClick) or a static row. */
export const Row = ({ icon: Icon, label, sub, to, onClick, right, badge, danger, chevron = Boolean(to || onClick) }: RowProps) => {
  const body = (
    <>
      <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-xl", danger ? "bg-red-50 text-red-600 dark:bg-red-950/40 dark:text-red-400" : "bg-accent text-primary")}>
        <Icon className="h-[18px] w-[18px]" />
      </span>
      <span className="min-w-0 flex-1 text-left">
        <span className={cn("block text-[15px] font-medium leading-snug", danger && "text-red-600 dark:text-red-400")}>{label}</span>
        {sub && <span className="block text-xs text-muted-foreground leading-snug">{sub}</span>}
      </span>
      {badge ? <span className="rounded-full bg-[hsl(350_80%_46%)] px-2 py-0.5 text-xs font-bold text-white">{badge}</span> : null}
      {right}
      {chevron && <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />}
    </>
  );
  const cls = "flex w-full items-center gap-3 px-4 py-3 min-h-[60px] transition-colors";
  if (to) return <Link to={to} className={cn(cls, "hover:bg-muted/60 active:bg-muted")}>{body}</Link>;
  if (onClick) return <button type="button" onClick={onClick} className={cn(cls, "hover:bg-muted/60 active:bg-muted")}>{body}</button>;
  return <div className={cls}>{body}</div>;
};
