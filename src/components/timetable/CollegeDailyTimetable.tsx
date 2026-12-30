import { useMemo, useState } from "react";
import { useTimetableStore } from "@/store/timetableStore";
import { TimetableEntry } from "@/types";
import { formatTime } from "@/lib/utils";
import CellDetailModal from "./CellDetailModal";
import { dateOfWeekdayThisWeek, lectureStateOn } from "@/lib/dailyStatus";
import { shortName } from "@/lib/shortName";

interface CollegeDailyTimetableProps {
  viewType: "student" | "faculty";
  semesterId: string;
  day: string;
  divisionFilterId?: string;
  facultyFilterId?: string;
}

const CollegeDailyTimetable = ({
  viewType,
  semesterId,
  day,
  divisionFilterId = "all",
  facultyFilterId = "all",
}: CollegeDailyTimetableProps) => {
  const { timetableEntries, timeSlots, semesters, subjects, faculty, classrooms, leaveEntries, substitutions, collegeConfig } = useTimetableStore();
  const weekDate = dateOfWeekdayThisWeek(day);
  const [selectedEntry, setSelectedEntry] = useState<TimetableEntry | null>(null);

  const semester = semesters.find((item) => item.id === semesterId);
  const divisions = useMemo(() => {
    if (!semester) return [];
    return divisionFilterId === "all"
      ? semester.divisions
      : semester.divisions.filter((division) => division.id === divisionFilterId);
  }, [semester, divisionFilterId]);

  const slots = useMemo(() => timeSlots
    .filter((slot) => slot.day === day)
    .sort((left, right) => left.order - right.order || left.startTime.localeCompare(right.startTime)), [timeSlots, day]);

  const entriesForDay = useMemo(() => timetableEntries.filter((entry) =>
    entry.semesterId === semesterId &&
    entry.day === day &&
    (facultyFilterId === "all" || entry.facultyId === facultyFilterId)
  ), [timetableEntries, semesterId, day, facultyFilterId]);

  if (!semester || divisions.length === 0) {
    return <div className="p-6 text-sm text-muted-foreground">No divisions are available for this timetable.</div>;
  }

  /** All lectures of a division in a period (several when batches run parallel practicals). */
  const getEntries = (slotId: string, divisionId: string) =>
    entriesForDay.filter((entry) => entry.timeSlotId === slotId && entry.divisionId === divisionId)
      .sort((a, b) => (a.batch || "").localeCompare(b.batch || ""));
  const getEntry = (slotId: string, divisionId: string) => getEntries(slotId, divisionId)[0];

  // Show only the part of the day that is used: from the first lecture to the last one.
  const usedIdx = slots
    .map((slot, i) => (divisions.some((d) => getEntry(slot.id, d.id)) ? i : -1))
    .filter((i) => i >= 0);
  const visibleSlots = usedIdx.length
    ? slots.slice(Math.min(...usedIdx), Math.max(...usedIdx) + 1)
    : [];

  if (visibleSlots.length === 0) {
    return <div className="p-8 text-center text-sm text-muted-foreground">No lectures on {day} for this selection.</div>;
  }

  return (
    <>
      <div className="overflow-x-auto">
        <table className="min-w-full border-collapse text-sm">
          <thead>
            <tr className="bg-secondary/40">
              <th rowSpan={2} className="min-w-32 border border-border px-3 py-3 text-center font-bold">Lecture / Time</th>
              <th colSpan={divisions.length} className="border border-border px-3 py-3 text-center text-base font-bold">
                Year {semester.year} · Semester {semester.number}
              </th>
            </tr>
            <tr className="bg-secondary/25">
              {divisions.map((division) => (
                <th key={division.id} className="min-w-44 border border-border px-3 py-2 text-center font-semibold">
                  Division {division.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleSlots.map((slot) => {
              const isBreak = slot.slotType === "break" || slot.slotType === "lunch";
              return (
                <tr key={slot.id}>
                  <td className="border border-border bg-muted/20 px-3 py-4 text-center font-semibold whitespace-nowrap">
                    {formatTime(slot.startTime)}<br />
                    <span className="text-xs text-muted-foreground">to</span><br />
                    {formatTime(slot.endTime)}
                  </td>
                  {isBreak ? (
                    <td colSpan={divisions.length} className="border border-border bg-muted/40 px-3 py-4 text-center font-bold tracking-widest text-muted-foreground uppercase">
                      {slot.slotType === "lunch" ? "Lunch Break" : "Break"}
                    </td>
                  ) : divisions.map((division) => {
                    const cellEntries = getEntries(slot.id, division.id);
                    const entry = cellEntries[0];
                    if (!entry) return <td key={division.id} className="h-24 border border-border bg-background" />;
                    if (cellEntries.length > 1) {
                      return (
                        <td key={division.id} className="h-24 border border-border p-1.5 align-middle">
                          <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${Math.min(cellEntries.length, 3)}, minmax(0, 1fr))` }}>
                            {cellEntries.map((e) => {
                              const sub = subjects.find((item) => item.id === e.subjectId);
                              const t = faculty.find((item) => item.id === e.facultyId);
                              const rm = classrooms.find((item) => item.id === e.classroomId);
                              return (
                                <button key={e.id} type="button" onClick={() => setSelectedEntry(e)}
                                  className="rounded-md bg-muted/40 p-1.5 text-center text-xs hover:bg-primary/10">
                                  <span className="block font-bold">{e.batch || "All"}</span>
                                  {viewType !== "student" && <span className="block truncate" title={sub?.name}>{shortName(sub)}</span>}
                                  {viewType !== "student" && <span className="block truncate text-muted-foreground" title={t?.name}>{shortName(t)}</span>}
                                  <span className="block text-muted-foreground">{rm?.roomNumber}</span>
                                </button>
                              );
                            })}
                          </div>
                        </td>
                      );
                    }

                    const subject = subjects.find((item) => item.id === entry.subjectId);
                    const teacher = faculty.find((item) => item.id === entry.facultyId);
                    const room = classrooms.find((item) => item.id === entry.classroomId);
                    // This week's real status: teacher on leave → removed, unless a substitute takes it.
                    const st = lectureStateOn(entry, weekDate, { leaves: leaveEntries, substitutions, config: collegeConfig });
                    const subName = st.state === "substitute" ? shortName(faculty.find((f) => f.id === st.substituteId)) || undefined : undefined;
                    return (
                      <td key={division.id} className={`h-24 border border-border p-2 align-middle ${st.state === "cancelled" || st.state === "holiday" ? "bg-red-50/60 dark:bg-red-950/20" : ""}`}>
                        <button
                          type="button"
                          onClick={() => setSelectedEntry(entry)}
                          className="h-full w-full rounded-lg p-2 text-center transition-colors hover:bg-primary/10 focus:outline-none focus:ring-2 focus:ring-primary/40"
                        >
                          {st.state === "cancelled" || st.state === "holiday" || st.state === "exam" ? (
                            <span className="block space-y-1">
                              <span className="block font-semibold line-through opacity-60">{subject?.name || "Subject"}</span>
                              <span className="block text-xs font-semibold text-[hsl(350_80%_44%)]">{st.state === "holiday" ? `Holiday · ${st.name}` : st.state === "exam" ? `${st.name} · no lecture` : `Removed · ${teacher?.name || "teacher"} absent`}</span>
                            </span>
                          ) : viewType === "student" ? (
                            <span className="block">
                              <span className="text-base font-semibold">Room No. {room?.roomNumber || "—"}</span>
                              {subName && <span className="block text-xs text-amber-700 dark:text-amber-400">Substitute: {subName}</span>}
                            </span>
                          ) : (
                            <span className="block space-y-1">
                              <span className="block font-bold leading-tight" title={subject?.name}>{shortName(subject, "Subject")}{entry.batch ? ` · ${entry.batch}` : ""}</span>
                              <span className="block text-xs text-muted-foreground">
                                {subName ? <><span className="line-through">{shortName(teacher)}</span> → <span className="font-semibold text-amber-700 dark:text-amber-400">{subName}</span></> : <span title={teacher?.name}>{shortName(teacher, "Teacher not assigned")}</span>}
                              </span>
                              <span className="block text-xs text-muted-foreground">Room No. {room?.roomNumber || "—"}</span>
                            </span>
                          )}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {selectedEntry && (
        <CellDetailModal entry={selectedEntry} isOpen onClose={() => setSelectedEntry(null)} />
      )}
    </>
  );
};

export default CollegeDailyTimetable;
