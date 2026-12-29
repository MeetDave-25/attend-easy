/**
 * Draft vs published timetable. The admin edits the draft (the normal tables); teachers and
 * students only ever get the copy stored when "Publish" was pressed.
 */

/** What makes a lecture "the same" for the reader. The app builds the same key (src/lib/publish.ts). */
export const entryKey = (e) => [e.day, e.startTime, e.endTime, e.semesterId, e.divisionId, e.batch || '', e.subjectId,
    e.replacementFacultyId || e.facultyId, e.classroomId].join('|');

/** Everything a reader needs, frozen together, so later edits to rooms or slots cannot break it. */
export const makeSnapshot = (data, at = new Date().toISOString()) => ({
    at,
    timetableEntries: data.timetableEntries, timeSlots: data.timeSlots, subjects: data.subjects,
    classrooms: data.classrooms, semesters: data.semesters,
});

const isSnapshot = (s) => Boolean(s && s.at && Array.isArray(s.timetableEntries));

/** Admin: the draft plus what is published. Everyone else: the published copy, or no lectures yet. */
export const withPublished = (data, snapshot, role) => {
    const has = isSnapshot(snapshot);
    if (role === 'hod') return { ...data, publishInfo: has ? { at: snapshot.at, keys: snapshot.timetableEntries.map(entryKey) } : null };
    if (!has) return { ...data, timetableEntries: [], publishInfo: null };
    const { at, ...copy } = snapshot;
    return { ...data, ...copy, publishInfo: { at, keys: [] } };
};

export const sameTimetable = (a, b) => {
    if (a.length !== b.length) return false;
    const left = [...a].sort(); const right = [...b].sort();
    return left.every((k, i) => k === right[i]);
};
