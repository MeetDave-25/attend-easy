import bcrypt from 'bcryptjs';

/**
 * Login accounts for faculty and students.
 *  • Faculty: email + FACULTY_DEFAULT_PASSWORD (default "Ljcca@123"), created when the HOD saves faculty.
 *  • Students: email + their roll number, created when a student is added.
 * Everyone can change their password after signing in. Existing passwords are never overwritten.
 */
export const FACULTY_DEFAULT_PASSWORD = process.env.FACULTY_DEFAULT_PASSWORD || 'Ljcca@123';

const validEmail = (email) => /^\S+@\S+\.\S+$/.test(String(email || '').trim());

/**
 * Create a login if none exists for this email; otherwise keep the password and only
 * refresh the name and the link to the faculty/student record (never touches HOD accounts).
 * Returns 'created' | 'linked' | 'skipped'.
 */
export async function ensureLogin(db, { email, name, role, facultyId = null, studentId = null, password }) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!validEmail(cleanEmail) || cleanEmail.endsWith('.invalid') || cleanEmail.endsWith('@imported.local')) return 'skipped';

    const existing = await db.query('SELECT id, role FROM users WHERE LOWER(email) = $1', [cleanEmail]);
    if (existing.rows.length > 0) {
        const user = existing.rows[0];
        if (user.role !== role) return 'skipped';
        await db.query(
            `UPDATE users SET name = COALESCE($2, name), faculty_id = COALESCE($3, faculty_id),
             student_id = COALESCE($4, student_id), updated_at = NOW() WHERE id = $1`,
            [user.id, name || null, facultyId, studentId]
        );
        return 'linked';
    }

    const hash = await bcrypt.hash(String(password), 10);
    await db.query(
        `INSERT INTO users (name, email, password_hash, role, faculty_id, student_id)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [name || cleanEmail, cleanEmail, hash, role, facultyId, studentId]
    );
    return 'created';
}

/** Give every faculty member a login (called after the HOD saves the workspace). */
export async function ensureFacultyLogins(db, facultyList) {
    const result = { created: 0, linked: 0 };
    for (const member of facultyList) {
        if (member.status === 'inactive') continue;
        const outcome = await ensureLogin(db, {
            email: member.email, name: member.name, role: 'faculty', facultyId: member.id, password: FACULTY_DEFAULT_PASSWORD,
        });
        if (outcome === 'created') result.created += 1;
        if (outcome === 'linked') result.linked += 1;
    }
    return result;
}
