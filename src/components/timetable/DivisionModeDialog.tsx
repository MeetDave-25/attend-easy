import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, GraduationCap, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useTimetableStore } from "@/store/timetableStore";
import { firstPeriodShortage, mustStayCombined, splitSemesters, type DivisionMode } from "@/lib/divisionMode";
import { nameWithAlias } from "@/lib/shortName";
import { combinedNow, examsForGenerating } from "@/lib/examTimetable";
import { isoDate } from "@/lib/dailyStatus";
import { cn, formatTime } from "@/lib/utils";

const OPTIONS: { value: DivisionMode; label: string; hint: string }[] = [
  { value: "combined", label: "Combined", hint: "All divisions sit together: same subject, teacher, room and time" },
  { value: "separate", label: "Separate", hint: "Each division gets its own lectures (teachers repeat them)" },
  { value: "custom", label: "Mixed", hint: "Keep what is set on each subject" },
];

const pretty = (iso: string) => new Date(`${iso}T00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

/** What to leave out (exams), until when, and how the divisions were set before this dialog changed them. */
export interface GenerateChoice { skip: string[]; until: string; combinedBefore: Record<string, boolean> }

/** Asked before generating: leave out semesters with exams? Divisions A and B together or separately? */
const DivisionModeDialog = ({ open, onOpenChange, onConfirm }: { open: boolean; onOpenChange: (o: boolean) => void; onConfirm: (choice: GenerateChoice) => void }) => {
  const { semesters: allSemesters, subjects, faculty, timeSlots, collegeConfig, updateSubject } = useTimetableStore();
  const exams = examsForGenerating(collegeConfig, allSemesters, isoDate(new Date()));
  /** Exams that have not started yet: the admin may still want the regular timetable. */
  const [withoutSoon, setWithoutSoon] = useState(true);
  const soon = exams.filter(x => !x.ongoing);
  const out = exams.filter(x => x.ongoing || withoutSoon);
  const skipKey = out.map(x => x.semester.id).join(",");
  const semesters = useMemo(() => allSemesters.filter(s => !skipKey.split(",").includes(s.id)), [allSemesters, skipKey]);
  const names = (list: typeof exams) => list.map(x => `Sem ${x.semester.number}`).join(", ");
  const split = useMemo(() => splitSemesters(semesters, subjects), [semesters, subjects]);
  const [modes, setModes] = useState<Record<string, DivisionMode>>({});
  const [suggested, setSuggested] = useState(false);
  useEffect(() => {
    if (!open) return;
    const last = Object.fromEntries(split.map(s => [s.semester.id, s.mode]));
    const together: Record<string, DivisionMode> = Object.fromEntries(split.map(s => [s.semester.id, "combined"]));
    // Last choice can't start every class together but combining can: suggest combining.
    const short = (m: Record<string, DivisionMode>) => firstPeriodShortage(m, semesters, faculty, timeSlots, collegeConfig).days.length > 0;
    const suggest = short(last) && !short(together);
    setSuggested(suggest);
    setModes(suggest ? together : last);
  }, [open, skipKey]);
  useEffect(() => { if (open) setWithoutSoon(true); }, [open]);

  const shortage = firstPeriodShortage(modes, semesters, faculty, timeSlots, collegeConfig);

  const keepTogether = open ? mustStayCombined(modes, semesters, subjects, faculty, timeSlots, collegeConfig) : [];

  const confirm = () => {
    const combinedBefore = combinedNow(subjects);
    const keep = new Set(keepTogether.map(s => s.id));
    for (const { semester, subjects: list } of split) {
      const mode = modes[semester.id];
      if (mode === "custom") continue;
      for (const s of list) {
        const combined = mode === "combined" || keep.has(s.id);
        if (Boolean(s.combined) !== combined) updateSubject(s.id, { combined });
      }
    }
    onConfirm({ skip: out.map(x => x.semester.id), until: out.map(x => x.period.to).sort().pop() || "", combinedBefore });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{split.length > 0 ? "Combined or separate lectures?" : "Generate the timetable"}</DialogTitle>
          <DialogDescription>{split.length > 0 ? "These semesters have more than one division. How should their lectures run?" : "Check the exams below, then generate."}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {exams.length > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/20">
              <p className="flex items-center gap-2 text-sm font-semibold"><GraduationCap className="h-4 w-4 shrink-0" /> {exams.map(x => `Sem ${x.semester.number} exams: ${pretty(x.period.from)} – ${pretty(x.period.to)}`).join(" · ")}</p>
              {soon.length > 0 && (
                <div className="mt-2 flex gap-2" role="radiogroup" aria-label="Exam timetable">
                  {[{ v: true, label: `Without ${names(soon)}` }, { v: false, label: "Regular timetable" }].map(o => (
                    <button key={o.label} type="button" role="radio" aria-checked={withoutSoon === o.v} onClick={() => setWithoutSoon(o.v)}
                      className={cn("flex-1 rounded-lg border px-3 py-2 text-sm font-semibold transition-colors", withoutSoon === o.v ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted")}>{o.label}</button>
                  ))}
                </div>
              )}
              <p className="mt-2 text-xs text-muted-foreground">
                {out.length > 0
                  ? `${names(out)} gets no lectures, so its teachers and rooms are free for the other years. Your regular timetable is kept for after the exams.`
                  : `All semesters are included. ${names(soon)} lectures still pause on the exam dates.`}
                {out.length > 0 && soon.length > 0 && ` Publish it when the exams start (${pretty(soon[0].period.from)}).`}
              </p>
            </div>
          )}
          {suggested && <p className="rounded-xl bg-accent p-3 text-xs text-primary"><strong>Combined is selected</strong> because with separate divisions there are not enough teachers for every class to start together.</p>}
          {split.map(({ semester, subjects: list, mode }) => (
            <div key={semester.id} className="rounded-xl border border-border p-3" role="radiogroup" aria-label={`Semester ${semester.number}`}>
              <p className="text-sm font-semibold">Semester {semester.number} <span className="font-normal text-muted-foreground">· Div {semester.divisions.map(d => d.name).join(" + ")} · {list.length} subjects</span></p>
              <div className="mt-2 flex gap-2">
                {OPTIONS.filter(o => o.value !== "custom" || mode === "custom").map(o => (
                  <button key={o.value} type="button" role="radio" aria-checked={modes[semester.id] === o.value} onClick={() => setModes(m => ({ ...m, [semester.id]: o.value }))}
                    className={cn("flex-1 rounded-lg border px-3 py-2 text-sm font-semibold transition-colors", modes[semester.id] === o.value ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted")}>
                    {o.label}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">{OPTIONS.find(o => o.value === modes[semester.id])?.hint}</p>
            </div>
          ))}
          {keepTogether.length > 0 && (
            <p className="rounded-xl border border-border p-3 text-xs text-muted-foreground">
              <strong className="text-foreground">Stays combined:</strong> {keepTogether.map(s => nameWithAlias(s)).join(", ")}. The teacher does not have enough time to teach it separately to every division.
            </p>
          )}
          {shortage.days.length > 0 ? (
            <p className="flex gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/20 dark:text-amber-300">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>Not every class can start at {formatTime(shortage.days[0].start)}: there are {shortage.classes} classes, but only {Math.min(...shortage.days.map(d => d.teachers))} teachers are in college at that time on {shortage.days.map(d => d.day.slice(0, 3)).join(", ")}. Combine a semester, or give a teacher an earlier time in.</span>
            </p>
          ) : (
            <p className="flex gap-2 rounded-xl border border-border p-3 text-xs text-muted-foreground"><CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" /> Enough teachers are in college for all {shortage.classes} classes to start with the first period.</p>
          )}
        </div>
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="button" onClick={confirm} className="gap-2"><Zap className="h-4 w-4" /> Generate</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default DivisionModeDialog;
