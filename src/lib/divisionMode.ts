import type { CollegeConfig, Faculty, Semester, Subject, TimeSlot } from '@/types';
import { subjectMatchesDivision } from './scheduler';
import { facultyAvailableAt } from './facultyAvailability';
import { timeToMinutes } from './utils';

/** combined = all divisions sit together · separate = each division its own lectures · custom = as set on each subject */
export type DivisionMode = 'combined' | 'separate' | 'custom';

export interface SplitSemester { semester: Semester; subjects: Subject[]; mode: DivisionMode }

/** Semesters with several divisions that share subjects — where "combined or separate?" matters. */
export const splitSemesters = (semesters: Semester[], subjects: Subject[]): SplitSemester[] =>
  semesters.filter(s => s.isActive !== false && s.divisions.length > 1).map(semester => {
    const shared = subjects.filter(s => Number(s.semester) === Number(semester.number)
      && semester.divisions.filter(d => subjectMatchesDivision(s.division, d.name)).length > 1);
    const combined = shared.filter(s => s.combined).length;
    const mode: DivisionMode = combined === 0 ? 'separate' : combined === shared.length ? 'combined' : 'custom';
    return { semester, subjects: shared, mode };
  }).filter(x => x.subjects.length > 0).sort((a, b) => a.semester.number - b.semester.number);

/** Days when fewer teachers are in college for the first period than there are classes to start. */
export const firstPeriodShortage = (
  modes: Record<string, DivisionMode>, semesters: Semester[], faculty: Faculty[], timeSlots: TimeSlot[], config: CollegeConfig,
) => {
  const classes = semesters.filter(s => s.isActive !== false)
    .reduce((n, s) => n + (modes[s.id] === 'combined' ? Math.min(1, s.divisions.length) : s.divisions.length), 0);
  const days = config.workingDays.flatMap(day => {
    const first = timeSlots.filter(t => t.day === day && (t.slotType === 'lecture' || t.slotType === 'lab'))
      .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime))[0];
    if (!first) return [];
    const teachers = faculty.filter(f => f.status === 'active' && facultyAvailableAt(f, first)).length;
    return teachers < classes ? [{ day, teachers, start: first.startTime }] : [];
  });
  return { classes, days };
};
