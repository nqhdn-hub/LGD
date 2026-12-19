export type ShiftType = 'morning' | 'afternoon' | 'evening';

export type ScheduleType = 'fixed' | 'visiting'; // Cố định | Thỉnh giảng

export type SessionStatus = 'scheduled' | 'completed' | 'off';

export type MakeupStatus = 'pending' | 'auto' | 'manual';

export type SemesterType = 'hk1' | 'hk2' | 'summer'; // Học kỳ 1 | Học kỳ 2 | Học kỳ Hè

export interface School {
  id: string;
  name: string;
  color: string; // hex color
}

export interface WeeklySlot {
  id: string;
  dayOfWeek: number; // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
  room: string;
  shift: ShiftType;
  startPeriod: number; // 1..14
  endPeriod: number; // 1..14
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  periodCount: number;
  startDate?: string; // YYYY-MM-DD (optional per-slot start date)
  endDate?: string; // YYYY-MM-DD (optional per-slot end date)
}

export interface Subject {
  id: string;
  name: string;
  code?: string; // Mã môn viết tắt
  defaultPeriods: number; // Số tiết bắt buộc
  createdAt?: string;
  updatedAt?: string;
}

export interface Course {
  id: string;
  subjectId?: string;
  schoolId: string;
  scheduleType: ScheduleType;
  name: string;
  className?: string; // Tên lớp riêng (vd: 25ĐH7B) dùng ghép {tên lớp}-{mã môn học}
  classCode: string;
  academicYear?: string; // e.g. '2026-2027'
  semester?: SemesterType; // 'hk1' | 'hk2' | 'summer'
  startDate: string; // YYYY-MM-DD
  totalPeriods: number;
  weeklySlots: WeeklySlot[];
  createdAt: string;
}

export interface TeachingSession {
  id: string;
  courseId: string | null; // null for standalone session
  schoolId: string;
  scheduleType: ScheduleType;
  courseName: string;
  classCode: string;
  academicYear?: string; // e.g. '2026-2027'
  semester?: SemesterType; // 'hk1' | 'hk2' | 'summer'
  date: string; // YYYY-MM-DD
  room: string;
  shift: ShiftType;
  startPeriod: number;
  endPeriod: number;
  periodCount: number;
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  status: SessionStatus;
  manualUntaught?: boolean;
  sessionNumber?: number; // 1..N for active sessions of a course
  cumulativePeriods?: number; // running total for active sessions of a course
  note?: string;
  isMakeup?: boolean;
  makeupForSessionId?: string;
  makeupStatus?: MakeupStatus;
  makeupSessionId?: string;
  makeupDate?: string;
  isStandalone?: boolean;
}

export type AppLockMode = 'pin4' | 'pin6' | 'password';

export interface AppLockConfig {
  enabled: boolean;
  mode: AppLockMode;
  credentialHash: string;
  credentialSalt: string;
  recoveryCodeHash: string;
  recoveryCodeSalt: string;
  encryptionSalt?: string;
  encryptionIterations?: number;
  autoLockOnLeave: boolean;
  biometricEnabled?: boolean;
  updatedAt: string;
}

export interface AppData {
  version: number;
  schools: School[];
  subjects: Subject[];
  courses: Course[];
  sessions: TeachingSession[];
  academicYears?: string[];
  appLock?: AppLockConfig;
}

export type AppTab = 'schedule' | 'courses' | 'stats' | 'settings';
export type CalendarMode = 'week' | 'month';
