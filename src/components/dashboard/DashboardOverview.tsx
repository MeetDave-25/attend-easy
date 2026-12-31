import { publishState } from "@/lib/publish";
import { motion } from "framer-motion";
import { useNavigate } from "react-router-dom";
import { useTimetableStore } from "@/store/timetableStore";
import { useUiStore } from "@/store/uiStore";
import { useSetupSteps } from "@/lib/setupSteps";
import {
  Zap, CheckCircle2, AlertTriangle, ArrowRight, Calendar, FileSpreadsheet,
  Users, BookOpen, Building2, GraduationCap, Check,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import ExamTimetableNotice from "@/components/timetable/ExamTimetableNotice";
import { cn } from "@/lib/utils";
import { BrandLogo } from "@/components/shared/Brand";
import { facultyAttendanceOn, isoDate, weekdayOf } from "@/lib/dailyStatus";

const fade = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0, transition: { duration: 0.25 } },
};

const DashboardOverview = () => {
  const navigate = useNavigate();
  const openImport = useUiStore((s) => s.openImport);
  const { faculty, subjects, classrooms, semesters, timetableEntries, conflicts, publishInfo, currentUser, leaveEntries, substitutions } = useTimetableStore();
  const published = publishState(timetableEntries, publishInfo);
  const { steps, doneCount, total, nextStep, allDone } = useSetupSteps();

  const errorConflicts = conflicts.filter((c) => c.severity === "error").length;
  const divisions = semesters.reduce((n, s) => n + s.divisions.length, 0);
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const hasTimetable = timetableEntries.length > 0;

  const counts = [
    { label: "Faculty", value: faculty.length, icon: Users, tab: "faculty" },
    { label: "Subjects", value: subjects.length, icon: BookOpen, tab: "subjects" },
    { label: "Rooms & labs", value: classrooms.length, icon: Building2, tab: "classrooms" },
    { label: "Divisions", value: divisions, icon: GraduationCap, tab: "semesters" },
  ];

  return (
    <motion.div initial="hidden" animate="show" transition={{ staggerChildren: 0.06 }} className="space-y-6">
      <ExamTimetableNotice />
      {/* Hero: greeting + the one thing to do next */}
      <motion.div variants={fade} className="workspace-hero relative overflow-hidden rounded-2xl p-5 sm:p-7 md:p-8 text-white">
        <div className="relative z-10 flex flex-col md:flex-row md:items-end md:justify-between gap-6">
          <div className="max-w-xl flex items-start gap-4">
            <div className="hidden sm:block rounded-2xl bg-white/95 p-2 shadow-[0_10px_24px_-10px_rgba(0,0,0,0.5)]">
              <BrandLogo size={64} />
            </div>
            <div>
            <p className="text-white/60 text-sm mb-1">
              {new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}
            </p>
            <h1 className="text-2xl sm:text-3xl md:text-4xl font-extrabold tracking-tight">
              {greeting}, {currentUser?.name?.split(" ")[0] || "Admin"}
            </h1>
            {!allDone && nextStep ? (
              <p className="text-white/80 mt-3">
                <span className="text-white/60">Step {steps.indexOf(nextStep) + 1} of {total} · </span>
                <strong className="text-white">{nextStep.title}.</strong> {nextStep.hint}
              </p>
            ) : (
              <p className="text-white/80 mt-3">
                {hasTimetable
                  ? `Your timetable has ${timetableEntries.length} lectures${published === "published" ? " and is published" : published === "changed" ? ", with changes not published yet" : ". It is a draft: publish it so teachers and students can see it"}.`
                  : "Your college data is ready. Generate a clash-free timetable now."}
              </p>
            )}
            </div>
          </div>

          <div className="flex flex-wrap gap-3">
            {!allDone && nextStep ? (
              <>
                <Button onClick={() => navigate(`/app/${nextStep.id}`)} className="bg-white text-slate-900 hover:bg-white/90 font-semibold h-11 px-5 gap-2">
                  {nextStep.title} <ArrowRight className="w-4 h-4" />
                </Button>
                {nextStep.importMode && (
                  <Button onClick={() => openImport(nextStep.importMode)} variant="outline" className="bg-transparent border-white/30 text-white hover:bg-white/10 hover:text-white h-11 gap-2">
                    <FileSpreadsheet className="w-4 h-4" /> Import from Excel
                  </Button>
                )}
              </>
            ) : (
              <>
                <Button onClick={() => navigate("/app/generator")} className="bg-white text-slate-900 hover:bg-white/90 font-semibold h-11 px-5 gap-2">
                  <Zap className="w-4 h-4" /> {hasTimetable ? "Regenerate" : "Generate timetable"}
                </Button>
                {hasTimetable && (
                  <Button onClick={() => navigate("/app/timetable")} variant="outline" className="bg-transparent border-white/30 text-white hover:bg-white/10 hover:text-white h-11 gap-2">
                    <Calendar className="w-4 h-4" /> View timetable
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      </motion.div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Setup checklist */}
        <motion.div variants={fade} className="xl:col-span-2 bg-card border border-border rounded-2xl p-6">
          <div className="flex items-center justify-between mb-1">
            <h2 className="font-bold text-lg">Set up your college</h2>
            <span className={cn(
              "text-xs font-semibold px-2.5 py-1 rounded-full",
              allDone ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400" : "bg-muted text-muted-foreground"
            )}>
              {doneCount} of {total} done
            </span>
          </div>
          <p className="text-sm text-muted-foreground mb-5">
            Add your real data in this order. Each step can be typed in or imported from an Excel sheet.
          </p>

          <ol className="divide-y divide-border">
            {steps.map((step, i) => {
              const isNext = step === nextStep;
              return (
                <li key={step.id} className={cn("flex items-center gap-4 py-3.5", isNext && "bg-primary/5 -mx-3 px-3 rounded-xl")}>
                  <span className={cn(
                    "w-8 h-8 rounded-full grid place-items-center text-sm font-bold flex-shrink-0 border-2",
                    step.done ? "bg-emerald-500 border-emerald-500 text-white"
                      : isNext ? "border-primary text-primary" : "border-border text-muted-foreground"
                  )}>
                    {step.done ? <Check className="w-4 h-4" strokeWidth={3} /> : i + 1}
                  </span>
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-sm flex items-center gap-2">
                      {step.label}
                      <span className="text-xs font-normal text-muted-foreground">· {step.countLabel}</span>
                    </p>
                    <p className="text-xs text-muted-foreground truncate">{step.hint}</p>
                  </div>
                  <div className="flex gap-2 flex-shrink-0">
                    {step.importMode && (
                      <Button size="sm" variant="ghost" onClick={() => openImport(step.importMode)} className="gap-1.5 hidden sm:inline-flex" title="Import from Excel">
                        <FileSpreadsheet className="w-4 h-4" /> Import
                      </Button>
                    )}
                    <Button size="sm" variant={isNext ? "gradient" : "outline"} onClick={() => navigate(`/app/${step.id}`)}>
                      {step.done ? "Edit" : step.id === "settings" ? "Set up" : "Add"}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ol>

          <div className="mt-5 pt-5 border-t border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">
              {allDone ? "All set. The generator makes sure no faculty, room or division is double-booked." : "When all steps are done, generate the timetable."}
            </p>
            <Button onClick={() => navigate("/app/generator")} disabled={!allDone} className="gap-2">
              <Zap className="w-4 h-4" /> Generate timetable
            </Button>
          </div>
        </motion.div>

        {/* Status */}
        <motion.div variants={fade} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            {counts.map((c) => (
              <button
                key={c.label}
                onClick={() => navigate(`/app/${c.tab}`)}
                className="text-left p-4 rounded-2xl bg-card border border-border hover:border-primary/40 transition-colors"
              >
                <c.icon className="w-4 h-4 text-muted-foreground mb-2" />
                <p className="text-2xl font-extrabold">{c.value}</p>
                <p className="text-xs text-muted-foreground">{c.label}</p>
              </button>
            ))}
          </div>

          <div className="p-4 rounded-2xl bg-card border border-border">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold flex items-center gap-2"><Calendar className="w-4 h-4 text-primary" /> Timetable</span>
              <span className={cn("text-xs px-2 py-0.5 rounded-full font-semibold",
                hasTimetable && published !== "published" ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300" : hasTimetable ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-400" : "bg-muted text-muted-foreground")}>
                {hasTimetable ? (published === "published" ? "Published" : published === "changed" ? "Not published: changes" : "Draft") : "Not generated"}
              </span>
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              {hasTimetable ? `${timetableEntries.length} lectures scheduled` : "Finish setup, then generate"}
            </p>
          </div>

          {(() => {
            const iso = isoDate(new Date());
            const absent = facultyAttendanceOn(faculty, iso, leaveEntries).filter(x => !x.present);
            const weekday = weekdayOf(iso);
            const uncovered = timetableEntries.filter(e => e.day === weekday && absent.some(a => a.faculty.id === e.facultyId)
              && !substitutions.some(x => x.date === iso && x.entryId === e.id)).length;
            return (
              <button onClick={() => navigate("/app/leave")} className="w-full text-left p-4 rounded-2xl bg-card border border-border">
                <span className="text-sm font-semibold flex items-center gap-2">
                  <Users className="w-4 h-4 text-primary" /> Teachers today
                </span>
                <p className="text-xs text-muted-foreground mt-1">
                  {absent.length === 0
                    ? "Everyone present."
                    : `${absent.length} absent (${absent.map(a => a.faculty.name).slice(0, 3).join(", ")}${absent.length > 3 ? "…" : ""})${uncovered ? ` · ${uncovered} lecture(s) need a substitute` : ""}`}
                </p>
              </button>
            );
          })()}

          <button
            onClick={() => navigate("/app/conflicts")}
            className={cn("w-full text-left p-4 rounded-2xl border",
              errorConflicts > 0
                ? "bg-red-50 dark:bg-red-950/20 border-red-200 dark:border-red-900"
                : "bg-emerald-50 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900")}
          >
            <span className="text-sm font-semibold flex items-center gap-2">
              {errorConflicts > 0
                ? <AlertTriangle className="w-4 h-4 text-red-500" />
                : <CheckCircle2 className="w-4 h-4 text-emerald-500" />}
              {errorConflicts > 0 ? `${errorConflicts} clash${errorConflicts === 1 ? "" : "es"} to fix` : "No clashes"}
            </span>
            <p className="text-xs text-muted-foreground mt-1">
              {errorConflicts > 0 ? "Open the conflict list to see what to change." : "No faculty, room or division is double-booked."}
            </p>
          </button>
        </motion.div>
      </div>
    </motion.div>
  );
};

export default DashboardOverview;
