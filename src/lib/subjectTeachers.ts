import type { Subject, SubjectTeacher } from '@/types';

/**
 * Who teaches a subject and how many lectures a week each (per division, or per batch for
 * batch-wise practicals). One place for this rule so the generator, workload, capacity check
 * and the teacher's own screens agree.
 *  • Shared subject (teachers[] with 2+): each teacher's own share.
 *  • Single teacher (facultyId): that teacher takes all lectures.
 *  • Auto (nobody): [] — the generator picks a teacher.
 */
export const subjectTeachers = (subject: Subject): SubjectTeacher[] => {
  const total = Math.max(0, Number(subject.lectureCountPerWeek) || 0);
  const shared = (subject.teachers || []).filter(t => t?.facultyId && Number(t.lectures) > 0);
  if (shared.length > 0) return shared.map(t => ({ ...t, lectures: Math.max(0, Math.round(Number(t.lectures))) }));
  return subject.facultyId ? [{ facultyId: subject.facultyId, lectures: total }] : [];
};

export const isSharedSubject = (subject: Subject) => subjectTeachers(subject).length > 1;

/** Lectures a week this teacher has in the subject (0 if they don't teach it). */
export const teacherShare = (subject: Subject, facultyId: string) =>
  subjectTeachers(subject).filter(t => t.facultyId === facultyId).reduce((n, t) => n + t.lectures, 0);

export const teachesSubject = (subject: Subject, facultyId: string) => teacherShare(subject, facultyId) > 0;

/** Split `total` lectures between `n` teachers as evenly as possible: 5 → [3, 2]. */
export const evenSplit = (total: number, n: number) =>
  Array.from({ length: n }, (_, i) => Math.floor(total / n) + (i < total % n ? 1 : 0));
