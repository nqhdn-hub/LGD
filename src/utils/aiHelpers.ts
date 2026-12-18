import type {
  AiAddClassArgs,
  AiAddSessionArgs,
  AiAddSubjectArgs,
  AiCommandRequestContext,
  AiDeleteSessionArgs,
  AiMarkSessionStatusArgs,
  AiParsedAction,
  AiRescheduleSessionArgs,
  AiSessionTargetStatus,
  AiUpdateClassArgs,
  AiUpdateSessionArgs,
  AiUpdateSubjectArgs,
} from '../types/ai';
import type {
  Course,
  ScheduleType,
  School,
  SessionStatus,
  ShiftType,
  Subject,
  TeachingSession,
} from '../types/schedule';
import {
  getCourseAcademicTerm,
  getSessionAcademicTerm,
  inferAcademicTerm,
  parseAcademicYearInput,
  validateDeleteAcademicYear,
} from './academic';
import {
  formatFullDate,
  getCurrentMinutes,
  getDayOfWeek,
  getTodayISO,
  normalizePartialDateToFutureISO,
  parseTargetWeekday,
  resolveWeekdayInNextWeek,
  resolveWeekdayInSameWeek,
} from './date';
export {
  normalizePartialDateToFutureISO,
  parseTargetWeekday,
  resolveWeekdayInNextWeek,
  resolveWeekdayInSameWeek,
};
import {
  formatPeriodLabel,
  getDayLabel,
  getPeriodRangeDetails,
  SHIFT_MAP,
} from './periods';
import {
  isSessionTaught,
  markSessionOffWithReschedule,
  type CustomMakeupOption,
} from './scheduleEngine';
import type { ScheduleConflict } from './conflicts';
import { normalizeSearchText } from './string';
import {
  composeClassCode,
  DEFAULT_SUBJECT_PERIODS,
  formatClassName,
  formatSubjectCode,
  formatSubjectName,
  normalizeSubjectKey,
  suggestSubjectCode,
  validateDeleteSubject,
} from './subjects';

export function normalizeTextKey(val?: string): string {
  return (val ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi');
}

export function normalizeRoomKey(val?: string): string {
  return (val ?? '')
    .trim()
    .replace(/^(phòng|phong|p\.?)\s*/i, '')
    .replace(/\s+/g, '')
    .toLocaleLowerCase('vi');
}

export function normalizeSessionDateISO(rawDate?: string): string {
  const s = (rawDate ?? '').trim();
  if (!s) return '';
  const isoPrefix = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (isoPrefix) {
    const year = Number(isoPrefix[1]);
    const month = Number(isoPrefix[2]);
    const day = Number(isoPrefix[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 1990 && year <= 2100) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const year = Number(dmy[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 1990 && year <= 2100) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  return s;
}

export function normalizeShiftFilter(rawShift?: string): ShiftType | undefined {
  const raw = normalizeSearchText(rawShift ?? '');
  if (!raw) return undefined;
  if (raw === 'morning' || raw === 'sang' || raw === 'buoi sang' || raw.includes('sang')) {
    return 'morning';
  }
  if (raw === 'afternoon' || raw === 'chieu' || raw === 'buoi chieu' || raw.includes('chieu')) {
    return 'afternoon';
  }
  if (raw === 'evening' || raw === 'toi' || raw === 'buoi toi' || raw.includes('toi')) {
    return 'evening';
  }
  return undefined;
}

export function getShiftLabelVi(shift: ShiftType): string {
  if (shift === 'morning') return 'buổi sáng';
  if (shift === 'afternoon') return 'buổi chiều';
  return 'buổi tối';
}

export function getSessionEffectiveShift(
  session: Pick<TeachingSession, 'shift' | 'startPeriod'>
): ShiftType {
  const normalized = normalizeShiftFilter(session.shift as string | undefined);
  if (normalized) return normalized;
  if (typeof session.startPeriod === 'number' && Number.isFinite(session.startPeriod)) {
    if (session.startPeriod <= 5) return 'morning';
    if (session.startPeriod <= 10) return 'afternoon';
    return 'evening';
  }
  return 'morning';
}

export function doesSessionMatchShift(
  session: Pick<TeachingSession, 'shift' | 'startPeriod'>,
  requestedShift: ShiftType
): boolean {
  const sessionShift = normalizeShiftFilter(session.shift as string | undefined);
  const hasStart = typeof session.startPeriod === 'number' && Number.isFinite(session.startPeriod);
  if (requestedShift === 'morning') {
    return sessionShift === 'morning' || (hasStart && session.startPeriod >= 1 && session.startPeriod <= 5);
  }
  if (requestedShift === 'afternoon') {
    return (
      sessionShift === 'afternoon' ||
      (hasStart && session.startPeriod >= 6 && session.startPeriod <= 10)
    );
  }
  return sessionShift === 'evening' || (hasStart && session.startPeriod >= 11);
}

export function formatDateVi(iso?: string): string {
  const normalized = normalizeSessionDateISO(iso);
  if (!normalized || !/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return iso || '—';
  const [y, m, d] = normalized.split('-');
  return `${d}/${m}/${y}`;
}

export function formatStatusLabel(status?: SessionStatus): string {
  if (status === 'completed') return 'Đã dạy';
  if (status === 'off') return 'Báo nghỉ';
  return 'Chưa dạy';
}

export function matchSchoolByName(schools: School[], name?: string): School | undefined {
  if (schools.length === 0) return undefined;
  const clean = normalizeTextKey(name);
  if (!clean) return schools[0];
  return (
    schools.find((s) => normalizeTextKey(s.name) === clean) ||
    schools.find(
      (s) =>
        normalizeTextKey(s.name).includes(clean) ||
        clean.includes(normalizeTextKey(s.name))
    ) ||
    schools[0]
  );
}

export function resolveTargetSchool(
  schools: School[],
  targetId?: string,
  targetName?: string
): School | undefined {
  if (targetId) {
    const byId = schools.find((s) => s.id === targetId);
    if (byId) return byId;
  }
  const clean = normalizeTextKey(targetName);
  const asciiClean = normalizeSearchText(targetName ?? '');
  if (!clean && !asciiClean) return undefined;

  const stripSchoolPrefixVi = (v: string) => v.replace(/^trường\s+/i, '').trim();
  const stripSchoolPrefixAscii = (v: string) => v.replace(/^truong\s+/i, '').trim();

  const cleanNoPrefix = stripSchoolPrefixVi(clean);
  const asciiNoPrefix = stripSchoolPrefixAscii(asciiClean);

  return (
    schools.find((s) => {
      const sClean = normalizeTextKey(s.name);
      const sAscii = normalizeSearchText(s.name);
      const sCleanNoPrefix = stripSchoolPrefixVi(sClean);
      const sAsciiNoPrefix = stripSchoolPrefixAscii(sAscii);
      return (
        (clean && (sClean === clean || sCleanNoPrefix === cleanNoPrefix)) ||
        (asciiClean && (sAscii === asciiClean || sAsciiNoPrefix === asciiNoPrefix))
      );
    }) ||
    schools.find((s) => {
      const sClean = normalizeTextKey(s.name);
      const sAscii = normalizeSearchText(s.name);
      const sCleanNoPrefix = stripSchoolPrefixVi(sClean);
      const sAsciiNoPrefix = stripSchoolPrefixAscii(sAscii);
      return (
        (cleanNoPrefix &&
          (sCleanNoPrefix.includes(cleanNoPrefix) ||
            cleanNoPrefix.includes(sCleanNoPrefix))) ||
        (asciiNoPrefix &&
          (sAsciiNoPrefix.includes(asciiNoPrefix) ||
            asciiNoPrefix.includes(sAsciiNoPrefix)))
      );
    })
  );
}

export function resolveTargetSubject(
  subjects: Subject[],
  targetId?: string,
  targetName?: string,
  fallbackName?: string,
  extraLookup?: {
    subjectId?: string;
    targetSubject?: string;
    subjectName?: string;
    oldCode?: string;
    targetCode?: string;
  }
): Subject | undefined {
  const effectiveId = (targetId ?? '').trim() || (extraLookup?.subjectId ?? '').trim();
  if (effectiveId) {
    const byId = subjects.find((s) => s.id === effectiveId);
    if (byId) return byId;
  }

  const explicitOldCode = formatSubjectCode(extraLookup?.oldCode || extraLookup?.targetCode);
  if (explicitOldCode) {
    const byOldCode = subjects.find((s) => formatSubjectCode(s.code) === explicitOldCode);
    if (byOldCode) return byOldCode;
  }

  const lookupCandidates = Array.from(
    new Set(
      [
        extraLookup?.targetSubject,
        targetName,
        extraLookup?.subjectName,
        fallbackName,
      ]
        .map((v) => (v ?? '').trim())
        .filter(Boolean)
    )
  );
  if (lookupCandidates.length === 0) return undefined;

  const fillerTokens = new Set(['mon', 'hoc', 'cua', 'cho']);
  const toSignificantTokens = (ascii: string): string[] =>
    ascii
      .split(/\s+/)
      .map((t) => t.trim())
      .filter((t) => t.length > 0 && !fillerTokens.has(t));

  for (const lookup of lookupCandidates) {
    const key = normalizeSubjectKey(lookup);
    const asciiKey = normalizeSearchText(lookup);
    const code = formatSubjectCode(lookup);
    const matched =
      subjects.find((s) => key && normalizeSubjectKey(s.name) === key) ||
      subjects.find((s) => code && formatSubjectCode(s.code) === code) ||
      subjects.find((s) => asciiKey && normalizeSearchText(s.name) === asciiKey) ||
      subjects.find((s) => {
        const sKey = normalizeSubjectKey(s.name);
        const sAscii = normalizeSearchText(s.name);
        return Boolean(
          (key && sKey && (sKey.includes(key) || key.includes(sKey))) ||
            (asciiKey && sAscii && (sAscii.includes(asciiKey) || asciiKey.includes(sAscii)))
        );
      }) ||
      subjects.find((s) => {
        const sAscii = normalizeSearchText(s.name);
        if (!sAscii || !asciiKey) return false;
        const qTokens = toSignificantTokens(asciiKey);
        const sTokens = toSignificantTokens(sAscii);
        if (qTokens.length >= 2 && qTokens.every((t) => sTokens.includes(t))) {
          return true;
        }
        return sTokens.length >= 2 && sTokens.every((t) => qTokens.includes(t));
      });
    if (matched) return matched;
  }

  return undefined;
}

export function resolveTargetCourse(
  courses: Course[],
  targetId?: string,
  targetClassCode?: string,
  targetClassName?: string,
  fallbackSubjectName?: string
): Course | undefined {
  if (targetId) {
    const byId = courses.find((c) => c.id === targetId);
    if (byId) return byId;
  }
  const codeKey = normalizeTextKey(targetClassCode);
  const nameKey = normalizeTextKey(targetClassName);
  const subjKey = normalizeSubjectKey(fallbackSubjectName ?? '');

  if (codeKey) {
    const exactCode = courses.find((c) => normalizeTextKey(c.classCode) === codeKey);
    if (exactCode) return exactCode;
  }
  if (nameKey) {
    const exactName = courses.find(
      (c) =>
        normalizeTextKey(c.className) === nameKey ||
        normalizeTextKey(c.classCode) === nameKey
    );
    if (exactName) return exactName;
  }
  const searchKey = codeKey || nameKey;
  if (searchKey) {
    const partial = courses.find(
      (c) =>
        normalizeTextKey(c.classCode).includes(searchKey) ||
        normalizeTextKey(c.className).includes(searchKey) ||
        searchKey.includes(normalizeTextKey(c.classCode)) ||
        (normalizeTextKey(c.className) &&
          searchKey.includes(normalizeTextKey(c.className)))
    );
    if (partial) return partial;
  }
  if (subjKey) {
    return courses.find((c) => normalizeSubjectKey(c.name) === subjKey);
  }
  return undefined;
}

export function resolveTargetSession(
  sessions: TeachingSession[],
  opts: {
    targetId?: string;
    courseName?: string;
    classCode?: string;
    date?: string;
    startPeriod?: number;
    room?: string;
    sourceShift?: ShiftType;
    strictShift?: boolean;
  },
  todayISO: string
): TeachingSession | undefined {
  const normalizedTargetDate = opts.date ? normalizeSessionDateISO(opts.date) : '';
  const shiftOk = (s: TeachingSession): boolean =>
    !opts.strictShift || !opts.sourceShift || doesSessionMatchShift(s, opts.sourceShift);

  if (opts.targetId) {
    const byId = sessions.find((s) => s.id === opts.targetId);
    if (
      byId &&
      (!normalizedTargetDate || normalizeSessionDateISO(byId.date) === normalizedTargetDate) &&
      shiftOk(byId)
    ) {
      return byId;
    }
  }

  const codeKey = normalizeTextKey(opts.classCode);
  const nameKey = normalizeSubjectKey(opts.courseName ?? '');
  const roomKey = normalizeRoomKey(opts.room);

  const isRoomMatch = (sessionRoom?: string): boolean => {
    if (!roomKey) return true;
    const sRoom = normalizeRoomKey(sessionRoom);
    if (!sRoom) return false;
    return sRoom === roomKey || sRoom.includes(roomKey) || roomKey.includes(sRoom);
  };

  const isCodeOrNameMatch = (s: TeachingSession): boolean => {
    if (!codeKey && !nameKey) return true;
    const sCode = normalizeTextKey(s.classCode);
    const sName = normalizeSubjectKey(s.courseName);
    const codeHit = Boolean(
      codeKey && (sCode === codeKey || sCode.includes(codeKey) || codeKey.includes(sCode))
    );
    const nameHit = Boolean(
      nameKey && (sName === nameKey || sName.includes(nameKey) || nameKey.includes(sName))
    );
    return codeHit || nameHit;
  };

  const scoreSession = (s: TeachingSession): number => {
    let score = 0;
    if (normalizedTargetDate && normalizeSessionDateISO(s.date) === normalizedTargetDate) {
      score += 100;
    }
    if (roomKey) {
      const sRoom = normalizeRoomKey(s.room);
      if (sRoom && sRoom === roomKey) score += 90;
      else if (sRoom && (sRoom.includes(roomKey) || roomKey.includes(sRoom))) score += 55;
    }
    if (typeof opts.startPeriod === 'number' && s.startPeriod === opts.startPeriod) {
      score += 40;
    }
    if (opts.sourceShift && doesSessionMatchShift(s, opts.sourceShift)) {
      score += 45;
    }
    if (codeKey) {
      const sCode = normalizeTextKey(s.classCode);
      if (sCode === codeKey) score += 80;
      else if (sCode.includes(codeKey) || codeKey.includes(sCode)) score += 50;
    }
    if (nameKey) {
      const sName = normalizeSubjectKey(s.courseName);
      if (sName === nameKey) score += 60;
      else if (sName.includes(nameKey) || nameKey.includes(sName)) score += 35;
    }
    return score;
  };

  // Tier 1: Exact match across all provided filters (date, period, room, code/name, optional strictShift)
  let candidates = sessions.filter((s) => {
    if (normalizedTargetDate && normalizeSessionDateISO(s.date) !== normalizedTargetDate) {
      return false;
    }
    if (!shiftOk(s)) return false;
    if (typeof opts.startPeriod === 'number' && s.startPeriod !== opts.startPeriod) {
      return false;
    }
    if (roomKey && !isRoomMatch(s.room)) return false;
    return isCodeOrNameMatch(s);
  });

  // Tier 2: Date matched, relax startPeriod (or generic courseName like "dạy bù" when room matched)
  if (candidates.length === 0 && normalizedTargetDate) {
    if (roomKey) {
      candidates = sessions.filter(
        (s) =>
          normalizeSessionDateISO(s.date) === normalizedTargetDate &&
          shiftOk(s) &&
          isRoomMatch(s.room)
      );
    } else if (codeKey || nameKey) {
      candidates = sessions.filter(
        (s) =>
          normalizeSessionDateISO(s.date) === normalizedTargetDate &&
          shiftOk(s) &&
          isCodeOrNameMatch(s)
      );
    }
    if (candidates.length === 0 && !roomKey) {
      candidates = sessions.filter(
        (s) => normalizeSessionDateISO(s.date) === normalizedTargetDate && shiftOk(s)
      );
    }
  }

  // Tier 3: Match without strict date constraint only when no explicit date was specified
  if (candidates.length === 0 && !normalizedTargetDate && (codeKey || nameKey || roomKey)) {
    candidates = sessions.filter((s) => {
      if (!shiftOk(s)) return false;
      if (roomKey && !isRoomMatch(s.room)) return false;
      return isCodeOrNameMatch(s);
    });
  }

  if (candidates.length === 0) return undefined;

  return [...candidates].sort((a, b) => {
    const scoreDiff = scoreSession(b) - scoreSession(a);
    if (scoreDiff !== 0) return scoreDiff;
    const aUpcoming = a.date >= todayISO ? 0 : 1;
    const bUpcoming = b.date >= todayISO ? 0 : 1;
    if (aUpcoming !== bUpcoming) return aUpcoming - bUpcoming;
    return a.date.localeCompare(b.date) || a.startPeriod - b.startPeriod;
  })[0];
}

export function matchSubjectForClass(
  subjects: Subject[],
  subjectName: string,
  subjectCode?: string
): Subject | undefined {
  const key = normalizeSubjectKey(subjectName);
  const code = formatSubjectCode(subjectCode);
  return (
    subjects.find((s) => key && normalizeSubjectKey(s.name) === key) ||
    subjects.find((s) => code && formatSubjectCode(s.code) === code) ||
    subjects.find((s) => {
      const sKey = normalizeSubjectKey(s.name);
      return Boolean(key && sKey && (sKey.includes(key) || key.includes(sKey)));
    })
  );
}

export function resolveDefaultPeriodBounds(
  shift?: ShiftType,
  startPeriod?: number,
  endPeriod?: number
) {
  if (typeof startPeriod === 'number' && Number.isFinite(startPeriod)) {
    const safeStart = Math.max(1, Math.min(14, Math.round(startPeriod)));
    const safeEnd =
      typeof endPeriod === 'number' && Number.isFinite(endPeriod)
        ? Math.max(safeStart, Math.min(14, Math.round(endPeriod)))
        : Math.min(14, safeStart + 2);
    return getPeriodRangeDetails(safeStart, safeEnd);
  }
  const shiftCfg = SHIFT_MAP[shift ?? 'morning'];
  return getPeriodRangeDetails(shiftCfg.startPeriod, shiftCfg.endPeriod);
}

export function buildCompactSessionsContext(
  sessions: TeachingSession[],
  todayISO: string
): AiCommandRequestContext['sessions'] {
  if (sessions.length === 0) return [];
  const upcoming = sessions
    .filter((s) => s.date >= todayISO)
    .sort((a, b) => a.date.localeCompare(b.date) || a.startPeriod - b.startPeriod)
    .slice(0, 35);
  const past = sessions
    .filter((s) => s.date < todayISO)
    .sort((a, b) => b.date.localeCompare(a.date) || b.startPeriod - a.startPeriod)
    .slice(0, 20);
  const combined = [...upcoming, ...past].sort(
    (a, b) => a.date.localeCompare(b.date) || a.startPeriod - b.startPeriod
  );
  return combined.map((s) => ({
    id: s.id,
    courseId: s.courseId,
    courseName: s.courseName,
    classCode: s.classCode,
    date: s.date,
    startPeriod: s.startPeriod,
    endPeriod: s.endPeriod,
    room: s.room,
    status: s.status,
  }));
}

export function computeAddSubjectDraft(args: AiAddSubjectArgs): {
  name: string;
  code: string;
  periods: string;
} {
  const resolvedName = formatSubjectName(args.name);
  const rawCode = args.code || args.subjectCode || args.maMon || '';
  const resolvedCode =
    formatSubjectCode(rawCode).trim().toUpperCase() || suggestSubjectCode(resolvedName);
  const resolvedPeriods =
    args.totalPeriods ?? args.defaultPeriods ?? DEFAULT_SUBJECT_PERIODS;
  return {
    name: resolvedName,
    code: resolvedCode,
    periods: String(resolvedPeriods || DEFAULT_SUBJECT_PERIODS),
  };
}

export function computeUpdateSubjectDraft(
  payload: AiUpdateSubjectArgs,
  subjects: Subject[]
): {
  target: Subject | undefined;
  name: string;
  code: string;
  periods: string;
} {
  const target = resolveTargetSubject(
    subjects,
    payload.targetId,
    payload.targetName,
    payload.name,
    {
      subjectId: payload.subjectId,
      targetSubject: payload.targetSubject,
      subjectName: payload.subjectName,
      oldCode: payload.oldCode,
      targetCode: payload.targetCode,
    }
  );
  const cleanNonEmpty = (val: unknown): string | undefined =>
    typeof val === 'string' && val.trim() ? val.trim() : undefined;

  const aiNewCodeRaw =
    cleanNonEmpty(payload.newCode) ?? cleanNonEmpty(payload.newSubjectCode);
  const aiCodeRaw =
    aiNewCodeRaw ??
    cleanNonEmpty(payload.code) ??
    cleanNonEmpty(payload.subjectCode) ??
    cleanNonEmpty(payload.maMon);
  const initialCode = formatSubjectCode((aiCodeRaw ?? target?.code ?? '').toString())
    .trim()
    .toUpperCase();

  const rawAiName = cleanNonEmpty(payload.name) ? formatSubjectName(payload.name) : '';
  const targetCodeNorm = formatSubjectCode(target?.code);
  const oldCodeNorm = formatSubjectCode(payload.oldCode ?? payload.targetCode);
  const rawAiNameAsCode = formatSubjectCode(rawAiName);
  const isRawAiNameActuallyCode =
    Boolean(rawAiNameAsCode) &&
    ((Boolean(targetCodeNorm) &&
      rawAiNameAsCode === targetCodeNorm &&
      formatSubjectCode(target?.name) !== targetCodeNorm) ||
      (Boolean(oldCodeNorm) &&
        rawAiNameAsCode === oldCodeNorm &&
        formatSubjectCode(target?.name) !== oldCodeNorm) ||
      (Boolean(initialCode) &&
        rawAiNameAsCode === initialCode &&
        formatSubjectCode(target?.name) !== initialCode));
  const aiName = isRawAiNameActuallyCode ? '' : rawAiName;

  const rawAiPeriods = payload.totalPeriods ?? payload.defaultPeriods;
  const validAiPeriods =
    typeof rawAiPeriods === 'number' &&
    Number.isFinite(rawAiPeriods) &&
    rawAiPeriods > 0
      ? Math.round(rawAiPeriods)
      : undefined;

  return {
    target,
    name: aiName || target?.name || formatSubjectName(payload.targetName ?? ''),
    code: initialCode,
    periods: String(validAiPeriods ?? target?.defaultPeriods ?? DEFAULT_SUBJECT_PERIODS),
  };
}

export function computeAddClassPreview(
  args: AiAddClassArgs,
  deps: {
    subjects: Subject[];
    schools: School[];
    selectedSchoolId: string;
    availableAcademicYears: string[];
    todayISO?: string;
  }
) {
  const matchedSubject = matchSubjectForClass(
    deps.subjects,
    args.subjectName,
    args.subjectCode
  );
  const resolvedSubjName = matchedSubject?.name ?? formatSubjectName(args.subjectName);
  const resolvedSubjCode =
    matchedSubject?.code ?? formatSubjectCode(args.subjectCode);
  const resolvedClassName = formatClassName(args.className);
  const composedCode = composeClassCode(resolvedClassName, resolvedSubjCode);
  const totalPeriods =
    args.totalPeriods && args.totalPeriods > 0
      ? args.totalPeriods
      : matchedSubject?.defaultPeriods ?? DEFAULT_SUBJECT_PERIODS;
  const today = deps.todayISO || getTodayISO();
  const startDate =
    normalizePartialDateToFutureISO(args.startDate, today) || today;
  const term = inferAcademicTerm(startDate);
  const academicYear = deps.availableAcademicYears.includes(term.academicYear)
    ? term.academicYear
    : deps.availableAcademicYears[0] || term.academicYear;

  const defaultPeriodDetails = resolveDefaultPeriodBounds(
    args.shift,
    args.startPeriod,
    args.endPeriod
  );
  const defaultRoom = args.room?.trim() || '';

  type PreviewSlot = {
    dayOfWeek: number;
    periodDetails: ReturnType<typeof resolveDefaultPeriodBounds>;
    room: string;
  };

  const slotMap = new Map<string, PreviewSlot>();
  const addPreviewSlot = (
    dow: number,
    shift?: ShiftType,
    startPeriod?: number,
    endPeriod?: number,
    room?: string
  ) => {
    if (!Number.isInteger(dow) || dow < 0 || dow > 6) return;
    const periodDetails =
      shift !== undefined || startPeriod !== undefined || endPeriod !== undefined
        ? resolveDefaultPeriodBounds(
            shift ?? args.shift,
            startPeriod ?? args.startPeriod,
            endPeriod ?? args.endPeriod
          )
        : defaultPeriodDetails;
    const resolvedRoom = room?.trim() ?? defaultRoom;
    const key = `${dow}|${periodDetails.shift}|${periodDetails.startPeriod}|${periodDetails.endPeriod}|${resolvedRoom}`;
    if (!slotMap.has(key)) {
      slotMap.set(key, {
        dayOfWeek: dow,
        periodDetails,
        room: resolvedRoom,
      });
    }
  };

  if (Array.isArray(args.schedules)) {
    for (const s of args.schedules) {
      if (s && typeof s.dayOfWeek === 'number') {
        addPreviewSlot(s.dayOfWeek, s.shift, s.startPeriod, s.endPeriod, s.room);
      }
    }
  }

  const coveredDays = new Set(Array.from(slotMap.values()).map((s) => s.dayOfWeek));
  if (Array.isArray(args.weekdays)) {
    for (const dow of args.weekdays) {
      if (typeof dow === 'number' && !coveredDays.has(dow)) {
        addPreviewSlot(dow);
        coveredDays.add(dow);
      }
    }
  }

  if (typeof args.dayOfWeek === 'number' && !coveredDays.has(args.dayOfWeek)) {
    addPreviewSlot(args.dayOfWeek);
    coveredDays.add(args.dayOfWeek);
  }

  if (slotMap.size === 0) {
    addPreviewSlot(getDayOfWeek(startDate));
  }

  const weekdaySortRank = (d: number) => (d === 0 ? 7 : d);
  const scheduleSlots = Array.from(slotMap.values()).sort(
    (a, b) =>
      weekdaySortRank(a.dayOfWeek) - weekdaySortRank(b.dayOfWeek) ||
      a.periodDetails.startPeriod - b.periodDetails.startPeriod
  );

  const primarySlot = scheduleSlots[0];
  const weekdays = Array.from(new Set(scheduleSlots.map((s) => s.dayOfWeek)));

  const allSameTimingAndRoom = scheduleSlots.every(
    (s) =>
      s.periodDetails.shift === primarySlot.periodDetails.shift &&
      s.periodDetails.startPeriod === primarySlot.periodDetails.startPeriod &&
      s.periodDetails.endPeriod === primarySlot.periodDetails.endPeriod &&
      s.room === primarySlot.room
  );

  const weeklyScheduleSummary = allSameTimingAndRoom
    ? `${scheduleSlots.map((s) => getDayLabel(s.dayOfWeek)).join(', ')} · ${
        SHIFT_MAP[primarySlot.periodDetails.shift].label
      } · ${formatPeriodLabel(
        primarySlot.periodDetails.startPeriod,
        primarySlot.periodDetails.endPeriod
      )}${primarySlot.room ? ` · P.${primarySlot.room}` : ''}`
    : scheduleSlots
        .map(
          (s) =>
            `${getDayLabel(s.dayOfWeek)} (${SHIFT_MAP[s.periodDetails.shift].label} · ${formatPeriodLabel(
              s.periodDetails.startPeriod,
              s.periodDetails.endPeriod
            )}${s.room ? ` · P.${s.room}` : ''})`
        )
        .join('; ');

  const scheduleType: ScheduleType = args.scheduleType ?? 'fixed';
  const school =
    deps.schools.find((s) => s.id === deps.selectedSchoolId) ?? deps.schools[0];

  return {
    matchedSubject,
    resolvedSubjName,
    resolvedSubjCode,
    resolvedClassName,
    composedCode,
    totalPeriods,
    startDate,
    academicYear,
    semester: term.semester,
    dayOfWeek: primarySlot.dayOfWeek,
    weekdays,
    scheduleSlots,
    weeklyScheduleSummary,
    periodDetails: primarySlot.periodDetails,
    scheduleType,
    room: primarySlot.room,
    school,
  };
}

export function computeUpdateClassPreview(
  args: AiUpdateClassArgs,
  deps: {
    courses: Course[];
    subjects: Subject[];
    schools: School[];
  }
) {
  const target = resolveTargetCourse(
    deps.courses,
    args.targetId,
    args.targetClassCode,
    args.targetClassName,
    args.subjectName
  );
  if (!target) {
    return { target: undefined, args };
  }

  const oldSubject = deps.subjects.find((s) => s.id === target.subjectId);
  const newSubject = args.subjectName
    ? matchSubjectForClass(deps.subjects, args.subjectName, args.subjectCode)
    : oldSubject;

  const nextSubjectName =
    newSubject?.name ??
    (args.subjectName ? formatSubjectName(args.subjectName) : target.name);
  const nextSubjectCode =
    newSubject?.code ??
    (args.subjectCode !== undefined
      ? formatSubjectCode(args.subjectCode)
      : oldSubject?.code);

  const nextClassName = args.className
    ? formatClassName(args.className)
    : target.className || target.classCode;
  const nextClassCode =
    composeClassCode(nextClassName, nextSubjectCode) || nextClassName || target.classCode;

  const oldSchool = deps.schools.find((s) => s.id === target.schoolId);
  const nextSchool = args.schoolName
    ? resolveTargetSchool(deps.schools, undefined, args.schoolName) ?? oldSchool
    : oldSchool;

  const nextTotalPeriods =
    typeof args.totalPeriods === 'number' && args.totalPeriods > 0
      ? Math.round(args.totalPeriods)
      : target.totalPeriods;

  const nextScheduleType: ScheduleType = args.scheduleType ?? target.scheduleType;

  const baseSlot = target.weeklySlots[0];
  const hasScheduleChange =
    args.room !== undefined ||
    args.dayOfWeek !== undefined ||
    args.shift !== undefined ||
    args.startPeriod !== undefined ||
    args.endPeriod !== undefined;

  const nextDayOfWeek =
    typeof args.dayOfWeek === 'number'
      ? args.dayOfWeek
      : baseSlot?.dayOfWeek ?? getDayOfWeek(target.startDate);
  const nextRoom =
    args.room !== undefined ? args.room.trim() : baseSlot?.room ?? '';
  const nextPeriodDetails = resolveDefaultPeriodBounds(
    args.shift ?? baseSlot?.shift,
    args.startPeriod ?? baseSlot?.startPeriod,
    args.endPeriod ?? baseSlot?.endPeriod
  );

  return {
    target,
    args,
    oldSubject,
    newSubject,
    oldSchool,
    nextSchool,
    nextSubjectName,
    nextSubjectCode,
    nextClassName,
    nextClassCode,
    nextTotalPeriods,
    nextScheduleType,
    hasScheduleChange,
    baseSlot,
    nextDayOfWeek,
    nextRoom,
    nextPeriodDetails,
  };
}

export function computeAddSessionPreview(
  args: AiAddSessionArgs,
  deps: {
    schools: School[];
    selectedSchoolId: string;
    availableAcademicYears: string[];
    todayISO?: string;
  }
) {
  const date = args.date || deps.todayISO || getTodayISO();
  const term = inferAcademicTerm(date);
  const academicYear = deps.availableAcademicYears.includes(term.academicYear)
    ? term.academicYear
    : deps.availableAcademicYears[0] || term.academicYear;
  const periodDetails = resolveDefaultPeriodBounds(
    args.shift ?? 'afternoon',
    args.startPeriod,
    args.endPeriod
  );
  const school =
    deps.schools.find((s) => s.id === deps.selectedSchoolId) ?? deps.schools[0];
  const courseName = formatSubjectName(args.courseName);
  const classCode = (args.classCode || courseName).trim().toUpperCase();

  return {
    courseName,
    classCode,
    date,
    academicYear,
    semester: term.semester,
    scheduleType: (args.scheduleType ?? 'visiting') as ScheduleType,
    periodDetails,
    room: args.room?.trim() || '',
    note: args.note?.trim() || undefined,
    status: (args.status ?? 'scheduled') as SessionStatus,
    school,
  };
}

export function computeUpdateSessionPreview(
  args: AiUpdateSessionArgs,
  sessions: TeachingSession[],
  todayISO: string
) {
  const target = resolveTargetSession(
    sessions,
    {
      targetId: args.targetId,
      courseName: args.courseName,
      classCode: args.classCode,
      date: args.matchDate,
    },
    todayISO
  );
  if (!target) {
    return { target: undefined, args };
  }

  const nextDate = args.date || target.date;
  const nextRoom = args.room !== undefined ? args.room.trim() : target.room;
  const nextNote = args.note !== undefined ? args.note.trim() : target.note ?? '';
  const nextStatus: SessionStatus = args.status ?? target.status;

  const hasPeriodChange =
    args.shift !== undefined ||
    args.startPeriod !== undefined ||
    args.endPeriod !== undefined;
  const nextPeriodDetails = hasPeriodChange
    ? resolveDefaultPeriodBounds(
        args.shift ?? target.shift,
        args.startPeriod ?? target.startPeriod,
        args.endPeriod ?? target.endPeriod
      )
    : {
        shift: target.shift,
        startPeriod: target.startPeriod,
        endPeriod: target.endPeriod,
        startTime: target.startTime,
        endTime: target.endTime,
        periodCount: target.periodCount,
      };

  return {
    target,
    args,
    nextDate,
    nextRoom,
    nextNote,
    nextStatus,
    nextPeriodDetails,
  };
}

export interface MarkSessionStatusPreview {
  target: TeachingSession | undefined;
  args: AiMarkSessionStatusArgs;
  targetStatus: AiSessionTargetStatus;
  nextSessionStatus: SessionStatus;
  beforeLabel: string;
  afterLabel: string;
  isAlreadyTargetStatus: boolean;
}

export function formatTargetStatusLabel(status: AiSessionTargetStatus): string {
  if (status === 'taught') return 'Đã dạy';
  if (status === 'off') return 'Nghỉ dạy';
  return 'Chưa dạy';
}

export function computeMarkSessionStatusPreview(
  args: AiMarkSessionStatusArgs,
  sessions: TeachingSession[],
  todayISO: string
): MarkSessionStatusPreview {
  const targetDate = normalizeSessionDateISO(args.date || args.matchDate) || undefined;
  const activePool = sessions.filter((s) => s.status !== 'off');
  const lookupOpts = {
    targetId: args.targetId,
    courseName: args.courseName,
    classCode: args.classCode,
    date: targetDate,
    room: args.room,
    sourceShift: args.shift,
    strictShift: Boolean(args.shift),
  };

  const target =
    resolveTargetSession(activePool, lookupOpts, todayISO) ??
    resolveTargetSession(sessions, lookupOpts, todayISO);

  const nextSessionStatus: SessionStatus =
    args.status === 'taught'
      ? 'completed'
      : args.status === 'off'
      ? 'off'
      : 'scheduled';

  const beforeLabel = target ? formatStatusLabel(target.status) : '—';
  const afterLabel = formatTargetStatusLabel(args.status);

  const isAlreadyTargetStatus = Boolean(
    target &&
      ((args.status === 'taught' && target.status === 'completed') ||
        (args.status === 'off' && target.status === 'off') ||
        (args.status === 'untaught' &&
          target.status === 'scheduled' &&
          (Boolean(target.manualUntaught) || target.date >= todayISO)))
  );

  return {
    target,
    args,
    targetStatus: args.status,
    nextSessionStatus,
    beforeLabel,
    afterLabel,
    isAlreadyTargetStatus,
  };
}

export interface RescheduleSessionPreview {
  target: TeachingSession | undefined;
  course?: Course;
  args: AiRescheduleSessionArgs;
  markOff: boolean;
  isAutoMakeup: boolean;
  customMakeup?: CustomMakeupOption;
  resultingSession?: TeachingSession;
  conflicts: ScheduleConflict[];
  alreadyOff: boolean;
  isNoOp?: boolean;
  error?: string;
}

export function computeRescheduleSessionPreview(
  args: AiRescheduleSessionArgs,
  courses: Course[],
  sessions: TeachingSession[],
  todayISO: string
): RescheduleSessionPreview {
  const activeFirst = sessions.filter((s) => s.status !== 'off');
  const lookupPool = activeFirst.length > 0 ? activeFirst : sessions;
  const lookupOpts = {
    targetId: args.targetId,
    courseName: args.courseName,
    classCode: args.classCode,
    date: args.matchDate,
    sourceShift: args.sourceShift,
    strictShift: Boolean(args.sourceShift),
  };
  const target =
    resolveTargetSession(lookupPool, lookupOpts, todayISO) ??
    resolveTargetSession(sessions, lookupOpts, todayISO);

  if (!target) {
    return {
      target: undefined,
      args,
      markOff: Boolean(args.markOff),
      isAutoMakeup: !args.newDate && !args.newRoom && !args.shift && args.startPeriod === undefined,
      conflicts: [],
      alreadyOff: false,
    };
  }

  const course = target.courseId
    ? courses.find((c) => c.id === target.courseId)
    : undefined;
  const markOff = Boolean(args.markOff);

  const explicitTargetDow = parseTargetWeekday(
    args.targetWeekday ?? args.targetWeekdayText
  );
  let effectiveNewDate = args.newDate;
  if (explicitTargetDow !== undefined) {
    if (args.relativeWeek === 'next') {
      const nextWeekResolved = resolveWeekdayInNextWeek(target.date, explicitTargetDow);
      if (nextWeekResolved) {
        effectiveNewDate = nextWeekResolved;
      }
    } else if (
      args.relativeWeek === 'same' ||
      args.sameWeek === true ||
      (!args.newDate && args.sameWeek !== false)
    ) {
      const sameWeekResolvedDate = resolveWeekdayInSameWeek(
        target.date,
        explicitTargetDow
      );
      if (
        sameWeekResolvedDate &&
        (!args.newDate || args.newDate === target.date || args.sameWeek === true)
      ) {
        effectiveNewDate = sameWeekResolvedDate;
      }
    }
  }
  const resolvedArgs: AiRescheduleSessionArgs =
    effectiveNewDate && effectiveNewDate !== args.newDate
      ? { ...args, newDate: effectiveNewDate }
      : args;

  if (markOff) {
    const hasCustomMakeupOverrides = Boolean(
      resolvedArgs.newDate ||
        resolvedArgs.newRoom ||
        resolvedArgs.shift !== undefined ||
        resolvedArgs.startPeriod !== undefined ||
        resolvedArgs.endPeriod !== undefined
    );

    const periodBounds =
      resolvedArgs.shift !== undefined ||
      resolvedArgs.startPeriod !== undefined ||
      resolvedArgs.endPeriod !== undefined
        ? resolveDefaultPeriodBounds(
            resolvedArgs.shift ?? target.shift,
            resolvedArgs.startPeriod ?? target.startPeriod,
            resolvedArgs.endPeriod ?? target.endPeriod
          )
        : {
            shift: target.shift,
            startPeriod: target.startPeriod,
            endPeriod: target.endPeriod,
            startTime: target.startTime,
            endTime: target.endTime,
            periodCount: target.periodCount,
          };

    // Simulate auto first if newDate wasn't explicitly set so custom room/periods can attach to projected auto date
    const autoSim = markSessionOffWithReschedule({
      courses,
      sessions,
      sessionId: target.id,
      mode: 'off_and_makeup',
      checkConflicts: false,
    });

    const customMakeup: CustomMakeupOption | undefined = hasCustomMakeupOverrides
      ? {
          date: resolvedArgs.newDate || autoSim.resultingSession?.date || target.date,
          room:
            resolvedArgs.newRoom !== undefined
              ? resolvedArgs.newRoom.trim()
              : autoSim.resultingSession?.room ?? target.room,
          shift: periodBounds.shift,
          startPeriod: periodBounds.startPeriod,
          endPeriod: periodBounds.endPeriod,
          periodCount: periodBounds.periodCount,
          startTime: periodBounds.startTime,
          endTime: periodBounds.endTime,
        }
      : undefined;

    const sim = markSessionOffWithReschedule({
      courses,
      sessions,
      sessionId: target.id,
      mode: 'off_and_makeup',
      customMakeup,
      checkConflicts: true,
    });

    return {
      target,
      course,
      args: resolvedArgs,
      markOff: true,
      isAutoMakeup: !customMakeup,
      customMakeup,
      resultingSession: sim.resultingSession,
      conflicts: sim.conflicts,
      alreadyOff: target.status === 'off',
      isNoOp: false,
      error: sim.error,
    };
  }

  const moveRoom =
    resolvedArgs.newRoom !== undefined
      ? resolvedArgs.newRoom.trim()
      : resolvedArgs.room !== undefined
      ? resolvedArgs.room.trim()
      : undefined;

  const sim = markSessionOffWithReschedule({
    courses,
    sessions,
    sessionId: target.id,
    mode: 'move',
    moveTo: {
      date: resolvedArgs.newDate || target.date,
      room: moveRoom,
      shift: resolvedArgs.shift,
      startPeriod: resolvedArgs.startPeriod,
      endPeriod: resolvedArgs.endPeriod,
      note: resolvedArgs.note,
    },
    checkConflicts: true,
  });

  const dest = sim.resultingSession;
  const isNoOp = Boolean(
    dest &&
      dest.date === target.date &&
      dest.shift === target.shift &&
      dest.startPeriod === target.startPeriod &&
      dest.endPeriod === target.endPeriod &&
      (dest.room ?? '').trim() === (target.room ?? '').trim()
  );

  return {
    target,
    course,
    args: resolvedArgs,
    markOff: false,
    isAutoMakeup: false,
    resultingSession: sim.resultingSession,
    conflicts: isNoOp ? [] : sim.conflicts,
    alreadyOff: false,
    isNoOp,
    error: isNoOp
      ? `Ngày dời lịch mới trùng với ngày cũ (${formatFullDate(target.date)}) và không có thay đổi tiết học hoặc phòng học. Vui lòng nêu rõ ngày hoặc thứ đích cần chuyển sang.`
      : sim.error,
  };
}

export function computeDeleteSessionPreview(
  args: AiDeleteSessionArgs,
  sessions: TeachingSession[],
  todayISO: string
) {
  const target = resolveTargetSession(
    sessions,
    {
      targetId: args.targetId,
      courseName: args.courseName,
      classCode: args.classCode,
      date: args.date,
      startPeriod: args.startPeriod,
      room: args.room,
    },
    todayISO
  );
  return { target, args };
}

export interface FindSessionsByDateAndShiftResult {
  targetDate: string;
  requestedShift?: ShiftType;
  daySessions: TeachingSession[];
  matchedSessions: TeachingSession[];
  otherSessions: TeachingSession[];
}

export function findSessionsByDateAndShift(
  sessions: TeachingSession[],
  targetDate: string,
  shiftOrPart?: string
): FindSessionsByDateAndShiftResult {
  const normalizedTarget = normalizeSessionDateISO(targetDate);
  const requestedShift = normalizeShiftFilter(shiftOrPart);

  const daySessions = (sessions ?? [])
    .filter(
      (s) =>
        s.status !== 'off' &&
        Boolean(normalizedTarget) &&
        normalizeSessionDateISO(s.date) === normalizedTarget
    )
    .sort((a, b) => a.startPeriod - b.startPeriod);

  if (!requestedShift) {
    return {
      targetDate: normalizedTarget,
      requestedShift: undefined,
      daySessions,
      matchedSessions: daySessions,
      otherSessions: [],
    };
  }

  const matchedSessions = daySessions.filter((s) =>
    doesSessionMatchShift(s, requestedShift)
  );
  const otherSessions = daySessions.filter(
    (s) => !doesSessionMatchShift(s, requestedShift)
  );

  return {
    targetDate: normalizedTarget,
    requestedShift,
    daySessions,
    matchedSessions,
    otherSessions,
  };
}

function formatSessionReplyLine(ses: TeachingSession, courses: Course[]): string {
  const linkedCourse = ses.courseId
    ? courses.find((c) => c.id === ses.courseId)
    : undefined;
  const name = linkedCourse?.name || ses.courseName;
  const classCode = linkedCourse?.classCode || ses.classCode;
  const roomStr = ses.room
    ? /^(phòng|p\.?\s*\d|lab)/i.test(ses.room)
      ? ses.room
      : `Phòng ${ses.room}`
    : 'Chưa có phòng';
  return `• ${name}${classCode ? ` (${classCode})` : ''} — Tiết ${ses.startPeriod}–${ses.endPeriod} (${ses.startTime}–${ses.endTime}) · ${roomStr}`;
}

export function buildScheduleDateNavigationReply(
  targetDate: string,
  sessions: TeachingSession[],
  courses: Course[],
  shiftOrPart?: string
): string {
  const lookup = findSessionsByDateAndShift(sessions, targetDate, shiftOrPart);
  const formattedDate = formatDateVi(lookup.targetDate || targetDate);

  if (lookup.daySessions.length === 0) {
    return lookup.requestedShift
      ? `Ngày ${formattedDate} không có lịch dạy nào. Đã chuyển Tab 1 sang tuần chứa ngày ${formattedDate}.`
      : `Ngày ${formattedDate} hiện chưa có lịch dạy nào. Đã chuyển Tab 1 sang tuần chứa ngày ${formattedDate}.`;
  }

  if (lookup.requestedShift && lookup.matchedSessions.length === 0) {
    const requestedLabel = getShiftLabelVi(lookup.requestedShift);
    const capitalizedShift =
      requestedLabel.charAt(0).toUpperCase() + requestedLabel.slice(1);
    const otherShiftLabels = Array.from(
      new Set(
        lookup.otherSessions.map((s) => getShiftLabelVi(getSessionEffectiveShift(s)))
      )
    );
    const otherShiftText =
      otherShiftLabels.length > 0 ? otherShiftLabels.join(', ') : 'buổi khác';

    return [
      `${capitalizedShift} ngày ${formattedDate} không có lịch dạy (ngày này có ${lookup.daySessions.length} buổi dạy khác vào ${otherShiftText}).`,
      ...lookup.otherSessions.map((ses) => formatSessionReplyLine(ses, courses)),
      '',
      `Đã mở lịch dạy tuần chứa ngày ${formattedDate}.`,
    ].join('\n');
  }

  const header = lookup.requestedShift
    ? `Lịch dạy ${getShiftLabelVi(lookup.requestedShift)} ngày ${formattedDate} (${lookup.matchedSessions.length} buổi):`
    : `Lịch dạy ngày ${formattedDate} (${lookup.matchedSessions.length} buổi):`;

  return [
    header,
    ...lookup.matchedSessions.map((ses) => formatSessionReplyLine(ses, courses)),
    '',
    `Đã mở lịch dạy tuần chứa ngày ${formattedDate}.`,
  ].join('\n');
}

export interface SchoolTaughtClassItem {
  key: string;
  classCode: string;
  className: string;
  subjectName: string;
  taughtPeriods: number;
  totalPeriods: number;
  taughtSessionCount: number;
  academicYear?: string;
  isStandalone: boolean;
}

export interface SchoolTaughtStatsResult {
  school: School | undefined;
  items: SchoolTaughtClassItem[];
  totalClasses: number;
  totalTaughtPeriods: number;
  totalTaughtSessions: number;
  replyText: string;
}

export function buildSchoolTaughtStatsReply(params: {
  schools: School[];
  courses: Course[];
  sessions: TeachingSession[];
  subjects?: Subject[];
  schoolId?: string;
  schoolName?: string;
  schoolYear?: string;
  todayISO?: string;
  nowMinutes?: number;
}): SchoolTaughtStatsResult {
  const targetSchool = resolveTargetSchool(
    params.schools,
    params.schoolId,
    params.schoolName
  );
  if (!targetSchool) {
    return {
      school: undefined,
      items: [],
      totalClasses: 0,
      totalTaughtPeriods: 0,
      totalTaughtSessions: 0,
      replyText: params.schoolName
        ? `Không tìm thấy trường "${params.schoolName}" trong danh sách trường dạy.`
        : 'Không xác định được trường cần thống kê.',
    };
  }

  const todayISO = params.todayISO ?? getTodayISO();
  const nowMinutes = params.nowMinutes ?? getCurrentMinutes();
  const subjectMap = new Map((params.subjects ?? []).map((s) => [s.id, s]));
  const courseMap = new Map(params.courses.map((c) => [c.id, c]));

  const schoolCourses = params.courses.filter((c) => {
    if (c.schoolId !== targetSchool.id) return false;
    if (params.schoolYear && getCourseAcademicTerm(c).academicYear !== params.schoolYear) {
      return false;
    }
    return true;
  });

  const items: SchoolTaughtClassItem[] = [];

  for (const course of schoolCourses) {
    const taughtSessions = params.sessions.filter(
      (s) =>
        s.courseId === course.id &&
        s.status !== 'off' &&
        isSessionTaught(s, todayISO, nowMinutes)
    );
    if (taughtSessions.length === 0) continue;

    const taughtPeriods = taughtSessions.reduce((sum, s) => sum + s.periodCount, 0);
    const linkedSubject = course.subjectId
      ? subjectMap.get(course.subjectId)
      : undefined;
    const subjectName = (linkedSubject?.name || course.name).trim();

    items.push({
      key: course.id,
      classCode: course.classCode || course.className || subjectName,
      className: course.className || course.classCode,
      subjectName,
      taughtPeriods,
      totalPeriods: course.totalPeriods,
      taughtSessionCount: taughtSessions.length,
      academicYear: getCourseAcademicTerm(course).academicYear,
      isStandalone: false,
    });
  }

  const standaloneBuckets = new Map<string, SchoolTaughtClassItem>();
  for (const s of params.sessions) {
    if (s.courseId || s.schoolId !== targetSchool.id || s.status === 'off') continue;
    if (!isSessionTaught(s, todayISO, nowMinutes)) continue;
    const term = getSessionAcademicTerm(s, courseMap);
    if (params.schoolYear && term.academicYear !== params.schoolYear) continue;

    const classCode = (s.classCode || s.courseName).trim();
    const subjectName = s.courseName.trim();
    const bucketKey = `${classCode.toLowerCase()}::${subjectName.toLowerCase()}`;
    const existing = standaloneBuckets.get(bucketKey);
    if (existing) {
      existing.taughtPeriods += s.periodCount;
      existing.taughtSessionCount += 1;
    } else {
      standaloneBuckets.set(bucketKey, {
        key: `standalone_${bucketKey}`,
        classCode,
        className: classCode,
        subjectName,
        taughtPeriods: s.periodCount,
        totalPeriods: 0,
        taughtSessionCount: 1,
        academicYear: term.academicYear,
        isStandalone: true,
      });
    }
  }
  items.push(...standaloneBuckets.values());

  items.sort(
    (a, b) =>
      a.subjectName.localeCompare(b.subjectName, 'vi') ||
      a.classCode.localeCompare(b.classCode, 'vi')
  );

  const totalClasses = items.length;
  const totalTaughtPeriods = items.reduce((sum, item) => sum + item.taughtPeriods, 0);
  const totalTaughtSessions = items.reduce(
    (sum, item) => sum + item.taughtSessionCount,
    0
  );

  if (items.length === 0) {
    const yearNote = params.schoolYear ? ` trong năm học ${params.schoolYear}` : '';
    const scheduledNote =
      schoolCourses.length > 0
        ? ` Hiện có ${schoolCourses.length} lớp đang lên lịch nhưng chưa phát sinh buổi đã dạy.`
        : '';
    return {
      school: targetSchool,
      items,
      totalClasses: 0,
      totalTaughtPeriods: 0,
      totalTaughtSessions: 0,
      replyText: `Trường ${targetSchool.name} hiện chưa có lớp nào đã dạy${yearNote}.${scheduledNote}`,
    };
  }

  const lines = [
    `Các lớp đã dạy tại ${targetSchool.name}${params.schoolYear ? ` (${params.schoolYear})` : ''}:`,
    ...items.map((item) => {
      const periodText =
        item.totalPeriods > 0
          ? `${item.taughtPeriods}/${item.totalPeriods} tiết`
          : `${item.taughtPeriods} tiết`;
      const standaloneTag = item.isStandalone ? ' · Buổi lẻ' : '';
      return `• ${item.classCode} — ${item.subjectName}: ${periodText} (${item.taughtSessionCount} buổi đã dạy)${standaloneTag}`;
    }),
    '',
    `Tổng cộng: ${totalClasses} lớp · ${totalTaughtPeriods} tiết (${totalTaughtSessions} buổi đã dạy). Đã đồng bộ bộ lọc Tab 3 theo trường ${targetSchool.name}.`,
  ];

  return {
    school: targetSchool,
    items,
    totalClasses,
    totalTaughtPeriods,
    totalTaughtSessions,
    replyText: lines.join('\n'),
  };
}

export interface MonthTaughtStatsResult {
  month: string;
  startDate: string;
  endDate: string;
  totalTaughtPeriods: number;
  totalTaughtSessions: number;
  fixedPeriods: number;
  visitingPeriods: number;
  bySchool: Array<{
    schoolId: string;
    schoolName: string;
    periods: number;
    sessions: number;
  }>;
  replyText: string;
}

export function buildMonthTaughtStatsReply(params: {
  month: string;
  sessions: TeachingSession[];
  schools?: School[];
  todayISO?: string;
  nowMinutes?: number;
}): MonthTaughtStatsResult {
  const cleanMonth = params.month.trim();
  const match = /^(\d{4})-(\d{2})$/.exec(cleanMonth);
  if (!match) {
    return {
      month: cleanMonth,
      startDate: '',
      endDate: '',
      totalTaughtPeriods: 0,
      totalTaughtSessions: 0,
      fixedPeriods: 0,
      visitingPeriods: 0,
      bySchool: [],
      replyText: 'Tháng thống kê chưa đúng định dạng (YYYY-MM).',
    };
  }

  const yearNum = Number(match[1]);
  const monthNum = Number(match[2]);
  const daysInMonth = new Date(yearNum, monthNum, 0).getDate();
  const startDate = `${cleanMonth}-01`;
  const endDate = `${cleanMonth}-${String(daysInMonth).padStart(2, '0')}`;
  const monthLabel = `${match[2]}/${match[1]}`;

  const todayISO = params.todayISO ?? getTodayISO();
  const nowMinutes = params.nowMinutes ?? getCurrentMinutes();
  const schoolMap = new Map((params.schools ?? []).map((s) => [s.id, s.name]));

  const taughtInMonth = params.sessions.filter(
    (s) =>
      s.date >= startDate &&
      s.date <= endDate &&
      s.status !== 'off' &&
      isSessionTaught(s, todayISO, nowMinutes)
  );

  const totalTaughtPeriods = taughtInMonth.reduce((sum, s) => sum + s.periodCount, 0);
  const totalTaughtSessions = taughtInMonth.length;
  const fixedPeriods = taughtInMonth
    .filter((s) => s.scheduleType === 'fixed')
    .reduce((sum, s) => sum + s.periodCount, 0);
  const visitingPeriods = totalTaughtPeriods - fixedPeriods;

  const schoolBuckets = new Map<
    string,
    { schoolId: string; schoolName: string; periods: number; sessions: number }
  >();
  for (const s of taughtInMonth) {
    const existing = schoolBuckets.get(s.schoolId);
    if (existing) {
      existing.periods += s.periodCount;
      existing.sessions += 1;
    } else {
      schoolBuckets.set(s.schoolId, {
        schoolId: s.schoolId,
        schoolName: schoolMap.get(s.schoolId) || 'Trường khác',
        periods: s.periodCount,
        sessions: 1,
      });
    }
  }
  const bySchool = Array.from(schoolBuckets.values()).sort(
    (a, b) => b.periods - a.periods || a.schoolName.localeCompare(b.schoolName, 'vi')
  );

  if (totalTaughtSessions === 0) {
    return {
      month: cleanMonth,
      startDate,
      endDate,
      totalTaughtPeriods: 0,
      totalTaughtSessions: 0,
      fixedPeriods: 0,
      visitingPeriods: 0,
      bySchool: [],
      replyText: `Trong tháng ${monthLabel} hiện chưa có buổi nào đã dạy. Đã chuyển Tab 3 sang tháng ${monthLabel}.`,
    };
  }

  const lines = [
    `Tổng số tiết đã dạy trong tháng ${monthLabel} (${formatDateVi(startDate)} – ${formatDateVi(endDate)}): ${totalTaughtPeriods} tiết (${totalTaughtSessions} buổi đã dạy).`,
    `• Cố định: ${fixedPeriods} tiết · Thỉnh giảng: ${visitingPeriods} tiết`,
    ...bySchool.map(
      (b) => `• ${b.schoolName}: ${b.periods} tiết (${b.sessions} buổi)`
    ),
    '',
    `Đã đồng bộ bộ lọc Tab 3 sang tháng ${monthLabel}.`,
  ];

  return {
    month: cleanMonth,
    startDate,
    endDate,
    totalTaughtPeriods,
    totalTaughtSessions,
    fixedPeriods,
    visitingPeriods,
    bySchool,
    replyText: lines.join('\n'),
  };
}

export function findMissingDeleteActionMessage(
  action: AiParsedAction,
  state: {
    schools: School[];
    subjects: Subject[];
    courses: Course[];
    sessions: TeachingSession[];
    availableAcademicYears: string[];
    todayISO?: string;
  }
): string | null {
  if (action.type === 'delete_subject') {
    const target = resolveTargetSubject(
      state.subjects,
      action.args.targetId,
      action.args.targetName
    );
    if (!target) {
      const label = action.args.targetName || action.args.targetId || 'cần xóa';
      return `Không tìm thấy môn học "${label}" trong danh mục.`;
    }
    const validation = validateDeleteSubject(state.subjects, state.courses, target.id);
    if (!validation.canDelete && validation.errorMessage) {
      const previewList = validation.linkedCourses
        .slice(0, 3)
        .map((c) => c.classCode || c.className || c.name)
        .filter(Boolean)
        .join(', ');
      return previewList
        ? `${validation.errorMessage}\nCác lớp đang gắn: ${previewList}${
            validation.linkedCourses.length > 3
              ? `, ... (+${validation.linkedCourses.length - 3} lớp)`
              : ''
          }.`
        : validation.errorMessage;
    }
    return null;
  }

  if (action.type === 'delete_school') {
    const target = resolveTargetSchool(
      state.schools,
      action.args.targetId,
      action.args.targetName
    );
    if (!target) {
      const label = action.args.targetName || action.args.targetId || 'cần xóa';
      return `Không tìm thấy trường "${label}" trong danh sách.`;
    }
    return null;
  }

  if (action.type === 'delete_class') {
    const target = resolveTargetCourse(
      state.courses,
      action.args.targetId,
      action.args.targetClassCode,
      action.args.targetClassName
    );
    if (!target) {
      const label =
        action.args.targetClassCode ||
        action.args.targetClassName ||
        action.args.targetId ||
        'cần xóa';
      return `Không tìm thấy lớp học "${label}" trong danh sách.`;
    }
    return null;
  }

  if (action.type === 'mark_session_status') {
    const todayISO = state.todayISO ?? getTodayISO();
    const preview = computeMarkSessionStatusPreview(action.args, state.sessions, todayISO);
    if (!preview.target) {
      const targetDate = normalizeSessionDateISO(action.args.date || action.args.matchDate);
      const shiftLabel = action.args.shift ? ` vào ${getShiftLabelVi(action.args.shift)}` : '';
      const dateLabel = targetDate ? ` ngày ${formatDateVi(targetDate)}` : '';
      const subjectLabel =
        action.args.classCode || action.args.courseName
          ? ` (${action.args.classCode || action.args.courseName})`
          : '';
      return `Không tìm thấy buổi dạy phù hợp${shiftLabel}${dateLabel}${subjectLabel} để cập nhật trạng thái.`;
    }
    return null;
  }

  if (action.type === 'reschedule_session') {
    const todayISO = state.todayISO ?? getTodayISO();
    const activeFirst = state.sessions.filter((s) => s.status !== 'off');
    const lookupPool = activeFirst.length > 0 ? activeFirst : state.sessions;
    const lookupOpts = {
      targetId: action.args.targetId,
      courseName: action.args.courseName,
      classCode: action.args.classCode,
      date: action.args.matchDate,
      sourceShift: action.args.sourceShift,
      strictShift: Boolean(action.args.sourceShift),
    };
    const target =
      resolveTargetSession(lookupPool, lookupOpts, todayISO) ??
      resolveTargetSession(state.sessions, lookupOpts, todayISO);
    if (!target) {
      const subjectLabel =
        action.args.classCode || action.args.courseName
          ? ` (${action.args.classCode || action.args.courseName})`
          : '';
      const dateLabel = action.args.matchDate
        ? ` ngày ${formatDateVi(action.args.matchDate)}`
        : '';
      return `Không tìm thấy buổi dạy phù hợp${subjectLabel}${dateLabel} để dời lịch.`;
    }
    return null;
  }

  if (action.type === 'delete_session') {
    const todayISO = state.todayISO ?? getTodayISO();
    const target = resolveTargetSession(
      state.sessions,
      {
        targetId: action.args.targetId,
        courseName: action.args.courseName,
        classCode: action.args.classCode,
        date: action.args.date,
        startPeriod: action.args.startPeriod,
        room: action.args.room,
      },
      todayISO
    );
    if (!target) {
      const label =
        action.args.classCode ||
        action.args.courseName ||
        (action.args.date ? formatDateVi(action.args.date) : '') ||
        action.args.targetId ||
        'phù hợp';
      return `Không tìm thấy buổi dạy "${label}" để xóa.`;
    }
    return null;
  }

  if (action.type === 'delete_school_year') {
    const parsedYear = parseAcademicYearInput(action.args.year) || action.args.year;
    if (!state.availableAcademicYears.includes(parsedYear)) {
      return `Không tìm thấy năm học ${parsedYear} trong danh sách Quản lý năm học.`;
    }
    const validation = validateDeleteAcademicYear(
      state.courses,
      state.sessions,
      parsedYear
    );
    if (!validation.canDelete && validation.errorMessage) {
      const previewList = validation.linkedCourses
        .slice(0, 3)
        .map((c) => c.classCode || c.className || c.name)
        .filter(Boolean)
        .join(', ');
      return previewList
        ? `${validation.errorMessage}\nCác lớp thuộc năm học này: ${previewList}${
            validation.linkedCourses.length > 3
              ? `, ... (+${validation.linkedCourses.length - 3} lớp)`
              : ''
          }.`
        : validation.errorMessage;
    }
    return null;
  }

  return null;
}


