import axios, { AxiosError, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { Classroom, CollegeConfig, Faculty, LeaveEntry, Notification, Request, Semester, Subject, Substitution, TimeSlot, TimetableEntry } from '@/types';
import { Capacitor } from '@capacitor/core';
import type { PublishInfo } from './publish';

const rawApiUrl = (import.meta.env.VITE_API_URL || '').trim();
const defaultApiOrigin = import.meta.env.DEV ? 'http://localhost:3000' : window.location.origin;
const configuredApiUrl = (rawApiUrl || defaultApiOrigin).replace(/\/$/, '');
const isPlaceholderApiUrl = /your-api-domain\.com|your-render-service|example\.com/i.test(configuredApiUrl);
// Accept either the Render origin or the full API base URL from Vercel.
const API_URL = configuredApiUrl.endsWith('/api') ? configuredApiUrl : `${configuredApiUrl}/api`;
/**
 * Main server: the API on the website's own address (Vercel; it does not sleep like the free Render plan).
 * API_URL (Render) is the backup, used while the main one is not set up or does not answer.
 */
const MAIN_API_URL = Capacitor.isNativePlatform() ? 'https://ljcca-timetable.vercel.app/api'
    : import.meta.env.DEV ? '' : `${window.location.origin}/api`;
const BACKUP_RECHECK_MS = 10 * 60_000;
let serverChoice: Promise<string> | undefined;
/** Use the backup for a while, then check the main server again. */
const useBackup = () => {
    serverChoice = Promise.resolve(API_URL);
    window.setTimeout(() => { serverChoice = undefined; }, BACKUP_RECHECK_MS);
};
/** Paused, over its limit, down or unreachable: the next request goes to the backup. */
const mainServerFailed = (error: AxiosError) => !!MAIN_API_URL && MAIN_API_URL !== API_URL
    && error.config?.baseURL === MAIN_API_URL
    && (error.response ? [402, 429, 502, 503, 504].includes(error.response.status) : navigator.onLine);
const chooseServer = (): Promise<string> => {
    if (!MAIN_API_URL || MAIN_API_URL === API_URL) return Promise.resolve(API_URL);
    serverChoice ??= axios.get(`${MAIN_API_URL}/ready`, { timeout: 12_000 })
        .then((r) => r.data?.ready === true)
        .catch(() => false)
        .then((ready) => {
            if (ready) return MAIN_API_URL;
            useBackup();
            return API_URL;
        });
    return serverChoice;
};
const SYNC_RETRY_DELAY_MS = 800;
// How long to wait for a sync ping before giving up silently.
// The free server needs up to a minute to wake up. Waiting for one request is better than sending
// many short ones: too many wake-up requests make the host refuse them (HTTP 429). The screen does
// not wait for this; it shows the data saved on the device.
const SYNC_TIMEOUT_MS = 60_000;

const assertApiConfigured = (url?: string) => {
    // Sync requests are allowed to fail silently — the app works from localStorage.
    // Only block non-sync requests (login, student data, etc.) when no backend is set.
    const isSyncRequest = url?.includes('/sync');
    if (isPlaceholderApiUrl && !isSyncRequest) {
        throw new Error('VITE_API_URL still uses a placeholder. Set it to your deployed backend URL.');
    }
};

interface ApiEnvelope<T> {
    success: boolean;
    data: T;
    message?: string;
    count?: number;
}

// Create axios instance
const api = axios.create({
    baseURL: API_URL,
    headers: {
        'Content-Type': 'application/json',
    },
    // Free hosting services can take longer than ten seconds to wake up after
    // being idle. Give the first request enough time before reporting an error.
    timeout: 30000,
});

const wait = (milliseconds: number) => new Promise<void>((resolve) => {
    window.setTimeout(resolve, milliseconds);
});

const retrySharedRequest = async <T>(request: () => Promise<T>): Promise<T> => {
    try {
        return await request();
    } catch (error) {
        // Only retry on network-level failures (server unreachable / sleeping).
        // Auth, validation, and server errors are returned immediately.
        const isNetworkError = error instanceof Error &&
            (error.message.includes('No response from server') || error.message.includes('timeout'));
        if (!isNetworkError) throw error;

        await wait(SYNC_RETRY_DELAY_MS);
        return request();
    }
};

api.interceptors.request.use(async (config: InternalAxiosRequestConfig) => {
    if (config.baseURL === API_URL) config.baseURL = await chooseServer();
    if (config.baseURL !== MAIN_API_URL) assertApiConfigured(config.url);
    return config;
});

// Request interceptor to add auth token
api.interceptors.request.use(
    (config: InternalAxiosRequestConfig) => {
        const token = localStorage.getItem('token');
        if (token) {
            config.headers.Authorization = `Bearer ${token}`;
        }
        return config;
    },
    (error: AxiosError) => Promise.reject(error)
);

// Response interceptor for error handling
api.interceptors.response.use(
    (response: AxiosResponse) => response.data,
    (error: AxiosError) => {
        const isSyncCall = error.config?.url?.includes('/sync');
        if (mainServerFailed(error)) useBackup();

        if (error.response) {
            // Real server error (4xx / 5xx) — always log
            if (!isSyncCall) console.error('API Error:', error);
            const errData = error.response.data as any;

            // Handle 401 Unauthorized
            // (Background sync must never kick the user out; it just fails quietly.)
            if (error.response.status === 401 && !isSyncCall) {
                localStorage.removeItem('token');
                localStorage.removeItem('user');
                if (!window.location.pathname.includes('/login')) {
                    window.location.href = '/login';
                }
            }

            const apiError = new Error(errData?.error?.message || errData?.message || 'Server error occurred') as Error & { status?: number };
            apiError.status = error.response.status;
            throw apiError;
        } else if (error.request) {
            // Network error — backend unreachable. Only warn for non-sync calls.
            if (!isSyncCall) console.warn('Network error (backend unreachable):', error.message);
            throw new Error('No response from server. Please check if the backend is running.');
        } else {
            if (!isSyncCall) console.error('API Error:', error);
            throw new Error(error.message || 'An unexpected error occurred');
        }
    }
);

// Authentication API
export const authAPI = {
    login: async (email: string, password: string) => {
        const response = await api.post<unknown, ApiEnvelope<{
            token: string;
            user: {
                id: string;
                name: string;
                email: string;
                role: 'hod' | 'faculty' | 'student';
                facultyId?: string;
                studentId?: string;
                avatar?: string;
            };
        }>>('/auth/login', { email, password });

        if (response.data.token) {
            localStorage.setItem('token', response.data.token);
            localStorage.setItem('user', JSON.stringify(response.data.user));
        }
        return response.data;
    },

    /** Change the signed-in user's password. */
    changePassword: async (currentPassword: string, newPassword: string) => {
        const response = await api.post<unknown, ApiEnvelope<null>>('/auth/change-password', { currentPassword, newPassword });
        return response;
    },

    /** HOD: list login accounts + the faculty default password. */
    getAccounts: async () => {
        const response = await api.get<unknown, ApiEnvelope<{
            facultyDefaultPassword: string;
            accounts: { id: string; name: string; email: string; role: 'hod' | 'faculty' | 'student'; facultyId?: string | null; studentId?: string | null }[];
        }>>('/auth/accounts');
        return response.data;
    },

    /** HOD: create a login (another HOD, or a faculty/student account by hand). */
    createAccount: async (data: { name: string; email: string; role: 'hod' | 'faculty' | 'student'; password: string }) => {
        const response = await api.post<unknown, ApiEnvelope<{ id: string }>>('/auth/accounts', data);
        return response.data;
    },

    /** HOD: remove a login. */
    deleteAccount: async (id: string) => {
        await api.delete(`/auth/accounts/${id}`);
    },

    /** HOD: reset a faculty/student password to its default; returns the new password. */
    resetPassword: async (email: string) => {
        const response = await api.post<unknown, ApiEnvelope<{ password: string }>>('/auth/reset-password', { email });
        return response.data;
    },

    logout: () => {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        window.location.href = '/login';
    },

    getCurrentUser: () => {
        const userStr = localStorage.getItem('user');
        return userStr ? JSON.parse(userStr) : null;
    },

    isAuthenticated: () => {
        return !!localStorage.getItem('token');
    },

    verify: async () => {
        const response = await api.get<unknown, ApiEnvelope<{ user: unknown }>>('/auth/verify');
        return response.data;
    },
};

// Students API
export const studentsAPI = {
    getAll: async (year?: number) => {
        const params = year ? { year } : {};
        return api.get('/students', { params });
    },

    getById: async (id: string) => {
        return api.get(`/students/${id}`);
    },

    create: async (data: {
        name: string;
        rollNumber: string;
        year: number;
        semester?: number;
        division?: string;
        email: string;
    }) => {
        return api.post('/students', data);
    },

    update: async (id: string, data: Partial<{
        name: string;
        rollNumber: string;
        year: number;
        semester: number;
        division: string;
        email: string;
    }>) => {
        return api.put(`/students/${id}`, data);
    },

    delete: async (id: string) => {
        return api.delete(`/students/${id}`);
    },

    /** HOD: import many students; each gets a login (email + roll number). */
    bulkImport: async (students: { name: string; rollNumber: string; email: string; year?: number; semester?: number; division?: string; batch?: string }[]) => {
        const response = await api.post<unknown, ApiEnvelope<{ added: number; updated: number; loginsCreated: number; errors: string[] }>>('/students/bulk', { students });
        return response.data;
    },
};

// Subjects API
export const subjectsAPI = {
    getAll: async (filters?: { year?: number; semester?: number }) => {
        return api.get('/subjects', { params: filters });
    },

    getById: async (id: string) => {
        return api.get(`/subjects/${id}`);
    },

    create: async (data: {
        name: string;
        code: string;
        year: number;
        semester: number;
    }) => {
        return api.post('/subjects', data);
    },

    update: async (id: string, data: Partial<{
        name: string;
        code: string;
        year: number;
        semester: number;
    }>) => {
        return api.put(`/subjects/${id}`, data);
    },

    delete: async (id: string) => {
        return api.delete(`/subjects/${id}`);
    },
};

// Attendance API
export const attendanceAPI = {
    createSession: async (data: {
        subjectId: string;
        qrCode: string;
        startTime: string;
        endTime: string;
        locationLat?: number;
        locationLng?: number;
        allowedRadius?: number;
    }) => {
        return api.post('/attendance/sessions', data);
    },

    getSessions: async (filters?: { subjectId?: string; isActive?: boolean }) => {
        return api.get('/attendance/sessions', { params: filters });
    },

    getSessionById: async (id: string) => {
        return api.get(`/attendance/sessions/${id}`);
    },

    markAttendance: async (data: {
        sessionId: string;
        studentId: string;
        locationLat?: number;
        locationLng?: number;
        locationAccuracy?: number;
    }) => {
        return api.post('/attendance/mark', data);
    },

    getStudentAttendance: async (studentId: string, subjectId?: string) => {
        const params = subjectId ? { subjectId } : {};
        return api.get(`/attendance/student/${studentId}`, { params });
    },

    stopSession: async (id: string) => {
        return api.patch(`/attendance/sessions/${id}/stop`);
    },
};

// Marks API
export const marksAPI = {
    getAll: async (filters?: {
        studentId?: string;
        subjectId?: string;
        testName?: string;
    }) => {
        return api.get('/marks', { params: filters });
    },

    create: async (data: {
        studentId: string;
        subjectId: string;
        testName: string;
        maxMarks: number;
        obtainedMarks: number;
        testDate?: string;
    }) => {
        return api.post('/marks', data);
    },

    update: async (id: string, data: Partial<{
        obtainedMarks: number;
        maxMarks: number;
        testName: string;
    }>) => {
        return api.put(`/marks/${id}`, data);
    },

    delete: async (id: string) => {
        return api.delete(`/marks/${id}`);
    },

    getStudentSummary: async (studentId: string) => {
        return api.get(`/marks/student/${studentId}/summary`);
    },
};

// Shared college workspace synchronization. This keeps master data and the
// generated timetable in the server database instead of only in one browser.
export const syncAPI = {
    getState: async () => {
        const response = await retrySharedRequest(() => api.get<unknown, ApiEnvelope<{
            faculty: Faculty[];
            subjects: Subject[];
            classrooms: Classroom[];
            semesters: Semester[];
            timeSlots: TimeSlot[];
            timetableEntries: TimetableEntry[];
            notifications: Notification[];
            collegeConfig: CollegeConfig | null;
            leaveEntries?: LeaveEntry[];
            substitutions?: Substitution[];
            requests?: Request[];
            version?: number;
            publishInfo?: PublishInfo | null;
        }>>('/sync', { timeout: SYNC_TIMEOUT_MS }));
        return response.data;
    },

    saveState: async (state: {
        faculty: Faculty[];
        subjects: Subject[];
        classrooms: Classroom[];
        semesters: Semester[];
        timeSlots: TimeSlot[];
        timetableEntries: TimetableEntry[];
        notifications: Notification[];
        collegeConfig: CollegeConfig;
        leaveEntries?: LeaveEntry[];
        substitutions?: Substitution[];
        requests?: Request[];
        /** Version this device loaded; the server refuses the save if someone saved a newer one. */
        baseVersion?: number;
    }) => {
        const response = await retrySharedRequest(() => api.post<unknown, ApiEnvelope<{ version: number } | null>>('/sync', state, { timeout: SYNC_TIMEOUT_MS }));
        return response.data;
    },

    /** Admin: show the saved draft (these lectures) to teachers and students. */
    publish: async (keys: string[]) => {
        const response = await api.post<unknown, ApiEnvelope<PublishInfo>>('/sync/publish', { keys }, { timeout: SYNC_TIMEOUT_MS });
        return response.data;
    },
    unpublish: async () => { await api.post('/sync/unpublish', {}, { timeout: SYNC_TIMEOUT_MS }); },

    /** Teacher: send only my own changes (new applications/requests, withdrawals) + notifications I created. */
    savePersonal: async (data: {
        newLeave: LeaveEntry[]; cancelLeaveIds: string[];
        newRequests: Request[]; cancelRequestIds: string[];
        notifications: Notification[];
    }) => {
        const response = await retrySharedRequest(() => api.post<unknown, ApiEnvelope<{ version: number }>>('/sync/personal', data, { timeout: SYNC_TIMEOUT_MS }));
        return response.data;
    },
};

// Health check
export const healthCheck = async () => {
    if (await chooseServer() === MAIN_API_URL) return; // it just answered
    const healthUrl = API_URL.replace(/\/api\/?$/, '');
    return api.get('/health', { baseURL: healthUrl, timeout: 70_000 });
};

export default api;
