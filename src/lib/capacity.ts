/**
 * Capacity check: does the college's data fit into the week at all?
 * Does the arithmetic for the admin (lectures needed vs. periods available)
 * and builds an automatic fix plan.
 */
import { CollegeConfig, Faculty, Semester, Subject, TimeSlot, LeaveEntry, Classroom } from '@/types';
import {
  subjectMatchesDivision, isDuringLunch, isFacultyOnLeave,
  getFacultyHardWeeklyLimit, getFacultyDailyLimit, yearOfSemester,
  isLabRoom, isPracticalSubject,
} from './scheduler';
import { generateId, timeToMinutes } from './utils';
import { facultyAvailableAt } from './facultyAvailability';
import { subjectTeachers } from './subjectTeachers';

export interface DivisionLoad {
  key: string;
  label: string;
  need: number;
  available: number;
  ok: boolean;
  /** How the week will look, e.g. "3 a day" or "4–5 a day". */
  perDayText: string;
  maxPerDay?: number;
  semesterId: string;
  divisionId: string;
}

export interface FacultyLoad {
  faculty: Faculty;
  need: number;
  usable: number;
  dailyLimit: number;
  weeklyCap: number; // Infinity for permanent
  ok: boolean;
  /** Subjects (with division) this faculty teaches, for the breakdown. */
  parts: string[];
}

export interface DuplicateGroup {
  label: string;
  keep: Subject;
  extras: Subject[];
}

export interface DuplicateFaculty {
  label: string;
  keep: Faculty;
  extras: Faculty[];
}

export interface SubjectMismatch {
  subject: Subject;
  faculty: Faculty;
}

/** "Prof. Vikas Sir", "VIKAS", "vikas sir" → "vikas" */
export const normalizePersonName = (name: string) => String(name || '')
  .toLowerCase()
  .replace(/\b(prof|professor|dr|mr|mrs|ms|miss|sir|madam|maam|ma'am|mam|asst|assistant)\b\.?/g, ' ')
  .replace(/[^a-z\s]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

export interface FixPlan {
  periodsPerDay: { from: number; to: number; newEndTime: string } | null;
  /** Periods per day needed but impossible before 19:00 → suggest more days instead. */
  cannotExtend: boolean;
  facultyDaily: { faculty: Faculty; from: number; to: number }[];
  visitingWeekly: { faculty: Faculty; from: number; to: number }[];
  divisionDaily: { semesterId: string; divisionId: string; label: string; from: number; to: number }[];
  /** Faculty that still won't fit because of unavailable slots / leave. */
  stillShort: { faculty: Faculty; need: number; usable: number }[];
  hasChanges: boolean;
}

export interface CapacityReport {
  days: string[];
  periodsPerDay: number;     // most common lecture periods in a day
  weeklyPeriods: number;
  divisions: DivisionLoad[];
  faculty: FacultyLoad[];
  duplicates: DuplicateGroup[];
  unassigned: Subject[];
  labs: { rooms: string[]; demand: number; supply: number; ok: boolean };
  /** Same person entered more than once (the generator would treat them as two people!). */
  duplicateFaculty: DuplicateFaculty[];
  /** Subject's teacher does not list the subject under "Subjects can teach". */
  mismatches: SubjectMismatch[];
  ok: boolean;
  plan: FixPlan;
}

const fmt = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const LATEST_END = 19 * 60;

const lectureSlotsOf = (slots: TimeSlot[], config: CollegeConfig) =>
  slots.filter(s => (s.slotType === 'lecture' || s.slotType === 'lab') && !isDuringLunch(s, config));

export function analyzeCapacity(input: {
  config: CollegeConfig;
  faculty: Faculty[];
  subjects: Subject[];
  semesters: Semester[];
  timeSlots: TimeSlot[];
  leaveEntries: LeaveEntry[];
  classrooms?: Classroom[];
}): CapacityReport {
  const { config, faculty, subjects, semesters, timeSlots, leaveEntries, classrooms = [] } = input;
  const days = config.workingDays;
  const lectureSlots = lectureSlotsOf(timeSlots, config);
  const perDay: Record<string, TimeSlot[]> = {};
  for (const d of days) perDay[d] = lectureSlots.filter(s => s.day === d);
  const weeklyPeriods = days.reduce((n, d) => n + perDay[d].length, 0);
  const counts = days.map(d => perDay[d].length);
  const periodsPerDay = counts.length ? Math.max(...counts) : 0;

  const active = semesters.some(s => s.isActive) ? semesters.filter(s => s.isActive) : semesters;

  // ---- Division and faculty demand ----
  const divisions: DivisionLoad[] = [];
  const facNeed = new Map<string, { need: number; parts: string[] }>();
  for (const sem of active) {
    for (const div of sem.divisions) {
      const subs = subjects.filter(s => Number(s.semester) === Number(sem.number) && subjectMatchesDivision(s.division, div.name));
      const need = subs.reduce((n, s) => n + Math.max(0, Number(s.lectureCountPerWeek) || 0), 0);
      const cap = Number(div.maxLecturesPerDay) > 0 ? Number(div.maxLecturesPerDay) : undefined;
      // Division's own hours (e.g. 09:00–13:00) limit which periods it can use.
      const ds = div.startTime ? timeToMinutes(div.startTime) : -Infinity;
      const de = div.endTime ? timeToMinutes(div.endTime) : Infinity;
      const inHours = (sl: TimeSlot) => timeToMinutes(sl.startTime) >= ds && timeToMinutes(sl.endTime) <= de;
      const available = days.reduce((n, d) => n + Math.min(perDay[d].filter(inHours).length, cap ?? Infinity), 0);
      const lo = Math.floor(need / Math.max(days.length, 1));
      const hi = Math.ceil(need / Math.max(days.length, 1));
      divisions.push({
        key: `${sem.id}:${div.id}`,
        label: `Year ${yearOfSemester(sem.number)} · Sem ${sem.number} · Div ${div.name}`,
        need, available, ok: need <= available,
        perDayText: need === 0 ? 'no lectures' : lo === hi ? `${hi} a day` : `${lo}–${hi} a day`,
        maxPerDay: cap, semesterId: sem.id, divisionId: div.id,
      });
      const batches = (div.batches || []).filter(b => b.trim());
      for (const s of subs) {
        const shares = subjectTeachers(s);
        if (shares.length === 0) continue;
        // A combined lecture is taught once for all its divisions: count it on the first one only.
        const matching = sem.divisions.filter(d => subjectMatchesDivision(s.division, d.name));
        if (s.combined && matching.length > 1 && matching[0].id !== div.id) continue;
        // A batch-wise practical is taught separately to every batch.
        const times = isPracticalSubject(s) && batches.length > 0 && s.batchWise !== false ? batches.length : 1;
        // Shared subject: each teacher counts only their own share.
        for (const share of shares) {
          const entry = facNeed.get(share.facultyId) || { need: 0, parts: [] };
          const n = share.lectures * times;
          entry.need += n;
          entry.parts.push(`${s.name}${share.note ? ` (${share.note})` : ''} · Sem ${sem.number}-${s.combined && matching.length > 1 ? matching.map(d => d.name).join('+') : div.name}${times > 1 ? ` (${times} batches)` : ''} (${n})`);
          facNeed.set(share.facultyId, entry);
        }
      }
    }
  }

  const usableFor = (f: Faculty, dailyLimit: number, slotsPerDay?: number) =>
    days.reduce((sum, d) => {
      if (isFacultyOnLeave(f.id, d, leaveEntries)) return sum;
      const free = slotsPerDay !== undefined
        ? slotsPerDay - perDay[d].filter(s => !facultyAvailableAt(f, s)).length
        : perDay[d].filter(s => facultyAvailableAt(f, s)).length;
      return sum + Math.min(Math.max(free, 0), dailyLimit);
    }, 0);

  const facultyLoads: FacultyLoad[] = faculty
    .filter(f => facNeed.has(f.id))
    .map(f => {
      const { need, parts } = facNeed.get(f.id)!;
      const dailyLimit = getFacultyDailyLimit(f, config);
      const weeklyCap = getFacultyHardWeeklyLimit(f);
      const usable = usableFor(f, dailyLimit);
      return { faculty: f, need, usable, dailyLimit, weeklyCap, parts, ok: need <= usable && need <= weeklyCap };
    })
    .sort((a, b) => Number(a.ok) - Number(b.ok) || b.need - a.need);

  // ---- Duplicate subjects (same name/code, semester and division) ----
  const groups = new Map<string, Subject[]>();
  for (const s of subjects) {
    const key = `${(s.code || s.name).trim().toLowerCase()}|${s.semester}|${String(s.division || 'all').trim().toLowerCase()}`;
    groups.set(key, [...(groups.get(key) || []), s]);
  }
  const duplicates: DuplicateGroup[] = [...groups.values()]
    .filter(list => list.length > 1)
    .map(list => ({ label: `${list[0].name} (Sem ${list[0].semester}, Div ${list[0].division || 'All'})`, keep: list[0], extras: list.slice(1) }));

  const unassigned = subjects.filter(s => !s.facultyId);

  // ---- Labs: every practical lecture needs a lab, and one lab holds one class at a time ----
  const labRooms = classrooms.filter(r => r.status !== 'maintenance' && isLabRoom(r));
  let labDemand = 0;
  for (const sem of active) for (const div of sem.divisions) {
    const nb = (div.batches || []).filter(b => b.trim()).length;
    labDemand += subjects
      .filter(s => Number(s.semester) === Number(sem.number) && subjectMatchesDivision(s.division, div.name) && isPracticalSubject(s))
      .reduce((n, s) => n + Math.max(0, Number(s.lectureCountPerWeek) || 0) * (nb > 0 && s.batchWise !== false ? nb : 1), 0);
  }
  const labSupply = labRooms.length * weeklyPeriods;
  // ---- Data check: duplicate teachers and suspicious teacher–subject links ----
  const byName = new Map<string, Faculty[]>();
  for (const f of faculty) {
    const key = normalizePersonName(f.name) || (f.email || '').trim().toLowerCase();
    if (!key) continue;
    byName.set(key, [...(byName.get(key) || []), f]);
  }
  for (const f of faculty) {
    const email = (f.email || '').trim().toLowerCase();
    if (!email) continue;
    for (const [key, list] of byName) {
      if (list.includes(f)) continue;
      if (list.some(o => (o.email || '').trim().toLowerCase() === email)) { byName.set(key, [...list, f]); }
    }
  }
  const seenFac = new Set<string>();
  const duplicateFaculty: DuplicateFaculty[] = [...byName.values()]
    .filter(list => list.length > 1)
    .map(list => list.filter(f => !seenFac.has(f.id) && seenFac.add(f.id)))
    .filter(list => list.length > 1)
    .map(list => {
      // keep the record that teaches the most subjects
      const sorted = [...list].sort((a, b) =>
        subjects.filter(x => x.facultyId === b.id).length - subjects.filter(x => x.facultyId === a.id).length);
      return { label: list.map(f => f.name).join(' = '), keep: sorted[0], extras: sorted.slice(1) };
    });
  const mismatches: SubjectMismatch[] = subjects
    .map(sub => ({ subject: sub, faculty: faculty.find(f => f.id === sub.facultyId) }))
    .filter((m): m is SubjectMismatch => !!m.faculty && (m.faculty.subjectIds?.length || 0) > 0 && !m.faculty.subjectIds.includes(m.subject.id));

  const labs = { rooms: labRooms.map(r => r.roomNumber), demand: labDemand, supply: labSupply, ok: labDemand <= labSupply * 0.85 || labDemand === 0 };

  // ---- Fix plan ----
  const dayCount = Math.max(days.length, 1);
  // Divisions blocked only by their own "max per day" → raise that cap instead of adding periods.
  const divisionDaily: FixPlan['divisionDaily'] = divisions
    .filter(d => !d.ok && d.maxPerDay !== undefined && d.need <= weeklyPeriods)
    .map(d => ({ semesterId: d.semesterId, divisionId: d.divisionId, label: d.label, from: d.maxPerDay!, to: Math.ceil(d.need / dayCount) }));
  const maxDivNeed = Math.max(0, ...divisions.map(d => d.need));
  const maxFacNeed = Math.max(0, ...facultyLoads.map(f => f.need));
  const maxNeed = Math.max(maxDivNeed, maxFacNeed);
  // Only as many periods as the busiest division/teacher really needs — no extra padding.
  const targetPerDay = Math.ceil(maxNeed / dayCount);

  let periodsPlan: FixPlan['periodsPerDay'] = null;
  let cannotExtend = false;
  if (periodsPerDay > 0 && targetPerDay > periodsPerDay && (maxDivNeed > weeklyPeriods || maxFacNeed > weeklyPeriods)) {
    const extra = targetPerDay - periodsPerDay;
    const lastEnd = Math.max(...lectureSlots.map(s => timeToMinutes(s.endTime)), timeToMinutes(config.endTime));
    let end = lastEnd;
    const ls = timeToMinutes(config.lunchBreakStart), le = timeToMinutes(config.lunchBreakEnd);
    for (let i = 0; i < extra; i += 1) {
      if (end < le && end + config.lectureDuration > ls) end = le;
      end += config.lectureDuration;
    }
    if (end > LATEST_END) cannotExtend = true;
    else periodsPlan = { from: periodsPerDay, to: targetPerDay, newEndTime: fmt(end) };
  }
  const plannedPerDay = periodsPlan ? periodsPlan.to : periodsPerDay;

  const facultyDaily: FixPlan['facultyDaily'] = [];
  const visitingWeekly: FixPlan['visitingWeekly'] = [];
  const stillShort: FixPlan['stillShort'] = [];
  for (const fl of facultyLoads) {
    const f = fl.faculty;
    if (fl.need > fl.weeklyCap) visitingWeekly.push({ faculty: f, from: fl.weeklyCap, to: fl.need });
    let daily = fl.dailyLimit;
    const neededDaily = Math.min(plannedPerDay, Math.ceil(fl.need / dayCount) + 1);
    if (usableFor(f, daily, plannedPerDay) < fl.need && Number.isFinite(daily) && neededDaily > daily) {
      facultyDaily.push({ faculty: f, from: daily, to: neededDaily });
      daily = neededDaily;
    }
    const after = usableFor(f, daily, plannedPerDay);
    if (after < fl.need) stillShort.push({ faculty: f, need: fl.need, usable: after });
  }

  const plan: FixPlan = {
    periodsPerDay: periodsPlan,
    cannotExtend,
    facultyDaily,
    visitingWeekly,
    divisionDaily,
    stillShort,
    hasChanges: !!periodsPlan || facultyDaily.length > 0 || visitingWeekly.length > 0 || divisionDaily.length > 0,
  };

  return {
    days, periodsPerDay, weeklyPeriods, divisions,
    faculty: facultyLoads, duplicates, unassigned, labs, duplicateFaculty, mismatches,
    ok: divisions.every(d => d.ok) && facultyLoads.every(f => f.ok) && duplicates.length === 0 && labs.ok && duplicateFaculty.length === 0,
    plan,
  };
}

/**
 * Adds lecture periods at the end of every working day (existing periods keep their IDs,
 * so faculty preferences and unavailable slots stay valid).
 */
export function appendLecturePeriods(timeSlots: TimeSlot[], config: CollegeConfig, targetPerDay: number): TimeSlot[] {
  const result = [...timeSlots];
  const ls = timeToMinutes(config.lunchBreakStart), le = timeToMinutes(config.lunchBreakEnd);
  for (const day of config.workingDays) {
    const daySlots = result.filter(s => s.day === day);
    let count = lectureSlotsOf(daySlots, config).length;
    let cursor = daySlots.length
      ? Math.max(...daySlots.map(s => timeToMinutes(s.endTime)))
      : timeToMinutes(config.startTime);
    let order = daySlots.length ? Math.max(...daySlots.map(s => s.order)) + 1 : 1;
    while (count < targetPerDay) {
      if (cursor < le && cursor + config.lectureDuration > ls) cursor = le; // skip lunch
      result.push({
        id: generateId(), day,
        startTime: fmt(cursor), endTime: fmt(cursor + config.lectureDuration),
        slotType: 'lecture', order: order++,
      });
      cursor += config.lectureDuration;
      count += 1;
    }
  }
  return result;
}

/**
 * Applies a fix plan to the store and returns plain-language notes of what changed.
 * Used by "Fix automatically" and by the one-click generator.
 */
export function applyFixPlan(plan: FixPlan): string[] {
  const store = storeRef.current;
  if (!store) return [];
  const s = store.getState();
  const notes: string[] = [];
  if (plan.periodsPerDay) {
    s.setTimeSlots(appendLecturePeriods(s.timeSlots, s.collegeConfig, plan.periodsPerDay.to));
    s.updateCollegeConfig({ endTime: plan.periodsPerDay.newEndTime });
    notes.push(`Lecture periods per day: ${plan.periodsPerDay.from} → ${plan.periodsPerDay.to} (college now ends at ${plan.periodsPerDay.newEndTime})`);
  }
  for (const c of plan.facultyDaily) {
    s.updateFaculty(c.faculty.id, { dailyLoad: c.to });
    notes.push(`${c.faculty.name}: daily limit ${c.from} → ${c.to}`);
  }
  for (const c of plan.visitingWeekly) {
    s.updateFaculty(c.faculty.id, { weeklyLoad: c.to });
    notes.push(`${c.faculty.name} (visiting): weekly lectures ${c.from} → ${c.to}`);
  }
  for (const c of plan.divisionDaily) {
    s.updateDivision(c.semesterId, c.divisionId, { maxLecturesPerDay: c.to });
    notes.push(`${c.label}: max lectures/day ${c.from} → ${c.to}`);
  }
  return notes;
}

/** Set once by the app so applyFixPlan can reach the store without a hard import cycle. */
interface FixableStore {
  getState: () => {
    timeSlots: TimeSlot[];
    collegeConfig: CollegeConfig;
    setTimeSlots: (slots: TimeSlot[]) => void;
    updateCollegeConfig: (c: Partial<CollegeConfig>) => void;
    updateFaculty: (id: string, u: Partial<Faculty>) => void;
    updateDivision: (semesterId: string, divisionId: string, u: { maxLecturesPerDay?: number }) => void;
  };
}
export const storeRef: { current: FixableStore | null } = { current: null };
