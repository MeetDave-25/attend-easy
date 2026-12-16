import { useTimetableStore } from '@/store/timetableStore';
import { normalizePersonName } from './capacity';

/**
 * Subjects imported before their teacher existed keep the teacher's name (teacherName).
 * Call after adding faculty: links each such subject to the matching teacher by name
 * and adds it to that teacher's "subjects can teach". Returns how many were linked.
 */
export const linkPendingTeachers = () => {
  const { subjects, faculty, updateSubject, updateFaculty } = useTimetableStore.getState();
  let linked = 0;
  const addTo = new Map<string, string[]>();
  for (const sub of subjects) {
    if (sub.facultyId || !sub.teacherName) continue;
    const want = normalizePersonName(sub.teacherName);
    const teacher = faculty.find(f => normalizePersonName(f.name) === want || (f.alias && normalizePersonName(f.alias) === want));
    if (!teacher) continue;
    updateSubject(sub.id, { facultyId: teacher.id, teacherName: undefined });
    addTo.set(teacher.id, [...(addTo.get(teacher.id) || []), sub.id]);
    linked += 1;
  }
  for (const [fid, ids] of addTo) {
    const f = useTimetableStore.getState().faculty.find(x => x.id === fid);
    if (f) updateFaculty(fid, { subjectIds: [...new Set([...(f.subjectIds || []), ...ids])] });
  }
  return linked;
};
