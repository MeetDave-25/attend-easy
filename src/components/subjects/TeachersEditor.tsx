import { Plus, Trash2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTimetableStore } from "@/store/timetableStore";
import { evenSplit } from "@/lib/subjectTeachers";
import { nameWithAlias } from "@/lib/shortName";
import type { SubjectTeacher } from "@/types";
import { cn } from "@/lib/utils";

/**
 * Who teaches a subject:
 *  • no rows  → Auto (the generator picks a teacher)
 *  • one row  → that teacher takes every lecture
 *  • 2+ rows  → shared subject: each teacher has their own lectures per week (e.g. Unit 1–2 / Unit 3–5)
 */
const TeachersEditor = ({ rows, total, onChange }: { rows: SubjectTeacher[]; total: number; onChange: (rows: SubjectTeacher[]) => void }) => {
  const faculty = useTimetableStore(s => s.faculty).filter(f => f.status === "active");
  const shared = rows.length > 1;
  const sum = rows.reduce((n, r) => n + (Number(r.lectures) || 0), 0);

  const rebalance = (list: SubjectTeacher[]) => {
    if (list.length < 2) return list.map(r => ({ ...r, lectures: total }));
    const split = evenSplit(total, list.length);
    return list.map((r, i) => ({ ...r, lectures: split[i] }));
  };
  const set = (i: number, patch: Partial<SubjectTeacher>) => onChange(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const add = () => {
    const used = new Set(rows.map(r => r.facultyId));
    const next = faculty.find(f => !used.has(f.id));
    onChange(rebalance([...rows, { facultyId: next?.id || "", lectures: 0 }]));
  };
  const remove = (i: number) => onChange(rebalance(rows.filter((_, k) => k !== i)));

  return (
    <div className="space-y-2.5">
      <Label className="flex items-center gap-1.5">
        <Users className="h-4 w-4 text-primary" /> {shared ? "Teachers (shared subject)" : "Teacher"}
      </Label>

      {rows.length === 0 && (
        <p className="rounded-xl border border-dashed border-border p-3 text-xs text-muted-foreground">
          <strong className="text-foreground">Auto</strong> — the generator picks one teacher per division from those who can teach it
          (Faculty → Subjects can teach). Permanent faculty first; visiting faculty only up to the lectures they asked for.
        </p>
      )}

      {rows.map((row, i) => (
        <div key={i} className={cn("rounded-xl border border-border p-2.5 space-y-2", shared && "bg-muted/30")}>
          <div className="flex items-center gap-2">
            <select
              value={row.facultyId}
              onChange={e => set(i, { facultyId: e.target.value })}
              className="h-10 min-w-0 flex-1 rounded-xl border border-input bg-background px-3 text-sm"
              aria-label={`Teacher ${i + 1}`}
            >
              <option value="">Select teacher…</option>
              {faculty.map(f => (
                <option key={f.id} value={f.id} disabled={rows.some((r, k) => k !== i && r.facultyId === f.id)}>
                  {nameWithAlias(f)}{f.type === "visiting" ? " (visiting)" : ""}
                </option>
              ))}
            </select>
            <Button type="button" variant="ghost" size="icon" onClick={() => remove(i)} aria-label="Remove teacher">
              <Trash2 className="h-4 w-4 text-red-500" />
            </Button>
          </div>
          {shared && (
            <div className="grid grid-cols-[110px_1fr] gap-2">
              <div className="space-y-1">
                <span className="text-[11px] text-muted-foreground">Lectures / week</span>
                <Input type="number" min={1} max={total} value={row.lectures || ""} onChange={e => set(i, { lectures: Math.max(0, parseInt(e.target.value) || 0) })} />
              </div>
              <div className="space-y-1">
                <span className="text-[11px] text-muted-foreground">Part / units (optional)</span>
                <Input value={row.note || ""} maxLength={40} placeholder={i === 0 ? "e.g. Unit 1–2" : "e.g. Unit 3–5"} onChange={e => set(i, { note: e.target.value })} />
              </div>
            </div>
          )}
        </div>
      ))}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={add} disabled={faculty.length <= rows.length}>
          <Plus className="h-4 w-4" /> {rows.length === 0 ? "Pick a teacher" : "Add another teacher"}
        </Button>
        {shared && (
          <span className={cn("text-xs font-semibold", sum === total ? "text-emerald-700 dark:text-emerald-400" : "text-red-600")}>
            {sum} of {total} lectures shared{sum === total ? " ✓" : ""}
          </span>
        )}
      </div>
      {rows.length === 1 && <p className="text-xs text-muted-foreground">This teacher takes all {total} lectures a week. Add another teacher to split the subject (e.g. by units).</p>}
      {shared && <p className="text-xs text-muted-foreground">Each teacher gets exactly their lectures in every division (and in every batch for practicals).</p>}
    </div>
  );
};

export default TeachersEditor;
