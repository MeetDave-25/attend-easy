import type { Semester, Subject } from '@/types';
import { subjectMatchesDivision } from './scheduler';

export interface EmptyDivision {
  semester: Semester;
  division: string;
  /** the semester's other divisions that do have subjects */
  from: string[];
  /** subjects of this semester that don't include the empty division */
  subjects: Subject[];
}

/** Divisions with no subjects while another division of the same semester has some (e.g. Sem 4 Div B). */
export const findEmptyDivisions = (subjects: Subject[], semesters: Semester[]): EmptyDivision[] => {
  const out: EmptyDivision[] = [];
  for (const sem of semesters) {
    if (sem.isActive === false || sem.divisions.length < 2) continue;
    const semSubjects = subjects.filter(s => Number(s.semester) === Number(sem.number));
    const withSubjects = sem.divisions.filter(d => semSubjects.some(s => subjectMatchesDivision(s.division, d.name)));
    if (withSubjects.length === 0) continue;
    for (const d of sem.divisions) {
      if (withSubjects.includes(d)) continue;
      out.push({
        semester: sem, division: d.name, from: withSubjects.map(x => x.name),
        subjects: semSubjects.filter(s => !subjectMatchesDivision(s.division, d.name)),
      });
    }
  }
  return out;
};

/** "A" + "B" → "All" when that covers every division of the semester, else "A,B". */
export const addDivision = (current: string | undefined, add: string, semester: Semester) => {
  const names = semester.divisions.map(d => d.name);
  const now = (current || '').trim().toUpperCase() === 'ALL' || !current?.trim()
    ? names
    : current.split(/[,/&]+/).map(x => x.trim()).filter(Boolean);
  const next = [...new Set([...now, add])];
  return names.every(n => next.some(x => x.toUpperCase() === n.toUpperCase())) ? 'All' : next.join(',');
};
