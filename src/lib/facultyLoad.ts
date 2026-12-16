import type { Faculty, Semester, Subject } from '@/types';
import { subjectTeachers } from './subjectTeachers';
import { isPracticalSubject, subjectMatchesDivision } from './scheduler';

/**
 * Teaching load per teacher, subject by subject — the rule the generator uses:
 *  • a subject's lectures/week (normally = its credits) are taught in EVERY division it runs in
 *    (DSA 4/wk in Div A and Div B = 8 for that teacher),
 *  • a combined lecture (all divisions together) counts once,
 *  • a batch-wise practical is taught to every batch (4/wk × 3 batches = 12),
 *  • a shared subject counts only the teacher's own share.
 * Subjects on Auto have no teacher yet and are listed separately.
 */
export interface LoadLine {
  subject: Subject;
  semester: number;
  divisions: string[];   // e.g. ["A", "B"] or ["A+B"] for combined
  perWeek: number;       // this teacher's lectures/week in ONE division/batch
  times: number;         // how many divisions/batches they teach it to
  total: number;         // perWeek × times
  note?: string;         // shared: "Unit 1–2"
  shared: boolean;
  practical: boolean;
  batches?: number;      // batch-wise practical: batches per division
}

export interface TeacherLoad { total: number; lines: LoadLine[] }

const activeSemesters = (semesters: Semester[]) => (semesters.some(s => s.isActive) ? semesters.filter(s => s.isActive) : semesters);

export const planFacultyLoad = (subjects: Subject[], semesters: Semester[]): Map<string, TeacherLoad> => {
  const plan = new Map<string, TeacherLoad>();
  const sems = activeSemesters(semesters);
  for (const subject of subjects) {
    const shares = subjectTeachers(subject);
    if (shares.length === 0) continue;
    for (const sem of sems.filter(s => Number(s.number) === Number(subject.semester))) {
      const matching = sem.divisions.filter(d => subjectMatchesDivision(subject.division, d.name));
      if (matching.length === 0) continue;
      const practical = isPracticalSubject(subject);
      const combined = Boolean(subject.combined) && matching.length > 1;
      // How many separate classes this subject is taught to in this semester.
      let times = 0;
      let batchesPerDiv: number | undefined;
      if (combined) times = 1;
      else for (const d of matching) {
        const batches = (d.batches || []).filter(b => b.trim()).length;
        const perBatch = practical && batches > 0 && subject.batchWise !== false;
        if (perBatch) batchesPerDiv = batches;
        times += perBatch ? batches : 1;
      }
      const divisions = combined ? [matching.map(d => d.name).join('+')] : matching.map(d => d.name);
      for (const share of shares) {
        const line: LoadLine = {
          subject, semester: sem.number, divisions, perWeek: share.lectures, times, total: share.lectures * times,
          note: share.note, shared: shares.length > 1, practical, batches: batchesPerDiv,
        };
        const entry = plan.get(share.facultyId) || { total: 0, lines: [] };
        entry.total += line.total;
        entry.lines.push(line);
        plan.set(share.facultyId, entry);
      }
    }
  }
  for (const v of plan.values()) v.lines.sort((a, b) => a.semester - b.semester || b.total - a.total);
  return plan;
};

/** Load status against the teacher's weekly load (target for permanent, agreed maximum for visiting). */
export const loadStatus = (f: Faculty, total: number): { tone: 'none' | 'under' | 'ok' | 'over'; text: string } => {
  const limit = Number(f.weeklyLoad) || 0;
  if (limit <= 0) return { tone: 'none', text: `${total} lectures a week` };
  if (total > limit) return { tone: 'over', text: `${total} / ${limit} — ${total - limit} over ${f.type === 'visiting' ? 'the agreed lectures' : 'normal load'}` };
  if (total < limit) return { tone: 'under', text: `${total} / ${limit} — ${limit - total} free` };
  return { tone: 'ok', text: `${total} / ${limit} — full` };
};

/** "DSA · Sem 2 · Div A, B · 4/wk × 2 = 8" */
export const describeLine = (l: LoadLine) => {
  const where = l.divisions.length === 1 ? `Div ${l.divisions[0]}` : `Div ${l.divisions.join(', ')}`;
  const mult = l.times > 1 ? ` × ${l.times}${l.batches ? ' batches' : ''} = ${l.total}` : '';
  return `${where} · ${l.perWeek}/wk${mult}`;
};
