import type { CollegeConfig, ExamPeriod, RegularTimetable, Semester, Subject, TimetableEntry } from '@/types';

/** Exams starting within this many days are offered when generating (the timetable is made a little before). */
const SOON_DAYS = 14;

export interface ExamNow { semester: Semester; period: ExamPeriod; ongoing: boolean }

const plusDays = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** Semesters with exams today (ongoing) or soon: the nearest exam of each. */
export const examsForGenerating = (config: Pick<CollegeConfig, 'examPeriods'>, semesters: Semester[], today: string): ExamNow[] =>
  semesters.filter(s => s.isActive !== false).flatMap(semester => {
    const period = (config.examPeriods || [])
      .filter(p => p.semesterId === semester.id && p.to >= today && p.from <= plusDays(today, SOON_DAYS))
      .sort((a, b) => a.from.localeCompare(b.from))[0];
    return period ? [{ semester, period, ongoing: period.from <= today }] : [];
  }).sort((a, b) => a.semester.number - b.semester.number);

/** Which subjects were combined, so going back to the regular timetable also brings that back. */
export const combinedNow = (subjects: Subject[]): Record<string, boolean> =>
  Object.fromEntries(subjects.map(s => [s.id, Boolean(s.combined)]));

/**
 * The regular timetable to keep while an exam-time one (without `skipped` semesters) is in use.
 * An already kept one stays: generating twice during exams must not replace it with an exam-time timetable.
 */
export const keepRegular = (
  kept: RegularTimetable | undefined, skipped: string[], until: string,
  current: TimetableEntry[], combined: Record<string, boolean>, savedAt = new Date().toISOString(),
): RegularTimetable | undefined => {
  if (skipped.length === 0) return undefined; // a new regular timetable replaces the kept one
  if (kept) return { ...kept, skipped, until };
  return { savedAt, skipped, until, entries: current, combined };
};

/** Where the skipped semesters stand today, from the current exam dates (they may have been changed since). */
export const skippedStatus = (kept: RegularTimetable, config: Pick<CollegeConfig, 'examPeriods'>, today: string) => {
  const last = (id: string) => (config.examPeriods || []).filter(p => p.semesterId === id).map(p => p.to).sort().pop();
  const ends = kept.skipped.map(id => ({ id, to: last(id) }));
  const until = ends.flatMap(x => x.to ?? []).sort().pop() ?? kept.until;
  const finished = ends.filter(x => !x.to || x.to < today).map(x => x.id);
  return { until, finished, allOver: finished.length === kept.skipped.length };
};

/** Lectures of the kept timetable that still fit the college data (a deleted subject, teacher, room… drops out). */
export const usableRegular = (kept: RegularTimetable, data: {
  subjects: { id: string }[]; faculty: { id: string }[]; classrooms: { id: string }[]; timeSlots: { id: string }[]; semesters: Semester[];
}) => {
  const ids = (list: { id: string }[]) => new Set(list.map(x => x.id));
  const [subjects, faculty, rooms, slots, divisions] = [ids(data.subjects), ids(data.faculty), ids(data.classrooms), ids(data.timeSlots), ids(data.semesters.flatMap(s => s.divisions))];
  return kept.entries.filter(e => subjects.has(e.subjectId) && faculty.has(e.facultyId) && rooms.has(e.classroomId) && slots.has(e.timeSlotId) && divisions.has(e.divisionId));
};
