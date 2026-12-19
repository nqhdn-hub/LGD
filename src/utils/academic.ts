import type { Course, SemesterType, TeachingSession } from '../types/schedule';
import { getTodayISO, toISODate } from './date.ts';

export interface SemesterOption {
  id: SemesterType;
  label: string;
  shortLabel: string;
  order: number;
}

export const SEMESTER_OPTIONS: SemesterOption[] = [
  { id: 'hk1', label: 'Học kỳ 1', shortLabel: 'HK1', order: 1 },
  { id: 'hk2', label: 'Học kỳ 2', shortLabel: 'HK2', order: 2 },
  { id: 'summer', label: 'Học kỳ Hè', shortLabel: 'HK Hè', order: 3 },
];

export const SEMESTER_MAP: Record<SemesterType, SemesterOption> = {
  hk1: SEMESTER_OPTIONS[0],
  hk2: SEMESTER_OPTIONS[1],
  summer: SEMESTER_OPTIONS[2],
};

export function getSemesterLabel(semester?: SemesterType): string {
  return semester ? SEMESTER_MAP[semester]?.label ?? 'Học kỳ 1' : 'Học kỳ 1';
}

export function getSemesterShortLabel(semester?: SemesterType): string {
  return semester ? SEMESTER_MAP[semester]?.shortLabel ?? 'HK1' : 'HK1';
}

export function normalizeAcademicYear(raw: string): string {
  const trimmed = raw.trim();
  const rangeMatch = /(\d{4})\s*[-–—/_.\s]+\s*(\d{4})/.exec(trimmed);
  if (rangeMatch) {
    return `${rangeMatch[1]}-${rangeMatch[2]}`;
  }
  return trimmed.replace(/\s*[–—/_-]\s*/g, '-').replace(/\s+/g, '');
}

/**
 * Parses either a 4-digit start year (e.g. "2027" -> "2027-2028")
 * or a full range (e.g. "2027-2028" -> "2027-2028").
 * Returns null if the input is invalid.
 */
export function parseAcademicYearInput(raw: string): string | null {
  const clean = normalizeAcademicYear(raw);
  if (/^\d{4}$/.test(clean)) {
    const start = Number(clean);
    if (start < 1990 || start > 2100) return null;
    return `${start}-${start + 1}`;
  }
  const match = /^(\d{4})-(\d{4})$/.exec(clean);
  if (match) {
    const start = Number(match[1]);
    const end = Number(match[2]);
    if (start < 1990 || start > 2100 || end !== start + 1) return null;
    return `${start}-${end}`;
  }
  return null;
}

/**
 * Infers academic year & semester from an ISO date (YYYY-MM-DD):
 * - Months 8..12 or 1 -> Học kỳ 1 (Aug-Dec belongs to Y-(Y+1), Jan belongs to (Y-1)-Y)
 * - Months 2..6       -> Học kỳ 2 ((Y-1)-Y)
 * - Month 7           -> Học kỳ Hè ((Y-1)-Y)
 */
export function inferAcademicTerm(isoDate: string): {
  academicYear: string;
  semester: SemesterType;
} {
  const safe = /^\d{4}-\d{2}-\d{2}$/.test(isoDate) ? isoDate : getTodayISO();
  const year = Number(safe.slice(0, 4));
  const month = Number(safe.slice(5, 7));

  if (month >= 8) {
    return { academicYear: `${year}-${year + 1}`, semester: 'hk1' };
  }
  if (month === 1) {
    return { academicYear: `${year - 1}-${year}`, semester: 'hk1' };
  }
  if (month === 7) {
    return { academicYear: `${year - 1}-${year}`, semester: 'summer' };
  }
  return { academicYear: `${year - 1}-${year}`, semester: 'hk2' };
}

export interface AcademicTermFlag {
  semester: SemesterType;
  academicYear?: string;
  isCurrent?: boolean;
}

/**
 * Determines the current semester:
 * 1. If any term in `terms` has `isCurrent === true`, prioritize that value.
 * 2. Otherwise infer from `today`'s month:
 *    - Months 8..12 or 1 -> 'hk1' (Học kỳ 1)
 *    - Months 2..6       -> 'hk2' (Học kỳ 2)
 *    - Month 7           -> 'summer' (Học kỳ Hè)
 */
export function getCurrentSemester(
  today: Date = new Date(),
  terms?: AcademicTermFlag[]
): SemesterType {
  const flagged = terms?.find((term) => term.isCurrent);
  if (flagged) {
    return flagged.semester;
  }
  const month = today.getMonth() + 1;
  if (month >= 8 || month === 1) {
    return 'hk1';
  }
  if (month >= 2 && month <= 6) {
    return 'hk2';
  }
  return 'summer';
}

export function getCurrentAcademicYear(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  return month >= 8 ? `${year}-${year + 1}` : `${year - 1}-${year}`;
}

export function getCurrentSystemAcademicTerm(
  now: Date = new Date(),
  terms?: AcademicTermFlag[]
): {
  academicYear: string;
  semester: SemesterType;
} {
  const inferred = inferAcademicTerm(toISODate(now));
  const flagged = terms?.find((term) => term.isCurrent);
  return {
    academicYear: flagged?.academicYear?.trim() || inferred.academicYear,
    semester: getCurrentSemester(now, terms),
  };
}

export function getCourseAcademicTerm(course: Pick<Course, 'academicYear' | 'semester' | 'startDate'>): {
  academicYear: string;
  semester: SemesterType;
} {
  const inferred = inferAcademicTerm(course.startDate);
  return {
    academicYear: course.academicYear?.trim() || inferred.academicYear,
    semester: course.semester || inferred.semester,
  };
}

export function getSessionAcademicTerm(
  session: Pick<TeachingSession, 'academicYear' | 'semester' | 'courseId' | 'date'>,
  courseMap?: Map<string, Course>
): {
  academicYear: string;
  semester: SemesterType;
} {
  if (session.academicYear?.trim() && session.semester) {
    return {
      academicYear: session.academicYear.trim(),
      semester: session.semester,
    };
  }
  if (session.courseId && courseMap) {
    const course = courseMap.get(session.courseId);
    if (course) {
      return getCourseAcademicTerm(course);
    }
  }
  const inferred = inferAcademicTerm(session.date);
  return {
    academicYear: session.academicYear?.trim() || inferred.academicYear,
    semester: session.semester || inferred.semester,
  };
}

export function mergeAcademicYears(
  savedYears: string[] | undefined,
  courses: Course[],
  sessions: TeachingSession[],
  _now: Date = new Date()
): string[] {
  const set = new Set<string>();

  if (Array.isArray(savedYears)) {
    for (const y of savedYears) {
      if (typeof y !== 'string') continue;
      const parsed = parseAcademicYearInput(y) || normalizeAcademicYear(y);
      if (parsed) set.add(parsed);
    }
  }

  for (const c of courses) {
    const term = getCourseAcademicTerm(c);
    if (term.academicYear) set.add(term.academicYear);
  }
  for (const s of sessions) {
    if (s.academicYear?.trim()) {
      set.add(s.academicYear.trim());
    } else {
      set.add(inferAcademicTerm(s.date).academicYear);
    }
  }

  return Array.from(set).sort((a, b) => b.localeCompare(a));
}

export function getAvailableAcademicYears(
  courses: Course[],
  sessions: TeachingSession[],
  extraYears: string[] = []
): string[] {
  return mergeAcademicYears(extraYears, courses, sessions);
}

export function getSuggestedAcademicYears(
  existingYears: string[],
  now: Date = new Date()
): string[] {
  const current = getCurrentSystemAcademicTerm(now).academicYear;
  const startYear = Number(current.slice(0, 4)) || now.getFullYear();
  const existing = new Set(existingYears.map(normalizeAcademicYear));

  const candidates: string[] = [current];
  for (let offset = 1; offset <= 4; offset += 1) {
    candidates.push(`${startYear + offset}-${startYear + offset + 1}`);
  }
  for (let offset = -1; offset >= -3; offset -= 1) {
    candidates.push(`${startYear + offset}-${startYear + offset + 1}`);
  }

  return candidates.filter((y) => !existing.has(y)).slice(0, 6);
}

export function formatTermShort(academicYear?: string, semester?: SemesterType): string {
  if (!academicYear && !semester) return '';
  if (academicYear && semester) return `${academicYear} · ${getSemesterShortLabel(semester)}`;
  return academicYear || getSemesterShortLabel(semester);
}

export function findUsageInAcademicYear(
  year: string,
  courses: Course[],
  sessions: TeachingSession[]
): { linkedCourses: Course[]; linkedStandaloneSessions: TeachingSession[] } {
  const cleanYear = parseAcademicYearInput(year) || normalizeAcademicYear(year);
  const linkedCourses = (courses ?? []).filter(
    (c) => getCourseAcademicTerm(c).academicYear === cleanYear
  );
  const courseMap = new Map((courses ?? []).map((c) => [c.id, c]));
  const linkedStandaloneSessions = (sessions ?? []).filter(
    (s) => !s.courseId && getSessionAcademicTerm(s, courseMap).academicYear === cleanYear
  );
  return { linkedCourses, linkedStandaloneSessions };
}

export interface AcademicYearDeleteValidationResult {
  canDelete: boolean;
  year: string;
  linkedCourses: Course[];
  linkedStandaloneSessions: TeachingSession[];
  errorMessage?: string;
}

export function validateDeleteAcademicYear(
  courses: Course[],
  sessions: TeachingSession[],
  year: string
): AcademicYearDeleteValidationResult {
  const cleanYear = parseAcademicYearInput(year) || normalizeAcademicYear(year);
  const { linkedCourses, linkedStandaloneSessions } = findUsageInAcademicYear(
    cleanYear,
    courses,
    sessions
  );
  if (linkedCourses.length > 0) {
    return {
      canDelete: false,
      year: cleanYear,
      linkedCourses,
      linkedStandaloneSessions,
      errorMessage: `Không thể xóa năm học ${cleanYear} vì đang có ${linkedCourses.length} lớp học. Vui lòng xóa các lớp thuộc năm học này trước.`,
    };
  }
  if (linkedStandaloneSessions.length > 0) {
    return {
      canDelete: false,
      year: cleanYear,
      linkedCourses,
      linkedStandaloneSessions,
      errorMessage: `Không thể xóa năm học ${cleanYear} vì đang có ${linkedStandaloneSessions.length} buổi dạy lẻ. Vui lòng xóa các buổi dạy thuộc năm học này trước.`,
    };
  }
  return {
    canDelete: true,
    year: cleanYear,
    linkedCourses: [],
    linkedStandaloneSessions: [],
  };
}
