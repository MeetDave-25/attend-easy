import { useMemo, useState } from "react";
import { FileDown, FileSpreadsheet, ImageDown } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTimetableStore } from "@/store/timetableStore";
import { BRAND } from "@/components/shared/Brand";
import { buildWeek, defaultTerm, weekPdf, weekPng, weekSvg } from "@/lib/weeklySheet";
import { weekExcel } from "@/lib/timetableExcel";
import { dateOfWeekdayThisWeek, examOn } from "@/lib/dailyStatus";
import { saveFile } from "@/lib/fileSave";

const TERM_KEY = "ljcca_timetable_term";

/** Whole week, all semesters, on one page — the college's "PROPOSED TIME TABLE" — with PDF and image download. */
const WeeklySheet = () => {
  const { collegeConfig: config, timeSlots, semesters, subjects, classrooms, faculty, timetableEntries: entries } = useTimetableStore();
  const [term, setTerm] = useState(() => localStorage.getItem(TERM_KEY) || defaultTerm(semesters));
  const [busy, setBusy] = useState(false);
  const own = config.collegeName?.trim();
  const college = own && own !== "My College" && own !== BRAND.short ? own : BRAND.sheetTitle;
  const [showExams, setShowExams] = useState(true);
  /** Exams of the current week, by semester and day. */
  const examName = useMemo(() => {
    const names = new Map<string, string>();
    for (const day of config.workingDays) for (const s of semesters) {
      const exam = examOn(s.id, dateOfWeekdayThisWeek(day), config);
      if (exam) names.set(`${s.id}|${day}`, exam.name);
    }
    return names;
  }, [config, semesters]);
  const model = useMemo(() => buildWeek({ config, timeSlots, semesters, subjects, classrooms, faculty, entries }, college, term,
    showExams ? (id, day) => examName.get(`${id}|${day}`) : undefined),
  [config, timeSlots, semesters, subjects, classrooms, faculty, entries, college, term, showExams, examName]);
  const { svg } = useMemo(() => weekSvg(model), [model]);

  const download = async (kind: "pdf" | "png" | "xlsx") => {
    setBusy(true);
    try {
      const file = kind === "pdf" ? await weekPdf(model) : kind === "png" ? await weekPng(model) : weekExcel(model);
      await saveFile(`weekly-timetable.${kind}`, file, file.type);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not create the file"); }
    finally { setBusy(false); }
  };

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1">
          <Label htmlFor="sheet-term" className="text-xs">Term shown in the title</Label>
          <Input id="sheet-term" value={term} maxLength={40} className="w-56" onChange={e => { setTerm(e.target.value); localStorage.setItem(TERM_KEY, e.target.value); }} />
        </div>
        <Button onClick={() => void download("pdf")} disabled={busy} className="gap-2"><FileDown className="h-4 w-4" /> Download PDF</Button>
        <Button variant="outline" onClick={() => void download("xlsx")} disabled={busy} className="gap-2"><FileSpreadsheet className="h-4 w-4" /> Download Excel</Button>
        <Button variant="outline" onClick={() => void download("png")} disabled={busy} className="gap-2"><ImageDown className="h-4 w-4" /> Download image</Button>
      </div>
      {examName.size > 0 && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={showExams} onChange={e => setShowExams(e.target.checked)} />
          Show this week's exams (untick for the normal weekly timetable)
        </label>
      )}
      <div className="overflow-x-auto rounded-2xl border border-border bg-white">
        {/* Built by weekSvg, which escapes every name. */}
        <div style={{ minWidth: 1250 }} className="[&>svg]:block [&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} />
      </div>
    </section>
  );
};

export default WeeklySheet;
