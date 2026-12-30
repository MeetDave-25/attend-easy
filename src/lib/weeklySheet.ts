import type { Classroom, CollegeConfig, Faculty, Semester, Subject, TimeSlot, TimetableEntry } from '@/types';
import { sheetCode } from './collegeSheet';
import { isPracticalSubject } from './scheduler';
import { timeToMinutes } from './utils';

/**
 * The college's one-page "PROPOSED TIME TABLE": the whole week, day → semester → division across,
 * lectures down. Each cell is subject / teacher initials / room; practicals are grey and a lecture
 * taught to several divisions together is one merged cell.
 */
export interface WeekCell { lines: string[]; practical: boolean; span: number; exam?: boolean }
export interface WeekModel {
  title: string; subtitle: string; footer: string;
  days: string[];
  semesters: { number: number; divisions: string[] }[];
  /** cells[day] = the row's cells for that day, left to right (spans add up to the class count) */
  rows: { time: string; lecture: number; cells: WeekCell[][] }[];
}
export interface WeekData {
  config: CollegeConfig; timeSlots: TimeSlot[]; semesters: Semester[]; subjects: Subject[];
  classrooms: Classroom[]; faculty: Faculty[]; entries: TimetableEntry[];
}

const h12 = (hhmm: string) => { const m = timeToMinutes(hhmm); return `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, '0')}`; };
const initials = (f?: Faculty) => f?.alias?.trim()
  || (f?.name || '').replace(/^(prof|dr|mr|mrs|ms)\.?\s+/i, '').split(/\s+/).filter(Boolean).map(w => w[0].toUpperCase()).join('') || '?';

/** Even semesters run Dec–May, odd ones June–Nov. */
export const defaultTerm = (semesters: Semester[], today = new Date()) => {
  const active = semesters.filter(s => s.isActive !== false);
  const y = today.getFullYear(), month = today.getMonth();
  if (active.length > 0 && active.every(s => s.number % 2 === 1)) return `June ${y} - Nov ${y}`;
  const start = month >= 10 ? y : y - 1;
  return `Dec ${start} - May ${start + 1}`;
};

/** `examName(semesterId, day)` marks semester-days without lectures (exams this week). */
export const buildWeek = (d: WeekData, college: string, term: string, examName?: (semesterId: string, day: string) => string | undefined): WeekModel => {
  const semesters = d.semesters.filter(s => s.isActive !== false && s.divisions.length > 0).sort((a, b) => a.number - b.number);
  const days = d.config.workingDays;
  const lectureSlots = d.timeSlots.filter(s => s.slotType !== 'break' && s.slotType !== 'lunch');
  const times = [...new Map(lectureSlots.map(s => [`${s.startTime}-${s.endTime}`, s])).values()]
    .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime));
  const used = times.reduce((last, t, i) => (d.entries.some(e => e.startTime === t.startTime) ? i : last), -1);

  const rows = times.slice(0, used + 1).map((t, i) => ({
    time: `${h12(t.startTime)}-${h12(t.endTime)}`, lecture: i + 1,
    cells: days.map(day => semesters.flatMap((sem): WeekCell[] => {
      const exam = examName?.(sem.id, day);
      if (exam) return [{ lines: [exam.toUpperCase()], practical: false, span: sem.divisions.length, exam: true }];
      const out: (WeekCell & { key: string })[] = [];
      for (const div of sem.divisions) {
        const here = d.entries.filter(e => e.day === day && e.startTime === t.startTime && e.semesterId === sem.id && e.divisionId === div.id);
        // Parallel batches of one subject share a block: teachers and rooms are joined ("18-19").
        const bySubject = new Map<string, TimetableEntry[]>();
        for (const e of here) bySubject.set(e.subjectId, [...(bySubject.get(e.subjectId) || []), e]);
        let practical = false;
        const lines = [...bySubject].flatMap(([id, list]) => {
          const subject = d.subjects.find(s => s.id === id);
          const prac = subject ? isPracticalSubject(subject) : false;
          practical = practical || prac;
          const join = (v: string[]) => [...new Set(v)].sort().join('-');
          return [sheetCode(subject), ...(prac ? ['PRAC'] : []),
            join(list.map(e => initials(d.faculty.find(f => f.id === (e.replacementFacultyId || e.facultyId))))),
            join(list.map(e => d.classrooms.find(r => r.id === e.classroomId)?.roomNumber || '?'))];
        });
        const key = here.map(e => `${e.subjectId}|${e.facultyId}|${e.classroomId}`).sort().join();
        const prev = out[out.length - 1];
        if (key && prev?.key === key) prev.span += 1;
        else out.push({ key, lines, practical, span: 1 });
      }
      return out.map(({ lines, practical, span }) => ({ lines, practical, span }));
    })),
  }));
  return {
    title: college.toUpperCase(), subtitle: `PROPOSED TIME TABLE  ${term}`,
    footer: `Printed ${new Date().toLocaleDateString('en-GB').replace(/\//g, '-')}`,
    days, semesters: semesters.map(s => ({ number: s.number, divisions: s.divisions.map(x => x.name) })), rows,
  };
};

const esc = (t: string) => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const widthOf = (t: string) => [...t].reduce((w, c) => w + (/[MW@]/.test(c) ? 0.9 : /[A-Z&#]/.test(c) ? 0.72 : /[ilI.,'|\s\-tfr]/.test(c) ? 0.36 : 0.6), 0);
const fit = (t: string, width: number, size: number) => Math.min(size, Math.floor((width / Math.max(widthOf(t), 0.1)) * 10) / 10);

/** A long word in a narrow cell goes on two lines ("Block-" / "chain") instead of tiny text. */
const wrap = (t: string, width: number, size: number) => {
  if (t.length < 7 || fit(t, width, size) >= size * 0.72) return [t];
  const space = t.lastIndexOf(' ', Math.ceil(t.length / 2) + 1);
  if (space > 0) return [t.slice(0, space), t.slice(space + 1)];
  const camel = t.slice(2).search(/[A-Z]/);
  if (camel >= 0 && /[a-z]/.test(t)) return [t.slice(0, camel + 2), t.slice(camel + 2)];
  const mid = Math.ceil(t.length / 2);
  return [`${t.slice(0, mid)}-`, t.slice(mid)];
};

export const weekSvg = (m: WeekModel): { svg: string; width: number; height: number } => {
  const classes = m.semesters.reduce((n, s) => n + s.divisions.length, 0);
  const PAD = 30, TIME = 104, LEC = 42, BAR = 12, TOP = 128, H = 44, ROW = 236;
  const col = Math.max(78, Math.round(1500 / Math.max(1, classes * m.days.length)));
  const dayW = col * classes;
  const width = PAD * 2 + TIME + LEC + m.days.length * dayW + Math.max(0, m.days.length - 1) * BAR;
  const bodyTop = TOP + H * 3;
  const bottom = bodyTop + ROW * Math.max(1, m.rows.length);
  const height = bottom + 60;
  const x0 = PAD, xDays = PAD + TIME + LEC;
  const out: string[] = [];
  const box = (x: number, y: number, w: number, h: number, fill = '#fff') => out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" stroke="#111" stroke-width="1.5"/>`);
  const text = (x: number, y: number, t: string, size: number, fill = '#111', anchor = 'middle') =>
    out.push(`<text x="${x}" y="${y}" font-size="${size}" font-weight="700" fill="${fill}" text-anchor="${anchor}">${esc(t)}</text>`);

  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="Arial, 'Helvetica Neue', Roboto, sans-serif" role="img" aria-label="Weekly timetable for all semesters"><rect width="${width}" height="${height}" fill="#fff"/>`);
  text(width / 2, 52, m.title, fit(m.title, width - 80, 38), '#17365d');
  text(width / 2, 98, m.subtitle, fit(m.subtitle, width - 80, 36), '#17365d');
  box(x0, TOP, TIME, H * 3); text(x0 + TIME / 2, TOP + H * 1.5 + 8, 'Time', 24);
  box(x0 + TIME, TOP, LEC, H * 3); text(x0 + TIME + LEC / 2, TOP + H * 1.5 + 7, 'Lec', 19);
  m.rows.forEach((r, i) => {
    const y = bodyTop + i * ROW;
    const [from, to] = r.time.split('-');
    box(x0, y, TIME, ROW); text(x0 + TIME / 2, y + ROW / 2 - 6, `${from}-`, 24); text(x0 + TIME / 2, y + ROW / 2 + 22, to, 24);
    box(x0 + TIME, y, LEC, ROW); text(x0 + TIME + LEC / 2, y + ROW / 2 + 8, String(r.lecture), 22);
  });
  m.days.forEach((day, di) => {
    const left = xDays + di * (dayW + BAR);
    if (di > 0) out.push(`<rect x="${left - BAR}" y="${TOP}" width="${BAR}" height="${bottom - TOP}" fill="#444"/>`);
    box(left, TOP, dayW, H); text(left + dayW / 2, TOP + 31, day, fit(day, dayW - 10, 26));
    let x = left;
    for (const s of m.semesters) {
      const w = col * s.divisions.length, label = `sem ${s.number}`;
      box(x, TOP + H, w, H); text(x + w / 2, TOP + H + 30, label, fit(label, w - 8, 24));
      s.divisions.forEach((d, i) => { box(x + i * col, TOP + H * 2, col, H); text(x + (i + 0.5) * col, TOP + H * 2 + 30, d, fit(d, col - 8, 24)); });
      x += w;
    }
    m.rows.forEach((r, ri) => {
      let cx = left; const y = bodyTop + ri * ROW;
      for (const c of r.cells[di]) {
        const w = col * c.span;
        box(cx, y, w, ROW, c.exam ? '#fff3dc' : c.practical ? '#d9d9d9' : '#fff');
        const lines = c.lines.flatMap(t => wrap(t, w - 9, 23));
        const step = Math.min(38, (ROW - 20) / Math.max(1, lines.length));
        const start = y + ROW / 2 - ((lines.length - 1) * step) / 2 + 8;
        lines.forEach((t, li) => text(cx + w / 2, start + li * step, t, fit(t, w - 9, Math.min(23, step))));
        cx += w;
      }
    });
    out.push(`<rect x="${left}" y="${TOP}" width="${dayW}" height="${bottom - TOP}" fill="none" stroke="#111" stroke-width="3"/>`);
  });
  text(width / 2, height - 20, m.footer, 18, '#555');
  out.push('</svg>');
  return { svg: out.join(''), width, height };
};

const drawAt = async (m: WeekModel, maxPixels: number) => {
  const { svg, width, height } = weekSvg(m);
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    await new Promise<void>((ok, no) => { img.onload = () => ok(); img.onerror = () => no(new Error('Could not draw the timetable')); img.src = url; });
    // Sharp for A3 printing, but under the ~16 million pixel canvas limit of iPhones.
    const scale = Math.min(2, Math.sqrt(maxPixels / (width * height)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(width * scale); canvas.height = Math.floor(height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Not enough memory to draw the timetable');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally { URL.revokeObjectURL(url); }
};
const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) => new Promise<Blob>((ok, no) =>
  canvas.toBlob(b => (b ? ok(b) : no(new Error('Could not create the file'))), type, quality));

/** Draws the sheet and encodes it; phones with little memory get a smaller (still readable) size. */
const render = async (m: WeekModel, type: string, quality?: number) => {
  let last: unknown;
  for (const pixels of [15_000_000, 8_000_000, 4_000_000]) {
    try { const canvas = await drawAt(m, pixels); return { canvas, blob: await toBlob(canvas, type, quality) }; }
    catch (error) { last = error; }
  }
  throw last;
};

export const weekPng = async (m: WeekModel) => (await render(m, 'image/png')).blob;

/** One A4 landscape page holding the sheet as a high-resolution image (no PDF library needed). */
export const weekPdf = async (m: WeekModel) => {
  const { canvas, blob } = await render(m, 'image/jpeg', 0.93);
  const jpeg = new Uint8Array(await blob.arrayBuffer());
  const W = 842, H = 595, margin = 14;
  const k = Math.min((W - margin * 2) / canvas.width, (H - margin * 2) / canvas.height);
  const w = canvas.width * k, h = canvas.height * k;
  const content = `q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${((W - w) / 2).toFixed(2)} ${((H - h) / 2).toFixed(2)} cm /I Do Q`;
  const enc = new TextEncoder();
  const parts: Uint8Array[] = []; const offsets: number[] = []; let size = 0;
  const push = (x: string | Uint8Array) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); size += b.length; };
  const obj = (n: number, ...body: (string | Uint8Array)[]) => { offsets[n] = size; push(`${n} 0 obj\n`); body.forEach(push); push('\nendobj\n'); };
  push('%PDF-1.4\n');
  obj(1, '<</Type/Catalog/Pages 2 0 R>>');
  obj(2, '<</Type/Pages/Kids[3 0 R]/Count 1>>');
  obj(3, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${W} ${H}]/Resources<</XObject<</I 4 0 R>>>>/Contents 5 0 R>>`);
  obj(4, `<</Type/XObject/Subtype/Image/Width ${canvas.width}/Height ${canvas.height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpeg.length}>>\nstream\n`, jpeg, '\nendstream');
  obj(5, `<</Length ${content.length}>>\nstream\n${content}\nendstream`);
  const xref = size;
  push(`xref\n0 6\n0000000000 65535 f \n${[1, 2, 3, 4, 5].map(n => `${String(offsets[n]).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(parts as BlobPart[], { type: 'application/pdf' });
};
