import { useMemo, useState } from "react";
import { CalendarX2, UserCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useTimetableStore } from "@/store/timetableStore";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatTime, timeToMinutes } from "@/lib/utils";
import EmptyState from "@/components/shared/EmptyState";
import { TimetableEntry } from "@/types";
import { examOn, facultyAttendanceOn, isoDate } from "@/lib/dailyStatus";
import { facultyAvailableAt } from "@/lib/facultyAvailability";
import LeaveApplications from "./LeaveApplications";
import { leaveTypeLabel } from "@/lib/leave";

const weekdayOf = (iso: string) => new Date(`${iso}T00:00`).toLocaleDateString("en-US", { weekday: "long" });
const prettyDate = (iso: string) => new Date(`${iso}T00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const today = () => new Date().toISOString().slice(0, 10);

/**
 * Leave for one date + a substitute teacher for each lecture that day.
 * Suggested substitutes are free at that time (no lecture of their own then),
 * not on leave that day, and preferably teach the same subject.
 */
const LeaveSubstitutes = () => {
  const {
    faculty, subjects, classrooms, semesters, timetableEntries, leaveEntries, substitutions,
    addLeave, deleteLeave, addSubstitution, removeSubstitution, collegeConfig,
  } = useTimetableStore();
  const [facultyId, setFacultyId] = useState("");
  const [date, setDate] = useState(today());
  const [reason, setReason] = useState("");

  const dateLeaves = useMemo(() => leaveEntries
    .filter(l => l.status === "approved" && /^\d{4}-\d{2}-\d{2}/.test(l.date))
    .sort((a, b) => a.date.localeCompare(b.date)), [leaveEntries]);

  const holidayOn = (iso: string) => collegeConfig.holidays?.find(h => h.date === iso);

  const lecturesOf = (fid: string, iso: string) => timetableEntries
    .filter(e => (e.replacementFacultyId || e.facultyId) === fid && e.day === weekdayOf(iso) && !examOn(e.semesterId, iso, collegeConfig))
    .sort((a, b) => a.startTime.localeCompare(b.startTime));

  /** Teachers free at this lecture's time on that date, best first. */
  const candidatesFor = (entry: TimetableEntry, iso: string) => {
    const s = timeToMinutes(entry.startTime), e = timeToMinutes(entry.endTime);
    const onLeave = new Set(leaveEntries.filter(l => l.status === "approved" && l.date.slice(0, 10) === iso).map(l => l.facultyId));
    const busyBySub = new Set(substitutions.filter(x => x.date === iso && x.entryId !== entry.id).map(x => {
      const other = timetableEntries.find(t => t.id === x.entryId);
      return other && timeToMinutes(other.startTime) < e && s < timeToMinutes(other.endTime) ? x.substituteFacultyId : "";
    }));
    return faculty
      .filter(f => f.status === "active" && f.id !== entry.facultyId && !onLeave.has(f.id) && !busyBySub.has(f.id))
      // Only teachers who are in college that day and at that time (their days + time in / out).
      .filter(f => facultyAvailableAt(f, { id: entry.timeSlotId, day: entry.day, startTime: entry.startTime, endTime: entry.endTime }))
      .filter(f => !timetableEntries.some(t =>
        // Lectures of a semester with exams do not take place, so that teacher is free.
        (t.replacementFacultyId || t.facultyId) === f.id && t.day === entry.day && !examOn(t.semesterId, iso, collegeConfig) &&
        timeToMinutes(t.startTime) < e && s < timeToMinutes(t.endTime)))
      .map(f => ({
        f,
        teachesSubject: f.subjectIds?.includes(entry.subjectId) ?? false,
        load: timetableEntries.filter(t => (t.replacementFacultyId || t.facultyId) === f.id).length,
      }))
      .sort((a, b) => Number(b.teachesSubject) - Number(a.teachesSubject)
        || Number(a.f.type === "visiting") - Number(b.f.type === "visiting")
        || a.load - b.load);
  };

  const addLeaveNow = () => {
    if (!facultyId || !date) return toast.error("Pick a teacher and a date");
    if (dateLeaves.some(l => l.facultyId === facultyId && l.date === date)) return toast.info("That leave is already added");
    addLeave({ facultyId, date, reason: reason.trim() || "Leave", status: "approved" });
    const n = lecturesOf(facultyId, date).length;
    toast.success(n ? `Leave added. ${n} lecture(s) need a substitute.` : "Leave added. No lectures that day.");
    setReason("");
  };

  const label = (e: TimetableEntry) => {
    const sub = subjects.find(s => s.id === e.subjectId);
    const sem = semesters.find(s => s.id === e.semesterId);
    const div = sem?.divisions.find(d => d.id === e.divisionId);
    const room = classrooms.find(r => r.id === e.classroomId);
    return `${sub?.name || "Lecture"} · Sem ${sem?.number ?? "?"}-${div?.name ?? "?"}${e.batch ? ` ${e.batch}` : ""} · Room ${room?.roomNumber || "—"}`;
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="section-title">Leave &amp; Substitutes</h2>
        <p className="section-subtitle">Approve teachers' leave applications, mark leave yourself, then pick a free teacher for each lecture.</p>
      </div>

      <LeaveApplications />

      {(() => {
        const iso = isoDate(new Date());
        const att = facultyAttendanceOn(faculty, iso, leaveEntries);
        const absent = att.filter(a => !a.present);
        const uncovered = absent.reduce((n, a) => n + lecturesOf(a.faculty.id, iso)
          .filter(e => !substitutions.some(x => x.date === iso && x.entryId === e.id)).length, 0);
        return (
          <div className="bg-card border border-border rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-semibold">Teacher attendance today</p>
                <p className="text-sm text-muted-foreground">{prettyDate(iso)} · teachers on leave are marked absent automatically</p>
              </div>
              <div className="flex gap-2 text-sm">
                <span className="rounded-full bg-emerald-100 px-3 py-1 font-semibold text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">{att.length - absent.length} present</span>
                <span className="rounded-full bg-red-100 px-3 py-1 font-semibold text-red-700 dark:bg-red-900/40 dark:text-red-300">{absent.length} absent</span>
                {uncovered > 0 && <span className="rounded-full bg-amber-100 px-3 py-1 font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">{uncovered} lecture(s) without substitute</span>}
              </div>
            </div>
            {absent.length > 0 && (
              <ul className="mt-3 flex flex-wrap gap-2">
                {absent.map(a => (
                  <li key={a.faculty.id} className="rounded-full border border-border px-3 py-1 text-xs">
                    <span className="font-semibold">{a.faculty.name}</span> <span className="text-muted-foreground">· {a.reason || "Leave"}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })()}

      <div className="bg-card border border-border rounded-2xl p-5 grid gap-3 md:grid-cols-[1fr_180px_1fr_auto] md:items-end">
        <div className="space-y-1.5">
          <Label>Teacher</Label>
          <Select value={facultyId} onValueChange={setFacultyId}>
            <SelectTrigger><SelectValue placeholder="Select teacher" /></SelectTrigger>
            <SelectContent>
              {faculty.map(f => <SelectItem key={f.id} value={f.id}>{f.name}{f.type === "visiting" ? " (visiting)" : ""}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Date</Label>
          <Input type="date" value={date} onChange={e => setDate(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>Reason (optional)</Label>
          <Input value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. Medical, Exam duty" />
        </div>
        <Button onClick={addLeaveNow} className="gap-2"><CalendarX2 className="w-4 h-4" /> Add leave</Button>
      </div>

      {dateLeaves.length === 0 ? (
        <EmptyState icon={UserCheck} title="No leave added" description="When a teacher is on leave, add it here. You'll see their lectures that day and who is free to take each one." />
      ) : (
        <div className="space-y-4">
          {dateLeaves.map(leave => {
            const teacher = faculty.find(f => f.id === leave.facultyId);
            const lectures = lecturesOf(leave.facultyId, leave.date);
            const holiday = holidayOn(leave.date);
            const covered = lectures.filter(e => substitutions.some(x => x.date === leave.date && x.entryId === e.id)).length;
            return (
              <div key={leave.id} className="bg-card border border-border rounded-2xl p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold">{teacher?.name || "Unknown teacher"} · {prettyDate(leave.date)}</p>
                    <p className="text-sm text-muted-foreground">
                      {leave.leaveType ? `${leaveTypeLabel(leave.leaveType)} · ` : ""}{leave.reason} · {holiday ? `College holiday (${holiday.name}) — no lectures` : lectures.length === 0 ? "No lectures that day" : `${covered} of ${lectures.length} lecture(s) covered`}
                    </p>
                  </div>
                  <Button variant="ghost" size="sm" className="text-red-500 gap-1.5" onClick={() => {
                    substitutions.filter(x => x.date === leave.date && x.originalFacultyId === leave.facultyId).forEach(x => removeSubstitution(x.id));
                    deleteLeave(leave.id);
                  }}>
                    <Trash2 className="w-4 h-4" /> Remove leave
                  </Button>
                </div>

                {!holiday && lectures.length > 0 && (
                  <ul className="mt-4 divide-y divide-border">
                    {lectures.map(entry => {
                      const current = substitutions.find(x => x.date === leave.date && x.entryId === entry.id);
                      const options = candidatesFor(entry, leave.date);
                      return (
                        <li key={entry.id} className="py-3 flex flex-col md:flex-row md:items-center gap-3">
                          <div className="md:w-40 text-sm font-medium tabular-nums">{formatTime(entry.startTime)} – {formatTime(entry.endTime)}</div>
                          <div className="flex-1 text-sm text-muted-foreground">{label(entry)}</div>
                          <div className="md:w-72">
                            <Select
                              value={current?.substituteFacultyId || "none"}
                              onValueChange={v => {
                                if (v === "none") { if (current) removeSubstitution(current.id); return; }
                                addSubstitution({ date: leave.date, entryId: entry.id, originalFacultyId: leave.facultyId, substituteFacultyId: v });
                                toast.success(`${faculty.find(f => f.id === v)?.name} will take this lecture`);
                              }}
                            >
                              <SelectTrigger className={current ? "border-emerald-500/50" : "border-amber-500/50"}>
                                <SelectValue placeholder="Choose substitute" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="none">No substitute — lecture removed (teacher absent)</SelectItem>
                                {current && !options.some(o => o.f.id === current.substituteFacultyId) && (
                                  <SelectItem value={current.substituteFacultyId}>{faculty.find(f => f.id === current.substituteFacultyId)?.name}</SelectItem>
                                )}
                                {options.map(({ f, teachesSubject, load }) => (
                                  <SelectItem key={f.id} value={f.id}>
                                    {f.name}{teachesSubject ? " · teaches this" : ""}{f.type === "visiting" ? " · visiting" : ""} · {load}/wk
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            {options.length === 0 && !current && <p className="text-xs text-amber-600 mt-1">Nobody is free at this time.</p>}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default LeaveSubstitutes;
