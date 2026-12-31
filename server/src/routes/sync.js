import express from 'express';
import jwt from 'jsonwebtoken';
import pool from '../config/database.js';
import { ensureFacultyLogins } from '../lib/accounts.js';
import { entryKey, makeSnapshot, sameTimetable, withPublished } from '../lib/publish.js';

const router = express.Router();

const requireSyncUser = (req, res, next) => {
    const token = req.headers.authorization?.replace('Bearer ', '');
    if (!token) {
        return res.status(401).json({ success: false, error: { message: 'Authentication required' } });
    }

    try {
        req.user = jwt.verify(token, process.env.JWT_SECRET || 'your-secret-key');
        return next();
    } catch {
        return res.status(401).json({ success: false, error: { message: 'Invalid or expired token' } });
    }
};

const toCamel = (rows) => rows.map(row => Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
        key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase()),
        value,
    ])
));

const asArray = (value) => Array.isArray(value) ? value : [];
const cleanText = (value, fallback = '') => String(value ?? fallback).trim();
const safeNumber = (value, fallback = 0) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
};
const generatedId = (prefix, index) => `${prefix}-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 8)}`;
const notificationTypes = new Set(['timetable_published', 'lecture_changed', 'replacement_assigned', 'leave_approved', 'request_rejected', 'conflict_detected', 'system']);
const notificationRoles = new Set(['hod', 'faculty', 'student', 'all']);

const ensureNotificationsTable = (client) => client.query(`
    CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        type VARCHAR(80) NOT NULL,
        title VARCHAR(255) NOT NULL,
        message TEXT NOT NULL,
        for_role VARCHAR(50) NOT NULL,
        for_user_id TEXT,
        is_read BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        scheduled_for TIMESTAMPTZ
    )
`);

// Newer app fields (batches, lab blocks, combined lectures, holidays, ...) are kept in an `extra`
// JSONB column per row, so the backend never drops data the frontend adds. Leave entries,
// substitutions and requests live in `workspace_extras`. Safe to run on every request.
const EXTRA_TABLES = ['college_config', 'faculty', 'classrooms', 'subjects', 'divisions', 'timetable_entries'];
const ensureExtras = async (client) => {
    for (const table of EXTRA_TABLES) {
        await client.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS extra JSONB`);
    }
    await client.query(`
        CREATE TABLE IF NOT EXISTS workspace_extras (
            key TEXT PRIMARY KEY,
            data JSONB NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    `);
};
const json = (value) => JSON.stringify(value ?? null);
/** Row → object: start from the stored full object, then the real columns win. */
const withExtra = (rows) => toCamel(rows).map(({ extra, ...row }) => ({ ...(extra && typeof extra === 'object' ? extra : {}), ...dropNulls(row) }));
const dropNulls = (row) => Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null && v !== undefined));
const EXTRA_KEYS = ['leaveEntries', 'substitutions', 'requests'];

const uniqueValue = (value, used, fallback, maxLength = 255) => {
    const base = cleanText(value, fallback).slice(0, maxLength);
    let candidate = base || fallback;
    let suffix = 2;
    while (used.has(candidate.toLowerCase())) {
        const suffixText = `-${suffix}`;
        candidate = `${base.slice(0, maxLength - suffixText.length)}${suffixText}`;
        suffix += 1;
    }
    used.add(candidate.toLowerCase());
    return candidate;
};

const normalizeSnapshot = (snapshot) => {
    const facultyEmails = new Set();
    const subjectCodes = new Set();
    const faculty = asArray(snapshot.faculty).map((member, index) => {
        const id = cleanText(member?.id, generatedId('faculty', index));
        return {
            ...member,
            id,
            name: cleanText(member?.name, `Faculty ${index + 1}`),
            email: uniqueValue(member?.email, facultyEmails, `faculty-${id}@imported.local`),
            subjectIds: asArray(member?.subjectIds),
            preferredSlots: asArray(member?.preferredSlots),
            unavailableSlots: asArray(member?.unavailableSlots),
            weeklyLoad: safeNumber(member?.weeklyLoad, 0),
            dailyLoad: safeNumber(member?.dailyLoad, 0),
        };
    });
    const facultyIds = new Set(faculty.map((member) => member.id));

    const classrooms = asArray(snapshot.classrooms).map((room, index) => ({
        ...room,
        id: cleanText(room?.id, generatedId('room', index)),
        roomNumber: cleanText(room?.roomNumber, `Room ${index + 1}`),
        capacity: safeNumber(room?.capacity, 1),
        equipment: asArray(room?.equipment),
    }));
    const classroomIds = new Set(classrooms.map((room) => room.id));

    const semesters = asArray(snapshot.semesters).map((semester, semesterIndex) => {
        const semesterId = cleanText(semester?.id, generatedId('semester', semesterIndex));
        return {
            ...semester,
            id: semesterId,
            number: safeNumber(semester?.number, semesterIndex + 1),
            year: safeNumber(semester?.year, 1),
            divisions: asArray(semester?.divisions).map((division, divisionIndex) => ({
                ...division,
                id: cleanText(division?.id, generatedId(`division-${semesterIndex}`, divisionIndex)),
                semesterId,
                name: cleanText(division?.name, `Division ${divisionIndex + 1}`),
                studentCount: safeNumber(division?.studentCount, 0),
                subjectIds: asArray(division?.subjectIds),
            })),
        };
    });
    const semesterIds = new Set(semesters.map((semester) => semester.id));
    const divisionIds = new Set(semesters.flatMap((semester) => semester.divisions.map((division) => division.id)));

    const timeSlots = asArray(snapshot.timeSlots).map((slot, index) => ({
        ...slot,
        id: cleanText(slot?.id, generatedId('slot', index)),
        day: cleanText(slot?.day, 'Monday'),
        startTime: cleanText(slot?.startTime, '09:00'),
        endTime: cleanText(slot?.endTime, '10:00'),
        order: safeNumber(slot?.order, index + 1),
    }));
    const timeSlotIds = new Set(timeSlots.map((slot) => slot.id));

    const subjects = asArray(snapshot.subjects).map((subject, index) => ({
        ...subject,
        id: cleanText(subject?.id, generatedId('subject', index)),
        name: cleanText(subject?.name, `Subject ${index + 1}`),
        code: uniqueValue(subject?.code, subjectCodes, `IMPORTED-${index + 1}`, 50),
        semester: safeNumber(subject?.semester, 1),
        facultyId: facultyIds.has(subject?.facultyId) ? subject.facultyId : null,
        lectureCountPerWeek: safeNumber(subject?.lectureCountPerWeek, 0),
        theoryHours: safeNumber(subject?.theoryHours, 0),
        labHours: safeNumber(subject?.labHours, 0),
        credits: safeNumber(subject?.credits, 0),
        year: subject?.year == null ? null : safeNumber(subject.year, null),
    }));
    const subjectIds = new Set(subjects.map((subject) => subject.id));

    const timetableEntries = asArray(snapshot.timetableEntries).filter((entry) =>
        subjectIds.has(entry?.subjectId) &&
        facultyIds.has(entry?.facultyId) &&
        classroomIds.has(entry?.classroomId) &&
        semesterIds.has(entry?.semesterId) &&
        divisionIds.has(entry?.divisionId) &&
        timeSlotIds.has(entry?.timeSlotId)
    );

    const notifications = asArray(snapshot.notifications).map((notification, index) => {
        const scheduledAt = notification?.scheduledFor ? new Date(notification.scheduledFor) : null;
        return {
            id: cleanText(notification?.id, generatedId('notification', index)),
            type: notificationTypes.has(notification?.type) ? notification.type : 'system',
            title: cleanText(notification?.title, 'College update').slice(0, 255),
            message: cleanText(notification?.message, 'There is an update in the college workspace.'),
            forRole: notificationRoles.has(notification?.forRole) ? notification.forRole : 'all',
            forUserId: cleanText(notification?.forUserId) || null,
            isRead: Boolean(notification?.isRead),
            createdAt: Number.isNaN(new Date(notification?.createdAt).getTime()) ? new Date().toISOString() : notification.createdAt,
            scheduledFor: scheduledAt && !Number.isNaN(scheduledAt.getTime()) ? scheduledAt.toISOString() : null,
        };
    });

    return { faculty, subjects, classrooms, semesters, timeSlots, timetableEntries, notifications };
};

const syncErrorMessage = (error) => {
    if (error?.code === '23505') return `Duplicate ${error.constraint || 'record'} in the uploaded data. Use unique faculty emails and subject codes.`;
    if (error?.code === '23503') return 'Some timetable rows refer to missing faculty, room, subject, semester, division, or time slot data.';
    if (error?.code === '23502') return `A required field is missing: ${error.column || 'unknown field'}.`;
    if (error?.code === '22P02') return 'One of the uploaded values has an invalid number or format.';
    return `Failed to save shared workspace${error?.code ? ` (${error.code})` : ''}.`;
};

/** Teachers and students get the timetable, but not other people's private details. */
export const forRole = (data, user) => {
    if (user?.role === 'hod') return data;
    const publicLeave = ({ id, facultyId, date, status }) => ({ id, facultyId, date, status, reason: 'Leave' });
    const isMe = (x) => user?.role === 'faculty' && x.facultyId && x.facultyId === user.facultyId;
    // The timetable set aside during exams is the admin's draft.
    const { regularTimetable, ...config } = data.collegeConfig || {};
    return {
        ...data,
        collegeConfig: data.collegeConfig ? config : null,
        faculty: data.faculty.map((f) => {
            if (user?.role === 'faculty' && f.id === user.facultyId) return f;
            const { phone, ...rest } = f;
            return { ...rest, email: '' };
        }),
        leaveEntries: data.leaveEntries.filter((l) => l && (isMe(l) || l.status === 'approved')).map((l) => (isMe(l) ? l : publicLeave(l))),
        requests: data.requests.filter((r) => r && isMe(r)),
        notifications: data.notifications.filter((n) => n.forRole === 'all' || n.forRole === user?.role),
    };
};

/** The whole workspace (draft) from the tables, plus the published copy. */
const loadWorkspace = async () => {
    const [
        facultyRes,
        subjectsRes,
        classroomsRes,
        semestersRes,
        divisionsRes,
        timeSlotsRes,
        timetableEntriesRes,
        collegeConfigRes,
        notificationsRes,
    ] = await Promise.all([
        pool.query('SELECT * FROM faculty ORDER BY name'),
        pool.query('SELECT * FROM subjects ORDER BY semester, division, name'),
        pool.query('SELECT * FROM classrooms ORDER BY room_number'),
        pool.query('SELECT * FROM semesters ORDER BY number'),
        pool.query('SELECT * FROM divisions ORDER BY semester_id, name'),
        pool.query('SELECT * FROM time_slots ORDER BY day, order_idx, start_time'),
        pool.query('SELECT * FROM timetable_entries ORDER BY day, start_time'),
        pool.query('SELECT * FROM college_config LIMIT 1'),
        pool.query('SELECT * FROM notifications ORDER BY created_at DESC'),
    ]);
    const extrasRes = await pool.query('SELECT key, data FROM workspace_extras');
    const extras = Object.fromEntries(extrasRes.rows.map((row) => [row.key, row.data]));

    const divisions = withExtra(divisionsRes.rows);
    const semesters = toCamel(semestersRes.rows).map(semester => ({
        ...semester,
        divisions: divisions.filter(division => division.semesterId === semester.id),
    }));

    const data = {
            faculty: withExtra(facultyRes.rows),
            subjects: withExtra(subjectsRes.rows),
            classrooms: withExtra(classroomsRes.rows),
            semesters,
            timeSlots: toCamel(timeSlotsRes.rows),
            timetableEntries: withExtra(timetableEntriesRes.rows),
            notifications: toCamel(notificationsRes.rows),
            collegeConfig: withExtra(collegeConfigRes.rows)[0] || null,
            leaveEntries: Array.isArray(extras.leaveEntries) ? extras.leaveEntries : [],
            substitutions: Array.isArray(extras.substitutions) ? extras.substitutions : [],
            requests: Array.isArray(extras.requests) ? extras.requests : [],
            version: Number(extras.version) || 0,
    };
    return { data, published: extras.published };
};

// Load the shared college workspace for a new device/browser.
router.get('/', requireSyncUser, async (req, res) => {
    try {
        if (req.user.role === 'faculty') {
            const me = await pool.query('SELECT faculty_id FROM users WHERE id = $1', [req.user.userId]);
            req.user.facultyId = me.rows[0]?.faculty_id;
        }
        await ensureNotificationsTable(pool);
        await ensureExtras(pool);
        const { data, published } = await loadWorkspace();
        // Readers get the published copy only; private details are removed for them.
        res.json({ success: true, data: withPublished(forRole(data, req.user), published, req.user.role) });
    } catch (error) {
        console.error('Error fetching sync data:', error);
        res.status(500).json({ success: false, error: { message: 'Failed to load shared workspace' } });
    }
});

const requireAdmin = (req, res, next) => (req.user?.role === 'hod' ? next()
    : res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Only the admin can publish the timetable.' } }));

// Publish: freeze the saved draft as what teachers and students see. The app sends the lectures the
// admin is looking at, so an unsaved or outdated screen can never publish something else.
router.post('/publish', requireSyncUser, requireAdmin, async (req, res) => {
    try {
        await ensureNotificationsTable(pool);
        await ensureExtras(pool);
        const { data } = await loadWorkspace();
        if (data.timetableEntries.length === 0) {
            return res.status(400).json({ success: false, error: { code: 'EMPTY', message: 'There is no timetable to publish yet.' } });
        }
        const keys = data.timetableEntries.map(entryKey);
        if (!Array.isArray(req.body?.keys) || !sameTimetable(req.body.keys.map(String), keys)) {
            return res.status(409).json({ success: false, error: { code: 'OUT_OF_DATE', message: 'The saved timetable is different from the one on your screen. Wait for "Saved", then publish again.' } });
        }
        const snapshot = makeSnapshot(data);
        await pool.query(
            `INSERT INTO workspace_extras (key, data, updated_at) VALUES ('published', $1, NOW())
             ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
            [json(snapshot)]
        );
        res.json({ success: true, data: { at: snapshot.at, keys } });
    } catch (error) {
        console.error('Publish error:', error);
        res.status(500).json({ success: false, error: { code: 'PUBLISH_ERROR', message: 'Could not publish the timetable.' } });
    }
});

router.post('/unpublish', requireSyncUser, requireAdmin, async (req, res) => {
    try {
        await ensureExtras(pool);
        await pool.query("DELETE FROM workspace_extras WHERE key = 'published'");
        res.json({ success: true, data: null });
    } catch (error) {
        console.error('Unpublish error:', error);
        res.status(500).json({ success: false, error: { code: 'PUBLISH_ERROR', message: 'Could not unpublish the timetable.' } });
    }
});

// Replace the shared workspace with the latest complete Zustand snapshot.
// This app currently has one college workspace, so every authenticated device
// sees the same data. The transaction prevents half an import being visible.
router.post('/', requireSyncUser, async (req, res) => {
    // Only the HOD replaces the shared college data. Teachers save their own leave via POST /sync/personal,
    // so an old copy on a teacher's phone can never overwrite the HOD's latest upload.
    if (req.user?.role !== 'hod') {
        return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Only the HOD can change the shared college data.' } });
    }
    const client = await pool.connect();
    try {
        const {
            faculty: rawFaculty = [],
            subjects: rawSubjects = [],
            classrooms: rawClassrooms = [],
            semesters: rawSemesters = [],
            timeSlots: rawTimeSlots = [],
            timetableEntries: rawTimetableEntries = [],
            notifications: rawNotifications = [],
            collegeConfig = null,
        } = req.body || {};
        const body = req.body || {};
        const {
            faculty,
            subjects,
            classrooms,
            semesters,
            timeSlots,
            timetableEntries,
            notifications,
        } = normalizeSnapshot({
            faculty: rawFaculty,
            subjects: rawSubjects,
            classrooms: rawClassrooms,
            semesters: rawSemesters,
            timeSlots: rawTimeSlots,
            timetableEntries: rawTimetableEntries,
            notifications: rawNotifications,
        });

        await ensureNotificationsTable(client);
        await ensureExtras(client);
        await client.query('BEGIN');

        // Optimistic lock: refuse to overwrite a newer version than the one this device loaded.
        const versionRow = await client.query("SELECT data FROM workspace_extras WHERE key = 'version' FOR UPDATE");
        const currentVersion = Number(versionRow.rows[0]?.data) || 0;
        if (body.baseVersion !== undefined && body.baseVersion !== null && Number(body.baseVersion) !== currentVersion) {
            await client.query('ROLLBACK');
            return res.status(409).json({ success: false, error: { code: 'VERSION_CONFLICT', message: 'The college data changed on another device. Loading the latest version.' }, data: { version: currentVersion } });
        }
        await client.query('TRUNCATE TABLE timetable_entries, time_slots, divisions, semesters, classrooms, subjects, faculty, college_config CASCADE');
        await client.query('DELETE FROM notifications');

        if (collegeConfig) {
            await client.query(
                `INSERT INTO college_config
                 (college_name, working_days, start_time, end_time, lecture_duration,
                  lunch_break_start, lunch_break_end, short_break_duration,
                  max_lectures_per_day, max_lectures_per_faculty, semester_count,
                  division_count, is_configured, extra)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
                [
                    cleanText(collegeConfig.collegeName, 'My College'),
                    asArray(collegeConfig.workingDays),
                    cleanText(collegeConfig.startTime, '09:00'),
                    cleanText(collegeConfig.endTime, '17:00'),
                    safeNumber(collegeConfig.lectureDuration, 60),
                    cleanText(collegeConfig.lunchBreakStart, '13:00'),
                    cleanText(collegeConfig.lunchBreakEnd, '14:00'),
                    safeNumber(collegeConfig.shortBreakDuration, 0),
                    safeNumber(collegeConfig.maxLecturesPerDay, 0),
                    safeNumber(collegeConfig.maxLecturesPerFaculty, 0),
                    safeNumber(collegeConfig.semesterCount, 0),
                    safeNumber(collegeConfig.divisionCount, 0),
                    Boolean(collegeConfig.isConfigured),
                    json(collegeConfig),
                ]
            );
        }

        for (const member of faculty) {
            await client.query(
                `INSERT INTO faculty
                 (id, name, email, department, designation, subject_ids, preferred_slots,
                  unavailable_slots, weekly_load, daily_load, status, avatar, phone, extra)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
                [
                    member.id, member.name, member.email, member.department || 'General',
                    member.designation || 'Faculty', member.subjectIds || [], member.preferredSlots || [],
                    member.unavailableSlots || [], member.weeklyLoad || 0, member.dailyLoad || 0,
                    member.status || 'active', member.avatar || null, member.phone || null,
                    json(member),
                ]
            );
        }

        for (const room of classrooms) {
            await client.query(
                `INSERT INTO classrooms
                 (id, room_number, capacity, room_type, equipment, status, floor, block, extra)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
                [room.id, room.roomNumber, room.capacity, room.roomType, room.equipment || [], room.status || 'available', room.floor || null, room.block || null, json(room)]
            );
        }

        for (const subject of subjects) {
            await client.query(
                `INSERT INTO subjects
                 (id, name, code, semester, division, faculty_id, lecture_count_per_week,
                  lab_required, theory_hours, lab_hours, credits, type, year, extra)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
                [
                    subject.id, subject.name, subject.code, subject.semester, subject.division || 'A',
                    subject.facultyId || null, subject.lectureCountPerWeek || 0,
                    Boolean(subject.labRequired), subject.theoryHours || 0, subject.labHours || 0,
                    subject.credits || 0, subject.type || 'theory', subject.year || null,
                    json(subject),
                ]
            );
        }

        for (const semester of semesters) {
            await client.query(
                'INSERT INTO semesters (id, number, year, is_active) VALUES ($1, $2, $3, $4)',
                [semester.id, semester.number, semester.year, semester.isActive !== false]
            );
            for (const division of semester.divisions || []) {
                await client.query(
                    'INSERT INTO divisions (id, semester_id, name, student_count, subject_ids, extra) VALUES ($1, $2, $3, $4, $5, $6)',
                    [division.id, semester.id, division.name, division.studentCount || 0, division.subjectIds || [], json(division)]
                );
            }
        }

        for (const slot of timeSlots) {
            await client.query(
                `INSERT INTO time_slots (id, day, start_time, end_time, slot_type, order_idx)
                 VALUES ($1, $2, $3, $4, $5, $6)`,
                [slot.id, slot.day, slot.startTime, slot.endTime, slot.slotType, slot.order || 0]
            );
        }

        for (const entry of timetableEntries) {
            await client.query(
                `INSERT INTO timetable_entries
                 (id, time_slot_id, subject_id, faculty_id, classroom_id, semester_id,
                  division_id, day, start_time, end_time, week, is_published, is_modified,
                  replacement_faculty_id, extra)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
                [
                    entry.id, entry.timeSlotId, entry.subjectId, entry.facultyId, entry.classroomId,
                    entry.semesterId, entry.divisionId, entry.day, entry.startTime, entry.endTime,
                    entry.week || null, Boolean(entry.isPublished), Boolean(entry.isModified),
                    entry.replacementFacultyId || null,
                    json(entry),
                ]
            );
        }

        for (const notification of notifications) {
            await client.query(
                `INSERT INTO notifications
                 (id, type, title, message, for_role, for_user_id, is_read, created_at, scheduled_for)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
                [
                    notification.id, notification.type, notification.title, notification.message,
                    notification.forRole, notification.forUserId, notification.isRead, notification.createdAt,
                    notification.scheduledFor,
                ]
            );
        }

        // Leave, substitutions and requests: stored as whole lists (only when the client sends them,
        // so an older app version can never wipe them).
        for (const key of EXTRA_KEYS) {
            if (!Array.isArray(body[key])) continue;
            await client.query(
                `INSERT INTO workspace_extras (key, data, updated_at) VALUES ($1, $2, NOW())
                 ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
                [key, json(body[key])]
            );
        }

        const newVersion = currentVersion + 1;
        await client.query(
            `INSERT INTO workspace_extras (key, data, updated_at) VALUES ('version', $1, NOW())
             ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
            [json(newVersion)]
        );

        await client.query('COMMIT');

        // HOD saved the workspace: make sure every teacher can sign in (email + default password).
        let logins = null;
        if (req.user?.role === 'hod') {
            try { logins = await ensureFacultyLogins(pool, faculty); } catch (error) { console.error('Faculty login setup failed:', error.message); }
        }
        res.json({ success: true, data: { version: newVersion, ...(logins ? { logins } : {}) } });
    } catch (error) {
        await client.query('ROLLBACK');
        console.error('Error during sync commit:', error);
        res.status(500).json({ success: false, error: { message: syncErrorMessage(error) } });
    } finally {
        client.release();
    }
});

// Teacher: send only my own changes — new leave applications / requests (always "pending") and
// withdrawals. The HOD's decisions on the server always win, so an old copy on a phone can never
// turn an approved/rejected leave back into pending or delete leave the HOD added.
const LEAVE_TYPES = new Set(['casual', 'sick', 'duty', 'other']);
const REQUEST_TYPES = new Set(['swap', 'time_change', 'other']);
router.post('/personal', requireSyncUser, async (req, res) => {
    if (req.user?.role !== 'faculty') {
        return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Only teachers use this.' } });
    }
    const client = await pool.connect();
    try {
        await ensureExtras(client);
        await ensureNotificationsTable(client);
        const me = await client.query('SELECT faculty_id FROM users WHERE id = $1', [req.user.userId]);
        const facultyId = me.rows[0]?.faculty_id;
        if (!facultyId) return res.status(400).json({ success: false, error: { code: 'NOT_LINKED', message: 'Your login is not linked to a faculty record yet. Ask the HOD to save the Faculty list.' } });

        const body = req.body || {};
        const today = new Date().toISOString().slice(0, 10);
        const now = new Date().toISOString();

        await client.query('BEGIN');
        const current = await client.query("SELECT key, data FROM workspace_extras WHERE key IN ('leaveEntries', 'requests', 'substitutions', 'version') FOR UPDATE");
        const stored = Object.fromEntries(current.rows.map((r) => [r.key, r.data]));
        let leave = Array.isArray(stored.leaveEntries) ? stored.leaveEntries : [];
        let requests = Array.isArray(stored.requests) ? stored.requests : [];
        let substitutions = Array.isArray(stored.substitutions) ? stored.substitutions : [];

        // Withdraw / cancel my leave: pending always, approved only for today or later (past leave stays on record).
        const cancelLeave = new Set(asArray(body.cancelLeaveIds).map(String));
        const cancelledDates = new Set();
        leave = leave.filter((l) => {
            if (!cancelLeave.has(String(l?.id)) || l.facultyId !== facultyId) return true;
            const removable = l.status === 'pending' || String(l.date).slice(0, 10) >= today;
            if (removable && l.status === 'approved') cancelledDates.add(String(l.date).slice(0, 10));
            return !removable;
        });
        // My lectures are back on those days: drop their substitute arrangements.
        if (cancelledDates.size) substitutions = substitutions.filter((x) => !(x?.originalFacultyId === facultyId && cancelledDates.has(x.date)));

        // New leave applications (idempotent by id).
        const leaveIds = new Set(leave.map((l) => String(l?.id)));
        let added = 0;
        for (const l of asArray(body.newLeave).slice(0, 120)) {
            const id = cleanText(l?.id);
            const date = String(l?.date || '').slice(0, 10);
            if (!id || leaveIds.has(id) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
            leave.push({
                id, facultyId, date, status: 'pending',
                reason: cleanText(l.reason, 'Leave').slice(0, 300),
                leaveType: LEAVE_TYPES.has(l.leaveType) ? l.leaveType : 'other',
                groupId: cleanText(l.groupId, id).slice(0, 80),
                appliedAt: Number.isNaN(new Date(l.appliedAt).getTime()) ? now : l.appliedAt,
            });
            leaveIds.add(id);
            added += 1;
        }

        // Requests to the HOD: add new ones, withdraw my pending ones.
        const cancelReq = new Set(asArray(body.cancelRequestIds).map(String));
        requests = requests.filter((r) => !(cancelReq.has(String(r?.id)) && r.facultyId === facultyId && r.status === 'pending'));
        const reqIds = new Set(requests.map((r) => String(r?.id)));
        for (const r of asArray(body.newRequests).slice(0, 20)) {
            const id = cleanText(r?.id);
            if (!id || reqIds.has(id)) continue;
            requests.push({
                id, facultyId, status: 'pending',
                type: REQUEST_TYPES.has(r.type) ? r.type : 'other',
                reason: cleanText(r.reason, 'Request').slice(0, 1000),
                date: /^\d{4}-\d{2}-\d{2}/.test(String(r.date || '')) ? String(r.date).slice(0, 10) : today,
                timetableEntryId: cleanText(r.timetableEntryId) || undefined,
                createdAt: Number.isNaN(new Date(r.createdAt).getTime()) ? now : r.createdAt,
            });
            reqIds.add(id);
        }

        const save = (key, value) => client.query(
            `INSERT INTO workspace_extras (key, data, updated_at) VALUES ($1, $2, NOW())
             ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
            [key, json(value)]
        );
        await save('leaveEntries', leave);
        await save('requests', requests);
        await save('substitutions', substitutions);

        // Notifications this teacher created (e.g. "leave application") that the server does not have yet.
        const { notifications } = normalizeSnapshot({ notifications: asArray(body.notifications) });
        for (const n of notifications.slice(0, 50)) {
            await client.query(
                `INSERT INTO notifications (id, type, title, message, for_role, for_user_id, is_read, created_at, scheduled_for)
                 VALUES ($1, $2, $3, $4, $5, $6, false, $7, $8) ON CONFLICT (id) DO NOTHING`,
                [n.id, n.type, n.title, n.message, n.forRole, n.forUserId, n.createdAt, n.scheduledFor]
            );
        }
        const newVersion = (Number(stored.version) || 0) + 1;
        await save('version', newVersion);
        await client.query('COMMIT');
        res.json({ success: true, data: { version: newVersion, leaveAdded: added } });
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Personal sync error:', error);
        res.status(500).json({ success: false, error: { code: 'PERSONAL_SYNC_ERROR', message: 'Could not send your leave / request.' } });
    } finally {
        client.release();
    }
});

export default router;
