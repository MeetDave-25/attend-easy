import { useState } from "react";
import { GraduationCap, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTimetableStore } from "@/store/timetableStore";
import { isoDate } from "@/lib/dailyStatus";
import { cn, generateId } from "@/lib/utils";
import type { ExamPeriod } from "@/types";

const pretty = (iso: string) => new Date(`${iso}T00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

/** Admin: pause a semester's lectures for exams or a break. The timetable itself does not change. */
const ExamPeriods = () => {
  const { collegeConfig, updateCollegeConfig, semesters, addNotification } = useTimetableStore();
  const today = isoDate(new Date());
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState("");
  const [name, setName] = useState("Exam");
  const periods = (collegeConfig.examPeriods || []).filter(p => p.to >= today).sort((a, b) => a.from.localeCompare(b.from));
  const semName = (id: string) => `Sem ${semesters.find(s => s.id === id)?.number ?? "?"}`;
  const save = (list: ExamPeriod[]) => updateCollegeConfig({ examPeriods: list });

  const add = () => {
    if (picked.length === 0) return toast.error("Choose the semester");
    if (!from || !to) return toast.error("Choose the first and last date");
    if (to < from) return toast.error("The last date must be on or after the first date");
    const label = name.trim() || "Exam";
    save([...(collegeConfig.examPeriods || []), ...picked.map(semesterId => ({ id: generateId(), semesterId, from, to, name: label }))]);
    addNotification({
      type: "lecture_changed", forRole: "all",
      title: `${picked.map(semName).join(", ")}: ${label}`,
      message: `No lectures from ${pretty(from)} to ${pretty(to)}. Other semesters continue as usual.`,
    });
    toast.success("Saved. These lectures are paused on those dates and come back by themselves.");
    setOpen(false); setPicked([]); setTo("");
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card p-4">
        <GraduationCap className="h-5 w-5 shrink-0 text-primary" />
        <div className="min-w-0 flex-1 basis-52">
          <p className="font-semibold">Exams and breaks</p>
          {periods.length === 0
            ? <p className="text-sm text-muted-foreground">Pause one semester's lectures for its exam dates.</p>
            : <ul className="mt-1 space-y-1">{periods.map(p => (
              <li key={p.id} className="flex items-center gap-2 text-sm">
                <span><strong>{semName(p.semesterId)}</strong> · {p.name} · {pretty(p.from)} – {pretty(p.to)}{p.from <= today ? <span className="ml-1 font-semibold text-amber-700 dark:text-amber-400">(now)</span> : ""}</span>
                <button type="button" aria-label={`Remove ${semName(p.semesterId)} ${p.name}`} onClick={() => { save((collegeConfig.examPeriods || []).filter(x => x.id !== p.id)); toast.success("Removed. The lectures are back."); }}
                  className="grid h-8 w-8 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
              </li>))}</ul>}
        </div>
        <Button variant="outline" onClick={() => setOpen(true)} className="gap-2"><Plus className="h-4 w-4" /> Add exam dates</Button>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Exam or break</DialogTitle>
            <DialogDescription>Lectures of this semester do not take place on these dates. After the last date they continue automatically.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>Semester</Label>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Semesters">
                {[...semesters].filter(s => s.isActive !== false).sort((a, b) => a.number - b.number).map(s => {
                  const on = picked.includes(s.id);
                  return <button key={s.id} type="button" aria-pressed={on} onClick={() => setPicked(on ? picked.filter(x => x !== s.id) : [...picked, s.id])}
                    className={cn("rounded-lg border px-3 py-2 text-sm font-semibold", on ? "border-primary bg-primary text-primary-foreground" : "border-border")}>Sem {s.number}</button>;
                })}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5"><Label htmlFor="ex-from">First date</Label><Input id="ex-from" type="date" value={from} onChange={e => setFrom(e.target.value)} /></div>
              <div className="space-y-1.5"><Label htmlFor="ex-to">Last date</Label><Input id="ex-to" type="date" value={to} min={from} onChange={e => setTo(e.target.value)} /></div>
            </div>
            <div className="space-y-1.5"><Label htmlFor="ex-name">Shown as</Label><Input id="ex-name" value={name} maxLength={16} onChange={e => setName(e.target.value)} placeholder="Exam" /></div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={add}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

export default ExamPeriods;
