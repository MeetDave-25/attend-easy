/**
 * Timetable placement engine (pure, integer-encoded, no app imports).
 *
 *   Phase 1 — CSP backtracking search
 *     • MRV: always place the lecture with the fewest legal (period, room) options next
 *     • Value ordering by soft score (≈ least-constraining / best-quality value first)
 *     • Forward checking: after a placement, every lecture sharing a teacher, group or
 *       lab must still have at least one legal option — otherwise undo immediately
 *     • Symmetry breaking: identical lectures of the same task are placed in increasing
 *       period order, so the search never tries the same timetable twice
 *     • Randomised restarts (Luby-style growing budgets); if no complete solution appears,
 *       a best-effort pass places as much as possible and the GA continues from there
 *
 *   Phase 2 — Memetic genetic algorithm (GA + local search)
 *     • Chromosome = (start period, room) per lecture; every individual is clash-free
 *     • Crossover per group, clashes repaired greedily
 *     • Mutation = random legal move or swap of two equal-length lectures of the same group
 *     • Local search (move, swap, eject-and-reinsert) with incremental cost deltas
 *     • Tournament selection + elitism, bounded by a time budget
 *
 * Model:
 *   • A "group" is a set of students that can't be in two places: a division, or one
 *     practical batch of a division. A lecture occupies one or more groups:
 *       theory → all batches of its division; batch practical → one batch;
 *       combined lecture → all batches of several divisions.
 *   • A lecture lasts `len` back-to-back periods (lab blocks), within one day.
 *
 * HARD: teacher, room, group never double-booked; teacher only in allowed periods
 * (leave / unavailable); group only inside its own hours; teacher and group daily caps;
 * blocks only on contiguous periods.
 * SOFT: unplaced, gaps, late starts, uneven days, same subject twice a day, teacher
 * 3-in-a-row, teacher changing building between back-to-back lectures, teacher above
 * weekly load (visiting weighted higher), theory outside home room; preferred periods.
 */

export interface CoreLecture {
  task: number;        // same-subject-per-day key
  faculty: number;
  groups: number[];    // student groups occupied (division batches)
  len: number;         // consecutive periods (1 = normal lecture, 2-3 = lab block)
  rooms: number[];     // allowed rooms (first = preferred / home)
  homeRoom: number;    // -1 if none
  prefersRoom?: boolean; // homeRoom is the subject's own first-choice room (also for practicals)
  isLab: boolean;
  prevUnit: number;    // previous lecture of the same task (symmetry breaking), -1 if first
}

export interface CoreProblem {
  P: number;
  D: number;
  periodDay: Int16Array;
  contiguousNext: Uint8Array; // p → 1 if p+1 is the same day and starts when p ends
  dayStart: Int32Array;
  dayLen: Int32Array;
  nFac: number;
  nRoom: number;
  nGroup: number;
  nTask: number;
  lectures: CoreLecture[];
  facAllowed: Uint8Array;     // nFac*P
  facPreferred: Uint8Array;   // nFac*P
  grpAllowed: Uint8Array;     // nGroup*P (division's own hours)
  roomBlock: Int32Array;      // nRoom → building/block id, -1 unknown
  facDailyMax: Int32Array;
  facWeeklyTarget: Int32Array;
  facVisiting: Uint8Array;
  grpDailyMax: Int32Array;
  grpTarget: Int32Array;
  preFac: Uint8Array;
  preRoom: Uint8Array;
  preGrp: Uint8Array;
  timeBudgetMs: number;
  seed: number;
  /** Fixed start period per lecture (-1 = free). Set by solveCore: first periods are planned first. */
  pin?: Int32Array;
}

export interface CoreProgress { phase: 'search' | 'optimise'; percent: number; placed: number; total: number; cost: number; generation?: number }

export interface CoreResult {
  period: Int32Array;  // start period per lecture, -1 = unplaced
  room: Int32Array;
  cost: number;
  stats: { nodes: number; restarts: number; generations: number; placed: number; total: number; completeBySearch: boolean };
}

const W = {
  UNPLACED: 100_000,
  // Every class starts with the first period, has no free period in the middle, and similar
  // days through the week (22 lectures = 4,4,4,4,3,3 — not 5,5,2…).
  EMPTY_DAY: 12000,
  SINGLE_DAY: 7000,   // a class coming for just one lecture
  NOT_FIRST: 2500,
  GAP: 4000,          // free period between two lectures
  LATE: 60,
  EVEN: 90,
  OVER_TARGET_DAY: 35,
  SAME_SUBJECT_DAY: 150,
  // Same subject in two periods in a row (separate lectures, not one lab block): avoided
  // unless there is truly no other way.
  SAME_SUBJECT_ADJACENT: 5000,
  // Free period between a teacher's lectures on one day, across all semesters and divisions.
  VISIT_GAP: 3500,    // visiting: they come for their lectures, so these are back to back
  FAC_GAP: 60,
  RUN3: 12,
  TRAVEL: 60,
  LOAD_PERM: 6,
  LOAD_VISIT: 25,
  NOT_HOME: 25,
  NOT_CHOSEN_ROOM: 150,
  PREFERRED: -8,
};

const mulberry32 = (seed: number) => () => {
  seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

class AbortSearch extends Error {}

class State {
  readonly fac: Uint8Array; readonly room: Uint8Array; readonly grp: Uint8Array;
  readonly facRoomAt: Int32Array;
  readonly facDay: Int16Array; readonly grpDay: Int16Array; readonly taskDay: Int16Array;
  /** per subject key × period: lectures starting / ending there (to spot back-to-back repeats) */
  readonly taskStart: Uint8Array; readonly taskEnd: Uint8Array;
  readonly facWeek: Int32Array;
  readonly period: Int32Array; readonly roomOf: Int32Array;
  placed = 0;

  constructor(private pr: CoreProblem) {
    const { P, D, nFac, nGroup, nTask, lectures } = pr;
    this.fac = pr.preFac.slice(); this.room = pr.preRoom.slice(); this.grp = pr.preGrp.slice();
    this.facRoomAt = new Int32Array(nFac * P).fill(-1);
    this.facDay = new Int16Array(nFac * D); this.grpDay = new Int16Array(nGroup * D);
    this.taskDay = new Int16Array(nTask * D); this.facWeek = new Int32Array(nFac);
    this.taskStart = new Uint8Array(nTask * P); this.taskEnd = new Uint8Array(nTask * P);
    for (let f = 0; f < nFac; f++) for (let p = 0; p < P; p++) if (pr.preFac[f * P + p]) { this.facDay[f * D + pr.periodDay[p]]++; this.facWeek[f]++; }
    for (let g = 0; g < nGroup; g++) for (let p = 0; p < P; p++) if (pr.preGrp[g * P + p]) this.grpDay[g * D + pr.periodDay[p]]++;
    this.period = new Int32Array(lectures.length).fill(-1);
    this.roomOf = new Int32Array(lectures.length).fill(-1);
  }

  ok(l: number, p: number, r: number, symmetry: boolean): boolean {
    const pr = this.pr; const L = pr.lectures[l]; const P = pr.P; const d = pr.periodDay[p];
    if (pr.pin && pr.pin[l] >= 0 && pr.pin[l] !== p) return false;
    for (let i = 0; i < L.len; i++) {
      const q = p + i;
      if (q >= P) return false;
      if (i > 0 && !pr.contiguousNext[q - 1]) return false;
      if (!pr.facAllowed[L.faculty * P + q] || this.fac[L.faculty * P + q] || this.room[r * P + q]) return false;
      for (const g of L.groups) if (this.grp[g * P + q] || !pr.grpAllowed[g * P + q]) return false;
    }
    if (this.facDay[L.faculty * pr.D + d] + L.len > pr.facDailyMax[L.faculty]) return false;
    for (const g of L.groups) if (this.grpDay[g * pr.D + d] + L.len > pr.grpDailyMax[g]) return false;
    if (symmetry && L.prevUnit >= 0) {
      const prev = this.period[L.prevUnit];
      if (prev >= 0 && p <= prev) return false;
    }
    return true;
  }

  place(l: number, p: number, r: number) {
    const pr = this.pr; const L = pr.lectures[l]; const P = pr.P; const d = pr.periodDay[p];
    for (let i = 0; i < L.len; i++) {
      const q = p + i;
      this.fac[L.faculty * P + q] = 1; this.room[r * P + q] = 1; this.facRoomAt[L.faculty * P + q] = r;
      for (const g of L.groups) this.grp[g * P + q] = 1;
    }
    this.facDay[L.faculty * pr.D + d] += L.len;
    for (const g of L.groups) this.grpDay[g * pr.D + d] += L.len;
    this.taskDay[L.task * pr.D + d]++;
    this.taskStart[L.task * P + p]++; this.taskEnd[L.task * P + p + L.len - 1]++;
    this.facWeek[L.faculty] += L.len;
    this.period[l] = p; this.roomOf[l] = r; this.placed++;
  }

  remove(l: number) {
    const pr = this.pr; const L = pr.lectures[l]; const P = pr.P; const p = this.period[l]; const r = this.roomOf[l];
    if (p < 0) return;
    const d = pr.periodDay[p];
    for (let i = 0; i < L.len; i++) {
      const q = p + i;
      this.fac[L.faculty * P + q] = 0; this.room[r * P + q] = 0; this.facRoomAt[L.faculty * P + q] = -1;
      for (const g of L.groups) this.grp[g * P + q] = 0;
    }
    this.facDay[L.faculty * pr.D + d] -= L.len;
    for (const g of L.groups) this.grpDay[g * pr.D + d] -= L.len;
    this.taskDay[L.task * pr.D + d]--;
    this.taskStart[L.task * P + p]--; this.taskEnd[L.task * P + p + L.len - 1]--;
    this.facWeek[L.faculty] -= L.len;
    this.period[l] = -1; this.roomOf[l] = -1; this.placed--;
  }
}

/**
 * Every class starts with the first period: choose those lectures for the whole week before
 * anything else (one free teacher and room per class and day, no lecture used twice).
 * Backtracking with random restarts; when it is impossible, the plan covering most class-days.
 */
function planFirstPeriods(pr: CoreProblem, until: number): { pin: Int32Array; missing: number; pinned: number } {
  const { P, D, lectures, nGroup } = pr;
  const rand = mulberry32((pr.seed || 1) + 77);
  const free = { ...pr, pin: undefined };
  const byGrp: number[][] = Array.from({ length: nGroup }, () => []);
  lectures.forEach((L, i) => L.groups.forEach(g => byGrp[g].push(i)));
  const cells: { g: number; p: number }[] = [];
  for (let g = 0; g < nGroup; g++) {
    if (byGrp[g].length < D) continue; // fewer lectures than days: it cannot come every day
    for (let d = 0; d < D; d++) {
      for (let p = pr.dayStart[d]; p < pr.dayStart[d] + pr.dayLen[d]; p++) {
        if (!pr.grpAllowed[g * P + p]) continue;
        if (!pr.preGrp[g * P + p]) cells.push({ g, p });
        break;
      }
    }
  }
  const best = { pin: new Int32Array(lectures.length).fill(-1), missing: cells.length, pinned: 0 };
  while (best.missing > 0 && Date.now() < until) {
    const s = new State(free);
    let nodes = 0;
    const save = (missing: number) => {
      if (missing >= best.missing) return;
      best.missing = missing; best.pin = s.period.slice(); best.pinned = s.placed;
    };
    const search = (skipped: number, skip: Set<number>): boolean => {
      if (++nodes > 4000 || skipped >= best.missing) return false;
      // Most constrained class-day first; identical lectures of a subject count once.
      let pick = -1; let options: { l: number; r: number }[] = [];
      for (let i = 0; i < cells.length; i++) {
        const { g, p } = cells[i];
        if (skip.has(i) || s.grp[g * P + p]) continue;
        const seen = new Set<string>(); const opts: { l: number; r: number }[] = [];
        for (const l of byGrp[g]) {
          if (s.period[l] >= 0) continue;
          const L = lectures[l]; const key = `${L.task}|${L.faculty}`;
          if (seen.has(key)) continue;
          const r = L.rooms.find(x => s.ok(l, p, x, false));
          if (r === undefined) continue;
          seen.add(key); opts.push({ l, r });
        }
        if (pick < 0 || opts.length < options.length) { pick = i; options = opts; }
        if (opts.length === 0) break;
      }
      if (pick < 0) { save(skipped); return skipped === 0; }
      const { p } = cells[pick];
      for (const o of options.map(v => ({ ...v, k: rand() })).sort((a, b) => a.k - b.k)) {
        s.place(o.l, p, o.r);
        if (search(skipped, skip)) return true;
        s.remove(o.l);
        if (nodes > 4000) return false;
      }
      skip.add(pick);
      const done = search(skipped + 1, skip);
      skip.delete(pick);
      return done;
    };
    search(0, new Set());
  }
  return best;
}

export function solveCore(pr: CoreProblem, onProgress?: (p: CoreProgress) => void): CoreResult {
  const plan = pr.D > 1 ? planFirstPeriods(pr, Date.now() + Math.min(1500, pr.timeBudgetMs * 0.15)) : undefined;
  if (!plan || plan.pinned === 0) return solve(pr, onProgress);
  // Pinned subjects drop the "identical lectures in order" shortcut: their order is already decided.
  const fixedTasks = new Set(pr.lectures.filter((_, i) => plan.pin[i] >= 0).map(L => `${L.task}|${L.faculty}`));
  const lectures = pr.lectures.map(L => (fixedTasks.has(`${L.task}|${L.faculty}`) ? { ...L, prevUnit: -1 } : L));
  const planned = solve({ ...pr, lectures, pin: plan.pin, timeBudgetMs: pr.timeBudgetMs * 0.35 }, onProgress, pr.timeBudgetMs * 0.5);
  if (planned.stats.placed === planned.stats.total) return planned;
  // The plan left something out: try without it and keep the better timetable.
  const plain = solve({ ...pr, timeBudgetMs: pr.timeBudgetMs * 0.5 }, onProgress);
  return plain.cost < planned.cost ? plain : planned;
}

function solve(pr: CoreProblem, onProgress?: (p: CoreProgress) => void, polishMs = 0): CoreResult {
  const { P, D, lectures } = pr;
  const N = lectures.length;
  const rand = mulberry32(pr.seed || 1);
  const t0 = Date.now();
  let polishDeadline = t0 + pr.timeBudgetMs;
  const deadline = t0 + pr.timeBudgetMs * 0.7; // the rest is for fixing late starts
  const searchDeadline = t0 + pr.timeBudgetMs * 0.45;

  const byFac: number[][] = Array.from({ length: pr.nFac }, () => []);
  const byGrp: number[][] = Array.from({ length: pr.nGroup }, () => []);
  const byRoomSet = new Map<string, number[]>();
  lectures.forEach((L, i) => {
    byFac[L.faculty].push(i);
    for (const g of L.groups) byGrp[g].push(i);
    if (L.isLab) { const k = L.rooms.join(','); byRoomSet.set(k, [...(byRoomSet.get(k) || []), i]); }
  });
  const neighbours: number[][] = lectures.map((L, i) => {
    const set = new Set<number>(byFac[L.faculty]);
    for (const g of L.groups) for (const o of byGrp[g]) set.add(o);
    if (L.isLab) for (const o of byRoomSet.get(L.rooms.join(',')) || []) set.add(o);
    set.delete(i);
    return [...set];
  });

  // ---------------- soft cost ----------------
  const grpDayCost = (s: State, g: number, d: number) => {
    const start = pr.dayStart[d], len = pr.dayLen[d];
    let first = -1, last = -1, cnt = 0, firstAllowed = -1;
    for (let i = 0; i < len; i++) {
      if (firstAllowed < 0 && pr.grpAllowed[g * P + start + i]) firstAllowed = i;
      if (s.grp[g * P + start + i]) { if (first < 0) first = i; last = i; cnt++; }
    }
    if (cnt === 0) return firstAllowed < 0 ? 0 : W.EMPTY_DAY;
    const gaps = (last - first + 1) - cnt;
    const over = Math.max(0, cnt - pr.grpTarget[g]);
    const late = Math.max(0, first - Math.max(0, firstAllowed));
    const single = cnt === 1 && pr.grpTarget[g] >= 2 ? W.SINGLE_DAY : 0;
    // cnt² is smallest over the week when the days are equal.
    return single + gaps * W.GAP + (late > 0 ? W.NOT_FIRST : 0) + late * W.LATE + over * W.OVER_TARGET_DAY + cnt * cnt * W.EVEN;
  };
  const facDayCost = (s: State, f: number, d: number) => {
    const start = pr.dayStart[d], len = pr.dayLen[d];
    let run = 0, cost = 0, first = -1, last = -1, cnt = 0;
    for (let i = 0; i < len; i++) {
      const q = f * P + start + i;
      if (s.fac[q]) {
        if (first < 0) first = i; last = i; cnt++;
        run++; if (run >= 3) cost += W.RUN3;
        if (i > 0 && s.fac[q - 1] && pr.contiguousNext[start + i - 1]) {
          const a = s.facRoomAt[q - 1], b = s.facRoomAt[q];
          if (a >= 0 && b >= 0 && a !== b) {
            const ba = pr.roomBlock[a], bb = pr.roomBlock[b];
            if (ba >= 0 && bb >= 0 && ba !== bb) cost += W.TRAVEL;
          }
        }
      } else run = 0;
    }
    if (cnt > 1) cost += (last - first + 1 - cnt) * (pr.facVisiting[f] ? W.VISIT_GAP : W.FAC_GAP);
    return cost;
  };
  const taskDayCost = (s: State, t: number, d: number) => {
    let c = Math.max(0, s.taskDay[t * D + d] - 1) * W.SAME_SUBJECT_DAY;
    if (s.taskDay[t * D + d] > 1) {
      // one lecture of this subject ends right where another one starts
      const start = pr.dayStart[d], len = pr.dayLen[d];
      for (let i = 0; i + 1 < len; i++) {
        const q = start + i;
        if (pr.contiguousNext[q] && s.taskEnd[t * P + q] && s.taskStart[t * P + q + 1]) c += W.SAME_SUBJECT_ADJACENT;
      }
    }
    return c;
  };
  const facWeekCost = (s: State, f: number) =>
    Math.max(0, s.facWeek[f] - pr.facWeeklyTarget[f]) * (pr.facVisiting[f] ? W.LOAD_VISIT : W.LOAD_PERM);
  const lectureCost = (l: number, p: number, r: number) => {
    const L = lectures[l];
    let c = 0;
    if (L.homeRoom >= 0 && r !== L.homeRoom) c += L.prefersRoom ? W.NOT_CHOSEN_ROOM : L.isLab ? 0 : W.NOT_HOME;
    if (pr.facPreferred[L.faculty * P + p]) c += W.PREFERRED;
    return c;
  };
  const totalCost = (s: State) => {
    let c = (N - s.placed) * W.UNPLACED;
    for (let g = 0; g < pr.nGroup; g++) for (let d = 0; d < D; d++) c += grpDayCost(s, g, d);
    for (let f = 0; f < pr.nFac; f++) { for (let d = 0; d < D; d++) c += facDayCost(s, f, d); c += facWeekCost(s, f); }
    for (let t = 0; t < pr.nTask; t++) for (let d = 0; d < D; d++) c += taskDayCost(s, t, d);
    for (let l = 0; l < N; l++) if (s.period[l] >= 0) c += lectureCost(l, s.period[l], s.roomOf[l]);
    return c;
  };
  const localCost = (s: State, l: number, days: number[]) => {
    const L = lectures[l];
    let c = facWeekCost(s, L.faculty);
    for (const d of days) {
      for (const g of L.groups) c += grpDayCost(s, g, d);
      c += facDayCost(s, L.faculty, d) + taskDayCost(s, L.task, d);
    }
    return c;
  };

  const valueScore = (s: State, l: number, p: number, r: number) => {
    const L = lectures[l]; const d = pr.periodDay[p]; const idx = p - pr.dayStart[d];
    const g = L.groups[0];
    let sc = 0;
    sc -= s.taskDay[L.task * D + d] * 120;
    // never right after / before another lecture of the same subject
    if ((idx > 0 && pr.contiguousNext[p - 1] && s.taskEnd[L.task * P + p - 1]) ||
        (p + L.len < P && pr.contiguousNext[p + L.len - 1] && s.taskStart[L.task * P + p + L.len])) sc -= 3000;
    const cnt = s.grpDay[g * D + d];
    if (cnt >= pr.grpTarget[g]) sc -= 35;
    const before = idx > 0 && s.grp[g * P + p - 1];
    const after = idx + L.len < pr.dayLen[d] && s.grp[g * P + p + L.len];
    if (before || after) sc += 20;
    sc -= idx * (cnt === 0 ? 10 : 3);
    sc -= s.facDay[L.faculty * D + d] * 4;
    if ((!L.isLab || L.prefersRoom) && L.homeRoom >= 0 && r === L.homeRoom) sc += 20;
    if (pr.facPreferred[L.faculty * P + p]) sc += 8;
    return sc + rand() * 2;
  };

  const values = (s: State, l: number, symmetry: boolean) => {
    const out: { p: number; r: number; sc: number }[] = [];
    const L = lectures[l];
    for (let p = 0; p < P; p++) for (const r of L.rooms) if (s.ok(l, p, r, symmetry)) out.push({ p, r, sc: valueScore(s, l, p, r) });
    return out.sort((a, b) => b.sc - a.sc);
  };
  const hasValue = (s: State, l: number, symmetry: boolean) => {
    const L = lectures[l];
    for (let p = 0; p < P; p++) for (const r of L.rooms) if (s.ok(l, p, r, symmetry)) return true;
    return false;
  };
  const countValues = (s: State, l: number, symmetry: boolean, cap: number) => {
    const L = lectures[l]; let n = 0;
    for (let p = 0; p < P; p++) {
      for (const r of L.rooms) if (s.ok(l, p, r, symmetry)) { n++; break; }
      if (n >= cap) return n;
    }
    return n;
  };

  // ---------------- Phase 1: CSP backtracking with restarts ----------------
  let nodes = 0, restarts = 0;
  let best: State | null = null;
  let completeBySearch = false;

  const pickMRV = (s: State, skip: Uint8Array): number => {
    let bestL = -1, bestN = Infinity, bestTie = -Infinity;
    for (let l = 0; l < N; l++) {
      if (s.period[l] >= 0 || skip[l]) continue;
      const n = countValues(s, l, true, bestN);
      const L = lectures[l];
      const tie = (L.isLab ? 1000 : 0) + L.len * 200 + L.groups.length * 50 + neighbours[l].length + rand();
      if (n < bestN || (n === bestN && tie > bestTie)) { bestN = n; bestL = l; bestTie = tie; if (n === 0) return l; }
    }
    return bestL;
  };

  const backtrack = (s: State, nodeLimit: number): boolean => {
    const skip = new Uint8Array(N);
    const rec = (): boolean => {
      if (s.placed === N) return true;
      if (++nodes > nodeLimit || Date.now() > searchDeadline) throw new AbortSearch();
      const l = pickMRV(s, skip);
      if (l < 0) return true;
      for (const v of values(s, l, true)) {
        s.place(l, v.p, v.r);
        let consistent = true;
        for (const n of neighbours[l]) if (s.period[n] < 0 && !hasValue(s, n, true)) { consistent = false; break; }
        if (consistent && rec()) return true;
        s.remove(l);
      }
      return false;
    };
    try { return rec(); } catch (e) { if (e instanceof AbortSearch) return false; throw e; }
  };

  const greedy = (): State => {
    const s = new State(pr);
    const skip = new Uint8Array(N);
    for (;;) {
      const l = pickMRV(s, skip);
      if (l < 0) break;
      const vals = values(s, l, false);
      if (vals.length === 0) { skip[l] = 1; continue; }
      s.place(l, vals[0].p, vals[0].r);
    }
    return s;
  };

  const luby = (i: number): number => {
    let k = 1; while ((1 << k) - 1 < i) k++;
    return (1 << k) - 1 === i ? 1 << (k - 1) : luby(i - (1 << (k - 1)) + 1);
  };

  for (let attempt = 1; Date.now() < searchDeadline; attempt++) {
    const s = new State(pr);
    const limit = Math.max(200, N * 4) * luby(attempt);
    if (backtrack(s, limit)) { best = s; completeBySearch = true; break; }
    restarts++;
    onProgress?.({ phase: 'search', percent: Math.min(45, Math.round(((Date.now() - t0) / pr.timeBudgetMs) * 100)), placed: 0, total: N, cost: 0 });
  }
  if (!best) best = greedy();

  // ---------------- Phase 2: memetic GA ----------------
  type Ind = { period: Int32Array; room: Int32Array; cost: number };
  const toInd = (s: State): Ind => ({ period: s.period.slice(), room: s.roomOf.slice(), cost: totalCost(s) });
  const fromInd = (ind: Ind): State => {
    const s = new State(pr);
    for (let l = 0; l < N; l++) if (ind.period[l] >= 0 && s.ok(l, ind.period[l], ind.room[l], false)) s.place(l, ind.period[l], ind.room[l]);
    return s;
  };

  const daysOf = (a: number, b: number) => (a === b ? [a] : [a, b]);

  const tryMove = (s: State, l: number, p: number, r: number): number => {
    const oldP = s.period[l], oldR = s.roomOf[l];
    const days = oldP >= 0 ? daysOf(pr.periodDay[oldP], pr.periodDay[p]) : [pr.periodDay[p]];
    const before = localCost(s, l, days) + (oldP >= 0 ? lectureCost(l, oldP, oldR) : W.UNPLACED);
    if (oldP >= 0) s.remove(l);
    if (!s.ok(l, p, r, false)) { if (oldP >= 0) s.place(l, oldP, oldR); return Infinity; }
    s.place(l, p, r);
    const delta = localCost(s, l, days) + lectureCost(l, p, r) - before;
    if (delta < 0) return delta;
    s.remove(l); if (oldP >= 0) s.place(l, oldP, oldR);
    return delta;
  };

  const trySwap = (s: State, a: number, b: number): boolean => {
    if (lectures[a].len !== lectures[b].len) return false;
    const pa = s.period[a], ra = s.roomOf[a], pb = s.period[b], rb = s.roomOf[b];
    if (pa < 0 || pb < 0 || pa === pb) return false;
    const days = daysOf(pr.periodDay[pa], pr.periodDay[pb]);
    const before = localCost(s, a, days) + localCost(s, b, days) + lectureCost(a, pa, ra) + lectureCost(b, pb, rb);
    s.remove(a); s.remove(b);
    const pickRoom = (l: number, p: number, cur: number) =>
      (s.ok(l, p, cur, false) ? cur : lectures[l].rooms.find(r => s.ok(l, p, r, false)) ?? -1);
    const nra = pickRoom(a, pb, ra);
    if (nra >= 0) {
      s.place(a, pb, nra);
      const nrb = pickRoom(b, pa, rb);
      if (nrb >= 0) {
        s.place(b, pa, nrb);
        const after = localCost(s, a, days) + localCost(s, b, days) + lectureCost(a, pb, nra) + lectureCost(b, pa, nrb);
        if (after < before) return true;
        s.remove(b);
      }
      s.remove(a);
    }
    s.place(a, pa, ra); s.place(b, pb, rb);
    return false;
  };

  const occupiesAt = (s: State, o: number, p: number, len: number) => {
    const po = s.period[o];
    if (po < 0) return false;
    return po < p + len && p < po + lectures[o].len;
  };

  const tryInsert = (s: State, l: number): boolean => {
    const L = lectures[l];
    const direct = values(s, l, false)[0];
    if (direct) { s.place(l, direct.p, direct.r); return true; }
    const order = Array.from({ length: P }, (_, i) => i).sort(() => rand() - 0.5);
    for (const p of order) {
      if (!pr.facAllowed[L.faculty * P + p]) continue;
      for (const r of L.rooms) {
        const blockers = new Set<number>();
        for (let o = 0; o < N && blockers.size < 2; o++) {
          if (o === l || !occupiesAt(s, o, p, L.len)) continue;
          const O = lectures[o];
          if (O.faculty === L.faculty || s.roomOf[o] === r || O.groups.some(g => L.groups.includes(g))) blockers.add(o);
        }
        if (blockers.size !== 1) continue;
        const b = [...blockers][0];
        const bp = s.period[b], br = s.roomOf[b];
        s.remove(b);
        if (s.ok(l, p, r, false)) {
          s.place(l, p, r);
          const alt = values(s, b, false)[0];
          if (alt) { s.place(b, alt.p, alt.r); return true; }
          s.remove(l);
        }
        s.place(b, bp, br);
      }
    }
    return false;
  };

  const localSearch = (s: State, rounds: number) => {
    for (let round = 0; round < rounds; round++) {
      let improved = false;
      for (let l = 0; l < N; l++) if (s.period[l] < 0 && tryInsert(s, l)) improved = true;
      const order = Array.from({ length: N }, (_, i) => i).sort(() => rand() - 0.5);
      for (const l of order) {
        if (s.period[l] < 0) continue;
        const L = lectures[l];
        let bestDelta = 0, bestP = -1, bestR = -1;
        const curP = s.period[l], curR = s.roomOf[l];
        for (let p = 0; p < P; p++) {
          if (p === curP) continue;
          for (const r of L.rooms) {
            const delta = tryMove(s, l, p, r);
            if (delta < 0) {
              s.remove(l); s.place(l, curP, curR);
              if (delta < bestDelta) { bestDelta = delta; bestP = p; bestR = r; }
            }
          }
        }
        if (bestP >= 0) { tryMove(s, l, bestP, bestR); improved = true; }
        const mates = byGrp[L.groups[0]];
        for (let k = 0; k < 6; k++) {
          const m = mates[Math.floor(rand() * mates.length)];
          if (m !== l && trySwap(s, l, m)) improved = true;
        }
      }
      if (!improved || Date.now() > polishDeadline) break;
    }
  };

  /**
   * Last polish: a class-day that starts late, has a free period in the middle, has only one
   * lecture or none. Force one of the class's lectures into the missing period, move whatever was
   * in the way (same teacher, room or class) elsewhere, and keep the result only when the whole
   * timetable got better.
   */
  const fixClassDays = (input: State, until: number): State => {
    let best = input;
    let bestCost = totalCost(best);
    const copy = (from: State) => { const c = new State(pr); for (let l = 0; l < N; l++) if (from.period[l] >= 0) c.place(l, from.period[l], from.roomOf[l]); return c; };
    /** Periods that should hold a lecture of this class but do not. */
    const missing = (s: State) => {
      const out: [number, number][] = [];
      for (let g = 0; g < pr.nGroup; g++) for (let d = 0; d < D; d++) {
        const allowed: number[] = [];
        for (let p = pr.dayStart[d]; p < pr.dayStart[d] + pr.dayLen[d]; p++) if (pr.grpAllowed[g * P + p]) allowed.push(p);
        if (allowed.length === 0) continue;
        const cnt = s.grpDay[g * D + d];
        const want = Math.min(Math.max(cnt, pr.grpTarget[g] >= 2 ? 2 : 1), allowed.length);
        for (let i = 0; i < want; i++) if (!s.grp[g * P + allowed[i]]) out.push([g, allowed[i]]);
      }
      return out;
    };
    while (Date.now() < until) {
      const targets = missing(best);
      if (targets.length === 0) break;
      const [g, p] = targets[Math.floor(rand() * targets.length)];
      const options = byGrp[g].filter(l => best.period[l] >= 0 && pr.facAllowed[lectures[l].faculty * P + p]);
      if (options.length === 0) { if (targets.length === 1) break; continue; }
      const l = options[Math.floor(rand() * options.length)];
      const L = lectures[l];
      const r = L.rooms[Math.floor(rand() * Math.min(L.rooms.length, 3))];
      const s = copy(best);
      s.remove(l);
      const out: number[] = [];
      for (let o = 0; o < N; o++) {
        if (o === l || !occupiesAt(s, o, p, L.len)) continue;
        const O = lectures[o];
        if (O.faculty === L.faculty || s.roomOf[o] === r || O.groups.some(x => L.groups.includes(x))) out.push(o);
      }
      out.forEach(o => s.remove(o));
      // The teacher or class may already have a full day: free one other lecture of that day.
      if (!s.ok(l, p, r, false)) {
        const day = pr.periodDay[p];
        const same = [...byFac[L.faculty], ...L.groups.flatMap(x => byGrp[x])].filter(o => o !== l && s.period[o] >= 0 && pr.periodDay[s.period[o]] === day);
        if (same.length) { const o = same[Math.floor(rand() * same.length)]; s.remove(o); out.push(o); }
      }
      if (!s.ok(l, p, r, false)) continue;
      s.place(l, p, r);
      for (const o of out) { const v = values(s, o, false); if (v.length) { const pick = v[Math.floor(rand() * Math.min(v.length, 4))]; s.place(o, pick.p, pick.r); } }
      if (s.placed < best.placed) for (let o = 0; o < N; o++) if (s.period[o] < 0) tryInsert(s, o);
      if (s.placed < best.placed) continue;
      localSearch(s, 2);
      const c = totalCost(s);
      if (c < bestCost) { best = s; bestCost = c; }
    }
    return best;
  };

  const mutate = (s: State, k: number) => {
    for (let i = 0; i < k; i++) {
      const l = Math.floor(rand() * N);
      if (s.period[l] < 0) continue;
      const curP = s.period[l], curR = s.roomOf[l];
      s.remove(l);
      const vals = values(s, l, false);
      if (vals.length === 0) { s.place(l, curP, curR); continue; }
      const v = vals[Math.floor(rand() * Math.min(vals.length, 6))];
      s.place(l, v.p, v.r);
    }
  };

  const crossover = (a: Ind, b: Ind): State => {
    const takeB = new Uint8Array(pr.nGroup);
    for (let g = 0; g < pr.nGroup; g++) takeB[g] = rand() < 0.5 ? 1 : 0;
    const s = new State(pr);
    const order = Array.from({ length: N }, (_, i) => i).sort(() => rand() - 0.5);
    const repair: number[] = [];
    for (const l of order) {
      const src = takeB[lectures[l].groups[0]] ? b : a;
      const p = src.period[l], r = src.room[l];
      if (p >= 0 && s.ok(l, p, r, false)) s.place(l, p, r); else repair.push(l);
    }
    for (const l of repair) { const v = values(s, l, false)[0]; if (v) s.place(l, v.p, v.r); }
    return s;
  };

  localSearch(best, 3);
  let population: Ind[] = [toInd(best)];
  const POP = 14;
  while (population.length < POP && Date.now() < deadline) {
    const s = fromInd(population[0]);
    mutate(s, 3 + Math.floor(rand() * Math.max(3, N / 10)));
    localSearch(s, 1);
    population.push(toInd(s));
  }

  let generations = 0;
  const tournament = () => {
    const x = population[Math.floor(rand() * population.length)];
    const y = population[Math.floor(rand() * population.length)];
    return x.cost <= y.cost ? x : y;
  };
  while (Date.now() < deadline) {
    population.sort((x, y) => x.cost - y.cost);
    const next: Ind[] = population.slice(0, 2);
    while (next.length < POP && Date.now() < deadline) {
      const child = crossover(tournament(), tournament());
      if (rand() < 0.7) mutate(child, 1 + Math.floor(rand() * 4));
      localSearch(child, 1);
      next.push(toInd(child));
    }
    population = next;
    generations++;
    if (onProgress && generations % 2 === 0) {
      const b = population.reduce((m, x) => (x.cost < m.cost ? x : m));
      onProgress({
        phase: 'optimise',
        percent: Math.min(99, 45 + Math.round(((Date.now() - searchDeadline) / (deadline - searchDeadline)) * 55)),
        placed: b.period.reduce((n, p) => n + (p >= 0 ? 1 : 0), 0), total: N, cost: b.cost, generation: generations,
      });
    }
  }

  const winner = population.reduce((m, x) => (x.cost < m.cost ? x : m));
  const improved = fromInd(winner);
  localSearch(improved, 2);
  let finalState = fixClassDays(improved, polishDeadline);
  if (polishMs > 0) {
    // Clean-up: small random changes, kept only when the whole timetable gets better (mainly free
    // periods in the middle). The first-period plan may be reshuffled now, never made worse.
    pr.pin = undefined;
    polishDeadline = Date.now() + polishMs;
    let cost = totalCost(finalState);
    while (Date.now() < polishDeadline) {
      if (rand() < 0.5) {
        finalState = fixClassDays(finalState, Math.min(polishDeadline, Date.now() + 250));
        cost = totalCost(finalState);
      }
      const s = fromInd(toInd(finalState));
      mutate(s, 1 + Math.floor(rand() * 5));
      localSearch(s, 2);
      const c = totalCost(s);
      if (c <= cost && s.placed >= finalState.placed) { finalState = s; cost = c; }
    }
  }
  const result = toInd(finalState);
  return {
    period: result.period,
    room: result.room,
    cost: result.cost,
    stats: { nodes, restarts, generations, placed: finalState.placed, total: N, completeBySearch },
  };
}
