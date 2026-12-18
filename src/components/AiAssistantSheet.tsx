import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  BookOpen,
  Building2,
  CalendarClock,
  CalendarCog,
  CalendarDays,
  CalendarPlus,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  Eye,
  GraduationCap,
  GripHorizontal,
  KeyRound,
  Loader2,
  Maximize2,
  Mic,
  MicOff,
  Minus,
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
  AiSessionTargetStatus,
} from '../types/ai';
import type {
  Course,
  School,
  SessionStatus,
  Subject,
  TeachingSession,
  WeeklySlot,
} from '../types/schedule';
import {
  getCourseAcademicTerm,
  getCurrentAcademicYear,
  getSemesterLabel,
  inferAcademicTerm,
  parseAcademicYearInput,
} from '../utils/academic';
import { getDayOfWeek, getTodayISO } from '../utils/date';
import {
  formatPeriodLabel,
  getDayLabel,
  SCHOOL_COLOR_PALETTE,
  SHIFT_MAP,
} from '../utils/periods';
import {
  createId,
  type CustomMakeupOption,
  type MoveSessionTargetOptions,
} from '../utils/scheduleEngine';
import {
  composeClassCode,
  findCoursesLinkedToSubject,
  formatClassName,
  formatSubjectCode,
  formatSubjectName,
  normalizeSubjectKey,
  type SubjectUpdateInput,
} from '../utils/subjects';
import { normalizeSearchText } from '../utils/string';
import {
  buildCompactSessionsContext,
  buildMonthTaughtStatsReply,
  buildScheduleDateNavigationReply,
  buildSchoolTaughtStatsReply,
  computeAddClassPreview,
  computeAddSessionPreview,
  computeAddSubjectDraft,
  computeDeleteSessionPreview,
  computeMarkSessionStatusPreview,
  computeRescheduleSessionPreview,
  computeUpdateClassPreview,
  computeUpdateSessionPreview,
  computeUpdateSubjectDraft,
  findMissingDeleteActionMessage,
  formatDateVi,
  formatStatusLabel,
  matchSchoolByName,
  normalizeSessionDateISO,
  normalizeTextKey,
  resolveTargetCourse,
  resolveTargetSchool,
  resolveTargetSubject,
} from '../utils/aiHelpers';
import { useHistoryLayer } from '../hooks/useHistoryNavigation';
import {
  clampFloatingPosition,
  getDefaultFloatingPosition,
  getFloatingPanelSize,
  loadSavedFloatingPosition,
  loadSavedFloatingPrefs,
  saveFloatingPosition,
  saveFloatingPrefs,
  type FloatingPosition,
  type FloatingViewport,
} from '../utils/floatingWindow';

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
  actionNav?: {
    label: string;
    nav: AiNavigateTabArgs;
  };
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
  onAddAcademicYear: (year: string) => boolean;
  onDeleteAcademicYear?: (year: string) => boolean | void;
  onCreateSchool: (name: string, color: string) => School | null;
  onUpdateSchool: (id: string, name: string, color: string) => boolean;
  onDeleteSchool: (id: string) => boolean;
  onCreateSubject: (input: {
    name: string;
    code?: string;
    defaultPeriods: number;
  }) => Subject | null;
  onUpdateSubject: (updated: SubjectUpdateInput) => boolean;
  onDeleteSubject: (subjectId: string) => boolean | void;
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
  onUpdateSessionStatus?: (sessionId: string, targetStatus: AiSessionTargetStatus) => boolean;
  onMarkOffWithMakeup: (sessionId: string, customMakeup?: CustomMakeupOption) => boolean;
  onMoveSession: (sessionId: string, moveTo: MoveSessionTargetOptions) => boolean;
  onDeleteSession: (sessionId: string) => void;
  onNavigateAction: (nav: AiNavigateTabArgs, options?: { keepOpen?: boolean }) => void;
  onJumpToApiKeySettings: () => void;
  onJumpToSchoolSettings: () => void;
  onRefreshApiKey?: () => Promise<string | null>;
  onNotify: (msg: string) => void;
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
  onAddAcademicYear,
  onDeleteAcademicYear,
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
  onUpdateSessionStatus,
  onMarkOffWithMakeup,
  onMoveSession,
  onDeleteSession,
  onNavigateAction,
  onJumpToApiKeySettings,
  onJumpToSchoolSettings,
  onRefreshApiKey,
  onNotify,
}) => {
  const [messages, setMessages] = useState<ChatEntry[]>([]);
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
  const [draftSchoolYear, setDraftSchoolYear] = useState('');
  const [draftTargetSchoolYear, setDraftTargetSchoolYear] = useState('');

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const baseInputBeforeVoiceRef = useRef<string>('');
  const requestAbortRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const floatingPanelRef = useRef<HTMLDivElement>(null);
  const wasOpenRef = useRef<boolean>(false);

  const [viewport, setViewport] = useState<FloatingViewport>(() => {
    if (typeof window === 'undefined') return { width: 1280, height: 800 };
    return {
      width: window.visualViewport?.width ?? window.innerWidth,
      height: window.visualViewport?.height ?? window.innerHeight,
    };
  });
  const [isMinimized, setIsMinimized] = useState(false);
  const [compactHeight, setCompactHeight] = useState<boolean>(
    () => loadSavedFloatingPrefs().compactHeight
  );
  const [isTranslucent, setIsTranslucent] = useState<boolean>(
    () => loadSavedFloatingPrefs().translucent
  );
  const [isDragging, setIsDragging] = useState(false);
  const [rawPosition, setRawPosition] = useState<FloatingPosition>(() => {
    const initialVp: FloatingViewport =
      typeof window === 'undefined'
        ? { width: 1280, height: 800 }
        : {
            width: window.visualViewport?.width ?? window.innerWidth,
            height: window.visualViewport?.height ?? window.innerHeight,
          };
    const initialSize = getFloatingPanelSize(initialVp, {
      minimized: false,
      compactHeight: loadSavedFloatingPrefs().compactHeight,
    });
    const saved = loadSavedFloatingPosition();
    return saved
      ? clampFloatingPosition(saved, initialSize, initialVp)
      : getDefaultFloatingPosition(initialSize, initialVp);
  });

  const dragSessionRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
  } | null>(null);

  useHistoryLayer(open, onClose);

  const panelSize = useMemo(
    () =>
      getFloatingPanelSize(viewport, {
        minimized: isMinimized,
        compactHeight,
      }),
    [viewport, isMinimized, compactHeight]
  );

  const clampedPosition = useMemo(
    () => clampFloatingPosition(rawPosition, panelSize, viewport),
    [rawPosition, panelSize, viewport]
  );

  const clampedPosRef = useRef<FloatingPosition>(clampedPosition);
  clampedPosRef.current = clampedPosition;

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
    if (open && !wasOpenRef.current) {
      setIsMinimized(false);
    }
    wasOpenRef.current = open;
  }, [open]);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const syncViewport = () => {
      setViewport({
        width: window.visualViewport?.width ?? window.innerWidth,
        height: window.visualViewport?.height ?? window.innerHeight,
      });
    };
    syncViewport();
    window.addEventListener('resize', syncViewport);
    window.visualViewport?.addEventListener('resize', syncViewport);
    return () => {
      window.removeEventListener('resize', syncViewport);
      window.visualViewport?.removeEventListener('resize', syncViewport);
    };
  }, [open]);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        floatingPanelRef.current?.contains(document.activeElement)
      ) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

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
      setIsDragging(false);
      dragSessionRef.current = null;
      return;
    }
    if (cleanPropKey.length === 0 && hasSavedKey && onRefreshApiKey) {
      void onRefreshApiKey();
    }
    if (hasUsableKey && !isMinimized) {
      const timer = window.setTimeout(() => {
        inputRef.current?.focus({ preventScroll: true });
      }, 90);
      return () => window.clearTimeout(timer);
    }
  }, [open, isMinimized, hasUsableKey, cleanPropKey.length, hasSavedKey, onRefreshApiKey]);

  useEffect(() => {
    const container = chatScrollRef.current;
    if (!container) return;
    container.scrollTop = container.scrollHeight;
  }, [messages, pendingAction, loading, isMinimized, compactHeight]);

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a, input, select, textarea, [data-no-drag="true"]')) {
      return;
    }
    const startPos = clampedPosRef.current;
    dragSessionRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: startPos.x,
      originY: startPos.y,
    };
    setIsDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic environments without pointer capture
    }
  };

  const handleHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) return;
    const nextX = session.originX + (e.clientX - session.startClientX);
    const nextY = session.originY + (e.clientY - session.startClientY);
    const bounded = clampFloatingPosition({ x: nextX, y: nextY }, panelSize, viewport);
    setRawPosition(bounded);
  };

  const finishHeaderDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) return;
    dragSessionRef.current = null;
    setIsDragging(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }
    const nextX = session.originX + (e.clientX - session.startClientX);
    const nextY = session.originY + (e.clientY - session.startClientY);
    const finalPos = clampFloatingPosition({ x: nextX, y: nextY }, panelSize, viewport);
    setRawPosition(finalPos);
    saveFloatingPosition(finalPos);
  };

  const handleToggleCompactHeight = () => {
    setCompactHeight((prev) => {
      const next = !prev;
      saveFloatingPrefs({ compactHeight: next, translucent: isTranslucent });
      return next;
    });
  };

  const handleToggleTranslucent = () => {
    setIsTranslucent((prev) => {
      const next = !prev;
      saveFloatingPrefs({ compactHeight, translucent: next });
      return next;
    });
  };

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

  const schoolYearPreview = useMemo(() => {
    if (
      !pendingAction ||
      (pendingAction.type !== 'add_school_year' &&
        pendingAction.type !== 'update_school_year' &&
        pendingAction.type !== 'delete_school_year')
    ) {
      return null;
    }
    const parsedYear = parseAcademicYearInput(draftSchoolYear);
    const alreadyExists = Boolean(parsedYear && availableAcademicYears.includes(parsedYear));

    const targetYear =
      pendingAction.type === 'update_school_year'
        ? parseAcademicYearInput(draftTargetSchoolYear) || pendingAction.args.targetYear || ''
        : pendingAction.type === 'delete_school_year'
        ? parsedYear || pendingAction.args.year
        : '';

    const targetExists = Boolean(targetYear && availableAcademicYears.includes(targetYear));
    const linkedCoursesCount = targetYear
      ? courses.filter((c) => getCourseAcademicTerm(c).academicYear === targetYear).length
      : 0;
    const linkedSessionsCount = targetYear
      ? sessions.filter(
          (s) =>
            !s.courseId &&
            (s.academicYear?.trim() || inferAcademicTerm(s.date).academicYear) === targetYear
        ).length
      : 0;

    return {
      parsedYear,
      alreadyExists,
      targetYear,
      targetExists,
      linkedCoursesCount,
      linkedSessionsCount,
      inUse: linkedCoursesCount > 0 || linkedSessionsCount > 0,
    };
  }, [pendingAction, draftSchoolYear, draftTargetSchoolYear, availableAcademicYears, courses, sessions]);

  const updateSubjectPreview = useMemo(() => {
    if (!pendingAction || pendingAction.type !== 'update_subject') return null;
    const target = resolveTargetSubject(
      subjects,
      pendingAction.args.targetId,
      pendingAction.args.targetName,
      pendingAction.args.name,
      {
        subjectId: pendingAction.args.subjectId,
        targetSubject: pendingAction.args.targetSubject,
        subjectName: pendingAction.args.subjectName,
        oldCode: pendingAction.args.oldCode,
        targetCode: pendingAction.args.targetCode,
      }
    );
    const linkedClassesCount = target
      ? findCoursesLinkedToSubject(target, courses).length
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
      ? findCoursesLinkedToSubject(target, courses).length
      : 0;
    return { target, linkedClassesCount, args: pendingAction.args };
  }, [pendingAction, subjects, courses]);

  const updateClassPreview = useMemo(() => {
    if (!pendingAction || pendingAction.type !== 'update_class') return null;
    return computeUpdateClassPreview(pendingAction.args, {
      courses,
      subjects,
      schools,
    });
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
    return computeUpdateSessionPreview(pendingAction.args, sessions, todayISO);
  }, [pendingAction, sessions, todayISO]);

  const markSessionStatusPreview = useMemo(() => {
    if (!pendingAction || pendingAction.type !== 'mark_session_status') return null;
    return computeMarkSessionStatusPreview(pendingAction.args, sessions, todayISO);
  }, [pendingAction, sessions, todayISO]);

  const rescheduleSessionPreview = useMemo(() => {
    if (!pendingAction || pendingAction.type !== 'reschedule_session') return null;
    return computeRescheduleSessionPreview(
      pendingAction.args,
      courses,
      sessions,
      todayISO
    );
  }, [pendingAction, courses, sessions, todayISO]);

  const deleteSessionPreview = useMemo(() => {
    if (!pendingAction || pendingAction.type !== 'delete_session') return null;
    return computeDeleteSessionPreview(pendingAction.args, sessions, todayISO);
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
    } else if (pendingAction.type === 'add_school_year') {
      setDraftSchoolYear(pendingAction.args.year);
      setDraftTargetSchoolYear('');
    } else if (pendingAction.type === 'update_school_year') {
      setDraftTargetSchoolYear(pendingAction.args.targetYear ?? '');
      setDraftSchoolYear(pendingAction.args.year);
    } else if (pendingAction.type === 'delete_school_year') {
      setDraftSchoolYear(pendingAction.args.year);
      setDraftTargetSchoolYear(pendingAction.args.year);
    } else if (pendingAction.type === 'add_subject') {
      const draft = computeAddSubjectDraft(pendingAction.args);
      setDraftSubjName(draft.name);
      setDraftSubjCode(draft.code);
      setDraftSubjPeriods(draft.periods);
    } else if (pendingAction.type === 'update_subject') {
      const draft = computeUpdateSubjectDraft(pendingAction.args, subjects);
      setDraftSubjName(draft.name);
      setDraftSubjCode(draft.code);
      setDraftSubjPeriods(draft.periods);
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
      academicYears: availableAcademicYears,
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

      // Pure UI navigation command -> execute immediately
      if (crudActions.length === 0 && navActions.length > 0) {
        const mergedNav: AiNavigateTabArgs = navActions.reduce<AiNavigateTabArgs>(
          (acc, item) => ({
            ...acc,
            ...item.args,
          }),
          navActions[0].args
        );

        if (mergedNav.tab === 'schedule' && mergedNav.targetDate) {
          const targetDate = normalizeSessionDateISO(mergedNav.targetDate) || mergedNav.targetDate;
          const shiftFilter = mergedNav.shift ?? mergedNav.sessionPart;
          const formattedDate = formatDateVi(targetDate);
          const replyText = buildScheduleDateNavigationReply(
            targetDate,
            sessions,
            courses,
            shiftFilter
          );
          const syncedNav: AiNavigateTabArgs = {
            ...mergedNav,
            targetDate,
          };

          setMessages((prev) => [
            ...prev,
            {
              id: createId('msg'),
              role: 'assistant',
              text: replyText,
              actionNav: {
                label: `Xem tuần chứa ngày ${formattedDate}`,
                nav: syncedNav,
              },
            },
          ]);
          onNavigateAction(syncedNav, { keepOpen: true });
          return;
        }

        if (mergedNav.tab === 'stats' && (mergedNav.schoolId || mergedNav.schoolName)) {
          const statsResult = buildSchoolTaughtStatsReply({
            schools,
            courses,
            sessions,
            subjects,
            schoolId: mergedNav.schoolId,
            schoolName: mergedNav.schoolName,
            schoolYear: mergedNav.schoolYear,
          });
          const syncedNav: AiNavigateTabArgs = {
            ...mergedNav,
            filterType: mergedNav.filterType || 'subject',
            ...(statsResult.school
              ? {
                  schoolId: statsResult.school.id,
                  schoolName: statsResult.school.name,
                }
              : {}),
          };

          setMessages((prev) => [
            ...prev,
            {
              id: createId('msg'),
              role: 'assistant',
              text: statsResult.replyText,
              ...(statsResult.school
                ? {
                    actionNav: {
                      label: `Xem Tab 3 · ${statsResult.school.name}`,
                      nav: syncedNav,
                    },
                  }
                : {}),
            },
          ]);
          onNavigateAction(syncedNav, { keepOpen: true });
          return;
        }

        if (mergedNav.tab === 'stats' && mergedNav.month && !mergedNav.schoolId && !mergedNav.schoolName) {
          const monthResult = buildMonthTaughtStatsReply({
            month: mergedNav.month,
            sessions,
            schools,
          });
          const syncedNav: AiNavigateTabArgs = {
            ...mergedNav,
            filterType: 'month',
            month: mergedNav.month,
          };
          const [y, m] = mergedNav.month.split('-');

          setMessages((prev) => [
            ...prev,
            {
              id: createId('msg'),
              role: 'assistant',
              text: monthResult.replyText,
              actionNav: {
                label: `Xem Tab 3 · Tháng ${m}/${y}`,
                nav: syncedNav,
              },
            },
          ]);
          onNavigateAction(syncedNav, { keepOpen: true });
          return;
        }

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

      const missingTargetMessages: string[] = [];
      const validCrudActions: AiParsedAction[] = [];
      for (const act of crudActions) {
        const missingMsg = findMissingDeleteActionMessage(act, {
          schools,
          subjects,
          courses,
          sessions,
          availableAcademicYears,
          todayISO,
        });
        if (missingMsg) {
          missingTargetMessages.push(missingMsg);
        } else {
          validCrudActions.push(act);
        }
      }

      if (validCrudActions.length > 0) {
        setPendingActions(validCrudActions);
        setBatchTotalCount(validCrudActions.length);
        if (navActions.length > 0) {
          setQueuedNavAction(navActions[navActions.length - 1].args);
        }
      }

      if (validCrudActions.length === 0 && missingTargetMessages.length > 0) {
        setMessages((prev) => [
          ...prev,
          {
            id: createId('msg'),
            role: 'assistant',
            text: missingTargetMessages.join('\n'),
          },
        ]);
        return;
      }

      const baseReply =
        payload.message ||
        (validCrudActions.length > 0
          ? validCrudActions.length > 1
            ? `Mình đã phân tích ${validCrudActions.length} thao tác. Vui lòng kiểm tra và xác nhận từng bước.`
            : 'Mình đã phân tích xong thông tin. Vui lòng kiểm tra và xác nhận.'
          : 'Mình chưa rõ yêu cầu của bạn. Bạn thử diễn đạt cụ thể hơn nhé.');

      setMessages((prev) => [
        ...prev,
        {
          id: createId('msg'),
          role: 'assistant',
          text:
            missingTargetMessages.length > 0
              ? `${missingTargetMessages.join('\n')}\n\n${baseReply}`
              : baseReply,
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
    return computeAddClassPreview(pendingAction.args, {
      subjects,
      schools,
      selectedSchoolId,
      availableAcademicYears,
      todayISO,
    });
  }, [pendingAction, subjects, schools, selectedSchoolId, availableAcademicYears, todayISO]);

  // Resolved standalone session preview metadata (add_session)
  const sessionPreview = useMemo(() => {
    if (!pendingAction || pendingAction.type !== 'add_session') return null;
    return computeAddSessionPreview(pendingAction.args, {
      schools,
      selectedSchoolId,
      availableAcademicYears,
      todayISO,
    });
  }, [pendingAction, schools, selectedSchoolId, availableAcademicYears, todayISO]);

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
    const asciiKey = normalizeSearchText(draftSchoolName);
    if (!cleanKey && !asciiKey) return undefined;
    const isExactSchoolMatch = (s: School) =>
      normalizeTextKey(s.name) === cleanKey ||
      (Boolean(asciiKey) && normalizeSearchText(s.name) === asciiKey);
    if (pendingAction.type === 'add_school') {
      return schools.find(isExactSchoolMatch);
    }
    if (pendingAction.type === 'update_school' && updateSchoolPreview?.target) {
      return schools.find(
        (s) => s.id !== updateSchoolPreview.target?.id && isExactSchoolMatch(s)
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

    // 1b. ACADEMIC YEAR CRUD (Tab 4 - Quản lý năm học)
    if (pendingAction.type === 'add_school_year') {
      const parsed = parseAcademicYearInput(draftSchoolYear);
      if (!parsed) {
        onNotify('Năm học chưa đúng định dạng (VD: 2029-2030).');
        return;
      }
      if (availableAcademicYears.includes(parsed)) {
        onNotify(`Năm học ${parsed} đã có trong danh sách Quản lý năm học.`);
        return;
      }
      const ok = onAddAcademicYear(parsed);
      if (!ok) return;
      onNotify(`Đã thêm năm học ${parsed} vào Tab 4.`);
      advanceActionQueue(
        `Đã thêm năm học ${parsed} vào Quản lý năm học (Tab 4) và đồng bộ sẵn sang bộ lọc năm học (Tab 3).`
      );
      return;
    }

    if (pendingAction.type === 'update_school_year' && schoolYearPreview) {
      const nextYear = parseAcademicYearInput(draftSchoolYear);
      if (!nextYear) {
        onNotify('Năm học mới chưa đúng định dạng (VD: 2029-2030).');
        return;
      }
      if (availableAcademicYears.includes(nextYear)) {
        onNotify(`Năm học ${nextYear} đã tồn tại.`);
        return;
      }
      const oldYear = schoolYearPreview.targetYear;
      if (oldYear && schoolYearPreview.targetExists) {
        if (schoolYearPreview.inUse) {
          onNotify(`Không thể đổi năm học ${oldYear} vì đang có môn học hoặc buổi dạy.`);
          return;
        }
        onDeleteAcademicYear?.(oldYear);
      }
      const ok = onAddAcademicYear(nextYear);
      if (!ok) return;
      onNotify(`Đã cập nhật năm học thành ${nextYear}.`);
      advanceActionQueue(
        oldYear
          ? `Đã cập nhật năm học ${oldYear} → ${nextYear} trong Quản lý năm học (Tab 4).`
          : `Đã thêm năm học ${nextYear} vào Quản lý năm học (Tab 4).`
      );
      return;
    }

    if (pendingAction.type === 'delete_school_year' && schoolYearPreview) {
      const targetYear = schoolYearPreview.parsedYear || pendingAction.args.year;
      if (!availableAcademicYears.includes(targetYear)) {
        onNotify(`Không tìm thấy năm học ${targetYear}.`);
        return;
      }
      if (schoolYearPreview.inUse) {
        onNotify(
          `Không thể xóa năm học ${targetYear} vì đang có ${schoolYearPreview.linkedCoursesCount} lớp học. Vui lòng xóa các lớp thuộc năm học này trước.`
        );
        return;
      }
      if (!onDeleteAcademicYear) return;
      const ok = onDeleteAcademicYear(targetYear);
      if (ok === false) return;
      onNotify(`Đã xóa năm học ${targetYear}.`);
      advanceActionQueue(`Đã xóa năm học ${targetYear} khỏi Quản lý năm học (Tab 4).`);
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
      const target = updateSubjectPreview.target;
      const updatedSubjectPayload: SubjectUpdateInput = {
        ...target,
        id: target.id,
        subjectId: target.id,
        oldCode: target.code,
        name: cleanName,
        ...(cleanCode ? { newCode: cleanCode, code: cleanCode } : { newCode: '', code: undefined }),
        defaultPeriods: Math.round(parsedPeriods),
      };
      if (!cleanCode) {
        delete updatedSubjectPayload.code;
      }
      const ok = onUpdateSubject(updatedSubjectPayload);
      if (!ok) return;
      advanceActionQueue(
        `Đã cập nhật môn "${cleanName}"${cleanCode ? ` [${cleanCode}]` : ''} (${Math.round(parsedPeriods)} tiết).`
      );
      return;
    }

    if (pendingAction.type === 'delete_subject' && deleteSubjectPreview?.target) {
      const target = deleteSubjectPreview.target;
      const ok = onDeleteSubject(target.id);
      if (ok === false) return;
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

      const weeklySlots: WeeklySlot[] = classPreview.scheduleSlots.map((slotPreview) => ({
        id: createId('slot'),
        dayOfWeek: slotPreview.dayOfWeek,
        room: slotPreview.room,
        shift: slotPreview.periodDetails.shift,
        startPeriod: slotPreview.periodDetails.startPeriod,
        endPeriod: slotPreview.periodDetails.endPeriod,
        startTime: slotPreview.periodDetails.startTime,
        endTime: slotPreview.periodDetails.endTime,
        periodCount: slotPreview.periodDetails.periodCount,
        startDate: classPreview.startDate,
      }));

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
        weeklySlots,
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

    if (pendingAction.type === 'mark_session_status' && markSessionStatusPreview?.target) {
      const p = markSessionStatusPreview;
      const target = p.target!;
      let ok = false;
      if (onUpdateSessionStatus) {
        ok = onUpdateSessionStatus(target.id, p.targetStatus);
      } else {
        const updatedSession: TeachingSession = {
          ...target,
          status: p.nextSessionStatus,
        };
        if (p.targetStatus === 'untaught') {
          updatedSession.manualUntaught = true;
        } else {
          delete updatedSession.manualUntaught;
        }
        ok = onUpdateSession(updatedSession, false);
      }
      const dateStr = `${getDayLabel(getDayOfWeek(target.date))}, ${formatDateVi(target.date)}`;
      const shiftStr = SHIFT_MAP[target.shift].label;
      advanceActionQueue(
        ok
          ? `Đã cập nhật trạng thái buổi dạy ${target.classCode} (${target.courseName}) ngày ${dateStr} (${shiftStr}) → ${p.afterLabel}.`
          : 'Không thể cập nhật trạng thái buổi dạy ở chế độ chỉ xem.',
        false
      );
      return;
    }

    if (pendingAction.type === 'reschedule_session' && rescheduleSessionPreview?.target) {
      const p = rescheduleSessionPreview;
      const target = p.target!;
      if (p.markOff) {
        if (p.alreadyOff) {
          onNotify('Buổi dạy này đã được đánh dấu nghỉ trước đó.');
          return;
        }
        if (p.error) {
          onNotify(p.error);
          return;
        }
        const ok = onMarkOffWithMakeup(target.id, p.customMakeup);
        const makeup = p.resultingSession;
        const makeupInfo = makeup
          ? `và tạo buổi dạy bù ngày ${formatDateVi(makeup.date)} (${formatPeriodLabel(
              makeup.startPeriod,
              makeup.endPeriod
            )}${makeup.room ? ` · P.${makeup.room}` : ''})`
          : 'và đã dời lịch sang buổi kế tiếp';
        advanceActionQueue(
          ok
            ? `Đã đánh dấu nghỉ buổi dạy ${target.classCode} (${target.courseName}) ngày ${formatDateVi(target.date)} ${makeupInfo}.`
            : `Buổi dạy bù dự kiến ngày ${makeup ? formatDateVi(makeup.date) : ''} bị trùng tiết, vui lòng kiểm tra cảnh báo trùng lịch.`,
          !ok
        );
        return;
      }

      if (p.isNoOp || p.error) {
        onNotify(
          p.error ||
            'Ngày dời lịch mới trùng với ngày cũ và không có thay đổi tiết/phòng.'
        );
        return;
      }

      const moved = p.resultingSession;
      const moveTo: MoveSessionTargetOptions = {
        date: moved?.date ?? p.args.newDate ?? target.date,
        room:
          moved?.room ??
          (p.args.newRoom !== undefined ? p.args.newRoom : p.args.room),
        shift: p.args.shift,
        startPeriod: p.args.startPeriod,
        endPeriod: p.args.endPeriod,
        note: p.args.note,
      };
      const ok = onMoveSession(target.id, moveTo);
      const destDate = moved?.date ?? moveTo.date ?? target.date;
      const destRoom = moved?.room ?? moveTo.room ?? target.room;
      const destPeriod = moved
        ? formatPeriodLabel(moved.startPeriod, moved.endPeriod)
        : formatPeriodLabel(target.startPeriod, target.endPeriod);
      advanceActionQueue(
        ok
          ? `Đã dời buổi dạy ${target.classCode} (${target.courseName}) từ ngày ${formatDateVi(target.date)} sang ngày ${formatDateVi(destDate)} (${destPeriod}${destRoom ? ` · P.${destRoom}` : ''}).`
          : `Buổi dạy sau khi dời sang ngày ${formatDateVi(destDate)} bị trùng tiết, vui lòng kiểm tra cảnh báo trùng lịch.`,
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

  if (!open) return null;

  const floatingSurfaceClass = isTranslucent
    ? 'bg-white/75 dark:bg-[#2C2C2E]/72 backdrop-blur-md border-slate-300/75 dark:border-white/20'
    : 'bg-white/95 dark:bg-[#2C2C2E]/95 backdrop-blur-xl border-slate-200/90 dark:border-white/15';

  const footerContent = hasUsableKey ? (
    <div className="space-y-1">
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
              : 'Nhập hoặc nói lệnh tiếng Việt...'
          }
          aria-label="Nhập câu lệnh cho Trợ lý AI"
          className="min-w-0 flex-1 min-h-[38px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white/95 dark:bg-[#3A3A3C] px-2.5 text-xs text-slate-900 dark:text-[#F4F4F5] placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
        />

        {speechSupported && (
          <button
            type="button"
            onClick={toggleVoiceInput}
            disabled={loading}
            aria-label={isListening ? 'Dừng nhập giọng nói' : 'Nhập bằng giọng nói tiếng Việt'}
            title={isListening ? 'Đang nghe — bấm để dừng' : 'Nhập giọng nói tiếng Việt'}
            className={`flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
              isListening
                ? 'border-rose-500 bg-rose-600 text-white animate-pulse'
                : 'border-slate-200 dark:border-[#3F3F42] bg-white/95 dark:bg-[#3A3A3C] text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#48484A]'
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
          className="flex h-[38px] px-3 shrink-0 items-center justify-center gap-1 rounded-xl bg-blue-600 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 transition-colors cursor-pointer"
        >
          {loading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span className="hidden sm:inline">Gửi</span>
        </button>
      </form>
    </div>
  ) : null;

  return (
    <div className="fixed inset-0 z-50 pointer-events-none" aria-live="polite">
      {isMinimized ? (
        <div
          ref={floatingPanelRef}
          role="dialog"
          aria-modal="false"
          aria-label="Trợ lý AI thu gọn"
          style={{
            position: 'fixed',
            left: `${clampedPosition.x}px`,
            top: `${clampedPosition.y}px`,
            width: `${panelSize.width}px`,
            height: `${panelSize.height}px`,
            pointerEvents: 'auto',
          }}
          className={`flex items-center justify-between gap-2 rounded-2xl border shadow-xl px-2.5 ${floatingSurfaceClass} ${
            isDragging ? '' : 'transition-colors duration-150'
          }`}
        >
          <div
            onPointerDown={handleHeaderPointerDown}
            onPointerMove={handleHeaderPointerMove}
            onPointerUp={finishHeaderDrag}
            onPointerCancel={finishHeaderDrag}
            style={{ touchAction: 'none' }}
            className={`flex min-w-0 flex-1 items-center gap-2 py-2 select-none ${
              isDragging ? 'cursor-grabbing' : 'cursor-grab'
            }`}
          >
            <GripHorizontal
              className="h-4 w-4 shrink-0 text-slate-400 dark:text-[#A1A1AA]"
              aria-hidden="true"
            />
            <Sparkles
              className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400"
              aria-hidden="true"
            />
            <span className="text-xs font-semibold text-slate-900 dark:text-[#F4F4F5] truncate whitespace-nowrap">
              Trợ lý AI
            </span>
            {(loading || pendingAction) && (
              <span className="text-[11px] font-medium text-blue-600 dark:text-blue-400 truncate whitespace-nowrap">
                · {loading ? 'Đang xử lý' : 'Chờ xác nhận'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setIsMinimized(false)}
              aria-label="Mở rộng Trợ lý AI"
              title="Mở rộng cửa sổ chat"
              className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-200/70 hover:text-slate-900 dark:text-[#D4D4D8] dark:hover:bg-white/10 dark:hover:text-white transition-colors cursor-pointer"
            >
              <Maximize2 className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng Trợ lý AI"
              title="Đóng"
              className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-rose-100/70 hover:text-rose-700 dark:text-[#A1A1AA] dark:hover:bg-rose-950/50 dark:hover:text-rose-300 transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : (
        <div
          ref={floatingPanelRef}
          role="dialog"
          aria-modal="false"
          aria-label="Trợ lý AI"
          style={{
            position: 'fixed',
            left: `${clampedPosition.x}px`,
            top: `${clampedPosition.y}px`,
            width: `${panelSize.width}px`,
            height: `${panelSize.height}px`,
            pointerEvents: 'auto',
          }}
          className={`flex flex-col overflow-hidden rounded-2xl border shadow-2xl ${floatingSurfaceClass} ${
            isDragging ? 'shadow-2xl ring-2 ring-blue-500/30' : 'transition-colors duration-150'
          }`}
        >
          {/* Draggable Header Bar */}
          <div
            onPointerDown={handleHeaderPointerDown}
            onPointerMove={handleHeaderPointerMove}
            onPointerUp={finishHeaderDrag}
            onPointerCancel={finishHeaderDrag}
            style={{ touchAction: 'none' }}
            className={`flex items-center justify-between gap-1.5 px-2.5 py-1 border-b border-slate-200/70 dark:border-white/10 shrink-0 select-none ${
              isDragging ? 'cursor-grabbing' : 'cursor-grab'
            }`}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <GripHorizontal
                className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-[#A1A1AA]"
                aria-hidden="true"
              />
              <Sparkles
                className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400"
                aria-hidden="true"
              />
              <h2 className="text-xs font-semibold text-slate-900 dark:text-[#F4F4F5] leading-tight truncate whitespace-nowrap">
                Trợ lý AI
              </h2>
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={handleToggleCompactHeight}
                aria-label={compactHeight ? 'Mở rộng chiều cao cửa sổ' : 'Thu nhỏ chiều cao cửa sổ'}
                aria-pressed={compactHeight}
                title={compactHeight ? 'Mở rộng chiều cao' : 'Thu nhỏ chiều cao để dễ nhìn lịch'}
                className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors cursor-pointer ${
                  compactHeight
                    ? 'bg-blue-100/90 text-blue-700 dark:bg-blue-500/25 dark:text-blue-300'
                    : 'text-slate-500 hover:bg-slate-200/60 hover:text-slate-900 dark:text-[#A1A1AA] dark:hover:bg-white/10 dark:hover:text-[#F4F4F5]'
                }`}
              >
                {compactHeight ? (
                  <ChevronsUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ChevronsDownUp className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>

              <button
                type="button"
                onClick={handleToggleTranslucent}
                aria-label={isTranslucent ? 'Tắt độ trong suốt nhẹ' : 'Bật độ trong suốt nhẹ'}
                aria-pressed={isTranslucent}
                title={isTranslucent ? 'Chuyển nền rõ nét' : 'Độ trong suốt nhẹ để xem dữ liệu phía sau'}
                className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors cursor-pointer ${
                  isTranslucent
                    ? 'bg-blue-100/90 text-blue-700 dark:bg-blue-500/25 dark:text-blue-300'
                    : 'text-slate-500 hover:bg-slate-200/60 hover:text-slate-900 dark:text-[#A1A1AA] dark:hover:bg-white/10 dark:hover:text-[#F4F4F5]'
                }`}
              >
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => setIsMinimized(true)}
                aria-label="Thu gọn Trợ lý AI"
                title="Thu gọn thành thanh nổi"
                className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-200/60 hover:text-slate-900 dark:text-[#A1A1AA] dark:hover:bg-white/10 dark:hover:text-[#F4F4F5] transition-colors cursor-pointer"
              >
                <Minus className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={onClose}
                aria-label="Đóng Trợ lý AI"
                title="Đóng"
                className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 hover:bg-rose-100/70 hover:text-rose-700 dark:text-[#A1A1AA] dark:hover:bg-rose-950/50 dark:hover:text-rose-300 transition-colors cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Scrollable Chat & Confirm Cards Body */}
          <div
            ref={chatScrollRef}
            className="flex-1 min-h-0 overflow-y-auto px-2.5 sm:px-3 py-2"
          >
            {!hasUsableKey ? (
              <div className="rounded-2xl border border-amber-200/80 dark:border-amber-500/30 bg-amber-50/85 dark:bg-amber-950/30 p-3 space-y-2.5">
                <div className="flex items-start gap-2">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300">
                    <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                  </div>
                  <div className="space-y-1 min-w-0">
                    <p className="text-xs font-semibold text-amber-950 dark:text-amber-100">
                      {hasSavedKey
                        ? 'API Key đang được khóa hoặc chưa giải mã'
                        : 'Chưa cấu hình Gemini API Key cá nhân'}
                    </p>
                    <p className="text-[11px] text-amber-900/90 dark:text-amber-200/90 leading-relaxed">
                      Vui lòng nhập và lưu Gemini API Key cá nhân của bạn trong mục{' '}
                      <strong>Trợ lý AI</strong> ở <strong>Tab 4 (Cài đặt)</strong> để sử dụng tính năng này.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={onJumpToApiKeySettings}
                  className="inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 transition-colors cursor-pointer"
                >
                  <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                  Đi tới cấu hình ở Tab 4
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                {/* Chat Transcript */}
                <div className="space-y-2">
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
                  <p className="whitespace-pre-line">{msg.text}</p>
                  {msg.actionNav && (
                    <div className="mt-2">
                      <button
                        type="button"
                        onClick={() => onNavigateAction(msg.actionNav!.nav)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-blue-600 px-3 text-[11px] font-semibold text-white shadow-xs hover:bg-blue-700 transition-colors cursor-pointer"
                      >
                        {msg.actionNav.nav.tab === 'stats' ? (
                          <BarChart3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        ) : (
                          <CalendarDays className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        )}
                        {msg.actionNav.label}
                      </button>
                    </div>
                  )}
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

            {/* 3b. ADD SCHOOL YEAR */}
            {pendingAction?.type === 'add_school_year' && schoolYearPreview && (
              <div className="rounded-2xl border border-emerald-200 dark:border-emerald-500/35 bg-emerald-50/75 dark:bg-emerald-950/30 p-3 space-y-2.5 animate-fade-in">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                    <CalendarPlus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Thêm mới · Năm học
                  </span>
                  {stepBadge}
                </div>

                <div className="rounded-xl border border-emerald-200/80 dark:border-emerald-500/30 bg-white/95 dark:bg-[#2C2C2E] px-2.5 py-2 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA]">
                    Lưu vào Tab 4 · Quản lý năm học
                  </span>
                  <span className="inline-flex items-center rounded-md bg-emerald-100 dark:bg-emerald-500/20 px-2 py-0.5 font-mono text-xs font-bold tabular-nums text-emerald-800 dark:text-emerald-200">
                    {schoolYearPreview.parsedYear || draftSchoolYear || 'Chưa hợp lệ'}
                  </span>
                </div>

                <div className="space-y-1.5 rounded-xl border border-white/80 dark:border-white/10 bg-white/90 dark:bg-[#2C2C2E]/90 p-2.5">
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA]">
                    Năm học (YYYY-YYYY) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={draftSchoolYear}
                    onChange={(e) => setDraftSchoolYear(e.target.value)}
                    placeholder="VD: 2029-2030"
                    className="w-full h-8 rounded-lg border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2.5 text-xs font-semibold tabular-nums text-slate-900 dark:text-[#F4F4F5] focus:border-emerald-500 focus:outline-none"
                  />
                  {!schoolYearPreview.parsedYear && draftSchoolYear.trim() && (
                    <p className="text-[11px] text-rose-600 dark:text-rose-400">
                      Định dạng chưa hợp lệ. Hãy nhập dạng 2029-2030 hoặc 2029.
                    </p>
                  )}
                </div>

                {schoolYearPreview.alreadyExists && schoolYearPreview.parsedYear && (
                  <div className="flex items-start gap-1.5 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/90 dark:bg-amber-950/35 px-2.5 py-2 text-[11px] text-amber-800 dark:text-amber-200">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>
                      Năm học <strong>{schoolYearPreview.parsedYear}</strong> đã tồn tại trong Quản lý năm học (Tab 4).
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
                    disabled={!schoolYearPreview.parsedYear || schoolYearPreview.alreadyExists}
                    onClick={handleConfirmPendingAction}
                    className="inline-flex h-9 flex-[1.4] items-center justify-center gap-1 rounded-xl bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    Xác nhận thực hiện
                  </button>
                </div>
              </div>
            )}

            {/* 3c. UPDATE SCHOOL YEAR */}
            {pendingAction?.type === 'update_school_year' && schoolYearPreview && (
              <div className="rounded-2xl border border-amber-200 dark:border-amber-500/35 bg-amber-50/75 dark:bg-amber-950/25 p-3 space-y-2.5 animate-fade-in">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
                    <Pencil className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Cập nhật · Năm học
                  </span>
                  {stepBadge}
                </div>

                <div className="space-y-2 rounded-xl border border-white/80 dark:border-white/10 bg-white/90 dark:bg-[#2C2C2E]/90 p-2.5">
                  {schoolYearPreview.targetYear && (
                    <DiffRow
                      label="Năm học"
                      before={schoolYearPreview.targetYear}
                      after={schoolYearPreview.parsedYear || draftSchoolYear || 'Chưa hợp lệ'}
                    />
                  )}
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA] mb-1">
                      Năm học mới (YYYY-YYYY)
                    </label>
                    <input
                      type="text"
                      value={draftSchoolYear}
                      onChange={(e) => setDraftSchoolYear(e.target.value)}
                      placeholder="VD: 2029-2030"
                      className="w-full h-8 rounded-lg border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2.5 text-xs font-semibold tabular-nums text-slate-900 dark:text-[#F4F4F5] focus:border-amber-500 focus:outline-none"
                    />
                  </div>
                </div>

                {(schoolYearPreview.alreadyExists || (schoolYearPreview.targetExists && schoolYearPreview.inUse)) && (
                  <div className="flex items-start gap-1.5 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50/90 dark:bg-rose-950/35 px-2.5 py-2 text-[11px] text-rose-700 dark:text-rose-200">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>
                      {schoolYearPreview.alreadyExists
                        ? `Năm học ${schoolYearPreview.parsedYear} đã tồn tại.`
                        : `Năm học ${schoolYearPreview.targetYear} đang có dữ liệu giảng dạy nên không thể sửa.`}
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
                    disabled={
                      !schoolYearPreview.parsedYear ||
                      schoolYearPreview.alreadyExists ||
                      (schoolYearPreview.targetExists && schoolYearPreview.inUse)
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

            {/* 3d. DELETE SCHOOL YEAR */}
            {pendingAction?.type === 'delete_school_year' && schoolYearPreview && (
              <div className="rounded-2xl border border-rose-300 dark:border-rose-500/45 bg-rose-50/85 dark:bg-rose-950/30 p-3 space-y-2.5 animate-fade-in">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300">
                    <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Cảnh báo · Xóa năm học
                  </span>
                  {stepBadge}
                </div>

                {!schoolYearPreview.targetExists ? (
                  <div className="flex items-start gap-1.5 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-white/85 dark:bg-[#2C2C2E]/90 px-2.5 py-2 text-[11px] text-rose-700 dark:text-rose-200">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>
                      Không tìm thấy năm học {schoolYearPreview.targetYear || pendingAction.args.year} trong danh sách.
                    </span>
                  </div>
                ) : (
                  <div className="space-y-2 rounded-xl border border-white/80 dark:border-white/10 bg-white/90 dark:bg-[#2C2C2E]/90 p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-[#A1A1AA]">Năm học cần xóa:</span>
                      <span className="font-bold tabular-nums text-rose-700 dark:text-rose-300">
                        Năm học {schoolYearPreview.targetYear}
                      </span>
                    </div>
                    {schoolYearPreview.inUse ? (
                      <div className="flex items-start gap-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 px-2 py-1.5 text-[11px] text-amber-800 dark:text-amber-200">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                        <span>
                          Năm học đang có {schoolYearPreview.linkedCoursesCount} môn học và{' '}
                          {schoolYearPreview.linkedSessionsCount} buổi lẻ nên không thể xóa.
                        </span>
                      </div>
                    ) : (
                      <p className="text-[11px] text-rose-700/90 dark:text-rose-300/90">
                        Hành động này sẽ xóa năm học khỏi Quản lý năm học (Tab 4).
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
                    disabled={!schoolYearPreview.targetExists || schoolYearPreview.inUse}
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
                      Không tìm thấy môn học &ldquo;{updateSubjectPreview.args.targetName || updateSubjectPreview.args.subjectName || updateSubjectPreview.args.targetSubject || updateSubjectPreview.args.oldCode || updateSubjectPreview.args.name || updateSubjectPreview.args.targetId || 'cần sửa'}&rdquo; trong danh mục.
                    </span>
                  </div>
                ) : (
                  <div className="space-y-2 rounded-xl border border-white/80 dark:border-white/10 bg-white/90 dark:bg-[#2C2C2E]/90 p-2.5">
                    <div className="rounded-lg bg-amber-50/90 dark:bg-amber-950/35 border border-amber-200/80 dark:border-amber-800/50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-900 dark:text-amber-100">
                      Mã môn: {updateSubjectPreview.target.code || 'Chưa có'} →{' '}
                      {formatSubjectCode(draftSubjCode).trim().toUpperCase() || 'Chưa có'}
                    </div>
                    <DiffRow
                      label="Tên môn"
                      before={updateSubjectPreview.target.name}
                      after={formatSubjectName(draftSubjName) || updateSubjectPreview.target.name}
                    />
                    <DiffRow
                      label="Mã môn"
                      before={updateSubjectPreview.target.code || 'Chưa có'}
                      after={formatSubjectCode(draftSubjCode).trim().toUpperCase() || 'Chưa có'}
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
                            placeholder="VD: TKMH"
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

                    {formatSubjectCode(draftSubjCode).trim().toUpperCase() !==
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
                          Không thể xóa môn {deleteSubjectPreview.target.name} vì đang có {deleteSubjectPreview.linkedClassesCount} lớp học trực thuộc. Vui lòng xóa hoặc chuyển các lớp này trước.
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
                    disabled={!deleteSubjectPreview.target || deleteSubjectPreview.linkedClassesCount > 0}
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
                    <span className="text-slate-500 dark:text-[#A1A1AA] shrink-0">
                      Lịch hàng tuần:
                    </span>
                    <span className="font-medium text-slate-800 dark:text-[#F4F4F5] text-right">
                      {classPreview.weeklyScheduleSummary}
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

            {/* 11a. MARK SESSION STATUS */}
            {pendingAction?.type === 'mark_session_status' && markSessionStatusPreview && (
              <div className="rounded-2xl border border-emerald-200 dark:border-emerald-500/35 bg-emerald-50/75 dark:bg-emerald-950/30 p-3 space-y-2.5 animate-fade-in">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                    <CalendarCog className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Cập nhật trạng thái · Buổi dạy
                  </span>
                  <div className="flex items-center gap-1.5">
                    {stepBadge}
                    {markSessionStatusPreview.target && (
                      <span className="rounded-md bg-emerald-600 px-2 py-0.5 text-[11px] font-bold text-white">
                        {markSessionStatusPreview.target.classCode}
                      </span>
                    )}
                  </div>
                </div>

                {!markSessionStatusPreview.target ? (
                  <div className="flex items-start gap-1.5 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50/90 dark:bg-rose-950/35 px-2.5 py-2 text-[11px] text-rose-700 dark:text-rose-200">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>
                      Không tìm thấy buổi dạy phù hợp (
                      {[
                        markSessionStatusPreview.args.classCode ||
                          markSessionStatusPreview.args.courseName,
                        markSessionStatusPreview.args.shift
                          ? SHIFT_MAP[markSessionStatusPreview.args.shift].label
                          : '',
                        markSessionStatusPreview.args.date
                          ? formatDateVi(markSessionStatusPreview.args.date)
                          : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                      ).
                    </span>
                  </div>
                ) : (
                  <div className="space-y-1.5 rounded-xl border border-white/80 dark:border-white/10 bg-white/90 dark:bg-[#2C2C2E]/90 p-2.5 text-xs">
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500 dark:text-[#A1A1AA] shrink-0">Lớp / Môn:</span>
                      <span className="font-semibold text-slate-900 dark:text-[#F4F4F5] text-right">
                        {markSessionStatusPreview.target.classCode} ·{' '}
                        {markSessionStatusPreview.target.courseName}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500 dark:text-[#A1A1AA] shrink-0">Ngày dạy:</span>
                      <span className="font-medium tabular-nums text-slate-800 dark:text-[#F4F4F5] text-right">
                        {getDayLabel(getDayOfWeek(markSessionStatusPreview.target.date))},{' '}
                        {formatDateVi(markSessionStatusPreview.target.date)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500 dark:text-[#A1A1AA] shrink-0">Ca học:</span>
                      <span className="font-medium tabular-nums text-slate-800 dark:text-[#F4F4F5] text-right">
                        {SHIFT_MAP[markSessionStatusPreview.target.shift].label} ·{' '}
                        {formatPeriodLabel(
                          markSessionStatusPreview.target.startPeriod,
                          markSessionStatusPreview.target.endPeriod
                        )}{' '}
                        ({markSessionStatusPreview.target.startTime}–
                        {markSessionStatusPreview.target.endTime})
                        {markSessionStatusPreview.target.room
                          ? ` · P.${markSessionStatusPreview.target.room}`
                          : ''}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-[#3F3F42]">
                      <span className="text-slate-500 dark:text-[#A1A1AA] shrink-0">Trạng thái:</span>
                      <div className="flex items-center gap-1.5 font-semibold">
                        <span className="text-slate-500 dark:text-[#A1A1AA]">
                          {markSessionStatusPreview.beforeLabel}
                        </span>
                        <ArrowRight className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                        <span className="rounded bg-emerald-100 dark:bg-emerald-500/20 px-1.5 py-0.5 text-emerald-800 dark:text-emerald-200">
                          → {markSessionStatusPreview.afterLabel}
                        </span>
                      </div>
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
                    disabled={!markSessionStatusPreview.target}
                    onClick={handleConfirmPendingAction}
                    className="inline-flex h-9 flex-[1.4] items-center justify-center gap-1 rounded-xl bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    Xác nhận thực hiện
                  </button>
                </div>
              </div>
            )}

            {/* 11b. RESCHEDULE SESSION (OFF + MAKEUP OR DIRECT MOVE) */}
            {pendingAction?.type === 'reschedule_session' && rescheduleSessionPreview && (
              <div className="rounded-2xl border border-amber-200 dark:border-amber-500/35 bg-amber-50/75 dark:bg-amber-950/25 p-3 space-y-2.5 animate-fade-in">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
                    <CalendarClock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {rescheduleSessionPreview.markOff
                      ? 'Nghỉ dạy · Buổi dạy'
                      : 'Dời lịch · Buổi dạy'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {stepBadge}
                    {rescheduleSessionPreview.target && (
                      <span className="rounded-md bg-amber-600 px-2 py-0.5 text-[11px] font-bold text-white">
                        {rescheduleSessionPreview.target.classCode}
                      </span>
                    )}
                  </div>
                </div>

                {!rescheduleSessionPreview.target ? (
                  <div className="flex items-start gap-1.5 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50/90 dark:bg-rose-950/35 px-2.5 py-2 text-[11px] text-rose-700 dark:text-rose-200">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>
                      Không tìm thấy buổi dạy phù hợp (
                      {rescheduleSessionPreview.args.classCode ||
                        rescheduleSessionPreview.args.courseName ||
                        ''}
                      {rescheduleSessionPreview.args.matchDate
                        ? ` · ${formatDateVi(rescheduleSessionPreview.args.matchDate)}`
                        : ''}
                      ).
                    </span>
                  </div>
                ) : (
                  <div className="space-y-2 rounded-xl border border-white/80 dark:border-white/10 bg-white/90 dark:bg-[#2C2C2E]/90 p-2.5 text-xs">
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500 dark:text-[#A1A1AA]">Lớp / Môn:</span>
                      <span className="font-semibold text-slate-900 dark:text-[#F4F4F5] text-right">
                        {rescheduleSessionPreview.target.classCode} ·{' '}
                        {rescheduleSessionPreview.target.courseName}
                      </span>
                    </div>

                    {rescheduleSessionPreview.markOff ? (
                      <>
                        <div className="rounded-lg border border-slate-200/80 dark:border-[#3F3F42] bg-slate-50/80 dark:bg-[#3A3A3C]/50 px-2.5 py-2 space-y-1">
                          <div className="font-medium tabular-nums text-slate-800 dark:text-[#F4F4F5]">
                            <span className="font-semibold text-slate-600 dark:text-[#A1A1AA]">
                              Buổi nghỉ:{' '}
                            </span>
                            {getDayLabel(getDayOfWeek(rescheduleSessionPreview.target.date))},{' '}
                            {formatDateVi(rescheduleSessionPreview.target.date)} →{' '}
                            <span className="font-bold text-rose-700 dark:text-rose-300">
                              Nghỉ dạy (off)
                            </span>
                          </div>
                          <div className="text-[11px] tabular-nums text-slate-600 dark:text-[#A1A1AA]">
                            {SHIFT_MAP[rescheduleSessionPreview.target.shift].label} ·{' '}
                            {formatPeriodLabel(
                              rescheduleSessionPreview.target.startPeriod,
                              rescheduleSessionPreview.target.endPeriod
                            )}
                            {rescheduleSessionPreview.target.room
                              ? ` · Phòng ${rescheduleSessionPreview.target.room}`
                              : ''}
                          </div>
                        </div>

                        {rescheduleSessionPreview.resultingSession && (
                          <div className="rounded-lg border border-emerald-200/80 dark:border-emerald-800/60 bg-emerald-50/70 dark:bg-emerald-950/25 px-2.5 py-2 space-y-1">
                            <div className="font-semibold tabular-nums text-emerald-900 dark:text-emerald-100 leading-snug">
                              <span className="text-emerald-800 dark:text-emerald-300">
                                Lịch bù dự kiến:{' '}
                              </span>
                              {rescheduleSessionPreview.isAutoMakeup
                                ? 'Tự động xếp bù vào '
                                : 'Xếp bù vào '}
                              {getDayLabel(
                                getDayOfWeek(rescheduleSessionPreview.resultingSession.date)
                              )}
                              , {formatDateVi(rescheduleSessionPreview.resultingSession.date)} (
                              {SHIFT_MAP[rescheduleSessionPreview.resultingSession.shift].label},{' '}
                              {formatPeriodLabel(
                                rescheduleSessionPreview.resultingSession.startPeriod,
                                rescheduleSessionPreview.resultingSession.endPeriod
                              )}
                              {rescheduleSessionPreview.resultingSession.room
                                ? `, Phòng ${rescheduleSessionPreview.resultingSession.room}`
                                : ''}
                              )
                            </div>
                          </div>
                        )}
                      </>
                    ) : (
                      <>
                        <DiffRow
                          label="Ngày dạy"
                          before={`${getDayLabel(
                            getDayOfWeek(rescheduleSessionPreview.target.date)
                          )}, ${formatDateVi(rescheduleSessionPreview.target.date)}`}
                          after={`${getDayLabel(
                            getDayOfWeek(
                              rescheduleSessionPreview.resultingSession?.date ??
                                rescheduleSessionPreview.target.date
                            )
                          )}, ${formatDateVi(
                            rescheduleSessionPreview.resultingSession?.date ??
                              rescheduleSessionPreview.target.date
                          )}`}
                        />
                        <DiffRow
                          label="Tiết học"
                          before={`${SHIFT_MAP[rescheduleSessionPreview.target.shift].label} · ${formatPeriodLabel(
                            rescheduleSessionPreview.target.startPeriod,
                            rescheduleSessionPreview.target.endPeriod
                          )}`}
                          after={`${SHIFT_MAP[
                            rescheduleSessionPreview.resultingSession?.shift ??
                              rescheduleSessionPreview.target.shift
                          ].label} · ${formatPeriodLabel(
                            rescheduleSessionPreview.resultingSession?.startPeriod ??
                              rescheduleSessionPreview.target.startPeriod,
                            rescheduleSessionPreview.resultingSession?.endPeriod ??
                              rescheduleSessionPreview.target.endPeriod
                          )}`}
                        />
                        <DiffRow
                          label="Phòng học"
                          before={rescheduleSessionPreview.target.room || 'Chưa có'}
                          after={rescheduleSessionPreview.resultingSession?.room || 'Chưa có'}
                        />
                      </>
                    )}

                    {rescheduleSessionPreview.alreadyOff && (
                      <div className="flex items-start gap-1.5 rounded-lg border border-rose-200 dark:border-rose-800/60 bg-rose-50/90 dark:bg-rose-950/35 px-2 py-1.5 text-[11px] text-rose-700 dark:text-rose-200">
                        <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                        <span>Buổi dạy này đã ở trạng thái Báo nghỉ (off).</span>
                      </div>
                    )}

                    {!rescheduleSessionPreview.alreadyOff && rescheduleSessionPreview.error && (
                      <div className="flex items-start gap-1.5 rounded-lg border border-rose-200 dark:border-rose-800/60 bg-rose-50/90 dark:bg-rose-950/35 px-2 py-1.5 text-[11px] text-rose-700 dark:text-rose-200">
                        <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                        <span>{rescheduleSessionPreview.error}</span>
                      </div>
                    )}

                    {!rescheduleSessionPreview.alreadyOff &&
                      !rescheduleSessionPreview.isNoOp &&
                      rescheduleSessionPreview.conflicts.length > 0 && (
                        <div className="flex items-start gap-1.5 rounded-lg border border-amber-300 dark:border-amber-700/60 bg-amber-50/90 dark:bg-amber-950/40 px-2 py-1.5 text-[11px] text-amber-800 dark:text-amber-200">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                          <span>
                            Lưu ý: Lịch mới trùng khung giờ với{' '}
                            {rescheduleSessionPreview.conflicts.length} buổi khác — khi xác nhận hệ thống sẽ mở cảnh báo để bạn quyết định.
                          </span>
                        </div>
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
                    disabled={
                      !rescheduleSessionPreview.target ||
                      Boolean(rescheduleSessionPreview.error) ||
                      Boolean(rescheduleSessionPreview.isNoOp) ||
                      (rescheduleSessionPreview.markOff && rescheduleSessionPreview.alreadyOff)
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
                      {deleteSessionPreview.args.room
                        ? ` · P.${deleteSessionPreview.args.room}`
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
          </div>

          {footerContent && (
            <div className="shrink-0 border-t border-slate-200/70 dark:border-white/10 px-2.5 py-2 bg-white/60 dark:bg-[#2C2C2E]/60 backdrop-blur-md">
              {footerContent}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
