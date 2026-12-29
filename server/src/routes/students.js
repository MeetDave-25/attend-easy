import express from 'express';
import pool from '../config/database.js';
import { ensureLogin } from '../lib/accounts.js';
import { requireUser, requireHod } from '../lib/authMiddleware.js';
import { query } from '../config/database.js';

const router = express.Router();

// Get all students
router.get('/', requireUser, requireHod, async (req, res) => {
    try {
        const { year } = req.query;

        let sql = 'SELECT * FROM students';
        const params = [];

        if (year) {
            sql += ' WHERE year = $1';
            params.push(year);
        }

        sql += ' ORDER BY roll_number';

        const result = await query(sql, params);

        res.json({
            success: true,
            data: result.rows,
            count: result.rowCount
        });
    } catch (error) {
        console.error('Error fetching students:', error);
        res.status(500).json({
            success: false,
            error: {
                code: 'FETCH_ERROR',
                message: 'Failed to fetch students'
            }
        });
    }
});

// Get student by ID
router.get('/:id', requireUser, async (req, res) => {
    try {
        const { id } = req.params;

        // The admin sees everyone; a student sees only their own profile.
        if (req.user.role !== 'hod') {
            const own = await query('SELECT 1 FROM users WHERE id = $1 AND student_id = $2', [req.user.userId, id]);
            if (own.rowCount === 0) {
                return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'You can only open your own profile.' } });
            }
        }

        const result = await query(
            'SELECT * FROM students WHERE id = $1',
            [id]
        );

        if (result.rowCount === 0) {
            return res.status(404).json({
                success: false,
                error: {
                    code: 'NOT_FOUND',
                    message: 'Student not found'
                }
            });
        }

        res.json({
            success: true,
            data: result.rows[0]
        });
    } catch (error) {
        console.error('Error fetching student:', error);
        res.status(500).json({
            success: false,
            error: {
                code: 'FETCH_ERROR',
                message: 'Failed to fetch student'
            }
        });
    }
});

// Create new student
router.post('/', requireUser, requireHod, async (req, res) => {
    try {
        const { name, rollNumber, year, semester, division, email } = req.body;

        // Validation
        if (!name || !rollNumber || !year || !email) {
            return res.status(400).json({
                success: false,
                error: {
                    code: 'VALIDATION_ERROR',
                    message: 'Missing required fields'
                }
            });
        }

        const result = await query(
            `INSERT INTO students (name, roll_number, year, semester, division, email)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
            [name, rollNumber, year, semester || null, division || null, email]
        );

        // Student login: email + roll number as the first password.
        let login = 'skipped';
        try {
            login = await ensureLogin(pool, { email, name, role: 'student', studentId: result.rows[0].id, password: String(rollNumber) });
        } catch (error) { console.error('Student login setup failed:', error.message); }

        res.status(201).json({
            success: true,
            data: result.rows[0],
            login,
            message: login === 'created' ? 'Student created. They can sign in with their email and roll number.' : 'Student created successfully'
        });
    } catch (error) {
        console.error('Error creating student:', error);

        if (error.code === '23505') { // Unique violation
            return res.status(409).json({
                success: false,
                error: {
                    code: 'DUPLICATE_ERROR',
                    message: 'Student with this roll number or email already exists'
                }
            });
        }

        res.status(500).json({
            success: false,
            error: {
                code: 'CREATE_ERROR',
                message: 'Failed to create student'
            }
        });
    }
});

// Update student
router.put('/:id', requireUser, requireHod, async (req, res) => {
    try {
        const { id } = req.params;
        const { name, rollNumber, year, semester, division, email } = req.body;

        const result = await query(
            `UPDATE students 
       SET name = COALESCE($1, name),
           roll_number = COALESCE($2, roll_number),
           year = COALESCE($3, year),
           semester = COALESCE($4, semester),
           division = COALESCE($5, division),
           email = COALESCE($6, email),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $7
       RETURNING *`,
            [name, rollNumber, year, semester, division, email, id]
        );

        if (result.rowCount === 0) {
            return res.status(404).json({
                success: false,
                error: {
                    code: 'NOT_FOUND',
                    message: 'Student not found'
                }
            });
        }

        res.json({
            success: true,
            data: result.rows[0],
            message: 'Student updated successfully'
        });
    } catch (error) {
        console.error('Error updating student:', error);
        res.status(500).json({
            success: false,
            error: {
                code: 'UPDATE_ERROR',
                message: 'Failed to update student'
            }
        });
    }
});

// Delete student
router.delete('/:id', requireUser, requireHod, async (req, res) => {
    // Remove the student's login together with the student.
    try { await query("DELETE FROM users WHERE role = 'student' AND student_id = $1", [req.params.id]); } catch { /* ignore */ }
    try {
        const { id } = req.params;

        const result = await query(
            'DELETE FROM students WHERE id = $1 RETURNING *',
            [id]
        );

        if (result.rowCount === 0) {
            return res.status(404).json({
                success: false,
                error: {
                    code: 'NOT_FOUND',
                    message: 'Student not found'
                }
            });
        }

        res.json({
            success: true,
            message: 'Student deleted successfully'
        });
    } catch (error) {
        console.error('Error deleting student:', error);
        res.status(500).json({
            success: false,
            error: {
                code: 'DELETE_ERROR',
                message: 'Failed to delete student'
            }
        });
    }
});

// Practical batch (B1, B2...) for students — added on demand for older databases.
const ensureStudentColumns = () => query('ALTER TABLE students ADD COLUMN IF NOT EXISTS batch VARCHAR(50)');

// HOD: import many students at once (Excel). Adds or updates by roll number and gives each a login
// (email + roll number as the first password). Existing passwords are never changed.
router.post('/bulk', requireUser, requireHod, async (req, res) => {
    const rows = Array.isArray(req.body?.students) ? req.body.students : [];
    if (rows.length === 0) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'No students in the file.' } });
    if (rows.length > 3000) return res.status(400).json({ success: false, error: { code: 'TOO_MANY', message: 'Import at most 3000 students at a time.' } });
    try {
        await ensureStudentColumns();
        const summary = { added: 0, updated: 0, loginsCreated: 0, errors: [] };
        for (const [index, row] of rows.entries()) {
            const name = String(row.name || '').trim();
            const rollNumber = String(row.rollNumber || '').trim();
            const email = String(row.email || '').trim().toLowerCase();
            const year = Number(row.year) || null;
            const semester = Number(row.semester) || null;
            const division = String(row.division || '').trim().toUpperCase() || null;
            const batch = String(row.batch || '').trim().toUpperCase() || null;
            if (!name || !rollNumber || !/^\S+@\S+\.\S+$/.test(email)) {
                summary.errors.push(`Row ${index + 2}: name, roll number and a valid email are required.`);
                continue;
            }
            try {
                const existing = await query('SELECT id FROM students WHERE roll_number = $1 OR LOWER(email) = $2 LIMIT 1', [rollNumber, email]);
                let id;
                if (existing.rowCount > 0) {
                    id = existing.rows[0].id;
                    await query(
                        `UPDATE students SET name = $2, roll_number = $3, email = $4, year = COALESCE($5, year),
                         semester = $6, division = $7, batch = $8, updated_at = NOW() WHERE id = $1`,
                        [id, name, rollNumber, email, year, semester, division, batch]
                    );
                    summary.updated += 1;
                } else {
                    const created = await query(
                        `INSERT INTO students (name, roll_number, year, semester, division, batch, email)
                         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
                        [name, rollNumber, year || Math.max(1, Math.ceil((semester || 1) / 2)), semester, division, batch, email]
                    );
                    id = created.rows[0].id;
                    summary.added += 1;
                }
                const login = await ensureLogin(pool, { email, name, role: 'student', studentId: id, password: rollNumber });
                if (login === 'created') summary.loginsCreated += 1;
            } catch (error) {
                summary.errors.push(`Row ${index + 2} (${rollNumber}): ${error.code === '23505' ? 'roll number or email already used by another student' : 'could not save'}`);
            }
        }
        res.json({ success: true, data: summary, message: `${summary.added} added, ${summary.updated} updated, ${summary.loginsCreated} logins created.` });
    } catch (error) {
        console.error('Bulk student import error:', error);
        res.status(500).json({ success: false, error: { code: 'IMPORT_ERROR', message: 'Could not import students.' } });
    }
});

export default router;
