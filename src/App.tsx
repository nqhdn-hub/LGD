import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  CalendarDays,
  Eye,
  Lock,
  Moon,
  Search,
  Settings,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import type {
  AppData,
  AppLockConfig,
  AppTab,
  CalendarMode,
  Course,
  School,
  SemesterType,
  SessionStatus,
  Subject,
  TeachingSession,
  WeeklySlot,
} from './types/schedule';
import {
  getCurrentAcademicYear,
  getCurrentSemester,
  getCurrentSystemAcademicTerm,
  mergeAcademicYears,
  parseAcademicYearInput,
  validateDeleteAcademicYear,
} from './utils/academic';
import { formatFullDate, getTodayISO, getWeekStartMonday } from './utils/date';
import {
  createId,
  generateSessions,
  isSessionElapsed,
  markSessionOffWithReschedule,
  recalculateCourseSessions,
  rescheduleCourseFromDate,
  restoreOffSession,
  sortSessions,
  toggleSessionTaughtStatus,
  type CustomMakeupOption,
  type MoveSessionTargetOptions,
} from './utils/scheduleEngine';
import { type User } from 'firebase/auth';
import {
  clearPendingCloudSyncUid,
  clearSessionCourseFilters,
  clearStoredScheduleData,
  createEmptyAppData,
  formatMergeSummaryMessage,
  hasStoredLocalData,
  isLocalDataEncrypted,
  loadAndDecryptLocalAppData,
  loadAppData,
  loadPendingCloudSyncUid,
  loadPersistedUIState,
  loadSessionCourseFilters,
  mergeBackupData,
  rewrapStoredEnvelopeStrict,
  saveAppDataAuto,
  saveAppDataStrict,
  savePendingCloudSyncUid,
  savePersistedUIState,
  saveSessionCourseFilters,
  THEME_KEY,
  type RamEncryptionSession,
  type UnlockCryptoMaterial,
} from './utils/storage';
import {
  clearBiometricDek,
  isIndexedDbAvailable,
  saveBiometricDek,
} from './utils/biometricStorage';
import { isWebCryptoAvailable } from './utils/cryptoStorage';
import {
  deleteGeminiApiKey,
  hasStoredGeminiApiKey,
  loadGeminiApiKey,
  reencryptStoredGeminiApiKey,
  saveGeminiApiKey,
} from './utils/aiStorage';
import { mergeValidExcelRows } from './utils/excelImport';
import {
  clearFirebaseConfigOverride,
  getFirebaseConfig,
  isFirebaseConfigured,
  reinitializeFirebase,
  saveFirebaseConfigOverride,
  type FirebaseRuntimeConfig,
} from './firebase';
import {
  getNormalizedOwnerEmail,
  getStaticViewerEmails,
  isOwnerUser,
  isStaticViewerEmail,
  normalizeEmail,
  OWNER_EMAIL,
} from './config/sharing';
import {
  addSharedViewer,
  computeAppDataHash,
  fetchOwnerScheduleReadOnly,
  formatAuthErrorMessage,
  formatFirestoreErrorMessage,
  listSharedViewers,
  mergeRemoteAppData,
  publishSharedOwnerRecord,
  pushUserScheduleDoc,
  removeSharedViewer,
  resolveViewerAccess,
  signInWithGooglePopup,
  signOutGoogle,
  subscribeAuthState,
  subscribeUserScheduleDoc,
  syncUserScheduleNow,
} from './utils/cloudSync';
import { detectConflicts, getDayConflictingSessions, type ScheduleConflict } from './utils/conflicts';
import {
  clearAppHiddenTimestamp,
  clearAppUnlockedForSession,
  evaluateAutoLockOnMount,
  evaluateAutoLockOnResume,
  markAppUnlockedForSession,
  recordAppHiddenTimestamp,
  registerBiometricCredential,
  saveBiometricCredentialId,
  saveStandaloneAppLock,
} from './utils/appLock';
import { HistoryNavigationProvider } from './hooks/useHistoryNavigation';
import { AddSubjectSheet } from './components/AddSubjectSheet';
import { AiAssistantSheet } from './components/AiAssistantSheet';
import { AppLockScreen } from './components/AppLockScreen';
import { ConflictWarningSheet } from './components/ConflictWarningSheet';
import { CourseFormSheet } from './components/CourseFormSheet';
import { CoursesTab } from './components/CoursesTab';
import { DayConflictsSheet } from './components/DayConflictsSheet';
import { EditSessionSheet } from './components/EditSessionSheet';
import { OffMakeupSheet, type OffMakeupConfirmPayload } from './components/OffMakeupSheet';
import {
  PinSetupSheet,
  type PinSetupSheetIntent,
  type SaveAppLockOptions,
} from './components/PinSetupSheet';
import { RescheduleSheet } from './components/RescheduleSheet';
import { ScheduleTab, type ScheduleExternalSwipeBridge } from './components/ScheduleTab';
import { SettingsTab } from './components/SettingsTab';
import { StandaloneSessionSheet } from './components/StandaloneSessionSheet';
import { StatsTab, type StatsExternalCommand, type StatsPerspective } from './components/StatsTab';
import { SubjectManagerSheet } from './components/SubjectManagerSheet';
import type {
  AiNavigateTabArgs,
  AiSessionTargetStatus,
  AiSettingsSection,
} from './types/ai';
import {
  applySubjectUpdateInAppData,
  composeClassCode,
  doesCourseMatchSubjectForSync,
  formatSubjectCode,
  formatSubjectName,
  normalizeSubjectKey,
  resolveBaseClassNameForSubjectUpdate,
  syncSubjectUpdateAcrossCoursesAndSessions,
  validateDeleteSubject,
  type SubjectUpdateInput,
} from './utils/subjects';
import {
  findSessionsByDateAndShift,
  getShiftLabelVi,
  normalizeSessionDateISO,
  resolveTargetSchool,
} from './utils/aiHelpers';

export default function App() {
  const initialHadLocalRef = React.useRef<boolean>(hasStoredLocalData());
  const initialEncryptedRef = React.useRef<boolean>(isLocalDataEncrypted());
  const initialUIStateRef = React.useRef(loadPersistedUIState());
  const initialSetupRef = React.useRef<{
    stateData: AppData;
    locked: boolean;
    unlockedLocal: boolean;
  } | null>(null);
  if (!initialSetupRef.current) {
    const loaded = loadAppData();
    const shouldLock = evaluateAutoLockOnMount(loaded.appLock, initialEncryptedRef.current);
    const stateData: AppData = shouldLock
        ? {
            ...createEmptyAppData(),
            ...(loaded.appLock ? { appLock: loaded.appLock } : {}),
          }
        : loaded;
    initialSetupRef.current = {
      stateData,
      locked: shouldLock,
      unlockedLocal: !shouldLock && !initialEncryptedRef.current,
    };
  }
  const [data, setData] = useState<AppData>(() => initialSetupRef.current!.stateData);
  const [isLocked, setIsLocked] = useState<boolean>(() => initialSetupRef.current!.locked);
  const isLockedRef = React.useRef<boolean>(isLocked);
  isLockedRef.current = isLocked;
  const ramSessionRef = React.useRef<RamEncryptionSession | null>(null);
  const hasUnlockedLocalDataRef = React.useRef<boolean>(initialSetupRef.current.unlockedLocal);
  const recoveryForceDisableLockRef = React.useRef<boolean>(false);
  const skipNextLocalAutosaveRef = React.useRef<boolean>(false);
  const [firebaseConfigVersion, setFirebaseConfigVersion] = useState(0);
  const runtimeFirebaseConfig = useMemo(
    () => getFirebaseConfig(),
    [firebaseConfigVersion]
  );
  const firebaseConfiguredState =
    runtimeFirebaseConfig.source !== 'none' || isFirebaseConfigured;
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(() => isFirebaseConfigured);
  const [authBusy, setAuthBusy] = useState<boolean>(false);
  const [accessMode, setAccessMode] = useState<
    'local' | 'checking' | 'owner' | 'viewer' | 'personal'
  >('local');
  const [viewerOwnerUid, setViewerOwnerUid] = useState<string | null>(null);
  const [viewerData, setViewerData] = useState<AppData | null>(null);
  const [sharedViewerEmails, setSharedViewerEmails] = useState<string[]>(() =>
    getStaticViewerEmails()
  );
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const isSyncingRef = React.useRef<boolean>(isSyncing);
  isSyncingRef.current = isSyncing;
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>(
    () => initialUIStateRef.current.activeTab ?? 'schedule'
  );
  const [calendarMode, setCalendarMode] = useState<CalendarMode>(
    () => initialUIStateRef.current.calendarMode ?? 'week'
  );
  const suppressAutoLockRef = React.useRef(false);

  const isReadOnlyViewer = accessMode === 'viewer';
  const isOwnerSession = accessMode === 'owner';

  const activeData = useMemo<AppData>(() => {
    if (accessMode === 'viewer') {
      return viewerData ?? createEmptyAppData();
    }
    if (accessMode === 'checking') {
      return createEmptyAppData();
    }
    return data;
  }, [accessMode, viewerData, data]);

  const clientIdRef = React.useRef<string>(createId('client'));
  const latestDataRef = React.useRef<AppData>(data);
  latestDataRef.current = data;
  const authUidRef = React.useRef<string | null>(authUser?.uid ?? null);
  authUidRef.current = authUser?.uid ?? null;
  const accessModeRef = React.useRef(accessMode);
  accessModeRef.current = accessMode;
  const lastCloudHashRef = React.useRef<string | null>(null);
  const pendingLocalPushRef = React.useRef<boolean>(false);
  const inFlightPushCountRef = React.useRef<number>(0);
  const lastLocalPushSentAtRef = React.useRef<number>(0);
  const lastPushedOrInFlightHashRef = React.useRef<string | null>(null);
  const lastSavedLocalHashRef = React.useRef<string | null>(null);
  const firestorePushChainRef = React.useRef<Promise<boolean>>(Promise.resolve(true));
  const pendingUpsertedSubjectsRef = React.useRef<Map<string, Subject>>(new Map());
  const pendingDeletedSubjectIdsRef = React.useRef<Set<string>>(new Set());
  const pendingAddedAcademicYearsRef = React.useRef<Set<string>>(new Set());
  const pendingDeletedAcademicYearsRef = React.useRef<Set<string>>(new Set());
  const academicYearsUpdatedAtRef = React.useRef<number>(0);
  const hasPendingCloudSyncRef = React.useRef<boolean>(Boolean(loadPendingCloudSyncUid()));
  const skipNextCloudPushRef = React.useRef<boolean>(false);
  const lastKnownLocalHashRef = React.useRef<string | null>(
    initialSetupRef.current.unlockedLocal
      ? computeAppDataHash(initialSetupRef.current.stateData)
      : null
  );
  const migratedUidsRef = React.useRef<Set<string>>(new Set());
  const lastResumeSyncCheckRef = React.useRef<number>(0);

  const reconcileRemoteState = useCallback(
    (
      remoteData: AppData,
      localData: AppData = latestDataRef.current,
      options?: { hasPendingLocalChanges?: boolean; remoteDocUpdatedAt?: number }
    ): { merged: AppData; needsPushBack: boolean } => {
      return mergeRemoteAppData({
        remoteData,
        localData,
        pendingUpsertedSubjects: pendingUpsertedSubjectsRef.current,
        pendingDeletedSubjectIds: pendingDeletedSubjectIdsRef.current,
        pendingAddedAcademicYears: pendingAddedAcademicYearsRef.current,
        pendingDeletedAcademicYears: pendingDeletedAcademicYearsRef.current,
        localAcademicYearsUpdatedAt: academicYearsUpdatedAtRef.current,
        hasPendingLocalChanges: options?.hasPendingLocalChanges ?? false,
        remoteDocUpdatedAt: options?.remoteDocUpdatedAt,
      });
    },
    []
  );

  const executeFirestorePush = useCallback(
    (uid: string, snapshot: AppData, hash: string): Promise<boolean> => {
      inFlightPushCountRef.current += 1;
      pendingLocalPushRef.current = true;
      lastPushedOrInFlightHashRef.current = hash;
      const attemptAt = Date.now();
      if (attemptAt > lastLocalPushSentAtRef.current) {
        lastLocalPushSentAtRef.current = attemptAt;
      }
      setIsSyncing(true);

      const task = firestorePushChainRef.current.then(async () => {
        try {
          const writtenAt = await pushUserScheduleDoc(uid, snapshot, clientIdRef.current);
          if (writtenAt > lastLocalPushSentAtRef.current) {
            lastLocalPushSentAtRef.current = writtenAt;
          }
          lastCloudHashRef.current = hash;
          if (computeAppDataHash(latestDataRef.current) === hash) {
            hasPendingCloudSyncRef.current = false;
            clearPendingCloudSyncUid();
          }
          setSyncError(null);
          setLastSyncedAt(Date.now());
          return true;
        } catch (err) {
          if (lastPushedOrInFlightHashRef.current === hash) {
            lastPushedOrInFlightHashRef.current = null;
          }
          hasPendingCloudSyncRef.current = true;
          savePendingCloudSyncUid(uid);
          const { code, message } = formatFirestoreErrorMessage(err);
          if (code !== 'unavailable') {
            setSyncError(message);
          }
          return false;
        } finally {
          inFlightPushCountRef.current = Math.max(0, inFlightPushCountRef.current - 1);
          if (inFlightPushCountRef.current === 0) {
            pendingLocalPushRef.current = false;
            setIsSyncing(false);
          }
        }
      });

      firestorePushChainRef.current = task.catch(() => false);
      return task;
    },
    []
  );

  const persistLocalAndCloudImmediate = useCallback(
    async (snapshot: AppData, hash: string) => {
      lastSavedLocalHashRef.current = hash;

      const uid = authUidRef.current;
      const mode = accessModeRef.current;
      const shouldPushCloud = Boolean(
        isFirebaseConfigured &&
          uid &&
          mode !== 'viewer' &&
          mode !== 'checking' &&
          mode !== 'local' &&
          lastPushedOrInFlightHashRef.current !== hash
      );

      // Claim in-flight status synchronously BEFORE awaiting localStorage encryption
      // so the 250ms debounce useEffect cannot fire a racing duplicate push.
      if (shouldPushCloud) {
        lastPushedOrInFlightHashRef.current = hash;
        pendingLocalPushRef.current = true;
      }

      try {
        await saveAppDataAuto(snapshot, ramSessionRef.current);
      } catch (err) {
        console.error('[persistLocalAndCloudImmediate] Local storage persistence failed:', err);
      }

      if (!shouldPushCloud || !uid) {
        return;
      }

      await executeFirestorePush(uid, snapshot, hash);
    },
    [executeFirestorePush]
  );

  const [todayISO, setTodayISO] = useState<string>(() => getTodayISO());
  const currentSystemTerm = useMemo(() => getCurrentSystemAcademicTerm(), []);
  const defaultCurrentSemester = useMemo(() => getCurrentSemester(), []);
  const initialSessionCourseFiltersRef = React.useRef(loadSessionCourseFilters());
  const hasUserChangedCourseYearFilterRef = React.useRef<boolean>(
    Boolean(initialSessionCourseFiltersRef.current.courseYearFilter)
  );
  const hasUserChangedCourseSemesterFilterRef = React.useRef<boolean>(
    Boolean(initialSessionCourseFiltersRef.current.courseSemesterFilter)
  );
  const [weekStart, setWeekStart] = useState<string>(
    () => initialUIStateRef.current.weekStart ?? getWeekStartMonday(todayISO)
  );
  const [monthKey, setMonthKey] = useState<string>(
    () => initialUIStateRef.current.monthKey ?? todayISO.slice(0, 7)
  );
  const [selectedDate, setSelectedDate] = useState<string>(
    () => initialUIStateRef.current.selectedDate ?? todayISO
  );
  const [selectedCourseId, setSelectedCourseId] = useState<string | null>(
    () => initialUIStateRef.current.selectedCourseId ?? null
  );
  const [courseYearFilter, setCourseYearFilter] = useState<string>(() => {
    if (initialSessionCourseFiltersRef.current.courseYearFilter) {
      return initialSessionCourseFiltersRef.current.courseYearFilter;
    }
    const initialYears = mergeAcademicYears(data.academicYears, data.courses, data.sessions);
    if (initialYears.includes(currentSystemTerm.academicYear)) {
      return currentSystemTerm.academicYear;
    }
    return initialYears[0] ?? currentSystemTerm.academicYear;
  });
  const [courseSemesterFilter, setCourseSemesterFilter] = useState<'all' | SemesterType>(
    () => initialSessionCourseFiltersRef.current.courseSemesterFilter ?? defaultCurrentSemester
  );
  const handleCourseYearFilterChange = useCallback((nextYear: string) => {
    hasUserChangedCourseYearFilterRef.current = true;
    setCourseYearFilter(nextYear);
  }, []);
  const handleCourseSemesterFilterChange = useCallback((nextSemester: 'all' | SemesterType) => {
    hasUserChangedCourseSemesterFilterRef.current = true;
    setCourseSemesterFilter(nextSemester);
  }, []);

  useEffect(() => {
    if (
      !hasUserChangedCourseYearFilterRef.current &&
      !hasUserChangedCourseSemesterFilterRef.current
    ) {
      return;
    }
    saveSessionCourseFilters({
      ...(hasUserChangedCourseYearFilterRef.current ? { courseYearFilter } : {}),
      ...(hasUserChangedCourseSemesterFilterRef.current
        ? { courseSemesterFilter }
        : {}),
    });
  }, [courseYearFilter, courseSemesterFilter]);

  const [statYear, setStatYear] = useState<string>(() => {
    const saved = initialUIStateRef.current.statYear;
    if (saved && saved !== 'all') {
      return saved;
    }
    return getCurrentAcademicYear();
  });
  const [statSemester, setStatSemester] = useState<'all' | SemesterType>(
    () => initialUIStateRef.current.statSemester ?? currentSystemTerm.semester
  );
  const [globalSearchOpen, setGlobalSearchOpen] = useState<boolean>(false);
  const [globalSearchQuery, setGlobalSearchQuery] = useState<string>('');
  const [isSearchFocused, setIsSearchFocused] = useState<boolean>(false);
  const [coursesFabOpen, setCoursesFabOpen] = useState<boolean>(false);
  const [settingsExcelModalOpen, setSettingsExcelModalOpen] = useState<boolean>(false);
  const [settingsClearModalOpen, setSettingsClearModalOpen] = useState<boolean>(false);
  const [geminiApiKey, setGeminiApiKey] = useState<string | null>(null);
  const [hasSavedAiKey, setHasSavedAiKey] = useState<boolean>(() => hasStoredGeminiApiKey());
  const [aiAssistantOpen, setAiAssistantOpen] = useState<boolean>(false);
  const searchInputRef = React.useRef<HTMLInputElement | null>(null);
  const searchButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const aiKeyInputRef = React.useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isLocked) return;
    let cancelled = false;
    void loadGeminiApiKey(ramSessionRef.current).then((loaded) => {
      if (cancelled) return;
      setGeminiApiKey(loaded);
      setHasSavedAiKey(hasStoredGeminiApiKey());
    });
    return () => {
      cancelled = true;
    };
  }, [isLocked]);

  useEffect(() => {
    if (!globalSearchOpen) {
      setIsSearchFocused(false);
    }
  }, [globalSearchOpen]);

  useEffect(() => {
    if (!globalSearchOpen) return;
    const handleMouseDownOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      const searchBox = document.getElementById('global-search-container');
      if (
        searchBox &&
        !searchBox.contains(target) &&
        searchButtonRef.current &&
        !searchButtonRef.current.contains(target)
      ) {
        setGlobalSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', handleMouseDownOutside);
    document.addEventListener('touchstart', handleMouseDownOutside);
    return () => {
      document.removeEventListener('mousedown', handleMouseDownOutside);
      document.removeEventListener('touchstart', handleMouseDownOutside);
    };
  }, [globalSearchOpen]);

  // Persist active tab, calendar position, and filters so OS tab kills restore exact state
  useEffect(() => {
    savePersistedUIState({
      activeTab,
      calendarMode,
      weekStart,
      monthKey,
      selectedDate,
      selectedCourseId,
      courseYearFilter,
      courseSemesterFilter,
      statYear,
      statSemester,
    });
  }, [
    activeTab,
    calendarMode,
    weekStart,
    monthKey,
    selectedDate,
    selectedCourseId,
    courseYearFilter,
    courseSemesterFilter,
    statYear,
    statSemester,
  ]);

  // Clear stale restored selectedCourseId only after authoritative course data is available
  useEffect(() => {
    if (!selectedCourseId) return;
    if (isLocked && data.appLock?.enabled) return;
    if (!hasUnlockedLocalDataRef.current && accessMode !== 'viewer') return;
    if (accessMode === 'checking') return;
    if (accessMode === 'viewer' && viewerData === null) return;
    if (!activeData.courses.some((c) => c.id === selectedCourseId)) {
      setSelectedCourseId(null);
    }
  }, [
    selectedCourseId,
    isLocked,
    data.appLock?.enabled,
    accessMode,
    viewerData,
    activeData.courses,
  ]);

  // Dark / Light mode synced with localStorage
  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      return localStorage.getItem(THEME_KEY) === 'dark';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem(THEME_KEY, isDark ? 'dark' : 'light');
    } catch {}
    const meta = document.getElementById('theme-color-meta');
    if (meta) {
      meta.setAttribute('content', isDark ? '#1C1C1E' : '#F8FAFC');
    }
  }, [isDark]);

  // Toast feedback
  const [toast, setToast] = useState<{ message: string; durationMs: number; key: number } | null>(
    null
  );
  const notify = useCallback((message: string, durationMs = 2600) => {
    setToast({ message, durationMs, key: Date.now() });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), toast.durationMs);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Listen to Firebase Auth state changes (Google Sign-In)
  useEffect(() => {
    setAuthLoading(isFirebaseConfigured);
    const unsubscribe = subscribeAuthState((user) => {
      setAuthUser(user);
      setAuthLoading(false);
      lastCloudHashRef.current = null;
      setSyncError(null);
      setLastSyncedAt(null);
      if (!user) {
        setAccessMode('local');
        setViewerOwnerUid(null);
        setViewerData(null);
        setSharedViewerEmails(getStaticViewerEmails());
        setIsSyncing(false);
      } else if (isOwnerUser(user)) {
        setAccessMode('owner');
        setViewerOwnerUid(null);
        setViewerData(null);
      } else {
        setAccessMode('checking');
        setViewerOwnerUid(null);
        setViewerData(null);
      }
    });
    return unsubscribe;
  }, [firebaseConfigVersion]);

  // Resolve owner / viewer / personal access whenever signed-in user changes
  useEffect(() => {
    if (!isFirebaseConfigured || !authUser) return;
    let cancelled = false;

    if (isOwnerUser(authUser)) {
      const ownerEmail = normalizeEmail(authUser.email) || getNormalizedOwnerEmail();
      publishSharedOwnerRecord(authUser.uid, ownerEmail).catch(() => {});
      listSharedViewers(getNormalizedOwnerEmail())
        .then((dynamicList) => {
          if (cancelled) return;
          const merged = Array.from(
            new Set([...getStaticViewerEmails(), ...dynamicList])
          ).sort((a, b) => a.localeCompare(b));
          setSharedViewerEmails(merged);
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }

    setIsSyncing(true);
    resolveViewerAccess(authUser)
      .then((res) => {
        if (cancelled) return;
        if (res.isViewer) {
          setAccessMode('viewer');
          setViewerOwnerUid(res.ownerUid);
          if (!res.ownerUid) {
            setIsSyncing(false);
            setSyncError(
              `Không tìm thấy dữ liệu lịch của ${OWNER_EMAIL}. Chủ sở hữu cần đăng nhập đồng bộ ít nhất 1 lần hoặc cấu hình OWNER_UID.`
            );
          }
        } else {
          setAccessMode('personal');
          setViewerOwnerUid(null);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setAccessMode('personal');
        setViewerOwnerUid(null);
      });

    return () => {
      cancelled = true;
    };
  }, [authUser, firebaseConfigVersion]);

  // Subscribe to real-time Firestore updates:
  // - Owner / Personal: bidirectional sync on users/{authUser.uid}/data/lgd_state
  // - Authorized Viewer: read-only subscription to users/{viewerOwnerUid}/data/lgd_state
  useEffect(() => {
    const uid = authUser?.uid;
    if (!isFirebaseConfigured || !uid) return;
    if (accessMode === 'checking' || accessMode === 'local') return;
    if (isLocked && data.appLock?.enabled) return;

    if (accessMode === 'viewer') {
      if (!viewerOwnerUid) return;

      lastCloudHashRef.current = null;
      setSyncError(null);
      setIsSyncing(true);

      const unsubscribe = subscribeUserScheduleDoc(
        viewerOwnerUid,
        {
          onRemoteData: (remoteData, remoteHash, syncedAt) => {
            setSyncError(null);
            setIsSyncing(false);
            setLastSyncedAt(syncedAt);
            lastCloudHashRef.current = remoteHash;
            setViewerData(remoteData);
          },
          onSyncedAt: (syncedAt) => {
            setSyncError(null);
            setIsSyncing(false);
            setLastSyncedAt(syncedAt);
          },
          onServerDocMissing: () => {
            setIsSyncing(false);
            setViewerData(createEmptyAppData());
            setSyncError(`Chủ sở hữu (${OWNER_EMAIL}) chưa đồng bộ lịch lên Google Cloud.`);
          },
          onError: (message, code) => {
            setIsSyncing(false);
            if (code !== 'unavailable') {
              setSyncError(message);
            }
          },
        },
        { readOnly: true }
      );

      return () => {
        unsubscribe();
      };
    }

    lastCloudHashRef.current = null;
    setSyncError(null);
    setIsSyncing(true);

    const unsubscribe = subscribeUserScheduleDoc(uid, {
      onRemoteData: (remoteData, remoteHash, syncedAt, meta) => {
        if (isLockedRef.current || !hasUnlockedLocalDataRef.current) return;
        if (inFlightPushCountRef.current > 0 || pendingLocalPushRef.current) return;

        const current = latestDataRef.current;
        const currentHash = computeAppDataHash(current);

        if (
          meta?.updatedBy === clientIdRef.current &&
          typeof meta.updatedAt === 'number' &&
          meta.updatedAt <= lastLocalPushSentAtRef.current &&
          remoteHash !== currentHash
        ) {
          return;
        }
        setSyncError(null);
        setIsSyncing(false);
        setLastSyncedAt(syncedAt);
        lastCloudHashRef.current = remoteHash;

        if (remoteHash === currentHash) {
          hasPendingCloudSyncRef.current = false;
          clearPendingCloudSyncUid();
          pendingUpsertedSubjectsRef.current.clear();
          pendingDeletedSubjectIdsRef.current.clear();
          pendingAddedAcademicYearsRef.current.clear();
          pendingDeletedAcademicYearsRef.current.clear();
          return;
        }

        const pendingUid = loadPendingCloudSyncUid();
        const hasPendingSubjectOps =
          pendingUpsertedSubjectsRef.current.size > 0 ||
          pendingDeletedSubjectIdsRef.current.size > 0;
        const hasPendingAcademicYearOps =
          pendingAddedAcademicYearsRef.current.size > 0 ||
          pendingDeletedAcademicYearsRef.current.size > 0;
        const hasLocalUnsyncedEdits =
          hasPendingCloudSyncRef.current ||
          hasPendingSubjectOps ||
          hasPendingAcademicYearOps ||
          pendingUid === uid ||
          pendingUid === 'local';

        if (hasLocalUnsyncedEdits) {
          if (
            pendingUid === 'local' &&
            current.courses.length === 0 &&
            current.sessions.length === 0 &&
            (remoteData.courses.length > 0 || remoteData.sessions.length > 0)
          ) {
            const { merged: mergedCore } = reconcileRemoteState(remoteData, current, {
              hasPendingLocalChanges: true,
              remoteDocUpdatedAt: meta?.updatedAt,
            });
            const keepLocalAppLock =
              recoveryForceDisableLockRef.current ||
              Boolean(
                ramSessionRef.current &&
                  current.appLock?.enabled &&
                  remoteData.appLock?.enabled &&
                  remoteData.appLock.credentialHash !== current.appLock.credentialHash
              );
            const mergedAppLock = keepLocalAppLock
              ? current.appLock
              : remoteData.appLock
              ? {
                  ...remoteData.appLock,
                  ...(current.appLock?.biometricEnabled ? { biometricEnabled: true } : {}),
                }
              : current.appLock;
            const merged: AppData = {
              ...mergedCore,
              ...(mergedAppLock ? { appLock: mergedAppLock } : {}),
            };
            const mergedHash = computeAppDataHash(merged);
            hasPendingCloudSyncRef.current = true;
            savePendingCloudSyncUid(uid);
            latestDataRef.current = merged;
            lastKnownLocalHashRef.current = mergedHash;
            lastSavedLocalHashRef.current = mergedHash;
            setData(merged);
            void saveAppDataAuto(merged, ramSessionRef.current);
            void executeFirestorePush(uid, merged, mergedHash);
            return;
          }

          hasPendingCloudSyncRef.current = true;
          savePendingCloudSyncUid(uid);
          void executeFirestorePush(uid, current, currentHash);
          return;
        }

        const reconciled = reconcileRemoteState(remoteData, current, {
          hasPendingLocalChanges: false,
          remoteDocUpdatedAt: meta?.updatedAt,
        });
        const keepLocalAppLock =
          recoveryForceDisableLockRef.current ||
          Boolean(
            ramSessionRef.current &&
              current.appLock?.enabled &&
              remoteData.appLock?.enabled &&
              remoteData.appLock.credentialHash !== current.appLock.credentialHash
          );
        const mergedAppLock = keepLocalAppLock
          ? current.appLock
          : remoteData.appLock
          ? {
              ...remoteData.appLock,
              ...(current.appLock?.biometricEnabled ? { biometricEnabled: true } : {}),
              ...(!remoteData.appLock.encryptionSalt &&
              ramSessionRef.current &&
              remoteData.appLock.credentialHash === current.appLock?.credentialHash
                ? {
                    encryptionSalt: ramSessionRef.current.salt,
                    encryptionIterations: ramSessionRef.current.iterations,
                  }
                : {}),
            }
          : current.appLock;
        const merged: AppData = {
          ...reconciled.merged,
          ...(mergedAppLock ? { appLock: mergedAppLock } : {}),
        };
        const mergedHash = computeAppDataHash(merged);
        skipNextCloudPushRef.current = !reconciled.needsPushBack;
        hasPendingCloudSyncRef.current = reconciled.needsPushBack;
        if (reconciled.needsPushBack) {
          savePendingCloudSyncUid(uid);
        } else {
          clearPendingCloudSyncUid();
        }
        latestDataRef.current = merged;
        lastKnownLocalHashRef.current = mergedHash;
        lastSavedLocalHashRef.current = mergedHash;
        setData(merged);
        void saveAppDataAuto(merged, ramSessionRef.current);
        if (reconciled.needsPushBack) {
          void executeFirestorePush(uid, merged, mergedHash);
        }
      },
      onSyncedAt: (syncedAt) => {
        setSyncError(null);
        setIsSyncing(false);
        setLastSyncedAt(syncedAt);
      },
      onServerDocMissing: () => {
        if (isLockedRef.current || !hasUnlockedLocalDataRef.current) {
          setIsSyncing(false);
          return;
        }
        if (migratedUidsRef.current.has(uid)) {
          setIsSyncing(false);
          return;
        }
        migratedUidsRef.current.add(uid);
        const snapshot = latestDataRef.current;
        const localHash = computeAppDataHash(snapshot);
        lastCloudHashRef.current = localHash;
        pushUserScheduleDoc(uid, snapshot, clientIdRef.current)
          .then(() => {
            if (computeAppDataHash(latestDataRef.current) === localHash) {
              hasPendingCloudSyncRef.current = false;
              clearPendingCloudSyncUid();
            }
            setSyncError(null);
            setIsSyncing(false);
            setLastSyncedAt(Date.now());
            if (
              initialHadLocalRef.current ||
              snapshot.courses.length > 0 ||
              snapshot.sessions.length > 0
            ) {
              notify('Đã tự động đẩy dữ liệu cục bộ lên tài khoản Google.');
            }
          })
          .catch((err) => {
            setIsSyncing(false);
            const { code, message } = formatFirestoreErrorMessage(err);
            if (code !== 'unavailable') {
              setSyncError(message);
            }
          });
      },
      onError: (message, code) => {
        setIsSyncing(false);
        if (code !== 'unavailable') {
          setSyncError(message);
        }
      },
    });

    return () => {
      unsubscribe();
    };
  }, [authUser?.uid, accessMode, viewerOwnerUid, isLocked, Boolean(data.appLock?.enabled), notify, firebaseConfigVersion]);

  // Persist app data locally on every change (offline-first) and debounce-sync when signed in as owner/personal
  useEffect(() => {
    if (!hasUnlockedLocalDataRef.current || isLockedRef.current) {
      return;
    }
    const currentHash = computeAppDataHash(data);

    if (skipNextLocalAutosaveRef.current) {
      skipNextLocalAutosaveRef.current = false;
    } else if (lastSavedLocalHashRef.current !== currentHash) {
      lastSavedLocalHashRef.current = currentHash;
      void saveAppDataAuto(data, ramSessionRef.current);
    }

    if (skipNextCloudPushRef.current) {
      skipNextCloudPushRef.current = false;
      lastKnownLocalHashRef.current = currentHash;
      return;
    }

    if (lastKnownLocalHashRef.current !== null && lastKnownLocalHashRef.current !== currentHash) {
      hasPendingCloudSyncRef.current = true;
      savePendingCloudSyncUid(authUser?.uid ?? 'local');
    }
    lastKnownLocalHashRef.current = currentHash;

    const uid = authUser?.uid;
    if (
      !isFirebaseConfigured ||
      !uid ||
      accessMode === 'viewer' ||
      accessMode === 'checking' ||
      accessMode === 'local'
    ) {
      return;
    }
    if (lastCloudHashRef.current === null) {
      return;
    }
    if (lastCloudHashRef.current === currentHash) {
      if (inFlightPushCountRef.current === 0) {
        hasPendingCloudSyncRef.current = false;
        clearPendingCloudSyncUid();
      }
      return;
    }
    if (lastPushedOrInFlightHashRef.current === currentHash) {
      return;
    }

    pendingLocalPushRef.current = true;
    setIsSyncing(true);
    let flushed = false;
    const executePush = () => {
      if (flushed) return;
      flushed = true;
      if (
        lastPushedOrInFlightHashRef.current === currentHash ||
        computeAppDataHash(latestDataRef.current) !== currentHash
      ) {
        if (inFlightPushCountRef.current === 0) {
          pendingLocalPushRef.current = false;
          setIsSyncing(false);
        }
        return;
      }
      void executeFirestorePush(uid, data, currentHash);
    };

    const timer = window.setTimeout(executePush, 250);
    const handlePageHideFlush = () => {
      if (!flushed) {
        window.clearTimeout(timer);
        executePush();
      }
    };
    window.addEventListener('pagehide', handlePageHideFlush);

    return () => {
      window.removeEventListener('pagehide', handlePageHideFlush);
      window.clearTimeout(timer);
      if (inFlightPushCountRef.current === 0) {
        pendingLocalPushRef.current = false;
      }
    };
  }, [data, authUser?.uid, accessMode, executeFirestorePush]);

  const handleGoogleSignIn = useCallback(async () => {
    if (authBusy) return;
    suppressAutoLockRef.current = true;
    setAuthBusy(true);
    setSyncError(null);
    try {
      const result = await signInWithGooglePopup();
      if (result.ok) {
        const label = result.user.displayName || result.user.email || 'Google';
        notify(`Đã đăng nhập Google (${label}).`);
      } else {
        setSyncError(result.message);
        notify(result.message, 6000);
      }
    } catch (err) {
      console.error('[GoogleSignIn][UI] Unhandled error:', err);
      const errMsg = formatAuthErrorMessage(err);
      setSyncError(errMsg);
      notify(errMsg, 6000);
    } finally {
      setAuthBusy(false);
      window.setTimeout(() => {
        suppressAutoLockRef.current = false;
      }, 400);
    }
  }, [authBusy, notify]);

  const handleGoogleSignOut = useCallback(async () => {
    if (authBusy) return;
    setAuthBusy(true);
    try {
      await signOutGoogle();
      await clearBiometricDek();
      saveBiometricCredentialId(null);
      if (latestDataRef.current.appLock?.biometricEnabled) {
        const updatedLock: AppLockConfig = {
          ...latestDataRef.current.appLock,
          biometricEnabled: false,
          updatedAt: new Date().toISOString(),
        };
        saveStandaloneAppLock(updatedLock);
        setData((prev) =>
          prev.appLock ? { ...prev, appLock: updatedLock } : prev
        );
      }
      lastCloudHashRef.current = null;
      hasPendingCloudSyncRef.current = false;
      clearPendingCloudSyncUid();
      setAccessMode('local');
      setViewerOwnerUid(null);
      setViewerData(null);
      setLastSyncedAt(null);
      setSyncError(null);
      notify('Đã đăng xuất Google. Dữ liệu cục bộ vẫn được giữ an toàn trên máy.');
    } catch {
      notify('Không thể đăng xuất lúc này. Vui lòng thử lại.');
    } finally {
      setAuthBusy(false);
    }
  }, [authBusy, notify]);

  const handleSaveFirebaseConfig = useCallback(
    async (config: FirebaseRuntimeConfig): Promise<boolean> => {
      if (isReadOnlyViewer) return false;
      try {
        if (authUser) {
          await signOutGoogle().catch(() => {});
        }
        saveFirebaseConfigOverride(config);
        const configured = await reinitializeFirebase();
        lastCloudHashRef.current = null;
        setSyncError(null);
        setLastSyncedAt(null);
        setAuthUser(null);
        setAccessMode('local');
        setViewerOwnerUid(null);
        setViewerData(null);
        setFirebaseConfigVersion((v) => v + 1);
        notify(
          configured
            ? 'Đã lưu cấu hình Firebase. Bạn có thể đăng nhập Google để đồng bộ ngay.'
            : 'Cấu hình Firebase chưa đầy đủ.'
        );
        return configured;
      } catch {
        notify('Không thể khởi tạo Firebase với cấu hình đã nhập. Vui lòng kiểm tra lại.');
        return false;
      }
    },
    [authUser, isReadOnlyViewer, notify]
  );

  const handleResetFirebaseConfig = useCallback(async (): Promise<boolean> => {
    if (isReadOnlyViewer) return false;
    try {
      if (authUser) {
        await signOutGoogle().catch(() => {});
      }
      clearFirebaseConfigOverride();
      const configured = await reinitializeFirebase();
      lastCloudHashRef.current = null;
      setSyncError(null);
      setLastSyncedAt(null);
      setAuthUser(null);
      setAccessMode('local');
      setViewerOwnerUid(null);
      setViewerData(null);
      setFirebaseConfigVersion((v) => v + 1);
      notify(
        configured
          ? 'Đã khôi phục cấu hình Firebase mặc định.'
          : 'Đã xóa cấu hình Firebase nhập tay. Dữ liệu cục bộ vẫn được giữ an toàn.'
      );
      return true;
    } catch {
      notify('Không thể khôi phục cấu hình Firebase mặc định.');
      return false;
    }
  }, [authUser, isReadOnlyViewer, notify]);

  const handleSyncNow = useCallback(async () => {
    const uid = authUser?.uid;
    if (!uid || isSyncing || accessMode === 'checking') return;

    if (accessMode === 'viewer') {
      if (!viewerOwnerUid) {
        notify('Chưa xác định được tài khoản chủ sở hữu lịch.');
        return;
      }
      setIsSyncing(true);
      setSyncError(null);
      try {
        const res = await fetchOwnerScheduleReadOnly(viewerOwnerUid);
        setLastSyncedAt(res.syncedAt);
        lastCloudHashRef.current = res.hash;
        setViewerData(res.data ?? createEmptyAppData());
        notify('Đã làm mới lịch mới nhất từ chủ sở hữu.');
      } catch (err) {
        const { code, message } = formatFirestoreErrorMessage(err);
        if (code === 'unavailable') {
          notify('Đang ngoại tuyến — chưa thể tải lịch mới nhất.');
        } else {
          setSyncError(message);
          notify(message);
        }
      } finally {
        setIsSyncing(false);
      }
      return;
    }

    setIsSyncing(true);
    setSyncError(null);
    try {
      const hasPendingLocalChanges =
        hasPendingCloudSyncRef.current ||
        pendingUpsertedSubjectsRef.current.size > 0 ||
        pendingDeletedSubjectIdsRef.current.size > 0 ||
        pendingAddedAcademicYearsRef.current.size > 0 ||
        pendingDeletedAcademicYearsRef.current.size > 0 ||
        Boolean(loadPendingCloudSyncUid());
      const res = await syncUserScheduleNow(
        uid,
        latestDataRef.current,
        lastCloudHashRef.current,
        clientIdRef.current,
        { hasPendingLocalChanges }
      );
      lastCloudHashRef.current = res.hash;
      setLastSyncedAt(res.syncedAt);
      if (res.action === 'pulled') {
        const current = latestDataRef.current;
        const reconciled = reconcileRemoteState(res.data, current, {
          hasPendingLocalChanges,
          remoteDocUpdatedAt: res.updatedAt,
        });
        const mergedAppLock = res.data.appLock
          ? {
              ...res.data.appLock,
              ...(current.appLock?.biometricEnabled ? { biometricEnabled: true } : {}),
            }
          : current.appLock;
        const merged: AppData = {
          ...reconciled.merged,
          ...(mergedAppLock ? { appLock: mergedAppLock } : {}),
        };
        const mergedHash = computeAppDataHash(merged);
        skipNextCloudPushRef.current = !reconciled.needsPushBack;
        hasPendingCloudSyncRef.current = reconciled.needsPushBack;
        if (reconciled.needsPushBack) {
          savePendingCloudSyncUid(uid);
        } else {
          clearPendingCloudSyncUid();
        }
        latestDataRef.current = merged;
        lastKnownLocalHashRef.current = mergedHash;
        lastSavedLocalHashRef.current = mergedHash;
        setData(merged);
        void saveAppDataAuto(merged, ramSessionRef.current);
        if (reconciled.needsPushBack) {
          void executeFirestorePush(uid, merged, mergedHash);
        }
      } else {
        hasPendingCloudSyncRef.current = false;
        clearPendingCloudSyncUid();
        if (res.action === 'noop') {
          pendingUpsertedSubjectsRef.current.clear();
          pendingDeletedSubjectIdsRef.current.clear();
          pendingAddedAcademicYearsRef.current.clear();
          pendingDeletedAcademicYearsRef.current.clear();
        }
      }
      notify('Đã đồng bộ dữ liệu với Google Cloud.');
    } catch (err) {
      const { code, message } = formatFirestoreErrorMessage(err);
      if (code === 'unavailable') {
        notify('Đang ngoại tuyến — dữ liệu sẽ tự đồng bộ khi có mạng.');
      } else {
        setSyncError(message);
        notify(message);
      }
    } finally {
      setIsSyncing(false);
    }
  }, [authUser?.uid, accessMode, viewerOwnerUid, isSyncing, notify, reconcileRemoteState, executeFirestorePush]);

  const handleAddViewerEmail = useCallback(
    async (rawEmail: string): Promise<boolean> => {
      if (!isOwnerSession || !authUser?.uid) {
        notify('Chỉ chủ sở hữu mới có quyền thêm người xem.');
        return false;
      }
      const clean = normalizeEmail(rawEmail);
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(clean)) {
        notify('Email Google không hợp lệ.');
        return false;
      }
      if (clean === getNormalizedOwnerEmail()) {
        notify('Đây là tài khoản chủ sở hữu chính.');
        return false;
      }
      if (sharedViewerEmails.includes(clean)) {
        notify('Email này đã nằm trong danh sách được chia sẻ.');
        return false;
      }
      try {
        await addSharedViewer(getNormalizedOwnerEmail(), authUser.uid, clean);
        setSharedViewerEmails((prev) =>
          Array.from(new Set([...prev, clean])).sort((a, b) => a.localeCompare(b))
        );
        notify(`Đã cấp quyền chỉ xem cho ${clean}.`);
        return true;
      } catch (err) {
        const { message } = formatFirestoreErrorMessage(err);
        notify(message);
        return false;
      }
    },
    [isOwnerSession, authUser?.uid, sharedViewerEmails, notify]
  );

  const handleRemoveViewerEmail = useCallback(
    async (email: string) => {
      if (!isOwnerSession || !authUser?.uid) return;
      const clean = normalizeEmail(email);
      if (isStaticViewerEmail(clean)) {
        notify('Email cấu hình cố định trong VIEWER_EMAILS cần xóa trực tiếp trong mã nguồn.');
        return;
      }
      try {
        await removeSharedViewer(getNormalizedOwnerEmail(), clean);
        setSharedViewerEmails((prev) => prev.filter((item) => item !== clean));
        notify(`Đã thu hồi quyền xem của ${clean}.`);
      } catch (err) {
        const { message } = formatFirestoreErrorMessage(err);
        notify(message);
      }
    },
    [isOwnerSession, authUser?.uid, notify]
  );

  const wipeRamEncryptionKey = useCallback(() => {
    ramSessionRef.current = null;
  }, []);

  const lockAppAndWipeMemory = useCallback(() => {
    wipeRamEncryptionKey();
    hasUnlockedLocalDataRef.current = false;
    isLockedRef.current = true;
    clearAppUnlockedForSession();
    clearAppHiddenTimestamp();
    setGeminiApiKey(null);
    setAiAssistantOpen(false);
    setIsLocked(true);
    setData((prev) => {
      const stripped: AppData = {
        ...createEmptyAppData(),
        ...(prev.appLock ? { appLock: prev.appLock } : {}),
      };
      latestDataRef.current = stripped;
      return stripped;
    });
  }, [wipeRamEncryptionKey]);

  // Auto-lock after 1-minute grace period using lgd_last_hidden_at timestamp (no background timers)
  useEffect(() => {
    const lock = data.appLock;
    if (!lock?.enabled || !lock.credentialHash) {
      clearAppHiddenTimestamp();
      setIsLocked(false);
      return;
    }

    const recordHidden = () => {
      if (suppressAutoLockRef.current || isLockedRef.current) return;
      if (!lock.autoLockOnLeave) return;
      recordAppHiddenTimestamp();
    };

    const checkResumeLock = () => {
      const shouldLock = evaluateAutoLockOnResume(lock, isLockedRef.current);
      if (shouldLock && !isLockedRef.current) {
        lockAppAndWipeMemory();
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        recordHidden();
      } else if (document.visibilityState === 'visible') {
        checkResumeLock();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', recordHidden);
    window.addEventListener('pageshow', checkResumeLock);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', recordHidden);
      window.removeEventListener('pageshow', checkResumeLock);
    };
  }, [data.appLock, lockAppAndWipeMemory]);

  // PWA background wakeup resilience: refresh today's date & perform lightweight sync check (no re-auth)
  useEffect(() => {
    const handleAppResume = (persistedRestore: boolean) => {
      const freshToday = getTodayISO();
      setTodayISO((prev) => (prev === freshToday ? prev : freshToday));

      if (isLockedRef.current || !hasUnlockedLocalDataRef.current) {
        return;
      }

      const uid = authUser?.uid;
      if (
        !isFirebaseConfigured ||
        !uid ||
        accessMode === 'checking' ||
        accessMode === 'local' ||
        isSyncingRef.current
      ) {
        return;
      }
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return;
      }

      const now = Date.now();
      if (!persistedRestore && now - lastResumeSyncCheckRef.current < 12_000) {
        return;
      }
      lastResumeSyncCheckRef.current = now;

      if (accessMode === 'viewer') {
        if (persistedRestore && viewerOwnerUid) {
          fetchOwnerScheduleReadOnly(viewerOwnerUid)
            .then((res) => {
              setLastSyncedAt(res.syncedAt);
              lastCloudHashRef.current = res.hash;
              setViewerData(res.data ?? createEmptyAppData());
            })
            .catch(() => {});
        }
        return;
      }

      const snapshot = latestDataRef.current;
      const localHash = computeAppDataHash(snapshot);
      if (
        lastCloudHashRef.current !== null &&
        lastCloudHashRef.current !== localHash &&
        lastPushedOrInFlightHashRef.current !== localHash
      ) {
        void executeFirestorePush(uid, snapshot, localHash);
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        handleAppResume(false);
      }
    };

    const onPageShow = (event: PageTransitionEvent) => {
      handleAppResume(Boolean(event.persisted));
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [authUser?.uid, accessMode, viewerOwnerUid]);

  // Sheets / Modals state
  const [conflictModalDate, setConflictModalDate] = useState<string | null>(null);
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [offMakeupSessionId, setOffMakeupSessionId] = useState<string | null>(null);
  const [courseFormOpen, setCourseFormOpen] = useState(false);
  const [addSubjectOpen, setAddSubjectOpen] = useState(false);
  const [subjectManagerOpen, setSubjectManagerOpen] = useState(false);
  const [editingCourse, setEditingCourse] = useState<Course | null>(null);
  const [duplicateCourse, setDuplicateCourse] = useState<Course | null>(null);
  const [rescheduleCourse, setRescheduleCourse] = useState<Course | null>(null);
  const [standaloneOpen, setStandaloneOpen] = useState(false);
  const [standalonePrefillDate, setStandalonePrefillDate] = useState<string | undefined>(undefined);
  const [pendingConflict, setPendingConflict] = useState<{
    conflicts: ScheduleConflict[];
    onForceSave: () => void;
  } | null>(null);
  const [pinSetupState, setPinSetupState] = useState<{
    open: boolean;
    intent: PinSetupSheetIntent;
    recoveryCode?: string;
    afterRecoveryUnlock?: boolean;
  }>({ open: false, intent: 'setup' });

  const dayConflictingSessions = useMemo(() => {
    if (!conflictModalDate) return [];
    const daySessions = activeData.sessions.filter((s) => s.date === conflictModalDate);
    return getDayConflictingSessions(daySessions);
  }, [conflictModalDate, activeData.sessions]);

  // Auto-close conflict list modal once the selected date no longer has >= 2 conflicting sessions
  useEffect(() => {
    if (conflictModalDate && dayConflictingSessions.length < 2) {
      setConflictModalDate(null);
    }
  }, [conflictModalDate, dayConflictingSessions.length]);

  useEffect(() => {
    if (conflictModalDate && (activeTab !== 'schedule' || calendarMode !== 'month')) {
      setConflictModalDate(null);
    }
  }, [conflictModalDate, activeTab, calendarMode]);

  // Close any open edit sheets when switching into read-only viewer mode
  useEffect(() => {
    if (!isReadOnlyViewer) return;
    setOffMakeupSessionId(null);
    setCourseFormOpen(false);
    setAddSubjectOpen(false);
    setSubjectManagerOpen(false);
    setEditingCourse(null);
    setDuplicateCourse(null);
    setRescheduleCourse(null);
    setStandaloneOpen(false);
    setPendingConflict(null);
    setPinSetupState((s) => ({ ...s, open: false }));
  }, [isReadOnlyViewer]);

  const editingSession = useMemo(
    () =>
      editingSessionId
        ? activeData.sessions.find((s) => s.id === editingSessionId) ?? null
        : null,
    [editingSessionId, activeData.sessions]
  );

  const editingSessionCourse = useMemo(
    () =>
      editingSession?.courseId
        ? activeData.courses.find((c) => c.id === editingSession.courseId)
        : undefined,
    [editingSession, activeData.courses]
  );

  const editingSessionSchool = useMemo(
    () =>
      editingSession
        ? activeData.schools.find((s) => s.id === editingSession.schoolId)
        : undefined,
    [editingSession, activeData.schools]
  );

  const offMakeupSession = useMemo(
    () =>
      offMakeupSessionId
        ? activeData.sessions.find((s) => s.id === offMakeupSessionId) ?? null
        : null,
    [offMakeupSessionId, activeData.sessions]
  );

  const offMakeupCourse = useMemo(
    () =>
      offMakeupSession?.courseId
        ? activeData.courses.find((c) => c.id === offMakeupSession.courseId)
        : undefined,
    [offMakeupSession, activeData.courses]
  );

  const availableAcademicYears = useMemo(
    () => mergeAcademicYears(activeData.academicYears, activeData.courses, activeData.sessions),
    [activeData.academicYears, activeData.courses, activeData.sessions]
  );

  useEffect(() => {
    const currentAcademicYear = getCurrentAcademicYear();
    if (availableAcademicYears.length === 0) {
      if (hasUserChangedCourseYearFilterRef.current) {
        setCourseYearFilter((prev) => (prev === 'all' ? 'all' : currentAcademicYear));
      } else {
        setCourseYearFilter(currentAcademicYear);
      }
      setStatYear((prev) => (prev === 'all' ? 'all' : prev || currentAcademicYear));
      return;
    }
    setCourseYearFilter((prev) => {
      if (hasUserChangedCourseYearFilterRef.current) {
        if (prev === 'all' || availableAcademicYears.includes(prev)) {
          return prev;
        }
      }
      if (availableAcademicYears.includes(currentAcademicYear)) {
        return currentAcademicYear;
      }
      return availableAcademicYears[0];
    });
    setStatYear((prev) =>
      prev === 'all' ||
      prev === currentAcademicYear ||
      availableAcademicYears.includes(prev)
        ? prev
        : currentAcademicYear
    );
  }, [availableAcademicYears]);

  const handleOpenSettings = useCallback(() => {
    setActiveTab('settings');
    setSelectedCourseId(null);
    window.setTimeout(() => {
      settingsTabPaneRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }, 60);
  }, []);

  const applyAtomicStateMutation = useCallback(
    (mutator: (prev: AppData) => AppData, immediatePersist = false): AppData => {
      const nextData = mutator(latestDataRef.current);
      const nextHash = computeAppDataHash(nextData);
      hasPendingCloudSyncRef.current = true;
      savePendingCloudSyncUid(authUidRef.current ?? 'local');
      latestDataRef.current = nextData;
      lastKnownLocalHashRef.current = nextHash;
      setData((prev) => mutator(prev));
      if (immediatePersist) {
        void persistLocalAndCloudImmediate(nextData, nextHash);
      }
      return nextData;
    },
    [persistLocalAndCloudImmediate]
  );

  const handleAddAcademicYear = useCallback(
    (rawYear: string): boolean => {
      if (isReadOnlyViewer) return false;
      const formatted = parseAcademicYearInput(rawYear);
      if (!formatted) return false;
      pendingDeletedAcademicYearsRef.current.delete(formatted);
      pendingAddedAcademicYearsRef.current.add(formatted);
      academicYearsUpdatedAtRef.current = Date.now();
      applyAtomicStateMutation((prev) => {
        const currentList = mergeAcademicYears(prev.academicYears, prev.courses, prev.sessions);
        if (currentList.includes(formatted)) {
          return prev.academicYears ? prev : { ...prev, academicYears: currentList };
        }
        return {
          ...prev,
          academicYears: [formatted, ...currentList].sort((a, b) => b.localeCompare(a)),
        };
      }, true);
      return true;
    },
    [isReadOnlyViewer, applyAtomicStateMutation]
  );

  const handleDeleteAcademicYear = useCallback(
    (year: string): boolean => {
      if (isReadOnlyViewer) return false;
      const validation = validateDeleteAcademicYear(
        latestDataRef.current.courses,
        latestDataRef.current.sessions,
        year
      );
      if (!validation.canDelete) {
        notify(
          validation.errorMessage ??
            `Không thể xóa năm học ${year} vì đang có dữ liệu giảng dạy.`
        );
        return false;
      }
      const targetYear = validation.year || year;
      let fallbackYear = 'all';
      pendingAddedAcademicYearsRef.current.delete(targetYear);
      pendingDeletedAcademicYearsRef.current.add(targetYear);
      academicYearsUpdatedAtRef.current = Date.now();
      applyAtomicStateMutation((prev) => {
        const currentList = mergeAcademicYears(prev.academicYears, prev.courses, prev.sessions);
        const nextYears = currentList.filter((y) => y !== targetYear);
        fallbackYear = nextYears.includes(currentSystemTerm.academicYear)
          ? currentSystemTerm.academicYear
          : (nextYears[0] ?? 'all');
        return {
          ...prev,
          academicYears: nextYears,
        };
      }, true);
      setCourseYearFilter((prev) => (prev === targetYear ? fallbackYear : prev));
      setStatYear((prev) => (prev === targetYear ? fallbackYear : prev));
      return true;
    },
    [isReadOnlyViewer, currentSystemTerm.academicYear, applyAtomicStateMutation, notify]
  );

  // Subject catalog CRUD handlers
  const handleCreateSubject = useCallback(
    (input: { name: string; code?: string; defaultPeriods: number }): Subject | null => {
      if (isReadOnlyViewer) return null;
      const cleanName = formatSubjectName(input.name);
      const cleanCode = formatSubjectCode(input.code ?? '');
      const key = normalizeSubjectKey(cleanName);
      if (!cleanName || !key) return null;

      const rawPeriods = Number(input.defaultPeriods);
      if (!Number.isFinite(rawPeriods) || rawPeriods < 1 || rawPeriods > 500) {
        notify('Số tiết môn học phải từ 1 đến 500.');
        return null;
      }
      const cleanPeriods = Math.round(rawPeriods);

      const currentSubjects = latestDataRef.current.subjects ?? [];
      const existing = currentSubjects.find((s) => normalizeSubjectKey(s.name) === key);
      if (existing) {
        notify(`Môn học "${existing.name}" đã tồn tại trong danh mục.`);
        return null;
      }

      const nowIso = new Date().toISOString();
      const newSubject: Subject = {
        id: createId('subj'),
        name: cleanName,
        ...(cleanCode ? { code: cleanCode } : {}),
        defaultPeriods: cleanPeriods,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      pendingDeletedSubjectIdsRef.current.delete(newSubject.id);
      pendingUpsertedSubjectsRef.current.set(newSubject.id, newSubject);

      const nextData: AppData = {
        ...latestDataRef.current,
        subjects: [...currentSubjects, newSubject],
      };
      const nextHash = computeAppDataHash(nextData);

      hasPendingCloudSyncRef.current = true;
      savePendingCloudSyncUid(authUidRef.current ?? 'local');
      latestDataRef.current = nextData;
      lastKnownLocalHashRef.current = nextHash;

      setData((prev) => {
        const prevSubjects = prev.subjects ?? [];
        if (prevSubjects.some((s) => s.id === newSubject.id || normalizeSubjectKey(s.name) === key)) {
          return prev;
        }
        return {
          ...prev,
          subjects: [...prevSubjects, newSubject],
        };
      });

      void persistLocalAndCloudImmediate(nextData, nextHash);
      notify(`Đã thêm môn học "${newSubject.name}".`);
      return newSubject;
    },
    [isReadOnlyViewer, notify, persistLocalAndCloudImmediate]
  );

  const handleUpdateSubject = useCallback(
    (updated: SubjectUpdateInput): boolean => {
      if (isReadOnlyViewer) return false;
      const result = applySubjectUpdateInAppData(latestDataRef.current, updated);
      if (!result.ok || !result.updatedSubject) {
        if (result.error) {
          notify(result.error);
        }
        return false;
      }

      const cleanSubject = result.updatedSubject;
      const nextData = result.nextData;
      const nextHash = computeAppDataHash(nextData);

      pendingDeletedSubjectIdsRef.current.delete(cleanSubject.id);
      pendingUpsertedSubjectsRef.current.set(cleanSubject.id, cleanSubject);
      hasPendingCloudSyncRef.current = true;
      savePendingCloudSyncUid(authUidRef.current ?? 'local');
      latestDataRef.current = nextData;
      lastKnownLocalHashRef.current = nextHash;

      setData((prev) => applySubjectUpdateInAppData(prev, updated).nextData);
      void persistLocalAndCloudImmediate(nextData, nextHash);

      if (result.codeChanged) {
        if (result.syncedClassCount > 0) {
          notify(`Đã cập nhật mã môn và đồng bộ ${result.syncedClassCount} lớp học.`);
        } else {
          notify('Đã cập nhật mã môn. Chưa tìm thấy lớp nào thuộc môn này để đồng bộ.');
        }
      } else {
        notify(`Đã cập nhật môn học "${cleanSubject.name}".`);
      }
      return true;
    },
    [isReadOnlyViewer, notify, persistLocalAndCloudImmediate]
  );

  const handleDeleteSubject = useCallback(
    (subjectId: string): boolean => {
      if (isReadOnlyViewer) return false;
      const currentSubjects = latestDataRef.current.subjects ?? [];
      const validation = validateDeleteSubject(
        currentSubjects,
        latestDataRef.current.courses,
        subjectId
      );
      if (!validation.canDelete) {
        notify(
          validation.errorMessage ?? 'Không thể xóa môn học đang có lớp học trực thuộc.'
        );
        return false;
      }
      const target = validation.subject ?? currentSubjects.find((s) => s.id === subjectId);

      const applySubjectDelete = (prev: AppData): AppData => ({
        ...prev,
        subjects: (prev.subjects ?? []).filter((s) => s.id !== subjectId),
      });

      const nextData = applySubjectDelete(latestDataRef.current);
      const nextHash = computeAppDataHash(nextData);

      pendingUpsertedSubjectsRef.current.delete(subjectId);
      pendingDeletedSubjectIdsRef.current.add(subjectId);
      hasPendingCloudSyncRef.current = true;
      savePendingCloudSyncUid(authUidRef.current ?? 'local');
      latestDataRef.current = nextData;
      lastKnownLocalHashRef.current = nextHash;

      setData((prev) => applySubjectDelete(prev));
      void persistLocalAndCloudImmediate(nextData, nextHash);
      notify(
        target
          ? `Đã xóa môn "${target.name}" khỏi danh mục gốc.`
          : 'Đã xóa môn học khỏi danh mục.'
      );
      return true;
    },
    [isReadOnlyViewer, notify, persistLocalAndCloudImmediate]
  );

  // Course CRUD handlers
  const commitCreateCourse = useCallback(
    (course: Course, generated: TeachingSession[]) => {
      applyAtomicStateMutation((prev) => {
        if (prev.courses.some((c) => c.id === course.id)) return prev;
        const merged = [...prev.sessions, ...generated];
        const recalculated = recalculateCourseSessions(course, merged, false);
        const nextCourses = [...prev.courses, course];
        return {
          ...prev,
          courses: nextCourses,
          sessions: recalculated,
          academicYears: mergeAcademicYears(prev.academicYears, nextCourses, recalculated),
        };
      }, true);
      notify(`Đã tạo lớp ${course.classCode} (${generated.length} buổi).`);
    },
    [applyAtomicStateMutation, notify]
  );

  const handleCreateCourse = useCallback(
    (course: Course): boolean => {
      if (isReadOnlyViewer) return false;
      const generated = generateSessions(
        course,
        course.startDate,
        course.totalPeriods,
        course.weeklySlots
      );
      const conflicts = detectConflicts(generated, latestDataRef.current.sessions);
      if (conflicts.length > 0) {
        setPendingConflict({
          conflicts,
          onForceSave: () => {
            commitCreateCourse(course, generated);
            setCourseFormOpen(false);
            setEditingCourse(null);
            setDuplicateCourse(null);
          },
        });
        return false;
      }
      commitCreateCourse(course, generated);
      return true;
    },
    [isReadOnlyViewer, commitCreateCourse]
  );

  const handleEditCourseMeta = useCallback(
    (updatedCourse: Course) => {
      if (isReadOnlyViewer) return;
      applyAtomicStateMutation((prev) => {
        const nextCourses = prev.courses.map((c) =>
          c.id === updatedCourse.id ? updatedCourse : c
        );
        const syncedSessions = prev.sessions.map((s) =>
          s.courseId === updatedCourse.id
            ? {
                ...s,
                schoolId: updatedCourse.schoolId,
                scheduleType: updatedCourse.scheduleType,
                courseName: updatedCourse.name,
                classCode: updatedCourse.classCode,
                academicYear: updatedCourse.academicYear,
                semester: updatedCourse.semester,
              }
            : s
        );
        const recalculated = recalculateCourseSessions(updatedCourse, syncedSessions, true);
        return {
          ...prev,
          courses: nextCourses,
          sessions: recalculated,
          academicYears: mergeAcademicYears(prev.academicYears, nextCourses, recalculated),
        };
      }, true);
      notify('Đã cập nhật thông tin lớp học.');
    },
    [isReadOnlyViewer, applyAtomicStateMutation, notify]
  );

  const handleDeleteCourse = useCallback(
    (courseId: string) => {
      if (isReadOnlyViewer) return;
      applyAtomicStateMutation((prev) => ({
        ...prev,
        courses: prev.courses.filter((c) => c.id !== courseId),
        sessions: prev.sessions.filter((s) => s.courseId !== courseId),
      }), true);
      notify('Đã xóa lớp học.');
    },
    [isReadOnlyViewer, applyAtomicStateMutation, notify]
  );

  const commitRescheduleCourse = useCallback(
    (courseId: string, effectiveDate: string, newSlots: WeeklySlot[]) => {
      applyAtomicStateMutation((prev) => {
        const course = prev.courses.find((c) => c.id === courseId);
        if (!course) return prev;
        const { updatedCourse, updatedSessions } = rescheduleCourseFromDate(
          course,
          prev.sessions,
          effectiveDate,
          newSlots
        );
        return {
          ...prev,
          courses: prev.courses.map((c) => (c.id === courseId ? updatedCourse : c)),
          sessions: updatedSessions,
        };
      }, true);
      notify('Đã điều chỉnh và rải lại lịch dạy.');
    },
    [applyAtomicStateMutation, notify]
  );

  const handleRescheduleCourse = useCallback(
    (courseId: string, effectiveDate: string, newSlots: WeeklySlot[]): boolean => {
      if (isReadOnlyViewer) return false;
      const current = latestDataRef.current;
      const course = current.courses.find((c) => c.id === courseId);
      if (!course) return true;
      const oldIds = new Set(current.sessions.map((s) => s.id));
      const removedIds = new Set(
        current.sessions
          .filter((s) => s.courseId === courseId && s.date >= effectiveDate)
          .map((s) => s.id)
      );
      const { updatedSessions } = rescheduleCourseFromDate(
        course,
        current.sessions,
        effectiveDate,
        newSlots
      );
      const newGenerated = updatedSessions.filter((s) => !oldIds.has(s.id));
      const conflicts = detectConflicts(newGenerated, current.sessions, removedIds);
      if (conflicts.length > 0) {
        setPendingConflict({
          conflicts,
          onForceSave: () => {
            commitRescheduleCourse(courseId, effectiveDate, newSlots);
            setRescheduleCourse(null);
          },
        });
        return false;
      }
      commitRescheduleCourse(courseId, effectiveDate, newSlots);
      return true;
    },
    [isReadOnlyViewer, commitRescheduleCourse]
  );

  // Session CRUD handlers
  const commitSaveSession = useCallback(
    (updated: TeachingSession, rebalanceCourse: boolean) => {
      applyAtomicStateMutation((prev) => {
        const nextSessions = prev.sessions.map((s) => {
          if (s.id === updated.id) return updated;
          if (
            updated.makeupForSessionId &&
            s.id === updated.makeupForSessionId &&
            s.status === 'off'
          ) {
            return {
              ...s,
              makeupSessionId: updated.id,
              makeupDate: updated.date,
            };
          }
          return s;
        });
        const course = updated.courseId
          ? prev.courses.find((c) => c.id === updated.courseId)
          : undefined;
        return {
          ...prev,
          sessions: course
            ? recalculateCourseSessions(course, nextSessions, rebalanceCourse)
            : sortSessions(nextSessions),
        };
      }, true);
      notify(
        rebalanceCourse
          ? 'Đã lưu & tự động cân chỉnh tổng số tiết của môn.'
          : 'Đã cập nhật buổi dạy.'
      );
    },
    [applyAtomicStateMutation, notify]
  );

  const handleSaveSession = useCallback(
    (updated: TeachingSession, rebalanceCourse: boolean): boolean => {
      if (isReadOnlyViewer) return false;
      if (updated.status !== 'off') {
        const conflicts = detectConflicts(
          [updated],
          latestDataRef.current.sessions,
          new Set([updated.id])
        );
        if (conflicts.length > 0) {
          setPendingConflict({
            conflicts,
            onForceSave: () => {
              commitSaveSession(updated, rebalanceCourse);
              setEditingSessionId(null);
            },
          });
          return false;
        }
      }
      commitSaveSession(updated, rebalanceCourse);
      return true;
    },
    [isReadOnlyViewer, commitSaveSession]
  );

  const commitCreateStandalone = useCallback(
    (session: TeachingSession) => {
      applyAtomicStateMutation((prev) => {
        if (prev.sessions.some((s) => s.id === session.id)) return prev;
        const nextSessions = sortSessions([...prev.sessions, session]);
        return {
          ...prev,
          sessions: nextSessions,
          academicYears: mergeAcademicYears(prev.academicYears, prev.courses, nextSessions),
        };
      });
      notify(`Đã thêm buổi dạy lẻ ${session.classCode}.`);
    },
    [applyAtomicStateMutation, notify]
  );

  const handleCreateStandalone = useCallback(
    (session: TeachingSession): boolean => {
      if (isReadOnlyViewer) return false;
      const conflicts = detectConflicts([session], latestDataRef.current.sessions);
      if (conflicts.length > 0) {
        setPendingConflict({
          conflicts,
          onForceSave: () => {
            commitCreateStandalone(session);
            setStandaloneOpen(false);
          },
        });
        return false;
      }
      commitCreateStandalone(session);
      return true;
    },
    [isReadOnlyViewer, commitCreateStandalone]
  );

  const commitMarkOffWithMakeup = useCallback(
    (sessionId: string, payload: OffMakeupConfirmPayload) => {
      const targetBefore = latestDataRef.current.sessions.find((s) => s.id === sessionId);
      const wasPending = targetBefore?.status === 'off' && targetBefore.makeupStatus === 'pending';

      if (payload.mode === 'pending') {
        applyAtomicStateMutation((prev) => {
          const res = markSessionOffWithReschedule({
            courses: prev.courses,
            sessions: prev.sessions,
            sessionId,
            mode: 'off_pending',
            checkConflicts: false,
          });
          return {
            ...prev,
            sessions: res.sessions,
          };
        }, true);
        notify('Đã đánh dấu nghỉ (chờ xếp lịch bù).');
        return;
      }

      const customMakeup = payload.mode === 'custom' ? payload.customMakeup : undefined;
      let makeupDate = customMakeup?.date;

      applyAtomicStateMutation((prev) => {
        const res = markSessionOffWithReschedule({
          courses: prev.courses,
          sessions: prev.sessions,
          sessionId,
          mode: 'off_and_makeup',
          customMakeup,
          checkConflicts: false,
        });
        makeupDate = res.resultingSession?.date ?? makeupDate;
        return {
          ...prev,
          sessions: res.sessions,
        };
      }, true);

      if (wasPending) {
        notify(
          makeupDate
            ? `Đã xếp buổi dạy bù ngày ${makeupDate.split('-').reverse().join('/')}.`
            : 'Đã xếp buổi dạy bù.'
        );
      } else {
        notify(
          customMakeup
            ? `Đã báo nghỉ & xếp buổi bù ngày ${customMakeup.date.split('-').reverse().join('/')}.`
            : 'Đã báo nghỉ và tự động đẩy buổi bù xuống cuối môn.'
        );
      }
    },
    [applyAtomicStateMutation, notify]
  );

  const handleMarkOffWithMakeup = useCallback(
    (
      sessionId: string,
      payloadOrCustom?: OffMakeupConfirmPayload | CustomMakeupOption
    ): boolean => {
      if (isReadOnlyViewer) return false;
      const payload: OffMakeupConfirmPayload = !payloadOrCustom
        ? { mode: 'auto' }
        : 'mode' in payloadOrCustom
        ? payloadOrCustom
        : { mode: 'custom', customMakeup: payloadOrCustom };
      const current = latestDataRef.current;

      if (payload.mode === 'pending') {
        const sim = markSessionOffWithReschedule({
          courses: current.courses,
          sessions: current.sessions,
          sessionId,
          mode: 'off_pending',
          checkConflicts: false,
        });
        if (sim.action === 'noop') {
          if (sim.error) notify(sim.error);
          return false;
        }
        commitMarkOffWithMakeup(sessionId, payload);
        return true;
      }

      const customMakeup = payload.mode === 'custom' ? payload.customMakeup : undefined;
      const sim = markSessionOffWithReschedule({
        courses: current.courses,
        sessions: current.sessions,
        sessionId,
        mode: 'off_and_makeup',
        customMakeup,
        checkConflicts: true,
      });
      if (sim.action === 'noop') {
        if (sim.error) notify(sim.error);
        return sim.targetBefore?.status === 'off' ? false : true;
      }
      if (sim.conflicts.length > 0) {
        setPendingConflict({
          conflicts: sim.conflicts,
          onForceSave: () => {
            commitMarkOffWithMakeup(sessionId, payload);
            setOffMakeupSessionId(null);
          },
        });
        return false;
      }
      commitMarkOffWithMakeup(sessionId, payload);
      return true;
    },
    [isReadOnlyViewer, commitMarkOffWithMakeup, notify]
  );

  const commitMoveSession = useCallback(
    (sessionId: string, moveTo: MoveSessionTargetOptions) => {
      let movedDate = moveTo.date;
      applyAtomicStateMutation((prev) => {
        const res = markSessionOffWithReschedule({
          courses: prev.courses,
          sessions: prev.sessions,
          sessionId,
          mode: 'move',
          moveTo,
          checkConflicts: false,
        });
        movedDate = res.resultingSession?.date ?? movedDate;
        return {
          ...prev,
          sessions: res.sessions,
        };
      }, true);
      notify(
        movedDate
          ? `Đã dời buổi dạy sang ngày ${movedDate.split('-').reverse().join('/')}.`
          : 'Đã dời lịch buổi dạy.'
      );
    },
    [applyAtomicStateMutation, notify]
  );

  const handleMoveSession = useCallback(
    (sessionId: string, moveTo: MoveSessionTargetOptions): boolean => {
      if (isReadOnlyViewer) return false;
      const current = latestDataRef.current;
      const sim = markSessionOffWithReschedule({
        courses: current.courses,
        sessions: current.sessions,
        sessionId,
        mode: 'move',
        moveTo,
        checkConflicts: true,
      });
      if (sim.action === 'noop') {
        if (sim.error) notify(sim.error);
        return false;
      }
      if (sim.conflicts.length > 0) {
        setPendingConflict({
          conflicts: sim.conflicts,
          onForceSave: () => {
            commitMoveSession(sessionId, moveTo);
          },
        });
        return false;
      }
      commitMoveSession(sessionId, moveTo);
      return true;
    },
    [isReadOnlyViewer, commitMoveSession, notify]
  );

  const handleRestoreOff = useCallback(
    (sessionId: string) => {
      if (isReadOnlyViewer) return;
      applyAtomicStateMutation((prev) => {
        const target = prev.sessions.find((s) => s.id === sessionId);
        const course = target?.courseId
          ? prev.courses.find((c) => c.id === target.courseId)
          : undefined;
        return {
          ...prev,
          sessions: restoreOffSession(course, prev.sessions, sessionId),
        };
      });
      notify('Đã khôi phục buổi dạy.');
    },
    [isReadOnlyViewer, applyAtomicStateMutation, notify]
  );

  const handleToggleSessionStatus = useCallback(
    (session: TeachingSession) => {
      if (isReadOnlyViewer) return;
      if (session.status === 'off') return;
      const toggled = toggleSessionTaughtStatus(session);
      applyAtomicStateMutation((prev) => ({
        ...prev,
        sessions: prev.sessions.map((s) =>
          s.id === session.id && s.status !== 'off' ? toggleSessionTaughtStatus(s) : s
        ),
      }));
      notify(
        toggled.status === 'completed'
          ? 'Đã đánh dấu đã dạy.'
          : 'Đã chuyển về chưa dạy.'
      );
    },
    [isReadOnlyViewer, applyAtomicStateMutation, notify]
  );

  const handleUpdateSessionStatus = useCallback(
    (sessionId: string, targetStatus: AiSessionTargetStatus): boolean => {
      if (isReadOnlyViewer) return false;
      const target = latestDataRef.current.sessions.find((s) => s.id === sessionId);
      if (!target) return false;

      const todayISO = getTodayISO();
      const elapsed = isSessionElapsed(target, todayISO);
      const nextStatus: SessionStatus =
        targetStatus === 'taught'
          ? 'completed'
          : targetStatus === 'off'
          ? 'off'
          : 'scheduled';

      applyAtomicStateMutation((prev) => {
        const nextSessions = prev.sessions.map((s) => {
          if (s.id !== sessionId) return s;
          const updated: TeachingSession = {
            ...s,
            status: nextStatus,
          };
          if (targetStatus === 'untaught' && elapsed) {
            updated.manualUntaught = true;
          } else {
            delete updated.manualUntaught;
          }
          return updated;
        });
        const course = target.courseId
          ? prev.courses.find((c) => c.id === target.courseId)
          : undefined;
        return {
          ...prev,
          sessions: course
            ? recalculateCourseSessions(course, nextSessions, false)
            : sortSessions(nextSessions),
        };
      }, true);

      notify(
        targetStatus === 'taught'
          ? 'Đã đánh dấu đã dạy.'
          : targetStatus === 'off'
          ? 'Đã đánh dấu nghỉ dạy.'
          : 'Đã chuyển về chưa dạy.'
      );
      return true;
    },
    [isReadOnlyViewer, applyAtomicStateMutation, notify]
  );

  const handleDeleteSession = useCallback(
    (sessionId: string) => {
      if (isReadOnlyViewer) return;
      applyAtomicStateMutation((prev) => {
        const target = prev.sessions.find((s) => s.id === sessionId);
        const remaining = prev.sessions
          .filter((s) => s.id !== sessionId)
          .map((s) => {
            if (
              target &&
              s.status === 'off' &&
              (s.id === target.makeupForSessionId || s.makeupSessionId === target.id)
            ) {
              return {
                ...s,
                makeupStatus: 'pending' as const,
                makeupSessionId: undefined,
                makeupDate: undefined,
              };
            }
            return s;
          });
        const course = target?.courseId
          ? prev.courses.find((c) => c.id === target.courseId)
          : undefined;
        return {
          ...prev,
          sessions: course
            ? recalculateCourseSessions(course, remaining, false)
            : sortSessions(remaining),
        };
      }, true);
      notify('Đã xóa buổi dạy.');
    },
    [isReadOnlyViewer, applyAtomicStateMutation, notify]
  );

  // School CRUD handlers
  const handleAddSchool = useCallback(
    (name: string, color: string): School | null => {
      if (isReadOnlyViewer) return null;
      const cleanName = name.trim().replace(/\s+/g, ' ');
      if (!cleanName) return null;

      const normalizedKey = cleanName.toLocaleLowerCase('vi');
      const existing = latestDataRef.current.schools.find(
        (s) => s.name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi') === normalizedKey
      );
      if (existing) {
        notify(`Trường "${existing.name}" đã tồn tại trong danh sách.`);
        return null;
      }

      const newSchool: School = {
        id: createId('school'),
        name: cleanName,
        color,
      };
      const nextData: AppData = {
        ...latestDataRef.current,
        schools: [...latestDataRef.current.schools, newSchool],
      };
      const nextHash = computeAppDataHash(nextData);

      hasPendingCloudSyncRef.current = true;
      savePendingCloudSyncUid(authUidRef.current ?? 'local');
      latestDataRef.current = nextData;
      lastKnownLocalHashRef.current = nextHash;

      setData((prev) => {
        if (
          prev.schools.some(
            (s) => s.name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi') === normalizedKey
          )
        ) {
          return prev;
        }
        return {
          ...prev,
          schools: [...prev.schools, newSchool],
        };
      });

      void persistLocalAndCloudImmediate(nextData, nextHash);
      return newSchool;
    },
    [isReadOnlyViewer, notify, persistLocalAndCloudImmediate]
  );

  const handleUpdateSchool = useCallback(
    (id: string, name: string, color: string): boolean => {
      if (isReadOnlyViewer) return false;
      const cleanName = name.trim().replace(/\s+/g, ' ');
      if (!cleanName) return false;

      const normalizedKey = cleanName.toLocaleLowerCase('vi');
      const duplicate = latestDataRef.current.schools.find(
        (s) =>
          s.id !== id &&
          s.name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi') === normalizedKey
      );
      if (duplicate) {
        notify(`Trường "${duplicate.name}" đã tồn tại trong danh sách.`);
        return false;
      }

      const nextData: AppData = {
        ...latestDataRef.current,
        schools: latestDataRef.current.schools.map((s) =>
          s.id === id ? { ...s, name: cleanName, color } : s
        ),
      };
      const nextHash = computeAppDataHash(nextData);
      hasPendingCloudSyncRef.current = true;
      savePendingCloudSyncUid(authUidRef.current ?? 'local');
      latestDataRef.current = nextData;
      lastKnownLocalHashRef.current = nextHash;

      setData((prev) => ({
        ...prev,
        schools: prev.schools.map((s) =>
          s.id === id ? { ...s, name: cleanName, color } : s
        ),
      }));
      void persistLocalAndCloudImmediate(nextData, nextHash);
      return true;
    },
    [isReadOnlyViewer, notify, persistLocalAndCloudImmediate]
  );

  const handleDeleteSchool = useCallback(
    (id: string): boolean => {
      if (isReadOnlyViewer) return false;
      const cur = latestDataRef.current;
      const inUse =
        cur.courses.some((c) => c.schoolId === id) ||
        cur.sessions.some((s) => s.schoolId === id);
      if (inUse) {
        notify('Không thể xóa trường đang có lớp học hoặc buổi dạy.');
        return false;
      }

      const nextData: AppData = {
        ...cur,
        schools: cur.schools.filter((s) => s.id !== id),
      };
      const nextHash = computeAppDataHash(nextData);
      hasPendingCloudSyncRef.current = true;
      savePendingCloudSyncUid(authUidRef.current ?? 'local');
      latestDataRef.current = nextData;
      lastKnownLocalHashRef.current = nextHash;

      setData((prev) => ({
        ...prev,
        schools: prev.schools.filter((s) => s.id !== id),
      }));
      void persistLocalAndCloudImmediate(nextData, nextHash);
      return true;
    },
    [isReadOnlyViewer, notify, persistLocalAndCloudImmediate]
  );

  // App Lock handlers
  const handleSaveAppLock = useCallback(
    async (
      nextLock: AppLockConfig,
      ramSession?: RamEncryptionSession | null,
      options?: SaveAppLockOptions
    ) => {
      const targetRamSession =
        ramSession !== undefined ? ramSession : ramSessionRef.current;
      const prev = latestDataRef.current;
      let mergedLock: AppLockConfig = {
        ...nextLock,
        ...(prev.appLock?.biometricEnabled ? { biometricEnabled: true } : {}),
      };
      let nextData: AppData = {
        ...prev,
        appLock: mergedLock,
      };

      let usedRewrapOnly = false;
      if (options?.rewrapOnly && targetRamSession) {
        usedRewrapOnly = await rewrapStoredEnvelopeStrict(mergedLock, targetRamSession);
      }
      if (!usedRewrapOnly) {
        await saveAppDataStrict(nextData, targetRamSession);
        // If a brand-new DEK was generated while biometrics was enabled, update IDB DEK cleanly
        if (ramSession !== undefined && mergedLock.biometricEnabled && targetRamSession) {
          const savedIdb = await saveBiometricDek(targetRamSession.dek);
          if (!savedIdb) {
            saveBiometricCredentialId(null);
            await clearBiometricDek();
            mergedLock = { ...mergedLock, biometricEnabled: false };
            nextData = { ...nextData, appLock: mergedLock };
            await saveAppDataStrict(nextData, targetRamSession);
          }
        }
      }

      ramSessionRef.current = targetRamSession;
      recoveryForceDisableLockRef.current = false;
      hasUnlockedLocalDataRef.current = true;
      latestDataRef.current = nextData;
      if (usedRewrapOnly) {
        skipNextLocalAutosaveRef.current = true;
      }
      setData(nextData);
      markAppUnlockedForSession();
      void reencryptStoredGeminiApiKey(targetRamSession ?? null, geminiApiKey).then(() => {
        setHasSavedAiKey(hasStoredGeminiApiKey());
      });

      const uid = authUser?.uid;
      if (
        isFirebaseConfigured &&
        uid &&
        (accessMode === 'owner' || accessMode === 'personal')
      ) {
        try {
          lastCloudHashRef.current = computeAppDataHash(nextData);
          await pushUserScheduleDoc(uid, nextData, clientIdRef.current);
          setSyncError(null);
          setLastSyncedAt(Date.now());
        } catch (err) {
          const { code, message } = formatFirestoreErrorMessage(err);
          if (code !== 'unavailable') {
            setSyncError(message);
          }
        }
      }
    },
    [authUser?.uid, accessMode]
  );

  const handleVerifyEnableAppLock = useCallback(
    async (ramSession: RamEncryptionSession | null, updatedConfig: AppLockConfig) => {
      const prev = latestDataRef.current;
      let mergedLock: AppLockConfig = {
        ...updatedConfig,
        enabled: true,
        ...(prev.appLock?.biometricEnabled ? { biometricEnabled: true } : {}),
      };
      let nextData: AppData = {
        ...prev,
        appLock: mergedLock,
      };
      await saveAppDataStrict(nextData, ramSession);
      if (mergedLock.biometricEnabled && ramSession) {
        const savedIdb = await saveBiometricDek(ramSession.dek);
        if (!savedIdb) {
          saveBiometricCredentialId(null);
          await clearBiometricDek();
          mergedLock = { ...mergedLock, biometricEnabled: false };
          nextData = { ...nextData, appLock: mergedLock };
          saveStandaloneAppLock(mergedLock);
        }
      }
      ramSessionRef.current = ramSession;
      recoveryForceDisableLockRef.current = false;
      hasUnlockedLocalDataRef.current = true;
      latestDataRef.current = nextData;
      setData(nextData);
      markAppUnlockedForSession();
      void reencryptStoredGeminiApiKey(ramSession, geminiApiKey).then(() => {
        setHasSavedAiKey(hasStoredGeminiApiKey());
      });
      notify('Đã bật khóa bảo vệ và mã hóa dữ liệu cục bộ.');
    },
    [notify, geminiApiKey]
  );

  const handleToggleAppLockEnabled = useCallback(
    (enabled: boolean) => {
      const current = data.appLock;
      if (enabled && (!current || !current.credentialHash)) {
        setPinSetupState({ open: true, intent: 'setup' });
        return;
      }
      if (!current) return;
      if (enabled) {
        if (isWebCryptoAvailable() && !ramSessionRef.current) {
          setPinSetupState({ open: true, intent: 'verify_enable' });
          return;
        }
        const updated: AppLockConfig = {
          ...current,
          enabled: true,
          updatedAt: new Date().toISOString(),
        };
        saveStandaloneAppLock(updated);
        setData((prev) => ({ ...prev, appLock: updated }));
        notify('Đã bật khóa bảo vệ ứng dụng.');
        return;
      }
      wipeRamEncryptionKey();
      void reencryptStoredGeminiApiKey(null, geminiApiKey);
      const updated: AppLockConfig = {
        ...current,
        enabled: false,
        updatedAt: new Date().toISOString(),
      };
      saveStandaloneAppLock(updated);
      setData((prev) => ({ ...prev, appLock: updated }));
      notify('Đã tạm tắt khóa ứng dụng.');
    },
    [data.appLock, notify, wipeRamEncryptionKey, geminiApiKey]
  );

  const handleToggleAutoLockOnLeave = useCallback(
    (autoLockOnLeave: boolean) => {
      const current = data.appLock;
      if (!current) return;
      const updated: AppLockConfig = {
        ...current,
        autoLockOnLeave,
        updatedAt: new Date().toISOString(),
      };
      saveStandaloneAppLock(updated);
      setData((prev) => ({ ...prev, appLock: updated }));
      notify(
        autoLockOnLeave
          ? 'Đã bật tự động khóa sau 1 phút khi thoát ứng dụng.'
          : 'Đã tắt tự động khóa khi thoát ứng dụng.'
      );
    },
    [data.appLock, notify]
  );

  const handleToggleBiometric = useCallback(
    async (enabled: boolean) => {
      const current = data.appLock;
      if (!current?.enabled) {
        notify('Vui lòng bật khóa mã PIN / Mật khẩu trước.');
        return;
      }

      if (!enabled) {
        await clearBiometricDek();
        saveBiometricCredentialId(null);
        const updated: AppLockConfig = {
          ...current,
          biometricEnabled: false,
          updatedAt: new Date().toISOString(),
        };
        saveStandaloneAppLock(updated);
        setData((prev) => ({ ...prev, appLock: updated }));
        notify('Đã tắt mở khóa bằng vân tay và xóa khóa DEK khỏi IndexedDB.');
        return;
      }

      if (isWebCryptoAvailable() && !isIndexedDbAvailable()) {
        notify(
          'Trình duyệt hoặc chế độ ẩn danh không hỗ trợ lưu khóa IndexedDB. Vui lòng tiếp tục dùng mã PIN.'
        );
        return;
      }

      const result = await registerBiometricCredential();
      if (!result.ok) {
        saveBiometricCredentialId(null);
        await clearBiometricDek();
        const updated: AppLockConfig = {
          ...current,
          biometricEnabled: false,
          updatedAt: new Date().toISOString(),
        };
        saveStandaloneAppLock(updated);
        setData((prev) => ({ ...prev, appLock: updated }));
        notify(result.message);
        return;
      }

      if (!isWebCryptoAvailable()) {
        const updated: AppLockConfig = {
          ...current,
          biometricEnabled: true,
          updatedAt: new Date().toISOString(),
        };
        saveStandaloneAppLock(updated);
        setData((prev) => ({ ...prev, appLock: updated }));
        notify('Đã bật mở khóa bằng vân tay / sinh trắc học.');
        return;
      }

      // Require PIN confirmation before persisting the non-extractable DEK into IndexedDB
      setPinSetupState({ open: true, intent: 'verify_biometric' });
    },
    [data.appLock, notify]
  );

  const handleVerifyBiometric = useCallback(
    async (ramSession: RamEncryptionSession | null) => {
      const current = latestDataRef.current.appLock;
      if (!current?.enabled || !ramSession) {
        saveBiometricCredentialId(null);
        await clearBiometricDek();
        notify('Không thể lưu khóa vân tay lúc này. Vui lòng tiếp tục dùng mã PIN.');
        return;
      }

      // Ensure local storage is encrypted as v2 envelope before linking biometric IDB key
      const nextLock: AppLockConfig = {
        ...current,
        encryptionSalt: ramSession.salt,
        encryptionIterations: ramSession.iterations,
        biometricEnabled: true,
        updatedAt: new Date().toISOString(),
      };
      const savedIdb = await saveBiometricDek(ramSession.dek);
      if (!savedIdb) {
        saveBiometricCredentialId(null);
        await clearBiometricDek();
        const fallbackLock: AppLockConfig = {
          ...current,
          biometricEnabled: false,
          updatedAt: new Date().toISOString(),
        };
        saveStandaloneAppLock(fallbackLock);
        setData((prev) => ({ ...prev, appLock: fallbackLock }));
        notify(
          'Không thể lưu khóa DEK vào IndexedDB (có thể do chế độ ẩn danh). Dữ liệu vẫn an toàn với mã PIN.'
        );
        return;
      }

      const nextData: AppData = {
        ...latestDataRef.current,
        appLock: nextLock,
      };
      await saveAppDataStrict(nextData, ramSession);
      ramSessionRef.current = ramSession;
      latestDataRef.current = nextData;
      setData(nextData);
      notify('Đã xác thực PIN và bật mở khóa bằng vân tay an toàn.');
    },
    [notify]
  );

  const handleCancelBiometricVerify = useCallback(() => {
    if (!latestDataRef.current.appLock?.biometricEnabled) {
      saveBiometricCredentialId(null);
    }
  }, []);

  const handleOpenChangeRecovery = useCallback(() => {
    if (isReadOnlyViewer || !data.appLock) return;
    setPinSetupState({
      open: true,
      intent: 'change_recovery',
    });
  }, [isReadOnlyViewer, data.appLock]);

  const handleLockNow = useCallback(() => {
    if (!data.appLock?.enabled) return;
    lockAppAndWipeMemory();
  }, [data.appLock, lockAppAndWipeMemory]);

  const handleHeaderLockClick = useCallback(() => {
    if (data.appLock?.enabled) {
      lockAppAndWipeMemory();
      return;
    }
    if (isReadOnlyViewer) {
      notify('Đang ở chế độ chỉ xem (lịch được chia sẻ).');
      return;
    }
    setActiveTab('settings');
    notify(
      data.appLock
        ? 'Khóa bảo mật đang tắt. Bật tại mục Bảo mật để sử dụng.'
        : 'Chưa thiết lập khóa bảo mật'
    );
    window.setTimeout(() => {
      document
        .getElementById('security-app-lock')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  }, [data.appLock, isReadOnlyViewer, lockAppAndWipeMemory, notify]);

  const handleUnlockApp = useCallback(
    async (material: UnlockCryptoMaterial | null): Promise<boolean> => {
      if (isWebCryptoAvailable()) {
        if (!material) {
          return false;
        }
        const res = await loadAndDecryptLocalAppData(material);
        if (res.status === 'decrypt_failed') {
          wipeRamEncryptionKey();
          return false;
        }

        const loadedData = res.data;
        const activeSession = res.session;
        let patchedLock = loadedData.appLock
          ? {
              ...loadedData.appLock,
              encryptionSalt: activeSession.salt,
              encryptionIterations: activeSession.iterations,
            }
          : loadedData.appLock;
        let nextData: AppData = patchedLock
          ? { ...loadedData, appLock: patchedLock }
          : loadedData;

        const needsUpgradeSave =
          res.status === 'migrated_v1' ||
          res.status === 'migrated_plain' ||
          (res.status === 'empty' && !isLocalDataEncrypted());

        if (needsUpgradeSave && patchedLock) {
          if (patchedLock.biometricEnabled) {
            const savedIdb = await saveBiometricDek(activeSession.dek);
            if (!savedIdb) {
              saveBiometricCredentialId(null);
              await clearBiometricDek();
              patchedLock = { ...patchedLock, biometricEnabled: false };
              nextData = { ...nextData, appLock: patchedLock };
            }
          }
          saveStandaloneAppLock(patchedLock);
          await saveAppDataStrict(nextData, activeSession);
          skipNextLocalAutosaveRef.current = true;
        }

        ramSessionRef.current = activeSession;
        hasUnlockedLocalDataRef.current = true;
        isLockedRef.current = false;
        latestDataRef.current = nextData;
        lastKnownLocalHashRef.current = computeAppDataHash(nextData);

        setData(nextData);
        markAppUnlockedForSession();
        clearAppHiddenTimestamp();
        setIsLocked(false);
        void loadGeminiApiKey(activeSession).then((key) => {
          setGeminiApiKey(key);
          setHasSavedAiKey(hasStoredGeminiApiKey());
        });
        return true;
      }

      if (isLocalDataEncrypted()) {
        return false;
      }
      const plain = loadAppData();
      ramSessionRef.current = null;
      hasUnlockedLocalDataRef.current = true;
      isLockedRef.current = false;
      latestDataRef.current = plain;
      lastKnownLocalHashRef.current = computeAppDataHash(plain);
      setData(plain);
      markAppUnlockedForSession();
      clearAppHiddenTimestamp();
      setIsLocked(false);
      return true;
    },
    [wipeRamEncryptionKey]
  );

  const handleRecoverUnlock = useCallback(() => {
    wipeRamEncryptionKey();
    void clearBiometricDek();
    saveBiometricCredentialId(null);
    recoveryForceDisableLockRef.current = true;
    const wasEncrypted = isLocalDataEncrypted();
    const baseData = wasEncrypted ? createEmptyAppData() : loadAppData();
    if (wasEncrypted) {
      clearStoredScheduleData();
      deleteGeminiApiKey();
      setGeminiApiKey(null);
      setHasSavedAiKey(false);
    }

    const prev = latestDataRef.current;
    const nextAppLock: AppLockConfig | undefined = prev.appLock
      ? {
          ...prev.appLock,
          enabled: false,
          biometricEnabled: false,
          updatedAt: new Date().toISOString(),
        }
      : undefined;
    if (nextAppLock) {
      saveStandaloneAppLock(nextAppLock);
    }
    const nextData: AppData = {
      ...baseData,
      ...(nextAppLock ? { appLock: nextAppLock } : {}),
    };

    hasUnlockedLocalDataRef.current = true;
    isLockedRef.current = false;
    latestDataRef.current = nextData;
    lastKnownLocalHashRef.current = computeAppDataHash(nextData);
    lastCloudHashRef.current = null;
    void saveAppDataAuto(nextData, null);
    setData(nextData);
    markAppUnlockedForSession();
    clearAppHiddenTimestamp();
    setIsLocked(false);
    setPinSetupState({
      open: true,
      intent: 'setup',
      afterRecoveryUnlock: true,
    });
    if (wasEncrypted) {
      notify(
        isFirebaseConfigured && authUser?.uid && accessMode !== 'viewer'
          ? 'Đã mở khóa bằng mã khôi phục. Đang đồng bộ lại dữ liệu từ Google Cloud...'
          : 'Đã mở khóa bằng mã khôi phục. Dữ liệu mã hóa theo PIN cũ đã được đặt lại.'
      );
    } else {
      notify('Đã mở khóa bằng mã khôi phục. Dữ liệu lịch dạy được giữ nguyên.');
    }
  }, [accessMode, authUser?.uid, notify, wipeRamEncryptionKey]);

  const navItems: { id: AppTab; label: string; icon: React.FC<{ className?: string }> }[] = [
    { id: 'schedule', label: 'Lịch dạy', icon: CalendarDays },
    { id: 'courses', label: 'Lớp học', icon: BookOpen },
    { id: 'stats', label: 'Thống kê', icon: BarChart3 },
    { id: 'settings', label: 'Cài đặt', icon: Settings },
  ];

  const TABS_ORDER: AppTab[] = ['schedule', 'courses', 'stats', 'settings'];
  const appIsLocked = Boolean(isLocked && data.appLock?.enabled);

  const handleHistoryNavigate = useCallback((tab: AppTab, courseId: string | null) => {
    setActiveTab(tab);
    setSelectedCourseId(tab === 'courses' ? courseId : null);
  }, []);

  // Outer 4-tab Sliding Carousel state & nested swipe coordination
  const appShellRef = useRef<HTMLDivElement>(null);
  const bottomNavRef = useRef<HTMLElement>(null);
  const tabViewportRef = useRef<HTMLDivElement>(null);
  const scheduleTabPaneRef = useRef<HTMLDivElement>(null);
  const coursesTabPaneRef = useRef<HTMLDivElement>(null);
  const statsTabPaneRef = useRef<HTMLDivElement>(null);
  const settingsTabPaneRef = useRef<HTMLDivElement>(null);
  const innerSwipeClaimedRef = useRef<boolean>(false);
  const scheduleSwipeBridgeRef = useRef<ScheduleExternalSwipeBridge | null>(null);
  const outerScheduleActiveRef = useRef<boolean>(false);
  const suppressSwipeClickRef = useRef<boolean>(false);
  const suppressClickTimerRef = useRef<number | null>(null);

  const [isTabDragging, setIsTabDragging] = useState(false);
  const [tabDragOffsetPx, setTabDragOffsetPx] = useState(0);

  const tabGestureRef = useRef<{
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    axis: 'pending' | 'horizontal' | 'vertical' | 'ignored';
    paneWidth: number;
    startedOnNav: boolean;
  } | null>(null);

  const activeTabIndex = Math.max(0, TABS_ORDER.indexOf(activeTab));
  const hasScheduleData = activeData.courses.length > 0 || activeData.sessions.length > 0;

  const handleSaveGeminiApiKey = useCallback(
    async (apiKey: string) => {
      const clean = apiKey.trim();
      await saveGeminiApiKey(clean, ramSessionRef.current);
      setGeminiApiKey(clean);
      setHasSavedAiKey(true);
      notify('Đã lưu Gemini API Key cá nhân bảo mật trên thiết bị.');
    },
    [notify]
  );

  const handleDeleteGeminiApiKey = useCallback(() => {
    deleteGeminiApiKey();
    setGeminiApiKey(null);
    setHasSavedAiKey(false);
    notify('Đã xóa Gemini API Key cá nhân.');
  }, [notify]);

  const handleRefreshGeminiApiKey = useCallback(async (): Promise<string | null> => {
    const loaded = await loadGeminiApiKey(ramSessionRef.current);
    const clean = loaded?.trim() || null;
    setGeminiApiKey(clean);
    setHasSavedAiKey(hasStoredGeminiApiKey());
    return clean;
  }, []);

  const [scheduleCommand, setScheduleCommand] = useState<{
    seq: number;
    targetDate: string;
  } | null>(null);
  const [statsCommand, setStatsCommand] = useState<StatsExternalCommand | null>(null);
  const [settingsCommand, setSettingsCommand] = useState<{
    seq: number;
    action: AiSettingsSection;
  } | null>(null);
  const commandSeqRef = React.useRef(1);

  const handleJumpToAiKeySettings = useCallback(() => {
    setAiAssistantOpen(false);
    setActiveTab('settings');
    const seq = ++commandSeqRef.current;
    window.setTimeout(() => {
      setSettingsCommand({ seq, action: 'api_key' });
    }, 120);
  }, []);

  const handleNavigateFromAi = useCallback(
    (nav: AiNavigateTabArgs, options?: { keepOpen?: boolean }) => {
      if (!options?.keepOpen) {
        setAiAssistantOpen(false);
      }
      setActiveTab(nav.tab);

      if (nav.tab === 'schedule') {
        if (nav.targetDate) {
          const cleanTargetDate =
            normalizeSessionDateISO(nav.targetDate) || nav.targetDate;
          const targetMonday = getWeekStartMonday(cleanTargetDate);
          const seq = ++commandSeqRef.current;
          setCalendarMode('week');
          setWeekStart(targetMonday);
          setMonthKey(cleanTargetDate.slice(0, 7));
          setSelectedDate(cleanTargetDate);
          setScheduleCommand({ seq, targetDate: cleanTargetDate });
          const lookup = findSessionsByDateAndShift(
            latestDataRef.current.sessions,
            cleanTargetDate,
            nav.shift ?? nav.sessionPart
          );
          const formattedDate = formatFullDate(cleanTargetDate);
          if (lookup.daySessions.length === 0) {
            notify(`Ngày ${formattedDate} không có lịch dạy nào.`);
          } else if (lookup.requestedShift && lookup.matchedSessions.length === 0) {
            notify(
              `${getShiftLabelVi(lookup.requestedShift).replace(/^b/, 'B')} ngày ${formattedDate} không có lịch dạy.`
            );
          } else {
            notify(`Đã mở lịch dạy tuần chứa ngày ${formattedDate}.`);
          }
        } else {
          notify('Đã chuyển sang Tab 1 — Lịch dạy.');
        }
        return;
      }

      if (nav.tab === 'courses') {
        setSelectedCourseId(null);
        if (nav.searchQuery !== undefined) {
          const trimmedQuery = nav.searchQuery.trim();
          setGlobalSearchQuery(trimmedQuery);
          setGlobalSearchOpen(false);
          if (trimmedQuery) {
            notify(`Đã chuyển sang Tab 2 và lọc theo từ khóa: "${trimmedQuery}".`);
          } else {
            notify('Đã chuyển sang Tab 2 và bỏ lọc hiển thị tất cả.');
          }
        } else {
          notify('Đã chuyển sang Tab 2 — Lớp & Môn.');
        }
        return;
      }

      if (nav.tab === 'stats') {
        const seq = ++commandSeqRef.current;
        let perspective: StatsPerspective | undefined;
        let periodView: 'month' | 'term' | undefined;
        let filterLabel = '';

        const matchedSchool =
          nav.schoolId || nav.schoolName
            ? resolveTargetSchool(
                latestDataRef.current.schools,
                nav.schoolId,
                nav.schoolName
              )
            : undefined;

        if (matchedSchool) {
          perspective = 'course';
          filterLabel = `theo trường ${matchedSchool.name}`;
        } else if (nav.filterType === 'year') {
          perspective = 'year';
          filterLabel = 'Theo Năm học';
        } else if (nav.filterType === 'month') {
          perspective = 'school';
          periodView = 'month';
          filterLabel = 'Theo Tháng';
        } else if (nav.filterType === 'subject') {
          perspective = 'course';
          filterLabel = 'Theo Môn học';
        } else if (nav.filterType === 'school') {
          perspective = 'school';
          periodView = 'term';
          filterLabel = 'Theo Trường';
        }

        const targetYear =
          nav.schoolYear ||
          (nav.filterType === 'year'
            ? statYear && statYear !== 'all'
              ? statYear
              : getCurrentAcademicYear()
            : undefined);

        if (targetYear) {
          setStatYear(targetYear);
        }

        setStatsCommand({
          seq,
          ...(perspective ? { perspective } : {}),
          ...(periodView ? { periodView } : {}),
          ...(targetYear ? { schoolYear: targetYear } : {}),
          ...(nav.month ? { month: nav.month } : {}),
          ...(matchedSchool ? { schoolId: matchedSchool.id } : {}),
        });

        const parts = ['Đã chuyển sang Tab 3 — Thống kê'];
        if (filterLabel) parts.push(filterLabel);
        if (targetYear) parts.push(`(${targetYear})`);
        notify(parts.join(' '));
        return;
      }

      if (nav.tab === 'settings') {
        if (nav.settingsSection === 'manage_subjects') {
          if (isReadOnlyViewer) {
            notify('Chế độ chỉ xem không thể chỉnh sửa danh mục môn học.');
            return;
          }
          window.setTimeout(() => {
            setSubjectManagerOpen(true);
          }, 120);
          notify('Đã mở Quản lý môn học.');
          return;
        }

        if (nav.settingsSection) {
          const seq = ++commandSeqRef.current;
          window.setTimeout(() => {
            setSettingsCommand({ seq, action: nav.settingsSection! });
          }, 140);
          if (nav.settingsSection === 'manage_schools') {
            notify('Đã mở danh sách Trường dạy trong Tab Cài đặt.');
          } else if (nav.settingsSection === 'api_key') {
            notify('Đã mở cấu hình Gemini API Key.');
          } else if (nav.settingsSection === 'security_pin') {
            notify('Đã mở mục Bảo mật PIN trong Tab Cài đặt.');
          } else if (nav.settingsSection === 'delete_all_data') {
            notify('Đã mở hộp thoại xác nhận Xóa hết dữ liệu.');
          }
          return;
        }

        notify('Đã chuyển sang Tab 4 — Cài đặt.');
      }
    },
    [isReadOnlyViewer, notify, statYear]
  );

  const isAnyModalOpen =
    Boolean(conflictModalDate && dayConflictingSessions.length >= 2) ||
    Boolean(editingSession) ||
    Boolean(offMakeupSession) ||
    courseFormOpen ||
    addSubjectOpen ||
    subjectManagerOpen ||
    Boolean(rescheduleCourse) ||
    standaloneOpen ||
    Boolean(pendingConflict) ||
    pinSetupState.open ||
    settingsExcelModalOpen ||
    settingsClearModalOpen ||
    aiAssistantOpen;

  const isTabSwipeBlocked =
    appIsLocked ||
    accessMode === 'checking' ||
    isAnyModalOpen ||
    coursesFabOpen ||
    globalSearchOpen ||
    isSearchFocused;

  const prevActiveTabRef = useRef<AppTab>(activeTab);
  useEffect(() => {
    if (prevActiveTabRef.current === activeTab) return;
    prevActiveTabRef.current = activeTab;
  }, [activeTab]);

  useEffect(() => {
    if (!isTabSwipeBlocked) return;
    tabGestureRef.current = null;
    if (outerScheduleActiveRef.current) {
      outerScheduleActiveRef.current = false;
      scheduleSwipeBridgeRef.current?.onOuterTouchCancel();
    }
    setIsTabDragging(false);
    setTabDragOffsetPx(0);
  }, [isTabSwipeBlocked]);

  const isEditableElementActiveOrTarget = (target: EventTarget | null) => {
    const active = document.activeElement;
    if (
      active instanceof HTMLInputElement ||
      active instanceof HTMLTextAreaElement ||
      active instanceof HTMLSelectElement ||
      (active instanceof HTMLElement && active.isContentEditable)
    ) {
      return true;
    }
    const el = target instanceof HTMLElement ? target : null;
    return Boolean(el && el.closest('input, textarea, select, [contenteditable="true"]'));
  };

  const isInsideHorizontalScrollable = (
    target: EventTarget | null,
    boundary: HTMLElement | null
  ) => {
    let el = target instanceof HTMLElement ? target : null;
    while (el && el !== boundary && el !== document.body && el !== document.documentElement) {
      const style = window.getComputedStyle(el);
      if (
        (style.overflowX === 'auto' || style.overflowX === 'scroll') &&
        el.scrollWidth > el.clientWidth + 1
      ) {
        return true;
      }
      el = el.parentElement;
    }
    return false;
  };

  const handleTabTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (suppressClickTimerRef.current !== null) {
      window.clearTimeout(suppressClickTimerRef.current);
      suppressClickTimerRef.current = null;
    }
    suppressSwipeClickRef.current = false;
    outerScheduleActiveRef.current = false;

    const targetEl = e.target instanceof HTMLElement ? e.target : null;
    if (
      isTabSwipeBlocked ||
      e.touches.length !== 1 ||
      Boolean(document.querySelector('[aria-modal="true"]')) ||
      Boolean(targetEl && targetEl.closest('[role="dialog"], [aria-modal="true"]'))
    ) {
      tabGestureRef.current = null;
      return;
    }
    if (
      isEditableElementActiveOrTarget(e.target) ||
      isInsideHorizontalScrollable(e.target, appShellRef.current)
    ) {
      tabGestureRef.current = null;
      return;
    }
    const touch = e.touches[0];
    const clientX = touch.clientX;
    const clientY = touch.clientY;
    // Ignore edge touches (< 20px) so Android/iOS OS back gestures stay unaffected
    if (clientX < 20 || clientX > window.innerWidth - 20) {
      tabGestureRef.current = null;
      return;
    }

    const startedOnNav = Boolean(targetEl && bottomNavRef.current?.contains(targetEl));
    tabGestureRef.current = {
      startX: clientX,
      startY: clientY,
      lastX: clientX,
      lastY: clientY,
      axis: 'pending',
      paneWidth: tabViewportRef.current?.clientWidth || window.innerWidth,
      startedOnNav,
    };

    if (!startedOnNav && activeTab === 'schedule' && hasScheduleData) {
      outerScheduleActiveRef.current = true;
      scheduleSwipeBridgeRef.current?.onOuterTouchStart(e);
    }
  };

  const handleTabTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (isTabSwipeBlocked || e.touches.length !== 1) return;

    if (outerScheduleActiveRef.current) {
      scheduleSwipeBridgeRef.current?.onOuterTouchMove(e);
    }

    if (innerSwipeClaimedRef.current) {
      tabGestureRef.current = null;
      if (isTabDragging) setIsTabDragging(false);
      if (tabDragOffsetPx !== 0) setTabDragOffsetPx(0);
      return;
    }

    const gesture = tabGestureRef.current;
    if (!gesture) return;
    if (gesture.axis === 'vertical' || gesture.axis === 'ignored') return;

    const touch = e.touches[0];
    gesture.lastX = touch.clientX;
    gesture.lastY = touch.clientY;

    const deltaX = touch.clientX - gesture.startX;
    const deltaY = touch.clientY - gesture.startY;
    const absX = Math.abs(deltaX);
    const absY = Math.abs(deltaY);

    if (gesture.axis === 'pending') {
      // Bottom nav requires |deltaX| >= 20px before activating swipe so tab clicks/taps stay intact
      const minHorizontalTrigger = gesture.startedOnNav ? 20 : 10;
      if (absX < minHorizontalTrigger && absY < 14) return;
      if (absX >= minHorizontalTrigger && absX > absY * 1.5) {
        // Priority rule on Tab 1 (outside bottom nav bar):
        // - Week view: keep swipes in ScheduleTab (Week <-> Month)
        // - Month view: rightward swipe switches Month -> Week; leftward swipe goes to Tab 2
        if (!gesture.startedOnNav && activeTab === 'schedule' && hasScheduleData) {
          if (calendarMode === 'week' || deltaX > 0) {
            gesture.axis = 'ignored';
            return;
          }
        }
        gesture.axis = 'horizontal';
        suppressSwipeClickRef.current = true;
        setIsTabDragging(true);
      } else if (absY >= 14 && absY >= absX) {
        gesture.axis = 'vertical';
        return;
      } else {
        return;
      }
    }

    if (gesture.axis !== 'horizontal') return;

    const maxSwipe = gesture.paneWidth;
    let offset = deltaX;

    if (activeTabIndex === 0) {
      if (!gesture.startedOnNav && hasScheduleData && calendarMode === 'month') {
        offset = Math.max(-maxSwipe, Math.min(0, deltaX));
      } else {
        offset = deltaX > 0 ? Math.min(44, deltaX * 0.22) : Math.max(-maxSwipe, deltaX);
      }
    } else if (activeTabIndex === TABS_ORDER.length - 1) {
      offset = deltaX < 0 ? Math.max(-44, deltaX * 0.22) : Math.min(maxSwipe, deltaX);
    } else {
      offset = Math.max(-maxSwipe, Math.min(maxSwipe, deltaX));
    }

    setTabDragOffsetPx(offset);
  };

  const finishTabTouchGesture = (cancelled: boolean, e?: React.TouchEvent<HTMLDivElement>) => {
    const wasOuterScheduleActive = outerScheduleActiveRef.current;
    outerScheduleActiveRef.current = false;

    if (wasOuterScheduleActive) {
      if (cancelled || !e) {
        scheduleSwipeBridgeRef.current?.onOuterTouchCancel();
      } else {
        scheduleSwipeBridgeRef.current?.onOuterTouchEnd(e);
      }
    }

    const gesture = tabGestureRef.current;
    tabGestureRef.current = null;
    if (!gesture) return;

    const touch = e?.changedTouches[0];
    const endX = touch ? touch.clientX : gesture.lastX;
    const endY = touch ? touch.clientY : gesture.lastY;
    const deltaX = endX - gesture.startX;
    const deltaY = endY - gesture.startY;
    const absDeltaX = Math.abs(deltaX);
    const absDeltaY = Math.abs(deltaY);
    const wasHorizontal = gesture.axis === 'horizontal';

    setIsTabDragging(false);
    setTabDragOffsetPx(0);

    if (wasHorizontal) {
      suppressSwipeClickRef.current = true;
      suppressClickTimerRef.current = window.setTimeout(() => {
        suppressSwipeClickRef.current = false;
        suppressClickTimerRef.current = null;
      }, 220);
    }

    if (cancelled || innerSwipeClaimedRef.current || isTabSwipeBlocked || !wasHorizontal) {
      return;
    }

    const meetsThreshold = absDeltaX >= 60 && absDeltaX > absDeltaY * 1.5;
    if (!meetsThreshold) return;

    if (deltaX < 0 && activeTabIndex < TABS_ORDER.length - 1) {
      if (!gesture.startedOnNav && activeTab === 'schedule' && hasScheduleData && calendarMode === 'week') {
        return;
      }
      const nextTab = TABS_ORDER[activeTabIndex + 1];
      setActiveTab(nextTab);
      if (nextTab !== 'courses') setSelectedCourseId(null);
    } else if (deltaX > 0 && activeTabIndex > 0) {
      const prevTab = TABS_ORDER[activeTabIndex - 1];
      setActiveTab(prevTab);
      if (prevTab !== 'courses') setSelectedCourseId(null);
    }
  };

  const handleTabTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.changedTouches.length !== 1) {
      finishTabTouchGesture(true);
      return;
    }
    finishTabTouchGesture(false, e);
  };

  const handleTabTouchCancel = () => {
    finishTabTouchGesture(true);
  };

  const handleShellClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!suppressSwipeClickRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    suppressSwipeClickRef.current = false;
    if (suppressClickTimerRef.current !== null) {
      window.clearTimeout(suppressClickTimerRef.current);
      suppressClickTimerRef.current = null;
    }
  };

  const tabBaseTranslatePercent = -(activeTabIndex * 25);

  return (
    <HistoryNavigationProvider
      activeTab={activeTab}
      selectedCourseId={selectedCourseId}
      isLocked={appIsLocked}
      onNavigateState={handleHistoryNavigate}
      onShowExitToast={notify}
    >
      {appIsLocked && data.appLock ? (
        <AppLockScreen
          config={data.appLock}
          isDark={isDark}
          onToggleDark={() => setIsDark((v) => !v)}
          onUnlock={handleUnlockApp}
          onRecoverSuccess={handleRecoverUnlock}
        />
      ) : (
        <div
          ref={appShellRef}
          className="relative h-[100dvh] flex flex-col overflow-hidden touch-pan-y bg-gradient-to-br from-slate-50 via-blue-50/40 to-slate-100 dark:bg-none dark:bg-[#1C1C1E] text-slate-900 dark:text-[#F4F4F5] transition-colors duration-200"
          onTouchStart={handleTabTouchStart}
          onTouchMove={handleTabTouchMove}
          onTouchEnd={handleTabTouchEnd}
          onTouchCancel={handleTabTouchCancel}
          onClickCapture={handleShellClickCapture}
        >
      {/* Subtle Ambient Light Layer for Glass Refraction */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden z-0"
      >
        <div className="absolute -top-24 -right-20 h-80 w-80 rounded-full bg-blue-200/35 dark:bg-blue-500/[0.06] blur-3xl" />
        <div className="absolute top-1/3 -left-24 h-72 w-72 rounded-full bg-sky-100/50 dark:bg-white/[0.03] blur-3xl" />
        <div className="hidden sm:block absolute bottom-10 right-1/4 h-64 w-64 rounded-full bg-blue-100/30 dark:bg-blue-400/[0.03] blur-3xl" />
      </div>

      {/* Compact Sticky Opaque Top Header */}
      <header className="sticky top-0 z-30 shrink-0 border-b border-slate-200/85 dark:border-white/10 bg-white dark:bg-[#1C1C1E] shadow-[0_1px_12px_rgba(15,23,42,0.04)] pt-safe">
        <div className="mx-auto grid max-w-5xl grid-cols-[auto_1fr_auto] items-center gap-2 px-3.5 sm:px-6 py-2">
          {/* Left: App Lock button + AI Assistant trigger & Viewer badge */}
          <div className="flex items-center gap-1.5 justify-start min-w-0">
            <button
              type="button"
              onClick={handleHeaderLockClick}
              aria-label={data.appLock?.enabled ? 'Khóa ứng dụng ngay' : 'Thiết lập khóa bảo mật'}
              title={data.appLock?.enabled ? 'Khóa ứng dụng ngay' : 'Thiết lập khóa bảo mật'}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/70 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 backdrop-blur-md text-slate-700 dark:text-[#F4F4F5] shadow-xs hover:bg-white/95 dark:hover:bg-[#3A3A3C]/90 transition-colors cursor-pointer"
            >
              <Lock className="h-4 w-4" />
            </button>
            {!isReadOnlyViewer && (
              <button
                type="button"
                onClick={() => setAiAssistantOpen(true)}
                aria-label="Mở Trợ lý AI"
                title="Trợ lý AI (Gemini)"
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/70 dark:border-white/12 backdrop-blur-md shadow-xs transition-colors cursor-pointer ${
                  aiAssistantOpen
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-white/75 dark:bg-[#2C2C2E]/75 text-blue-600 dark:text-blue-400 hover:bg-white/95 dark:hover:bg-[#3A3A3C]/90'
                }`}
              >
                <Sparkles className="h-4 w-4" />
              </button>
            )}
            {isReadOnlyViewer && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-amber-300/70 dark:border-amber-500/30 bg-amber-50/90 dark:bg-amber-500/15 px-1.5 sm:px-2 py-1 text-[10px] sm:text-[11px] font-semibold leading-none text-amber-800 dark:text-amber-300 max-w-[95px] sm:max-w-none truncate whitespace-nowrap">
                <Eye className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">Chế độ chỉ xem</span>
              </span>
            )}
          </div>

          {/* Center: Absolute centered uppercase title */}
          <div className="text-center min-w-0 px-1">
            <h1 className="text-[15px] sm:text-base font-bold leading-none tracking-tight text-blue-600 dark:text-blue-400 whitespace-nowrap uppercase">
              LỊCH GIẢNG DẠY
            </h1>
          </div>

          {/* Right: Search button + Dark/Light toggle */}
          <div className="flex items-center gap-1.5 justify-end shrink-0">
            <button
              ref={searchButtonRef}
              type="button"
              onClick={() => {
                setGlobalSearchOpen((v) => {
                  const next = !v;
                  if (next) {
                    window.setTimeout(() => searchInputRef.current?.focus(), 50);
                  }
                  return next;
                });
              }}
              aria-label="Tìm kiếm lớp học, môn học"
              title="Tìm kiếm lớp học, môn học"
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/70 dark:border-white/12 backdrop-blur-md shadow-xs transition-colors cursor-pointer ${
                globalSearchOpen || globalSearchQuery.trim()
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-white/75 dark:bg-[#2C2C2E]/75 text-slate-700 dark:text-[#F4F4F5] hover:bg-white/95 dark:hover:bg-[#3A3A3C]/90'
              }`}
            >
              <Search className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setIsDark((v) => !v)}
              aria-label={isDark ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/70 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 backdrop-blur-md text-slate-700 dark:text-amber-300 shadow-xs hover:bg-white/95 dark:hover:bg-[#3A3A3C]/90 transition-colors cursor-pointer"
            >
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {/* Expandable Search Bar Dropdown */}
        {globalSearchOpen && (
          <div
            id="global-search-container"
            className="border-t border-white/60 dark:border-white/10 bg-white/90 dark:bg-[#1C1C1E]/95 backdrop-blur-xl px-4 py-2.5 shadow-lg animate-fade-in"
          >
            <div className="mx-auto max-w-5xl relative flex items-center">
              <Search className="pointer-events-none absolute left-3.5 h-4 w-4 text-slate-400 dark:text-[#A1A1AA]" />
              <input
                ref={searchInputRef}
                type="search"
                value={globalSearchQuery}
                onFocus={() => setIsSearchFocused(true)}
                onBlur={() => setIsSearchFocused(false)}
                onChange={(e) => {
                  const val = e.target.value;
                  setGlobalSearchQuery(val);
                  if (val.trim() && activeTab !== 'courses') {
                    setActiveTab('courses');
                    setSelectedCourseId(null);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    if (activeTab !== 'courses') {
                      setActiveTab('courses');
                      setSelectedCourseId(null);
                    }
                    setGlobalSearchOpen(false);
                  }
                }}
                placeholder="Tìm theo mã lớp hoặc tên môn..."
                aria-label="Tìm theo mã lớp hoặc tên môn"
                className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#2C2C2E] pl-10 pr-10 text-sm text-slate-900 dark:text-[#F4F4F5] placeholder:text-slate-400 dark:placeholder:text-[#A1A1AA] shadow-xs focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
              <button
                type="button"
                onClick={() => {
                  setGlobalSearchQuery('');
                  searchInputRef.current?.focus();
                }}
                aria-label="Xóa nội dung tìm kiếm"
                className="absolute right-2 flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-[#A1A1AA] dark:hover:bg-[#3A3A3C] dark:hover:text-[#F4F4F5] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="relative z-10 mx-auto w-full flex-1 min-h-0 max-w-5xl px-3.5 sm:px-6 flex flex-col">
        {accessMode === 'checking' ? (
          <div className="mt-2.5 glass-panel rounded-2xl border border-white/75 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 px-5 py-12 text-center">
            <p className="text-sm font-semibold text-slate-700 dark:text-[#F4F4F5]">
              Đang kiểm tra quyền truy cập lịch...
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-[#A1A1AA]">
              Vui lòng chờ trong giây lát.
            </p>
          </div>
        ) : (
          /* 4-Tab Horizontal Sliding Carousel */
          <div
            ref={tabViewportRef}
            className="flex-1 min-h-0 -mx-1 overflow-x-hidden overflow-y-hidden touch-pan-y"
          >
            <div
              className={`flex w-[400%] h-full items-stretch will-change-transform ${
                isTabDragging ? '' : 'transition-transform duration-300 ease-out'
              }`}
              style={{
                transform: `translateX(calc(${tabBaseTranslatePercent}% + ${tabDragOffsetPx}px))`,
              }}
            >
              {/* Tab 1: Lịch dạy */}
              <div
                ref={scheduleTabPaneRef}
                aria-hidden={activeTab !== 'schedule'}
                inert={activeTab !== 'schedule'}
                className="w-1/4 h-full shrink-0 px-1 flex flex-col overflow-hidden"
              >
                <ScheduleTab
                  mode={calendarMode}
                  onModeChange={setCalendarMode}
                  weekStart={weekStart}
                  onWeekStartChange={setWeekStart}
                  monthKey={monthKey}
                  onMonthKeyChange={setMonthKey}
                  selectedDate={selectedDate}
                  onSelectedDateChange={setSelectedDate}
                  schools={activeData.schools}
                  courses={activeData.courses}
                  sessions={activeData.sessions}
                  availableAcademicYears={availableAcademicYears}
                  onSelectSession={(ses) => setEditingSessionId(ses.id)}
                  onScheduleMakeup={(ses) => setOffMakeupSessionId(ses.id)}
                  onOpenDayConflicts={(dateISO) => setConflictModalDate(dateISO)}
                  onOpenQuickAdd={(prefillDate) => {
                    if (isReadOnlyViewer) return;
                    setStandalonePrefillDate(prefillDate);
                    setStandaloneOpen(true);
                  }}
                  onOpenCreateCourse={() => {
                    if (isReadOnlyViewer) return;
                    setEditingCourse(null);
                    setDuplicateCourse(null);
                    setCourseFormOpen(true);
                  }}
                  onOpenSettings={handleOpenSettings}
                  readOnly={isReadOnlyViewer}
                  modalOpen={isAnyModalOpen || globalSearchOpen || isSearchFocused}
                  isActive={activeTab === 'schedule'}
                  scheduleCommand={scheduleCommand}
                  innerSwipeClaimedRef={innerSwipeClaimedRef}
                  externalSwipeBridgeRef={scheduleSwipeBridgeRef}
                />
              </div>

              {/* Tab 2: Lớp học */}
              <div
                ref={coursesTabPaneRef}
                aria-hidden={activeTab !== 'courses'}
                inert={activeTab !== 'courses'}
                className="w-1/4 h-full shrink-0 px-1 flex flex-col overflow-hidden"
              >
                <CoursesTab
                  schools={activeData.schools}
                  courses={activeData.courses}
                  sessions={activeData.sessions}
                  subjectsCount={activeData.subjects.length}
                  availableAcademicYears={availableAcademicYears}
                  yearFilter={courseYearFilter}
                  onYearFilterChange={handleCourseYearFilterChange}
                  semesterFilter={courseSemesterFilter}
                  onSemesterFilterChange={handleCourseSemesterFilterChange}
                  selectedCourseId={selectedCourseId}
                  onSelectCourseId={setSelectedCourseId}
                  onSelectSession={(ses) => setEditingSessionId(ses.id)}
                  onToggleSessionStatus={handleToggleSessionStatus}
                  onScheduleMakeup={(ses) => setOffMakeupSessionId(ses.id)}
                  onOpenCreateCourse={() => {
                    if (isReadOnlyViewer) return;
                    setEditingCourse(null);
                    setDuplicateCourse(null);
                    setCourseFormOpen(true);
                  }}
                  onOpenCreateStandalone={() => {
                    if (isReadOnlyViewer) return;
                    setStandalonePrefillDate(todayISO);
                    setStandaloneOpen(true);
                  }}
                  onOpenCreateSubject={() => {
                    if (isReadOnlyViewer) return;
                    setAddSubjectOpen(true);
                  }}
                  onOpenEditCourse={(course) => {
                    if (isReadOnlyViewer) return;
                    setDuplicateCourse(null);
                    setEditingCourse(course);
                    setCourseFormOpen(true);
                  }}
                  onOpenDuplicateCourse={(course) => {
                    if (isReadOnlyViewer) return;
                    setEditingCourse(null);
                    setDuplicateCourse(course);
                    setCourseFormOpen(true);
                  }}
                  onOpenRescheduleCourse={(course) => {
                    if (isReadOnlyViewer) return;
                    setRescheduleCourse(course);
                  }}
                  onDeleteCourse={handleDeleteCourse}
                  onOpenSettings={handleOpenSettings}
                  readOnly={isReadOnlyViewer}
                  subjects={activeData.subjects}
                  externalSearchQuery={globalSearchQuery}
                  onExternalSearchChange={setGlobalSearchQuery}
                  onSearchFocusChange={setIsSearchFocused}
                  isActive={activeTab === 'courses'}
                  onFabOpenChange={setCoursesFabOpen}
                />
              </div>

              {/* Tab 3: Thống kê */}
              <div
                ref={statsTabPaneRef}
                aria-hidden={activeTab !== 'stats'}
                inert={activeTab !== 'stats'}
                className="w-1/4 h-full shrink-0 px-1 flex flex-col overflow-hidden"
              >
                <StatsTab
                  schools={activeData.schools}
                  subjects={activeData.subjects}
                  courses={activeData.courses}
                  sessions={activeData.sessions}
                  availableAcademicYears={availableAcademicYears}
                  statYear={statYear}
                  onStatYearChange={setStatYear}
                  statSemester={statSemester}
                  onStatSemesterChange={setStatSemester}
                  externalStatsCommand={statsCommand}
                  onOpenCourseDetail={(courseId) => {
                    setSelectedCourseId(courseId);
                    setActiveTab('courses');
                  }}
                  onOpenCreateCourse={() => {
                    if (isReadOnlyViewer) return;
                    setEditingCourse(null);
                    setDuplicateCourse(null);
                    setCourseFormOpen(true);
                  }}
                  onOpenSettings={handleOpenSettings}
                  readOnly={isReadOnlyViewer}
                />
              </div>

              {/* Tab 4: Cài đặt */}
              <div
                ref={settingsTabPaneRef}
                aria-hidden={activeTab !== 'settings'}
                inert={activeTab !== 'settings'}
                className="w-1/4 h-full shrink-0 px-1 overflow-y-auto overscroll-y-contain no-scrollbar touch-pan-y pt-2.5 pb-[calc(max(env(safe-area-inset-bottom,0px),10px)_+_76px)]"
              >
                <SettingsTab
                  data={activeData}
                schools={activeData.schools}
                subjects={activeData.subjects}
                courses={activeData.courses}
                sessions={activeData.sessions}
                availableAcademicYears={availableAcademicYears}
                onOpenSubjectManager={() => {
                  if (isReadOnlyViewer) return;
                  setSubjectManagerOpen(true);
                }}
                onAddAcademicYear={handleAddAcademicYear}
                onDeleteAcademicYear={handleDeleteAcademicYear}
                onAddSchool={handleAddSchool}
                onUpdateSchool={handleUpdateSchool}
                onDeleteSchool={handleDeleteSchool}
                onImportData={async (incomingData) => {
                  if (isReadOnlyViewer) return null;
                  suppressAutoLockRef.current = false;
                  const prevSubjIds = new Set((latestDataRef.current.subjects ?? []).map((s) => s.id));
                  const { mergedData, stats } = mergeBackupData(latestDataRef.current, incomingData);
                  for (const subj of mergedData.subjects ?? []) {
                    if (!prevSubjIds.has(subj.id)) {
                      pendingDeletedSubjectIdsRef.current.delete(subj.id);
                      pendingUpsertedSubjectsRef.current.set(subj.id, subj);
                    }
                  }
                  const mergedHash = computeAppDataHash(mergedData);
                  hasPendingCloudSyncRef.current = true;
                  savePendingCloudSyncUid(authUidRef.current ?? 'local');
                  latestDataRef.current = mergedData;
                  lastKnownLocalHashRef.current = mergedHash;
                  lastSavedLocalHashRef.current = mergedHash;
                  setData(mergedData);
                  setSelectedCourseId(null);

                  const summaryMsg = formatMergeSummaryMessage(stats);
                  await saveAppDataAuto(mergedData, ramSessionRef.current);

                  const uid = authUser?.uid;
                  if (
                    stats.addedTotal > 0 &&
                    isFirebaseConfigured &&
                    uid &&
                    (accessMode === 'owner' || accessMode === 'personal')
                  ) {
                    const pushed = await executeFirestorePush(uid, mergedData, mergedHash);
                    notify(
                      pushed
                        ? summaryMsg
                        : `${summaryMsg} (Sẽ tự đồng bộ Cloud khi có mạng).`
                    );
                  } else {
                    notify(summaryMsg);
                  }

                  return stats;
                }}
                onImportExcelRows={async (rows) => {
                  if (isReadOnlyViewer) return null;
                  suppressAutoLockRef.current = false;
                  const prevSubjIds = new Set((latestDataRef.current.subjects ?? []).map((s) => s.id));
                  const result = mergeValidExcelRows(latestDataRef.current, rows);
                  if (result.importedSessions === 0) {
                    notify('Không có dòng hợp lệ nào để nhập.');
                    return result;
                  }

                  for (const subj of result.mergedData.subjects ?? []) {
                    if (!prevSubjIds.has(subj.id)) {
                      pendingDeletedSubjectIdsRef.current.delete(subj.id);
                      pendingUpsertedSubjectsRef.current.set(subj.id, subj);
                    }
                  }
                  const mergedHash = computeAppDataHash(result.mergedData);
                  hasPendingCloudSyncRef.current = true;
                  savePendingCloudSyncUid(authUidRef.current ?? 'local');
                  latestDataRef.current = result.mergedData;
                  lastKnownLocalHashRef.current = mergedHash;
                  lastSavedLocalHashRef.current = mergedHash;
                  setData(result.mergedData);
                  setSelectedCourseId(null);

                  const summaryMsg =
                    result.skippedCount > 0
                      ? `Đã nhập ${result.importedSessions} buổi dạy hợp lệ (${result.createdCourses} lớp mới, bỏ qua ${result.skippedCount} dòng cảnh báo/lỗi).`
                      : `Đã nhập ${result.importedSessions} buổi dạy hợp lệ (${result.createdCourses} lớp mới).`;

                  await saveAppDataAuto(result.mergedData, ramSessionRef.current);

                  const uid = authUser?.uid;
                  if (
                    isFirebaseConfigured &&
                    uid &&
                    (accessMode === 'owner' || accessMode === 'personal')
                  ) {
                    const pushed = await executeFirestorePush(uid, result.mergedData, mergedHash);
                    notify(
                      pushed
                        ? summaryMsg
                        : `${summaryMsg} (Sẽ tự đồng bộ Cloud khi có mạng).`
                    );
                  } else {
                    notify(summaryMsg);
                  }

                  return result;
                }}
                onClearAllData={async (verifiedRamSession) => {
                  if (isReadOnlyViewer) return;
                  await clearBiometricDek();
                  saveBiometricCredentialId(null);

                  const prev = latestDataRef.current;
                  const activeSession = verifiedRamSession ?? ramSessionRef.current;
                  const hasPinLock = Boolean(prev.appLock?.enabled && prev.appLock.credentialHash);
                  const nextLock =
                    hasPinLock && prev.appLock
                      ? {
                          ...prev.appLock,
                          biometricEnabled: false,
                          updatedAt: new Date().toISOString(),
                        }
                      : undefined;

                  if (nextLock) {
                    saveStandaloneAppLock(nextLock);
                  } else {
                    saveStandaloneAppLock(undefined);
                    clearAppHiddenTimestamp();
                    clearAppUnlockedForSession();
                    ramSessionRef.current = null;
                  }

                  const nextData: AppData = {
                    version: 1,
                    schools: [],
                    subjects: [],
                    courses: [],
                    sessions: [],
                    academicYears: [],
                    ...(nextLock ? { appLock: nextLock } : {}),
                  };

                  clearStoredScheduleData();
                  if (nextLock && activeSession) {
                    ramSessionRef.current = activeSession;
                    await saveAppDataStrict(nextData, activeSession);
                  } else {
                    await saveAppDataStrict(nextData, null);
                  }

                  const cleanYear = getCurrentAcademicYear();
                  const todayIso = getTodayISO();
                  const cleanWeekStart = getWeekStartMonday(todayIso);
                  const cleanMonthKey = todayIso.slice(0, 7);

                  latestDataRef.current = nextData;
                  const cleanHash = computeAppDataHash(nextData);
                  lastKnownLocalHashRef.current = cleanHash;
                  lastSavedLocalHashRef.current = cleanHash;
                  lastPushedOrInFlightHashRef.current = null;
                  pendingUpsertedSubjectsRef.current.clear();
                  pendingDeletedSubjectIdsRef.current.clear();
                  skipNextLocalAutosaveRef.current = true;
                  skipNextCloudPushRef.current = true;

                  setSelectedCourseId(null);
                  setEditingSessionId(null);
                  setOffMakeupSessionId(null);
                  setEditingCourse(null);
                  setDuplicateCourse(null);
                  setRescheduleCourse(null);
                  setPendingConflict(null);
                  setConflictModalDate(null);
                  setGlobalSearchQuery('');
                  setGlobalSearchOpen(false);
                  hasUserChangedCourseYearFilterRef.current = false;
                  hasUserChangedCourseSemesterFilterRef.current = false;
                  clearSessionCourseFilters();
                  const resetSemester = getCurrentSemester();
                  setCourseYearFilter(cleanYear);
                  setCourseSemesterFilter(resetSemester);
                  setStatYear(cleanYear);
                  setStatSemester('all');
                  setWeekStart(cleanWeekStart);
                  setMonthKey(cleanMonthKey);
                  setSelectedDate(todayIso);

                  savePersistedUIState({
                    activeTab,
                    calendarMode,
                    weekStart: cleanWeekStart,
                    monthKey: cleanMonthKey,
                    selectedDate: todayIso,
                    selectedCourseId: null,
                    courseYearFilter: cleanYear,
                    courseSemesterFilter: resetSemester,
                    statYear: cleanYear,
                    statSemester: 'all',
                  });

                  const uid = authUser?.uid;
                  const shouldSyncCloud =
                    isFirebaseConfigured &&
                    Boolean(uid) &&
                    (accessMode === 'owner' || accessMode === 'personal');

                  if (shouldSyncCloud && uid) {
                    hasPendingCloudSyncRef.current = true;
                    savePendingCloudSyncUid(uid);
                  } else {
                    hasPendingCloudSyncRef.current = false;
                    clearPendingCloudSyncUid();
                  }

                  setData(nextData);

                  if (shouldSyncCloud && uid) {
                    setIsSyncing(true);
                    try {
                      await pushUserScheduleDoc(uid, nextData, clientIdRef.current);
                      lastCloudHashRef.current = computeAppDataHash(nextData);
                      hasPendingCloudSyncRef.current = false;
                      clearPendingCloudSyncUid();
                      setSyncError(null);
                      setLastSyncedAt(Date.now());
                      notify('Đã xóa toàn bộ dữ liệu và đồng bộ trạng thái trống lên Google Cloud.');
                    } catch (err) {
                      const { code, message } = formatFirestoreErrorMessage(err);
                      if (code === 'unavailable') {
                        notify('Đã xóa toàn bộ dữ liệu trên máy. Trạng thái trống sẽ tự đồng bộ khi có mạng.');
                      } else {
                        setSyncError(message);
                        notify('Đã xóa dữ liệu trên máy (Cloud sẽ cập nhật khi kết nối ổn định).');
                      }
                    } finally {
                      setIsSyncing(false);
                    }
                  } else {
                    notify('Đã xóa toàn bộ trường dạy, năm học, môn học, lớp học và lịch dạy.');
                  }
                }}
                authUser={authUser}
                authLoading={authLoading}
                authBusy={authBusy}
                isSyncing={isSyncing}
                lastSyncedAt={lastSyncedAt}
                firebaseConfigured={firebaseConfiguredState}
                firebaseConfigSource={runtimeFirebaseConfig.source}
                firebaseConfigValues={runtimeFirebaseConfig}
                onSaveFirebaseConfig={handleSaveFirebaseConfig}
                onResetFirebaseConfig={handleResetFirebaseConfig}
                syncError={syncError}
                onGoogleSignIn={handleGoogleSignIn}
                onGoogleSignOut={handleGoogleSignOut}
                onSyncNow={handleSyncNow}
                readOnly={isReadOnlyViewer}
                ownerEmail={OWNER_EMAIL}
                isOwnerAccount={isOwnerSession}
                viewerEmails={sharedViewerEmails}
                onAddViewerEmail={handleAddViewerEmail}
                onRemoveViewerEmail={handleRemoveViewerEmail}
                appLock={data.appLock}
                onToggleAppLockEnabled={(enabled) => {
                  if (isReadOnlyViewer) return;
                  handleToggleAppLockEnabled(enabled);
                }}
                onToggleAutoLockOnLeave={(autoLock) => {
                  if (isReadOnlyViewer) return;
                  handleToggleAutoLockOnLeave(autoLock);
                }}
                onToggleBiometric={async (enabled) => {
                  if (isReadOnlyViewer) return;
                  await handleToggleBiometric(enabled);
                }}
                onOpenPinSetup={(intent) => {
                  if (isReadOnlyViewer) return;
                  setPinSetupState({ open: true, intent });
                }}
                onRegenerateRecoveryCode={() => {
                  if (isReadOnlyViewer) return;
                  handleOpenChangeRecovery();
                }}
                onLockNow={handleLockNow}
                onFilePickerActiveChange={(active) => {
                  suppressAutoLockRef.current = active;
                  if (active) {
                    window.setTimeout(() => {
                      suppressAutoLockRef.current = false;
                    }, 8000);
                  }
                }}
                  onNotify={notify}
                  isActive={activeTab === 'settings'}
                  onExcelModalOpenChange={setSettingsExcelModalOpen}
                  onClearModalOpenChange={setSettingsClearModalOpen}
                  geminiApiKey={geminiApiKey}
                  hasSavedGeminiApiKey={hasSavedAiKey}
                  onSaveGeminiApiKey={handleSaveGeminiApiKey}
                  onDeleteGeminiApiKey={handleDeleteGeminiApiKey}
                  onOpenAiAssistant={() => setAiAssistantOpen(true)}
                  aiKeyInputRef={aiKeyInputRef}
                  externalSettingsCommand={settingsCommand}
                />
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Floating Glass Pill 4-Tab Bottom Navigation Bar */}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 px-3 sm:px-6 pb-[max(env(safe-area-inset-bottom,0px),10px)]">
        <nav
          ref={bottomNavRef}
          aria-label="Điều hướng chính"
          className="glass-floating-pill pointer-events-auto touch-pan-y mx-auto max-w-lg rounded-[26px] border border-white/60 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 backdrop-blur-xl shadow-lg shadow-slate-900/5 p-1.5"
        >
          <div className="grid grid-cols-4 gap-1 touch-pan-y">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    if (item.id !== 'courses') setSelectedCourseId(null);
                  }}
                  className={`flex flex-col items-center justify-center gap-0.5 min-h-[48px] rounded-[20px] px-1 touch-pan-y transition-all cursor-pointer ${
                    active
                      ? 'bg-[#2563EB]/12 dark:bg-blue-500/20 text-[#2563EB] dark:text-blue-400 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.65)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)]'
                      : 'text-slate-500 hover:text-slate-800 hover:bg-white/40 dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5] dark:hover:bg-white/5'
                  }`}
                >
                  <Icon className="h-[19px] w-[19px]" />
                  <span className="text-[11px] font-semibold tracking-tight whitespace-nowrap">
                    {item.label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>

      {/* Toast Notification */}
      {toast && (
        <div
          key={toast.key}
          role="status"
          className="fixed bottom-24 left-1/2 z-[70] -translate-x-1/2 max-w-[calc(100vw-2rem)] sm:max-w-lg break-words text-center rounded-2xl border border-white/20 dark:border-white/15 bg-slate-900/88 dark:bg-[#F4F4F5]/92 backdrop-blur-xl px-4 py-2.5 text-xs font-medium text-white dark:text-[#1C1C1E] shadow-lg animate-fade-in"
        >
          {toast.message}
        </div>
      )}

      {/* Sheets / Modals */}
      <DayConflictsSheet
        open={Boolean(conflictModalDate) && dayConflictingSessions.length >= 2}
        date={conflictModalDate}
        sessions={dayConflictingSessions}
        allSessions={activeData.sessions}
        schools={activeData.schools}
        courses={activeData.courses}
        onClose={() => setConflictModalDate(null)}
        onEditSession={(ses) => {
          if (isReadOnlyViewer) return;
          setEditingSessionId(ses.id);
        }}
        onDeleteSession={handleDeleteSession}
        readOnly={isReadOnlyViewer}
        hasUpperOverlay={
          Boolean(editingSession) || Boolean(offMakeupSession) || Boolean(pendingConflict)
        }
      />

      <EditSessionSheet
        open={!!editingSession}
        onClose={() => setEditingSessionId(null)}
        session={editingSession}
        school={editingSessionSchool}
        course={editingSessionCourse}
        availableAcademicYears={availableAcademicYears}
        onAddAcademicYear={handleAddAcademicYear}
        onSaveSession={handleSaveSession}
        onOpenOffMakeup={(sessionId) => setOffMakeupSessionId(sessionId)}
        onRestoreOff={handleRestoreOff}
        onDeleteSession={handleDeleteSession}
        readOnly={isReadOnlyViewer}
      />

      {!isReadOnlyViewer && (
        <>
          <OffMakeupSheet
            open={!!offMakeupSession}
            onClose={() => setOffMakeupSessionId(null)}
            session={offMakeupSession}
            course={offMakeupCourse}
            allSessions={data.sessions}
            onConfirm={handleMarkOffWithMakeup}
          />

          <CourseFormSheet
            open={courseFormOpen}
            onClose={() => {
              setCourseFormOpen(false);
              setEditingCourse(null);
              setDuplicateCourse(null);
            }}
            schools={data.schools}
            subjects={data.subjects}
            availableAcademicYears={availableAcademicYears}
            onAddAcademicYear={handleAddAcademicYear}
            onOpenSettings={handleOpenSettings}
            editingCourse={editingCourse}
            duplicateCourse={duplicateCourse}
            onSaveCreate={handleCreateCourse}
            onSaveEditMeta={handleEditCourseMeta}
            onQuickAddSubject={handleCreateSubject}
          />

          <AddSubjectSheet
            open={addSubjectOpen}
            onClose={() => setAddSubjectOpen(false)}
            subjects={data.subjects}
            onCreateSubject={handleCreateSubject}
          />

          <SubjectManagerSheet
            open={subjectManagerOpen}
            onClose={() => setSubjectManagerOpen(false)}
            subjects={data.subjects}
            courses={data.courses}
            onCreateSubject={handleCreateSubject}
            onUpdateSubject={handleUpdateSubject}
            onDeleteSubject={handleDeleteSubject}
          />

          <RescheduleSheet
            open={!!rescheduleCourse}
            onClose={() => setRescheduleCourse(null)}
            course={rescheduleCourse}
            sessions={data.sessions}
            onConfirmReschedule={handleRescheduleCourse}
          />

          <StandaloneSessionSheet
            open={standaloneOpen}
            onClose={() => setStandaloneOpen(false)}
            schools={data.schools}
            availableAcademicYears={availableAcademicYears}
            onAddAcademicYear={handleAddAcademicYear}
            onOpenSettings={handleOpenSettings}
            initialDate={standalonePrefillDate}
            onCreateSession={handleCreateStandalone}
          />

          <ConflictWarningSheet
            open={!!pendingConflict}
            conflicts={pendingConflict?.conflicts ?? []}
            schools={data.schools}
            onBackToEdit={() => setPendingConflict(null)}
            onForceSave={() => {
              const action = pendingConflict?.onForceSave;
              setPendingConflict(null);
              action?.();
            }}
          />

          <PinSetupSheet
            open={pinSetupState.open}
            intent={pinSetupState.intent}
            existingConfig={data.appLock}
            initialRecoveryCode={pinSetupState.recoveryCode}
            afterRecoveryUnlock={pinSetupState.afterRecoveryUnlock}
            onClose={() => setPinSetupState((s) => ({ ...s, open: false }))}
            onSaveConfig={handleSaveAppLock}
            onVerifyEnable={handleVerifyEnableAppLock}
            onVerifyBiometric={handleVerifyBiometric}
            onCancelBiometricVerify={handleCancelBiometricVerify}
            onNotify={notify}
          />

          <AiAssistantSheet
            open={aiAssistantOpen}
            onClose={() => setAiAssistantOpen(false)}
            geminiApiKey={geminiApiKey}
            hasSavedKey={hasSavedAiKey}
            schools={data.schools}
            subjects={data.subjects}
            courses={data.courses}
            sessions={data.sessions}
            availableAcademicYears={availableAcademicYears}
            onAddAcademicYear={handleAddAcademicYear}
            onDeleteAcademicYear={handleDeleteAcademicYear}
            onCreateSchool={handleAddSchool}
            onUpdateSchool={handleUpdateSchool}
            onDeleteSchool={handleDeleteSchool}
            onCreateSubject={handleCreateSubject}
            onUpdateSubject={handleUpdateSubject}
            onDeleteSubject={handleDeleteSubject}
            onCreateCourse={handleCreateCourse}
            onUpdateCourseMeta={handleEditCourseMeta}
            onRescheduleCourse={handleRescheduleCourse}
            onDeleteCourse={handleDeleteCourse}
            onCreateStandalone={handleCreateStandalone}
            onUpdateSession={handleSaveSession}
            onUpdateSessionStatus={handleUpdateSessionStatus}
            onMarkOffWithMakeup={handleMarkOffWithMakeup}
            onMoveSession={handleMoveSession}
            onDeleteSession={handleDeleteSession}
            onNavigateAction={handleNavigateFromAi}
            onJumpToApiKeySettings={handleJumpToAiKeySettings}
            onJumpToSchoolSettings={() => {
              setAiAssistantOpen(false);
              handleOpenSettings();
            }}
            onRefreshApiKey={handleRefreshGeminiApiKey}
            onNotify={notify}
          />
        </>
      )}
        </div>
      )}
    </HistoryNavigationProvider>
  );
}
