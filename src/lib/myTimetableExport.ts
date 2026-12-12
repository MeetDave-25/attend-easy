import type { TimetableEntry } from '@/types';

export interface ExportLecture { entry: TimetableEntry; subject: string; place: string }

const DAY_INDEX: Record<string, number> = { Sunday: 0, Monday: 1, Tuesday: 2, Wednesday: 3, Thursday: 4, Friday: 5, Saturday: 6 };
const pad = (n: number) => String(n).padStart(2, '0');
const escapeIcs = (t: string) => t.replace(/\\/g, '\\\\').replace(/[,;]/g, m => `\\${m}`).replace(/\n/g, '\\n');

/** Weekly repeating events, so the teacher's phone calendar shows every lecture with a reminder. */
export const downloadIcs = (lectures: ExportLecture[], teacher: string, college: string) => {
  const now = new Date();
  const stamp = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}00Z`;
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//LJCCA Smart Timetable//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${escapeIcs(`${college} · ${teacher}`)}`];
  for (const { entry, subject, place } of lectures) {
    const target = DAY_INDEX[entry.day];
    if (target === undefined) continue;
    const d = new Date(now);
    d.setDate(d.getDate() + ((target - d.getDay() + 7) % 7));
    const ymd = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
    const t = (hhmm: string) => hhmm.replace(':', '').padEnd(4, '0') + '00';
    lines.push(
      'BEGIN:VEVENT', `UID:${entry.id}-${ymd}@ljcca-timetable`, `DTSTAMP:${stamp}`,
      `DTSTART:${ymd}T${t(entry.startTime)}`, `DTEND:${ymd}T${t(entry.endTime)}`, 'RRULE:FREQ=WEEKLY',
      `SUMMARY:${escapeIcs(subject)}`, `LOCATION:${escapeIcs(place)}`,
      'BEGIN:VALARM', 'TRIGGER:-PT10M', 'ACTION:DISPLAY', `DESCRIPTION:${escapeIcs(subject)}`, 'END:VALARM', 'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${teacher.replace(/[^a-z0-9]+/gi, '-')}-timetable.ics`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

/** Opens a clean printable page (save as PDF from the print dialog). */
export const printWeek = (days: { day: string; lectures: ExportLecture[] }[], teacher: string, college: string) => {
  const esc = (t: string) => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
  const rows = days.map(({ day, lectures }) => `
    <tr><th>${esc(day)}</th><td>${lectures.length ? lectures.map(l =>
      `<div class="l"><b>${esc(l.entry.startTime)}–${esc(l.entry.endTime)}</b> ${esc(l.subject)}<br><small>${esc(l.place)}</small></div>`).join('') : '<small>Free</small>'}</td></tr>`).join('');
  const w = window.open('', '_blank');
  if (!w) return false;
  w.document.write(`<!doctype html><html><head><title>${esc(teacher)} · timetable</title><style>
    body{font-family:system-ui,sans-serif;margin:24px;color:#1b1340}h1{font-size:20px;margin:0}p{margin:4px 0 16px;color:#555}
    table{width:100%;border-collapse:collapse}th,td{border:1px solid #ccc;padding:8px;vertical-align:top;text-align:left}
    th{width:110px;background:#f3f0fb}.l{margin:2px 0 8px}small{color:#555}</style></head><body>
    <h1>${esc(teacher)}</h1><p>${esc(college)} · weekly timetable · printed ${new Date().toLocaleDateString('en-IN')}</p>
    <table>${rows}</table><script>window.onload=()=>window.print()</script></body></html>`);
  w.document.close();
  return true;
};
