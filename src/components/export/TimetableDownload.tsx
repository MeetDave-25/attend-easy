import { Download, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTimetableStore } from "@/store/timetableStore";
import { downloadTimetableCsv } from "@/lib/timetableExport";
import CollegeSheet from "@/components/timetable/CollegeSheet";
import WeeklySheet from "@/components/timetable/WeeklySheet";

const TimetableDownload = () => {
  const { timetableEntries, subjects, faculty, classrooms, semesters, conflicts } = useTimetableStore();
  const hasErrors = conflicts.some(conflict => conflict.severity === "error");

  if (timetableEntries.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[50vh] text-center p-8 bg-card rounded-3xl border border-border shadow-sm">
        <FileText className="w-14 h-14 text-muted-foreground/40 mb-4" />
        <h2 className="text-2xl font-bold mb-2">No timetable yet</h2>
        <p className="text-muted-foreground max-w-md">Generate the timetable first, then download it here.</p>
      </div>
    );
  }

  const downloadCsv = () => downloadTimetableCsv(timetableEntries, subjects, faculty, classrooms, semesters);

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h2 className="section-title">Downloads & Export</h2>
        <p className="section-subtitle">Download the timetable for sharing or printing.</p>
      </div>
      {hasErrors && (
        <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/20 dark:text-amber-300">
          Some lectures are missing or have a problem (see Conflicts). You can still download, but check the timetable before sharing it.
        </p>
      )}
      <div className="glass-card rounded-3xl p-8 max-w-2xl">
        <div className="flex items-center gap-4 mb-6">
          <div className="w-14 h-14 rounded-2xl bg-green-500/10 flex items-center justify-center">
            <Download className="w-7 h-7 text-green-600" />
          </div>
          <div>
            <h3 className="text-xl font-bold">Timetable ready</h3>
            <p className="text-sm text-muted-foreground">{timetableEntries.length} lectures{hasErrors ? " · needs a check" : " · no conflicts"}</p>
          </div>
        </div>
        <div className="flex flex-col sm:flex-row gap-3">
          <Button variant="gradient" onClick={downloadCsv} className="gap-2">
            <Download className="w-4 h-4" /> Download CSV / Excel
          </Button>
        </div>
      </div>
      <div className="glass-card rounded-3xl p-5 space-y-3">
        <h3 className="text-xl font-bold">Weekly grid</h3>
        <WeeklySheet />
      </div>
      <div className="glass-card rounded-3xl p-5 space-y-3">
        <h3 className="text-xl font-bold">Daily timetable</h3>
        <CollegeSheet />
      </div>
    </div>
  );
};

export default TimetableDownload;
