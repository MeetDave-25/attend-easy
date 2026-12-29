import type { CollegeConfig, Faculty, Semester, Subject, TimeSlot } from '@/types';
import { getFacultyDailyLimit, subjectMatchesDivision } from './scheduler';
import { planFacultyLoad } from './facultyLoad';
import { teachesSubject } from './subjectTeachers';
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

/** Lectures a teacher can give in a week: days in college × daily limit, within the time slots. */
const weeklyRoom = (f: Faculty, timeSlots: TimeSlot[], config: CollegeConfig) =>
  config.workingDays.reduce((sum, day) => sum + Math.min(getFacultyDailyLimit(f, config),
    timeSlots.filter(t => t.day === day && (t.slotType === 'lecture' || t.slotType === 'lab') && facultyAvailableAt(f, t)).length), 0);

/**
 * With separate divisions a teacher repeats every lecture. Where the teacher has no time for that
 * (e.g. comes only on Saturday), these shared subjects have to stay combined, or lectures go missing.
 */
export const mustStayCombined = (
  modes: Record<string, DivisionMode>, semesters: Semester[], subjects: Subject[], faculty: Faculty[], timeSlots: TimeSlot[], config: CollegeConfig,
): Subject[] => {
  const split = splitSemesters(semesters, subjects);
  const separate = new Set(split.filter(s => modes[s.semester.id] === 'separate').flatMap(s => s.subjects.map(x => x.id)));
  const together = new Set(split.filter(s => modes[s.semester.id] === 'combined').flatMap(s => s.subjects.map(x => x.id)));
  let plan = subjects.map(s => (separate.has(s.id) ? { ...s, combined: false } : together.has(s.id) ? { ...s, combined: true } : s));
  const keep: Subject[] = [];
  for (const f of faculty.filter(x => x.status === 'active')) {
    const room = weeklyRoom(f, timeSlots, config);
    const mine = plan.filter(s => separate.has(s.id) && teachesSubject(s, f.id)).sort((a, b) => b.lectureCountPerWeek - a.lectureCountPerWeek);
    for (const s of mine) {
      if ((planFacultyLoad(plan, semesters).get(f.id)?.total ?? 0) <= room) break;
      if (keep.some(k => k.id === s.id)) continue;
      plan = plan.map(x => (x.id === s.id ? { ...x, combined: true } : x));
      keep.push(s);
    }
  }
  return keep;
};
