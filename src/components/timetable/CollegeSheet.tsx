import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, FileSpreadsheet, ImageDown, Printer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useTimetableStore } from "@/store/timetableStore";
import { BRAND } from "@/components/shared/Brand";
import { buildSheet, sheetPng, sheetsHtml, sheetSvg } from "@/lib/collegeSheet";
import { dateOfWeekdayThisWeek, isoDate, weekdayOf } from "@/lib/dailyStatus";
import { dailyExcel } from "@/lib/timetableExcel";
import { printHtml, saveFile } from "@/lib/fileSave";

const shift = (iso: string, days: number) => { const d = new Date(`${iso}T00:00`); d.setDate(d.getDate() + days); return isoDate(d); };

/** The college's official daily "Class Timetable" page: all semesters together, for one date. */
const CollegeSheet = () => {
  const { collegeConfig: config, timeSlots, semesters, subjects, classrooms, timetableEntries: entries, leaveEntries: leaves, substitutions } = useTimetableStore();
  const working = config.workingDays;
  /** Next working day in a direction (skips Sunday). */
  const step = (iso: string, dir: 1 | -1) => { let d = iso; for (let i = 0; i < 7; i++) { d = shift(d, dir); if (working.includes(weekdayOf(d))) return d; } return iso; };
  const [date, setDate] = useState(() => { const today = isoDate(new Date()); return working.includes(weekdayOf(today)) ? today : step(today, 1); });

  const data = useMemo(() => ({ config, timeSlots, semesters, subjects, classrooms, entries, leaves, substitutions }),
    [config, timeSlots, semesters, subjects, classrooms, entries, leaves, substitutions]);
  const names = useMemo(() => {
    const own = config.collegeName?.trim();
    return { college: own && own !== "My College" && own !== BRAND.short ? own : BRAND.full, programme: BRAND.programme };
  }, [config.collegeName]);
  const model = useMemo(() => buildSheet(data, date, names), [data, date, names]);
  const { svg, width } = useMemo(() => sheetSvg(model), [model]);

  const downloadImage = async () => {
    try { await saveFile(`timetable-${weekdayOf(date).toLowerCase()}-${date}.png`, await sheetPng(model), "image/png"); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not create the image"); }
  };
  const weekModels = () => working.map(d => buildSheet(data, dateOfWeekdayThisWeek(d, new Date(`${date}T00:00`)), names));
  /** All days of the week, one tab each, opening on the chosen day. */
  const downloadExcel = async () => {
    try { await saveFile(`daily-timetable-${date}.xlsx`, dailyExcel(weekModels(), Math.max(0, working.indexOf(weekdayOf(date))))); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not create the Excel file"); }
  };
  const print = async (week: boolean) => {
    const models = week ? weekModels() : [model];
    if (!(await printHtml(sheetsHtml(models, "Class Timetable"), `timetable-${week ? "week" : date}`))) toast.error("Allow pop-ups to print");
  };

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" onClick={() => setDate(step(date, -1))} aria-label="Previous day"><ChevronLeft className="h-4 w-4" /></Button>
          <Input type="date" value={date} onChange={e => { if (e.target.value) setDate(e.target.value); }} className="w-40" aria-label="Timetable date" />
          <Button variant="outline" size="icon" onClick={() => setDate(step(date, 1))} aria-label="Next day"><ChevronRight className="h-4 w-4" /></Button>
        </div>
        <Button onClick={() => void downloadImage()} className="gap-2"><ImageDown className="h-4 w-4" /> Download image</Button>
        <Button variant="outline" onClick={() => void downloadExcel()} className="gap-2"><FileSpreadsheet className="h-4 w-4" /> Download Excel</Button>
        <Button variant="outline" onClick={() => void print(false)} className="gap-2"><Printer className="h-4 w-4" /> Print this day</Button>
        <Button variant="outline" onClick={() => void print(true)} className="gap-2"><Printer className="h-4 w-4" /> Print full week</Button>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-border bg-white">
        {/* Built by sheetSvg, which escapes every name. */}
        <div style={{ minWidth: 760, maxWidth: width }} className="[&>svg]:block [&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} />
      </div>
    </section>
  );
};

export default CollegeSheet;
