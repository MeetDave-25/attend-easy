import { useState } from "react";
import { ChevronDown } from "lucide-react";
import type { Faculty } from "@/types";
import { cn } from "@/lib/utils";
import { describeLine, loadStatus, type TeacherLoad } from "@/lib/facultyLoad";
import { shortName } from "@/lib/shortName";

/**
 * A teacher's weekly load from their subjects: total vs normal load, a bar,
 * and the breakdown (subject · semester · divisions · credits · lectures).
 */
const FacultyLoadSummary = ({ faculty, load, compact }: { faculty: Faculty; load?: TeacherLoad; compact?: boolean }) => {
  const [open, setOpen] = useState(false);
  const total = load?.total ?? 0;
  const status = loadStatus(faculty, total);
  const limit = Number(faculty.weeklyLoad) || 0;
  const pct = limit > 0 ? Math.min(100, Math.round((total / limit) * 100)) : total > 0 ? 100 : 0;
  const bar = status.tone === "over" ? "bg-red-500" : status.tone === "ok" ? "bg-emerald-500" : "bg-primary";
  const lines = load?.lines ?? [];

  return (
    <div className="rounded-xl border border-border bg-muted/30 p-3">
      <button type="button" onClick={() => setOpen(o => !o)} className="flex w-full items-center gap-2 text-left" aria-expanded={open} disabled={lines.length === 0}>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Teaching load</span>
            <span className={cn("text-sm font-bold tabular-nums", status.tone === "over" ? "text-red-600" : status.tone === "ok" ? "text-emerald-700 dark:text-emerald-400" : "text-foreground")}>
              {total}{limit > 0 ? ` / ${limit}` : ""} <span className="text-xs font-medium text-muted-foreground">a week</span>
            </span>
          </span>
          <span className="mt-1.5 block h-2 overflow-hidden rounded-full bg-muted">
            <span className={cn("block h-full rounded-full transition-all", bar)} style={{ width: `${pct}%` }} />
          </span>
          <span className="mt-1 block text-xs text-muted-foreground">
            {lines.length === 0 ? "No subjects assigned yet" : `${lines.length} class${lines.length === 1 ? "" : "es"} · ${status.text}`}
          </span>
        </span>
        {lines.length > 0 && <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />}
      </button>

      {open && lines.length > 0 && (
        <ul className={cn("mt-2.5 space-y-1.5 border-t border-border pt-2.5", compact && "text-xs")}>
          {lines.map((l, i) => (
            <li key={`${l.subject.id}-${l.semester}-${i}`} className="flex items-start gap-2 text-xs">
              <span className="min-w-0 flex-1">
                <span className="font-semibold text-foreground" title={l.subject.name}>{shortName(l.subject)}</span>
                <span className="text-muted-foreground"> · Sem {l.semester}{l.practical ? " · practical" : ""}{l.subject.credits ? ` · ${l.subject.credits} cr` : ""}{l.note ? ` · ${l.note}` : ""}</span>
                <span className="block text-muted-foreground">{describeLine(l)}</span>
              </span>
              <span className="shrink-0 font-bold tabular-nums">{l.total}</span>
            </li>
          ))}
          <li className="flex items-center justify-between border-t border-border pt-1.5 text-xs font-bold">
            <span>Total</span><span className="tabular-nums">{total} lectures a week</span>
          </li>
        </ul>
      )}
    </div>
  );
};

export default FacultyLoadSummary;
