import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Building2,
  CalendarCog,
  CalendarPlus,
  Check,
  GraduationCap,
  KeyRound,
  Loader2,
  Mic,
  MicOff,
  Pencil,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  GEMINI_TIMEOUT_MS,
  parseCommandWithGeminiRest,
} from '../utils/geminiCommand';
import type {
  AiCommandRequestContext,
  AiCommandResponse,
  AiNavigateTabArgs,
  AiParsedAction,
} from '../types/ai';
import type {
  Course,
  ScheduleType,
  School,
  SessionStatus,
  ShiftType,
  Subject,
  TeachingSession,
  WeeklySlot,
} from '../types/schedule';
import {
  getCurrentAcademicYear,
  getSemesterLabel,
  inferAcademicTerm,
} from '../utils/academic';
import { getDayOfWeek, getTodayISO } from '../utils/date';
import {
  formatPeriodLabel,
  getDayLabel,
  getPeriodRangeDetails,
  SCHOOL_COLOR_PALETTE,
  SHIFT_MAP,
} from '../utils/periods';
import { createId } from '../utils/scheduleEngine';
import {
  composeClassCode,
  DEFAULT_SUBJECT_PERIODS,
  formatClassName,
  formatSubjectCode,
  formatSubjectName,
  normalizeSubjectKey,
  suggestSubjectCode,
} from '../utils/subjects';
import { BottomSheet } from './BottomSheet';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

interface ChatEntry {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  isError?: boolean;
  retryCommand?: string;
}

interface AiAssistantSheetProps {
  open: boolean;
  onClose: () => void;
  geminiApiKey: string | null;
  hasSavedKey: boolean;
  schools: School[];
  subjects: Subject[];
  courses: Course[];
  sessions: TeachingSession[];
  availableAcademicYears: string[];
  onCreateSchool: (name: string, color: string) => School | null;
  onUpdateSchool: (id: string, name: string, color: string) => boolean;
  onDeleteSchool: (id: string) => boolean;
  onCreateSubject: (input: {
    name: string;
    code?: string;
    defaultPeriods: number;
  }) => Subject | null;
  onUpdateSubject: (updated: Subject) => boolean;
  onDeleteSubject: (subjectId: string) => void;
  onCreateCourse: (course: Course) => boolean;
  onUpdateCourseMeta: (updatedCourse: Course) => void;
  onRescheduleCourse: (
    courseId: string,
    effectiveDate: string,
    newSlots: WeeklySlot[]
  ) => boolean;
  onDeleteCourse: (courseId: string) => void;
  onCreateStandalone: (session: TeachingSession) => boolean;
  onUpdateSession: (updated: TeachingSession, rebalanceCourse: boolean) => boolean;
  onDeleteSession: (sessionId: string) => void;
  onNavigateAction: (nav: AiNavigateTabArgs) => void;
  onJumpToApiKeySettings: () => void;
  onJumpToSchoolSettings: () => void;
  onRefreshApiKey?: () => Promise<string | null>;
  onNotify: (msg: string) => void;
}

const EXAMPLE_PROMPTS = [
  'Thêm trường Cao đẳng Đà Nẵng',
  'Đổi tên môn Lập trình web thành LTW nâng cao',
  'Sửa phòng học lớp 25ĐH7B sang B204',
  'Chuyển sang tab thống kê, lọc theo năm học',
];

function normalizeTextKey(val?: string): string {
  return (val ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi');
}

function formatDateVi(iso?: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '—';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function formatStatusLabel(status?: SessionStatus): string {
  if (status === 'completed') return 'Đã dạy';
  if (status === 'off') return 'Báo nghỉ';
  return 'Chưa dạy';
}

function matchSchoolByName(schools: School[], name?: string): School | undefined {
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

function resolveTargetSchool(
  schools: School[],
  targetId?: string,
  targetName?: string
): School | undefined {
  if (targetId) {
    const byId = schools.find((s) => s.id === targetId);
    if (byId) return byId;
  }
  const clean = normalizeTextKey(targetName);
  if (!clean) return undefined;
  return (
    schools.find((s) => normalizeTextKey(s.name) === clean) ||
    schools.find(
      (s) =>
        normalizeTextKey(s.name).includes(clean) ||
        clean.includes(normalizeTextKey(s.name))
    )
  );
}

function resolveTargetSubject(
  subjects: Subject[],
  targetId?: string,
  targetName?: string
): Subject | undefined {
  if (targetId) {
    const byId = subjects.find((s) => s.id === targetId);
    if (byId) return byId;
  }
  const key = normalizeSubjectKey(targetName ?? '');
  const code = formatSubjectCode(targetName);
  if (!key && !code) return undefined;
  return (
    subjects.find((s) => key && normalizeSubjectKey(s.name) === key) ||
    subjects.find((s) => code && formatSubjectCode(s.code) === code) ||
    subjects.find((s) => {
      const sKey = normalizeSubjectKey(s.name);
      return Boolean(key && sKey && (sKey.includes(key) || key.includes(sKey)));
    })
  );
}

function resolveTargetCourse(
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

function resolveTargetSession(
  sessions: TeachingSession[],
  opts: {
    targetId?: string;
    courseName?: string;
    classCode?: string;
    date?: string;
    startPeriod?: number;
  },
  todayISO: string
): TeachingSession | undefined {
  if (opts.targetId) {
    const byId = sessions.find((s) => s.id === opts.targetId);
    if (byId) return byId;
  }

  const codeKey = normalizeTextKey(opts.classCode);
  const nameKey = normalizeSubjectKey(opts.courseName ?? '');

  const scoreSession = (s: TeachingSession): number => {
    let score = 0;
    if (opts.date && s.date === opts.date) score += 100;
    if (typeof opts.startPeriod === 'number' && s.startPeriod === opts.startPeriod) {
      score += 40;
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

  let candidates = sessions.filter((s) => {
    if (opts.date && s.date !== opts.date) return false;
    if (typeof opts.startPeriod === 'number' && s.startPeriod !== opts.startPeriod) {
      return false;
    }
    if (codeKey || nameKey) {
      const sCode = normalizeTextKey(s.classCode);
      const sName = normalizeSubjectKey(s.courseName);
      const codeHit = Boolean(
        codeKey && (sCode === codeKey || sCode.includes(codeKey) || codeKey.includes(sCode))
      );
      const nameHit = Boolean(
        nameKey && (sName === nameKey || sName.includes(nameKey) || nameKey.includes(sName))
      );
      return codeHit || nameHit;
    }
    return true;
  });

  if (candidates.length === 0 && opts.date) {
    // Relax period constraint if date matched
    candidates = sessions.filter((s) => s.date === opts.date);
  }

  if (candidates.length === 0 && (codeKey || nameKey)) {
    candidates = sessions.filter((s) => {
      const sCode = normalizeTextKey(s.classCode);
      const sName = normalizeSubjectKey(s.courseName);
      return (
        (codeKey && (sCode.includes(codeKey) || codeKey.includes(sCode))) ||
        (nameKey && (sName.includes(nameKey) || nameKey.includes(sName)))
      );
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

function matchSubjectForClass(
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

function resolveDefaultPeriodBounds(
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

function buildCompactSessionsContext(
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

interface DiffRowProps {
  label: string;
  before: string;
  after: string;
}

const DiffRow: React.FC<DiffRowProps> = ({ label, before, after }) => {
  const changed = before !== after;
  return (
    <div className="flex items-start justify-between gap-2 text-xs">
      <span className="text-slate-500 dark:text-[#A1A1AA] shrink-0">{label}:</span>
      <div className="flex flex-wrap items-center justify-end gap-1 text-right min-w-0">
        {changed ? (
          <>
            <span className="line-through text-slate-400 dark:text-[#71717A] break-all">
              {before || 'Trống'}
            </span>
            <ArrowRight className="h-3 w-3 shrink-0 text-amber-600 dark:text-amber-400" />
            <span className="font-semibold text-amber-700 dark:text-amber-300 break-all">
              {after || 'Trống'}
            </span>
          </>
        ) : (
          <span className="font-medium text-slate-800 dark:text-[#F4F4F5] break-all">
            {after || '—'}
          </span>
        )}
      </div>
    </div>
  );
};

export const AiAssistantSheet: React.FC<AiAssistantSheetProps> = ({
  open,
  onClose,
  geminiApiKey,
  hasSavedKey,
  schools,
  subjects,
  courses,
  sessions,
  availableAcademicYears,
  onCreateSchool,
  onUpdateSchool,
  onDeleteSchool,
  onCreateSubject,
  onUpdateSubject,
  onDeleteSubject,
  onCreateCourse,
  onUpdateCourseMeta,
  onRescheduleCourse,
  onDeleteCourse,
  onCreateStandalone,
  onUpdateSession,
  onDeleteSession,
  onNavigateAction,
  onJumpToApiKeySettings,
  onJumpToSchoolSettings,
  onRefreshApiKey,
  onNotify,
}) => {
  const [messages, setMessages] = useState<ChatEntry[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Xin chào! Bạn có thể gõ hoặc nói tiếng Việt để Thêm / Sửa / Xóa trường dạy, môn học, lớp học, buổi dạy hoặc chuyển nhanh giữa các tab.',
    },
  ]);
  const [inputText, setInputText] = useState('');
  const [loading, setLoading] = useState(false);
  const [pendingActions, setPendingActions] = useState<AiParsedAction[]>([]);
  const [batchTotalCount, setBatchTotalCount] = useState(0);
  const [queuedNavAction, setQueuedNavAction] = useState<AiNavigateTabArgs | null>(null);
  const [selectedSchoolId, setSelectedSchoolId] = useState<string>('');
  const [speechError, setSpeechError] = useState<string | null>(null);
  const [isListening, setIsListening] = useState(false);

  // Editable draft overrides for School / Subject Confirmation Cards
  const [draftSchoolName, setDraftSchoolName] = useState('');
  const [draftSchoolColor, setDraftSchoolColor] = useState<string>(
    SCHOOL_COLOR_PALETTE[0].hex
  );
  const [draftSubjName, setDraftSubjName] = useState('');
  const [draftSubjCode, setDraftSubjCode] = useState('');
  const [draftSubjPeriods, setDraftSubjPeriods] = useState('45');

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const baseInputBeforeVoiceRef = useRef<string>('');
  const requestAbortRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const pendingAction = pendingActions[0] ?? null;
  const currentStepNumber =
    batchTotalCount > 1 && pendingActions.length > 0
      ? batchTotalCount - pendingActions.length + 1
      : 1;

  const speechSupported = useMemo(() => Boolean(getSpeechRecognitionCtor()), []);
  const cleanPropKey = (geminiApiKey ?? '').trim();
  const hasUsableKey = cleanPropKey.length > 0 || hasSavedKey;
  const todayISO = getTodayISO();

  useEffect(() => {
    if (!open) {
      if (requestAbortRef.current) {
        try {
          requestAbortRef.current.abort();
        } catch {
          // ignore
        }
        requestAbortRef.current = null;
      }
      setLoading(false);
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // ignore
        }
        recognitionRef.current = null;
      }
      setIsListening(false);
      setSpeechError(null);
      return;
    }
    if (cleanPropKey.length === 0 && hasSavedKey && onRefreshApiKey) {
      void onRefreshApiKey();
    }
    if (hasUsableKey) {
      const timer = window.setTimeout(() => {
        inputRef.current?.focus();
      }, 90);
      return () => window.clearTimeout(timer);
    }
  }, [open, hasUsableKey, cleanPropKey.length, hasSavedKey, onRefreshApiKey]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, pendingAction, loading]);

  // Previews for resolved target records
  const updateSchoolPreview = useMemo(() => {
    if (!pendingAction || pendingAction.type !== 'update_school') return null;
    const target = resolveTargetSchool(
      schools,
      pendingAction.args.targetId,
      pendingAction.args.targetName
    );
    return { target, args: pendingAction.args };
  }, [pendingAction, schools]);

  const deleteSchoolPreview = useMemo(() => {
    if (!pendingAction || pendingAction.type !== 'delete_school') return null;
    const target = resolveTargetSchool(
      schools,
      pendingAction.args.targetId,
      pendingAction.args.targetName
    );
    const linkedCoursesCount = target
      ? courses.filter((c) => c.schoolId === target.id).length
      : 0;
    const linkedSessionsCount = target
      ? sessions.filter((s) => s.schoolId === target.id).length
      : 0;
    return {
      target,
      linkedCoursesCount,
      linkedSessionsCount,
      inUse: linkedCoursesCount > 0 || linkedSessionsCount > 0,
      args: pendingAction.args,
    };
  }, [pendingAction, schools, courses, sessions]);

  const updateSubjectPreview = useMemo(() => {
    if (!pendingAction || pendingAction.type !== 'update_subject') return null;
    const target = resolveTargetSubject(
      subjects,
      pendingAction.args.targetId,
      pendingAction.args.targetName
    );
    const linkedClassesCount = target
      ? courses.filter((c) => c.subjectId === target.id).length
      : 0;
    return { target, linkedClassesCount, args: pendingAction.args };
  }, [pendingAction, subjects, courses]);

  const deleteSubjectPreview = useMemo(() => {
    if (!pendingAction || pendingAction.type !== 'delete_subject') return null;
    const target = resolveTargetSubject(
      subjects,
      pendingAction.args.targetId,
      pendingAction.args.targetName
    );
    const linkedClassesCount = target
      ? courses.filter((c) => c.subjectId === target.id).length
      : 0;
    return { target, linkedClassesCount, args: pendingAction.args };
  }, [pendingAction, subjects, courses]);

  const updateClassPreview = useMemo(() => {
    if (!pendingAction || pendingAction.type !== 'update_class') return null;
    const args = pendingAction.args;
    const target = resolveTargetCourse(
      courses,
      args.targetId,
      args.targetClassCode,
      args.targetClassName,
      args.subjectName
    );
    if (!target) {
      return { target: undefined, args };
    }

    const oldSubject = subjects.find((s) => s.id === target.subjectId);
    const newSubject = args.subjectName
      ? matchSubjectForClass(subjects, args.subjectName, args.subjectCode)
      : oldSubject;

    const nextSubjectName = newSubject?.name ?? (args.subjectName ? formatSubjectName(args.subjectName) : target.name);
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

    const oldSchool = schools.find((s) => s.id === target.schoolId);
    const nextSchool = args.schoolName
      ? resolveTargetSchool(schools, undefined, args.schoolName) ?? oldSchool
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
  }, [pendingAction, courses, subjects, schools]);

  const deleteClassPreview = useMemo(() => {
    if (!pendingAction || pendingAction.type !== 'delete_class') return null;
    const args = pendingAction.args;
    const target = resolveTargetCourse(
      courses,
      args.targetId,
      args.targetClassCode,
      args.targetClassName
    );
    const sessionCount = target
      ? sessions.filter((s) => s.courseId === target.id).length
      : 0;
    return { target, sessionCount, args };
  }, [pendingAction, courses, sessions]);

  const updateSessionPreview = useMemo(() => {
    if (!pendingAction || pendingAction.type !== 'update_session') return null;
    const args = pendingAction.args;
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
  }, [pendingAction, sessions, todayISO]);

  const deleteSessionPreview = useMemo(() => {
    if (!pendingAction || pendingAction.type !== 'delete_session') return null;
    const args = pendingAction.args;
    const target = resolveTargetSession(
      sessions,
      {
        targetId: args.targetId,
        courseName: args.courseName,
        classCode: args.classCode,
        date: args.date,
        startPeriod: args.startPeriod,
      },
      todayISO
    );
    return { target, args };
  }, [pendingAction, sessions, todayISO]);

  // Sync editable draft states whenever active pendingAction changes
  useEffect(() => {
    if (!pendingAction) return;
    if (pendingAction.type === 'add_school') {
      setDraftSchoolName(pendingAction.args.name);
      setDraftSchoolColor(
        SCHOOL_COLOR_PALETTE[schools.length % SCHOOL_COLOR_PALETTE.length].hex
      );
    } else if (pendingAction.type === 'update_school') {
      const target = resolveTargetSchool(
        schools,
        pendingAction.args.targetId,
        pendingAction.args.targetName
      );
      setDraftSchoolName(
        pendingAction.args.name ?? target?.name ?? pendingAction.args.targetName ?? ''
      );
      setDraftSchoolColor(target?.color ?? SCHOOL_COLOR_PALETTE[0].hex);
    } else if (pendingAction.type === 'add_subject') {
      const resolvedName = formatSubjectName(pendingAction.args.name);
      const rawCode =
        pendingAction.args.code ||
        pendingAction.args.subjectCode ||
        pendingAction.args.maMon ||
        '';
      const resolvedCode =
        formatSubjectCode(rawCode).trim().toUpperCase() || suggestSubjectCode(resolvedName);
      const resolvedPeriods =
        pendingAction.args.totalPeriods ??
        pendingAction.args.defaultPeriods ??
        DEFAULT_SUBJECT_PERIODS;
      setDraftSubjName(resolvedName);
      setDraftSubjCode(resolvedCode);
      setDraftSubjPeriods(String(resolvedPeriods || DEFAULT_SUBJECT_PERIODS));
    } else if (pendingAction.type === 'update_subject') {
      const target = resolveTargetSubject(
        subjects,
        pendingAction.args.targetId,
        pendingAction.args.targetName
      );
      const rawCode =
        pendingAction.args.code ||
        pendingAction.args.subjectCode ||
        pendingAction.args.maMon;
      setDraftSubjName(
        pendingAction.args.name ?? target?.name ?? pendingAction.args.targetName ?? ''
      );
      setDraftSubjCode(
        rawCode !== undefined
          ? formatSubjectCode(rawCode).trim().toUpperCase()
          : (target?.code ?? '')
      );
      setDraftSubjPeriods(
        String(
          pendingAction.args.totalPeriods ??
            pendingAction.args.defaultPeriods ??
            target?.defaultPeriods ??
            DEFAULT_SUBJECT_PERIODS
        )
      );
    } else if (pendingAction.type === 'add_class') {
      const matched = matchSchoolByName(schools, pendingAction.args.schoolName);
      setSelectedSchoolId(matched?.id ?? schools[0]?.id ?? '');
    } else if (pendingAction.type === 'add_session') {
      const matched = matchSchoolByName(schools, pendingAction.args.schoolName);
      setSelectedSchoolId(matched?.id ?? schools[0]?.id ?? '');
    }
  }, [pendingAction, schools, subjects]);

  const stopVoiceInput = () => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
    }
    setIsListening(false);
  };

  const toggleVoiceInput = () => {
    setSpeechError(null);
    if (isListening) {
      stopVoiceInput();
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setSpeechError('Trình duyệt này chưa hỗ trợ nhập giọng nói (Web Speech API).');
      return;
    }

    try {
      const rec = new Ctor();
      rec.lang = 'vi-VN';
      rec.interimResults = true;
      rec.continuous = false;
      baseInputBeforeVoiceRef.current = inputText.trim();

      rec.onresult = (ev) => {
        let spoken = '';
        for (let i = 0; i < ev.results.length; i++) {
          spoken += ev.results[i]?.[0]?.transcript ?? '';
        }
        const combined = [baseInputBeforeVoiceRef.current, spoken.trim()]
          .filter(Boolean)
          .join(' ');
        setInputText(combined);
      };

      rec.onerror = (ev) => {
        setIsListening(false);
        recognitionRef.current = null;
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
          setSpeechError(
            'Chưa có quyền dùng Micro. Vui lòng cấp quyền cho trình duyệt hoặc nhập chữ trực tiếp.'
          );
        } else if (ev.error !== 'aborted' && ev.error !== 'no-speech') {
          setSpeechError(`Không nhận diện được giọng nói (${ev.error}).`);
        }
      };

      rec.onend = () => {
        setIsListening(false);
        recognitionRef.current = null;
      };

      recognitionRef.current = rec;
      setIsListening(true);
      rec.start();
    } catch {
      setIsListening(false);
      recognitionRef.current = null;
      setSpeechError('Không thể khởi động nhận diện giọng nói trên trình duyệt này.');
    }
  };

  const sendCommand = async (rawCommand: string) => {
    const command = rawCommand.trim();
    if (!command || loading) return;

    let resolvedKey = (geminiApiKey ?? '').trim();
    if (!resolvedKey && onRefreshApiKey) {
      const refreshed = await onRefreshApiKey().catch(() => null);
      resolvedKey = (refreshed ?? '').trim();
    }

    if (!resolvedKey) {
      setMessages((prev) => [
        ...prev,
        {
          id: createId('msg'),
          role: 'assistant',
          text: hasSavedKey
            ? 'Không thể giải mã Gemini API Key đã lưu (hoặc Key bị rỗng). Hãy kiểm tra/lưu lại Key trong Tab 4 (Cài đặt).'
            : 'Bạn chưa cấu hình Gemini API Key cá nhân. Hãy thêm API Key ở Tab 4 (Cài đặt) trước nhé.',
          isError: true,
        },
      ]);
      return;
    }

    if (isListening) stopVoiceInput();
    setSpeechError(null);
    setPendingActions([]);
    setBatchTotalCount(0);
    setQueuedNavAction(null);

    setMessages((prev) => [
      ...prev,
      { id: createId('msg'), role: 'user', text: command },
    ]);
    setLoading(true);

    const controller = new AbortController();
    requestAbortRef.current = controller;
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, GEMINI_TIMEOUT_MS);

    const currentToday = getTodayISO();
    const requestContext: AiCommandRequestContext = {
      today: currentToday,
      currentAcademicYear: getCurrentAcademicYear(),
      schools: schools.map((s) => ({ id: s.id, name: s.name })),
      subjects: subjects.map((s) => ({
        id: s.id,
        name: s.name,
        code: s.code,
        defaultPeriods: s.defaultPeriods,
      })),
      courses: courses.map((c) => ({
        id: c.id,
        name: c.name,
        classCode: c.classCode,
        className: c.className,
        subjectId: c.subjectId,
        schoolId: c.schoolId,
      })),
      sessions: buildCompactSessionsContext(sessions, currentToday),
    };

    try {
      let status = 0;
      let payload: AiCommandResponse | null = null;
      let shouldFallbackDirectRest = false;

      try {
        const res = await fetch('/api/ai-command', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-gemini-api-key': resolvedKey,
          },
          signal: controller.signal,
          body: JSON.stringify({
            command,
            context: requestContext,
          }),
        });

        status = res.status;
        const contentType = (res.headers.get('content-type') || '').toLowerCase();

        if (status === 404 || status === 405 || !contentType.includes('application/json')) {
          shouldFallbackDirectRest = true;
        } else {
          const rawText = await res.text();
          try {
            payload = (rawText ? JSON.parse(rawText) : {}) as AiCommandResponse;
          } catch {
            throw new Error(`Máy chủ trả về JSON không hợp lệ (HTTP ${status}).`);
          }
        }
      } catch (proxyErr) {
        if (controller.signal.aborted) {
          throw proxyErr;
        }
        shouldFallbackDirectRest = true;
      }

      if (shouldFallbackDirectRest) {
        const directRes = await parseCommandWithGeminiRest({
          apiKey: resolvedKey,
          command,
          context: requestContext,
          timeoutMs: GEMINI_TIMEOUT_MS,
          externalSignal: controller.signal,
        });
        status = directRes.statusCode;
        payload = directRes.payload;
      }

      if (!payload || status >= 400 || !payload.ok) {
        const errMsg =
          payload?.error ||
          `Yêu cầu phân tích thất bại${status ? ` (HTTP ${status})` : ''}. Bạn có thể bấm Gửi lại ngay.`;
        setMessages((prev) => [
          ...prev,
          {
            id: createId('msg'),
            role: 'assistant',
            text: errMsg,
            isError: true,
            retryCommand: command,
          },
        ]);
        return;
      }

      setInputText('');

      const rawActions: AiParsedAction[] =
        payload.actions && payload.actions.length > 0
          ? payload.actions
          : payload.action
          ? [payload.action]
          : [];

      const navActions = rawActions.filter(
        (a): a is Extract<AiParsedAction, { type: 'navigate_tab' }> =>
          a.type === 'navigate_tab'
      );
      const crudActions = rawActions.filter((a) => a.type !== 'navigate_tab');

      // Pure UI navigation command -> execute immediately and close cleanly
      if (crudActions.length === 0 && navActions.length > 0) {
        const mergedNav: AiNavigateTabArgs = navActions.reduce<AiNavigateTabArgs>(
          (acc, item) => ({
            ...acc,
            ...item.args,
          }),
          navActions[0].args
        );
        const replyText =
          mergedNav.tab === 'courses' && mergedNav.searchQuery !== undefined
            ? mergedNav.searchQuery.trim()
              ? `Đã chuyển sang Tab 2 và lọc theo từ khóa: "${mergedNav.searchQuery.trim()}".`
              : 'Đã chuyển sang Tab 2 và bỏ lọc để hiển thị tất cả lớp & môn.'
            : payload.message || 'Đang điều hướng giao diện theo yêu cầu của bạn...';
        setMessages((prev) => [
          ...prev,
          {
            id: createId('msg'),
            role: 'assistant',
            text: replyText,
          },
        ]);
        onNavigateAction(mergedNav);
        return;
      }

      if (crudActions.length > 0) {
        setPendingActions(crudActions);
        setBatchTotalCount(crudActions.length);
        if (navActions.length > 0) {
          setQueuedNavAction(navActions[navActions.length - 1].args);
        }
      }

      setMessages((prev) => [
        ...prev,
        {
          id: createId('msg'),
          role: 'assistant',
          text:
            payload.message ||
            (crudActions.length > 0
              ? crudActions.length > 1
                ? `Mình đã phân tích ${crudActions.length} thao tác. Vui lòng kiểm tra và xác nhận từng bước.`
                : 'Mình đã phân tích xong thông tin. Vui lòng kiểm tra và xác nhận.'
              : 'Mình chưa rõ yêu cầu của bạn. Bạn thử diễn đạt cụ thể hơn nhé.'),
        },
      ]);
    } catch (err) {
      const isAbort = timedOut || (err instanceof Error && err.name === 'AbortError');
      const timeoutSec = Math.round(GEMINI_TIMEOUT_MS / 1000);
      const errorText = isAbort
        ? `Hết thời gian chờ (${timeoutSec} giây). Kết nối mạng chậm hoặc Gemini API không phản hồi — bạn có thể bấm Thử gửi lại ngay.`
        : err instanceof Error && err.message
        ? err.message
        : 'Không thể kết nối Trợ lý AI. Vui lòng kiểm tra mạng và thử lại.';

      setMessages((prev) => [
        ...prev,
        {
          id: createId('msg'),
          role: 'assistant',
          text: errorText,
          isError: true,
          retryCommand: command,
        },
      ]);
    } finally {
      window.clearTimeout(timeoutId);
      if (requestAbortRef.current === controller) {
        requestAbortRef.current = null;
      }
      setLoading(false);
    }
  };

  // Resolved class preview metadata (add_class)
  const classPreview = useMemo(() => {
    if (!pendingAction || pendingAction.type !== 'add_class') return null;
    const args = pendingAction.args;
    const matchedSubject = matchSubjectForClass(
      subjects,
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
    const startDate = args.startDate || getTodayISO();
    const term = inferAcademicTerm(startDate);
    const academicYear = availableAcademicYears.includes(term.academicYear)
      ? term.academicYear
      : availableAcademicYears[0] || term.academicYear;
    const dayOfWeek =
      typeof args.dayOfWeek === 'number' ? args.dayOfWeek : getDayOfWeek(startDate);
    const periodDetails = resolveDefaultPeriodBounds(
      args.shift,
      args.startPeriod,
      args.endPeriod
    );
    const scheduleType: ScheduleType = args.scheduleType ?? 'fixed';
    const school = schools.find((s) => s.id === selectedSchoolId) ?? schools[0];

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
      dayOfWeek,
      periodDetails,
      scheduleType,
      room: args.room?.trim() || '',
      school,
    };
  }, [pendingAction, subjects, schools, selectedSchoolId, availableAcademicYears]);

  // Resolved standalone session preview metadata (add_session)
  const sessionPreview = useMemo(() => {
    if (!pendingAction || pendingAction.type !== 'add_session') return null;
    const args = pendingAction.args;
    const date = args.date || getTodayISO();
    const term = inferAcademicTerm(date);
    const academicYear = availableAcademicYears.includes(term.academicYear)
      ? term.academicYear
      : availableAcademicYears[0] || term.academicYear;
    const periodDetails = resolveDefaultPeriodBounds(
      args.shift ?? 'afternoon',
      args.startPeriod,
      args.endPeriod
    );
    const school = schools.find((s) => s.id === selectedSchoolId) ?? schools[0];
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
  }, [pendingAction, schools, selectedSchoolId, availableAcademicYears]);

  const duplicateSubjectMatch = useMemo(() => {
    if (!pendingAction) return undefined;
    if (pendingAction.type === 'add_subject') {
      const key = normalizeSubjectKey(draftSubjName);
      return key
        ? subjects.find((s) => normalizeSubjectKey(s.name) === key)
        : undefined;
    }
    if (pendingAction.type === 'update_subject' && updateSubjectPreview?.target) {
      const key = normalizeSubjectKey(draftSubjName);
      return key
        ? subjects.find(
            (s) =>
              s.id !== updateSubjectPreview.target?.id &&
              normalizeSubjectKey(s.name) === key
          )
        : undefined;
    }
    return undefined;
  }, [pendingAction, draftSubjName, subjects, updateSubjectPreview]);

  const duplicateSchoolMatch = useMemo(() => {
    if (!pendingAction) return undefined;
    const cleanKey = normalizeTextKey(draftSchoolName);
    if (!cleanKey) return undefined;
    if (pendingAction.type === 'add_school') {
      return schools.find((s) => normalizeTextKey(s.name) === cleanKey);
    }
    if (pendingAction.type === 'update_school' && updateSchoolPreview?.target) {
      return schools.find(
        (s) =>
          s.id !== updateSchoolPreview.target?.id &&
          normalizeTextKey(s.name) === cleanKey
      );
    }
    return undefined;
  }, [pendingAction, draftSchoolName, schools, updateSchoolPreview]);

  const advanceActionQueue = (assistantReply: string, hadConflict = false) => {
    const remaining = pendingActions.slice(1);
    setPendingActions(remaining);
    if (remaining.length === 0) {
      setBatchTotalCount(0);
    }
    setMessages((prev) => [
      ...prev,
      {
        id: createId('msg'),
        role: 'assistant',
        text: assistantReply,
      },
    ]);
    if (hadConflict) {
      setQueuedNavAction(null);
      onClose();
      return;
    }
    if (remaining.length === 0 && queuedNavAction) {
      const nav = queuedNavAction;
      setQueuedNavAction(null);
      window.setTimeout(() => onNavigateAction(nav), 250);
    }
  };

  const handleConfirmPendingAction = () => {
    if (!pendingAction) return;

    // 1. SCHOOL CRUD
    if (pendingAction.type === 'add_school') {
      const cleanName = draftSchoolName.trim().replace(/\s+/g, ' ');
      if (!cleanName) {
        onNotify('Tên trường học không được để trống.');
        return;
      }
      const created = onCreateSchool(cleanName, draftSchoolColor);
      if (!created) return;
      onNotify(`Đã thêm trường "${created.name}".`);
      advanceActionQueue(`Đã lưu trường "${created.name}" vào danh sách trường dạy.`);
      return;
    }

    if (pendingAction.type === 'update_school' && updateSchoolPreview?.target) {
      const cleanName = draftSchoolName.trim().replace(/\s+/g, ' ');
      if (!cleanName) {
        onNotify('Tên trường học không được để trống.');
        return;
      }
      const ok = onUpdateSchool(
        updateSchoolPreview.target.id,
        cleanName,
        draftSchoolColor
      );
      if (!ok) return;
      onNotify(`Đã cập nhật trường "${cleanName}".`);
      advanceActionQueue(
        `Đã cập nhật trường "${updateSchoolPreview.target.name}" → "${cleanName}".`
      );
      return;
    }

    if (pendingAction.type === 'delete_school' && deleteSchoolPreview?.target) {
      const targetName = deleteSchoolPreview.target.name;
      const ok = onDeleteSchool(deleteSchoolPreview.target.id);
      if (!ok) return;
      onNotify(`Đã xóa trường "${targetName}".`);
      advanceActionQueue(`Đã xóa trường "${targetName}" khỏi danh sách.`);
      return;
    }

    // 2. SUBJECT CRUD
    if (pendingAction.type === 'add_subject') {
      const cleanName = formatSubjectName(draftSubjName);
      const cleanCode = formatSubjectCode(draftSubjCode).trim().toUpperCase();
      const parsedPeriods = Number(draftSubjPeriods);
      if (!cleanName) {
        onNotify('Tên môn học không được để trống.');
        return;
      }
      if (!Number.isFinite(parsedPeriods) || parsedPeriods < 1 || parsedPeriods > 500) {
        onNotify('Số tiết phải từ 1 đến 500.');
        return;
      }
      const created = onCreateSubject({
        name: cleanName,
        ...(cleanCode ? { code: cleanCode } : {}),
        defaultPeriods: Math.round(parsedPeriods),
      });
      if (!created) return;
      advanceActionQueue(
        `Đã lưu môn "${created.name}"${created.code ? ` [${created.code}]` : ''} (${created.defaultPeriods} tiết) vào danh mục môn học.`
      );
      return;
    }

    if (pendingAction.type === 'update_subject' && updateSubjectPreview?.target) {
      const cleanName = formatSubjectName(draftSubjName);
      const cleanCode = formatSubjectCode(draftSubjCode);
      const parsedPeriods = Number(draftSubjPeriods);
      if (!cleanName) {
        onNotify('Tên môn học không được để trống.');
        return;
      }
      if (!Number.isFinite(parsedPeriods) || parsedPeriods < 1) {
        onNotify('Số tiết phải lớn hơn 0.');
        return;
      }
      const target = updateSubjectPreview.target;
      const updatedSubject: Subject = {
        ...target,
        name: cleanName,
        ...(cleanCode ? { code: cleanCode } : { code: undefined }),
        defaultPeriods: Math.round(parsedPeriods),
      };
      if (!cleanCode) {
        delete updatedSubject.code;
      }
      const ok = onUpdateSubject(updatedSubject);
      if (!ok) return;
      advanceActionQueue(
        `Đã cập nhật môn "${updatedSubject.name}"${updatedSubject.code ? ` [${updatedSubject.code}]` : ''} (${updatedSubject.defaultPeriods} tiết).`
      );
      return;
    }

    if (pendingAction.type === 'delete_subject' && deleteSubjectPreview?.target) {
      const target = deleteSubjectPreview.target;
      onDeleteSubject(target.id);
      advanceActionQueue(`Đã xóa môn "${target.name}" khỏi danh mục gốc.`);
      return;
    }

    // 3. CLASS CRUD
    if (pendingAction.type === 'add_class' && classPreview) {
      if (!classPreview.school) {
        onNotify('Chưa có trường dạy. Vui lòng thêm trường ở Tab 4.');
        return;
      }

      let subjectToLink = classPreview.matchedSubject;
      if (!subjectToLink) {
        const createdSubj = onCreateSubject({
          name: classPreview.resolvedSubjName,
          ...(classPreview.resolvedSubjCode ? { code: classPreview.resolvedSubjCode } : {}),
          defaultPeriods: classPreview.totalPeriods,
        });
        if (!createdSubj) return;
        subjectToLink = createdSubj;
      }

      const finalClassCode =
        composeClassCode(classPreview.resolvedClassName, subjectToLink.code) ||
        classPreview.resolvedClassName;

      const slot: WeeklySlot = {
        id: createId('slot'),
        dayOfWeek: classPreview.dayOfWeek,
        room: classPreview.room,
        shift: classPreview.periodDetails.shift,
        startPeriod: classPreview.periodDetails.startPeriod,
        endPeriod: classPreview.periodDetails.endPeriod,
        startTime: classPreview.periodDetails.startTime,
        endTime: classPreview.periodDetails.endTime,
        periodCount: classPreview.periodDetails.periodCount,
        startDate: classPreview.startDate,
      };

      const newCourse: Course = {
        id: createId('course'),
        subjectId: subjectToLink.id,
        schoolId: classPreview.school.id,
        scheduleType: classPreview.scheduleType,
        name: subjectToLink.name,
        className: classPreview.resolvedClassName,
        classCode: finalClassCode,
        academicYear: classPreview.academicYear,
        semester: classPreview.semester,
        startDate: classPreview.startDate,
        totalPeriods: classPreview.totalPeriods,
        weeklySlots: [slot],
        createdAt: new Date().toISOString(),
      };

      const ok = onCreateCourse(newCourse);
      advanceActionQueue(
        ok
          ? `Đã tạo lớp ${newCourse.classCode} (${newCourse.name}) và rải lịch tự động.`
          : `Lịch lớp ${newCourse.classCode} có tiết trùng, vui lòng kiểm tra hộp thoại cảnh báo trùng lịch.`,
        !ok
      );
      return;
    }

    if (pendingAction.type === 'update_class' && updateClassPreview?.target) {
      const p = updateClassPreview;
      const target = p.target;
      const updatedCourse: Course = {
        ...target,
        ...(p.newSubject?.id ? { subjectId: p.newSubject.id } : {}),
        schoolId: p.nextSchool?.id ?? target.schoolId,
        scheduleType: p.nextScheduleType,
        name: p.nextSubjectName,
        className: p.nextClassName,
        classCode: p.nextClassCode,
        totalPeriods: p.nextTotalPeriods,
      };

      onUpdateCourseMeta(updatedCourse);

      let conflictTriggered = false;
      if (p.hasScheduleChange) {
        const baseSlots = target.weeklySlots.length > 0 ? target.weeklySlots : [];
        const newSlots: WeeklySlot[] =
          baseSlots.length > 0
            ? baseSlots.map((slot, idx) =>
                idx === 0
                  ? {
                      ...slot,
                      dayOfWeek: p.nextDayOfWeek,
                      room: p.nextRoom,
                      shift: p.nextPeriodDetails.shift,
                      startPeriod: p.nextPeriodDetails.startPeriod,
                      endPeriod: p.nextPeriodDetails.endPeriod,
                      startTime: p.nextPeriodDetails.startTime,
                      endTime: p.nextPeriodDetails.endTime,
                      periodCount: p.nextPeriodDetails.periodCount,
                    }
                  : p.args.room !== undefined
                  ? { ...slot, room: p.nextRoom }
                  : slot
              )
            : [
                {
                  id: createId('slot'),
                  dayOfWeek: p.nextDayOfWeek,
                  room: p.nextRoom,
                  shift: p.nextPeriodDetails.shift,
                  startPeriod: p.nextPeriodDetails.startPeriod,
                  endPeriod: p.nextPeriodDetails.endPeriod,
                  startTime: p.nextPeriodDetails.startTime,
                  endTime: p.nextPeriodDetails.endTime,
                  periodCount: p.nextPeriodDetails.periodCount,
                  startDate: todayISO,
                },
              ];

        const ok = onRescheduleCourse(target.id, todayISO, newSlots);
        if (!ok) conflictTriggered = true;
      }

      advanceActionQueue(
        conflictTriggered
          ? `Đã cập nhật lớp ${updatedCourse.classCode}, vui lòng xác nhận cảnh báo trùng lịch nếu cần.`
          : `Đã cập nhật thông tin lớp ${updatedCourse.classCode}.`,
        conflictTriggered
      );
      return;
    }

    if (pendingAction.type === 'delete_class' && deleteClassPreview?.target) {
      const target = deleteClassPreview.target;
      onDeleteCourse(target.id);
      advanceActionQueue(`Đã xóa lớp ${target.classCode} (${target.name}) và toàn bộ buổi dạy của lớp.`);
      return;
    }

    // 4. SESSION CRUD
    if (pendingAction.type === 'add_session' && sessionPreview) {
      if (!sessionPreview.school) {
        onNotify('Chưa có trường dạy. Vui lòng thêm trường ở Tab 4.');
        return;
      }

      const session: TeachingSession = {
        id: createId('ses'),
        courseId: null,
        schoolId: sessionPreview.school.id,
        scheduleType: sessionPreview.scheduleType,
        courseName: sessionPreview.courseName,
        classCode: sessionPreview.classCode,
        academicYear: sessionPreview.academicYear,
        semester: sessionPreview.semester,
        date: sessionPreview.date,
        room: sessionPreview.room,
        shift: sessionPreview.periodDetails.shift,
        startPeriod: sessionPreview.periodDetails.startPeriod,
        endPeriod: sessionPreview.periodDetails.endPeriod,
        periodCount: sessionPreview.periodDetails.periodCount,
        startTime: sessionPreview.periodDetails.startTime,
        endTime: sessionPreview.periodDetails.endTime,
        status: sessionPreview.status,
        isStandalone: true,
        ...(sessionPreview.note ? { note: sessionPreview.note } : {}),
      };

      const ok = onCreateStandalone(session);
      advanceActionQueue(
        ok
          ? `Đã thêm buổi dạy lẻ ${session.classCode} ngày ${formatDateVi(session.date)}.`
          : `Buổi dạy ${session.classCode} có tiết trùng, vui lòng kiểm tra cảnh báo trùng lịch.`,
        !ok
      );
      return;
    }

    if (pendingAction.type === 'update_session' && updateSessionPreview?.target) {
      const p = updateSessionPreview;
      const target = p.target;
      const term = inferAcademicTerm(p.nextDate);
      const updatedSession: TeachingSession = {
        ...target,
        date: p.nextDate,
        academicYear: target.courseId ? target.academicYear : term.academicYear,
        semester: target.courseId ? target.semester : term.semester,
        room: p.nextRoom,
        shift: p.nextPeriodDetails.shift,
        startPeriod: p.nextPeriodDetails.startPeriod,
        endPeriod: p.nextPeriodDetails.endPeriod,
        periodCount: p.nextPeriodDetails.periodCount,
        startTime: p.nextPeriodDetails.startTime,
        endTime: p.nextPeriodDetails.endTime,
        status: p.nextStatus,
        ...(p.nextNote ? { note: p.nextNote } : {}),
      };
      if (!p.nextNote) {
        delete updatedSession.note;
      }

      const ok = onUpdateSession(updatedSession, false);
      advanceActionQueue(
        ok
          ? `Đã cập nhật buổi dạy ${updatedSession.classCode} ngày ${formatDateVi(updatedSession.date)}.`
          : `Buổi dạy sau chỉnh sửa bị trùng tiết, vui lòng kiểm tra cảnh báo trùng lịch.`,
        !ok
      );
      return;
    }

    if (pendingAction.type === 'delete_session' && deleteSessionPreview?.target) {
      const target = deleteSessionPreview.target;
      onDeleteSession(target.id);
      advanceActionQueue(
        `Đã xóa buổi dạy ${target.classCode} ngày ${formatDateVi(target.date)} (${formatPeriodLabel(target.startPeriod, target.endPeriod)}).`
      );
    }
  };

  const handleCancelPendingAction = () => {
    setPendingActions([]);
    setBatchTotalCount(0);
    setQueuedNavAction(null);
    setMessages((prev) => [
      ...prev,
      {
        id: createId('msg'),
        role: 'assistant',
        text: 'Đã hủy thao tác vừa bóc tách. Bạn có thể nhập lệnh khác nhé.',
      },
    ]);
  };

  const stepBadge =
    batchTotalCount > 1 && pendingAction ? (
      <span className="rounded-md bg-slate-900/10 dark:bg-white/15 px-1.5 py-0.5 text-[10px] font-bold text-slate-700 dark:text-[#F4F4F5] tabular-nums">
        Thao tác {currentStepNumber}/{batchTotalCount}
      </span>
    ) : null;

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Trợ lý AI"
      subtitle="Ra lệnh tiếng Việt: Thêm / Sửa / Xóa dữ liệu & điều hướng nhanh"
      maxWidthClass="sm:max-w-xl"
      footer={
        hasUsableKey ? (
          <div className="space-y-1.5">
            {speechError && (
              <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400 leading-snug">
                {speechError}
              </p>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendCommand(inputText);
              }}
              className="flex items-center gap-1.5"
            >
              <input
                ref={inputRef}
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                disabled={loading}
                placeholder={
                  isListening
                    ? 'Đang nghe tiếng Việt...'
                    : 'VD: Đổi tên môn LTW, sửa phòng lớp 25ĐH7B, mở tab thống kê...'
                }
                aria-label="Nhập câu lệnh cho Trợ lý AI"
                className="min-w-0 flex-1 min-h-[42px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-xs sm:text-sm text-slate-900 dark:text-[#F4F4F5] placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />

              {speechSupported && (
                <button
                  type="button"
                  onClick={toggleVoiceInput}
                  disabled={loading}
                  aria-label={isListening ? 'Dừng nhập giọng nói' : 'Nhập bằng giọng nói tiếng Việt'}
                  title={isListening ? 'Đang nghe — bấm để dừng' : 'Nhập giọng nói tiếng Việt'}
                  className={`flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                    isListening
                      ? 'border-rose-500 bg-rose-600 text-white animate-pulse'
                      : 'border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#48484A]'
                  }`}
                >
                  {isListening ? (
                    <MicOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Mic className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              )}

              <button
                type="submit"
                disabled={loading || !inputText.trim()}
                aria-label="Gửi lệnh cho Trợ lý AI"
                className="flex h-[42px] px-3.5 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-blue-600 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 transition-colors cursor-pointer"
              >
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="h-4 w-4" aria-hidden="true" />
                )}
                <span className="hidden sm:inline">Gửi</span>
              </button>
            </form>
          </div>
        ) : null
      }
    >
      {!hasUsableKey ? (
        <div className="rounded-2xl border border-amber-200/80 dark:border-amber-500/30 bg-amber-50/85 dark:bg-amber-950/30 p-4 space-y-3">
          <div className="flex items-start gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300">
              <KeyRound className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="space-y-1 min-w-0">
              <p className="text-xs sm:text-sm font-semibold text-amber-950 dark:text-amber-100">
                {hasSavedKey
                  ? 'API Key đang được khóa hoặc chưa giải mã'
                  : 'Chưa cấu hình Gemini API Key cá nhân'}
              </p>
              <p className="text-xs text-amber-900/90 dark:text-amber-200/90 leading-relaxed">
                Vui lòng nhập và lưu Gemini API Key cá nhân của bạn trong mục{' '}
                <strong>Trợ lý AI</strong> ở <strong>Tab 4 (Cài đặt)</strong> để sử dụng tính năng này.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onJumpToApiKeySettings}
            className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 transition-colors cursor-pointer"
          >
            <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
            Đi tới cấu hình ở Tab 4
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Quick Example Prompts */}
          <div className="space-y-1.5">
            <p className="text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA]">
              Gợi ý câu lệnh nhanh:
            </p>
            <div className="flex flex-wrap gap-1.5">
              {EXAMPLE_PROMPTS.map((sample) => (
                <button
                  key={sample}
                  type="button"
                  disabled={loading}
                  onClick={() => void sendCommand(sample)}
                  className="rounded-xl border border-slate-200/90 dark:border-white/12 bg-white/80 dark:bg-[#3A3A3C]/70 px-2.5 py-1.5 text-left text-[11px] font-medium text-slate-700 dark:text-[#F4F4F5] hover:border-blue-300 hover:bg-blue-50/70 dark:hover:border-blue-500/40 dark:hover:bg-blue-950/30 transition-colors cursor-pointer"
                >
                  {sample}
                </button>
              ))}
            </div>
          </div>

          {/* Chat Transcript */}
          <div className="space-y-2.5">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[90%] rounded-2xl px-3 py-2 text-xs leading-relaxed ${
                    msg.role === 'user'
                      ? 'bg-blue-600 text-white rounded-br-md'
                      : msg.isError
                      ? 'border border-rose-200 dark:border-rose-900/60 bg-rose-50/85 dark:bg-rose-950/35 text-rose-800 dark:text-rose-200 rounded-bl-md'
                      : 'border border-slate-200/80 dark:border-white/10 bg-slate-100/85 dark:bg-[#3A3A3C]/85 text-slate-800 dark:text-[#F4F4F5] rounded-bl-md'
                  }`}
                >
                  {msg.role === 'assistant' && !msg.isError && (
                    <span className="mb-0.5 inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-blue-600 dark:text-blue-400">
                      <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                      Trợ lý AI
                    </span>
                  )}
                  <p>{msg.text}</p>
                  {msg.isError && msg.retryCommand && (
                    <div className="mt-2 flex items-center gap-2">
                      <button
                        type="button"
                        disabled={loading}
                        onClick={() => void sendCommand(msg.retryCommand!)}
                        className="inline-flex h-7 items-center gap-1 rounded-lg border border-rose-300 dark:border-rose-700/70 bg-white/90 dark:bg-[#2C2C2E]/90 px-2.5 text-[11px] font-semibold text-rose-700 dark:text-rose-200 hover:bg-rose-100/70 dark:hover:bg-rose-900/40 disabled:opacity-50 cursor-pointer"
                      >
                        Thử gửi lại
                      </button>
                      <button
                        type="button"
                        onClick={onJumpToApiKeySettings}
                        className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold text-rose-700 dark:text-rose-300 underline cursor-pointer"
                      >
                        Kiểm tra Key
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}

            {loading && (
              <div className="flex justify-start">
                <div className="inline-flex items-center gap-2 rounded-2xl rounded-bl-md border border-slate-200/80 dark:border-white/10 bg-slate-100/85 dark:bg-[#3A3A3C]/85 px-3 py-2 text-xs text-slate-600 dark:text-[#A1A1AA]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400" />
                  Đang phân tích câu lệnh...
                </div>
              </div>
            )}

            {/* 1. ADD SCHOOL */}
            {pendingAction?.type === 'add_school' && (
              <div className="rounded-2xl border border-blue-200 dark:border-blue-500/35 bg-blue-50/75 dark:bg-blue-950/30 p-3 space-y-2.5 animate-fade-in">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300">
                    <Building2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Thêm mới · Trường dạy
                  </span>
                  {stepBadge}
                </div>

                <div className="space-y-2.5 rounded-xl border border-white/80 dark:border-white/10 bg-white/90 dark:bg-[#2C2C2E]/90 p-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA] mb-1">
                      Tên trường / cơ sở giảng dạy
                    </label>
                    <input
                      type="text"
                      value={draftSchoolName}
                      onChange={(e) => setDraftSchoolName(e.target.value)}
                      className="w-full h-8 rounded-lg border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2.5 text-xs font-semibold text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none"
                    />
                  </div>

                  {(pendingAction.args.shortName || pendingAction.args.address) && (
                    <div className="space-y-1 text-[11px] text-slate-600 dark:text-[#A1A1AA]">
                      {pendingAction.args.shortName && (
                        <div className="flex items-center justify-between gap-2">
                          <span>Tên viết tắt:</span>
                          <span className="font-semibold text-slate-800 dark:text-[#F4F4F5]">
                            {pendingAction.args.shortName}
                          </span>
                        </div>
                      )}
                      {pendingAction.args.address && (
                        <div className="flex items-start justify-between gap-2">
                          <span className="shrink-0">Địa chỉ:</span>
                          <span className="font-medium text-right text-slate-800 dark:text-[#F4F4F5]">
                            {pendingAction.args.address}
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA]">
                      Màu nhận diện:
                    </span>
                    <div className="flex items-center gap-1.5">
                      {SCHOOL_COLOR_PALETTE.map((c) => {
                        const active = draftSchoolColor === c.hex;
                        return (
                          <button
                            key={c.hex}
                            type="button"
                            onClick={() => setDraftSchoolColor(c.hex)}
                            aria-label={`Chọn màu ${c.name}`}
                            className={`h-5 w-5 rounded-full transition-transform cursor-pointer ${
                              active
                                ? 'ring-2 ring-blue-500 ring-offset-1 dark:ring-offset-[#2C2C2E] scale-110'
                                : 'opacity-80 hover:opacity-100'
                            }`}
                            style={{ backgroundColor: c.hex }}
                          />
                        );
                      })}
                    </div>
                  </div>
                </div>

                {duplicateSchoolMatch && (
                  <div className="flex items-start gap-1.5 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/90 dark:bg-amber-950/35 px-2.5 py-2 text-[11px] text-amber-800 dark:text-amber-200">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>
                      Trường &ldquo;{duplicateSchoolMatch.name}&rdquo; đã có sẵn trong danh sách.
                    </span>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={handleCancelPendingAction}
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] text-xs font-semibold text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#48484A] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={!draftSchoolName.trim() || Boolean(duplicateSchoolMatch)}
                    onClick={handleConfirmPendingAction}
                    className="inline-flex h-9 flex-[1.4] items-center justify-center gap-1 rounded-xl bg-blue-600 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    Xác nhận thực hiện
                  </button>
                </div>
              </div>
            )}

            {/* 2. UPDATE SCHOOL */}
            {pendingAction?.type === 'update_school' && updateSchoolPreview && (
              <div className="rounded-2xl border border-amber-200 dark:border-amber-500/35 bg-amber-50/75 dark:bg-amber-950/25 p-3 space-y-2.5 animate-fade-in">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
                    <Pencil className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Cập nhật · Trường dạy
                  </span>
                  {stepBadge}
                </div>

                {!updateSchoolPreview.target ? (
                  <div className="flex items-start gap-1.5 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50/90 dark:bg-rose-950/35 px-2.5 py-2 text-[11px] text-rose-700 dark:text-rose-200">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>
                      Không tìm thấy trường &ldquo;{updateSchoolPreview.args.targetName || updateSchoolPreview.args.targetId || 'cần sửa'}&rdquo; trong danh sách.
                    </span>
                  </div>
                ) : (
                  <div className="space-y-2.5 rounded-xl border border-white/80 dark:border-white/10 bg-white/90 dark:bg-[#2C2C2E]/90 p-2.5">
                    <DiffRow
                      label="Tên trường"
                      before={updateSchoolPreview.target.name}
                      after={draftSchoolName.trim() || updateSchoolPreview.target.name}
                    />
                    <div>
                      <label className="block text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA] mb-1">
                        Chỉnh tên mới
                      </label>
                      <input
                        type="text"
                        value={draftSchoolName}
                        onChange={(e) => setDraftSchoolName(e.target.value)}
                        className="w-full h-8 rounded-lg border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2.5 text-xs font-semibold text-slate-900 dark:text-[#F4F4F5] focus:border-amber-500 focus:outline-none"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA]">
                        Màu nhận diện:
                      </span>
                      <div className="flex items-center gap-1.5">
                        {SCHOOL_COLOR_PALETTE.map((c) => {
                          const active = draftSchoolColor === c.hex;
                          return (
                            <button
                              key={c.hex}
                              type="button"
                              onClick={() => setDraftSchoolColor(c.hex)}
                              aria-label={`Chọn màu ${c.name}`}
                              className={`h-5 w-5 rounded-full transition-transform cursor-pointer ${
                                active
                                  ? 'ring-2 ring-amber-500 ring-offset-1 dark:ring-offset-[#2C2C2E] scale-110'
                                  : 'opacity-80 hover:opacity-100'
                              }`}
                              style={{ backgroundColor: c.hex }}
                            />
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {duplicateSchoolMatch && (
                  <div className="flex items-start gap-1.5 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50/90 dark:bg-rose-950/35 px-2.5 py-2 text-[11px] text-rose-700 dark:text-rose-200">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>Tên trường bị trùng với &ldquo;{duplicateSchoolMatch.name}&rdquo;.</span>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={handleCancelPendingAction}
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] text-xs font-semibold text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#48484A] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={
                      !updateSchoolPreview.target ||
                      !draftSchoolName.trim() ||
                      Boolean(duplicateSchoolMatch)
                    }
                    onClick={handleConfirmPendingAction}
                    className="inline-flex h-9 flex-[1.4] items-center justify-center gap-1 rounded-xl bg-amber-600 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    Xác nhận thực hiện
                  </button>
                </div>
              </div>
            )}

            {/* 3. DELETE SCHOOL */}
            {pendingAction?.type === 'delete_school' && deleteSchoolPreview && (
              <div className="rounded-2xl border border-rose-300 dark:border-rose-500/45 bg-rose-50/85 dark:bg-rose-950/30 p-3 space-y-2.5 animate-fade-in">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300">
                    <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Cảnh báo · Xóa trường dạy
                  </span>
                  {stepBadge}
                </div>

                {!deleteSchoolPreview.target ? (
                  <div className="flex items-start gap-1.5 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-white/85 dark:bg-[#2C2C2E]/90 px-2.5 py-2 text-[11px] text-rose-700 dark:text-rose-200">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>
                      Không tìm thấy trường &ldquo;{deleteSchoolPreview.args.targetName}&rdquo;.
                    </span>
                  </div>
                ) : (
                  <div className="space-y-2 rounded-xl border border-white/80 dark:border-white/10 bg-white/90 dark:bg-[#2C2C2E]/90 p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-[#A1A1AA]">Trường cần xóa:</span>
                      <span className="inline-flex items-center gap-1.5 font-bold text-rose-700 dark:text-rose-300">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: deleteSchoolPreview.target.color }}
                        />
                        {deleteSchoolPreview.target.name}
                      </span>
                    </div>
                    {deleteSchoolPreview.inUse ? (
                      <div className="flex items-start gap-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 px-2 py-1.5 text-[11px] text-amber-800 dark:text-amber-200">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                        <span>
                          Trường đang có {deleteSchoolPreview.linkedCoursesCount} lớp và{' '}
                          {deleteSchoolPreview.linkedSessionsCount} buổi dạy nên không thể xóa.
                        </span>
                      </div>
                    ) : (
                      <p className="text-[11px] text-rose-700/90 dark:text-rose-300/90">
                        Hành động này sẽ xóa trường dạy khỏi danh sách (không thể hoàn tác).
                      </p>
                    )}
                  </div>
                )}

                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={handleCancelPendingAction}
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] text-xs font-semibold text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#48484A] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={!deleteSchoolPreview.target || deleteSchoolPreview.inUse}
                    onClick={handleConfirmPendingAction}
                    className="inline-flex h-9 flex-[1.4] items-center justify-center gap-1 rounded-xl bg-rose-600 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Xác nhận xóa
                  </button>
                </div>
              </div>
            )}

            {/* 4. ADD SUBJECT */}
            {pendingAction?.type === 'add_subject' && (
              <div className="rounded-2xl border border-blue-200 dark:border-blue-500/35 bg-blue-50/75 dark:bg-blue-950/30 p-3 space-y-2.5 animate-fade-in">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300">
                    <BookOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Thêm mới · Môn học
                  </span>
                  {stepBadge}
                </div>

                {/* Live Summary Preview */}
                <div className="rounded-xl border border-blue-200/80 dark:border-blue-500/30 bg-white/95 dark:bg-[#2C2C2E] px-2.5 py-2 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-xs font-semibold text-slate-900 dark:text-[#F4F4F5] break-words">
                      {formatSubjectName(draftSubjName) || 'Chưa nhập tên môn'}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`inline-flex items-center rounded-md px-1.5 py-0.5 font-mono text-[10.5px] font-semibold ${
                          formatSubjectCode(draftSubjCode)
                            ? 'bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-300'
                            : 'bg-slate-100 dark:bg-white/10 text-slate-500 dark:text-[#A1A1AA]'
                        }`}
                      >
                        {formatSubjectCode(draftSubjCode) || 'CHƯA CÓ MÃ'}
                      </span>
                      <span className="inline-flex items-center rounded-md bg-slate-100 dark:bg-white/10 px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums text-slate-700 dark:text-[#D4D4D8]">
                        {Number(draftSubjPeriods) > 0 ? Math.round(Number(draftSubjPeriods)) : 45} tiết
                      </span>
                    </div>
                  </div>
                </div>

                <div className="space-y-2 rounded-xl border border-white/80 dark:border-white/10 bg-white/90 dark:bg-[#2C2C2E]/90 p-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA] mb-1">
                      Tên môn học <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      value={draftSubjName}
                      onChange={(e) => setDraftSubjName(e.target.value)}
                      placeholder="VD: Lập trình Web"
                      className="w-full h-8 rounded-lg border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2.5 text-xs font-semibold text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA] mb-1">
                        Mã môn học
                      </label>
                      <input
                        type="text"
                        value={draftSubjCode}
                        onChange={(e) =>
                          setDraftSubjCode(e.target.value.toLocaleUpperCase('vi'))
                        }
                        placeholder="VD: LTW"
                        className="w-full h-8 rounded-lg border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2.5 text-xs font-semibold uppercase text-blue-700 dark:text-blue-300 focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA] mb-1">
                        Số tiết <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={500}
                        value={draftSubjPeriods}
                        onChange={(e) => setDraftSubjPeriods(e.target.value)}
                        className="w-full h-8 rounded-lg border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2.5 text-xs font-semibold tabular-nums text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                  </div>
                </div>

                {duplicateSubjectMatch && (
                  <div className="flex items-start gap-1.5 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/90 dark:bg-amber-950/35 px-2.5 py-2 text-[11px] text-amber-800 dark:text-amber-200">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>
                      Môn học &ldquo;{duplicateSubjectMatch.name}&rdquo; đã có sẵn trong danh mục.
                    </span>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={handleCancelPendingAction}
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] text-xs font-semibold text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#48484A] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={!draftSubjName.trim() || Boolean(duplicateSubjectMatch)}
                    onClick={handleConfirmPendingAction}
                    className="inline-flex h-9 flex-[1.4] items-center justify-center gap-1 rounded-xl bg-blue-600 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    Xác nhận lưu
                  </button>
                </div>
              </div>
            )}

            {/* 5. UPDATE SUBJECT */}
            {pendingAction?.type === 'update_subject' && updateSubjectPreview && (
              <div className="rounded-2xl border border-amber-200 dark:border-amber-500/35 bg-amber-50/75 dark:bg-amber-950/25 p-3 space-y-2.5 animate-fade-in">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
                    <Pencil className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Cập nhật · Môn học
                  </span>
                  {stepBadge}
                </div>

                {!updateSubjectPreview.target ? (
                  <div className="flex items-start gap-1.5 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50/90 dark:bg-rose-950/35 px-2.5 py-2 text-[11px] text-rose-700 dark:text-rose-200">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>
                      Không tìm thấy môn học &ldquo;{updateSubjectPreview.args.targetName || updateSubjectPreview.args.targetId || 'cần sửa'}&rdquo; trong danh mục.
                    </span>
                  </div>
                ) : (
                  <div className="space-y-2 rounded-xl border border-white/80 dark:border-white/10 bg-white/90 dark:bg-[#2C2C2E]/90 p-2.5">
                    <DiffRow
                      label="Tên môn"
                      before={updateSubjectPreview.target.name}
                      after={formatSubjectName(draftSubjName) || updateSubjectPreview.target.name}
                    />
                    <DiffRow
                      label="Mã môn"
                      before={updateSubjectPreview.target.code || 'Chưa có'}
                      after={formatSubjectCode(draftSubjCode) || 'Chưa có'}
                    />
                    <DiffRow
                      label="Số tiết"
                      before={`${updateSubjectPreview.target.defaultPeriods} tiết`}
                      after={`${Number(draftSubjPeriods) || updateSubjectPreview.target.defaultPeriods} tiết`}
                    />

                    <div className="pt-1.5 border-t border-slate-100 dark:border-[#3F3F42] space-y-2">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA] mb-1">
                          Tên môn học
                        </label>
                        <input
                          type="text"
                          value={draftSubjName}
                          onChange={(e) => setDraftSubjName(e.target.value)}
                          className="w-full h-8 rounded-lg border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2.5 text-xs font-semibold text-slate-900 dark:text-[#F4F4F5] focus:border-amber-500 focus:outline-none"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA] mb-1">
                            Mã môn học
                          </label>
                          <input
                            type="text"
                            value={draftSubjCode}
                            onChange={(e) =>
                              setDraftSubjCode(e.target.value.toLocaleUpperCase('vi'))
                            }
                            className="w-full h-8 rounded-lg border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2.5 text-xs font-semibold uppercase text-blue-700 dark:text-blue-300 focus:border-amber-500 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA] mb-1">
                            Số tiết
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={500}
                            value={draftSubjPeriods}
                            onChange={(e) => setDraftSubjPeriods(e.target.value)}
                            className="w-full h-8 rounded-lg border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2.5 text-xs font-semibold tabular-nums text-slate-900 dark:text-[#F4F4F5] focus:border-amber-500 focus:outline-none"
                          />
                        </div>
                      </div>
                    </div>

                    {formatSubjectCode(draftSubjCode) !==
                      formatSubjectCode(updateSubjectPreview.target.code) &&
                      updateSubjectPreview.linkedClassesCount > 0 && (
                        <p className="text-[11px] text-amber-700 dark:text-amber-300">
                          Sẽ tự động đồng bộ mã môn mới cho {updateSubjectPreview.linkedClassesCount} lớp đang liên kết.
                        </p>
                      )}
                  </div>
                )}

                {duplicateSubjectMatch && (
                  <div className="flex items-start gap-1.5 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50/90 dark:bg-rose-950/35 px-2.5 py-2 text-[11px] text-rose-700 dark:text-rose-200">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>Tên môn bị trùng với &ldquo;{duplicateSubjectMatch.name}&rdquo;.</span>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={handleCancelPendingAction}
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] text-xs font-semibold text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#48484A] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={
                      !updateSubjectPreview.target ||
                      !draftSubjName.trim() ||
                      Boolean(duplicateSubjectMatch)
                    }
                    onClick={handleConfirmPendingAction}
                    className="inline-flex h-9 flex-[1.4] items-center justify-center gap-1 rounded-xl bg-amber-600 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    Xác nhận thực hiện
                  </button>
                </div>
              </div>
            )}

            {/* 6. DELETE SUBJECT */}
            {pendingAction?.type === 'delete_subject' && deleteSubjectPreview && (
              <div className="rounded-2xl border border-rose-300 dark:border-rose-500/45 bg-rose-50/85 dark:bg-rose-950/30 p-3 space-y-2.5 animate-fade-in">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300">
                    <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Cảnh báo · Xóa môn học
                  </span>
                  {stepBadge}
                </div>

                {!deleteSubjectPreview.target ? (
                  <div className="flex items-start gap-1.5 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-white/85 dark:bg-[#2C2C2E]/90 px-2.5 py-2 text-[11px] text-rose-700 dark:text-rose-200">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>
                      Không tìm thấy môn học &ldquo;{deleteSubjectPreview.args.targetName}&rdquo;.
                    </span>
                  </div>
                ) : (
                  <div className="space-y-1.5 rounded-xl border border-white/80 dark:border-white/10 bg-white/90 dark:bg-[#2C2C2E]/90 p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-[#A1A1AA]">Môn cần xóa:</span>
                      <span className="font-bold text-rose-700 dark:text-rose-300 text-right">
                        {deleteSubjectPreview.target.name}
                        {deleteSubjectPreview.target.code
                          ? ` [${deleteSubjectPreview.target.code}]`
                          : ''}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-[#A1A1AA]">Số tiết mặc định:</span>
                      <span className="font-semibold tabular-nums text-slate-800 dark:text-[#F4F4F5]">
                        {deleteSubjectPreview.target.defaultPeriods} tiết
                      </span>
                    </div>
                    {deleteSubjectPreview.linkedClassesCount > 0 ? (
                      <div className="flex items-start gap-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 px-2 py-1.5 text-[11px] text-amber-800 dark:text-amber-200">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                        <span>
                          Đang có {deleteSubjectPreview.linkedClassesCount} lớp liên kết môn này (các lớp giữ nguyên, chỉ gỡ khỏi danh mục gốc).
                        </span>
                      </div>
                    ) : (
                      <p className="text-[11px] text-rose-700/90 dark:text-rose-300/90">
                        Môn học này sẽ bị xóa khỏi danh mục gốc (không thể hoàn tác).
                      </p>
                    )}
                  </div>
                )}

                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={handleCancelPendingAction}
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] text-xs font-semibold text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#48484A] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={!deleteSubjectPreview.target}
                    onClick={handleConfirmPendingAction}
                    className="inline-flex h-9 flex-[1.4] items-center justify-center gap-1 rounded-xl bg-rose-600 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Xác nhận xóa
                  </button>
                </div>
              </div>
            )}

            {/* 7. ADD CLASS */}
            {pendingAction?.type === 'add_class' && classPreview && (
              <div className="rounded-2xl border border-blue-200 dark:border-blue-500/35 bg-blue-50/75 dark:bg-blue-950/30 p-3 space-y-2.5 animate-fade-in">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300">
                    <GraduationCap className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Thêm mới · Lớp học
                  </span>
                  <div className="flex items-center gap-1.5">
                    {stepBadge}
                    <span className="rounded-md bg-blue-600 px-2 py-0.5 text-[11px] font-bold text-white">
                      {classPreview.composedCode || classPreview.resolvedClassName}
                    </span>
                  </div>
                </div>

                <div className="space-y-1.5 rounded-xl border border-white/80 dark:border-white/10 bg-white/90 dark:bg-[#2C2C2E]/90 p-2.5 text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500 dark:text-[#A1A1AA]">Môn học:</span>
                    <span className="font-semibold text-slate-900 dark:text-[#F4F4F5] text-right">
                      {classPreview.resolvedSubjName}
                      {classPreview.resolvedSubjCode ? ` (${classPreview.resolvedSubjCode})` : ''}
                      {!classPreview.matchedSubject && ' · Sẽ tạo môn mới'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500 dark:text-[#A1A1AA]">Tổng số tiết:</span>
                    <span className="font-semibold tabular-nums text-slate-900 dark:text-[#F4F4F5]">
                      {classPreview.totalPeriods} tiết
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500 dark:text-[#A1A1AA]">Lịch hàng tuần:</span>
                    <span className="font-medium text-slate-800 dark:text-[#F4F4F5] text-right">
                      {getDayLabel(classPreview.dayOfWeek)} ·{' '}
                      {SHIFT_MAP[classPreview.periodDetails.shift].label} ·{' '}
                      {formatPeriodLabel(
                        classPreview.periodDetails.startPeriod,
                        classPreview.periodDetails.endPeriod
                      )}
                      {classPreview.room ? ` · P.${classPreview.room}` : ''}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500 dark:text-[#A1A1AA]">Bắt đầu:</span>
                    <span className="font-medium tabular-nums text-slate-800 dark:text-[#F4F4F5]">
                      {formatDateVi(classPreview.startDate)} ·{' '}
                      {getSemesterLabel(classPreview.semester)} ({classPreview.academicYear})
                    </span>
                  </div>

                  {schools.length > 0 && (
                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-[#3F3F42]">
                      <span className="text-slate-500 dark:text-[#A1A1AA] shrink-0">
                        Trường dạy:
                      </span>
                      <select
                        value={selectedSchoolId}
                        onChange={(e) => setSelectedSchoolId(e.target.value)}
                        aria-label="Chọn trường dạy"
                        className="min-w-0 max-w-[190px] h-7 rounded-lg border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2 text-xs font-medium text-slate-800 dark:text-[#F4F4F5]"
                      >
                        {schools.map((sc) => (
                          <option key={sc.id} value={sc.id}>
                            {sc.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                {!classPreview.school && (
                  <div className="rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/90 dark:bg-amber-950/35 p-2.5 text-[11px] text-amber-800 dark:text-amber-200 space-y-1.5">
                    <p>Bạn chưa khai báo trường dạy nào. Hãy thêm trường ở Tab 4 trước.</p>
                    <button
                      type="button"
                      onClick={onJumpToSchoolSettings}
                      className="font-semibold underline cursor-pointer"
                    >
                      Đi tới Tab 4 thêm trường dạy
                    </button>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={handleCancelPendingAction}
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] text-xs font-semibold text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#48484A] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={!classPreview.school}
                    onClick={handleConfirmPendingAction}
                    className="inline-flex h-9 flex-[1.4] items-center justify-center gap-1 rounded-xl bg-blue-600 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    Xác nhận thực hiện
                  </button>
                </div>
              </div>
            )}

            {/* 8. UPDATE CLASS */}
            {pendingAction?.type === 'update_class' && updateClassPreview && (
              <div className="rounded-2xl border border-amber-200 dark:border-amber-500/35 bg-amber-50/75 dark:bg-amber-950/25 p-3 space-y-2.5 animate-fade-in">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
                    <Pencil className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Cập nhật · Lớp học
                  </span>
                  <div className="flex items-center gap-1.5">
                    {stepBadge}
                    {updateClassPreview.target && (
                      <span className="rounded-md bg-amber-600 px-2 py-0.5 text-[11px] font-bold text-white">
                        {updateClassPreview.nextClassCode}
                      </span>
                    )}
                  </div>
                </div>

                {!updateClassPreview.target ? (
                  <div className="flex items-start gap-1.5 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50/90 dark:bg-rose-950/35 px-2.5 py-2 text-[11px] text-rose-700 dark:text-rose-200">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>
                      Không tìm thấy lớp học &ldquo;
                      {updateClassPreview.args.targetClassCode ||
                        updateClassPreview.args.targetClassName ||
                        updateClassPreview.args.targetId ||
                        'cần sửa'}
                      &rdquo;.
                    </span>
                  </div>
                ) : (
                  <div className="space-y-1.5 rounded-xl border border-white/80 dark:border-white/10 bg-white/90 dark:bg-[#2C2C2E]/90 p-2.5">
                    <DiffRow
                      label="Mã lớp"
                      before={updateClassPreview.target.classCode}
                      after={updateClassPreview.nextClassCode}
                    />
                    <DiffRow
                      label="Môn học"
                      before={updateClassPreview.target.name}
                      after={updateClassPreview.nextSubjectName}
                    />
                    <DiffRow
                      label="Tổng số tiết"
                      before={`${updateClassPreview.target.totalPeriods} tiết`}
                      after={`${updateClassPreview.nextTotalPeriods} tiết`}
                    />
                    {updateClassPreview.oldSchool && updateClassPreview.nextSchool && (
                      <DiffRow
                        label="Trường dạy"
                        before={updateClassPreview.oldSchool.name}
                        after={updateClassPreview.nextSchool.name}
                      />
                    )}
                    {updateClassPreview.hasScheduleChange && (
                      <DiffRow
                        label="Lịch / Phòng"
                        before={`${getDayLabel(
                          updateClassPreview.baseSlot?.dayOfWeek ??
                            getDayOfWeek(updateClassPreview.target.startDate)
                        )} · ${formatPeriodLabel(
                          updateClassPreview.baseSlot?.startPeriod ?? 1,
                          updateClassPreview.baseSlot?.endPeriod ?? 3
                        )}${
                          updateClassPreview.baseSlot?.room
                            ? ` · P.${updateClassPreview.baseSlot.room}`
                            : ''
                        }`}
                        after={`${getDayLabel(updateClassPreview.nextDayOfWeek)} · ${formatPeriodLabel(
                          updateClassPreview.nextPeriodDetails.startPeriod,
                          updateClassPreview.nextPeriodDetails.endPeriod
                        )}${
                          updateClassPreview.nextRoom
                            ? ` · P.${updateClassPreview.nextRoom}`
                            : ''
                        }`}
                      />
                    )}
                  </div>
                )}

                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={handleCancelPendingAction}
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] text-xs font-semibold text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#48484A] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={!updateClassPreview.target}
                    onClick={handleConfirmPendingAction}
                    className="inline-flex h-9 flex-[1.4] items-center justify-center gap-1 rounded-xl bg-amber-600 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    Xác nhận thực hiện
                  </button>
                </div>
              </div>
            )}

            {/* 9. DELETE CLASS */}
            {pendingAction?.type === 'delete_class' && deleteClassPreview && (
              <div className="rounded-2xl border border-rose-300 dark:border-rose-500/45 bg-rose-50/85 dark:bg-rose-950/30 p-3 space-y-2.5 animate-fade-in">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300">
                    <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Cảnh báo · Xóa lớp học
                  </span>
                  {stepBadge}
                </div>

                {!deleteClassPreview.target ? (
                  <div className="flex items-start gap-1.5 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-white/85 dark:bg-[#2C2C2E]/90 px-2.5 py-2 text-[11px] text-rose-700 dark:text-rose-200">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>
                      Không tìm thấy lớp học &ldquo;
                      {deleteClassPreview.args.targetClassCode ||
                        deleteClassPreview.args.targetClassName ||
                        deleteClassPreview.args.targetId ||
                        'cần xóa'}
                      &rdquo;.
                    </span>
                  </div>
                ) : (
                  <div className="space-y-1.5 rounded-xl border border-white/80 dark:border-white/10 bg-white/90 dark:bg-[#2C2C2E]/90 p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-[#A1A1AA]">Mã lớp:</span>
                      <span className="font-bold text-rose-700 dark:text-rose-300">
                        {deleteClassPreview.target.classCode}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-[#A1A1AA]">Môn học:</span>
                      <span className="font-medium text-slate-800 dark:text-[#F4F4F5] text-right">
                        {deleteClassPreview.target.name}
                      </span>
                    </div>
                    <div className="flex items-start gap-1.5 rounded-lg bg-rose-100/80 dark:bg-rose-900/35 px-2 py-1.5 text-[11px] text-rose-800 dark:text-rose-200">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                      <span>
                        Toàn bộ {deleteClassPreview.sessionCount} buổi dạy của lớp này sẽ bị xóa vĩnh viễn.
                      </span>
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={handleCancelPendingAction}
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] text-xs font-semibold text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#48484A] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={!deleteClassPreview.target}
                    onClick={handleConfirmPendingAction}
                    className="inline-flex h-9 flex-[1.4] items-center justify-center gap-1 rounded-xl bg-rose-600 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Xác nhận xóa
                  </button>
                </div>
              </div>
            )}

            {/* 10. ADD SESSION */}
            {pendingAction?.type === 'add_session' && sessionPreview && (
              <div className="rounded-2xl border border-blue-200 dark:border-blue-500/35 bg-blue-50/75 dark:bg-blue-950/30 p-3 space-y-2.5 animate-fade-in">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300">
                    <CalendarPlus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Thêm mới · Buổi dạy lẻ
                  </span>
                  <div className="flex items-center gap-1.5">
                    {stepBadge}
                    <span className="rounded-md bg-blue-600 px-2 py-0.5 text-[11px] font-bold text-white">
                      {sessionPreview.classCode}
                    </span>
                  </div>
                </div>

                <div className="space-y-1.5 rounded-xl border border-white/80 dark:border-white/10 bg-white/90 dark:bg-[#2C2C2E]/90 p-2.5 text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500 dark:text-[#A1A1AA]">Môn học:</span>
                    <span className="font-semibold text-slate-900 dark:text-[#F4F4F5] text-right">
                      {sessionPreview.courseName}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500 dark:text-[#A1A1AA]">Ngày dạy:</span>
                    <span className="font-semibold tabular-nums text-slate-900 dark:text-[#F4F4F5]">
                      {formatDateVi(sessionPreview.date)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500 dark:text-[#A1A1AA]">Thời gian:</span>
                    <span className="font-medium text-slate-800 dark:text-[#F4F4F5] text-right">
                      {SHIFT_MAP[sessionPreview.periodDetails.shift].label} ·{' '}
                      {formatPeriodLabel(
                        sessionPreview.periodDetails.startPeriod,
                        sessionPreview.periodDetails.endPeriod
                      )}{' '}
                      ({sessionPreview.periodDetails.startTime}–
                      {sessionPreview.periodDetails.endTime})
                    </span>
                  </div>
                  {sessionPreview.room && (
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500 dark:text-[#A1A1AA]">Phòng học:</span>
                      <span className="font-medium text-slate-800 dark:text-[#F4F4F5]">
                        {sessionPreview.room}
                      </span>
                    </div>
                  )}
                  {sessionPreview.status !== 'scheduled' && (
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500 dark:text-[#A1A1AA]">Trạng thái:</span>
                      <span className="font-semibold text-blue-700 dark:text-blue-300">
                        {formatStatusLabel(sessionPreview.status)}
                      </span>
                    </div>
                  )}
                  {sessionPreview.note && (
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500 dark:text-[#A1A1AA]">Ghi chú:</span>
                      <span className="font-medium text-slate-800 dark:text-[#F4F4F5] text-right">
                        {sessionPreview.note}
                      </span>
                    </div>
                  )}

                  {schools.length > 0 && (
                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-[#3F3F42]">
                      <span className="text-slate-500 dark:text-[#A1A1AA] shrink-0">
                        Trường dạy:
                      </span>
                      <select
                        value={selectedSchoolId}
                        onChange={(e) => setSelectedSchoolId(e.target.value)}
                        aria-label="Chọn trường dạy"
                        className="min-w-0 max-w-[190px] h-7 rounded-lg border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2 text-xs font-medium text-slate-800 dark:text-[#F4F4F5]"
                      >
                        {schools.map((sc) => (
                          <option key={sc.id} value={sc.id}>
                            {sc.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                {!sessionPreview.school && (
                  <div className="rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/90 dark:bg-amber-950/35 p-2.5 text-[11px] text-amber-800 dark:text-amber-200 space-y-1.5">
                    <p>Bạn chưa khai báo trường dạy nào. Hãy thêm trường ở Tab 4 trước.</p>
                    <button
                      type="button"
                      onClick={onJumpToSchoolSettings}
                      className="font-semibold underline cursor-pointer"
                    >
                      Đi tới Tab 4 thêm trường dạy
                    </button>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={handleCancelPendingAction}
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] text-xs font-semibold text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#48484A] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={!sessionPreview.school}
                    onClick={handleConfirmPendingAction}
                    className="inline-flex h-9 flex-[1.4] items-center justify-center gap-1 rounded-xl bg-blue-600 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    Xác nhận thực hiện
                  </button>
                </div>
              </div>
            )}

            {/* 11. UPDATE SESSION */}
            {pendingAction?.type === 'update_session' && updateSessionPreview && (
              <div className="rounded-2xl border border-amber-200 dark:border-amber-500/35 bg-amber-50/75 dark:bg-amber-950/25 p-3 space-y-2.5 animate-fade-in">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
                    <CalendarCog className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Cập nhật · Buổi dạy
                  </span>
                  <div className="flex items-center gap-1.5">
                    {stepBadge}
                    {updateSessionPreview.target && (
                      <span className="rounded-md bg-amber-600 px-2 py-0.5 text-[11px] font-bold text-white">
                        {updateSessionPreview.target.classCode}
                      </span>
                    )}
                  </div>
                </div>

                {!updateSessionPreview.target ? (
                  <div className="flex items-start gap-1.5 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50/90 dark:bg-rose-950/35 px-2.5 py-2 text-[11px] text-rose-700 dark:text-rose-200">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>
                      Không tìm thấy buổi dạy phù hợp (
                      {updateSessionPreview.args.classCode ||
                        updateSessionPreview.args.courseName ||
                        ''}
                      {updateSessionPreview.args.matchDate
                        ? ` · ${formatDateVi(updateSessionPreview.args.matchDate)}`
                        : ''}
                      ).
                    </span>
                  </div>
                ) : (
                  <div className="space-y-1.5 rounded-xl border border-white/80 dark:border-white/10 bg-white/90 dark:bg-[#2C2C2E]/90 p-2.5">
                    <div className="flex justify-between gap-2 text-xs">
                      <span className="text-slate-500 dark:text-[#A1A1AA]">Lớp / Môn:</span>
                      <span className="font-semibold text-slate-900 dark:text-[#F4F4F5] text-right">
                        {updateSessionPreview.target.classCode} ·{' '}
                        {updateSessionPreview.target.courseName}
                      </span>
                    </div>
                    <DiffRow
                      label="Ngày dạy"
                      before={formatDateVi(updateSessionPreview.target.date)}
                      after={formatDateVi(updateSessionPreview.nextDate)}
                    />
                    <DiffRow
                      label="Tiết học"
                      before={`${SHIFT_MAP[updateSessionPreview.target.shift].label} · ${formatPeriodLabel(
                        updateSessionPreview.target.startPeriod,
                        updateSessionPreview.target.endPeriod
                      )}`}
                      after={`${SHIFT_MAP[updateSessionPreview.nextPeriodDetails.shift].label} · ${formatPeriodLabel(
                        updateSessionPreview.nextPeriodDetails.startPeriod,
                        updateSessionPreview.nextPeriodDetails.endPeriod
                      )}`}
                    />
                    <DiffRow
                      label="Phòng học"
                      before={updateSessionPreview.target.room || 'Chưa có'}
                      after={updateSessionPreview.nextRoom || 'Chưa có'}
                    />
                    <DiffRow
                      label="Trạng thái"
                      before={formatStatusLabel(updateSessionPreview.target.status)}
                      after={formatStatusLabel(updateSessionPreview.nextStatus)}
                    />
                    {(updateSessionPreview.target.note || updateSessionPreview.nextNote) && (
                      <DiffRow
                        label="Ghi chú"
                        before={updateSessionPreview.target.note || 'Trống'}
                        after={updateSessionPreview.nextNote || 'Trống'}
                      />
                    )}
                  </div>
                )}

                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={handleCancelPendingAction}
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] text-xs font-semibold text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#48484A] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={!updateSessionPreview.target}
                    onClick={handleConfirmPendingAction}
                    className="inline-flex h-9 flex-[1.4] items-center justify-center gap-1 rounded-xl bg-amber-600 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    Xác nhận thực hiện
                  </button>
                </div>
              </div>
            )}

            {/* 12. DELETE SESSION */}
            {pendingAction?.type === 'delete_session' && deleteSessionPreview && (
              <div className="rounded-2xl border border-rose-300 dark:border-rose-500/45 bg-rose-50/85 dark:bg-rose-950/30 p-3 space-y-2.5 animate-fade-in">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300">
                    <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Cảnh báo · Xóa buổi dạy
                  </span>
                  {stepBadge}
                </div>

                {!deleteSessionPreview.target ? (
                  <div className="flex items-start gap-1.5 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-white/85 dark:bg-[#2C2C2E]/90 px-2.5 py-2 text-[11px] text-rose-700 dark:text-rose-200">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>
                      Không tìm thấy buổi dạy phù hợp (
                      {deleteSessionPreview.args.classCode ||
                        deleteSessionPreview.args.courseName ||
                        ''}
                      {deleteSessionPreview.args.date
                        ? ` · ${formatDateVi(deleteSessionPreview.args.date)}`
                        : ''}
                      ).
                    </span>
                  </div>
                ) : (
                  <div className="space-y-1.5 rounded-xl border border-white/80 dark:border-white/10 bg-white/90 dark:bg-[#2C2C2E]/90 p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-[#A1A1AA]">Lớp / Môn:</span>
                      <span className="font-bold text-rose-700 dark:text-rose-300 text-right">
                        {deleteSessionPreview.target.classCode} ·{' '}
                        {deleteSessionPreview.target.courseName}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-[#A1A1AA]">Thời gian:</span>
                      <span className="font-medium tabular-nums text-slate-800 dark:text-[#F4F4F5] text-right">
                        {formatDateVi(deleteSessionPreview.target.date)} ·{' '}
                        {formatPeriodLabel(
                          deleteSessionPreview.target.startPeriod,
                          deleteSessionPreview.target.endPeriod
                        )}
                        {deleteSessionPreview.target.room
                          ? ` · P.${deleteSessionPreview.target.room}`
                          : ''}
                      </span>
                    </div>
                    <p className="text-[11px] text-rose-700/90 dark:text-rose-300/90">
                      Buổi dạy này sẽ bị xóa vĩnh viễn khỏi lịch giảng dạy.
                    </p>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={handleCancelPendingAction}
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] text-xs font-semibold text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#48484A] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={!deleteSessionPreview.target}
                    onClick={handleConfirmPendingAction}
                    className="inline-flex h-9 flex-[1.4] items-center justify-center gap-1 rounded-xl bg-rose-600 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Xác nhận xóa
                  </button>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>
        </div>
      )}
    </BottomSheet>
  );
};
