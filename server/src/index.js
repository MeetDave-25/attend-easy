import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import pool from './config/database.js';

import authRouter from './routes/auth.js';
import studentsRouter from './routes/students.js';
import { requireHod, requireUser } from './lib/authMiddleware.js';
import subjectsRouter from './routes/subjects.js';
import attendanceRouter from './routes/attendance.js';
import marksRouter from './routes/marks.js';
import syncRouter from './routes/sync.js';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;
const allowedOrigins = (process.env.ALLOWED_ORIGINS || process.env.CORS_ORIGIN || '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter(Boolean);
const configuredVercelOrigin = process.env.VERCEL_URL
    ? `https://${process.env.VERCEL_URL.replace(/^https?:\/\//, '').replace(/\/$/, '')}`
    : '';
if (configuredVercelOrigin && !allowedOrigins.includes(configuredVercelOrigin)) {
    allowedOrigins.push(configuredVercelOrigin);
}

const isAllowedOrigin = (origin) => {
    if (!origin || allowedOrigins.length === 0 || allowedOrigins.includes(origin)) return true;

    try {
        const url = new URL(origin);
        // The API is protected by bearer-token authentication. Accept secure
        // browser origins so the same shared workspace works from Vercel's
        // production/preview URLs and a college's custom HTTPS domain.
        if (url.protocol === 'https:') return true;
        return url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
    } catch {
        return false;
    }
};

app.use(cors({
    origin(origin, callback) {
        if (isAllowedOrigin(origin)) {
            return callback(null, true);
        }

        return callback(new Error(`Origin ${origin} is not allowed by CORS`));
    },
    credentials: true
}));
// A whole college workspace (faculty, subjects, hundreds of lectures) is far above the 100 KB default.
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Settings missing (Vercel before they are added): answer nothing, never run with a default login secret.
const ON_VERCEL = Boolean(process.env.VERCEL);
app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (ON_VERCEL && !(process.env.DATABASE_URL && process.env.JWT_SECRET)) {
        return res.status(503).json({ ready: false, success: false, error: { code: 'NOT_CONFIGURED', message: 'This server is not set up yet.' } });
    }
    return next();
});

app.use((req, res, next) => {
    console.log(`${new Date().toISOString()} - ${req.method} ${req.path}`);
    next();
});

app.get('/health', async (req, res) => {
    try {
        await pool.query('SELECT 1');
        res.json({
            status: 'healthy',
            database: 'connected',
            timestamp: new Date().toISOString()
        });
    } catch (error) {
        res.status(500).json({
            status: 'unhealthy',
            database: 'disconnected',
            error: error.message
        });
    }
});

// The app asks this once when it opens, to choose this server or the backup one.
app.get('/api/ready', async (req, res) => {
    try {
        await pool.query('SELECT 1');
        res.json({ ready: true });
    } catch (error) {
        console.error('Database not reachable:', error.message);
        res.status(503).json({ ready: false });
    }
});

app.use('/api/auth', authRouter);
app.use('/api/students', studentsRouter);
// Direct data routes: admin only (the app itself uses /api/sync).
app.use('/api/subjects', requireUser, requireHod, subjectsRouter);
app.use('/api/attendance', requireUser, requireHod, attendanceRouter);
app.use('/api/marks', requireUser, requireHod, marksRouter);
app.use('/api/sync', syncRouter);

app.get('/', (req, res) => {
    res.json({
        message: 'AttendEasy API Server',
        version: '1.0.0',
        endpoints: {
            health: '/health',
            students: '/api/students',
            subjects: '/api/subjects',
            attendance: '/api/attendance',
            marks: '/api/marks',
            sync: '/api/sync'
        }
    });
});

app.use((req, res) => {
    res.status(404).json({
        success: false,
        error: {
            code: 'NOT_FOUND',
            message: `Route ${req.method} ${req.path} not found`
        }
    });
});

app.use((err, req, res, next) => {
    console.error('Error:', err);
    res.status(err.status || 500).json({
        success: false,
        error: {
            code: err.code || 'INTERNAL_SERVER_ERROR',
            message: err.message || 'An unexpected error occurred',
            ...(process.env.NODE_ENV === 'development' && { stack: err.stack })
        }
    });
});

// Vercel calls the app itself; everywhere else it listens on a port.
if (!ON_VERCEL) app.listen(PORT, () => {
    console.log(`AttendEasy API Server running on http://localhost:${PORT}`);
    console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
    console.log(`Allowed origins: ${allowedOrigins.length ? allowedOrigins.join(', ') : 'all'}`);
});

process.on('SIGTERM', async () => {
    console.log('SIGTERM signal received: closing HTTP server');
    await pool.end();
    process.exit(0);
});

process.on('SIGINT', async () => {
    console.log('\nSIGINT signal received: closing HTTP server');
    await pool.end();
    process.exit(0);
});

export default app;
