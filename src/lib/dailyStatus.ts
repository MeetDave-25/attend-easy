import type { LeaveEntry, Substitution, TimetableEntry, CollegeConfig, Faculty } from '@/types';

/** "2026-12-12" for a Date, in local time. */
export const isoDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const weekdayOf = (iso: string) => new Date(`${iso}T00:00`).toLocaleDateString('en-US', { weekday: 'long' });

/** Date of the given weekday in the current week (Mon–Sun) — used to show "this week" status. */
export const dateOfWeekdayThisWeek = (weekday: string, ref = new Date()) => {
  const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const target = names.indexOf(weekday);
  if (target < 0) return isoDate(ref);
  const mondayOffset = (ref.getDay() + 6) % 7; // days since Monday
  const monday = new Date(ref); monday.setDate(ref.getDate() - mondayOffset);
  const d = new Date(monday); d.setDate(monday.getDate() + ((target + 6) % 7));
  return isoDate(d);
};

/** Approved leave for a teacher on a date (teacher is ABSENT that day). */
export const leaveOn = (facultyId: string, iso: string, leaves: LeaveEntry[]) =>
  leaves.find(l => l.facultyId === facultyId && l.status === 'approved' && l.date.slice(0, 10) === iso);

/** Exam or break of a semester on a date: its lectures do not take place. */
export const examOn = (semesterId: string, iso: string, config: Pick<CollegeConfig, 'examPeriods'>) =>
  config.examPeriods?.find(x => x.semesterId === semesterId && x.from <= iso && iso <= x.to);

export type LectureState =
  | { state: 'normal' }
  | { state: 'holiday'; name: string }
  | { state: 'exam'; name: string }                  // this semester has exams / a break
  | { state: 'cancelled'; reason: string }          // teacher absent, nobody covering
  | { state: 'substitute'; substituteId: string };  // covered by another teacher

/**
 * What actually happens to a weekly-timetable lecture on a specific date.
 * A teacher's leave automatically removes their lectures that day unless a substitute is assigned.
 */
export function lectureStateOn(
  entry: TimetableEntry, iso: string,
  ctx: { leaves: LeaveEntry[]; substitutions: Substitution[]; config: Pick<CollegeConfig, 'holidays' | 'examPeriods'> },
): LectureState {
  const holiday = ctx.config.holidays?.find(h => h.date === iso);
  if (holiday) return { state: 'holiday', name: holiday.name };
  const exam = examOn(entry.semesterId, iso, ctx.config);
  if (exam) return { state: 'exam', name: exam.name };
  const sub = ctx.substitutions.find(s => s.date === iso && s.entryId === entry.id);
  if (sub) return { state: 'substitute', substituteId: sub.substituteFacultyId };
  const leave = leaveOn(entry.replacementFacultyId || entry.facultyId, iso, ctx.leaves);
  if (leave) return { state: 'cancelled', reason: leave.reason || 'Teacher on leave' };
  return { state: 'normal' };
}

/** Teacher attendance for a date: absent when on approved leave, otherwise present. */
export const facultyAttendanceOn = (faculty: Faculty[], iso: string, leaves: LeaveEntry[]) =>
  faculty.filter(f => f.status === 'active').map(f => {
    const leave = leaveOn(f.id, iso, leaves);
    return { faculty: f, present: !leave, reason: leave?.reason };
  });
