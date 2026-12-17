import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  CalendarDays,
  Lock,
  Moon,
  Settings,
  Sun,
} from 'lucide-react';
import type {
  AppData,
  AppLockConfig,
  AppTab,
  CalendarMode,
  Course,
  SemesterType,
  TeachingSession,
  WeeklySlot,
} from './types/schedule';
import {
  getCurrentSystemAcademicTerm,
  mergeAcademicYears,
  parseAcademicYearInput,
} from './utils/academic';
import { getTodayISO, getWeekStartMonday } from './utils/date';
import {
  createId,
  generateSessions,
  markSessionOffAndCreateMakeup,
  recalculateCourseSessions,
  rescheduleCourseFromDate,
  restoreOffSession,
  sortSessions,
  toggleSessionTaughtStatus,
  type CustomMakeupOption,
} from './utils/scheduleEngine';
import { type User } from 'firebase/auth';
import {
  hasStoredLocalData,
  loadAppData,
  saveAppData,
  THEME_KEY,
} from './utils/storage';
import { isFirebaseConfigured } from './firebase';
import {
  computeAppDataHash,
  formatFirestoreErrorMessage,
  pushUserScheduleDoc,
  signInWithGooglePopup,
  signOutGoogle,
  subscribeAuthState,
  subscribeUserScheduleDoc,
  syncUserScheduleNow,
} from './utils/cloudSync';
import { detectConflicts, type ScheduleConflict } from './utils/conflicts';
import {
  clearAppUnlockedForSession,
  isAppUnlockedInSession,
  markAppUnlockedForSession,
  regenerateAppLockRecoveryCode,
  registerBiometricCredential,
  saveBiometricCredentialId,
  saveStandaloneAppLock,
} from './utils/appLock';
import {
  checkAndTriggerMorningReminder,
  DEFAULT_REMINDER_SETTINGS,
  getNotificationPermissionState,
  requestNotificationPermission,
  saveStandaloneReminder,
  sendTestMorningReminder,
  setLocalLastNotifiedDate,
  syncReminderStateToServiceWorker,
} from './utils/morningReminder';
import { AppLockScreen } from './components/AppLockScreen';
import { ConflictWarningSheet } from './components/ConflictWarningSheet';
import { CourseFormSheet } from './components/CourseFormSheet';
import { CoursesTab } from './components/CoursesTab';
import { EditSessionSheet } from './components/EditSessionSheet';
import { OffMakeupSheet } from './components/OffMakeupSheet';
import { PinSetupSheet, type PinSetupSheetIntent } from './components/PinSetupSheet';
import { RescheduleSheet } from './components/RescheduleSheet';
import { ScheduleTab } from './components/ScheduleTab';
import { SettingsTab } from './components/SettingsTab';
import { StandaloneSessionSheet } from './components/StandaloneSessionSheet';
import { StatsTab } from './components/StatsTab';

export default function App() {
  const initialHadLocalRef = React.useRef<boolean>(hasStoredLocalData());
  const [data, setData] = useState<AppData>(() => loadAppData());
  const [isLocked, setIsLocked] = useState<boolean>(() => {
    const lock = data.appLock;
    if (!lock?.enabled || !lock.credentialHash) return false;
    if (!lock.autoLockOnLeave && isAppUnlockedInSession()) return false;
    return true;
  });
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(() => isFirebaseConfigured);
  const [authBusy, setAuthBusy] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>('schedule');
  const [calendarMode, setCalendarMode] = useState<CalendarMode>('week');
  const suppressAutoLockRef = React.useRef(false);

  const clientIdRef = React.useRef<string>(createId('client'));
  const latestDataRef = React.useRef<AppData>(data);
  latestDataRef.current = data;
  const lastCloudHashRef = React.useRef<string | null>(null);
  const migratedUidsRef = React.useRef<Set<string>>(new Set());

  const todayISO = useMemo(() => getTodayISO(), []);
  const currentSystemTerm = useMemo(() => getCurrentSystemAcademicTerm(), []);
  const [weekStart, setWeekStart] = useState<string>(() => getWeekStartMonday(todayISO));
  const [monthKey, setMonthKey] = useState<string>(() => todayISO.slice(0, 7));
  const [selectedDate, setSelectedDate] = useState<string>(todayISO);
  const [selectedCourseId, setSelectedCourseId] = useState<string | null>(null);
  const [courseYearFilter, setCourseYearFilter] = useState<string>(() => {
    const initialYears = mergeAcademicYears(data.academicYears, data.courses, data.sessions);
    if (initialYears.includes(currentSystemTerm.academicYear)) return currentSystemTerm.academicYear;
    return initialYears[0] ?? 'all';
  });
  const [courseSemesterFilter, setCourseSemesterFilter] = useState<'all' | SemesterType>(
    currentSystemTerm.semester
  );
  const [statYear, setStatYear] = useState<string>(() => {
    const initialYears = mergeAcademicYears(data.academicYears, data.courses, data.sessions);
    if (initialYears.includes(currentSystemTerm.academicYear)) return currentSystemTerm.academicYear;
    return initialYears[0] ?? 'all';
  });
  const [statSemester, setStatSemester] = useState<'all' | SemesterType>(
    currentSystemTerm.semester
  );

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
  const [toast, setToast] = useState<string | null>(null);
  const notify = useCallback((message: string) => {
    setToast(message);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Listen to Firebase Auth state changes (Google Sign-In)
  useEffect(() => {
    const unsubscribe = subscribeAuthState((user) => {
      setAuthUser(user);
      setAuthLoading(false);
      if (!user) {
        lastCloudHashRef.current = null;
        setSyncError(null);
        setLastSyncedAt(null);
        setIsSyncing(false);
      }
    });
    return unsubscribe;
  }, []);

  // Subscribe to real-time Firestore updates for signed-in user (users/{uid}/data/lgd_state)
  useEffect(() => {
    const uid = authUser?.uid;
    if (!isFirebaseConfigured || !uid) return;

    lastCloudHashRef.current = null;
    setSyncError(null);
    setIsSyncing(true);

    const unsubscribe = subscribeUserScheduleDoc(uid, {
      onRemoteData: (remoteData, remoteHash, syncedAt) => {
        setSyncError(null);
        setIsSyncing(false);
        setLastSyncedAt(syncedAt);
        const current = latestDataRef.current;
        const currentHash = computeAppDataHash(current);
        lastCloudHashRef.current = remoteHash;
        if (remoteHash !== currentHash) {
          const merged: AppData = {
            ...remoteData,
            ...(current.appLock ? { appLock: current.appLock } : {}),
            ...(remoteData.reminder
              ? { reminder: remoteData.reminder }
              : current.reminder
              ? { reminder: current.reminder }
              : {}),
          };
          setData(merged);
          saveAppData(merged);
        }
      },
      onSyncedAt: (syncedAt) => {
        setSyncError(null);
        setIsSyncing(false);
        setLastSyncedAt(syncedAt);
      },
      onServerDocMissing: () => {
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
  }, [authUser?.uid, notify]);

  // Persist app data locally on every change (offline-first) and debounce-sync when signed in
  useEffect(() => {
    saveAppData(data);

    const uid = authUser?.uid;
    if (!isFirebaseConfigured || !uid) return;
    const currentHash = computeAppDataHash(data);
    if (lastCloudHashRef.current === null || lastCloudHashRef.current === currentHash) {
      return;
    }

    setIsSyncing(true);
    const timer = window.setTimeout(() => {
      lastCloudHashRef.current = currentHash;
      pushUserScheduleDoc(uid, data, clientIdRef.current)
        .then(() => {
          setSyncError(null);
          setIsSyncing(false);
          setLastSyncedAt(Date.now());
        })
        .catch((err) => {
          setIsSyncing(false);
          const { code, message } = formatFirestoreErrorMessage(err);
          if (code !== 'unavailable') {
            setSyncError(message);
          }
        });
    }, 350);

    return () => window.clearTimeout(timer);
  }, [data, authUser?.uid]);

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
        notify(result.message);
      }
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
      lastCloudHashRef.current = null;
      setLastSyncedAt(null);
      setSyncError(null);
      notify('Đã đăng xuất Google. Dữ liệu cục bộ vẫn được giữ an toàn trên máy.');
    } catch {
      notify('Không thể đăng xuất lúc này. Vui lòng thử lại.');
    } finally {
      setAuthBusy(false);
    }
  }, [authBusy, notify]);

  const handleSyncNow = useCallback(async () => {
    const uid = authUser?.uid;
    if (!uid || isSyncing) return;
    setIsSyncing(true);
    setSyncError(null);
    try {
      const res = await syncUserScheduleNow(
        uid,
        latestDataRef.current,
        lastCloudHashRef.current,
        clientIdRef.current
      );
      lastCloudHashRef.current = res.hash;
      setLastSyncedAt(res.syncedAt);
      if (res.action === 'pulled') {
        const current = latestDataRef.current;
        const merged: AppData = {
          ...res.data,
          ...(current.appLock ? { appLock: current.appLock } : {}),
          ...(res.data.reminder
            ? { reminder: res.data.reminder }
            : current.reminder
            ? { reminder: current.reminder }
            : {}),
        };
        setData(merged);
        saveAppData(merged);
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
  }, [authUser?.uid, isSyncing, notify]);

  // Auto-lock when leaving app / switching tabs or reloading (if enabled)
  useEffect(() => {
    const lock = data.appLock;
    if (!lock?.enabled || !lock.credentialHash) {
      setIsLocked(false);
      return;
    }
    if (!lock.autoLockOnLeave) return;

    const lockNow = () => {
      if (suppressAutoLockRef.current) return;
      clearAppUnlockedForSession();
      setIsLocked(true);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        lockNow();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', lockNow);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', lockNow);
    };
  }, [data.appLock]);

  // Morning schedule reminder: sync state to Service Worker + run foreground/wakeup checks
  useEffect(() => {
    const reminder = data.reminder ?? DEFAULT_REMINDER_SETTINGS;
    void syncReminderStateToServiceWorker(reminder, data.schools, data.sessions);

    if (!reminder.enabled) return;

    const runCheck = () => {
      void checkAndTriggerMorningReminder(reminder, data.schools, data.sessions);
    };

    runCheck();
    const timer = window.setInterval(runCheck, 30_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        runCheck();
      }
    };
    const onFocus = () => runCheck();

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);

    const onSwMessage = (event: MessageEvent) => {
      if (event.data && event.data.type === 'REMINDER_SENT' && typeof event.data.date === 'string') {
        setLocalLastNotifiedDate(event.data.date);
      }
    };
    const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined;
    sw?.addEventListener('message', onSwMessage);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
      sw?.removeEventListener('message', onSwMessage);
    };
  }, [data.reminder, data.schools, data.sessions]);

  // Sheets / Modals state
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [offMakeupSessionId, setOffMakeupSessionId] = useState<string | null>(null);
  const [courseFormOpen, setCourseFormOpen] = useState(false);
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

  const editingSession = useMemo(
    () => (editingSessionId ? data.sessions.find((s) => s.id === editingSessionId) ?? null : null),
    [editingSessionId, data.sessions]
  );

  const editingSessionCourse = useMemo(
    () =>
      editingSession?.courseId
        ? data.courses.find((c) => c.id === editingSession.courseId)
        : undefined,
    [editingSession, data.courses]
  );

  const editingSessionSchool = useMemo(
    () => (editingSession ? data.schools.find((s) => s.id === editingSession.schoolId) : undefined),
    [editingSession, data.schools]
  );

  const offMakeupSession = useMemo(
    () =>
      offMakeupSessionId ? data.sessions.find((s) => s.id === offMakeupSessionId) ?? null : null,
    [offMakeupSessionId, data.sessions]
  );

  const offMakeupCourse = useMemo(
    () =>
      offMakeupSession?.courseId
        ? data.courses.find((c) => c.id === offMakeupSession.courseId)
        : undefined,
    [offMakeupSession, data.courses]
  );

  const availableAcademicYears = useMemo(
    () => mergeAcademicYears(data.academicYears, data.courses, data.sessions),
    [data.academicYears, data.courses, data.sessions]
  );

  useEffect(() => {
    if (availableAcademicYears.length === 0) {
      setCourseYearFilter('all');
      setStatYear('all');
      return;
    }
    setCourseYearFilter((prev) =>
      prev === 'all' || availableAcademicYears.includes(prev)
        ? prev
        : availableAcademicYears.includes(currentSystemTerm.academicYear)
        ? currentSystemTerm.academicYear
        : availableAcademicYears[0]
    );
    setStatYear((prev) =>
      prev === 'all' || availableAcademicYears.includes(prev)
        ? prev
        : availableAcademicYears.includes(currentSystemTerm.academicYear)
        ? currentSystemTerm.academicYear
        : availableAcademicYears[0]
    );
  }, [availableAcademicYears, currentSystemTerm.academicYear]);

  const handleOpenSettings = useCallback(() => {
    setActiveTab('settings');
    setSelectedCourseId(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleAddAcademicYear = useCallback(
    (rawYear: string) => {
      const formatted = parseAcademicYearInput(rawYear);
      if (!formatted) return;
      setData((prev) => {
        const currentList = mergeAcademicYears(prev.academicYears, prev.courses, prev.sessions);
        if (currentList.includes(formatted)) {
          return prev.academicYears ? prev : { ...prev, academicYears: currentList };
        }
        return {
          ...prev,
          academicYears: [formatted, ...currentList].sort((a, b) => b.localeCompare(a)),
        };
      });
    },
    []
  );

  const handleDeleteAcademicYear = useCallback(
    (year: string) => {
      let fallbackYear = 'all';
      setData((prev) => {
        const currentList = mergeAcademicYears(prev.academicYears, prev.courses, prev.sessions);
        const nextYears = currentList.filter((y) => y !== year);
        fallbackYear = nextYears.includes(currentSystemTerm.academicYear)
          ? currentSystemTerm.academicYear
          : (nextYears[0] ?? 'all');
        return {
          ...prev,
          academicYears: nextYears,
        };
      });
      setCourseYearFilter((prev) => (prev === year ? fallbackYear : prev));
      setStatYear((prev) => (prev === year ? fallbackYear : prev));
    },
    [currentSystemTerm.academicYear]
  );

  // Course CRUD handlers
  const commitCreateCourse = useCallback(
    (course: Course, generated: TeachingSession[]) => {
      setData((prev) => {
        const merged = [...prev.sessions, ...generated];
        const recalculated = recalculateCourseSessions(course, merged, false);
        const nextCourses = [...prev.courses, course];
        return {
          ...prev,
          courses: nextCourses,
          sessions: recalculated,
          academicYears: mergeAcademicYears(prev.academicYears, nextCourses, recalculated),
        };
      });
      notify(`Đã tạo môn ${course.classCode} (${generated.length} buổi).`);
    },
    [notify]
  );

  const handleCreateCourse = useCallback(
    (course: Course): boolean => {
      const generated = generateSessions(
        course,
        course.startDate,
        course.totalPeriods,
        course.weeklySlots
      );
      const conflicts = detectConflicts(generated, data.sessions);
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
    [data.sessions, commitCreateCourse]
  );

  const handleEditCourseMeta = useCallback(
    (updatedCourse: Course) => {
      setData((prev) => {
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
      });
      notify('Đã cập nhật thông tin môn học.');
    },
    [notify]
  );

  const handleDeleteCourse = useCallback(
    (courseId: string) => {
      setData((prev) => ({
        ...prev,
        courses: prev.courses.filter((c) => c.id !== courseId),
        sessions: prev.sessions.filter((s) => s.courseId !== courseId),
      }));
      notify('Đã xóa môn học.');
    },
    [notify]
  );

  const commitRescheduleCourse = useCallback(
    (courseId: string, effectiveDate: string, newSlots: WeeklySlot[]) => {
      setData((prev) => {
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
      });
      notify('Đã điều chỉnh và rải lại lịch dạy.');
    },
    [notify]
  );

  const handleRescheduleCourse = useCallback(
    (courseId: string, effectiveDate: string, newSlots: WeeklySlot[]): boolean => {
      const course = data.courses.find((c) => c.id === courseId);
      if (!course) return true;
      const oldIds = new Set(data.sessions.map((s) => s.id));
      const removedIds = new Set(
        data.sessions
          .filter((s) => s.courseId === courseId && s.date >= effectiveDate)
          .map((s) => s.id)
      );
      const { updatedSessions } = rescheduleCourseFromDate(
        course,
        data.sessions,
        effectiveDate,
        newSlots
      );
      const newGenerated = updatedSessions.filter((s) => !oldIds.has(s.id));
      const conflicts = detectConflicts(newGenerated, data.sessions, removedIds);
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
    [data.courses, data.sessions, commitRescheduleCourse]
  );

  // Session CRUD handlers
  const commitSaveSession = useCallback(
    (updated: TeachingSession, rebalanceCourse: boolean) => {
      setData((prev) => {
        const nextSessions = prev.sessions.map((s) => (s.id === updated.id ? updated : s));
        const course = updated.courseId
          ? prev.courses.find((c) => c.id === updated.courseId)
          : undefined;
        return {
          ...prev,
          sessions: course
            ? recalculateCourseSessions(course, nextSessions, rebalanceCourse)
            : sortSessions(nextSessions),
        };
      });
      notify(
        rebalanceCourse
          ? 'Đã lưu & tự động cân chỉnh tổng số tiết của môn.'
          : 'Đã cập nhật buổi dạy.'
      );
    },
    [notify]
  );

  const handleSaveSession = useCallback(
    (updated: TeachingSession, rebalanceCourse: boolean): boolean => {
      if (updated.status !== 'off') {
        const conflicts = detectConflicts([updated], data.sessions, new Set([updated.id]));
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
    [data.sessions, commitSaveSession]
  );

  const commitCreateStandalone = useCallback(
    (session: TeachingSession) => {
      setData((prev) => {
        const nextSessions = sortSessions([...prev.sessions, session]);
        return {
          ...prev,
          sessions: nextSessions,
          academicYears: mergeAcademicYears(prev.academicYears, prev.courses, nextSessions),
        };
      });
      notify(`Đã thêm buổi dạy lẻ ${session.classCode}.`);
    },
    [notify]
  );

  const handleCreateStandalone = useCallback(
    (session: TeachingSession): boolean => {
      const conflicts = detectConflicts([session], data.sessions);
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
    [data.sessions, commitCreateStandalone]
  );

  const commitMarkOffWithMakeup = useCallback(
    (sessionId: string, customMakeup?: CustomMakeupOption) => {
      setData((prev) => {
        const target = prev.sessions.find((s) => s.id === sessionId);
        const course = target?.courseId
          ? prev.courses.find((c) => c.id === target.courseId)
          : undefined;
        return {
          ...prev,
          sessions: markSessionOffAndCreateMakeup(
            course,
            prev.sessions,
            sessionId,
            customMakeup
          ),
        };
      });
      notify(
        customMakeup
          ? `Đã báo nghỉ & xếp buổi bù ngày ${customMakeup.date.split('-').reverse().join('/')}.`
          : 'Đã báo nghỉ và tự động đẩy buổi bù xuống cuối môn.'
      );
    },
    [notify]
  );

  const handleMarkOffWithMakeup = useCallback(
    (sessionId: string, customMakeup?: CustomMakeupOption): boolean => {
      const target = data.sessions.find((s) => s.id === sessionId);
      if (!target) return true;
      const course = target.courseId
        ? data.courses.find((c) => c.id === target.courseId)
        : undefined;
      const oldIds = new Set(data.sessions.map((s) => s.id));
      const simulated = markSessionOffAndCreateMakeup(
        course,
        data.sessions,
        sessionId,
        customMakeup
      );
      const newSessions = simulated.filter((s) => !oldIds.has(s.id));
      const conflicts = detectConflicts(newSessions, data.sessions, new Set([sessionId]));
      if (conflicts.length > 0) {
        setPendingConflict({
          conflicts,
          onForceSave: () => {
            commitMarkOffWithMakeup(sessionId, customMakeup);
            setOffMakeupSessionId(null);
          },
        });
        return false;
      }
      commitMarkOffWithMakeup(sessionId, customMakeup);
      return true;
    },
    [data.sessions, data.courses, commitMarkOffWithMakeup]
  );

  const handleRestoreOff = useCallback(
    (sessionId: string) => {
      setData((prev) => {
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
    [notify]
  );

  const handleToggleSessionStatus = useCallback(
    (session: TeachingSession) => {
      if (session.status === 'off') return;
      const toggled = toggleSessionTaughtStatus(session);
      setData((prev) => ({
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
    [notify]
  );

  const handleDeleteSession = useCallback(
    (sessionId: string) => {
      setData((prev) => {
        const target = prev.sessions.find((s) => s.id === sessionId);
        const remaining = prev.sessions.filter((s) => s.id !== sessionId);
        const course = target?.courseId
          ? prev.courses.find((c) => c.id === target.courseId)
          : undefined;
        return {
          ...prev,
          sessions: course
            ? recalculateCourseSessions(course, remaining, false)
            : sortSessions(remaining),
        };
      });
      notify('Đã xóa buổi dạy.');
    },
    [notify]
  );

  // School CRUD handlers
  const handleAddSchool = useCallback((name: string, color: string) => {
    setData((prev) => ({
      ...prev,
      schools: [...prev.schools, { id: createId('school'), name, color }],
    }));
  }, []);

  const handleUpdateSchool = useCallback((id: string, name: string, color: string) => {
    setData((prev) => ({
      ...prev,
      schools: prev.schools.map((s) => (s.id === id ? { ...s, name, color } : s)),
    }));
  }, []);

  const handleDeleteSchool = useCallback((id: string) => {
    setData((prev) => ({
      ...prev,
      schools: prev.schools.filter((s) => s.id !== id),
    }));
  }, []);

  // App Lock handlers
  const handleSaveAppLock = useCallback((nextLock: AppLockConfig) => {
    setData((prev) => {
      const merged: AppLockConfig = {
        ...nextLock,
        ...(prev.appLock?.biometricEnabled ? { biometricEnabled: true } : {}),
      };
      saveStandaloneAppLock(merged);
      return { ...prev, appLock: merged };
    });
    markAppUnlockedForSession();
  }, []);

  const handleToggleAppLockEnabled = useCallback(
    (enabled: boolean) => {
      const current = data.appLock;
      if (enabled && (!current || !current.credentialHash)) {
        setPinSetupState({ open: true, intent: 'setup' });
        return;
      }
      if (!current) return;
      const updated: AppLockConfig = {
        ...current,
        enabled,
        updatedAt: new Date().toISOString(),
      };
      saveStandaloneAppLock(updated);
      setData((prev) => ({ ...prev, appLock: updated }));
      notify(enabled ? 'Đã bật khóa bảo vệ ứng dụng.' : 'Đã tạm tắt khóa ứng dụng.');
    },
    [data.appLock, notify]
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
          ? 'Đã bật tự động khóa khi rời app hoặc tải lại trang.'
          : 'Đã tắt tự động khóa khi chuyển ứng dụng.'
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
        saveBiometricCredentialId(null);
        const updated: AppLockConfig = {
          ...current,
          biometricEnabled: false,
          updatedAt: new Date().toISOString(),
        };
        saveStandaloneAppLock(updated);
        setData((prev) => ({ ...prev, appLock: updated }));
        notify('Đã tắt mở khóa bằng vân tay.');
        return;
      }

      const result = await registerBiometricCredential();
      if (!result.ok) {
        saveBiometricCredentialId(null);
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

      const updated: AppLockConfig = {
        ...current,
        biometricEnabled: true,
        updatedAt: new Date().toISOString(),
      };
      saveStandaloneAppLock(updated);
      setData((prev) => ({ ...prev, appLock: updated }));
      notify('Đã bật mở khóa bằng vân tay / sinh trắc học.');
    },
    [data.appLock, notify]
  );

  const handleRegenerateRecoveryCode = useCallback(async () => {
    const current = data.appLock;
    if (!current) return;
    const { config, recoveryCode } = await regenerateAppLockRecoveryCode(current);
    saveStandaloneAppLock(config);
    setData((prev) => ({ ...prev, appLock: config }));
    setPinSetupState({
      open: true,
      intent: 'recovery_only',
      recoveryCode,
    });
    notify('Đã tạo mã khôi phục dự phòng mới.');
  }, [data.appLock, notify]);

  const handleLockNow = useCallback(() => {
    if (!data.appLock?.enabled) return;
    clearAppUnlockedForSession();
    setIsLocked(true);
  }, [data.appLock]);

  const handleHeaderLockClick = useCallback(() => {
    if (data.appLock?.enabled) {
      clearAppUnlockedForSession();
      setIsLocked(true);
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
  }, [data.appLock, notify]);

  const handleUnlockApp = useCallback(() => {
    markAppUnlockedForSession();
    setIsLocked(false);
  }, []);

  const handleRecoverUnlock = useCallback(() => {
    markAppUnlockedForSession();
    setData((prev) => {
      if (!prev.appLock) return prev;
      const updated: AppLockConfig = {
        ...prev.appLock,
        enabled: false,
        updatedAt: new Date().toISOString(),
      };
      saveStandaloneAppLock(updated);
      return { ...prev, appLock: updated };
    });
    setIsLocked(false);
    setPinSetupState({
      open: true,
      intent: 'setup',
      afterRecoveryUnlock: true,
    });
    notify('Đã mở khóa bằng mã khôi phục. Dữ liệu lịch dạy được giữ nguyên.');
  }, [notify]);

  // Morning Reminder handlers
  const handleToggleReminderEnabled = useCallback(
    async (enabled: boolean) => {
      const current = data.reminder ?? DEFAULT_REMINDER_SETTINGS;
      if (enabled) {
        const currentPerm = getNotificationPermissionState();
        if (currentPerm === 'unsupported') {
          notify('Trình duyệt chưa hỗ trợ thông báo. Hãy dùng xuất lịch .ics cho Google Calendar.');
          return;
        }
        const permission =
          currentPerm === 'granted' ? 'granted' : await requestNotificationPermission();
        if (permission !== 'granted') {
          const next = { ...current, enabled: false };
          saveStandaloneReminder(next);
          setData((prev) => ({ ...prev, reminder: next }));
          notify(
            permission === 'denied'
              ? 'Quyền thông báo đang bị chặn trong cài đặt trình duyệt.'
              : 'Bạn chưa cấp quyền thông báo.'
          );
          return;
        }
      }
      const next = { ...current, enabled };
      saveStandaloneReminder(next);
      setData((prev) => ({ ...prev, reminder: next }));
      notify(
        enabled
          ? `Đã bật nhắc lịch buổi sáng lúc ${next.time}.`
          : 'Đã tắt thông báo nhắc lịch buổi sáng.'
      );
    },
    [data.reminder, notify]
  );

  const handleChangeReminderTime = useCallback(
    (time: string) => {
      const clean = /^\d{2}:\d{2}$/.test(time) ? time : DEFAULT_REMINDER_SETTINGS.time;
      const current = data.reminder ?? DEFAULT_REMINDER_SETTINGS;
      const next = { ...current, time: clean };
      saveStandaloneReminder(next);
      setData((prev) => ({ ...prev, reminder: next }));
      notify(`Đã đặt giờ nhắc lịch buổi sáng là ${clean}.`);
    },
    [data.reminder, notify]
  );

  const handleTestMorningReminder = useCallback(async () => {
    const result = await sendTestMorningReminder(data.schools, data.sessions);
    if (result.permission === 'unsupported') {
      notify('Trình duyệt chưa hỗ trợ Web Notification.');
      return;
    }
    if (result.permission !== 'granted') {
      notify('Chưa được cấp quyền thông báo. Vui lòng cho phép trong cài đặt trình duyệt.');
      return;
    }
    if (!result.sent) {
      notify('Không thể gửi thông báo lúc này.');
      return;
    }
    notify(
      result.sessionCount > 0
        ? `Đã gửi thông báo thử (${result.sessionCount} ca dạy hôm nay).`
        : 'Đã gửi thông báo thử (hôm nay chưa có lịch dạy).'
    );
  }, [data.schools, data.sessions, notify]);

  const navItems: { id: AppTab; label: string; icon: React.FC<{ className?: string }> }[] = [
    { id: 'schedule', label: 'Lịch dạy', icon: CalendarDays },
    { id: 'courses', label: 'Môn học', icon: BookOpen },
    { id: 'stats', label: 'Thống kê', icon: BarChart3 },
    { id: 'settings', label: 'Cài đặt', icon: Settings },
  ];

  if (isLocked && data.appLock?.enabled) {
    return (
      <AppLockScreen
        config={data.appLock}
        isDark={isDark}
        onToggleDark={() => setIsDark((v) => !v)}
        onUnlock={handleUnlockApp}
        onRecoverSuccess={handleRecoverUnlock}
      />
    );
  }

  return (
    <div className="relative min-h-screen bg-gradient-to-br from-slate-50 via-blue-50/40 to-slate-100 dark:bg-none dark:bg-[#1C1C1E] text-slate-900 dark:text-[#F4F4F5] transition-colors duration-200">
      {/* Subtle Ambient Light Layer for Glass Refraction */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden z-0"
      >
        <div className="absolute -top-24 -right-20 h-80 w-80 rounded-full bg-blue-200/35 dark:bg-blue-500/[0.06] blur-3xl" />
        <div className="absolute top-1/3 -left-24 h-72 w-72 rounded-full bg-sky-100/50 dark:bg-white/[0.03] blur-3xl" />
        <div className="hidden sm:block absolute bottom-10 right-1/4 h-64 w-64 rounded-full bg-blue-100/30 dark:bg-blue-400/[0.03] blur-3xl" />
      </div>

      {/* Compact Sticky Frosted Glass Top Header */}
      <header className="sticky top-0 z-30 h-14 border-b border-white/60 dark:border-white/10 bg-white/70 dark:bg-[#1C1C1E]/75 backdrop-blur-xl shadow-[0_1px_12px_rgba(15,23,42,0.04)] pt-safe">
        <div className="mx-auto flex h-full max-w-5xl items-center justify-between px-4 sm:px-6">
          <h1 className="flex items-center min-w-0 text-[17px] font-bold leading-none tracking-tight text-blue-600 dark:text-blue-400 whitespace-nowrap">
            Lịch giảng dạy
          </h1>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleHeaderLockClick}
              aria-label={data.appLock?.enabled ? 'Khóa ứng dụng ngay' : 'Thiết lập khóa bảo mật'}
              title={data.appLock?.enabled ? 'Khóa ứng dụng ngay' : 'Thiết lập khóa bảo mật'}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/70 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 backdrop-blur-md text-slate-700 dark:text-[#F4F4F5] shadow-xs hover:bg-white/95 dark:hover:bg-[#3A3A3C]/90 transition-colors cursor-pointer"
            >
              <Lock className="h-[18px] w-[18px]" />
            </button>
            <button
              type="button"
              onClick={() => setIsDark((v) => !v)}
              aria-label={isDark ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/70 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 backdrop-blur-md text-slate-700 dark:text-amber-300 shadow-xs hover:bg-white/95 dark:hover:bg-[#3A3A3C]/90 transition-colors cursor-pointer"
            >
              {isDark ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 mx-auto max-w-5xl px-4 sm:px-6 pt-4 pb-28">
        {activeTab === 'schedule' && (
          <ScheduleTab
            mode={calendarMode}
            onModeChange={setCalendarMode}
            weekStart={weekStart}
            onWeekStartChange={setWeekStart}
            monthKey={monthKey}
            onMonthKeyChange={setMonthKey}
            selectedDate={selectedDate}
            onSelectedDateChange={setSelectedDate}
            schools={data.schools}
            courses={data.courses}
            sessions={data.sessions}
            availableAcademicYears={availableAcademicYears}
            onSelectSession={(ses) => setEditingSessionId(ses.id)}
            onOpenQuickAdd={(prefillDate) => {
              setStandalonePrefillDate(prefillDate);
              setStandaloneOpen(true);
            }}
            onOpenCreateCourse={() => {
              setEditingCourse(null);
              setDuplicateCourse(null);
              setCourseFormOpen(true);
            }}
            onOpenSettings={handleOpenSettings}
          />
        )}

        {activeTab === 'courses' && (
          <CoursesTab
            schools={data.schools}
            courses={data.courses}
            sessions={data.sessions}
            availableAcademicYears={availableAcademicYears}
            yearFilter={courseYearFilter}
            onYearFilterChange={setCourseYearFilter}
            semesterFilter={courseSemesterFilter}
            onSemesterFilterChange={setCourseSemesterFilter}
            selectedCourseId={selectedCourseId}
            onSelectCourseId={setSelectedCourseId}
            onSelectSession={(ses) => setEditingSessionId(ses.id)}
            onToggleSessionStatus={handleToggleSessionStatus}
            onOpenCreateCourse={() => {
              setEditingCourse(null);
              setDuplicateCourse(null);
              setCourseFormOpen(true);
            }}
            onOpenCreateStandalone={() => {
              setStandalonePrefillDate(todayISO);
              setStandaloneOpen(true);
            }}
            onOpenEditCourse={(course) => {
              setDuplicateCourse(null);
              setEditingCourse(course);
              setCourseFormOpen(true);
            }}
            onOpenDuplicateCourse={(course) => {
              setEditingCourse(null);
              setDuplicateCourse(course);
              setCourseFormOpen(true);
            }}
            onOpenRescheduleCourse={(course) => setRescheduleCourse(course)}
            onDeleteCourse={handleDeleteCourse}
            onOpenSettings={handleOpenSettings}
          />
        )}

        {activeTab === 'stats' && (
          <StatsTab
            schools={data.schools}
            courses={data.courses}
            sessions={data.sessions}
            availableAcademicYears={availableAcademicYears}
            statYear={statYear}
            onStatYearChange={setStatYear}
            statSemester={statSemester}
            onStatSemesterChange={setStatSemester}
            onOpenCourseDetail={(courseId) => {
              setSelectedCourseId(courseId);
              setActiveTab('courses');
            }}
            onOpenCreateCourse={() => {
              setEditingCourse(null);
              setDuplicateCourse(null);
              setCourseFormOpen(true);
            }}
            onOpenSettings={handleOpenSettings}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsTab
            data={data}
            schools={data.schools}
            courses={data.courses}
            sessions={data.sessions}
            availableAcademicYears={availableAcademicYears}
            onAddAcademicYear={handleAddAcademicYear}
            onDeleteAcademicYear={handleDeleteAcademicYear}
            onAddSchool={handleAddSchool}
            onUpdateSchool={handleUpdateSchool}
            onDeleteSchool={handleDeleteSchool}
            onImportData={(nextData) => {
              suppressAutoLockRef.current = false;
              setData((prev) => ({
                ...nextData,
                appLock: nextData.appLock ?? prev.appLock,
                reminder: nextData.reminder ?? prev.reminder,
              }));
              setSelectedCourseId(null);
            }}
            onClearAllData={async () => {
              const prev = latestDataRef.current;
              const nextData: AppData = {
                ...prev,
                schools: [],
                courses: [],
                sessions: [],
                academicYears: [],
              };
              saveAppData(nextData);
              setData(nextData);
              setSelectedCourseId(null);
              setCourseYearFilter('all');
              setStatYear('all');

              const uid = authUser?.uid;
              if (isFirebaseConfigured && uid) {
                setIsSyncing(true);
                try {
                  lastCloudHashRef.current = computeAppDataHash(nextData);
                  await pushUserScheduleDoc(uid, nextData, clientIdRef.current);
                  setSyncError(null);
                  setLastSyncedAt(Date.now());
                  notify('Đã xóa toàn bộ dữ liệu và đồng bộ trạng thái trống lên Google Cloud.');
                } catch (err) {
                  const { code, message } = formatFirestoreErrorMessage(err);
                  if (code === 'unavailable') {
                    notify('Đã xóa trên máy. Trạng thái trống sẽ tự đồng bộ khi có mạng.');
                  } else {
                    setSyncError(message);
                    notify('Đã xóa dữ liệu trên máy (Cloud sẽ cập nhật khi kết nối ổn định).');
                  }
                } finally {
                  setIsSyncing(false);
                }
              } else {
                notify('Đã xóa toàn bộ trường dạy, năm học, môn học và lịch dạy.');
              }
            }}
            authUser={authUser}
            authLoading={authLoading}
            authBusy={authBusy}
            isSyncing={isSyncing}
            lastSyncedAt={lastSyncedAt}
            firebaseConfigured={isFirebaseConfigured}
            syncError={syncError}
            onGoogleSignIn={handleGoogleSignIn}
            onGoogleSignOut={handleGoogleSignOut}
            onSyncNow={handleSyncNow}
            appLock={data.appLock}
            onToggleAppLockEnabled={handleToggleAppLockEnabled}
            onToggleAutoLockOnLeave={handleToggleAutoLockOnLeave}
            onToggleBiometric={handleToggleBiometric}
            onOpenPinSetup={(intent) => setPinSetupState({ open: true, intent })}
            onRegenerateRecoveryCode={() => {
              void handleRegenerateRecoveryCode();
            }}
            onLockNow={handleLockNow}
            reminder={data.reminder}
            onToggleReminderEnabled={handleToggleReminderEnabled}
            onChangeReminderTime={handleChangeReminderTime}
            onTestReminder={handleTestMorningReminder}
            onFilePickerActiveChange={(active) => {
              suppressAutoLockRef.current = active;
              if (active) {
                window.setTimeout(() => {
                  suppressAutoLockRef.current = false;
                }, 8000);
              }
            }}
            onNotify={notify}
          />
        )}
      </main>

      {/* Floating Glass Pill 4-Tab Bottom Navigation Bar */}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 px-3 sm:px-6 pb-[max(env(safe-area-inset-bottom,0px),10px)]">
        <nav
          aria-label="Điều hướng chính"
          className="glass-floating-pill pointer-events-auto mx-auto max-w-lg rounded-[26px] border border-white/60 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 backdrop-blur-xl shadow-lg shadow-slate-900/5 p-1.5"
        >
          <div className="grid grid-cols-4 gap-1">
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
                  className={`flex flex-col items-center justify-center gap-0.5 min-h-[48px] rounded-[20px] px-1 transition-all cursor-pointer ${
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
          role="status"
          className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-2xl border border-white/20 dark:border-white/15 bg-slate-900/88 dark:bg-[#F4F4F5]/92 backdrop-blur-xl px-4 py-2.5 text-xs font-medium text-white dark:text-[#1C1C1E] shadow-lg whitespace-nowrap animate-fade-in"
        >
          {toast}
        </div>
      )}

      {/* Sheets / Modals */}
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
      />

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
        availableAcademicYears={availableAcademicYears}
        onAddAcademicYear={handleAddAcademicYear}
        onOpenSettings={handleOpenSettings}
        editingCourse={editingCourse}
        duplicateCourse={duplicateCourse}
        onSaveCreate={handleCreateCourse}
        onSaveEditMeta={handleEditCourseMeta}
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
        onNotify={notify}
      />
    </div>
  );
}
