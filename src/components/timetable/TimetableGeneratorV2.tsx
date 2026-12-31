import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTimetableStore } from "@/store/timetableStore";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { toast } from "sonner";
import {
  Zap, AlertTriangle, CheckCircle2, RotateCcw,
  Calendar as CalendarIcon, Download, Users, Building2,
  GraduationCap, Clock3, BookOpen, ChevronDown, ChevronUp,
  Settings2, Sparkles
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import ConflictPanel from "./ConflictPanel";
import WorkloadPanel from "./WorkloadPanel";
import CapacityPlanner from "./CapacityPlanner";
import { analyzeCapacity, applyFixPlan } from "@/lib/capacity";
import { generateInBackground } from "@/lib/engine/runInBackground";
import { downloadTimetableCsv } from "@/lib/timetableExport";
import { Semester, Subject } from "@/types";
import { generateId } from "@/lib/utils";
import { teacherShare } from "@/lib/subjectTeachers";
import DivisionCoverageAlert from "@/components/shared/DivisionCoverageAlert";
import DivisionModeDialog, { type GenerateChoice } from "./DivisionModeDialog";
import ExamTimetableNotice from "./ExamTimetableNotice";
import { combinedNow, examsForGenerating, keepRegular } from "@/lib/examTimetable";
import { isoDate } from "@/lib/dailyStatus";
import PublishBar from "./PublishBar";
import { splitSemesters } from "@/lib/divisionMode";

const cleanDivisionName = (value: string | undefined) => String(value || "")
  .trim()
  .toUpperCase()
  .replace(/^DIV(?:ISION)?\s*/, "");

const deriveCompleteSemesters = (current: Semester[], subjects: Subject[]): Semester[] => {
  const complete = current.map((semester) => ({
    ...semester,
    divisions: semester.divisions.map((division) => ({ ...division })),
  }));

  for (const subject of subjects) {
    const semesterNumber = Number(subject.semester) || Math.max(1, (Number(subject.year) || 1) * 2 - 1);
    let semester = complete.find((item) => Number(item.number) === semesterNumber);
    if (!semester) {
      semester = {
        id: generateId(),
        number: semesterNumber,
        year: Number(subject.year) || Math.ceil(semesterNumber / 2),
        isActive: true,
        divisions: [],
      };
      complete.push(semester);
    }

    const listedDivisions = cleanDivisionName(subject.division)
      .split(/[,/&]+/)
      .map((division) => division.trim())
      .filter(Boolean)
      .filter((division) => division !== "ALL");
    const divisionsToEnsure = listedDivisions.length > 0 ? listedDivisions : semester.divisions.length > 0 ? [] : ["A"];

    for (const divisionName of divisionsToEnsure) {
      if (!semester.divisions.some((division) => cleanDivisionName(division.name) === divisionName)) {
        semester.divisions.push({
          id: generateId(),
          semesterId: semester.id,
          name: divisionName,
          studentCount: 60,
          subjectIds: [],
        });
      }
    }
  }

  return complete.sort((left, right) => left.number - right.number);
};

// ---- Generation strategy options ----
type Strategy = "balanced" | "compact" | "spread";

const STRATEGY_OPTIONS: { value: Strategy; label: string; description: string }[] = [
  { value: "balanced", label: "Balanced", description: "Spread lectures evenly through the week (recommended)" },
  { value: "compact", label: "Compact", description: "Pack lectures towards early days for free afternoons" },
  { value: "spread", label: "Spread", description: "Maximum spacing between same-subject lectures" },
];

const TimetableGeneratorV2 = () => {
  const navigate = useNavigate();
  const store = useTimetableStore();
  const {
    collegeConfig, faculty, subjects, classrooms, semesters, timeSlots, leaveEntries,
    isGenerating, setIsGenerating, setTimetableEntries, setGenerationResult, setConflicts, addNotification,
    setSemesters, setSelectedSemester, setSelectedDivision,
    generationResult, conflicts, timetableEntries
  } = store;

  const [progress, setProgress] = useState(0);
  const [statusText, setStatusText] = useState("");
  const [gaGeneration, setGaGeneration] = useState(0);
  const [settingsExpanded, setSettingsExpanded] = useState(false);
  const [strategy, setStrategy] = useState<Strategy>("balanced");
  const [autoAdjust, setAutoAdjust] = useState(true);
  const [showIssues, setShowIssues] = useState(false);
  /** "Combined or separate?" is asked before every generation when a semester has several divisions. */
  const [askDivisions, setAskDivisions] = useState(false);

  // Readiness checks
  const activeFaculty = faculty.filter(f => f.status === "active");
  const unassignedSubjects = subjects.filter(s => !s.facultyId);
  const visitingOverload = faculty.filter(f =>
    f.type === "visiting" && f.weeklyLoad > 0 &&
    subjects.reduce((sum, s) => sum + teacherShare(s, f.id), 0) > f.weeklyLoad
  );

  const readinessItems = [
    {
      label: "Faculty",
      count: activeFaculty.length,
      total: faculty.length,
      icon: Users,
      warn: activeFaculty.length === 0,
      hint: faculty.length > 0 ? `${faculty.length - activeFaculty.length} inactive` : "None added",
    },
    {
      label: "Subjects",
      count: subjects.length,
      total: subjects.length,
      icon: BookOpen,
      warn: subjects.length === 0,
      hint: unassignedSubjects.length > 0 ? `${unassignedSubjects.length} unassigned` : "All assigned",
    },
    {
      label: "Rooms",
      count: classrooms.filter(r => r.status === "available").length,
      total: classrooms.length,
      icon: Building2,
      warn: classrooms.filter(r => r.status === "available").length === 0,
      hint: `${classrooms.length - classrooms.filter(r => r.status === "available").length} unavailable`,
    },
    {
      label: "Semesters",
      count: semesters.length,
      total: semesters.length,
      icon: GraduationCap,
      warn: semesters.length === 0,
      hint: `${semesters.reduce((sum, s) => sum + s.divisions.length, 0)} divisions`,
    },
    {
      label: "Time Slots",
      count: timeSlots.filter(ts => ts.slotType === "lecture").length,
      total: timeSlots.length,
      icon: Clock3,
      warn: timeSlots.filter(ts => ts.slotType === "lecture").length === 0,
      hint: `${timeSlots.filter(ts => ts.slotType !== "lecture").length} breaks`,
    },
  ];

  const isReady = subjects.length > 0 && activeFaculty.length > 0 &&
    classrooms.some(r => r.status === "available") && timeSlots.some(ts => ts.slotType === "lecture");

  const handleRegenerate = () => {
    setGenerationResult(null);
    setConflicts([]); // the current timetable stays until a new one is ready
  };

  const handleGenerate = (choice: GenerateChoice = { skip: [], until: "", combinedBefore: combinedNow(subjects) }) => {
    const completeSemesters = deriveCompleteSemesters(semesters, subjects);
    /** Semesters with exams get no lectures; their teachers and rooms are free for the others. */
    const teaching = (list: Semester[]) => list.filter(s => !choice.skip.includes(s.id));
    if (completeSemesters.length > 0 && teaching(completeSemesters).length === 0) return toast.error("Every semester has exams, so there is nothing to generate.");

    if (!collegeConfig.isConfigured) return toast.error("Please configure college settings first");
    if (activeFaculty.length === 0) return toast.error("Add at least one active faculty member");
    if (subjects.length === 0) return toast.error("Add at least one subject");
    if (!classrooms.some(r => r.status === "available")) return toast.error("Add at least one available classroom");
    if (completeSemesters.length === 0) return toast.error("Add at least one subject with a semester or year");
    if (!timeSlots.some(ts => ts.slotType === "lecture")) return toast.error("Configure lecture time slots first");

    if (completeSemesters.length !== semesters.length ||
      completeSemesters.some((semester, _index) =>
        semester.divisions.length !== semesters.find(item => item.id === semester.id)?.divisions.length
      )) {
      setSemesters(completeSemesters);
    }

    setIsGenerating(true);
    setProgress(2);
    setGaGeneration(0);
    setStatusText("Checking that every division and teacher fits in the week...");

    void (async () => {
      try {
        // 1. If the week is too small or limits too low, fix that first (shown to the user afterwards).
        let adjustments: string[] = [];
        if (autoAdjust) {
          const before = useTimetableStore.getState();
          const report = analyzeCapacity({
            config: before.collegeConfig, faculty: before.faculty, subjects: before.subjects,
            semesters: teaching(completeSemesters), timeSlots: before.timeSlots, leaveEntries: before.leaveEntries, classrooms: before.classrooms,
          });
          if (report.plan.hasChanges) adjustments = applyFixPlan(report.plan);
        }

        // 2. Generate in a background worker: backtracking search, then genetic optimisation.
        const now = useTimetableStore.getState();
        const result = await generateInBackground({
          config: now.collegeConfig,
          faculty: now.faculty,
          subjects: now.subjects,
          classrooms: now.classrooms,
          semesters: teaching(now.semesters.length >= completeSemesters.length ? now.semesters : completeSemesters),
          timeSlots: now.timeSlots,
          leaveEntries: now.leaveEntries,
        }, (p) => {
          setProgress(Math.max(3, p.percent));
          if (p.phase === "search") {
            setStatusText("Backtracking search: placing every lecture without teacher, room or division clashes...");
          } else {
            setGaGeneration(p.generation || 0);
            setStatusText(`Genetic optimisation: closing gaps and balancing days — ${p.placed}/${p.total} lectures placed`);
          }
        });
        result.adjustments = adjustments;

        setProgress(100);
        setStatusText("Complete!");

        setGenerationResult(result);
        const latest = useTimetableStore.getState();
        latest.updateCollegeConfig({ regularTimetable: keepRegular(latest.collegeConfig.regularTimetable, choice.skip, choice.until, latest.timetableEntries, choice.combinedBefore) });
        setTimetableEntries(result.entries);
        setConflicts(result.conflicts);

        if (result.success) {
          setSelectedSemester("all");
          setSelectedDivision("all");
          toast.success(`Timetable ready: ${result.stats.totalEntries} lectures, no clashes.`, { description: "It is a draft. Press Publish when teachers and students should see it." });
        } else {
          toast.warning(`Timetable created with ${result.stats.totalEntries} lectures. A few things need your attention.`);
        }
      } catch (err: unknown) {
        toast.error(`Generation failed: ${err instanceof Error ? err.message : String(err)}`);
        setGenerationResult(null);
      } finally {
        setTimeout(() => setIsGenerating(false), 300);
      }
    })();
  };

  const errorCount = conflicts.filter(c => c.severity === "error").length;
  const warningCount = conflicts.filter(c => c.severity === "warning").length;
  const generatedSemesters = Array.from(new Set(
    timetableEntries.map(entry => entry.semesterId)
  )).map(id => semesters.find(semester => semester.id === id)).filter(Boolean);

  // =====================================================================
  // GENERATING state
  // =====================================================================
  if (isGenerating) {
    return (
      <motion.div
        initial={{ opacity: 0, scale: 0.97 }}
        animate={{ opacity: 1, scale: 1 }}
        className="glass-card p-10 rounded-3xl text-center space-y-8 max-w-xl mx-auto"
      >
        {/* Spinning rings */}
        <div className="relative w-20 h-20 mx-auto">
          <div className="absolute inset-0 rounded-full border-4 border-primary/10" />
          <div className="absolute inset-0 rounded-full border-4 border-transparent border-t-primary animate-spin" />
          <div className="absolute inset-2 rounded-full border-4 border-transparent border-b-primary/40 animate-spin" style={{ animationDirection: "reverse", animationDuration: "1.5s" }} />
          <div className="absolute inset-0 flex items-center justify-center">
            <Sparkles className="w-6 h-6 text-primary animate-pulse" />
          </div>
        </div>

        <div className="space-y-4">
          <h3 className="text-xl font-semibold">Generating Timetable...</h3>
          <p className="text-muted-foreground text-sm min-h-[1.25rem] transition-all">{statusText}</p>
          <Progress value={progress} className="h-2 w-full bg-secondary" />
          {gaGeneration > 0 && (
            <p className="text-xs text-muted-foreground">
              Genetic algorithm — generation {gaGeneration}
            </p>
          )}
        </div>
      </motion.div>
    );
  }

  // =====================================================================
  // RESULTS state
  // =====================================================================
  if (generationResult) {
    const r = generationResult;
    const errorIssues = conflicts.filter(c => c.severity === "error");
    const autoPermanent = (r.autoAssignments || []).filter(a => a.facultyType === "permanent").length;
    const autoVisiting = (r.autoAssignments || []).length - autoPermanent;
    return (
      <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="space-y-6 max-w-5xl mx-auto">
        <PublishBar />
        <ExamTimetableNotice />
        <div className="bg-card border border-border rounded-2xl p-6 md:p-8 space-y-6">
          <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4">
            <div className="flex items-center gap-3">
              <div className={`w-12 h-12 rounded-2xl flex items-center justify-center ${r.success ? "bg-emerald-500/10" : "bg-amber-500/10"}`}>
                {r.success ? <CheckCircle2 className="w-7 h-7 text-emerald-500" /> : <AlertTriangle className="w-7 h-7 text-amber-500" />}
              </div>
              <div>
                <h3 className="text-2xl font-bold">{r.success ? "Timetable ready" : "Timetable created — a few things to check"}</h3>
                <p className="text-sm text-muted-foreground">
                  {r.stats.totalEntries} lectures placed. No teacher, room or division is ever booked twice at the same time.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={handleRegenerate} className="gap-2"><RotateCcw className="w-4 h-4" /> Start over</Button>
              <Button variant="outline" onClick={() => downloadTimetableCsv(timetableEntries, subjects, faculty, classrooms, semesters)} className="gap-2">
                <Download className="w-4 h-4" /> CSV
              </Button>
              <Button variant="gradient" onClick={() => navigate("/app/timetable")} className="gap-2"><CalendarIcon className="w-4 h-4" /> View timetable</Button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { label: "Lectures placed", value: r.stats.totalEntries },
              { label: "Teachers used", value: r.stats.facultyAssigned },
              { label: "Rooms used", value: r.stats.roomsUsed },
              { label: "Need attention", value: errorCount },
            ].map(({ label, value }) => (
              <div key={label} className="text-center p-4 bg-muted/40 rounded-xl">
                <p className={`text-3xl font-bold ${label === "Need attention" && value > 0 ? "text-amber-600" : ""}`}>{value}</p>
                <p className="text-xs text-muted-foreground mt-1">{label}</p>
              </div>
            ))}
          </div>

          {r.engine && (
            <p className="text-xs text-muted-foreground">
              Engine: backtracking search ({r.engine.nodes.toLocaleString()} steps, {r.engine.restarts} restarts
              {r.engine.completeBySearch ? ", found a complete solution" : ", best effort"}) then genetic optimisation ({r.engine.generations} generations).
            </p>
          )}

          {r.adjustments && r.adjustments.length > 0 && (
            <div className="rounded-xl border border-primary/20 bg-primary/5 p-4 text-sm">
              <p className="font-semibold mb-1">Adjusted automatically so everything fits</p>
              <ul className="list-disc pl-5 text-muted-foreground space-y-0.5">
                {r.adjustments.map(a => <li key={a}>{a}</li>)}
              </ul>
            </div>
          )}

          {r.autoAssignments && r.autoAssignments.length > 0 && (
            <details className="rounded-xl border border-border p-4 text-sm">
              <summary className="cursor-pointer font-semibold">
                Teachers chosen automatically for {r.autoAssignments.length} subject group(s)
                <span className="font-normal text-muted-foreground"> · {autoPermanent} to permanent, {autoVisiting} to visiting</span>
              </summary>
              <ul className="mt-3 grid sm:grid-cols-2 gap-x-6 gap-y-1 text-muted-foreground">
                {r.autoAssignments.map((a, i) => (
                  <li key={i}>{a.subject} ({a.division}) → <span className="text-foreground">{a.faculty}</span>{a.facultyType === "visiting" ? " · visiting" : ""}</li>
                ))}
              </ul>
            </details>
          )}

          <div className="flex flex-wrap gap-3 text-sm">
            <Button variant="outline" size="sm" onClick={() => navigate("/app/reports")}>See lectures per professor →</Button>
          </div>
        </div>

        {errorIssues.length > 0 && (
          <div className="bg-card border border-amber-300 dark:border-amber-800 rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-lg">{errorIssues.length} thing{errorIssues.length === 1 ? "" : "s"} could not be arranged</h3>
                <p className="text-sm text-muted-foreground">
                  Everything else is in the timetable. These usually need a decision from you (e.g. a teacher's unavailable slots).
                </p>
              </div>
              <Button variant="outline" size="sm" onClick={() => setShowIssues(v => !v)}>{showIssues ? "Hide details" : "Show details"}</Button>
            </div>
            {!showIssues && (
              <ul className="text-sm space-y-1.5">
                {errorIssues.slice(0, 4).map(c => <li key={c.id} className="text-muted-foreground">• {c.description.split(". Because of this")[0]}</li>)}
                {errorIssues.length > 4 && <li className="text-muted-foreground">• and {errorIssues.length - 4} more…</li>}
              </ul>
            )}
            {showIssues && <ConflictPanel conflicts={conflicts} />}
          </div>
        )}
        {errorIssues.length === 0 && warningCount > 0 && (
          <details className="bg-card border border-border rounded-2xl p-5 text-sm">
            <summary className="cursor-pointer font-semibold">{warningCount} note{warningCount === 1 ? "" : "s"}</summary>
            <div className="mt-4"><ConflictPanel conflicts={conflicts} /></div>
          </details>
        )}
      </motion.div>
    );
  }

  // =====================================================================
  // DEFAULT state (pre-generation)
  // =====================================================================
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      className="space-y-6 max-w-5xl mx-auto"
    >
      {/* Header */}
      <div className="text-center space-y-2 sm:space-y-3 mb-4 sm:mb-8">
        <div className="hidden sm:flex w-16 h-16 mx-auto bg-primary/10 rounded-2xl items-center justify-center mb-4">
          <Zap className="w-8 h-8 text-primary" />
        </div>
        <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">Smart Timetable Generator</h2>
        <p className="text-sm sm:text-base text-muted-foreground max-w-xl mx-auto">
          One click → a full week with no teacher, room or class clashes.
        </p>
      </div>

      {/* ── ZONE 1: Readiness Check ── */}
      <div className="glass-card p-6 rounded-3xl space-y-5">
        <h3 className="font-semibold text-lg flex items-center gap-2">
          <CheckCircle2 className="w-5 h-5 text-primary" />
          System Readiness
        </h3>

        <div className="grid grid-cols-3 lg:grid-cols-5 gap-2 sm:gap-3">
          {readinessItems.map(({ label, count, warn, hint, icon: Icon }) => (
            <div
              key={label}
              className={`rounded-2xl border p-2.5 sm:p-4 text-center ${
                warn
                  ? "border-red-500/20 bg-red-500/5"
                  : "border-green-500/20 bg-green-500/5"
              }`}
            >
              <Icon className={`mx-auto mb-2 h-5 w-5 ${warn ? "text-red-500" : "text-green-600"}`} />
              <p className="text-2xl font-bold">{count}</p>
              <p className="text-xs font-semibold text-muted-foreground">{label}</p>
              <p className="text-xs text-muted-foreground mt-0.5 opacity-70">{hint}</p>
            </div>
          ))}
        </div>

        {/* Visiting faculty overload warning */}
        {visitingOverload.length > 0 && (
          <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-4 flex items-start gap-3">
            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            <div className="text-sm">
              <p className="font-semibold text-amber-700 dark:text-amber-400">Visiting faculty workload conflict</p>
              <p className="text-muted-foreground mt-0.5">
                {visitingOverload.map(f => f.name).join(", ")} — assigned subjects exceed their weekly limit.
                Their extra lectures will be blocked. Increase their limit or reduce lecture counts.
              </p>
            </div>
          </div>
        )}
      </div>

      <ExamTimetableNotice />
      <DivisionCoverageAlert />

      {/* ── ZONE 2: Will everything fit? (does the arithmetic, offers automatic fix) ── */}
      <CapacityPlanner />

      <WorkloadPanel />

      {/* ── ZONE 3: Generation Settings (collapsible) ── */}
      <div className="rounded-2xl border border-border overflow-hidden">
        <button
          onClick={() => setSettingsExpanded(!settingsExpanded)}
          className="w-full flex items-center justify-between p-5 bg-secondary/30 hover:bg-secondary/50 transition-colors"
        >
          <div className="flex items-center gap-3">
            <Settings2 className="w-4 h-4 text-muted-foreground" />
            <span className="font-medium text-sm">Generation Settings</span>
            <span className="text-xs text-muted-foreground">(optional)</span>
          </div>
          {settingsExpanded ? <ChevronUp className="w-4 h-4 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
        </button>

        <AnimatePresence>
          {settingsExpanded && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="overflow-hidden"
            >
              <div className="p-5 space-y-4">
                <div>
                  <p className="text-sm font-medium mb-3">Scheduling Strategy</p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {STRATEGY_OPTIONS.map(opt => (
                      <button
                        key={opt.value}
                        onClick={() => setStrategy(opt.value)}
                        className={`p-4 rounded-xl border text-left transition-all ${
                          strategy === opt.value
                            ? "border-primary bg-primary/5 ring-1 ring-primary/30"
                            : "border-border hover:border-primary/40 hover:bg-secondary/50"
                        }`}
                      >
                        <p className="font-semibold text-sm mb-1">{opt.label}</p>
                        <p className="text-xs text-muted-foreground">{opt.description}</p>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-primary/5 border border-primary/10 text-sm text-muted-foreground">
                  <strong className="text-foreground">Always enforced:</strong> Each subject only goes to its assigned faculty.
                  No faculty is ever in two years/divisions at the same time. No classroom or lab is double-booked.
                  No division has overlapping lectures. Theory lectures stay in the division's home classroom
                  (room size is not checked). Visiting faculty limits and lunch break are respected.
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* ── ZONE 4: BIG GENERATE BUTTON ── */}
      <div className="glass-card p-8 rounded-3xl">
        <div className="flex flex-col sm:flex-row items-center justify-between gap-6">
          <div>
            <h3 className="text-xl font-bold">Ready to generate?</h3>
            <p className="text-sm text-muted-foreground mt-1">
              {subjects.length} subjects · {activeFaculty.length} faculty · {timeSlots.filter(ts => ts.slotType === "lecture").length} lecture slots
            </p>
            <label className="flex items-center gap-2 text-sm mt-3 cursor-pointer select-none">
              <input type="checkbox" checked={autoAdjust} onChange={e => setAutoAdjust(e.target.checked)} className="w-4 h-4 accent-primary" />
              If something doesn't fit, adjust periods / limits automatically (you'll see what changed)
            </label>
            <button onClick={() => navigate("/app/wizard")} className="text-xs text-primary hover:underline mt-2 block">
              Only need to redo one day? Use the day-wise generator →
            </button>
          </div>
          <Button
            size="xl"
            variant="gradient"
            className="w-full sm:w-auto text-base font-bold px-10 py-4 shadow-xl shadow-primary/20 transition-all hover:scale-[1.02] active:scale-[0.98]"
            onClick={() => (splitSemesters(semesters, subjects).length > 0 || examsForGenerating(collegeConfig, semesters, isoDate(new Date())).length > 0 ? setAskDivisions(true) : handleGenerate())}
            disabled={!isReady}
          >
            <Zap className="w-5 h-5 mr-2 fill-current" />
            Generate Timetable
          </Button>
        </div>

        {!isReady && (
          <div className="mt-4 p-3 rounded-xl bg-amber-500/5 border border-amber-500/20 text-sm text-amber-700 dark:text-amber-400">
            <AlertTriangle className="w-4 h-4 inline mr-2" />
            Complete the readiness checklist above before generating.
          </div>
        )}
      </div>
      <DivisionModeDialog open={askDivisions} onOpenChange={setAskDivisions} onConfirm={choice => { setAskDivisions(false); handleGenerate(choice); }} />
    </motion.div>
  );
};

export default TimetableGeneratorV2;
