import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { query } from '../config/database.js';
import { FACULTY_DEFAULT_PASSWORD } from '../lib/accounts.js';

/** Reads the signed-in user from the Bearer token (or answers 401). */
const requireUser = (req, res, next) => {
    const token = req.headers.authorization?.replace('Bearer ', '');
    if (!token) return res.status(401).json({ success: false, error: { code: 'NO_TOKEN', message: 'Please sign in again.' } });
    try {
        req.user = jwt.verify(token, process.env.JWT_SECRET || 'your-secret-key');
        return next();
    } catch {
        return res.status(401).json({ success: false, error: { code: 'INVALID_TOKEN', message: 'Your session expired. Please sign in again.' } });
    }
};
const requireHod = (req, res, next) => (req.user?.role === 'hod'
    ? next()
    : res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Only the HOD / admin can do this.' } }));

const router = express.Router();

// Login
router.post('/login', async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({
                success: false,
                error: {
                    code: 'VALIDATION_ERROR',
                    message: 'Email and password are required'
                }
            });
        }

        // Find user
        const result = await query(
            'SELECT * FROM users WHERE LOWER(email) = LOWER($1)',
            [email]
        );

        if (result.rowCount === 0) {
            return res.status(401).json({
                success: false,
                error: {
                    code: 'INVALID_CREDENTIALS',
                    message: 'Invalid email or password'
                }
            });
        }

        const user = result.rows[0];

        // Verify password
        const isValidPassword = await bcrypt.compare(password, user.password_hash);

        if (!isValidPassword) {
            return res.status(401).json({
                success: false,
                error: {
                    code: 'INVALID_CREDENTIALS',
                    message: 'Invalid email or password'
                }
            });
        }

        // Generate JWT token
        const token = jwt.sign(
            {
                userId: user.id,
                email: user.email,
                role: user.role
            },
            process.env.JWT_SECRET || 'your-secret-key',
            { expiresIn: process.env.JWT_EXPIRY || '24h' }
        );

        res.json({
            success: true,
            data: {
                token,
                user: {
                    id: user.id,
                    name: user.name,
                    email: user.email,
                    role: user.role,
                    facultyId: user.faculty_id,
                    studentId: user.student_id,
                    avatar: user.avatar,
                }
            },
            message: 'Login successful'
        });
    } catch (error) {
        console.error('Login error:', error);
        res.status(500).json({
            success: false,
            error: {
                code: 'LOGIN_ERROR',
                message: 'Failed to login'
            }
        });
    }
});

// Verify token (for auto-login)
router.get('/verify', async (req, res) => {
    try {
        const token = req.headers.authorization?.replace('Bearer ', '');

        if (!token) {
            return res.status(401).json({
                success: false,
                error: {
                    code: 'NO_TOKEN',
                    message: 'No token provided'
                }
            });
        }

        const decoded = jwt.verify(token, process.env.JWT_SECRET || 'your-secret-key');

        // Get fresh user data
        const result = await query(
            'SELECT id, name, email, role, faculty_id, student_id, avatar FROM users WHERE id = $1',
            [decoded.userId]
        );

        if (result.rowCount === 0) {
            return res.status(401).json({
                success: false,
                error: {
                    code: 'USER_NOT_FOUND',
                    message: 'User not found'
                }
            });
        }

        res.json({
            success: true,
            data: {
                user: {
                    id: result.rows[0].id,
                    name: result.rows[0].name,
                    email: result.rows[0].email,
                    role: result.rows[0].role,
                    facultyId: result.rows[0].faculty_id,
                    studentId: result.rows[0].student_id,
                    avatar: result.rows[0].avatar,
                }
            }
        });
    } catch (error) {
        console.error('Token verification error:', error);
        res.status(401).json({
            success: false,
            error: {
                code: 'INVALID_TOKEN',
                message: 'Invalid or expired token'
            }
        });
    }
});

// Change my password (any signed-in user)
router.post('/change-password', requireUser, async (req, res) => {
    try {
        const { currentPassword, newPassword } = req.body || {};
        if (!currentPassword || !newPassword) {
            return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Enter your current and new password.' } });
        }
        if (String(newPassword).length < 6) {
            return res.status(400).json({ success: false, error: { code: 'WEAK_PASSWORD', message: 'The new password must be at least 6 characters.' } });
        }
        const found = await query('SELECT id, password_hash FROM users WHERE id = $1', [req.user.userId]);
        if (found.rowCount === 0) return res.status(404).json({ success: false, error: { code: 'USER_NOT_FOUND', message: 'Account not found.' } });
        const ok = await bcrypt.compare(String(currentPassword), found.rows[0].password_hash);
        if (!ok) return res.status(400).json({ success: false, error: { code: 'WRONG_PASSWORD', message: 'Your current password is not correct.' } });
        const hash = await bcrypt.hash(String(newPassword), 10);
        await query('UPDATE users SET password_hash = $2, updated_at = NOW() WHERE id = $1', [req.user.userId, hash]);
        res.json({ success: true, message: 'Password changed.' });
    } catch (error) {
        console.error('Change password error:', error);
        res.status(500).json({ success: false, error: { code: 'CHANGE_PASSWORD_ERROR', message: 'Could not change the password.' } });
    }
});

// HOD: list login accounts (who can sign in)
router.get('/accounts', requireUser, requireHod, async (req, res) => {
    try {
        const result = await query('SELECT id, name, email, role, faculty_id, student_id, created_at FROM users ORDER BY role, name');
        res.json({
            success: true,
            data: {
                facultyDefaultPassword: FACULTY_DEFAULT_PASSWORD,
                accounts: result.rows.map((u) => ({
                    id: u.id, name: u.name, email: u.email, role: u.role,
                    facultyId: u.faculty_id, studentId: u.student_id, createdAt: u.created_at,
                })),
            },
        });
    } catch (error) {
        console.error('List accounts error:', error);
        res.status(500).json({ success: false, error: { code: 'ACCOUNTS_ERROR', message: 'Could not load accounts.' } });
    }
});

// HOD: create a login (e.g. your own HOD account, or a faculty/student login by hand)
router.post('/accounts', requireUser, requireHod, async (req, res) => {
    try {
        const name = String(req.body?.name || '').trim();
        const email = String(req.body?.email || '').trim().toLowerCase();
        const role = String(req.body?.role || '');
        const password = String(req.body?.password || '');
        if (!name || !/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Enter a name and a valid email.' } });
        if (!['hod', 'faculty', 'student'].includes(role)) return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Role must be HOD, faculty or student.' } });
        if (password.length < 6) return res.status(400).json({ success: false, error: { code: 'WEAK_PASSWORD', message: 'The password must be at least 6 characters.' } });
        const exists = await query('SELECT 1 FROM users WHERE LOWER(email) = $1', [email]);
        if (exists.rowCount > 0) return res.status(409).json({ success: false, error: { code: 'DUPLICATE', message: 'An account with this email already exists.' } });
        const hash = await bcrypt.hash(password, 10);
        const created = await query(
            'INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id, name, email, role',
            [name, email, hash, role]
        );
        res.status(201).json({ success: true, data: created.rows[0], message: 'Account created.' });
    } catch (error) {
        console.error('Create account error:', error);
        res.status(500).json({ success: false, error: { code: 'CREATE_ACCOUNT_ERROR', message: 'Could not create the account.' } });
    }
});

// HOD: remove a login (never yourself, never the last HOD)
router.delete('/accounts/:id', requireUser, requireHod, async (req, res) => {
    try {
        if (req.params.id === req.user.userId) return res.status(400).json({ success: false, error: { code: 'NOT_ALLOWED', message: 'You cannot remove your own account.' } });
        const target = await query('SELECT role FROM users WHERE id = $1', [req.params.id]);
        if (target.rowCount === 0) return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Account not found.' } });
        if (target.rows[0].role === 'hod') {
            const hods = await query("SELECT COUNT(*)::int AS n FROM users WHERE role = 'hod'");
            if (hods.rows[0].n <= 1) return res.status(400).json({ success: false, error: { code: 'LAST_HOD', message: 'Keep at least one HOD account.' } });
        }
        await query('DELETE FROM users WHERE id = $1', [req.params.id]);
        res.json({ success: true, message: 'Account removed.' });
    } catch (error) {
        console.error('Delete account error:', error);
        res.status(500).json({ success: false, error: { code: 'DELETE_ACCOUNT_ERROR', message: 'Could not remove the account.' } });
    }
});

// HOD: reset someone's password to the default (faculty: default password, student: roll number)
router.post('/reset-password', requireUser, requireHod, async (req, res) => {
    try {
        const email = String(req.body?.email || '').trim().toLowerCase();
        const found = await query(
            `SELECT u.id, u.role, s.roll_number FROM users u LEFT JOIN students s ON s.id = u.student_id WHERE LOWER(u.email) = $1`,
            [email]
        );
        if (found.rowCount === 0) return res.status(404).json({ success: false, error: { code: 'USER_NOT_FOUND', message: 'No account with that email.' } });
        const user = found.rows[0];
        if (user.role === 'hod') return res.status(400).json({ success: false, error: { code: 'NOT_ALLOWED', message: 'Admin passwords can only be changed by the admin.' } });
        const newPassword = user.role === 'student' && user.roll_number ? user.roll_number : FACULTY_DEFAULT_PASSWORD;
        await query('UPDATE users SET password_hash = $2, updated_at = NOW() WHERE id = $1', [user.id, await bcrypt.hash(newPassword, 10)]);
        res.json({ success: true, data: { password: newPassword }, message: 'Password reset.' });
    } catch (error) {
        console.error('Reset password error:', error);
        res.status(500).json({ success: false, error: { code: 'RESET_ERROR', message: 'Could not reset the password.' } });
    }
});

// Logout (client-side only, just for consistency)
router.post('/logout', (req, res) => {
    res.json({
        success: true,
        message: 'Logged out successfully'
    });
});

export default router;
