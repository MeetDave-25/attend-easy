/**
 * College Timetable Scheduling Engine v5
 *
 * HARD rules (never broken in the generated timetable):
 *  1. A faculty member is never in two places at the same time — across ALL
 *     years, semesters and divisions (checked by real clock-time overlap).
 *  2. A classroom / lab never hosts two classes at the same time.
 *  3. A division (e.g. Sem 3 – Div A) never has two lectures at the same time.
 *  4. Every subject is taught only by its assigned faculty.
 *  5. Faculty leave, unavailable slots, daily limit and visiting weekly limit
 *     are respected. Lunch is kept free.
 *
 * Rooms are NOT chosen by capacity. Each division has a fixed "home classroom"
 * (set in Semesters & Divisions). Theory lectures go to the home classroom;
 * lab subjects go to a lab. Capacity is ignored.
 *
 * Algorithm:
 *  - Most-constrained-first greedy placement (the subject with the fewest
 *    free options is placed next).
 *  - Repair by ejection: if a lecture has no free slot, up to two blocking
 *    lectures are moved elsewhere to make room.
 *  - Local improvement pass for quality (spread subjects through the week,
 *    keep divisions in their home room, avoid 3-in-a-row for faculty).
 *  - If something truly cannot fit, everything else is still scheduled and
 *    a precise reason is reported for the missing lectures.
 */

import {
  Faculty, Subject, Classroom, Semester, TimeSlot,
  TimetableEntry, Conflict, CollegeConfig,
  GenerationResult, LeaveEntry,
} from '@/types';
import { generateId, timeToMinutes } from './utils';
import { solveCore, type CoreLecture, type CoreProblem, type CoreProgress } from './engine/core';
import { facultyAvailableAt, facultyPrefersSlot } from './facultyAvailability';
import { subjectTeachers } from './subjectTeachers';

// ============================================================
// Types
// ============================================================

export interface SchedulerInput {
  config: CollegeConfig;
  faculty: Faculty[];
  subjects: Subject[];
  classrooms: Classroom[];
  semesters: Semester[];
  timeSlots: TimeSlot[];
  leaveEntries: LeaveEntry[];
  semesterFilter?: string;
  subjectFilter?: string;
  dayFilter?: string;
  classroomOverrides?: Record<string, string>;
  /**
   * Entries that already exist and must stay as they are (e.g. other days when
   * regenerating one day, or other semesters). They block faculty, rooms and
   * divisions so the new lectures never clash with them.
   */
  fixedEntries?: TimetableEntry[];
  /** How long the search + genetic optimisation may run (ms). Default scales with size. */
  timeBudgetMs?: number;
  /** Progress callback (used by the background worker to update the UI). */
  onProgress?: (p: CoreProgress) => void;
  /** Random seed: same data + same seed = same timetable. */
  seed?: number;
}

interface Task {
  index: number;
  subject: Subject;
  semesterId: string;
  semesterNumber: number;
  /** Primary division (labels, explanations). */
  divisionId: string;
  divisionName: string;
  /** All divisions taught together (more than one = combined lecture). */
  divisionIds: string[];
  /** Practical batch (B1...) when the practical is done batch-wise. */
  batch?: string;
  /** Student groups this lecture occupies: "semId:divId:batch" or "semId:divId:*". */
  groupKeys: string[];
  /** Periods per session (lab block). requiredCount counts sessions. */
  blockSize: number;
  homeRoomId?: string;
  isLab: boolean;
  requiredCount: number;
  remaining: number;
  facultyOptions: Faculty[];
  roomOptions: Classroom[];
  /** Hard cap of lectures per day for this division (Infinity = none). */
  divMaxPerDay: number;
  /** Even share per day, e.g. 15 lectures over 6 days → 3. Filled after all tasks are built. */
  divTargetPerDay: number;
}

interface Assignment {
  taskIndex: number; // -1 for fixed entries
  subjectId: string;
  facultyId: string;
  classroomId: string;
  semesterId: string;
  divisionId: string;
  day: string;
  timeSlotId: string;
  startTime: string;
  endTime: string;
  start: number;
  end: number;
  fixed: boolean;
  sourceId?: string;
}

// ============================================================
// Helpers
// ============================================================

const overlaps = (aStart: number, aEnd: number, bStart: number, bEnd: number) =>
  aStart < bEnd && bStart < aEnd;

const normalizeDivisionName = (value: unknown) => String(value ?? '')
  .trim()
  .toUpperCase()
  .replace(/^DIV(?:ISION)?\s*/, '');

export const subjectMatchesDivision = (subjectDivision: unknown, divisionName: string) => {
  const normalized = normalizeDivisionName(subjectDivision);
  if (!normalized || normalized === 'ALL') return true;
  return normalized.split(/[,/&]+/).map(item => item.trim()).includes(normalizeDivisionName(divisionName));
};

export const isDuringLunch = (slot: TimeSlot, config: CollegeConfig) => {
  const s = timeToMinutes(slot.startTime);
  const e = timeToMinutes(slot.endTime);
  const ls = timeToMinutes(config.lunchBreakStart);
  const le = timeToMinutes(config.lunchBreakEnd);
  return s < le && e > ls;
};

/**
 * Recurring weekly unavailability ("Monday"). A leave on one DATE does not change the weekly
 * timetable — it is handled by a substitute teacher for that date (Leave & Substitutes).
 */
export const isFacultyOnLeave = (fId: string, day: string, leaves: LeaveEntry[]) =>
  leaves.some(l => l.facultyId === fId && l.status === 'approved' && l.date === day);

/** Visiting: weeklyLoad is a hard cap. Permanent: no hard weekly cap (soft only). */
/** Weekly load is a soft target for everyone (teachers may go over when needed). */
export const getFacultyHardWeeklyLimit = (_f: Faculty): number => Number.POSITIVE_INFINITY;


export const getFacultyDailyLimit = (f: Faculty, config: CollegeConfig): number =>
  f.dailyLoad > 0 ? f.dailyLoad : (config.maxLecturesPerFaculty > 0 ? config.maxLecturesPerFaculty : Number.POSITIVE_INFINITY);

const isRoomUsable = (room: Classroom) => room.status !== 'maintenance';

/** Year from semester number: Sem 1-2 → Year 1, Sem 3-4 → Year 2, ... */
/** A room is a lab if its type is Lab, or its name says so (e.g. "LAB 19"). */
export const isLabRoom = (room: Classroom) => room.roomType === 'lab' || /\blab\b|^lab|lab\s*\d/i.test(room.roomNumber || '');

/** A subject needs a lab if marked so, or its name says practical (e.g. "DBMS Prac", "Java Lab"). */
export const isPracticalSubject = (subject: Subject) =>
  subject.labRequired || subject.type === 'lab' || /\b(prac|pract|practical|practicals|lab)\b/i.test((subject.name || '').replace(/^\s*practical\s+/i, '')); // "Practical English" is a theory subject

export const yearOfSemester = (semesterNumber: number) => Math.max(1, Math.ceil(Number(semesterNumber) / 2));

// ============================================================
// Occupancy index — fast clash checks by real time overlap
// ============================================================

class Occupancy {
  private byKey = new Map<string, Assignment[]>();
  private weekly = new Map<string, number>();
  private subjectDay = new Map<string, number>();
  readonly all: Assignment[] = [];

  private static keys(a: Assignment) {
    return [
      `f|${a.facultyId}|${a.day}`,
      `r|${a.classroomId}|${a.day}`,
      `d|${a.semesterId}:${a.divisionId}|${a.day}`,
    ];
  }

  add(a: Assignment) {
    for (const key of Occupancy.keys(a)) {
      const list = this.byKey.get(key);
      if (list) list.push(a); else this.byKey.set(key, [a]);
    }
    this.weekly.set(a.facultyId, (this.weekly.get(a.facultyId) || 0) + 1);
    const sd = `${a.subjectId}|${a.divisionId}|${a.day}`;
    this.subjectDay.set(sd, (this.subjectDay.get(sd) || 0) + 1);
    this.all.push(a);
  }

  remove(a: Assignment) {
    for (const key of Occupancy.keys(a)) {
      const list = this.byKey.get(key);
      if (list) this.byKey.set(key, list.filter(x => x !== a));
    }
    this.weekly.set(a.facultyId, (this.weekly.get(a.facultyId) || 1) - 1);
    const sd = `${a.subjectId}|${a.divisionId}|${a.day}`;
    this.subjectDay.set(sd, (this.subjectDay.get(sd) || 1) - 1);
    const idx = this.all.indexOf(a);
    if (idx >= 0) this.all.splice(idx, 1);
  }

  private list(kind: 'f' | 'r' | 'd', id: string, day: string) {
    return this.byKey.get(`${kind}|${id}|${day}`) || [];
  }

  blockers(kind: 'f' | 'r' | 'd', id: string, day: string, start: number, end: number) {
    return this.list(kind, id, day).filter(a => overlaps(a.start, a.end, start, end));
  }

  isFree(kind: 'f' | 'r' | 'd', id: string, day: string, start: number, end: number) {
    return !this.list(kind, id, day).some(a => overlaps(a.start, a.end, start, end));
  }

  facultyDayCount(fId: string, day: string) { return this.list('f', fId, day).length; }
  facultyWeekCount(fId: string) { return this.weekly.get(fId) || 0; }
  subjectDayCount(subjectId: string, divisionId: string, day: string) {
    return this.subjectDay.get(`${subjectId}|${divisionId}|${day}`) || 0;
  }
  divisionDay(semesterId: string, divisionId: string, day: string) {
    return this.list('d', `${semesterId}:${divisionId}`, day);
  }
  facultyDay(fId: string, day: string) { return this.list('f', fId, day); }
  roomDivisionUses(roomId: string, divisionId: string) {
    return this.all.filter(a => a.classroomId === roomId && a.divisionId === divisionId).length;
  }
}

// ============================================================
// Main generator
// ============================================================

export function generateTimetable(input: SchedulerInput): GenerationResult {
  const {
    config, faculty, subjects, classrooms, semesters, timeSlots, leaveEntries,
    semesterFilter, subjectFilter, dayFilter, classroomOverrides = {}, fixedEntries = [],
  } = input;

  const conflicts: Conflict[] = [];
  const addIssue = (description: string, suggestions: string[], severity: 'error' | 'warning' = 'error') => {
    const issue: Conflict = { id: generateId(), type: 'validation_error', severity, description, affectedEntries: [], suggestions };
    conflicts.push(issue);
    return issue;
  };
  /** Root-cause issues (division / faculty capacity). Lectures they block are listed under them, not as separate errors. */
  const rootIssues = new Map<string, Conflict>();

  const workingDays = dayFilter ? config.workingDays.filter(d => d === dayFilter) : config.workingDays;

  // ---- Usable lecture slots, grouped by day ----
  const slotsByDay: Record<string, TimeSlot[]> = {};
  for (const slot of timeSlots) {
    if (slot.slotType !== 'lecture' && slot.slotType !== 'lab') continue;
    if (isDuringLunch(slot, config)) continue;
    const dayEnd = config.dayEndTimes?.[slot.day];
    if (dayEnd && timeToMinutes(slot.endTime) > timeToMinutes(dayEnd)) continue; // e.g. Saturday half day
    (slotsByDay[slot.day] ||= []).push(slot);
  }
  Object.values(slotsByDay).forEach(list => list.sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime)));
  const weeklySlotCount = workingDays.reduce((sum, d) => sum + (slotsByDay[d]?.length || 0), 0);

  const emptyResult = (): GenerationResult => ({
    success: false,
    entries: [],
    conflicts,
    stats: { totalEntries: 0, facultyAssigned: 0, roomsUsed: 0, conflictsFound: conflicts.length, generatedAt: new Date().toISOString() },
  });

  if (weeklySlotCount === 0) {
    addIssue('No usable lecture slots are configured for the selected working days.',
      ['Add working days in College Settings', 'Create lecture time slots outside the lunch break']);
    return emptyResult();
  }

  const usableRooms = classrooms.filter(isRoomUsable);
  if (usableRooms.length === 0) {
    addIssue('No classrooms are available.', ['Add at least one classroom in the Classrooms section']);
    return emptyResult();
  }
  const labRooms = usableRooms.filter(isLabRoom);
  const theoryRooms = usableRooms.filter(r => !isLabRoom(r));

  // Only schedule active semesters (if the college marked any as active).
  const activeSemesters = semesters.some(s => s.isActive) ? semesters.filter(s => s.isActive) : semesters;

  // ---- Student groups: a division, or each practical batch of a division ----
  interface GroupInfo { key: string; semesterId: string; divisionId: string; batch?: string; maxPerDay: number; start?: number; end?: number }
  const groupInfo = new Map<string, GroupInfo>();
  const divisionGroups = (semesterId: string, division: Semester['divisions'][number]) => {
    const batches = (division.batches || []).map(b => b.trim()).filter(Boolean);
    const keys = batches.length > 0 ? batches.map(b => `${semesterId}:${division.id}:${b}`) : [`${semesterId}:${division.id}:*`];
    keys.forEach((key, i) => {
      if (!groupInfo.has(key)) groupInfo.set(key, {
        key, semesterId, divisionId: division.id, batch: batches[i],
        maxPerDay: Number(division.maxLecturesPerDay) > 0 ? Number(division.maxLecturesPerDay) : Number.POSITIVE_INFINITY,
        start: division.startTime ? timeToMinutes(division.startTime) : undefined,
        end: division.endTime ? timeToMinutes(division.endTime) : undefined,
      });
    });
    return keys;
  };

  // ---- Build tasks ----
  const tasks: Task[] = [];
  const resolveFaculty = (subject: Subject, label: string): Faculty[] | null => {
    if (subject.facultyId) {
      const f = faculty.find(x => x.id === subject.facultyId);
      if (!f) { addIssue(`${label}: the assigned faculty no longer exists.`, ['Open Subjects and assign a faculty member']); return null; }
      if (f.status !== 'active') {
        addIssue(`${label}: ${f.name} is ${f.status === 'on-leave' ? 'on leave' : 'inactive'}, so this subject was not scheduled.`,
          [`Mark ${f.name} as Active`, 'Or assign this subject to another faculty']);
        return null;
      }
      return [f];
    }
    // Auto: teachers who listed this subject under "Subjects can teach"; if nobody did, any active teacher.
    const active = faculty.filter(f => f.status === 'active');
    const listed = active.filter(f => f.subjectIds?.includes(subject.id));
    const options = listed.length > 0 ? listed : active;
    if (options.length === 0) { addIssue(`${label} has no teacher: there are no active faculty members.`, ['Add faculty, or mark them Active']); return null; }
    return options;
  };
  /**
   * Teachers × lecture counts for one division/batch. Shared subjects give each teacher their own
   * share (fixed teacher); otherwise one task with the subject's full count (fixed or Auto).
   */
  const teacherSplits = (subject: Subject, label: string, blockSize: number, fullCount: number): { facultyOptions: Faculty[]; requiredCount: number }[] => {
    const shares = subjectTeachers(subject);
    if (shares.length <= 1) {
      const facultyOptions = resolveFaculty(subject, label);
      return facultyOptions ? [{ facultyOptions, requiredCount: fullCount }] : [];
    }
    const out: { facultyOptions: Faculty[]; requiredCount: number }[] = [];
    for (const share of shares) {
      const f = faculty.find(x => x.id === share.facultyId);
      const who = `${label}${share.note ? ` · ${share.note}` : ''}`;
      if (!f) { addIssue(`${who}: one of its teachers no longer exists.`, ['Open Subjects and fix the shared teachers']); continue; }
      if (f.status !== 'active') {
        addIssue(`${who}: ${f.name} is ${f.status === 'on-leave' ? 'on leave' : 'inactive'}, so their ${share.lectures} lecture(s) were not scheduled.`,
          [`Mark ${f.name} as Active`, 'Or give their share to another teacher']);
        continue;
      }
      const sessions = Math.ceil(share.lectures / blockSize);
      out.push({ facultyOptions: [f], requiredCount: dayFilter ? Math.min(sessions, 1) : sessions });
    }
    return out;
  };
  const roomsFor = (subject: Subject, isLab: boolean, homeRoom: Classroom | undefined, combined: boolean): Classroom[] => {
    const override = classroomOverrides[subject.id];
    if (override && usableRooms.some(r => r.id === override)) return usableRooms.filter(r => r.id === override);
    // Rooms chosen on the subject, in order of preference.
    const chosen = (subject.roomIds || []).map(id => usableRooms.find(r => r.id === id)).filter((r): r is Classroom => Boolean(r));
    if (chosen.length > 0) return chosen;
    if (isLab) return labRooms.length > 0 ? labRooms : (homeRoom ? [homeRoom] : theoryRooms);
    if (combined) {
      // big rooms first: seminar halls, then by capacity
      const rooms = (theoryRooms.length > 0 ? theoryRooms : usableRooms).slice();
      return rooms.sort((a, b) => Number(b.roomType === 'seminar_hall') - Number(a.roomType === 'seminar_hall') || (b.capacity || 0) - (a.capacity || 0));
    }
    if (homeRoom) return [homeRoom];
    return theoryRooms.length > 0 ? theoryRooms : usableRooms;
  };
  const pushTask = (t: Omit<Task, 'index' | 'remaining' | 'divTargetPerDay'>) => {
    tasks.push({ ...t, index: tasks.length, remaining: t.requiredCount, divTargetPerDay: 1 });
  };

  for (const semester of activeSemesters) {
    if (semesterFilter && semesterFilter !== 'all' && semester.id !== semesterFilter) continue;
    const semSubjects = subjects.filter(sub =>
      (!subjectFilter || subjectFilter === 'all' || sub.id === subjectFilter) && Number(sub.semester) === Number(semester.number));

    for (const subject of semSubjects) {
      const divisions = semester.divisions.filter(d => subjectMatchesDivision(subject.division, d.name));
      if (divisions.length === 0) continue;
      const periodsPerWeek = Math.max(0, Number(subject.lectureCountPerWeek) || 0);
      const blockSize = Math.max(1, Math.min(4, Number(subject.blockSize) || 1));
      const sessions = Math.ceil(periodsPerWeek / blockSize);
      const requiredCount = dayFilter ? Math.min(sessions, 1) : sessions;
      if (requiredCount === 0) continue;
      const isLab = isPracticalSubject(subject);

      // Combined lecture: all matching divisions together, one teacher, one room.
      if (subject.combined && divisions.length > 1) {
        const label = `${subject.name} (Year ${yearOfSemester(semester.number)} · Sem ${semester.number} · Div ${divisions.map(d => d.name).join('+')} combined)`;
        for (const split of teacherSplits(subject, label, blockSize, requiredCount)) {
          pushTask({
            subject, semesterId: semester.id, semesterNumber: semester.number,
            divisionId: divisions[0].id, divisionName: divisions.map(d => d.name).join('+'),
            divisionIds: divisions.map(d => d.id),
            groupKeys: divisions.flatMap(d => divisionGroups(semester.id, d)),
            blockSize, isLab, requiredCount: split.requiredCount, facultyOptions: split.facultyOptions,
            roomOptions: roomsFor(subject, isLab, undefined, true),
            divMaxPerDay: Math.min(...divisions.map(d => (Number(d.maxLecturesPerDay) > 0 ? Number(d.maxLecturesPerDay) : Number.POSITIVE_INFINITY))),
          });
        }
        continue;
      }

      for (const division of divisions) {
        const groups = divisionGroups(semester.id, division);
        const homeRoom = division.homeClassroomId ? usableRooms.find(r => r.id === division.homeClassroomId) : undefined;
        const batches = (division.batches || []).map(b => b.trim()).filter(Boolean);
        const batchWise = isLab && batches.length > 0 && subject.batchWise !== false;
        const units = batchWise ? batches.map((b, i) => ({ batch: b, groupKeys: [groups[i]] })) : [{ batch: undefined, groupKeys: groups }];
        for (const unit of units) {
          const label = `${subject.name} (Year ${yearOfSemester(semester.number)} · Sem ${semester.number} · Div ${division.name}${unit.batch ? ` · ${unit.batch}` : ''})`;
          for (const split of teacherSplits(subject, label, blockSize, requiredCount)) {
            pushTask({
              subject, semesterId: semester.id, semesterNumber: semester.number,
              divisionId: division.id, divisionName: unit.batch ? `${division.name} · ${unit.batch}` : division.name,
              divisionIds: [division.id], batch: unit.batch, groupKeys: unit.groupKeys,
              homeRoomId: homeRoom?.id, blockSize, isLab, requiredCount: split.requiredCount, facultyOptions: split.facultyOptions,
              roomOptions: roomsFor(subject, isLab, homeRoom, false),
              divMaxPerDay: Number(division.maxLecturesPerDay) > 0 ? Number(division.maxLecturesPerDay) : Number.POSITIVE_INFINITY,
            });
          }
        }
      }
    }

    for (const division of semester.divisions) {
      if (division.homeClassroomId && !usableRooms.some(r => r.id === division.homeClassroomId)) {
        addIssue(`Year ${yearOfSemester(semester.number)} · Sem ${semester.number} · Div ${division.name}: home classroom is missing or under maintenance. Another classroom was used.`,
          ['Open Semesters & Divisions and pick a home classroom'], 'warning');
      }
    }
  }

  // ---- Auto teacher choice: ONE teacher per subject & division ----
  // Permanent faculty are filled first up to their normal load; visiting faculty only get
  // lectures up to what they asked for (their weekly limit).
  const autoAssignments: NonNullable<GenerationResult['autoAssignments']> = [];
  {
    const load = new Map<string, number>();
    const addLoad = (id: string, n: number) => load.set(id, (load.get(id) || 0) + n);
    for (const t of tasks) if (t.facultyOptions.length === 1 && t.subject.facultyId) addLoad(t.facultyOptions[0].id, t.requiredCount * t.blockSize);
    for (const e of fixedEntries) addLoad(e.replacementFacultyId || e.facultyId, 1);
    const subjectTeacher = new Map<string, string>(); // keep the same teacher for a subject across divisions when possible
    const target = (f: Faculty) => (f.weeklyLoad > 0 ? f.weeklyLoad : 20);
    const ratio = (f: Faculty) => (load.get(f.id) || 0) / target(f);
    const byRatio = (a: Faculty, b: Faculty) => ratio(a) - ratio(b);

    const autoTasks = tasks
      .filter(t => !t.subject.facultyId)
      .sort((a, b) => a.facultyOptions.length - b.facultyOptions.length || b.requiredCount - a.requiredCount);
    for (const t of autoTasks) {
      const req = t.requiredCount * t.blockSize;
      const fits = (f: Faculty) => (load.get(f.id) || 0) + req <= target(f);
      const permanent = t.facultyOptions.filter(f => f.type !== 'visiting');
      const visiting = t.facultyOptions.filter(f => f.type === 'visiting');
      const same = t.facultyOptions.find(f => f.id === subjectTeacher.get(t.subject.id) && fits(f));
      const pick = same
        ?? permanent.filter(fits).sort(byRatio)[0]
        ?? visiting.filter(fits).sort(byRatio)[0]
        ?? [...permanent].sort(byRatio)[0]
        ?? [...visiting].sort(byRatio)[0];
      t.facultyOptions = [pick];
      addLoad(pick.id, req);
      subjectTeacher.set(t.subject.id, pick.id);
      autoAssignments.push({
        subject: t.subject.name,
        division: `Sem ${t.semesterNumber}-${t.divisionName}`,
        faculty: pick.name,
        facultyType: pick.type === 'visiting' ? 'visiting' : 'permanent',
      });
    }
  }

  // Teacher's own lab(s): e.g. all practicals of one teacher only in Lab 19. If the subject also
  // has chosen rooms, the ones both allow are used; otherwise the teacher's lab wins.
  const teacherLabTasks = new Set<Task>();
  for (const t of tasks) {
    if (!t.isLab || classroomOverrides[t.subject.id]) continue;
    const labs = (t.facultyOptions[0].labRoomIds || []).map(id => usableRooms.find(r => r.id === id)).filter((r): r is Classroom => Boolean(r));
    if (labs.length === 0) continue;
    const both = t.subject.roomIds?.length ? labs.filter(r => t.subject.roomIds!.includes(r.id)) : [];
    t.roomOptions = both.length ? both : labs;
    teacherLabTasks.add(t);
  }

  // ---- Even daily share per group: light divisions get short days, heavy ones long days ----
  const dayCount = Math.max(workingDays.length, 1);
  const groupNeed = new Map<string, number>();
  for (const t of tasks) for (const g of t.groupKeys) groupNeed.set(g, (groupNeed.get(g) || 0) + t.requiredCount * t.blockSize);
  const groupOfEntry = (e: TimetableEntry) => [...groupInfo.values()].filter(g =>
    g.semesterId === e.semesterId && g.divisionId === e.divisionId && (!e.batch || !g.batch || g.batch === e.batch)).map(g => g.key);
  for (const e of fixedEntries) for (const g of groupOfEntry(e)) groupNeed.set(g, (groupNeed.get(g) || 0) + 1);
  const groupTarget = (g: string) => Math.max(1, Math.ceil((groupNeed.get(g) || 0) / dayCount));
  for (const t of tasks) t.divTargetPerDay = Math.max(...t.groupKeys.map(groupTarget));

  /** Periods in a group's own hours on a day. */
  const groupSlotOk = (g: GroupInfo, slot: TimeSlot) =>
    (g.start === undefined || timeToMinutes(slot.startTime) >= g.start) && (g.end === undefined || timeToMinutes(slot.endTime) <= g.end);
  const groupWeekCapacity = (g: GroupInfo) =>
    workingDays.reduce((n, d) => n + Math.min((slotsByDay[d] || []).filter(sl => groupSlotOk(g, sl)).length, g.maxPerDay), 0);

  // ---- Capacity checks (reported, but generation still continues) ----
  const fixedSet = new Set(fixedEntries.map(e => `${e.semesterId}|${e.divisionId}`));
  for (const semester of activeSemesters) {
    for (const division of semester.divisions) {
      if (fixedSet.has(`${semester.id}|${division.id}`)) continue;
      const groups = [...groupInfo.values()].filter(g => g.semesterId === semester.id && g.divisionId === division.id);
      let worst: { g: GroupInfo; need: number; cap: number } | null = null;
      for (const g of groups) {
        const need = groupNeed.get(g.key) || 0, cap = groupWeekCapacity(g);
        if (need > cap && (!worst || need - cap > worst.need - worst.cap)) worst = { g, need, cap };
      }
      if (!worst) continue;
      const who = `Year ${yearOfSemester(semester.number)} · Sem ${semester.number} · Div ${division.name}${worst.g.batch ? ` (batch ${worst.g.batch})` : ''}`;
      const reason = Number.isFinite(worst.g.maxPerDay) && worst.cap < weeklySlotCount
        ? `its limit of ${division.maxLecturesPerDay} lectures/day${division.startTime || division.endTime ? ' and its hours' : ''} only allow ${worst.cap}`
        : division.startTime || division.endTime
          ? `its hours (${division.startTime || 'start'}–${division.endTime || 'end'}) only have ${worst.cap} lecture periods`
          : `the week only has ${weeklySlotCount} lecture periods`;
      rootIssues.set(`div:${semester.id}:${division.id}`, addIssue(
        `${who} needs ${worst.need} lecture periods/week but ${reason}.`,
        [`Add ${worst.need - worst.cap} more lecture period(s) per week, widen the division's hours or raise its max per day`, 'Or reduce lectures per week for some subjects']));
    }
  }
  for (const f of faculty) {
    const need = tasks.filter(t => t.facultyOptions.length === 1 && t.facultyOptions[0].id === f.id)
      .reduce((s, t) => s + t.requiredCount * t.blockSize, 0);
    if (need === 0) continue;
    const hard = getFacultyHardWeeklyLimit(f);
    const free = workingDays.reduce((sum, d) =>
      sum + (isFacultyOnLeave(f.id, d, leaveEntries) ? 0 :
        Math.min((slotsByDay[d] || []).filter(s => facultyAvailableAt(f, s)).length, getFacultyDailyLimit(f, config))), 0);
    const problems: string[] = [];
    const fixes: string[] = [];
    if (need > hard) {
      problems.push(`their weekly limit is ${hard}`);
      fixes.push(`Raise ${f.name}'s weekly limit to ${need}`);
    }
    if (f.weeklyLoad > 0 && need > f.weeklyLoad) {
      addIssue(
        `${f.name} (${f.type === 'visiting' ? 'visiting' : 'permanent'}) will teach ${need} lectures/week, ${need - f.weeklyLoad} more than their load of ${f.weeklyLoad}. This is allowed; it shows up in the Workload Report.`,
        [f.type === 'visiting' ? 'If they did not ask for more, move a subject to a permanent teacher' : 'Or move a subject to another teacher'],
        'warning');
    }
    if (need > free) {
      problems.push(`they only have ${free} usable periods in the week (lecture periods × daily limit ${getFacultyDailyLimit(f, config)}, minus leave/unavailable)`);
      fixes.push(`Add lecture periods per day or raise ${f.name}'s daily limit (use "Fix automatically" in Capacity Check)`);
      if (f.unavailableSlots?.length) fixes.push(`Remove some of ${f.name}'s ${f.unavailableSlots.length} unavailable slot(s)`);
      if (f.availableDays?.length || f.timeIn || f.timeOut) fixes.push(`Give ${f.name} more days or a wider time in / time out (Faculty page)`);
    }
    if (problems.length > 0) {
      fixes.push('Or give one of their subjects to another faculty');
      rootIssues.set(`fac:${f.id}`, addIssue(`${f.name} is assigned ${need} lectures/week, but ${problems.join(' and ')}.`, fixes));
    }
  }

  let engineStats: GenerationResult['engine'];
  // ---- Occupancy: start with fixed entries ----
  let occ = new Occupancy();
  const loadFixed = (target: Occupancy) => {
  for (const e of fixedEntries) {
    target.add({
      taskIndex: -1,
      subjectId: e.subjectId,
      facultyId: e.replacementFacultyId || e.facultyId,
      classroomId: e.classroomId,
      semesterId: e.semesterId,
      divisionId: e.divisionId,
      day: e.day,
      timeSlotId: e.timeSlotId,
      startTime: e.startTime,
      endTime: e.endTime,
      start: timeToMinutes(e.startTime),
      end: timeToMinutes(e.endTime),
      fixed: true,
      sourceId: e.id,
    });
  }
  };
  loadFixed(occ);

  // ---- Static feasibility of a (faculty, slot) ignoring other lectures ----
  const leaveCache = new Map<string, boolean>();
  const onLeave = (fId: string, day: string) => {
    const k = `${fId}|${day}`;
    if (!leaveCache.has(k)) leaveCache.set(k, isFacultyOnLeave(fId, day, leaveEntries));
    return leaveCache.get(k)!;
  };
  const facultyStaticOk = (f: Faculty, slot: TimeSlot) =>
    !onLeave(f.id, slot.day) && facultyAvailableAt(f, slot);

  const facultyCapsOk = (f: Faculty, day: string) =>
    occ.facultyDayCount(f.id, day) < getFacultyDailyLimit(f, config) &&
    occ.facultyWeekCount(f.id) < getFacultyHardWeeklyLimit(f);

  const makeAssignment = (task: Task, c: { slot: TimeSlot; faculty: Faculty; room: Classroom }): Assignment => ({
    taskIndex: task.index,
    subjectId: task.subject.id,
    facultyId: c.faculty.id,
    classroomId: c.room.id,
    semesterId: task.semesterId,
    divisionId: task.divisionId,
    day: c.slot.day,
    timeSlotId: c.slot.id,
    startTime: c.slot.startTime,
    endTime: c.slot.endTime,
    start: timeToMinutes(c.slot.startTime),
    end: timeToMinutes(c.slot.endTime),
    fixed: false,
  });

  // ---- Explain why a lecture could not be placed ----
  const explain = (task: Task): string => {
    let divFree = 0, facFree = 0, roomFree = 0;
    for (const day of workingDays) {
      for (const slot of slotsByDay[day] || []) {
        const start = timeToMinutes(slot.startTime);
        const end = timeToMinutes(slot.endTime);
        if (!occ.isFree('d', `${task.semesterId}:${task.divisionId}`, day, start, end)) continue;
        if (occ.divisionDay(task.semesterId, task.divisionId, day).length >= task.divMaxPerDay) continue;
        divFree += 1;
        const fOk = task.facultyOptions.some(f =>
          facultyStaticOk(f, slot) && facultyCapsOk(f, day) && occ.isFree('f', f.id, day, start, end));
        if (!fOk) continue;
        facFree += 1;
        if (task.roomOptions.some(r => occ.isFree('r', r.id, day, start, end))) roomFree += 1;
      }
    }
    const fName = task.facultyOptions.map(f => f.name).join(' / ');
    const capped = task.facultyOptions.filter(f => occ.facultyWeekCount(f.id) >= getFacultyHardWeeklyLimit(f));
    if (capped.length === task.facultyOptions.length) {
      return `${fName} has reached the visiting weekly limit (${getFacultyHardWeeklyLimit(capped[0])} lectures).`;
    }
    if (divFree === 0) return Number.isFinite(task.divMaxPerDay)
      ? `Div ${task.divisionName} has no free period left (its max is ${task.divMaxPerDay} lectures/day).`
      : `Div ${task.divisionName} has no free period left in the week.`;
    if (facFree === 0) return `${fName} is busy (other year/division, leave, unavailable or daily limit) in every period when Div ${task.divisionName} is free.`;
    if (roomFree === 0) {
      const rooms = task.roomOptions.map(r => r.roomNumber).join(', ');
      return task.isLab
        ? `The lab${task.roomOptions.length === 1 ? '' : 's'} (${rooms}) ${task.roomOptions.length === 1 ? 'is' : 'are'} already taken by other practicals every time both ${fName} and Div ${task.divisionName} are free. One lab can hold only one class at a time.`
        : `Classroom ${rooms} is already taken every time both ${fName} and Div ${task.divisionName} are free.`;
    }
    return 'No conflict-free period was found.';
  };

  // ---- Encode the problem as integers and run the engine (CSP backtracking + genetic algorithm) ----
  const periods: TimeSlot[] = [];
  const dayStart = new Int32Array(workingDays.length);
  const dayLen = new Int32Array(workingDays.length);
  workingDays.forEach((day, d) => {
    dayStart[d] = periods.length;
    const list = slotsByDay[day] || [];
    periods.push(...list);
    dayLen[d] = list.length;
  });
  const P = periods.length;
  const periodDay = new Int16Array(P);
  workingDays.forEach((_, d) => { for (let i = 0; i < dayLen[d]; i++) periodDay[dayStart[d] + i] = d; });
  // Lab blocks need back-to-back periods (a short break of up to 10 minutes is fine).
  const contiguousNext = new Uint8Array(P);
  for (let p = 0; p + 1 < P; p++) {
    if (periodDay[p] !== periodDay[p + 1]) continue;
    const gap = timeToMinutes(periods[p + 1].startTime) - timeToMinutes(periods[p].endTime);
    contiguousNext[p] = gap >= 0 && gap <= 10 ? 1 : 0;
  }

  const facList: Faculty[] = [];
  const facIndex = new Map<string, number>();
  for (const t of tasks) {
    const f = t.facultyOptions[0];
    if (!facIndex.has(f.id)) { facIndex.set(f.id, facList.length); facList.push(f); }
  }
  const groupList = [...groupInfo.values()];
  const groupIndex = new Map(groupList.map((g, i) => [g.key, i] as const));
  const roomIndex = new Map(usableRooms.map((r, i) => [r.id, i] as const));
  const blockIds = new Map<string, number>();
  const roomBlock = Int32Array.from(usableRooms.map(r => {
    const b = (r.block || '').trim().toLowerCase();
    if (!b) return -1;
    if (!blockIds.has(b)) blockIds.set(b, blockIds.size);
    return blockIds.get(b)!;
  }));

  const lectures: CoreLecture[] = [];
  const lectureTask: number[] = [];
  // "Same subject" key for spreading: one subject in one division (or batch), across ALL its
  // teachers (shared subjects). The solver avoids it twice a day and never back-to-back.
  const subjectKeyIndex = new Map<string, number>();
  const subjectKey = (t: Task) => {
    const k = `${t.subject.id}|${(t.divisionIds || [t.divisionId]).join('+')}|${t.batch || ''}`;
    if (!subjectKeyIndex.has(k)) subjectKeyIndex.set(k, subjectKeyIndex.size);
    return subjectKeyIndex.get(k)!;
  };
  for (const t of tasks) {
    let prev = -1;
    const roomIds = t.roomOptions.map(r => roomIndex.get(r.id)).filter((i): i is number => i !== undefined);
    // Only rooms this lecture is allowed in (practicals: labs only). Home room first when allowed.
    const prefersRoom = teacherLabTasks.has(t) || !classroomOverrides[t.subject.id] && Boolean(t.subject.roomIds?.some(id => t.roomOptions.some(r => r.id === id)));
    const homeCandidate = prefersRoom ? roomIds[0] ?? -1 : t.homeRoomId !== undefined ? roomIndex.get(t.homeRoomId) ?? -1 : -1;
    const home = roomIds.includes(homeCandidate) ? homeCandidate : -1;
    const rooms = home >= 0 ? [home, ...roomIds.filter(r => r !== home)] : roomIds;
    for (let k = 0; k < t.requiredCount; k++) {
      lectures.push({
        task: subjectKey(t),
        faculty: facIndex.get(t.facultyOptions[0].id)!,
        groups: t.groupKeys.map(g => groupIndex.get(g)!),
        len: t.blockSize,
        rooms, homeRoom: home, prefersRoom, isLab: t.isLab, prevUnit: prev,
      });
      prev = lectures.length - 1;
      lectureTask.push(t.index);
    }
  }

  const nFac = facList.length, nRoom = usableRooms.length, nGroup = groupList.length;
  const facAllowed = new Uint8Array(nFac * P);
  const facPreferred = new Uint8Array(nFac * P);
  facList.forEach((f, fi) => periods.forEach((slot, p) => {
    facAllowed[fi * P + p] = facultyStaticOk(f, slot) ? 1 : 0;
    facPreferred[fi * P + p] = facultyPrefersSlot(f, slot) ? 1 : 0;
  }));
  const grpAllowed = new Uint8Array(nGroup * P);
  groupList.forEach((g, gi) => periods.forEach((slot, p) => { grpAllowed[gi * P + p] = groupSlotOk(g, slot) ? 1 : 0; }));
  const capInt = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 999);

  // Fixed lectures (other days / semesters) block teachers, rooms and groups by real time overlap.
  const preFac = new Uint8Array(nFac * P), preRoom = new Uint8Array(nRoom * P), preGrp = new Uint8Array(nGroup * P);
  for (const e of fixedEntries) {
    const d = workingDays.indexOf(e.day);
    if (d < 0) continue;
    const es = timeToMinutes(e.startTime), ee = timeToMinutes(e.endTime);
    const gis = groupOfEntry(e).map(k => groupIndex.get(k)).filter((i): i is number => i !== undefined);
    for (let i = 0; i < dayLen[d]; i++) {
      const p = dayStart[d] + i;
      if (!overlaps(es, ee, timeToMinutes(periods[p].startTime), timeToMinutes(periods[p].endTime))) continue;
      const fi = facIndex.get(e.replacementFacultyId || e.facultyId); if (fi !== undefined) preFac[fi * P + p] = 1;
      const ri = roomIndex.get(e.classroomId); if (ri !== undefined) preRoom[ri * P + p] = 1;
      for (const gi of gis) preGrp[gi * P + p] = 1;
    }
  }

  const problem: CoreProblem = {
    P, D: workingDays.length, periodDay, contiguousNext, dayStart, dayLen,
    nFac, nRoom, nGroup, nTask: Math.max(1, subjectKeyIndex.size), lectures,
    facAllowed, facPreferred, grpAllowed, roomBlock,
    facDailyMax: Int32Array.from(facList.map(f => capInt(getFacultyDailyLimit(f, config)))),
    facWeeklyTarget: Int32Array.from(facList.map(f => (f.weeklyLoad > 0 ? f.weeklyLoad : 999))),
    facVisiting: Uint8Array.from(facList.map(f => (f.type === 'visiting' ? 1 : 0))),
    grpDailyMax: Int32Array.from(groupList.map(g => capInt(g.maxPerDay))),
    grpTarget: Int32Array.from(groupList.map(g => groupTarget(g.key))),
    preFac, preRoom, preGrp,
    timeBudgetMs: input.timeBudgetMs ?? (dayFilter ? Math.min(6000, 1200 + lectures.length * 12) : Math.min(20000, 4000 + lectures.length * 110)),
    seed: input.seed ?? 20251,
  };
  const core = lectures.length > 0 && P > 0 ? solveCore(problem, input.onProgress) : null;

  // ---- Back to app objects: one entry per period and division ----
  occ = new Occupancy();
  loadFixed(occ);
  const entries: TimetableEntry[] = [];
  const unplacedCount = new Map<number, number>();
  lectures.forEach((L, l) => {
    const t = tasks[lectureTask[l]];
    const p = core ? core.period[l] : -1;
    if (p < 0) { unplacedCount.set(t.index, (unplacedCount.get(t.index) || 0) + 1); return; }
    const room = usableRooms[core!.room[l]];
    const teacher = facList[L.faculty];
    // Combined lectures and lab blocks are ONE lecture spread over several entries.
    const groupKey = t.divisionIds.length > 1 || L.len > 1 ? generateId() : undefined;
    for (let i = 0; i < L.len; i++) {
      const slot = periods[p + i];
      occ.add(makeAssignment(t, { slot, faculty: teacher, room }));
      for (const divisionId of t.divisionIds) {
        entries.push({
          id: generateId(),
          timeSlotId: slot.id,
          subjectId: t.subject.id,
          facultyId: teacher.id,
          classroomId: room.id,
          semesterId: t.semesterId,
          divisionId,
          day: slot.day,
          startTime: slot.startTime,
          endTime: slot.endTime,
          isPublished: false,
          ...(t.batch ? { batch: t.batch } : {}),
          ...(groupKey ? { groupKey } : {}),
        });
      }
    }
  });
  const unplaced = new Map<number, { count: number; reason: string }>();
  for (const [ti, count] of unplacedCount) unplaced.set(ti, { count, reason: explain(tasks[ti]) });
  engineStats = core?.stats;

  // Safety net: verify the combined timetable (fixed + new) has zero clashes
  conflicts.push(...detectConflicts([...fixedEntries, ...entries], faculty, classrooms, subjects, semesters, config));

  const leftOut = new Map<Conflict, string[]>();
  for (const [taskIndex, info] of unplaced) {
    const t = tasks[taskIndex];
    const root = rootIssues.get(`div:${t.semesterId}:${t.divisionId}`)
      ?? t.facultyOptions.map(f => rootIssues.get(`fac:${f.id}`)).find(Boolean);
    if (root) {
      const list = leftOut.get(root) || [];
      list.push(`${t.subject.name} (Sem ${t.semesterNumber}·${t.divisionName}) ×${info.count}`);
      leftOut.set(root, list);
      continue;
    }
    addIssue(
      `Could not place ${info.count} of ${t.requiredCount} lecture(s) of ${t.subject.name} (Year ${yearOfSemester(t.semesterNumber)} · Sem ${t.semesterNumber} · Div ${t.divisionName}). ${info.reason}`,
      t.isLab && info.reason.includes('lab')
        ? ['Add another lab, or mark an existing room as Lab (Classrooms & Labs) — rooms named "LAB …" count automatically',
          'Or let another teacher take one of these practicals (Subjects → Teacher)',
          'Or reduce practical lectures per week']
        : ['Reduce the teacher\'s unavailable slots or raise their daily limit',
          'Or let another teacher take this subject (Subjects → Teacher)',
          'Or reduce lectures per week']
    );
  }
  for (const [root, list] of leftOut) {
    root.description += ` Because of this, these lectures were left out: ${list.join(', ')}.`;
  }

  return {
    success: !conflicts.some(c => c.severity === 'error'),
    entries,
    conflicts,
    autoAssignments,
    engine: engineStats,
    stats: {
      totalEntries: entries.length,
      facultyAssigned: new Set(entries.map(e => e.facultyId)).size,
      roomsUsed: new Set(entries.map(e => e.classroomId)).size,
      conflictsFound: conflicts.length,
      generatedAt: new Date().toISOString(),
    },
  };
}

// ============================================================
// Conflict Detection — by real time overlap, across ALL semesters
// ============================================================

export function detectConflicts(
  entries: TimetableEntry[],
  faculty: Faculty[],
  classrooms: Classroom[],
  _subjects: Subject[],
  semesters: Semester[],
  _config: CollegeConfig
): Conflict[] {
  const conflicts: Conflict[] = [];
  const seen = new Set<string>();

  const byDay: Record<string, TimetableEntry[]> = {};
  for (const e of entries) (byDay[e.day] ||= []).push(e);

  const divLabel = (e: TimetableEntry) => {
    const sem = semesters.find(s => s.id === e.semesterId);
    const div = sem?.divisions.find(d => d.id === e.divisionId);
    return `Sem ${sem?.number ?? '?'} · Div ${div?.name ?? '?'}${e.batch ? ` · ${e.batch}` : ''}`;
  };

  for (const [day, list] of Object.entries(byDay)) {
    const timed = list.map(e => ({ e, s: timeToMinutes(e.startTime), en: timeToMinutes(e.endTime) }));
    for (let i = 0; i < timed.length; i += 1) {
      for (let j = i + 1; j < timed.length; j += 1) {
        const A = timed[i], B = timed[j];
        if (!overlaps(A.s, A.en, B.s, B.en)) continue;
        const a = A.e, b = B.e;
        // Same combined lecture / same lab block → one lecture, not a clash.
        if (a.groupKey && a.groupKey === b.groupKey) continue;
        const pairKey = [a.id, b.id].sort().join('|');
        const at = `${day} ${a.startTime}`;

        const fa = a.replacementFacultyId || a.facultyId;
        const fb = b.replacementFacultyId || b.facultyId;
        if (fa && fa === fb && !seen.has(`f${pairKey}`)) {
          seen.add(`f${pairKey}`);
          const f = faculty.find(x => x.id === fa);
          conflicts.push({
            id: generateId(), type: 'faculty_conflict', severity: 'error',
            description: `${f?.name || 'A faculty member'} is double-booked on ${at}: ${divLabel(a)} and ${divLabel(b)}.`,
            affectedEntries: [a.id, b.id],
            suggestions: [`Move one of ${f?.name || 'their'} lectures to a free slot`],
            day, facultyId: fa,
          });
        }

        if (a.classroomId && a.classroomId === b.classroomId && !seen.has(`r${pairKey}`)) {
          seen.add(`r${pairKey}`);
          const room = classrooms.find(r => r.id === a.classroomId);
          conflicts.push({
            id: generateId(), type: 'room_conflict', severity: 'error',
            description: `Room ${room?.roomNumber || a.classroomId} is booked twice on ${at}: ${divLabel(a)} and ${divLabel(b)}.`,
            affectedEntries: [a.id, b.id],
            suggestions: ['Move one class to another slot or room'],
            day, roomId: a.classroomId,
          });
        }

        // Different batches of the same division may be in different labs at the same time.
        const differentBatches = !!a.batch && !!b.batch && a.batch !== b.batch;
        if (a.semesterId === b.semesterId && a.divisionId === b.divisionId && !differentBatches && !seen.has(`d${pairKey}`)) {
          seen.add(`d${pairKey}`);
          conflicts.push({
            id: generateId(), type: 'division_conflict', severity: 'error',
            description: `${divLabel(a)} has two lectures at the same time on ${at}.`,
            affectedEntries: [a.id, b.id],
            suggestions: ['Move one lecture to a different time slot'],
            day,
          });
        }
      }
    }
  }

  return conflicts;
}

// ============================================================
// Generate Default Time Slots from College Config
// ============================================================

export function generateDefaultTimeSlots(config: CollegeConfig): Omit<TimeSlot, 'id'>[] {
  const slots: Omit<TimeSlot, 'id'>[] = [];
  const { workingDays, startTime, endTime, lectureDuration, lunchBreakStart, lunchBreakEnd } = config;
  if (!(lectureDuration > 0)) return slots;
  // Short break between two lectures (e.g. L1 11:35–12:25, 5 minutes, L2 12:30–1:20).
  const gap = Math.max(0, Number(config.shortBreakDuration) || 0);
  const fmt = (m: number) => `${Math.floor(m / 60).toString().padStart(2, '0')}:${(m % 60).toString().padStart(2, '0')}`;
  const lunchStart = timeToMinutes(lunchBreakStart);
  const lunchEnd = timeToMinutes(lunchBreakEnd);
  const hasLunch = lunchEnd > lunchStart;

  for (const day of workingDays) {
    let now = timeToMinutes(startTime);
    const endMinutes = timeToMinutes(config.dayEndTimes?.[day] || endTime);
    let order = 1;
    let lunchDone = !hasLunch || now >= lunchEnd;

    while (now + lectureDuration <= endMinutes) {
      // The next lecture would run into the main break: put the break here, then continue after it.
      if (!lunchDone && now + lectureDuration > lunchStart) {
        slots.push({ day, startTime: lunchBreakStart, endTime: lunchBreakEnd, slotType: 'lunch', order: order++ });
        now = lunchEnd;
        lunchDone = true;
        continue;
      }
      slots.push({ day, startTime: fmt(now), endTime: fmt(now + lectureDuration), slotType: 'lecture', order: order++ });
      now += lectureDuration + gap;
    }
    // No lecture fits after the break: a break at the end of the day is not needed.
    if (slots.length && slots[slots.length - 1].day === day && slots[slots.length - 1].slotType === 'lunch') slots.pop();
  }

  return slots;
}
