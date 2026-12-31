import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { CalendarClock, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useTimetableStore } from "@/store/timetableStore";
import { isoDate } from "@/lib/dailyStatus";
import { skippedStatus, usableRegular } from "@/lib/examTimetable";

const pretty = (iso: string) => new Date(`${iso}T00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

/** Admin: shown while an exam-time timetable is in use; brings the regular one back after the exams. */
const ExamTimetableNotice = () => {
  const navigate = useNavigate();
  const { collegeConfig, semesters, subjects, faculty, classrooms, timeSlots, updateCollegeConfig, updateSubject, setTimetableEntries, setGenerationResult, setConflicts } = useTimetableStore();
  const [ask, setAsk] = useState(false);
  const kept = collegeConfig.regularTimetable;
  if (!kept) return null;
  const { until, finished, allOver: over } = skippedStatus(kept, collegeConfig, isoDate(new Date()));
  const named = (ids: string[]) => semesters.filter(s => ids.includes(s.id)).map(s => `Sem ${s.number}`).join(", ") || "The skipped semester";
  const names = named(kept.skipped);
  /** Two semesters with different dates: one can be back while the other still has exams. */
  const someBack = !over && finished.length > 0;
  const usable = usableRegular(kept, { subjects, faculty, classrooms, timeSlots, semesters });
  const lost = kept.entries.length - usable.length;

  const restore = () => {
    for (const s of subjects) if (s.id in kept.combined && Boolean(s.combined) !== kept.combined[s.id]) updateSubject(s.id, { combined: kept.combined[s.id] });
    setTimetableEntries(usable);
    setGenerationResult(null);
    setConflicts([]);
    updateCollegeConfig({ regularTimetable: undefined });
    setAsk(false);
    toast.success("The regular timetable is back.", { description: "Press Publish so teachers and students see it too." });
    navigate("/app/timetable");
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/20">
        <CalendarClock className="h-5 w-5 shrink-0" />
        <div className="min-w-0 flex-1 basis-52">
          <p className="font-semibold">{over ? `${names}: exams are over` : someBack ? `${named(finished)}: exams are over` : `Exam-time timetable, without ${names}`}</p>
          <p className="text-sm text-muted-foreground">
            {someBack
              ? `Generate again to include ${named(finished)}. ${named(kept.skipped.filter(id => !finished.includes(id)))} still has exams until ${pretty(until)}.`
              : usable.length === 0
              ? `No regular timetable was saved. After ${pretty(until)}, generate again to include ${names}.`
              : over ? "Bring the regular timetable back, then publish it." : `Your regular timetable is saved. Bring it back after ${pretty(until)}.`}
          </p>
        </div>
        {usable.length > 0 && (
          <Button variant={over ? "default" : "outline"} onClick={() => setAsk(true)} className="gap-2"><RotateCcw className="h-4 w-4" /> Bring back regular timetable</Button>
        )}
      </div>
      <Dialog open={ask} onOpenChange={setAsk}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Bring back the regular timetable?</DialogTitle>
            <DialogDescription>
              The {usable.length} lectures from before the exams replace the exam-time timetable. Teachers and students see the change after you publish.
            </DialogDescription>
          </DialogHeader>
          {!over && <p className="text-sm">The exams of {names} run until {pretty(until)}.</p>}
          {lost > 0 && <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/20 dark:text-amber-300">{lost} lecture{lost === 1 ? "" : "s"} can't come back, because the subject, teacher, room or time was deleted since then.</p>}
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setAsk(false)}>Cancel</Button>
            <Button onClick={restore}>Bring it back</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

export default ExamTimetableNotice;
