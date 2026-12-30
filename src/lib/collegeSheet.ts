import type { Classroom, CollegeConfig, LeaveEntry, Semester, Subject, Substitution, TimeSlot, TimetableEntry } from '@/types';
import { examOn, lectureStateOn, weekdayOf } from './dailyStatus';
import { timeToMinutes } from './utils';

/**
 * The college's official one-page "Class Timetable" for a date: SEM 2 / 4 / 6 / 8 side by side,
 * L1, L2… down the side, "DS – 16" (short subject – room) in each cell and a band for the break.
 * Drawn as SVG so the screen, the downloaded image and the printed page are identical.
 */

/** Alias, else a short name in the subject's brackets ("… using C (DS)" → DS), else the name. */
export const sheetCode = (subject?: Pick<Subject, 'name' | 'alias'>) => {
  if (!subject) return 'Lecture';
  if (subject.alias?.trim()) return subject.alias.trim();
  const inBrackets = subject.name.match(/\(([^()]{1,24})\)\s*$/)?.[1]?.split('/')[0].trim();
  if (inBrackets) return /^[A-Z]?[a-z]{1,3}$/.test(inBrackets) ? inBrackets.toUpperCase() : inBrackets; // Env → ENV, IoT stays
  return subject.name.trim();
};

export interface SheetCell { text: string; cancelled: boolean; exam?: boolean }
export interface SheetRow { kind: 'lecture' | 'break'; label: string; time: string; minutes: number; cells: SheetCell[] }
export interface SheetModel {
  college: string; programme: string; dateLabel: string; holiday?: string;
  semesters: { number: number; divisions: string[] }[];
  rows: SheetRow[];
}

export interface SheetData {
  config: CollegeConfig; timeSlots: TimeSlot[]; semesters: Semester[]; subjects: Subject[]; classrooms: Classroom[];
  entries: TimetableEntry[]; leaves: LeaveEntry[]; substitutions: Substitution[];
}

/** "13:25" → "01:25 PM" */
export const clock = (hhmm: string) => {
  const m = timeToMinutes(hhmm);
  const h = Math.floor(m / 60);
  return `${String(h % 12 || 12).padStart(2, '0')}:${String(m % 60).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};

export const buildSheet = (data: SheetData, iso: string, names: { college: string; programme: string }): SheetModel => {
  const day = weekdayOf(iso);
  const semesters = data.semesters.filter(s => s.isActive !== false && s.divisions.length > 0).sort((a, b) => a.number - b.number);
  const columns = semesters.flatMap(sem => sem.divisions.map(div => ({ sem, div })));
  const paused = new Map(semesters.map(s => [s.id, examOn(s.id, iso, data.config)] as const));
  const allEntries = data.entries.filter(e => e.day === day);
  // Rows follow the semesters that have lectures; if all of them pause, the normal rows stay.
  const running = allEntries.filter(e => !paused.get(e.semesterId));
  const dayEntries = running.length > 0 ? running : allEntries;
  const slots = data.timeSlots.filter(s => s.day === day).sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime));
  const isBreak = (s: TimeSlot) => s.slotType === 'break' || s.slotType === 'lunch';
  const used = (s: TimeSlot) => dayEntries.some(e => e.timeSlotId === s.id);
  // Stop after the last lecture of the day; earlier empty periods stay (shown as "–").
  const lastUsed = slots.reduce((last, s, i) => (used(s) ? i : last), -1);
  const ctx = { leaves: data.leaves, substitutions: data.substitutions, config: data.config };

  let lecture = 0;
  const rows = slots.slice(0, lastUsed + 1).map((slot): SheetRow => {
    const minutes = timeToMinutes(slot.endTime) - timeToMinutes(slot.startTime);
    const time = `${clock(slot.startTime)} – ${clock(slot.endTime)}`;
    if (isBreak(slot)) return { kind: 'break', label: 'BREAK', time, minutes, cells: [] };
    lecture += 1;
    const cells = columns.map(({ sem, div }): SheetCell => {
      const exam = paused.get(sem.id);
      if (exam) return { text: exam.name.toUpperCase(), cancelled: false, exam: true };
      const here = dayEntries.filter(e => e.timeSlotId === slot.id && e.semesterId === sem.id && e.divisionId === div.id);
      if (here.length === 0) return { text: '–', cancelled: false };
      // Batches in parallel labs: "WAD – 18 & 19"; different subjects are joined with "/".
      const rooms = new Map<string, Set<string>>();
      for (const e of here) {
        const code = sheetCode(data.subjects.find(s => s.id === e.subjectId));
        if (!rooms.has(code)) rooms.set(code, new Set());
        rooms.get(code)!.add(data.classrooms.find(r => r.id === e.classroomId)?.roomNumber || '?');
      }
      return {
        text: [...rooms].map(([code, r]) => `${code} – ${[...r].sort().join(' & ')}`).join(' / '),
        cancelled: here.every(e => lectureStateOn(e, iso, ctx).state === 'cancelled'),
      };
    });
    return { kind: 'lecture', label: `L${lecture}`, time, minutes, cells };
  });

  return {
    ...names, rows,
    dateLabel: new Date(`${iso}T00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).replace(/^(\w+) /, '$1, '),
    holiday: data.config.holidays?.find(h => h.date === iso)?.name,
    semesters: semesters.map(s => ({ number: s.number, divisions: s.divisions.map(d => d.name) })),
  };
};

const FONT = "'Segoe UI', Roboto, 'Noto Sans', 'Helvetica Neue', Arial, sans-serif";
const esc = (t: string) => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

/** Rough width of bold text at size 1 (safe side), so long names shrink instead of overflowing. */
const widthOf = (t: string) => [...t].reduce((w, c) => w + (/[MW@%]/.test(c) ? 0.95 : /[A-Z&#–]/.test(c) ? 0.7 : /[ilI.,'|\s]/.test(c) ? 0.32 : 0.6), 0);
/** Close estimate for the date line, so the calendar icon sits right next to it. */
const dateWidth = (t: string) => [...t].reduce((w, c) => w + (/[mMWD]/.test(c) ? 0.85 : /[ ,.]/.test(c) ? 0.27 : /[rtJ]/.test(c) ? 0.4 : /[lij]/.test(c) ? 0.29 : 0.57), 0);
const fit = (t: string, width: number, size: number) => Math.min(size, Math.floor((width / Math.max(widthOf(t), 0.1)) * 10) / 10);

export const sheetSvg = (m: SheetModel): { svg: string; width: number; height: number } => {
  const nCols = Math.max(1, m.semesters.reduce((n, s) => n + s.divisions.length, 0));
  const LEFT = 23, TIME_W = 239, TOP = 194;
  const colW = Math.max(210, Math.round(995 / nCols));
  const cellSize = nCols > 4 ? 27 : 32; // one size for normal cells; only very long text shrinks
  const tableW = TIME_W + colW * nCols;
  const width = tableW + LEFT * 2;
  const HEAD = 64, SUB = 50, ROW = 84, BREAK = 90;
  const bodyH = m.rows.reduce((h, r) => h + (r.kind === 'break' ? BREAK : ROW), 0) || ROW;
  const tableH = HEAD + SUB + bodyH;
  const height = TOP + tableH + 117;
  const right = LEFT + tableW;
  const out: string[] = [];
  const text = (x: number, y: number, t: string, size: number, o: { fill?: string; weight?: number; anchor?: string; extra?: string } = {}) =>
    out.push(`<text x="${x}" y="${y}" font-size="${size}" font-weight="${o.weight ?? 700}" fill="${o.fill ?? '#0b0f1a'}" text-anchor="${o.anchor ?? 'middle'}" ${o.extra ?? ''}>${esc(t)}</text>`);
  const line = (x1: number, y1: number, x2: number, y2: number, c = '#5f86ad') => out.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${c}" stroke-width="1"/>`);
  const rect = (x: number, y: number, w: number, h: number, fill: string) => out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`);

  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="${FONT}" role="img" aria-label="${esc(`Class timetable, ${m.dateLabel}`)}">`);
  out.push(`<defs><linearGradient id="hd" x1="0" x2="1"><stop offset="0" stop-color="#062a5e"/><stop offset="1" stop-color="#0b4485"/></linearGradient><clipPath id="tb"><rect x="${LEFT}" y="${TOP}" width="${tableW}" height="${tableH}" rx="12"/></clipPath></defs>`);
  rect(0, 0, width, height, '#f5f9ff');
  out.push(`<path d="M0 ${height - 116} C ${width * 0.2} ${height - 70}, ${width * 0.3} ${height - 10}, ${width * 0.42} ${height} L0 ${height} Z" fill="#d6e8fc"/><path d="M${width} ${height - 97} C ${width * 0.88} ${height - 80}, ${width * 0.8} ${height - 20}, ${width * 0.66} ${height} L${width} ${height} Z" fill="#d6e8fc"/>`);
  // Header
  rect(0, 0, width, 137, 'url(#hd)');
  out.push(`<path d="M${width - 400} 0 C ${width - 440} 60, ${width - 480} 110, ${width - 520} 137 L${width} 137 L${width} 0 Z" fill="#ffffff" opacity="0.06"/>`);
  rect(41, 32, 4, 74, '#ffffff');
  text(66, 57, m.college, fit(m.college, width - 66 - 400, 34), { fill: '#fff', anchor: 'start' });
  text(66, 103, `${m.programme} Programme`, 26, { fill: '#e3edf9', weight: 400, anchor: 'start' });
  out.push(`<rect x="${width - 317}" y="24" width="285" height="49" rx="12" fill="#fff"/>`);
  text(width - 174, 60, 'Class Timetable', 33, { fill: '#04122e' });
  const dateSize = 25;
  text(width - 33, 110, m.dateLabel, dateSize, { fill: '#fff', anchor: 'end' });
  const cx = width - 33 - dateWidth(m.dateLabel) * dateSize - 42;
  out.push(`<g stroke="#fff" stroke-width="2.4" fill="none"><rect x="${cx}" y="89" width="25" height="24" rx="3"/><path d="M${cx} 96h25M${cx + 7} 85v7M${cx + 18} 85v7"/></g>`);

  // Table
  out.push('<g clip-path="url(#tb)">');
  rect(LEFT, TOP, tableW, tableH, '#fbfdff');
  rect(LEFT, TOP, tableW, HEAD, '#0a3a73');
  rect(LEFT, TOP, TIME_W, HEAD, '#052453');
  rect(LEFT, TOP + HEAD, tableW, SUB, '#d3e5fd');
  rect(LEFT, TOP + HEAD, TIME_W, SUB + bodyH, '#dfeaf7');
  text(LEFT + TIME_W / 2, TOP + 41, 'TIME SLOT', 24, { fill: '#fff' });
  let x = LEFT + TIME_W;
  for (const s of m.semesters) {
    const w = colW * s.divisions.length;
    line(x, TOP, x, TOP + HEAD, '#ffffff');
    text(x + w / 2, TOP + 43, `SEM ${s.number}`, 32, { fill: '#fff' });
    s.divisions.forEach((d, i) => {
      const label = `${m.programme} – SEM ${s.number}${s.divisions.length > 1 ? ` (${d})` : ''}`;
      text(x + colW * (i + 0.5), TOP + HEAD + 33, label, fit(label, colW - 16, 23));
    });
    x += w;
  }
  let y = TOP + HEAD + SUB;
  line(LEFT, y, right, y);
  for (const r of m.rows) {
    const h = r.kind === 'break' ? BREAK : ROW;
    if (r.kind === 'break') {
      rect(LEFT, y, tableW, h, '#feecd8');
      text(LEFT + TIME_W / 2, y + 40, 'BREAK', 27);
      text(LEFT + TIME_W / 2, y + 68, `${r.minutes} Minutes`, 21, { weight: 600 });
      line(LEFT + TIME_W, y + 17, LEFT + TIME_W, y + h - 17, '#04122e');
      const mid = LEFT + TIME_W + (tableW - TIME_W) / 2;
      text(mid, y + 41, `BREAK (${r.minutes} MINUTES)`, 29, { fill: '#04122e' });
      text(mid, y + 72, r.time, 23, { weight: 600, fill: '#04122e' });
      line(LEFT + TIME_W + 82, y + 46, mid - 190, y + 46, '#04122e');
      line(mid + 190, y + 46, right - 72, y + 46, '#04122e');
    } else {
      text(LEFT + TIME_W / 2, y + 37, r.label, 30);
      text(LEFT + TIME_W / 2, y + 64, r.time, 19.5, { weight: 600 });
      r.cells.forEach((c, i) => {
        const mid = LEFT + TIME_W + colW * (i + 0.5);
        const size = fit(c.text, colW - 14, cellSize);
        if (c.exam) rect(LEFT + TIME_W + colW * i + 1, y + 1, colW - 1, h - 1, '#fff3dc');
        text(mid, y + (c.cancelled ? 44 : 53), c.text, size, c.cancelled ? { fill: '#8a93a3', extra: 'text-decoration="line-through"' } : c.exam ? { fill: '#9a5b00' } : {});
        if (c.cancelled) text(mid, y + 70, 'Cancelled', 17, { fill: '#b3182c' });
        line(LEFT + TIME_W + colW * i, y, LEFT + TIME_W + colW * i, y + h);
      });
    }
    y += h;
    line(LEFT, y, right, y);
  }
  if (m.rows.length === 0) text(LEFT + TIME_W + (tableW - TIME_W) / 2, y + 52, 'No lectures on this day', 28, { fill: '#55617a' });
  // Column lines in the sub-header row
  for (let i = 0; i < nCols; i++) line(LEFT + TIME_W + colW * i, TOP + HEAD, LEFT + TIME_W + colW * i, TOP + HEAD + SUB);
  out.push('</g>');
  out.push(`<rect x="${LEFT}" y="${TOP}" width="${tableW}" height="${tableH}" rx="12" fill="none" stroke="#5f86ad"/>`);
  if (m.holiday) text(width / 2, 173, `Holiday – ${m.holiday}`, 26, { fill: '#b3182c' });
  out.push('</svg>');
  return { svg: out.join(''), width, height };
};

/** SVG → PNG at double size (sharp when shared on WhatsApp or printed). */
export const sheetPng = async (m: SheetModel): Promise<Blob> => {
  const { svg, width, height } = sheetSvg(m);
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error('Could not draw the timetable')); img.src = url; });
    const canvas = document.createElement('canvas');
    canvas.width = width * 2; canvas.height = height * 2;
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Could not create the image'))), 'image/png'));
  } finally { URL.revokeObjectURL(url); }
};

/** Printable document, one landscape A4 page per sheet. */
export const sheetsHtml = (models: SheetModel[], title: string) => `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
@page{size:A4 landscape;margin:8mm}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}body{margin:0}
.p{height:190mm;display:flex;align-items:center;justify-content:center;break-after:page;page-break-after:always}.p:last-of-type{break-after:auto;page-break-after:auto}
svg{width:100%;height:auto;max-height:100%}</style></head><body>
${models.map(m => `<div class="p">${sheetSvg(m).svg}</div>`).join('')}<script>window.onload=()=>setTimeout(()=>window.print(),300)</script></body></html>`;
