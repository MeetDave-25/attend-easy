import { AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useTimetableStore } from "@/store/timetableStore";
import { addDivision, findEmptyDivisions } from "@/lib/divisionCoverage";

/**
 * Warns when a division has no subjects (e.g. Sem 4 has Div A and B but every subject says "A"),
 * so it would get no timetable. One tap teaches those subjects to that division too.
 */
const DivisionCoverageAlert = () => {
  const { subjects, semesters, updateSubject } = useTimetableStore();
  const empty = findEmptyDivisions(subjects, semesters);
  if (empty.length === 0) return null;

  const fix = (i: number) => {
    const e = empty[i];
    e.subjects.forEach(s => updateSubject(s.id, { division: addDivision(s.division, e.division, e.semester) }));
    toast.success(`Sem ${e.semester.number} · Div ${e.division} now has the same ${e.subjects.length} subjects as Div ${e.from.join(", ")}. Generate again to get its timetable.`);
  };

  return (
    <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/20">
      <p className="flex items-center gap-2 font-semibold text-amber-900 dark:text-amber-300">
        <AlertTriangle className="h-4 w-4" /> {empty.length === 1 ? "A division has no subjects" : `${empty.length} divisions have no subjects`}
      </p>
      <p className="mt-1 text-sm text-muted-foreground">They get no timetable. Usually the subjects were entered for Division A only.</p>
      <ul className="mt-3 space-y-2">
        {empty.map((e, i) => (
          <li key={`${e.semester.id}-${e.division}`} className="flex flex-wrap items-center gap-2 rounded-xl bg-card p-3 text-sm">
            <span className="min-w-0 flex-1">
              <strong>Sem {e.semester.number} · Div {e.division}</strong>
              <span className="block text-xs text-muted-foreground">
                Div {e.from.join(", ")} has {e.subjects.length} subject{e.subjects.length === 1 ? "" : "s"}. Teach them to Div {e.division} too (same teachers — you can change a teacher afterwards).
              </span>
            </span>
            <Button size="sm" onClick={() => fix(i)}>Use for Div {e.division}</Button>
          </li>
        ))}
      </ul>
    </div>
  );
};

export default DivisionCoverageAlert;
