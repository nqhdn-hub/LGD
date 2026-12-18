import React, { useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Copy,
  Download,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AppData,
  AppLockConfig,
  Course,
  School,
  SemesterType,
  TeachingSession,
} from '../types/schedule';
import { getAppLockModeLabel } from '../utils/appLock';
import {
  getCourseAcademicTerm,
  getCurrentSystemAcademicTerm,
  getSemesterLabel,
  getSessionAcademicTerm,
  getSuggestedAcademicYears,
  parseAcademicYearInput,
  SEMESTER_OPTIONS,
  validateDeleteAcademicYear,
} from '../utils/academic';
import { formatMonthLabel, getTodayISO, shiftMonthKey } from '../utils/date';
import { SCHOOL_COLOR_PALETTE } from '../utils/periods';
import { isSessionTaught } from '../utils/scheduleEngine';
import {
  DEFAULT_SYNC_ID,
  downloadBackupJSON,
  sanitizeSyncId,
  validateBackupData,
} from '../utils/storage';
import { PWAInstallButton } from './PWAInstallButton';

interface StatsSettingsTabProps {
  data: AppData;
  schools: School[];
  courses: Course[];
  sessions: TeachingSession[];
  availableAcademicYears: string[];
  statYear: string;
  onStatYearChange: (year: string) => void;
  statSemester: 'all' | SemesterType;
  onStatSemesterChange: (semester: 'all' | SemesterType) => void;
  onAddAcademicYear: (year: string) => void;
  onDeleteAcademicYear: (year: string) => boolean | void;
  onAddSchool: (name: string, color: string) => void;
  onUpdateSchool: (id: string, name: string, color: string) => void;
  onDeleteSchool: (id: string) => void;
  onImportData: (nextData: AppData) => void;
  onLoadSampleData: () => void;
  onClearAllData: () => void;
  syncId: string;
  firebaseConfigured: boolean;
  syncError: string | null;
  onChangeSyncId: (nextSyncId: string) => boolean;
  appLock?: AppLockConfig;
  onToggleAppLockEnabled: (enabled: boolean) => void;
  onToggleAutoLockOnLeave: (autoLock: boolean) => void;
  onOpenPinSetup: (intent: 'setup' | 'change') => void;
  onRegenerateRecoveryCode: () => void;
  onLockNow: () => void;
  onFilePickerActiveChange?: (active: boolean) => void;
  onNotify: (msg: string) => void;
}

export const StatsSettingsTab: React.FC<StatsSettingsTabProps> = ({
  data,
  schools,
  courses,
  sessions,
  availableAcademicYears,
  statYear,
  onStatYearChange,
  statSemester,
  onStatSemesterChange,
  onAddAcademicYear,
  onDeleteAcademicYear,
  onAddSchool,
  onUpdateSchool,
  onDeleteSchool,
  onImportData,
  onLoadSampleData,
  onClearAllData,
  syncId,
  firebaseConfigured,
  syncError,
  onChangeSyncId,
  appLock,
  onToggleAppLockEnabled,
  onToggleAutoLockOnLeave,
  onOpenPinSetup,
  onRegenerateRecoveryCode,
  onLockNow,
  onFilePickerActiveChange,
  onNotify,
}) => {
  const todayISO = getTodayISO();
  const currentTerm = useMemo(() => getCurrentSystemAcademicTerm(), []);
  const [periodView, setPeriodView] = useState<'month' | 'term'>('month');
  const [statMonth, setStatMonth] = useState(todayISO.slice(0, 7));
  const [statMode, setStatMode] = useState<'all_month' | 'taught_only'>('all_month');

  // Sync ID state
  const [syncIdInput, setSyncIdInput] = useState(syncId);
  const [syncIdError, setSyncIdError] = useState<string | null>(null);
  const [copiedSyncId, setCopiedSyncId] = useState(false);

  React.useEffect(() => {
    setSyncIdInput(syncId);
  }, [syncId]);

  // Academic year management state
  const [showAddYear, setShowAddYear] = useState(false);
  const [newYearInput, setNewYearInput] = useState('');
  const [yearError, setYearError] = useState<string | null>(null);

  // School management state
  const [showAddSchool, setShowAddSchool] = useState(false);
  const [newSchoolName, setNewSchoolName] = useState('');
  const [newSchoolColor, setNewSchoolColor] = useState(SCHOOL_COLOR_PALETTE[3].hex);
  const [editingSchoolId, setEditingSchoolId] = useState<string | null>(null);
  const [editSchoolName, setEditSchoolName] = useState('');
  const [editSchoolColor, setEditSchoolColor] = useState('');
  const [schoolError, setSchoolError] = useState<string | null>(null);

  // Backup import state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pendingImport, setPendingImport] = useState<AppData | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<'sample' | 'clear' | null>(null);

  const courseMap = useMemo(() => new Map(courses.map((c) => [c.id, c])), [courses]);

  const yearOptions = useMemo(() => {
    const set = new Set(availableAcademicYears);
    if (statYear) set.add(statYear);
    set.add(currentTerm.academicYear);
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [availableAcademicYears, statYear, currentTerm.academicYear]);

  const suggestedYears = useMemo(
    () => getSuggestedAcademicYears(yearOptions),
    [yearOptions]
  );

  const parsedYearPreview = useMemo(
    () => (newYearInput.trim() ? parseAcademicYearInput(newYearInput) : null),
    [newYearInput]
  );

  const yearUsageMap = useMemo(() => {
    const map = new Map<string, { courses: number; standaloneSessions: number }>();
    for (const c of courses) {
      const y = getCourseAcademicTerm(c).academicYear;
      const entry = map.get(y) ?? { courses: 0, standaloneSessions: 0 };
      entry.courses += 1;
      map.set(y, entry);
    }
    for (const s of sessions) {
      if (!s.courseId) {
        const y = getSessionAcademicTerm(s, courseMap).academicYear;
        const entry = map.get(y) ?? { courses: 0, standaloneSessions: 0 };
        entry.standaloneSessions += 1;
        map.set(y, entry);
      }
    }
    return map;
  }, [courses, sessions, courseMap]);

  // Calculate monthly or term stats per school split by Fixed vs Visiting
  const stats = useMemo(() => {
    const activeSessions = sessions.filter((s) => {
      if (s.status === 'off') return false;
      if (periodView === 'month') {
        return s.date.startsWith(statMonth);
      }
      const term = getSessionAcademicTerm(s, courseMap);
      if (term.academicYear !== statYear) return false;
      if (statSemester !== 'all' && term.semester !== statSemester) return false;
      return true;
    });

    const relevant =
      statMode === 'taught_only'
        ? activeSessions.filter((s) => isSessionTaught(s, todayISO))
        : activeSessions;

    const rows = schools.map((school) => {
      const scSessions = relevant.filter((s) => s.schoolId === school.id);
      const fixedPeriods = scSessions
        .filter((s) => s.scheduleType === 'fixed')
        .reduce((sum, s) => sum + s.periodCount, 0);
      const visitingPeriods = scSessions
        .filter((s) => s.scheduleType === 'visiting')
        .reduce((sum, s) => sum + s.periodCount, 0);
      return {
        school,
        fixedPeriods,
        visitingPeriods,
        totalPeriods: fixedPeriods + visitingPeriods,
        sessionCount: scSessions.length,
      };
    });

    const semesterRows =
      periodView === 'term' && statSemester === 'all'
        ? SEMESTER_OPTIONS.map((opt) => {
            const semSessions = relevant.filter(
              (s) => getSessionAcademicTerm(s, courseMap).semester === opt.id
            );
            const fixedPeriods = semSessions
              .filter((s) => s.scheduleType === 'fixed')
              .reduce((sum, s) => sum + s.periodCount, 0);
            const visitingPeriods = semSessions
              .filter((s) => s.scheduleType === 'visiting')
              .reduce((sum, s) => sum + s.periodCount, 0);
            return {
              semester: opt,
              fixedPeriods,
              visitingPeriods,
              totalPeriods: fixedPeriods + visitingPeriods,
              sessionCount: semSessions.length,
            };
          })
        : [];

    const grandFixed = rows.reduce((sum, r) => sum + r.fixedPeriods, 0);
    const grandVisiting = rows.reduce((sum, r) => sum + r.visitingPeriods, 0);
    const grandTotal = grandFixed + grandVisiting;
    const totalSessions = rows.reduce((sum, r) => sum + r.sessionCount, 0);

    return { rows, semesterRows, grandFixed, grandVisiting, grandTotal, totalSessions };
  }, [
    schools,
    sessions,
    courseMap,
    periodView,
    statMonth,
    statYear,
    statSemester,
    statMode,
    todayISO,
  ]);

  const schoolUsageCount = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of courses) {
      map.set(c.schoolId, (map.get(c.schoolId) ?? 0) + 1);
    }
    for (const s of sessions) {
      if (!s.courseId) {
        map.set(s.schoolId, (map.get(s.schoolId) ?? 0) + 1);
      }
    }
    return map;
  }, [courses, sessions]);

  const handleSaveNewYear = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseAcademicYearInput(newYearInput);
    if (!parsed) {
      setYearError('Vui lòng nhập năm bắt đầu gồm 4 chữ số (VD: 2027 → 2027-2028).');
      return;
    }
    if (yearOptions.includes(parsed)) {
      setYearError(`Năm học ${parsed} đã có trong danh sách.`);
      return;
    }
    onAddAcademicYear(parsed);
    setNewYearInput('');
    setYearError(null);
    setShowAddYear(false);
    onNotify(`Đã thêm năm học ${parsed}.`);
  };

  const handleQuickAddYear = (year: string) => {
    onAddAcademicYear(year);
    setNewYearInput('');
    setYearError(null);
    setShowAddYear(false);
    onNotify(`Đã thêm năm học ${year}.`);
  };

  const handleApplySyncId = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = sanitizeSyncId(syncIdInput);
    if (clean.length < 3) {
      setSyncIdError('Mã đồng bộ cần tối thiểu 3 ký tự (chữ, số hoặc dấu gạch ngang).');
      return;
    }
    setSyncIdError(null);
    setSyncIdInput(clean);
    onChangeSyncId(clean);
  };

  const handleCopySyncId = async () => {
    try {
      await navigator.clipboard.writeText(syncId);
      setCopiedSyncId(true);
      onNotify(`Đã sao chép mã "${syncId}".`);
      window.setTimeout(() => setCopiedSyncId(false), 1800);
    } catch {
      onNotify('Không thể sao chép tự động, vui lòng bôi đen mã để chép.');
    }
  };

  const handleSaveNewSchool = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newSchoolName.trim();
    if (!trimmed) {
      setSchoolError('Vui lòng nhập tên trường.');
      return;
    }
    onAddSchool(trimmed, newSchoolColor);
    setNewSchoolName('');
    setNewSchoolColor(SCHOOL_COLOR_PALETTE[(schools.length + 1) % SCHOOL_COLOR_PALETTE.length].hex);
    setShowAddSchool(false);
    setSchoolError(null);
    onNotify('Đã thêm trường dạy mới.');
  };

  const handleSaveEditSchool = (id: string) => {
    const trimmed = editSchoolName.trim();
    if (!trimmed) {
      setSchoolError('Tên trường không được để trống.');
      return;
    }
    onUpdateSchool(id, trimmed, editSchoolColor);
    setEditingSchoolId(null);
    setSchoolError(null);
    onNotify('Đã cập nhật thông tin trường.');
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    onFilePickerActiveChange?.(false);
    setImportError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const res = validateBackupData(parsed);
        if (res.valid) {
          setPendingImport(res.data);
        } else {
          setImportError(res.error);
          setPendingImport(null);
        }
      } catch {
        setImportError('Không thể đọc file JSON. Vui lòng kiểm tra lại file sao lưu.');
        setPendingImport(null);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="space-y-6 pb-8 lg:grid lg:grid-cols-12 lg:gap-6 lg:space-y-0">
      {/* Column 1: Teaching Hours Statistics */}
      <section className="space-y-3 lg:col-span-7">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Thống kê giờ giảng
          </h2>

          <div className="inline-grid grid-cols-2 rounded-xl bg-slate-200/70 dark:bg-slate-800/90 p-1">
            <button
              type="button"
              onClick={() => setPeriodView('month')}
              className={`min-h-[32px] rounded-lg px-3 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                periodView === 'month'
                  ? 'bg-white dark:bg-slate-950 text-blue-600 dark:text-blue-400 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Theo tháng
            </button>
            <button
              type="button"
              onClick={() => setPeriodView('term')}
              className={`min-h-[32px] rounded-lg px-3 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                periodView === 'term'
                  ? 'bg-white dark:bg-slate-950 text-blue-600 dark:text-blue-400 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Học kỳ / Năm
            </button>
          </div>
        </div>

        {/* Period Navigator */}
        {periodView === 'month' ? (
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setStatMonth(shiftMonthKey(statMonth, -1))}
              aria-label="Tháng trước"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="text-sm font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
              {formatMonthLabel(statMonth)}
            </span>
            <button
              type="button"
              onClick={() => setStatMonth(shiftMonthKey(statMonth, 1))}
              aria-label="Tháng sau"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            <select
              value={statYear}
              onChange={(e) => onStatYearChange(e.target.value)}
              aria-label="Chọn năm học thống kê"
              className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-xs font-semibold tabular-nums text-slate-800 dark:text-slate-100 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  Năm học {y}
                </option>
              ))}
            </select>
            <select
              value={statSemester}
              onChange={(e) => onStatSemesterChange(e.target.value as 'all' | SemesterType)}
              aria-label="Chọn học kỳ thống kê"
              className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              <option value="all">Cả năm học (Tất cả HK)</option>
              {SEMESTER_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-3 gap-2.5">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Tổng tiết</p>
            <p className="mt-1 text-xl font-bold text-blue-600 dark:text-blue-400 tabular-nums">
              {stats.grandTotal}
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Cố định</p>
            <p className="mt-1 text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {stats.grandFixed}
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Thỉnh giảng</p>
            <p className="mt-1 text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {stats.grandVisiting}
            </p>
          </div>
        </div>

        {/* Toggle: Whole Period vs Taught Only */}
        <div className="inline-grid grid-cols-2 rounded-xl bg-slate-200/70 dark:bg-slate-800/90 p-1">
          <button
            type="button"
            onClick={() => setStatMode('all_month')}
            className={`min-h-[34px] rounded-lg px-3 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              statMode === 'all_month'
                ? 'bg-white dark:bg-slate-950 text-blue-600 dark:text-blue-400 shadow-sm'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            {periodView === 'month'
              ? `Cả tháng (${stats.totalSessions} buổi)`
              : statSemester === 'all'
              ? `Cả năm (${stats.totalSessions} buổi)`
              : `Cả học kỳ (${stats.totalSessions} buổi)`}
          </button>
          <button
            type="button"
            onClick={() => setStatMode('taught_only')}
            className={`min-h-[34px] rounded-lg px-3 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              statMode === 'taught_only'
                ? 'bg-white dark:bg-slate-950 text-blue-600 dark:text-blue-400 shadow-sm'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            Đã dạy tính đến nay
          </button>
        </div>

        {/* Minimalist Breakdown Table by School */}
        <div className="overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900/60">
                <th className="py-2.5 pl-4 pr-2 font-medium">Trường dạy</th>
                <th className="py-2.5 px-2 text-right font-medium whitespace-nowrap">Cố định</th>
                <th className="py-2.5 px-2 text-right font-medium whitespace-nowrap">Thỉnh giảng</th>
                <th className="py-2.5 pl-2 pr-4 text-right font-medium whitespace-nowrap">Tổng</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
              {stats.rows.map((row) => (
                <tr key={row.school.id}>
                  <td className="py-3 pl-4 pr-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: row.school.color }}
                      />
                      <span className="font-medium text-slate-800 dark:text-slate-100 truncate">
                        {row.school.name}
                      </span>
                    </div>
                  </td>
                  <td className="py-3 px-2 text-right tabular-nums text-slate-600 dark:text-slate-300">
                    {row.fixedPeriods}
                  </td>
                  <td className="py-3 px-2 text-right tabular-nums text-slate-600 dark:text-slate-300">
                    {row.visitingPeriods}
                  </td>
                  <td className="py-3 pl-2 pr-4 text-right tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                    {row.totalPeriods}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-slate-200 dark:border-slate-700 bg-blue-50/50 dark:bg-blue-950/30 text-xs font-semibold">
                <td className="py-3 pl-4 pr-2 text-slate-900 dark:text-slate-100">
                  {periodView === 'month'
                    ? 'Tổng cộng tháng'
                    : statSemester === 'all'
                    ? `Tổng năm ${statYear}`
                    : `Tổng ${getSemesterLabel(statSemester)}`}
                </td>
                <td className="py-3 px-2 text-right tabular-nums text-slate-800 dark:text-slate-200">
                  {stats.grandFixed}
                </td>
                <td className="py-3 px-2 text-right tabular-nums text-slate-800 dark:text-slate-200">
                  {stats.grandVisiting}
                </td>
                <td className="py-3 pl-2 pr-4 text-right tabular-nums text-blue-700 dark:text-blue-400">
                  {stats.grandTotal}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Sub-table: Breakdown by Semester when viewing Full Academic Year */}
        {periodView === 'term' && statSemester === 'all' && (
          <div className="space-y-2 pt-1">
            <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              Chi tiết theo từng học kỳ ({statYear})
            </h3>
            <div className="overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900/60">
                    <th className="py-2.5 pl-4 pr-2 font-medium">Học kỳ</th>
                    <th className="py-2.5 px-2 text-right font-medium whitespace-nowrap">Cố định</th>
                    <th className="py-2.5 px-2 text-right font-medium whitespace-nowrap">Thỉnh giảng</th>
                    <th className="py-2.5 pl-2 pr-4 text-right font-medium whitespace-nowrap">Tổng</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                  {stats.semesterRows.map((row) => (
                    <tr
                      key={row.semester.id}
                      onClick={() => onStatSemesterChange(row.semester.id)}
                      className="cursor-pointer hover:bg-slate-50/90 dark:hover:bg-slate-800/50 transition-colors"
                    >
                      <td className="py-3 pl-4 pr-2 font-medium text-slate-800 dark:text-slate-100">
                        {row.semester.label}
                        <span className="ml-1.5 text-[11px] font-normal text-slate-400 dark:text-slate-500 tabular-nums">
                          ({row.sessionCount} buổi)
                        </span>
                      </td>
                      <td className="py-3 px-2 text-right tabular-nums text-slate-600 dark:text-slate-300">
                        {row.fixedPeriods}
                      </td>
                      <td className="py-3 px-2 text-right tabular-nums text-slate-600 dark:text-slate-300">
                        {row.visitingPeriods}
                      </td>
                      <td className="py-3 pl-2 pr-4 text-right tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                        {row.totalPeriods}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Column 2: School Management + Data Backup + PWA */}
      <div className="space-y-6 lg:col-span-5">
        {/* School Management */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Đơn vị giảng dạy
            </h2>
            <button
              type="button"
              onClick={() => {
                setSchoolError(null);
                setShowAddSchool((v) => !v);
              }}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-xl px-2.5 text-xs font-semibold text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Thêm trường
            </button>
          </div>

          {schoolError && (
            <p className="text-xs text-rose-600 dark:text-rose-400">{schoolError}</p>
          )}

          {showAddSchool && (
            <form
              onSubmit={handleSaveNewSchool}
              className="rounded-2xl border border-blue-200 dark:border-blue-900 bg-white dark:bg-slate-900 p-3.5 space-y-3"
            >
              <input
                type="text"
                placeholder="Tên trường mới..."
                value={newSchoolName}
                onChange={(e) => setNewSchoolName(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
              <div className="flex flex-wrap gap-2">
                {SCHOOL_COLOR_PALETTE.map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    aria-label={c.name}
                    onClick={() => setNewSchoolColor(c.hex)}
                    className={`flex h-8 w-8 items-center justify-center rounded-full transition-transform cursor-pointer ${
                      newSchoolColor === c.hex
                        ? 'ring-2 ring-offset-2 ring-blue-500 dark:ring-offset-slate-900 scale-105'
                        : 'hover:scale-105'
                    }`}
                    style={{ backgroundColor: c.hex }}
                  >
                    {newSchoolColor === c.hex && <Check className="h-4 w-4 text-white" />}
                  </button>
                ))}
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddSchool(false)}
                  className="min-h-[38px] rounded-xl px-3 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="min-h-[38px] rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
                >
                  Lưu trường
                </button>
              </div>
            </form>
          )}

          <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            {schools.map((sc) => {
              const usedCount = schoolUsageCount.get(sc.id) ?? 0;
              const isEditing = editingSchoolId === sc.id;

              return (
                <div key={sc.id} className="p-3.5">
                  {isEditing ? (
                    <div className="space-y-2.5">
                      <input
                        type="text"
                        value={editSchoolName}
                        onChange={(e) => setEditSchoolName(e.target.value)}
                        className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
                      />
                      <div className="flex flex-wrap gap-2">
                        {SCHOOL_COLOR_PALETTE.map((c) => (
                          <button
                            key={c.hex}
                            type="button"
                            aria-label={c.name}
                            onClick={() => setEditSchoolColor(c.hex)}
                            className={`flex h-7 w-7 items-center justify-center rounded-full cursor-pointer ${
                              editSchoolColor === c.hex
                                ? 'ring-2 ring-offset-2 ring-blue-500 dark:ring-offset-slate-900'
                                : ''
                            }`}
                            style={{ backgroundColor: c.hex }}
                          >
                            {editSchoolColor === c.hex && <Check className="h-3.5 w-3.5 text-white" />}
                          </button>
                        ))}
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSchoolId(null);
                            setSchoolError(null);
                          }}
                          className="min-h-[34px] rounded-lg px-2.5 text-xs font-medium text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          Hủy
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSaveEditSchool(sc.id)}
                          className="min-h-[34px] rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
                        >
                          Cập nhật
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="h-3 w-3 rounded-full shrink-0"
                          style={{ backgroundColor: sc.color }}
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                            {sc.name}
                          </p>
                          <p className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                            {usedCount > 0 ? `${usedCount} môn / buổi` : 'Chưa có dữ liệu'}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setSchoolError(null);
                            setEditingSchoolId(sc.id);
                            setEditSchoolName(sc.name);
                            setEditSchoolColor(sc.color);
                          }}
                          aria-label={`Sửa ${sc.name}`}
                          className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white cursor-pointer"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          disabled={usedCount > 0 || schools.length <= 1}
                          onClick={() => {
                            onDeleteSchool(sc.id);
                            onNotify('Đã xóa trường dạy.');
                          }}
                          aria-label={`Xóa ${sc.name}`}
                          title={
                            usedCount > 0
                              ? 'Không thể xóa trường đang có dữ liệu'
                              : schools.length <= 1
                              ? 'Cần giữ ít nhất 1 trường'
                              : 'Xóa trường'
                          }
                          className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30 disabled:cursor-not-allowed dark:text-slate-400 dark:hover:bg-rose-950/40 dark:hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Academic Year Management */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Quản lý năm học
            </h2>
            <button
              type="button"
              onClick={() => {
                setYearError(null);
                setShowAddYear((v) => !v);
              }}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-xl px-2.5 text-xs font-semibold text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Thêm năm học
            </button>
          </div>

          {yearError && (
            <p className="text-xs text-rose-600 dark:text-rose-400">{yearError}</p>
          )}

          {showAddYear && (
            <form
              onSubmit={handleSaveNewYear}
              className="rounded-2xl border border-blue-200 dark:border-blue-900 bg-white dark:bg-slate-900 p-3.5 space-y-3"
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    Nhập năm bắt đầu
                  </span>
                  {parsedYearPreview && (
                    <span className="text-xs font-semibold tabular-nums text-blue-600 dark:text-blue-400">
                      Định dạng: {parsedYearPreview}
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="VD: 2027 (tự thành 2027-2028)"
                  value={newYearInput}
                  onChange={(e) => {
                    setNewYearInput(e.target.value);
                    if (yearError) setYearError(null);
                  }}
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm tabular-nums text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
              </div>

              {suggestedYears.length > 0 && (
                <div className="space-y-1.5">
                  <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Chọn nhanh năm học:
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {suggestedYears.map((y) => (
                      <button
                        key={y}
                        type="button"
                        onClick={() => handleQuickAddYear(y)}
                        className="min-h-[32px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 px-2.5 text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-200 hover:border-blue-400 hover:text-blue-600 dark:hover:border-blue-500 dark:hover:text-blue-400 transition-colors cursor-pointer"
                      >
                        + {y}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddYear(false);
                    setYearError(null);
                  }}
                  className="min-h-[38px] rounded-xl px-3 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="min-h-[38px] rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
                >
                  {parsedYearPreview ? `Lưu ${parsedYearPreview}` : 'Lưu năm học'}
                </button>
              </div>
            </form>
          )}

          <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            {yearOptions.map((y) => {
              const isCurrent = y === currentTerm.academicYear;
              const usage = yearUsageMap.get(y);
              const totalUsage = (usage?.courses ?? 0) + (usage?.standaloneSessions ?? 0);
              const deleteCheck = validateDeleteAcademicYear(courses, sessions, y);
              const canDelete = !isCurrent && deleteCheck.canDelete && yearOptions.length > 1;

              const usageText = totalUsage > 0
                ? [
                    usage?.courses ? `${usage.courses} lớp học` : '',
                    usage?.standaloneSessions ? `${usage.standaloneSessions} buổi lẻ` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : 'Chưa có dữ liệu';

              return (
                <div key={y} className="flex items-center justify-between gap-2 p-3.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        Năm học {y}
                      </span>
                      {isCurrent && (
                        <span className="text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                          · Hiện tại ({getSemesterLabel(currentTerm.semester)})
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                      {usageText}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-disabled={!canDelete}
                    onClick={() => {
                      if (!deleteCheck.canDelete) {
                        onNotify(
                          deleteCheck.errorMessage ??
                            `Không thể xóa năm học ${y} vì đang có dữ liệu giảng dạy.`
                        );
                        return;
                      }
                      if (isCurrent) {
                        onNotify('Không thể xóa năm học hiện tại của hệ thống.');
                        return;
                      }
                      if (yearOptions.length <= 1) {
                        onNotify('Cần giữ lại ít nhất 1 năm học.');
                        return;
                      }
                      const ok = onDeleteAcademicYear(y);
                      if (ok !== false) {
                        onNotify(`Đã xóa năm học ${y}.`);
                      }
                    }}
                    aria-label={`Xóa năm học ${y}`}
                    title={
                      !deleteCheck.canDelete
                        ? deleteCheck.errorMessage ??
                          'Không thể xóa năm học đang có lớp học hoặc buổi dạy'
                        : isCurrent
                        ? 'Không thể xóa năm học hiện tại của hệ thống'
                        : 'Xóa năm học'
                    }
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors ${
                      canDelete
                        ? 'text-slate-500 hover:bg-rose-50 hover:text-rose-600 dark:text-slate-400 dark:hover:bg-rose-950/40 dark:hover:text-rose-400 cursor-pointer'
                        : 'text-slate-300 dark:text-slate-600 opacity-35 cursor-not-allowed'
                    }`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        {/* Cloud Sync (Sync ID) */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Đồng bộ Cloud (Sync ID)
            </h2>
            {syncId !== DEFAULT_SYNC_ID && (
              <button
                type="button"
                onClick={() => {
                  setSyncIdInput(DEFAULT_SYNC_ID);
                  setSyncIdError(null);
                  onChangeSyncId(DEFAULT_SYNC_ID);
                }}
                className="text-xs font-medium text-blue-600 hover:text-blue-700 dark:text-blue-400 cursor-pointer"
              >
                Về mặc định
              </button>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {firebaseConfigured
                ? 'Nhập cùng một Mã đồng bộ cá nhân trên điện thoại và máy tính để tự động đồng bộ lịch dạy theo thời gian thực qua Firebase Firestore.'
                : 'Ứng dụng hiện lưu cục bộ bằng localStorage. Để bật đồng bộ Cloud giữa các thiết bị, hãy cấu hình các biến môi trường VITE_FIREBASE_* trên Vercel hoặc máy chủ.'}
            </p>

            <form onSubmit={handleApplySyncId} className="space-y-2.5">
              <div className="flex items-center gap-2">
                <div className="relative min-w-0 flex-1">
                  <Cloud className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
                  <input
                    type="text"
                    value={syncIdInput}
                    onChange={(e) => {
                      setSyncIdInput(e.target.value);
                      if (syncIdError) setSyncIdError(null);
                    }}
                    placeholder={DEFAULT_SYNC_ID}
                    aria-label="Mã đồng bộ cá nhân"
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 text-sm font-mono font-medium text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleCopySyncId}
                  aria-label="Sao chép mã đồng bộ"
                  title="Sao chép mã đồng bộ"
                  className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {copiedSyncId ? (
                    <Check className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                </button>
              </div>

              {sanitizeSyncId(syncIdInput) !== syncId && (
                <button
                  type="submit"
                  className="inline-flex min-h-[40px] w-full items-center justify-center rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 transition-colors cursor-pointer"
                >
                  Lưu &amp; kết nối mã đồng bộ mới
                </button>
              )}
            </form>

            {syncIdError && (
              <p className="text-xs text-rose-600 dark:text-rose-400">{syncIdError}</p>
            )}

            {syncError && (
              <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 p-3 text-xs text-amber-800 dark:text-amber-200 leading-relaxed">
                {syncError}
              </div>
            )}
          </div>
        </section>

        {/* Security & App Lock */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Bảo mật &amp; Khóa ứng dụng
            </h2>
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {appLock?.enabled
                ? `Đang bật · ${getAppLockModeLabel(appLock.mode)}`
                : appLock
                ? 'Đang tắt'
                : 'Chưa thiết lập'}
            </span>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3.5">
            {/* Toggle: Enable / Disable App Lock */}
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  Khóa ứng dụng khi mở
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  {appLock
                    ? `Bảo vệ bằng ${getAppLockModeLabel(appLock.mode)} (mã hóa SHA-256)`
                    : 'Bật để yêu cầu mã PIN 4–6 số hoặc mật khẩu trước khi vào lịch dạy'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(appLock?.enabled)}
                aria-label="Bật hoặc tắt khóa ứng dụng"
                onClick={() => onToggleAppLockEnabled(!appLock?.enabled)}
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                  appLock?.enabled
                    ? 'bg-blue-600'
                    : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                    appLock?.enabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {/* Toggle: Auto-lock on leave / reload */}
            <div className="border-t border-slate-100 dark:border-slate-800 pt-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-800 dark:text-slate-200">
                  Tự động khóa khi rời app / tải lại trang
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  Tự khóa lại ngay khi chuyển sang ứng dụng khác hoặc tải lại trình duyệt
                </p>
              </div>
              <button
                type="button"
                role="switch"
                disabled={!appLock}
                aria-checked={appLock ? appLock.autoLockOnLeave : true}
                aria-label="Tự động khóa lại khi rời ứng dụng hoặc tải lại trang"
                onClick={() => {
                  if (!appLock) return;
                  onToggleAutoLockOnLeave(!appLock.autoLockOnLeave);
                }}
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                  (appLock ? appLock.autoLockOnLeave : true)
                    ? 'bg-blue-600'
                    : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                    (appLock ? appLock.autoLockOnLeave : true) ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {/* Primary setup / change PIN button */}
            <div className="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-2">
              <button
                type="button"
                onClick={() => onOpenPinSetup(appLock ? 'change' : 'setup')}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-blue-200 dark:border-blue-900/70 bg-blue-50/70 dark:bg-blue-950/30 px-4 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100/70 dark:hover:bg-blue-950/50 transition-colors cursor-pointer"
              >
                <ShieldCheck className="h-4 w-4 shrink-0" />
                {appLock ? 'Thiết lập / Đổi mã PIN' : 'Thiết lập mã PIN / Mật khẩu'}
              </button>

              {appLock && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                  <button
                    type="button"
                    onClick={onRegenerateRecoveryCode}
                    className="inline-flex min-h-[36px] items-center gap-1.5 text-slate-600 hover:text-blue-600 dark:text-slate-300 dark:hover:text-blue-400 cursor-pointer"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    Tạo lại mã khôi phục
                  </button>

                  {appLock.enabled && (
                    <button
                      type="button"
                      onClick={onLockNow}
                      className="inline-flex min-h-[36px] items-center gap-1.5 font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400 cursor-pointer"
                    >
                      <Lock className="h-3.5 w-3.5" />
                      Khóa ngay
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Data Backup & Restore */}
        <section className="space-y-3">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Sao lưu &amp; Dữ liệu dự phòng
          </h2>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Dữ liệu được lưu trực tiếp trên thiết bị ({courses.length} môn học ·{' '}
              {sessions.length} buổi dạy). Nên xuất file sao lưu định kỳ.
            </p>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  downloadBackupJSON(data);
                  onNotify('Đã xuất file sao lưu JSON.');
                }}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 transition-colors cursor-pointer"
              >
                <Download className="h-4 w-4 shrink-0" />
                Xuất JSON
              </button>
              <button
                type="button"
                onClick={() => {
                  onFilePickerActiveChange?.(true);
                  fileInputRef.current?.click();
                }}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Upload className="h-4 w-4 shrink-0" />
                Nhập JSON
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleFileChange}
                className="hidden"
              />
            </div>

            {importError && (
              <p className="text-xs text-rose-600 dark:text-rose-400">{importError}</p>
            )}

            {pendingImport && (
              <div className="rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/30 p-3 space-y-2">
                <p className="text-xs text-blue-900 dark:text-blue-200">
                  Sẵn sàng nhập <strong>{pendingImport.schools.length}</strong> trường,{' '}
                  <strong>{pendingImport.courses.length}</strong> môn và{' '}
                  <strong>{pendingImport.sessions.length}</strong> buổi dạy. Dữ liệu hiện tại sẽ được thay thế.
                </p>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setPendingImport(null)}
                    className="min-h-[34px] rounded-lg px-2.5 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onImportData(pendingImport);
                      setPendingImport(null);
                      onNotify('Đã khôi phục dữ liệu từ file sao lưu.');
                    }}
                    className="min-h-[34px] rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
                  >
                    Xác nhận nhập
                  </button>
                </div>
              </div>
            )}

            <div className="border-t border-slate-100 dark:border-slate-800 pt-3 flex items-center justify-between gap-2 text-xs">
              <button
                type="button"
                onClick={() => setConfirmAction('sample')}
                className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Nạp dữ liệu mẫu
              </button>
              <button
                type="button"
                onClick={() => setConfirmAction('clear')}
                className="text-rose-600 hover:text-rose-700 dark:text-rose-400 cursor-pointer"
              >
                Xóa trắng lịch
              </button>
            </div>

            {confirmAction && (
              <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 p-3 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-amber-900 dark:text-amber-200">
                  {confirmAction === 'sample'
                    ? 'Thay thế dữ liệu hiện tại bằng 3 môn học mẫu?'
                    : 'Xóa toàn bộ môn học và buổi dạy (giữ lại danh sách trường)?'}
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmAction(null)}
                    className="min-h-[34px] rounded-lg px-2.5 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (confirmAction === 'sample') {
                        onLoadSampleData();
                        onNotify('Đã nạp dữ liệu mẫu.');
                      } else {
                        onClearAllData();
                        onNotify('Đã xóa trắng môn học và lịch dạy.');
                      }
                      setConfirmAction(null);
                    }}
                    className="min-h-[34px] rounded-lg bg-amber-600 px-3 text-xs font-semibold text-white hover:bg-amber-700 cursor-pointer"
                  >
                    Xác nhận
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Install PWA Section */}
        <section className="space-y-2.5">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Thêm vào màn hình chính
          </h2>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <PWAInstallButton />
          </div>
        </section>
      </div>
    </div>
  );
};
