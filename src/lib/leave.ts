import type { LeaveEntry, LeaveType, Request } from '@/types';

export const LEAVE_TYPES: { value: LeaveType; label: string }[] = [
  { value: 'casual', label: 'Casual leave' },
  { value: 'sick', label: 'Sick / medical' },
  { value: 'duty', label: 'Official duty' },
  { value: 'other', label: 'Other' },
];
export const leaveTypeLabel = (t?: LeaveType) => LEAVE_TYPES.find(x => x.value === t)?.label || 'Leave';

export const REQUEST_TYPES: { value: Request['type']; label: string }[] = [
  { value: 'time_change', label: 'Change a lecture time' },
  { value: 'swap', label: 'Swap a lecture with another teacher' },
  { value: 'other', label: 'Other request' },
];
export const requestTypeLabel = (t: Request['type']) => REQUEST_TYPES.find(x => x.value === t)?.label || 'Request';

/** One leave application = the days that share a groupId (old entries are their own group). */
export interface LeaveApplication {
  key: string;
  facultyId: string;
  days: LeaveEntry[];
  from: string;
  to: string;
  status: LeaveEntry['status'];
  leaveType?: LeaveType;
  reason: string;
  appliedAt?: string;
  hodNote?: string;
}

export const groupLeave = (entries: LeaveEntry[]): LeaveApplication[] => {
  const map = new Map<string, LeaveEntry[]>();
  for (const e of entries) {
    if (!/^\d{4}-\d{2}-\d{2}/.test(e.date)) continue;
    const key = `${e.groupId || e.id}|${e.status}`;
    map.set(key, [...(map.get(key) || []), e]);
  }
  return [...map.entries()].map(([key, days]) => {
    const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
    return {
      key, facultyId: sorted[0].facultyId, days: sorted, from: sorted[0].date.slice(0, 10), to: sorted[sorted.length - 1].date.slice(0, 10),
      status: sorted[0].status, leaveType: sorted[0].leaveType, reason: sorted[0].reason, appliedAt: sorted[0].appliedAt, hodNote: sorted[0].hodNote,
    };
  }).sort((a, b) => b.from.localeCompare(a.from));
};

export const prettyDay = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
export const prettyRange = (from: string, to: string) => (from === to ? prettyDay(from) : `${prettyDay(from)} → ${prettyDay(to)}`);
