import type { BusyTime, Faculty, TimeSlot } from '@/types';

/**
 * Teacher availability: which days they come and their time in / time out,
 * plus preferred teaching hours (used mainly for visiting faculty).
 *  • Hard rules (never broken by the generator): available days, time in, time out, unavailable slots.
 *  • Soft rule (tried first): preferred hours / preferred slots.
 * Empty fields mean "no restriction", so existing teachers keep working as before.
 */

export const ALL_WEEK_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
export const SHORT_DAY: Record<string, string> = {
  Monday: 'Mon', Tuesday: 'Tue', Wednesday: 'Wed', Thursday: 'Thu', Friday: 'Fri', Saturday: 'Sat', Sunday: 'Sun',
};

const minutes = (hhmm?: string) => {
  if (!hhmm) return NaN;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + (m || 0);
};

/** Is the teacher in college for this whole slot (day + time in/out + unavailable slots)? */
export const facultyAvailableAt = (f: Faculty, slot: Pick<TimeSlot, 'id' | 'day' | 'startTime' | 'endTime'>) => {
  if (f.unavailableSlots?.includes(slot.id)) return false;
  if (f.availableDays?.length && !f.availableDays.includes(slot.day)) return false;
  const tin = minutes(f.timeIn), tout = minutes(f.timeOut);
  if (Number.isFinite(tin) && minutes(slot.startTime) < tin) return false;
  if (Number.isFinite(tout) && minutes(slot.endTime) > tout) return false;
  if (busyDuring(f, slot.day, slot.startTime, slot.endTime)) return false;
  return true;
};

/** Does the slot overlap one of the teacher's busy times on that day? */
export const busyDuring = (f: Faculty, day: string, start: string, end: string) => {
  const s = minutes(start), e = minutes(end);
  return (f.busyTimes || []).some(b => {
    if (b.days?.length && !b.days.includes(day)) return false;
    const bs = minutes(b.from), be = minutes(b.to);
    return Number.isFinite(bs) && Number.isFinite(be) && bs < e && s < be;
  });
};

/** "12:30–14:30" or "Wed 10:00–11:00" */
export const describeBusy = (b: BusyTime) =>
  `${b.days?.length ? `${b.days.map(d => SHORT_DAY[d] || d.slice(0, 3)).join(', ')} ` : ''}${b.from}–${b.to}${b.note ? ` (${b.note})` : ''}`;

/** Does this slot fall in the teacher's preferred hours (or preferred slots)? */
export const facultyPrefersSlot = (f: Faculty, slot: Pick<TimeSlot, 'id' | 'startTime' | 'endTime'>) => {
  if (f.preferredSlots?.includes(slot.id)) return true;
  const from = minutes(f.preferredFrom), to = minutes(f.preferredTo);
  if (!Number.isFinite(from) && !Number.isFinite(to)) return false;
  return (!Number.isFinite(from) || minutes(slot.startTime) >= from) && (!Number.isFinite(to) || minutes(slot.endTime) <= to);
};

/** Short text like "Mon–Sat · 9:00–14:00" for cards and lists. */
export const describeAvailability = (f: Faculty, workingDays: string[] = []) => {
  const parts: string[] = [];
  const days = f.availableDays?.length ? f.availableDays : null;
  if (days) {
    const order = ALL_WEEK_DAYS.filter(d => days.includes(d));
    const idx = order.map(d => ALL_WEEK_DAYS.indexOf(d));
    const consecutive = idx.length > 2 && idx.every((v, i) => i === 0 || v === idx[i - 1] + 1);
    const allWorking = workingDays.length > 0 && workingDays.every(d => days.includes(d)) && days.length === workingDays.length;
    parts.push(allWorking ? 'All working days' : consecutive ? `${SHORT_DAY[order[0]]}–${SHORT_DAY[order[order.length - 1]]}` : order.map(d => SHORT_DAY[d]).join(', '));
  }
  if (f.timeIn || f.timeOut) parts.push(`${f.timeIn || 'start'}–${f.timeOut || 'end'}`);
  if (f.busyTimes?.length) parts.push(`busy ${f.busyTimes.map(describeBusy).join(', ')}`);
  return parts.join(' · ');
};

/** Excel helpers ---------------------------------------------------------------- */

/** "Mon-Sat", "Mon to Fri", "Mon, Wed, Fri", "Monday/Thursday", "All" → full day names. */
export const parseDays = (raw: unknown): string[] | undefined => {
  const text = String(raw ?? '').trim().toLowerCase();
  if (!text || text === 'all' || text === 'all days') return undefined;
  const find = (token: string) => ALL_WEEK_DAYS.find(d => d.toLowerCase().startsWith(token.trim().slice(0, 3)));
  const range = text.match(/^([a-z]+)\s*(?:-|–|to)\s*([a-z]+)$/);
  if (range) {
    const a = find(range[1]), b = find(range[2]);
    if (a && b) {
      const i = ALL_WEEK_DAYS.indexOf(a), j = ALL_WEEK_DAYS.indexOf(b);
      if (i <= j) return ALL_WEEK_DAYS.slice(i, j + 1) as unknown as string[];
    }
  }
  const days = text.split(/[,/;&\s]+|and/).map(t => t.length >= 2 ? find(t) : undefined).filter(Boolean) as string[];
  return days.length ? ALL_WEEK_DAYS.filter(d => days.includes(d)) as unknown as string[] : undefined;
};

/** "9", "9:30", "09:30", "9:30 AM", "2 PM", Excel time 0.375 → "HH:mm". */
export const parseTime = (raw: unknown): string | undefined => {
  if (raw === null || raw === undefined || raw === '') return undefined;
  if (typeof raw === 'number' && raw > 0 && raw < 1) {
    const total = Math.round(raw * 24 * 60);
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  }
  const m = String(raw).trim().toLowerCase().match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?$/);
  if (!m) return undefined;
  let h = Number(m[1]);
  const min = Number(m[2] || 0);
  if (m[3] === 'pm' && h < 12) h += 12;
  if (m[3] === 'am' && h === 12) h = 0;
  if (h > 23 || min > 59) return undefined;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
};

/**
 * Excel "Busy" column: "12:30-14:30", "12:30-2:30 PM", "Wed 10-11", "Mon,Thu 13:00-14:00; Fri 9-10".
 * Several entries separated by ";" or new lines.
 */
export const parseBusyTimes = (raw: unknown): BusyTime[] => {
  const out: BusyTime[] = [];
  for (const part of String(raw ?? '').split(/[;\n]+/).map(x => x.trim()).filter(Boolean)) {
    const m = part.match(/^(.*?)(\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)?)\s*(?:-|–|to)\s*(\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)?)\s*$/i);
    if (!m) continue;
    const ampm = (m[3].match(/am|pm/i) || [''])[0];
    let from = parseTime(/am|pm/i.test(m[2]) ? m[2] : `${m[2]} ${ampm}`.trim());
    const to = parseTime(m[3]);
    // "12:30-2:30 PM": the start is 12:30 PM, not AM.
    if (from && to && from >= to && !/am|pm/i.test(m[2])) from = parseTime(m[2]);
    if (!from || !to || from >= to) continue;
    const days = m[1].trim() ? parseDays(m[1].trim()) : undefined;
    out.push({ from, to, ...(days?.length ? { days } : {}) });
  }
  return out;
};
