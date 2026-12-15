import bcrypt from 'bcryptjs';
import pool from '../config/database.js';

/**
 * WIPES all users/students/timetable data, then creates ONE admin (HOD) account.
 * The admin is read from environment variables — never hard-code passwords in the repo:
 *   ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='...' npm run db:setup-users
 */
async function setupUsers() {
    console.log('Setting up seed users...');

    try {
        await pool.query('TRUNCATE TABLE attendance_records, attendance_sessions, test_marks, timetable_entries, students, subjects, users RESTART IDENTITY CASCADE');

        const email = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
        const password = String(process.env.ADMIN_PASSWORD || '');
        if (!email || password.length < 8) {
            throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD (8+ characters) to create the admin account.');
        }
        await pool.query(
            "INSERT INTO users (name, email, password_hash, role) VALUES ('Admin', $1, $2, 'hod')",
            [email, await bcrypt.hash(password, 10)]
        );

        const result = await pool.query('SELECT name, email, role FROM users ORDER BY role');
        console.log('Seed users created:');
        result.rows.forEach((user) => {
            console.log(`- ${user.role}: ${user.email}`);
        });
    } catch (error) {
        console.error('Error setting up users:', error);
        throw error;
    } finally {
        await pool.end();
    }
}

setupUsers();
