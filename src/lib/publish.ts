import type { TimetableEntry } from '@/types';

/** Published copy on the server: when, and which lectures (keys are sent to the admin only). */
export interface PublishInfo { at: string; keys: string[] }

/** Same key as server/src/lib/publish.js. */
export const entryKey = (e: TimetableEntry) => [e.day, e.startTime, e.endTime, e.semesterId, e.divisionId, e.batch || '', e.subjectId,
  e.replacementFacultyId || e.facultyId, e.classroomId].join('|');

export type PublishState = 'none' | 'published' | 'changed';
/** none = never published · changed = the draft differs from what teachers and students see */
export const publishState = (entries: TimetableEntry[], info?: PublishInfo | null): PublishState => {
  if (!info) return 'none';
  if (entries.length !== info.keys.length) return 'changed';
  const live = new Set(info.keys);
  return entries.every(e => live.has(entryKey(e))) ? 'published' : 'changed';
};
