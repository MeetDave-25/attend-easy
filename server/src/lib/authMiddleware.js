import jwt from 'jsonwebtoken';

/** Signed-in user from the Bearer token (401 otherwise). Sets req.user = { userId, email, role, ... }. */
export const requireUser = (req, res, next) => {
    const token = req.headers.authorization?.replace('Bearer ', '');
    if (!token) return res.status(401).json({ success: false, error: { code: 'NO_TOKEN', message: 'Please sign in again.' } });
    try {
        req.user = jwt.verify(token, process.env.JWT_SECRET || 'your-secret-key');
        return next();
    } catch {
        return res.status(401).json({ success: false, error: { code: 'INVALID_TOKEN', message: 'Your session expired. Please sign in again.' } });
    }
};

/** Only the HOD / admin. Use after requireUser. */
export const requireHod = (req, res, next) => (req.user?.role === 'hod'
    ? next()
    : res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Only the HOD / admin can do this.' } }));
