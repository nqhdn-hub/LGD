import type { AppData, Course, School, TeachingSession, WeeklySlot } from '../types/schedule';
import { inferAcademicTerm, mergeAcademicYears } from './academic';
import { loadStandaloneAppLock, normalizeAppLockConfig, saveStandaloneAppLock } from './appLock';
import { addDays, getTodayISO, getWeekStartMonday } from './date';
import {
  loadStandaloneReminder,
  normalizeReminderSettings,
  saveStandaloneReminder,
} from './morningReminder';
import { createId, generateSessions, recalculateCourseSessions, sortSessions } from './scheduleEngine';

export const STORAGE_KEY = 'lgd_hung_data_v1';
export const THEME_KEY = 'lgd_hung_theme';
export const SYNC_ID_KEY = 'lgd_hung_sync_id';
export const DEFAULT_SYNC_ID = 'lgd-hung-main';

export function sanitizeSyncId(raw: string): string {
  return raw
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[/\\#?[\]]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

export function loadSyncId(): string {
  try {
    const raw = localStorage.getItem(SYNC_ID_KEY);
    if (!raw) return DEFAULT_SYNC_ID;
    const clean = sanitizeSyncId(raw);
    return clean.length >= 3 ? clean : DEFAULT_SYNC_ID;
  } catch {
    return DEFAULT_SYNC_ID;
  }
}

export function saveSyncId(syncId: string): void {
  try {
    const clean = sanitizeSyncId(syncId) || DEFAULT_SYNC_ID;
    localStorage.setItem(SYNC_ID_KEY, clean);
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function hasStoredLocalData(): boolean {
  try {
    return Boolean(localStorage.getItem(STORAGE_KEY));
  } catch {
    return false;
  }
}

export const DEFAULT_SCHOOLS: School[] = [
  { id: 'school_cd_danang', name: 'Trường Cao đẳng Đà Nẵng', color: '#2563EB' },
  { id: 'school_cd_daiviet', name: 'Trường Cao đẳng Đại Việt', color: '#0D9488' },
  { id: 'school_tc_yviet', name: 'Trường Trung cấp Ý Việt', color: '#D97706' },
];

export function createSampleData(): AppData {
  const today = getTodayISO();
  const thisMonday = getWeekStartMonday(today);
  const twoWeeksAgoMonday = addDays(thisMonday, -14);
  const oneWeekAgoMonday = addDays(thisMonday, -7);

  const slots1: WeeklySlot[] = [
    {
      id: createId('slot'),
      dayOfWeek: 1, // Thứ 2
      room: 'A204',
      shift: 'morning',
      startPeriod: 1,
      endPeriod: 5,
      startTime: '07:30',
      endTime: '11:00',
      periodCount: 5,
    },
    {
      id: createId('slot'),
      dayOfWeek: 3, // Thứ 4
      room: 'A204',
      shift: 'morning',
      startPeriod: 1,
      endPeriod: 5,
      startTime: '07:30',
      endTime: '11:00',
      periodCount: 5,
    },
  ];

  const slots2: WeeklySlot[] = [
    {
      id: createId('slot'),
      dayOfWeek: 2, // Thứ 3
      room: 'B301',
      shift: 'afternoon',
      startPeriod: 6,
      endPeriod: 10,
      startTime: '13:30',
      endTime: '17:00',
      periodCount: 5,
    },
    {
      id: createId('slot'),
      dayOfWeek: 5, // Thứ 6
      room: 'Lab 2',
      shift: 'afternoon',
      startPeriod: 6,
      endPeriod: 10,
      startTime: '13:30',
      endTime: '17:00',
      periodCount: 5,
    },
  ];

  const slots3: WeeklySlot[] = [
    {
      id: createId('slot'),
      dayOfWeek: 2, // Thứ 3
      room: 'P105',
      shift: 'evening',
      startPeriod: 11,
      endPeriod: 14,
      startTime: '18:00',
      endTime: '21:00',
      periodCount: 4,
    },
    {
      id: createId('slot'),
      dayOfWeek: 4, // Thứ 5
      room: 'P105',
      shift: 'evening',
      startPeriod: 11,
      endPeriod: 14,
      startTime: '18:00',
      endTime: '21:00',
      periodCount: 4,
    },
  ];

  const term1 = inferAcademicTerm(twoWeeksAgoMonday);
  const term2 = inferAcademicTerm(oneWeekAgoMonday);

  const course1: Course = {
    id: 'course_sample_1',
    schoolId: 'school_cd_danang',
    scheduleType: 'fixed',
    name: 'Lập trình Web cơ bản',
    classCode: 'CNTT24A',
    academicYear: term1.academicYear,
    semester: term1.semester,
    startDate: twoWeeksAgoMonday,
    totalPeriods: 45,
    weeklySlots: slots1,
    createdAt: new Date().toISOString(),
  };

  const course2: Course = {
    id: 'course_sample_2',
    schoolId: 'school_cd_daiviet',
    scheduleType: 'visiting',
    name: 'Cơ sở dữ liệu SQL',
    classCode: 'QT23B',
    academicYear: term2.academicYear,
    semester: term2.semester,
    startDate: oneWeekAgoMonday,
    totalPeriods: 35,
    weeklySlots: slots2,
    createdAt: new Date().toISOString(),
  };

  const course3: Course = {
    id: 'course_sample_3',
    schoolId: 'school_tc_yviet',
    scheduleType: 'visiting',
    name: 'Tin học văn phòng nâng cao',
    classCode: 'KTDN25',
    academicYear: term2.academicYear,
    semester: term2.semester,
    startDate: oneWeekAgoMonday,
    totalPeriods: 30,
    weeklySlots: slots3,
    createdAt: new Date().toISOString(),
  };

  let sessions = [
    ...generateSessions(course1, course1.startDate, course1.totalPeriods, course1.weeklySlots),
    ...generateSessions(course2, course2.startDate, course2.totalPeriods, course2.weeklySlots),
    ...generateSessions(course3, course3.startDate, course3.totalPeriods, course3.weeklySlots),
  ];

  sessions = recalculateCourseSessions(course1, sessions, false);
  sessions = recalculateCourseSessions(course2, sessions, false);
  sessions = recalculateCourseSessions(course3, sessions, false);

  const courses = [course1, course2, course3];
  const sortedSessions = sortSessions(sessions);

  return {
    version: 1,
    schools: DEFAULT_SCHOOLS.map((s) => ({ ...s })),
    courses,
    sessions: sortedSessions,
    academicYears: mergeAcademicYears(undefined, courses, sortedSessions),
  };
}

function normalizeAcademicFields(
  rawCourses: Course[],
  rawSessions: TeachingSession[]
): { courses: Course[]; sessions: TeachingSession[] } {
  const courses = rawCourses.map((c) => {
    const inferred = inferAcademicTerm(c.startDate);
    return {
      ...c,
      academicYear: c.academicYear?.trim() || inferred.academicYear,
      semester: c.semester || inferred.semester,
    };
  });
  const courseMap = new Map(courses.map((c) => [c.id, c]));
  const sessions = sortSessions(
    rawSessions.map((s) => {
      const parent = s.courseId ? courseMap.get(s.courseId) : undefined;
      const inferred = inferAcademicTerm(s.date);
      return {
        ...s,
        academicYear: s.academicYear?.trim() || parent?.academicYear || inferred.academicYear,
        semester: s.semester || parent?.semester || inferred.semester,
      };
    })
  );
  return { courses, sessions };
}

export function normalizeAppData(raw: unknown): AppData | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.schools) || !Array.isArray(obj.courses) || !Array.isArray(obj.sessions)) {
    return null;
  }
  const schools =
    obj.schools.length > 0
      ? (obj.schools as School[])
      : DEFAULT_SCHOOLS.map((s) => ({ ...s }));
  const { courses, sessions } = normalizeAcademicFields(
    obj.courses as Course[],
    obj.sessions as TeachingSession[]
  );
  const savedYears = Array.isArray(obj.academicYears)
    ? obj.academicYears.filter((y): y is string => typeof y === 'string')
    : undefined;
  const appLock = normalizeAppLockConfig(obj.appLock);
  const reminder = normalizeReminderSettings(obj.reminder);
  return {
    version: 1,
    schools,
    courses,
    sessions,
    academicYears: mergeAcademicYears(savedYears, courses, sessions),
    ...(appLock ? { appLock } : {}),
    ...(reminder ? { reminder } : {}),
  };
}

export function loadAppData(): AppData {
  try {
    const standaloneLock = loadStandaloneAppLock();
    const standaloneReminder = loadStandaloneReminder();
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const sample = createSampleData();
      if (standaloneLock) {
        sample.appLock = standaloneLock;
      }
      sample.reminder = standaloneReminder;
      saveAppData(sample);
      return sample;
    }
    const parsed = JSON.parse(raw) as unknown;
    const normalized = normalizeAppData(parsed);
    if (!normalized) {
      const sample = createSampleData();
      if (standaloneLock) {
        sample.appLock = standaloneLock;
      }
      sample.reminder = standaloneReminder;
      return sample;
    }
    if (!normalized.appLock && standaloneLock) {
      normalized.appLock = standaloneLock;
    }
    if (!normalized.reminder) {
      normalized.reminder = standaloneReminder;
    }
    return normalized;
  } catch {
    return createSampleData();
  }
}

export function saveAppData(data: AppData): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    if (data.appLock) {
      saveStandaloneAppLock(data.appLock);
    }
    if (data.reminder) {
      saveStandaloneReminder(data.reminder);
    }
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function validateBackupData(raw: unknown): { valid: true; data: AppData } | { valid: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: 'Định dạng file JSON không hợp lệ.' };
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.schools) || !Array.isArray(obj.courses) || !Array.isArray(obj.sessions)) {
    return { valid: false, error: 'File sao lưu thiếu dữ liệu schools, courses hoặc sessions.' };
  }
  if (obj.schools.length === 0) {
    return { valid: false, error: 'Danh sách trường dạy trong file không được để trống.' };
  }
  const normalized = normalizeAppData(obj);
  if (!normalized) {
    return { valid: false, error: 'Không thể chuẩn hóa dữ liệu từ file sao lưu.' };
  }
  return {
    valid: true,
    data: normalized,
  };
}

export function downloadBackupJSON(data: AppData): void {
  const today = getTodayISO();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `LGD_HUNG_backup_${today}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
