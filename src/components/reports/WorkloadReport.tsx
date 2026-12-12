import { Fragment, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { BarChart3, Download, CalendarDays, ChevronDown, ChevronRight } from "lucide-react";
import { useTimetableStore } from "@/store/timetableStore";
import { Button } from "@/components/ui/button";
import EmptyState from "@/components/shared/EmptyState";
import { cn } from "@/lib/utils";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

interface Row {
  id: string;
  name: string;
  type: "permanent" | "visiting";
  target: number;          // normal load (permanent) or requested lectures (visiting), per week
  perWeek: number;
  scheduled: number;       // in the period
  leaveLost: number;       // lectures falling on approved leave days
  subsTaken: number;       // extra lectures taken as a substitute for someone on leave
  delivered: number;
  expected: number;        // target scaled to the period
  subjects: { name: string; count: number }[];
}

const monthNow = () => new Date().toISOString().slice(0, 7);

/** Lectures per professor for a week or a month, from the current timetable minus approved leave. */
const WorkloadReport = () => {
  const navigate = useNavigate();
  const { timetableEntries, faculty, subjects, leaveEntries, collegeConfig, substitutions } = useTimetableStore();
  const [period, setPeriod] = useState<"week" | "month">("month");
  const [month, setMonth] = useState(monthNow());
  const [open, setOpen] = useState<string | null>(null);

  const { rows, workingDates, label, holidaysInMonth } = useMemo(() => {
    const workingDays = collegeConfig.workingDays;
    const holidays = new Set((collegeConfig.holidays || []).map(h => h.date));
    let holidaysInMonth = 0;

    // Dates in the chosen month that are working days
    const [y, m] = month.split("-").map(Number);
    const dates: string[] = [];
    if (period === "month" && y && m) {
      const last = new Date(y, m, 0).getDate();
      for (let d = 1; d <= last; d += 1) {
        const date = new Date(y, m - 1, d);
        if (workingDays.includes(WEEKDAYS[date.getDay()])) {
          const iso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
          if (holidays.has(iso)) { holidaysInMonth += 1; continue; } // college holiday: no lectures
          dates.push(iso);
        }
      }
    }
    const weeksFactor = period === "week" ? 1 : dates.length / Math.max(workingDays.length, 1);

    const result: Row[] = faculty.map((f): Row => {
      // A combined lecture appears once per division but is ONE lecture for the teacher.
      const seen = new Set<string>();
      const mine = timetableEntries.filter(e => {
        if ((e.replacementFacultyId || e.facultyId) !== f.id) return false;
        const key = e.groupKey ? `${e.groupKey}|${e.day}|${e.startTime}` : e.id;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      const byDay = new Map<string, number>();
      const bySubject = new Map<string, number>();
      for (const e of mine) {
        byDay.set(e.day, (byDay.get(e.day) || 0) + 1);
        bySubject.set(e.subjectId, (bySubject.get(e.subjectId) || 0) + 1);
      }
      let scheduled = mine.length;
      let leaveLost = 0;
      let subsTaken = 0;
      if (period === "month") {
        scheduled = dates.reduce((n, iso) => n + (byDay.get(WEEKDAYS[new Date(iso).getDay()]) || 0), 0);
        const leaveDates = new Set(
          leaveEntries.filter(l => l.facultyId === f.id && l.status === "approved" && l.date.startsWith(month)).map(l => l.date.slice(0, 10))
        );
        leaveLost = dates.filter(iso => leaveDates.has(iso))
          .reduce((n, iso) => n + (byDay.get(WEEKDAYS[new Date(iso).getDay()]) || 0), 0);
        subsTaken = substitutions.filter(x => x.substituteFacultyId === f.id && x.date.startsWith(month) && !holidays.has(x.date)).length;
      }
      const target = f.weeklyLoad > 0 ? f.weeklyLoad : 0;
      return {
        id: f.id,
        name: f.name,
        type: f.type === "visiting" ? "visiting" : "permanent",
        target,
        perWeek: mine.length,
        scheduled,
        leaveLost,
        subsTaken,
        delivered: scheduled - leaveLost + subsTaken,
        expected: Math.round(target * weeksFactor),
        subjects: [...bySubject.entries()]
          .map(([sid, count]) => ({ name: subjects.find(s => s.id === sid)?.name || "Unknown subject", count: period === "month" ? Math.round(count * weeksFactor) : count }))
          .sort((a, b) => b.count - a.count),
      };
    }).sort((a, b) => Number(a.type === "visiting") - Number(b.type === "visiting") || b.delivered - a.delivered);

    const label = period === "week"
      ? "One normal week"
      : new Date(y, m - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
    return { rows: result, workingDates: dates, label, holidaysInMonth };
  }, [timetableEntries, faculty, subjects, leaveEntries, substitutions, collegeConfig.workingDays, collegeConfig.holidays, period, month]);

  const totals = rows.reduce(
    (t, r) => ({ ...t, [r.type]: t[r.type] + r.delivered, all: t.all + r.delivered }),
    { permanent: 0, visiting: 0, all: 0 }
  );

  const exportCsv = () => {
    const header = ["Professor", "Type", "Load / requested per week", "Lectures per week (timetable)", "Scheduled", "Lost to leave", "Substitute lectures taken", "Delivered", "Expected", "Subjects"];
    const lines = rows.map(r => [
      r.name, r.type, r.target, r.perWeek, r.scheduled, r.leaveLost, r.subsTaken, r.delivered, r.expected,
      r.subjects.map(s => `${s.name} (${s.count})`).join("; "),
    ]);
    const csv = [header, ...lines].map(row => row.map(v => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `lecture-report-${period === "week" ? "week" : month}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  if (timetableEntries.length === 0) {
    return (
      <div className="space-y-6">
        <div>
          <h2 className="section-title">Workload Report</h2>
          <p className="section-subtitle">How many lectures each professor gets per week or month.</p>
        </div>
        <EmptyState
          icon={BarChart3}
          title="No timetable yet"
          description="Generate the timetable first. This report then shows lectures per professor for any week or month."
          addLabel="Generate timetable"
          onAdd={() => navigate("/app/generator")}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h2 className="section-title">Workload Report</h2>
          <p className="section-subtitle">Lectures per professor from the current timetable, minus approved leave.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-border p-0.5 bg-muted/40">
            {(["week", "month"] as const).map(p => (
              <button
                key={p}
                onClick={() => setPeriod(p)}
                className={cn("px-3 py-1.5 text-sm rounded-md", period === p ? "bg-background shadow-sm font-semibold" : "text-muted-foreground")}
              >
                {p === "week" ? "Per week" : "Per month"}
              </button>
            ))}
          </div>
          {period === "month" && (
            <input
              type="month"
              value={month}
              onChange={e => setMonth(e.target.value || monthNow())}
              className="h-9 rounded-lg border border-border bg-background px-3 text-sm"
            />
          )}
          <Button variant="outline" onClick={exportCsv} className="gap-2"><Download className="w-4 h-4" /> Export CSV</Button>
        </div>
      </div>

      {/* Summary */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="p-4 rounded-2xl bg-card border border-border">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5"><CalendarDays className="w-3.5 h-3.5" /> Period</p>
          <p className="text-lg font-bold mt-1">{label}</p>
          {period === "month" && <p className="text-xs text-muted-foreground">{workingDates.length} working days{holidaysInMonth ? ` · ${holidaysInMonth} holiday${holidaysInMonth === 1 ? "" : "s"} excluded` : ""}</p>}
        </div>
        <div className="p-4 rounded-2xl bg-card border border-border">
          <p className="text-xs text-muted-foreground">Total lectures</p>
          <p className="text-2xl font-extrabold mt-1">{totals.all}</p>
        </div>
        <div className="p-4 rounded-2xl bg-card border border-border">
          <p className="text-xs text-muted-foreground">Permanent faculty</p>
          <p className="text-2xl font-extrabold mt-1">{totals.permanent}</p>
          <p className="text-xs text-muted-foreground">{totals.all ? Math.round((totals.permanent / totals.all) * 100) : 0}% of lectures</p>
        </div>
        <div className="p-4 rounded-2xl bg-card border border-border">
          <p className="text-xs text-muted-foreground">Visiting faculty</p>
          <p className="text-2xl font-extrabold mt-1">{totals.visiting}</p>
          <p className="text-xs text-muted-foreground">{totals.all ? Math.round((totals.visiting / totals.all) * 100) : 0}% of lectures</p>
        </div>
      </div>

      {/* Table */}
      <div className="bg-card border border-border rounded-2xl overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground border-b border-border">
              <th className="p-3 font-medium">Professor</th>
              <th className="p-3 font-medium">Type</th>
              <th className="p-3 font-medium text-right">Per week</th>
              {period === "month" && <th className="p-3 font-medium text-right">Scheduled</th>}
              {period === "month" && <th className="p-3 font-medium text-right">On leave</th>}
              {period === "month" && <th className="p-3 font-medium text-right">As substitute</th>}
              <th className="p-3 font-medium text-right">{period === "month" ? "Delivered" : "Lectures"}</th>
              <th className="p-3 font-medium text-right">{period === "month" ? "Expected" : "Load / asked"}</th>
              <th className="p-3 font-medium w-40">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => {
              const ref = period === "month" ? r.expected : r.target;
              const value = period === "month" ? r.delivered : r.perWeek;
              const pct = ref > 0 ? Math.min(100, (value / ref) * 100) : 0;
              const status = ref === 0 ? "No load set"
                : r.type === "visiting"
                  ? (value > ref ? "Above request" : value === ref ? "As requested" : "Below request")
                  : (value > ref ? "Above load" : value >= ref * 0.9 ? "On load" : "Below load");
              const tone = status.startsWith("Above") ? "bg-red-500" : status.startsWith("Below") ? "bg-amber-500" : "bg-emerald-500";
              const isOpen = open === r.id;
              return (
                <Fragment key={r.id}>
                  <tr className="border-b border-border/60 hover:bg-muted/30 cursor-pointer" onClick={() => setOpen(isOpen ? null : r.id)}>
                    <td className="p-3 font-medium">
                      <span className="inline-flex items-center gap-1.5">
                        {isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                        {r.name}
                      </span>
                    </td>
                    <td className="p-3">
                      <span className={cn("text-xs px-2 py-0.5 rounded-full",
                        r.type === "visiting" ? "bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300" : "bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-300")}>
                        {r.type === "visiting" ? "Visiting" : "Permanent"}
                      </span>
                    </td>
                    <td className="p-3 text-right tabular-nums">{r.perWeek}</td>
                    {period === "month" && <td className="p-3 text-right tabular-nums">{r.scheduled}</td>}
                    {period === "month" && <td className="p-3 text-right tabular-nums text-muted-foreground">{r.leaveLost ? `−${r.leaveLost}` : "0"}</td>}
                    {period === "month" && <td className="p-3 text-right tabular-nums text-muted-foreground">{r.subsTaken ? `+${r.subsTaken}` : "0"}</td>}
                    <td className="p-3 text-right tabular-nums font-semibold">{value}</td>
                    <td className="p-3 text-right tabular-nums text-muted-foreground">{ref || "—"}</td>
                    <td className="p-3">
                      <div className="h-1.5 rounded-full bg-muted overflow-hidden mb-1"><div className={cn("h-full", tone)} style={{ width: `${pct}%` }} /></div>
                      <span className="text-xs text-muted-foreground">{status}</span>
                    </td>
                  </tr>
                  {isOpen && (
                    <tr className="border-b border-border/60 bg-muted/20">
                      <td colSpan={period === "month" ? 9 : 6} className="px-10 py-3 text-xs text-muted-foreground">
                        {r.subjects.length === 0 ? "No lectures in the timetable." :
                          r.subjects.map(s => `${s.name}: ${s.count}`).join("  ·  ")}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        Month figures = the weekly timetable repeated on every working day of the month, minus lectures on the professor's approved leave dates.
        College holidays (College Settings) are excluded, and lectures taken as a substitute (Leave & Substitutes) are added. Click a professor to see their subjects.
      </p>
    </div>
  );
};

export default WorkloadReport;
