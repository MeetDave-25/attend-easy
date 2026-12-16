import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { CheckCircle2, AlertTriangle, Wand2, Copy, ChevronDown, ChevronUp, Calculator } from "lucide-react";
import { useTimetableStore } from "@/store/timetableStore";
import { analyzeCapacity, applyFixPlan } from "@/lib/capacity";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const Bar = ({ need, max }: { need: number; max: number }) => {
  const pct = max > 0 ? Math.min(100, (need / max) * 100) : 100;
  const over = need > max;
  return (
    <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
      <div className={cn("h-full rounded-full", over ? "bg-red-500" : pct > 85 ? "bg-amber-500" : "bg-emerald-500")} style={{ width: `${pct}%` }} />
    </div>
  );
};

const fmtCap = (n: number) => (Number.isFinite(n) ? String(n) : "no limit");

/**
 * Does the "will it fit?" arithmetic for the admin before generating, and can fix
 * the common problems automatically (more periods per day, higher daily / visiting limits).
 */
const CapacityPlanner = ({ defaultOpen = false }: { defaultOpen?: boolean }) => {
  const navigate = useNavigate();
  const {
    collegeConfig, faculty, subjects, semesters, timeSlots, leaveEntries, classrooms,
    deleteSubject, updateSubject, updateFaculty, deleteFaculty,
  } = useTimetableStore();
  const report = useMemo(
    () => analyzeCapacity({ config: collegeConfig, faculty, subjects, semesters, timeSlots, leaveEntries, classrooms }),
    [collegeConfig, faculty, subjects, semesters, timeSlots, leaveEntries, classrooms]
  );
  const { plan } = report;
  const problems = report.divisions.filter(d => !d.ok).length + report.faculty.filter(f => !f.ok).length
    + report.duplicates.length + (report.labs.ok ? 0 : 1) + report.duplicateFaculty.length;

  /** Merge teachers that are the same person: subjects move to one record, the copies are removed. */
  const mergeFaculty = () => {
    const names = report.duplicateFaculty.map(d => d.label).join("\n");
    if (!confirm(`Merge these teachers into one record each?\n\n${names}\n\nTheir subjects move to the kept record and the copies are deleted.`)) return;
    for (const group of report.duplicateFaculty) {
      const keepIds = new Set(group.keep.subjectIds || []);
      for (const extra of group.extras) {
        subjects.filter(sub => sub.facultyId === extra.id).forEach(sub => updateSubject(sub.id, { facultyId: group.keep.id }));
        subjects.filter(sub => sub.teachers?.some(t => t.facultyId === extra.id)).forEach(sub => updateSubject(sub.id, {
          teachers: sub.teachers!.map(t => (t.facultyId === extra.id ? { ...t, facultyId: group.keep.id } : t)),
        }));
        (extra.subjectIds || []).forEach(id => keepIds.add(id));
        deleteFaculty(extra.id);
      }
      updateFaculty(group.keep.id, { subjectIds: [...keepIds] });
    }
    toast.success(`Merged ${report.duplicateFaculty.reduce((n, d) => n + d.extras.length, 0)} duplicate teacher record(s). Generate again.`);
  };

  /** Treat the subject list as correct: add each subject to its teacher's "can teach" list. */
  const acceptAssignments = () => {
    const byFaculty = new Map<string, Set<string>>();
    for (const m of report.mismatches) {
      const set = byFaculty.get(m.faculty.id) || new Set(m.faculty.subjectIds || []);
      set.add(m.subject.id);
      byFaculty.set(m.faculty.id, set);
    }
    byFaculty.forEach((ids, id) => updateFaculty(id, { subjectIds: [...ids] }));
    toast.success("Teachers' subject lists updated");
  };
  const [open, setOpen] = useState(defaultOpen || problems > 0);

  const applyFix = () => {
    const notes = applyFixPlan(plan);
    toast.success("Capacity fixed", { description: notes.join(" · ") });
  };

  const removeDuplicates = () => {
    const extras = report.duplicates.flatMap(d => d.extras);
    if (!confirm(`Remove ${extras.length} duplicate subject(s)? The first copy of each is kept.`)) return;
    extras.forEach(s => deleteSubject(s.id));
    toast.success(`Removed ${extras.length} duplicate subject(s)`);
  };

  if (report.divisions.length === 0) return null;

  return (
    <div className={cn("rounded-2xl border bg-card", problems > 0 ? "border-amber-300 dark:border-amber-800" : "border-border")}>
      <button onClick={() => setOpen(o => !o)} className="w-full flex items-center gap-3 p-5 text-left">
        <Calculator className="w-5 h-5 text-primary shrink-0" />
        <div className="flex-1 min-w-0">
          <p className="font-semibold">Capacity check</p>
          <p className="text-sm text-muted-foreground">
            Your week has <strong className="text-foreground">{report.weeklyPeriods} lecture periods</strong>
            {report.days.length > 0 && <> ({report.days.length} days × {report.periodsPerDay})</>}. Each division and teacher must fit inside that.
          </p>
        </div>
        {problems > 0 ? (
          <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 shrink-0">
            {problems} problem{problems === 1 ? "" : "s"}
          </span>
        ) : (
          <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-400 shrink-0 flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5" /> Everything fits
          </span>
        )}
        {open ? <ChevronUp className="w-4 h-4 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
      </button>

      {open && (
        <div className="px-5 pb-5 space-y-5">
          {/* Automatic fix */}
          {plan.hasChanges && (
            <div className="rounded-xl border border-primary/25 bg-primary/5 p-4">
              <p className="font-semibold flex items-center gap-2"><Wand2 className="w-4 h-4 text-primary" /> I can fix this for you</p>
              <ul className="mt-2 space-y-1 text-sm text-muted-foreground list-disc pl-5">
                {plan.periodsPerDay && (
                  <li>
                    Increase lecture periods per day from <strong className="text-foreground">{plan.periodsPerDay.from}</strong> to{" "}
                    <strong className="text-foreground">{plan.periodsPerDay.to}</strong> (college ends at {plan.periodsPerDay.newEndTime}).
                    Existing periods are kept; new ones are added at the end of each day.
                  </li>
                )}
                {plan.facultyDaily.map(c => (
                  <li key={c.faculty.id}>
                    Raise <strong className="text-foreground">{c.faculty.name}</strong>'s daily limit from {c.from} to {c.to} lectures.
                  </li>
                ))}
                {plan.divisionDaily.map(c => (
                  <li key={c.divisionId}>
                    Raise <strong className="text-foreground">{c.label}</strong>'s max lectures per day from {c.from} to {c.to}.
                  </li>
                ))}
                {plan.visitingWeekly.map(c => (
                  <li key={c.faculty.id}>
                    Raise visiting faculty <strong className="text-foreground">{c.faculty.name}</strong>'s weekly limit from {c.from} to {c.to} (the lectures you assigned).
                  </li>
                ))}
              </ul>
              <Button onClick={applyFix} className="mt-3 gap-2" variant="gradient">
                <Wand2 className="w-4 h-4" /> Fix automatically
              </Button>
            </div>
          )}

          {plan.cannotExtend && (
            <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/20 p-4 text-sm">
              <p className="font-semibold text-red-700 dark:text-red-400">Not enough hours in the day</p>
              <p className="text-muted-foreground mt-1">
                Even running until 7 PM there isn't room for all lectures. Add another working day in{" "}
                <button className="underline" onClick={() => navigate("/app/settings")}>College Settings</button>, use shorter lectures, or reduce lectures per week.
              </p>
            </div>
          )}

          {plan.stillShort.length > 0 && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/20 p-4 text-sm">
              <p className="font-semibold text-amber-800 dark:text-amber-300">Needs your decision</p>
              <ul className="mt-1 space-y-1 text-muted-foreground">
                {plan.stillShort.map(s => (
                  <li key={s.faculty.id}>
                    <strong className="text-foreground">{s.faculty.name}</strong> has {s.need} lectures but only {s.usable} free periods
                    (because of leave or unavailable slots). Remove some unavailable slots in{" "}
                    <button className="underline" onClick={() => navigate("/app/faculty")}>Faculty</button>, or give a subject to another teacher.
                  </li>
                ))}
              </ul>
            </div>
          )}

          {report.duplicateFaculty.length > 0 && (
            <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/20 p-4 text-sm">
              <p className="font-semibold text-red-700 dark:text-red-400">Same teacher entered more than once</p>
              <p className="text-muted-foreground mt-1">
                The generator treats each record as a different person, so the same teacher could be put in two classes at once.
              </p>
              <ul className="mt-2 space-y-0.5 text-muted-foreground list-disc pl-5">
                {report.duplicateFaculty.map(d => <li key={d.keep.id}><span className="text-foreground">{d.label}</span> → keep “{d.keep.name}”</li>)}
              </ul>
              <Button size="sm" className="mt-3" onClick={mergeFaculty}>Merge duplicates</Button>
            </div>
          )}

          {report.mismatches.length > 0 && (
            <details className="rounded-xl border border-border p-4 text-sm">
              <summary className="cursor-pointer font-semibold">
                {report.mismatches.length} subject(s) have a teacher who doesn't list them under “Subjects can teach”
              </summary>
              <p className="text-muted-foreground mt-2">
                This is fine if the subject's teacher is right (the timetable always uses the teacher set on the subject). Check these in case one was picked by mistake:
              </p>
              <ul className="mt-2 grid sm:grid-cols-2 gap-x-6 gap-y-0.5 text-muted-foreground">
                {report.mismatches.slice(0, 30).map(m => <li key={m.subject.id}>{m.subject.name} (Sem {m.subject.semester}) → {m.faculty.name}</li>)}
              </ul>
              <div className="flex flex-wrap gap-2 mt-3">
                <Button size="sm" variant="outline" onClick={acceptAssignments}>These are correct — update teachers' lists</Button>
                <Button size="sm" variant="ghost" onClick={() => navigate("/app/subjects")}>Fix in Subjects</Button>
              </div>
            </details>
          )}

          {report.duplicates.length > 0 && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/20 p-4 text-sm">
              <p className="font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-2"><Copy className="w-4 h-4" /> Duplicate subjects found</p>
              <p className="text-muted-foreground mt-1">
                These subjects were added more than once (often from importing the same Excel twice), so their lectures are counted twice:{" "}
                {report.duplicates.map(d => `${d.label} ×${d.extras.length + 1}`).join(", ")}.
              </p>
              <Button size="sm" variant="outline" className="mt-3" onClick={removeDuplicates}>Remove duplicates</Button>
            </div>
          )}

          {report.labs.demand > 0 && (
            <div className={cn("rounded-xl border p-4 text-sm",
              report.labs.ok ? "border-border" : "border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/20")}>
              <p className="font-semibold">
                Labs: {report.labs.demand} practical lectures/week · {report.labs.rooms.length} lab{report.labs.rooms.length === 1 ? "" : "s"} ({report.labs.rooms.join(", ") || "none"}) = {report.labs.supply} lab periods
              </p>
              <p className="text-muted-foreground mt-1">
                {report.labs.rooms.length === 0
                  ? "No lab rooms found. Add your labs in Classrooms & Labs (type Lab, or name them like \"LAB 18\")."
                  : report.labs.ok
                    ? "Enough lab time. Practicals are placed first so they get the lab periods they need."
                    : "Labs are almost full. One lab holds one class at a time, so practicals may not fit. Add or mark another room as Lab in Classrooms & Labs."}
              </p>
            </div>
          )}

          {/* Divisions */}
          <div>
            <p className="text-sm font-semibold mb-1">Lectures per division (needed / available in week)</p>
            <p className="text-xs text-muted-foreground mb-3">
              Each division gets its lectures spread evenly over the week, from the first period with no gaps.
              A light division simply finishes earlier. Set a "max lectures per day" on a division in Years &amp; Divisions if you need a cap.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2.5">
              {report.divisions.map(d => (
                <div key={d.key}>
                  <div className="flex justify-between text-xs mb-1">
                    <span className={cn(!d.ok && "text-red-600 dark:text-red-400 font-semibold")}>
                      {d.label}
                      <span className="text-muted-foreground font-normal"> · ≈ {d.perDayText}{d.maxPerDay ? ` (max ${d.maxPerDay})` : ""}</span>
                    </span>
                    <span className={cn("tabular-nums", !d.ok ? "text-red-600 dark:text-red-400 font-semibold" : "text-muted-foreground")}>
                      {d.need} / {d.available}
                    </span>
                  </div>
                  <Bar need={d.need} max={d.available} />
                </div>
              ))}
            </div>
          </div>

          {/* Faculty */}
          {report.faculty.length > 0 && (
            <div>
              <p className="text-sm font-semibold mb-2">Lectures per teacher (assigned / free periods)</p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2.5">
                {report.faculty.map(f => (
                  <div key={f.faculty.id} title={f.parts.join("\n")}>
                    <div className="flex justify-between text-xs mb-1 gap-2">
                      <span className={cn("truncate", !f.ok && "text-red-600 dark:text-red-400 font-semibold")}>
                        {!f.ok && <AlertTriangle className="w-3 h-3 inline mr-1 -mt-0.5" />}
                        {f.faculty.name}
                        <span className="text-muted-foreground font-normal"> · daily {fmtCap(f.dailyLimit)}{f.faculty.type === "visiting" ? ` · weekly cap ${fmtCap(f.weeklyCap)}` : ""}</span>
                      </span>
                      <span className={cn("tabular-nums shrink-0", !f.ok ? "text-red-600 dark:text-red-400 font-semibold" : "text-muted-foreground")}>
                        {f.need} / {Math.min(f.usable, f.weeklyCap)}
                      </span>
                    </div>
                    <Bar need={f.need} max={Math.min(f.usable, f.weeklyCap)} />
                  </div>
                ))}
              </div>
              <p className="text-xs text-muted-foreground mt-2">Hover a teacher to see which subjects make up their load.</p>
            </div>
          )}

          {report.unassigned.length > 0 && (
            <p className="text-sm text-muted-foreground">
              {report.unassigned.length} subject(s) are set to <strong>Auto</strong> teacher ({report.unassigned.slice(0, 5).map(s => s.name).join(", ")}
              {report.unassigned.length > 5 ? "…" : ""}). The generator picks the best free teacher for them: permanent faculty first, visiting faculty only up to what they asked for.
            </p>
          )}
        </div>
      )}
    </div>
  );
};

export default CapacityPlanner;
