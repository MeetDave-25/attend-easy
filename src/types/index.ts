// ============================================================
// All Types for Smart College Timetable Management System
// ============================================================

// --- Auth ---
export type UserRole = 'hod' | 'faculty' | 'student';

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  facultyId?: string;
  studentId?: string;
  avatar?: string;
}

export interface ExamPeriod { id: string; semesterId: string; from: string; to: string; name: string }

/** The normal weekly timetable, set aside while some semesters have exams. */
export interface RegularTimetable {
  savedAt: string;
  /** Semester ids left out of the exam-time timetable. */
  skipped: string[];
  /** Last exam date. */
  until: string;
  entries: TimetableEntry[];
  combined: Record<string, boolean>;
}

// --- College Config ---
export interface CollegeConfig {
  id?: string;
  collegeName: string;
  workingDays: string[];
  startTime: string;      // "09:00"
  endTime: string;        // "17:00"
  lectureDuration: number; // minutes
  lunchBreakStart: string;
  lunchBreakEnd: string;
  shortBreakDuration: number; // minutes
  maxLecturesPerDay: number;
  maxLecturesPerFaculty: number;
  semesterCount: number;
  divisionCount: number;
  isConfigured: boolean;
  /** Different end time on some days, e.g. { Saturday: "13:00" } for a half day. */
  dayEndTimes?: Record<string, string>;
  /** College holidays (no lectures), ISO dates "2026-12-25". */
  holidays?: { date: string; name: string }[];
  /** Exams or breaks of single semesters: their lectures pause on these dates (inclusive). */
  examPeriods?: ExamPeriod[];
  /** Kept while an exam-time timetable is in use, to go back to after the exams. */
  regularTimetable?: RegularTimetable;
}

// --- Faculty ---
/** A time the teacher is not available, e.g. 12:30–14:30 (every day, or only some days). */
export interface BusyTime {
  from: string; // "HH:mm"
  to: string;   // "HH:mm"
  days?: string[];
  note?: string;
}

export interface Faculty {
  id: string;
  name: string;
  /** Short name shown in timetable cells, e.g. "VKS". */
  alias?: string;
  email: string;
  department: string;
  designation: string;
  subjectIds: string[];
  preferredSlots: string[];
  unavailableSlots: string[];
  weeklyLoad: number;
  dailyLoad: number;
  monthlyLoad?: number;
  type?: 'permanent' | 'visiting';
  /** Days the teacher comes to college (empty = every working day). */
  availableDays?: string[];
  /** Time in / time out, "HH:mm" (empty = whole college day). Hard limits. */
  timeIn?: string;
  timeOut?: string;
  /** Preferred teaching hours, "HH:mm" (mainly visiting faculty). Soft preference. */
  preferredFrom?: string;
  preferredTo?: string;
  /** Practicals of this teacher happen only in these labs, first = first choice (empty = any lab). */
  labRoomIds?: string[];
  /** Busy times inside the college day (meetings, other college…): never scheduled. Empty days = every day. */
  busyTimes?: BusyTime[];
  status: 'active' | 'inactive' | 'on-leave';
  avatar?: string;
  phone?: string;
}

// --- Subject ---
/** One teacher's share of a subject: lectures per week (per division / batch) and what they cover. */
export interface SubjectTeacher {
  facultyId: string;
  lectures: number;
  /** e.g. "Unit 1–2" */
  note?: string;
}

export interface Subject {
  id: string;
  name: string;
  /** Short name shown in timetable cells, e.g. "DBMS". */
  alias?: string;
  code: string;
  semester: number;
  division: string;
  facultyId?: string;
  /**
   * Shared teaching: several teachers split this subject's weekly lectures
   * (e.g. Unit 1–2 by one teacher, Unit 3–5 by another). When set, facultyId = the first teacher.
   */
  teachers?: SubjectTeacher[];
  /** Teacher name from an Excel import that matched nobody yet; linked when that teacher is added. */
  teacherName?: string;
  lectureCountPerWeek: number;
  labRequired: boolean;
  theoryHours: number;
  labHours: number;
  credits: number;
  type: 'theory' | 'lab' | 'seminar';
  year?: number;
  /** Only these rooms may be used, first = first choice (e.g. Laravel: 17, then Lab 18). Empty = automatic. */
  roomIds?: string[];
  /** Periods per session (2 = a practical runs as one 2-period block). Default 1. */
  blockSize?: number;
  /** Practical done separately by each batch of the division (B1, B2...). Default true for practicals when the division has batches. */
  batchWise?: boolean;
  /** One lecture for all matching divisions together (e.g. Div A + B in one hall). */
  combined?: boolean;
}

// --- Classroom ---
export interface Classroom {
  id: string;
  roomNumber: string;
  capacity: number;
  roomType: 'classroom' | 'lab' | 'seminar_hall';
  equipment: string[];
  status: 'available' | 'maintenance' | 'occupied';
  floor?: number;
  block?: string;
}

// --- Semester & Division ---
export interface Division {
  id: string;
  semesterId: string;
  name: string; // A, B, C
  studentCount: number;
  subjectIds: string[];
  /** Fixed classroom for this division's theory lectures (capacity is not checked). */
  homeClassroomId?: string;
  /** Optional cap on lectures in one day for this division (e.g. 4). Empty = no cap. */
  maxLecturesPerDay?: number;
  /** Practical batches, e.g. ["B1","B2","B3"]. Batch practicals can run in different labs at the same time. */
  batches?: string[];
  /** This division's own hours, e.g. 09:00–13:00 (empty = whole college day). */
  startTime?: string;
  endTime?: string;
}

export interface Semester {
  id: string;
  number: number;
  divisions: Division[];
  year: number;
  isActive: boolean;
}

// --- Time Slots ---
export type SlotType = 'lecture' | 'lab' | 'break' | 'lunch';

export interface TimeSlot {
  id: string;
  day: string;
  startTime: string;
  endTime: string;
  slotType: SlotType;
  order: number;
}

// --- Timetable ---
export interface TimetableEntry {
  id: string;
  timeSlotId: string;
  subjectId: string;
  facultyId: string;
  classroomId: string;
  semesterId: string;
  divisionId: string;
  day: string;
  startTime: string;
  endTime: string;
  week?: number;
  isPublished?: boolean;
  isModified?: boolean;
  replacementFacultyId?: string;
  /** Practical batch this entry is for (B1...). Empty = whole division. */
  batch?: string;
  /** Entries with the same groupKey are ONE lecture: a combined lecture (several divisions)
   *  or the periods of one lab block. They never count as clashes with each other. */
  groupKey?: string;
}

/** A substitute teacher for one lecture on one date (when the regular teacher is on leave). */
export interface Substitution {
  id: string;
  date: string;              // ISO date
  entryId: string;           // timetable entry (weekly template) being covered
  originalFacultyId: string;
  substituteFacultyId: string;
}

export interface TimetableCell {
  slot: TimeSlot;
  entry?: TimetableEntry;
  subject?: Subject;
  faculty?: Faculty;
  classroom?: Classroom;
  semester?: Semester;
  division?: Division;
  hasConflict?: boolean;
  conflictType?: ConflictType;
}

// --- Conflicts ---
export type ConflictType =
  | 'faculty_conflict'
  | 'room_conflict'
  | 'semester_conflict'
  | 'division_conflict'
  | 'lab_conflict'
  | 'workload_conflict'
  | 'validation_error'
  | 'unavailable_faculty'
  | 'holiday_conflict';

export interface Conflict {
  id: string;
  type: ConflictType;
  severity: 'error' | 'warning';
  description: string;
  affectedEntries: string[];
  suggestions: string[];
  day?: string;
  timeSlot?: string;
  facultyId?: string;
  roomId?: string;
}

// --- Requests ---
export type RequestType = 'leave' | 'swap' | 'time_change' | 'replacement' | 'other';
export type RequestStatus = 'pending' | 'approved' | 'rejected';

export interface Request {
  id: string;
  facultyId: string;
  type: RequestType;
  status: RequestStatus;
  reason: string;
  date: string;           // target date
  fromSlot?: string;
  toSlot?: string;
  replacementFacultyId?: string;
  timetableEntryId?: string;
  createdAt: string;
  resolvedAt?: string;
  hodNote?: string;
}

export type LeaveType = 'casual' | 'sick' | 'duty' | 'other';

/** One leave day. A multi-day application = several entries sharing `groupId`. */
export interface LeaveEntry {
  id: string;
  facultyId: string;
  date: string;
  reason: string;
  /** pending = applied by the teacher, waiting for the HOD; only approved leave removes lectures. */
  status: RequestStatus;
  leaveType?: LeaveType;
  groupId?: string;
  appliedAt?: string;
  decidedAt?: string;
  hodNote?: string;
}

// --- Notifications ---
export type NotificationType =
  | 'timetable_published'
  | 'lecture_changed'
  | 'replacement_assigned'
  | 'leave_approved'
  | 'request_rejected'
  | 'conflict_detected'
  | 'system';

export interface Notification {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  forRole: UserRole | 'all';
  forUserId?: string;
  isRead: boolean;
  createdAt: string;
  // A future time means the announcement stays hidden until that time.
  scheduledFor?: string;
}

// --- Reports ---
export interface FacultyWorkloadReport {
  facultyId: string;
  facultyName: string;
  department: string;
  totalLectures: number;
  weeklyLoad: number;
  maxLoad: number;
  percentage: number;
  subjects: string[];
}

export interface RoomUtilizationReport {
  roomId: string;
  roomNumber: string;
  roomType: string;
  totalSlots: number;
  usedSlots: number;
  percentage: number;
  freeSlots: { day: string; time: string }[];
}

export interface SubjectCoverageReport {
  subjectId: string;
  subjectName: string;
  code: string;
  requiredLectures: number;
  scheduledLectures: number;
  isComplete: boolean;
}

// --- Generator ---
export interface GenerationConfig {
  strategy: 'balanced' | 'compact' | 'spread';
  avoidConsecutiveSameSubject: boolean;
  respectPreferences: boolean;
  minimizeGaps: boolean;
}

export interface GenerationResult {
  success: boolean;
  entries: TimetableEntry[];
  conflicts: Conflict[];
  stats: {
    totalEntries: number;
    facultyAssigned: number;
    roomsUsed: number;
    conflictsFound: number;
    generatedAt: string;
  };
  /** Subjects whose teacher was chosen automatically (subject teacher = Auto). */
  autoAssignments?: { subject: string; division: string; faculty: string; facultyType: 'permanent' | 'visiting' }[];
  /** Settings the generator adjusted automatically before running. */
  adjustments?: string[];
  /** Engine statistics: backtracking nodes, restarts, GA generations. */
  engine?: { nodes: number; restarts: number; generations: number; placed: number; total: number; completeBySearch: boolean };
}

// --- Legacy support for existing types ---
export interface AttendanceSession {
  id: string;
  subjectId: string;
  subjectName?: string;
  date: Date;
  startTime: Date;
  endTime?: Date;
  qrCode: string;
  expiresAt: Date;
  isActive: boolean;
  presentStudents: string[];
}

export interface Student {
  id: string;
  name: string;
  rollNumber: string;
  year: number;
  email: string;
  semester?: number;
  division?: string;
}

export interface TestMark {
  id: string;
  studentId: string;
  subjectId: string;
  testName: string;
  maxMarks: number;
  obtainedMarks: number;
  date: Date;
}
