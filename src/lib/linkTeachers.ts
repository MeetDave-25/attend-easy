import { useTimetableStore } from '@/store/timetableStore';
import { normalizePersonName } from './capacity';
import { evenSplit } from './subjectTeachers';
import type { Faculty, Subject } from '@/types';

/** "VKS / Punam", "A, B", "A & B", "A + B" → ["VKS", "Punam"] */
export const splitTeacherNames = (raw: string) =>
  String(raw || '').split(/\s*(?:\/|,|&|\+|;|\band\b)\s*/i).map(x => x.trim()).filter(Boolean);

const findTeacher = (faculty: Faculty[], name: string) => {
  const want = normalizePersonName(name);
  return want ? faculty.find(f => normalizePersonName(f.name) === want || (f.alias && normalizePersonName(f.alias) === want)) : undefined;
};

/**
 * Teacher column of a subjects sheet → assignment. One name: that teacher. Several names:
 * a shared subject with the lectures split evenly. Returns null if any name is not a teacher yet.
 */
export const resolveTeacherNames = (raw: string, faculty: Faculty[], totalLectures: number): Pick<Subject, 'facultyId' | 'teachers'> | null => {
  const names = splitTeacherNames(raw);
  if (names.length === 0) return {};
  const found = names.map(n => findTeacher(faculty, n));
  if (found.some(f => !f)) return null;
  const ids = [...new Set(found.map(f => f!.id))];
  if (ids.length === 1) return { facultyId: ids[0] };
  const split = evenSplit(Math.max(0, totalLectures), ids.length);
  return { facultyId: ids[0], teachers: ids.map((id, i) => ({ facultyId: id, lectures: split[i] })).filter(t => t.lectures > 0) };
};

/**
 * Subjects imported before their teacher(s) existed keep the names (teacherName).
 * Call after adding faculty: links them once every named teacher exists, and adds the
 * subject to each teacher's "subjects can teach". Returns how many subjects were linked.
 */
export const linkPendingTeachers = () => {
  const { subjects, faculty, updateSubject, updateFaculty } = useTimetableStore.getState();
  let linked = 0;
  const addTo = new Map<string, string[]>();
  for (const sub of subjects) {
    if (sub.facultyId || !sub.teacherName) continue;
    const resolved = resolveTeacherNames(sub.teacherName, faculty, Number(sub.lectureCountPerWeek) || 0);
    if (!resolved || !resolved.facultyId) continue;
    updateSubject(sub.id, { ...resolved, teacherName: undefined });
    const ids = resolved.teachers ? resolved.teachers.map(t => t.facultyId) : [resolved.facultyId];
    for (const id of ids) addTo.set(id, [...(addTo.get(id) || []), sub.id]);
    linked += 1;
  }
  for (const [fid, ids] of addTo) {
    const f = useTimetableStore.getState().faculty.find(x => x.id === fid);
    if (f) updateFaculty(fid, { subjectIds: [...new Set([...(f.subjectIds || []), ...ids])] });
  }
  return linked;
};
