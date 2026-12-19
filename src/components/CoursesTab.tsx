import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookPlus,
  CalendarClock,
  CalendarPlus,
  ChevronRight,
  Copy,
  Pencil,
  Plus,
  Search,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { useHistoryLayer } from '../hooks/useHistoryNavigation';
import type { Course, ScheduleType, School, SemesterType, Subject, TeachingSession } from '../types/schedule';
import {
  formatTermShort,
  getCourseAcademicTerm,
  getSemesterLabel,
  SEMESTER_OPTIONS,
} from '../utils/academic';
import { formatFullDate } from '../utils/date';
import { formatPeriodLabel, getDayLabel, SHIFT_MAP } from '../utils/periods';
import { getCourseProgress } from '../utils/scheduleEngine';
import { normalizeSearchText } from '../utils/string';
import { SessionTable, type SessionTableDayGroup } from './SessionTable';

interface CoursesTabProps {
  schools: School[];
  courses: Course[];
  sessions: TeachingSession[];
  availableAcademicYears: string[];
  yearFilter: string;
  onYearFilterChange: (year: string) => void;
  semesterFilter: 'all' | SemesterType;
  onSemesterFilterChange: (semester: 'all' | SemesterType) => void;
  selectedCourseId: string | null;
  onSelectCourseId: (id: string | null) => void;
  onSelectSession: (session: TeachingSession) => void;
  onToggleSessionStatus: (session: TeachingSession) => void;
  onScheduleMakeup?: (session: TeachingSession) => void;
  onOpenCreateCourse: () => void;
  onOpenCreateStandalone: () => void;
  onOpenCreateSubject: () => void;
  onOpenEditCourse: (course: Course) => void;
  onOpenDuplicateCourse: (course: Course) => void;
  onOpenRescheduleCourse: (course: Course) => void;
  onDeleteCourse: (courseId: string) => void;
  onOpenSettings: () => void;
  readOnly?: boolean;
  subjects?: Subject[];
  externalSearchQuery?: string;
  onExternalSearchChange?: (q: string) => void;
  onSearchFocusChange?: (focused: boolean) => void;
  isActive?: boolean;
  onFabOpenChange?: (open: boolean) => void;
  subjectsCount?: number;
}

export const CoursesTab: React.FC<CoursesTabProps> = ({
  schools,
  courses,
  sessions,
  availableAcademicYears,
  yearFilter,
  onYearFilterChange,
  semesterFilter,
  onSemesterFilterChange,
  selectedCourseId,
  onSelectCourseId,
  onSelectSession,
  onToggleSessionStatus,
  onScheduleMakeup,
  onOpenCreateCourse,
  onOpenCreateStandalone,
  onOpenCreateSubject,
  onOpenEditCourse,
  onOpenDuplicateCourse,
  onOpenRescheduleCourse,
  onDeleteCourse,
  onOpenSettings,
  readOnly = false,
  subjects = [],
  externalSearchQuery,
  onExternalSearchChange,
  onSearchFocusChange,
  isActive = true,
  onFabOpenChange,
  subjectsCount = 0,
}) => {
  const [schoolFilter, setSchoolFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | ScheduleType>('all');
  const [internalSearchQuery, setInternalSearchQuery] = useState<string>('');
  const searchQuery = externalSearchQuery !== undefined ? externalSearchQuery : internalSearchQuery;
  const setSearchQuery = onExternalSearchChange !== undefined ? onExternalSearchChange : setInternalSearchQuery;
  const [confirmDeleteCourseId, setConfirmDeleteCourseId] = useState<string | null>(null);
  const [fabOpen, setFabOpen] = useState(false);
  const addMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isActive && fabOpen) {
      setFabOpen(false);
    }
  }, [isActive, fabOpen]);

  useEffect(() => {
    onFabOpenChange?.(isActive && fabOpen);
  }, [isActive, fabOpen, onFabOpenChange]);

  useEffect(() => {
    if (!fabOpen) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (addMenuRef.current && !addMenuRef.current.contains(target)) {
        setFabOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFabOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [fabOpen]);

  useHistoryLayer(
    isActive && !readOnly && Boolean(selectedCourseId) && confirmDeleteCourseId !== null,
    () => setConfirmDeleteCourseId(null),
    { priority: 10 }
  );
  useHistoryLayer(
    isActive && !readOnly && !selectedCourseId && fabOpen,
    () => setFabOpen(false),
    { priority: 5 }
  );

  const schoolMap = useMemo(() => new Map(schools.map((s) => [s.id, s])), [schools]);
  const schoolOrderMap = useMemo(
    () => new Map(schools.map((s, idx) => [s.id, idx])),
    [schools]
  );
  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const courseMap = useMemo(() => new Map(courses.map((c) => [c.id, c])), [courses]);

  const effectiveSchoolFilter =
    schoolFilter !== 'all' && schoolMap.has(schoolFilter) ? schoolFilter : 'all';

  const yearOptions = useMemo(() => {
    const set = new Set(availableAcademicYears);
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [availableAcademicYears]);

  const effectiveYearFilter =
    yearFilter !== 'all' && yearOptions.includes(yearFilter) ? yearFilter : 'all';

  const filteredCourses = useMemo(() => {
    const qNorm = normalizeSearchText(searchQuery);
    const isDaNangCollege = (schoolName?: string) => {
      const normalized = (schoolName ?? '')
        .trim()
        .replace(/\s+/g, ' ')
        .toLowerCase()
        .replace(/^trường\s+/i, '');
      return normalized === 'cao đẳng đà nẵng' || normalized.includes('cao đẳng đà nẵng');
    };

    return courses
      .filter((c) => {
        const term = getCourseAcademicTerm(c);
        if (effectiveYearFilter !== 'all' && term.academicYear !== effectiveYearFilter) return false;
        if (semesterFilter !== 'all' && term.semester !== semesterFilter) return false;
        if (effectiveSchoolFilter !== 'all' && c.schoolId !== effectiveSchoolFilter) return false;
        if (typeFilter !== 'all' && c.scheduleType !== typeFilter) return false;
        if (qNorm) {
          const linkedSubject = c.subjectId ? subjectMap.get(c.subjectId) : undefined;
          const school = schoolMap.get(c.schoolId);
          const hasMatch = [
            c.name,
            c.classCode,
            c.className,
            linkedSubject?.name,
            linkedSubject?.code,
            school?.name,
          ].some((field) => normalizeSearchText(field).includes(qNorm));
          if (!hasMatch) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.schoolId !== b.schoolId) {
          const schoolA = schoolMap.get(a.schoolId);
          const schoolB = schoolMap.get(b.schoolId);
          const aIsDN = isDaNangCollege(schoolA?.name);
          const bIsDN = isDaNangCollege(schoolB?.name);
          if (aIsDN !== bIsDN) return aIsDN ? -1 : 1;

          const orderA = schoolOrderMap.get(a.schoolId) ?? Number.MAX_SAFE_INTEGER;
          const orderB = schoolOrderMap.get(b.schoolId) ?? Number.MAX_SAFE_INTEGER;
          if (orderA !== orderB) return orderA - orderB;

          const nameCmp = (schoolA?.name ?? '').localeCompare(schoolB?.name ?? '', 'vi');
          if (nameCmp !== 0) return nameCmp;
        }

        const dateCmp = (a.startDate || '').localeCompare(b.startDate || '');
        if (dateCmp !== 0) return dateCmp;

        return a.classCode.localeCompare(b.classCode, 'vi');
      });
  }, [
    courses,
    effectiveYearFilter,
    semesterFilter,
    effectiveSchoolFilter,
    typeFilter,
    searchQuery,
    schoolMap,
    schoolOrderMap,
    subjectMap,
  ]);

  const selectedCourse = selectedCourseId
    ? courses.find((c) => c.id === selectedCourseId) ?? null
    : null;

  if (selectedCourse) {
    const school = schoolMap.get(selectedCourse.schoolId);
    const progress = getCourseProgress(selectedCourse, sessions);
    const typeLabel = selectedCourse.scheduleType === 'fixed' ? 'Cố định' : 'Thỉnh giảng';

    return (
      <div className="h-full overflow-y-auto overscroll-y-contain no-scrollbar touch-pan-y pt-2.5 pb-[calc(max(env(safe-area-inset-bottom,0px),10px)_+_76px)] space-y-4 animate-fade-in">
        {/* Back header & quick action bar */}
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              setConfirmDeleteCourseId(null);
              onSelectCourseId(null);
            }}
            className="inline-flex min-h-[40px] items-center gap-1.5 -ml-1.5 px-2 text-sm font-medium text-slate-600 hover:text-slate-900 dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5] cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="h-4 w-4 shrink-0" />
            Danh sách lớp học
          </button>

          {!readOnly && (
            <button
              type="button"
              onClick={() => onOpenDuplicateCourse(selectedCourse)}
              className="glass-panel inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border border-white/75 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 px-3 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:bg-white/95 dark:hover:bg-[#3A3A3C]/85 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Copy className="h-3.5 w-3.5 shrink-0" />
              Nhân bản lớp
            </button>
          )}
        </div>

        {/* Course Summary Card */}
        <div className="glass-panel relative rounded-2xl border border-white/75 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 p-4 pl-5 space-y-3.5">
          <span
            aria-hidden="true"
            className="absolute left-2.5 top-4 bottom-4 w-[3px] rounded-full"
            style={{ backgroundColor: school?.color ?? '#2563EB' }}
          />
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="font-semibold text-slate-900 dark:text-[#F4F4F5]">
                  {selectedCourse.classCode}
                </span>
                <span className="text-slate-300 dark:text-[#3F3F42]" aria-hidden="true">·</span>
                <span className="font-medium" style={{ color: school?.color ?? '#2563EB' }}>
                  {school?.name ?? 'Chưa phân trường'}
                </span>
                <span className="text-slate-300 dark:text-[#3F3F42]" aria-hidden="true">·</span>
                <span className="text-slate-500 dark:text-[#A1A1AA]">{typeLabel}</span>
              </div>
              <h2 className="mt-1 text-lg font-semibold text-slate-900 dark:text-[#F4F4F5] leading-snug">
                {selectedCourse.name}
              </h2>
            </div>

            {!readOnly && (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => onOpenEditCourse(selectedCourse)}
                  aria-label="Sửa thông tin lớp học"
                  className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-[#A1A1AA] dark:hover:bg-[#3A3A3C] dark:hover:text-[#F4F4F5] cursor-pointer"
                >
                  <Pencil className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteCourseId(selectedCourse.id)}
                  aria-label="Xóa lớp học"
                  className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-rose-50 hover:text-rose-600 dark:text-[#A1A1AA] dark:hover:bg-rose-950/40 dark:hover:text-rose-400 cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>

          {!readOnly && confirmDeleteCourseId === selectedCourse.id && (
            <div className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/30 p-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-rose-700 dark:text-rose-300">
                Xóa lớp học và toàn bộ buổi dạy của lớp này?
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDeleteCourseId(null)}
                  className="min-h-[34px] rounded-lg px-2.5 text-xs font-medium text-slate-600 dark:text-[#A1A1AA] hover:bg-white/60 dark:hover:bg-[#3A3A3C] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onDeleteCourse(selectedCourse.id);
                    setConfirmDeleteCourseId(null);
                    onSelectCourseId(null);
                  }}
                  className="min-h-[34px] rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer"
                >
                  Xóa lớp
                </button>
              </div>
            </div>
          )}

          {/* Progress Bar */}
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between text-xs tabular-nums">
              <span className="font-medium text-slate-700 dark:text-[#F4F4F5]">
                Tiến độ: {progress.taughtPeriods}/{selectedCourse.totalPeriods} tiết ({progress.percent}%)
              </span>
              <span className="text-slate-500 dark:text-[#A1A1AA]">
                Còn {progress.remainingPeriods} tiết
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-[#3A3A3C]">
              <div
                className="h-full rounded-full bg-blue-600 transition-all duration-300"
                style={{ width: `${progress.percent}%` }}
              />
            </div>
          </div>

          {/* Dates & Weekly Pattern */}
          <div className="text-xs text-slate-500 dark:text-[#A1A1AA] space-y-1 pt-0.5 tabular-nums">
            <p>
              Năm học:{' '}
              <span className="font-medium text-slate-700 dark:text-[#F4F4F5]">
                {getCourseAcademicTerm(selectedCourse).academicYear}
              </span>
              <span className="mx-2" aria-hidden="true">·</span>
              <span className="font-medium text-slate-700 dark:text-[#F4F4F5]">
                {getSemesterLabel(getCourseAcademicTerm(selectedCourse).semester)}
              </span>
            </p>
            <p>
              Bắt đầu: <span className="font-medium text-slate-700 dark:text-[#F4F4F5]">{formatFullDate(selectedCourse.startDate)}</span>
              <span className="mx-2" aria-hidden="true">·</span>
              Dự kiến kết thúc: <span className="font-medium text-slate-700 dark:text-[#F4F4F5]">{formatFullDate(progress.endDate)}</span>
            </p>
            {selectedCourse.weeklySlots.length > 0 && (
              <p>
                Lịch tuần:{' '}
                <span className="text-slate-700 dark:text-[#F4F4F5]">
                  {selectedCourse.weeklySlots
                    .map((sl) => {
                      const fmt = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
                      const range =
                        sl.startDate && sl.endDate
                          ? ` · ${fmt(sl.startDate)}–${fmt(sl.endDate)}`
                          : sl.startDate
                          ? ` · từ ${fmt(sl.startDate)}`
                          : sl.endDate
                          ? ` · đến ${fmt(sl.endDate)}`
                          : '';
                      return `${getDayLabel(sl.dayOfWeek, true)} (${SHIFT_MAP[sl.shift].shortLabel} ${formatPeriodLabel(sl.startPeriod, sl.endPeriod).replace('Tiết ', 'T')}${sl.room ? ` · ${sl.room}` : ''}${range})`;
                    })
                    .join(', ')}
                </span>
              </p>
            )}
          </div>

          {/* Reschedule / Accelerate CTA */}
          {!readOnly && (
            <button
              type="button"
              onClick={() => onOpenRescheduleCourse(selectedCourse)}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-blue-50 text-blue-700 hover:bg-blue-100 dark:bg-blue-500/15 dark:text-blue-300 dark:hover:bg-blue-500/25 px-4 text-xs font-semibold transition-colors cursor-pointer"
            >
              <CalendarClock className="h-4 w-4" />
              Điều chỉnh lịch từ ngày...
            </button>
          )}
        </div>

        {/* Full Session List */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-[#F4F4F5]">
              Danh sách các buổi ({progress.activeCount} buổi học)
            </h3>
            <span className="text-[11px] text-slate-400 dark:text-[#A1A1AA]">
              {readOnly
                ? 'Chạm hàng để xem chi tiết'
                : 'Chạm tình trạng để đánh dấu · chạm hàng để sửa'}
            </span>
          </div>

          {progress.sessions.length > 0 ? (
            (() => {
              const groupsMap = new Map<string, TeachingSession[]>();
              for (const ses of progress.sessions) {
                const list = groupsMap.get(ses.date) ?? [];
                list.push(ses);
                groupsMap.set(ses.date, list);
              }
              const groups: SessionTableDayGroup[] = Array.from(groupsMap.entries()).map(
                ([date, list]) => ({ date, sessions: list })
              );
              return (
                <SessionTable
                  groups={groups}
                  schoolMap={schoolMap}
                  courseMap={courseMap}
                  showCourseInfo={false}
                  showStatusColumn
                  onSelectSession={onSelectSession}
                  onToggleSessionStatus={onToggleSessionStatus}
                  onScheduleMakeup={onScheduleMakeup}
                  readOnly={readOnly}
                />
              );
            })()
          ) : (
            <p className="py-6 text-center text-xs text-slate-400">
              {readOnly
                ? 'Lớp học này hiện chưa có buổi dạy nào.'
                : 'Chưa có buổi dạy nào. Hãy dùng “Điều chỉnh lịch từ ngày...” để rải lịch.'}
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Pinned Top Filter & Table Header Cluster (Opaque background so scrolling rows never bleed through) */}
      <div
        className={`shrink-0 relative z-20 bg-slate-50 dark:bg-[#1C1C1E] pt-2.5 ${
          filteredCourses.length === 0
            ? 'pb-2.5 border-b border-slate-200/80 dark:border-white/10'
            : ''
        }`}
      >
        <div className="space-y-2.5 pb-2.5">
          {/* Academic Year & Semester Filters */}
          <div className="grid grid-cols-2 gap-2.5">
            <select
              value={effectiveYearFilter}
              disabled={yearOptions.length === 0}
              onChange={(e) => onYearFilterChange(e.target.value)}
              aria-label="Lọc theo năm học"
              className="w-full min-h-[40px] rounded-xl border border-slate-200/85 dark:border-white/12 bg-white dark:bg-[#2C2C2E] px-3 text-xs font-semibold tabular-nums text-slate-800 dark:text-[#F4F4F5] shadow-xs focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60"
            >
              <option value="all">
                {yearOptions.length === 0 ? 'Chưa có năm học' : 'Tất cả năm học'}
              </option>
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  Năm học {y}
                </option>
              ))}
            </select>

            <select
              value={semesterFilter}
              onChange={(e) => onSemesterFilterChange(e.target.value as 'all' | SemesterType)}
              aria-label="Lọc theo học kỳ"
              className="w-full min-h-[40px] rounded-xl border border-slate-200/85 dark:border-white/12 bg-white dark:bg-[#2C2C2E] px-3 text-xs font-semibold text-slate-800 dark:text-[#F4F4F5] shadow-xs focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              <option value="all">Tất cả học kỳ</option>
              {SEMESTER_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Compact Pinned Search Bar */}
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-slate-400 dark:text-[#A1A1AA]" />
            <input
              type="search"
              value={searchQuery}
              onFocus={() => onSearchFocusChange?.(true)}
              onBlur={() => onSearchFocusChange?.(false)}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm tên môn, mã môn, tên lớp hoặc trường..."
              aria-label="Tìm tên môn, mã môn, tên lớp hoặc trường"
              className="h-9 w-full rounded-xl border border-slate-200/85 dark:border-white/12 bg-white dark:bg-[#2C2C2E] pl-8.5 pr-8.5 text-xs font-medium text-slate-900 dark:text-[#F4F4F5] placeholder:text-slate-400 dark:placeholder:text-[#A1A1AA] shadow-xs focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Xóa bộ lọc tìm kiếm"
                className="absolute right-1.5 flex h-6 w-6 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-[#3A3A3C] dark:hover:text-[#F4F4F5] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {schools.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              <button
                type="button"
                onClick={() => setSchoolFilter('all')}
                className={`min-h-[36px] shrink-0 rounded-xl px-3 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  effectiveSchoolFilter === 'all'
                    ? 'bg-blue-600 text-white shadow-xs shadow-blue-600/25'
                    : 'bg-white dark:bg-[#2C2C2E] border border-slate-200/85 dark:border-white/12 text-slate-600 dark:text-[#A1A1AA] hover:bg-slate-100 dark:hover:bg-[#3A3A3C]'
                }`}
              >
                Tất cả trường
              </button>
              {schools.map((sc) => {
                const isActive = effectiveSchoolFilter === sc.id;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => setSchoolFilter(sc.id)}
                    className={`min-h-[36px] shrink-0 rounded-xl px-3 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer flex items-center ${
                      isActive
                        ? 'bg-[#2563EB] text-white shadow-xs shadow-blue-600/25'
                        : 'bg-white dark:bg-[#2C2C2E] border border-slate-200/85 dark:border-white/12 hover:bg-slate-100 dark:hover:bg-[#3A3A3C]'
                    }`}
                    style={isActive ? undefined : { color: sc.color }}
                  >
                    {sc.name.replace('Trường ', '')}
                  </button>
                );
              })}
            </div>
          )}

          <div className="relative z-30 flex items-center justify-between gap-2">
            <div className="inline-grid min-w-0 grid-cols-3 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-slate-200/85 dark:bg-[#2C2C2E] p-1 shadow-[inset_0_1px_2px_rgba(15,23,42,0.06)]">
              {[
                { id: 'all' as const, label: 'Tất cả' },
                { id: 'fixed' as const, label: 'Cố định' },
                { id: 'visiting' as const, label: 'Thỉnh giảng' },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTypeFilter(item.id)}
                  className={`min-h-[34px] rounded-xl px-2 min-[375px]:px-2.5 sm:px-3 text-[11.5px] sm:text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    typeFilter === item.id
                      ? 'bg-white dark:bg-[#3A3A3C] text-blue-600 dark:text-blue-400 shadow-sm'
                      : 'text-slate-600 dark:text-[#A1A1AA] hover:text-slate-900 dark:hover:text-[#F4F4F5]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {!readOnly && (
              <div ref={addMenuRef} className="relative z-40 shrink-0">
                <button
                  type="button"
                  onClick={() => setFabOpen((v) => !v)}
                  aria-expanded={fabOpen}
                  aria-haspopup="menu"
                  aria-label="Thêm buổi lẻ, lớp học hoặc môn học"
                  className="inline-flex h-[44px] items-center justify-center gap-1 rounded-2xl bg-blue-600 px-2.5 sm:px-3.5 text-xs font-semibold text-white shadow-sm shadow-blue-600/25 hover:bg-blue-700 active:scale-[0.97] transition-all whitespace-nowrap cursor-pointer"
                >
                  <Plus
                    className={`h-4 w-4 shrink-0 transition-transform duration-150 ${
                      fabOpen ? 'rotate-45' : ''
                    }`}
                  />
                  <span>Thêm</span>
                </button>

                {fabOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 top-full z-50 mt-1.5 flex w-[184px] flex-col gap-1 rounded-2xl border border-slate-200/90 dark:border-white/15 bg-white dark:bg-[#2C2C2E] p-1.5 shadow-xl shadow-slate-900/15 dark:shadow-black/50 animate-sheet-up"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setFabOpen(false);
                        onOpenCreateStandalone();
                      }}
                      className="flex min-h-[38px] w-full items-center gap-2 rounded-xl px-3 text-left text-xs font-semibold text-slate-800 dark:text-[#F4F4F5] hover:bg-slate-100 dark:hover:bg-[#3A3A3C] whitespace-nowrap cursor-pointer"
                    >
                      <CalendarPlus className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                      <span>Thêm buổi lẻ</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setFabOpen(false);
                        onOpenCreateCourse();
                      }}
                      className="flex min-h-[38px] w-full items-center gap-2 rounded-xl bg-blue-600 px-3 text-left text-xs font-semibold text-white shadow-xs hover:bg-blue-700 whitespace-nowrap cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5 shrink-0" />
                      <span>Thêm lớp học</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setFabOpen(false);
                        onOpenCreateSubject();
                      }}
                      className="flex min-h-[38px] w-full items-center gap-2 rounded-xl px-3 text-left text-xs font-semibold text-slate-800 dark:text-[#F4F4F5] hover:bg-slate-100 dark:hover:bg-[#3A3A3C] whitespace-nowrap cursor-pointer"
                    >
                      <BookPlus className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <span>Thêm môn học</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Pinned Table Header Row */}
        {filteredCourses.length > 0 && (
          <div className="relative z-10 overflow-hidden rounded-t-2xl border border-slate-200/85 dark:border-[#3F3F42] bg-slate-100 dark:bg-[#2C2C2E] shadow-[0_4px_10px_-6px_rgba(15,23,42,0.12)] dark:shadow-[0_4px_12px_-6px_rgba(0,0,0,0.45)]">
            <table className="w-full table-fixed border-collapse text-left">
              <thead>
                <tr className="text-[11px] font-semibold text-slate-500 dark:text-[#A1A1AA]">
                  <th className="py-2.5 pl-3.5 pr-2 font-semibold">Lớp &amp; Môn</th>
                  <th className="w-[74px] sm:w-[96px] py-2.5 px-2 text-right font-semibold whitespace-nowrap">
                    Tiến độ
                  </th>
                  <th className="w-[32px] sm:w-[38px] py-2.5 pr-2.5 pl-0" aria-label="Chi tiết" />
                </tr>
              </thead>
            </table>
          </div>
        )}
      </div>

      {/* Scrollable Course Rows / Empty State */}
      <div className="relative z-0 flex-1 min-h-0 overflow-y-auto overscroll-y-contain no-scrollbar touch-pan-y pb-[calc(max(env(safe-area-inset-bottom,0px),10px)_+_76px)]">
        {filteredCourses.length > 0 ? (
          <div className="overflow-hidden rounded-b-2xl border-x border-b border-slate-200/85 dark:border-white/12 bg-white/90 dark:bg-[#2C2C2E]/90 shadow-[0_6px_24px_-6px_rgba(15,23,42,0.07)] dark:shadow-[0_8px_28px_-6px_rgba(0,0,0,0.38)]">
            <table className="w-full table-fixed border-collapse text-left">
              <colgroup>
                <col />
                <col className="w-[74px] sm:w-[96px]" />
                <col className="w-[32px] sm:w-[38px]" />
              </colgroup>
              <tbody className="divide-y divide-slate-200/70 dark:divide-[#3F3F42]">
                {filteredCourses.map((course) => {
                const school = schoolMap.get(course.schoolId);
                const progress = getCourseProgress(course, sessions);
                const progressPercent =
                  course.totalPeriods > 0
                    ? Math.min(100, Math.max(0, (progress.taughtPeriods / course.totalPeriods) * 100))
                    : 0;

                return (
                  <tr
                    key={course.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelectCourseId(course.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectCourseId(course.id);
                      }
                    }}
                    className="group cursor-pointer odd:bg-white/85 even:bg-slate-100/75 dark:odd:bg-[#2C2C2E]/85 dark:even:bg-[#3A3A3C]/85 transition-colors hover:bg-slate-200/55 active:bg-blue-50/70 dark:hover:bg-[#48484A]/80 dark:active:bg-blue-950/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
                  >
                    {/* Col 1: Môn & Lớp */}
                    <td className="py-3 pl-3.5 pr-2 align-middle min-w-0">
                      <div className="min-w-0">
                        <div className="block min-w-0 truncate text-[13px] sm:text-[13.5px] font-semibold leading-snug text-slate-900 dark:text-[#F4F4F5]">
                          {course.name}
                        </div>
                        <div className="mt-1 flex flex-nowrap items-center gap-1.5 min-w-0 leading-snug">
                          <span
                            className="shrink-0 whitespace-nowrap text-[13px] font-semibold text-slate-800 dark:text-[#F4F4F5]"
                            style={school?.color ? { color: school.color } : undefined}
                          >
                            {course.classCode}
                          </span>
                          <span className="shrink-0 text-[13px] text-slate-300 dark:text-[#52525B]" aria-hidden="true">·</span>
                          <span
                            className="truncate min-w-0 text-[13px] font-medium text-slate-600 dark:text-[#D4D4D8]"
                            style={school?.color ? { color: school.color } : undefined}
                          >
                            {school?.name.replace('Trường ', '') ?? 'Chưa phân trường'}
                          </span>
                          {effectiveYearFilter === 'all' || semesterFilter === 'all' ? (
                            <>
                              <span className="shrink-0 text-[13px] text-slate-300 dark:text-[#52525B]" aria-hidden="true">·</span>
                              <span className="shrink-0 whitespace-nowrap text-xs text-slate-500 dark:text-[#A1A1AA] tabular-nums">
                                {formatTermShort(
                                  getCourseAcademicTerm(course).academicYear,
                                  getCourseAcademicTerm(course).semester
                                )}
                              </span>
                            </>
                          ) : null}
                        </div>
                      </div>
                    </td>

                    {/* Col 2: Tiến độ */}
                    <td className="py-3 px-2 align-middle text-right">
                      <div className="inline-flex w-fit flex-col items-end">
                        <span className="whitespace-nowrap text-xs font-semibold tabular-nums text-slate-800 dark:text-[#F4F4F5]">
                          {progress.taughtPeriods}/{course.totalPeriods}
                        </span>
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200/85 dark:bg-[#3A3A3C]">
                          <div
                            className="h-full rounded-full bg-[#2563EB] transition-all duration-300"
                            style={{ width: `${progressPercent}%` }}
                          />
                        </div>
                      </div>
                    </td>

                    {/* Col 3: Chi tiết */}
                    <td className="py-3 pr-2.5 pl-0 align-middle text-center">
                      <ChevronRight className="mx-auto h-4 w-4 text-slate-400 dark:text-[#A1A1AA] transition-transform group-hover:translate-x-0.5" />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        ) : courses.length === 0 ? (
          <div className="pt-3">
            {readOnly ? (
              <div className="glass-panel rounded-2xl border border-dashed border-slate-300/80 dark:border-white/15 bg-white/70 dark:bg-[#2C2C2E]/70 px-5 py-12 text-center space-y-2">
                <p className="text-sm font-semibold text-slate-700 dark:text-[#F4F4F5]">
                  Chưa có lớp học nào
                </p>
                <p className="text-xs text-slate-500 dark:text-[#A1A1AA] max-w-sm mx-auto leading-relaxed">
                  Chủ sở hữu lịch hiện chưa tạo lớp học nào.
                </p>
              </div>
            ) : schools.length === 0 || availableAcademicYears.length === 0 ? (
              <div className="glass-panel rounded-2xl border border-dashed border-slate-300/80 dark:border-white/15 bg-white/70 dark:bg-[#2C2C2E]/70 px-5 py-12 text-center space-y-3">
                <p className="text-sm font-semibold text-slate-700 dark:text-[#F4F4F5]">
                  Chưa có dữ liệu Trường dạy / Năm học
                </p>
                <p className="text-xs text-slate-500 dark:text-[#A1A1AA] max-w-sm mx-auto leading-relaxed">
                  Vui lòng vào Cài đặt để thêm{' '}
                  {schools.length === 0 && availableAcademicYears.length === 0
                    ? 'Trường dạy và Năm học'
                    : schools.length === 0
                    ? 'Trường dạy'
                    : 'Năm học'}{' '}
                  trước khi thêm lớp học mới.
                </p>
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm shadow-blue-600/25 hover:bg-blue-700 active:scale-[0.98] transition-all cursor-pointer"
                >
                  <Settings className="h-4 w-4" />
                  Mở Cài đặt
                </button>
              </div>
            ) : (
              <div className="glass-panel rounded-2xl border border-dashed border-slate-300/80 dark:border-white/15 bg-white/70 dark:bg-[#2C2C2E]/70 px-5 py-12 text-center space-y-3">
                <p className="text-sm font-semibold text-slate-700 dark:text-[#F4F4F5]">
                  Chưa có lớp học nào
                </p>
                <p className="text-xs text-slate-500 dark:text-[#A1A1AA] max-w-sm mx-auto leading-relaxed">
                  Thêm lớp học để quản lý lịch dạy, theo dõi tiến độ tiết dạy và ngày kết thúc dự kiến.
                </p>
                {subjectsCount > 0 && (
                  <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
                    Đã có {subjectsCount} môn học trong danh mục — nhấn &ldquo;Thêm lớp học mới&rdquo; để chọn môn và tạo lớp.
                  </p>
                )}
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={onOpenCreateCourse}
                    className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm shadow-blue-600/25 hover:bg-blue-700 active:scale-[0.98] transition-all cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                    Thêm lớp học mới
                  </button>
                  <button
                    type="button"
                    onClick={onOpenCreateSubject}
                    className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white/80 dark:bg-[#3A3A3C] px-4 text-xs font-semibold text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#48484A] active:scale-[0.98] transition-all cursor-pointer"
                  >
                    <BookPlus className="h-4 w-4" />
                    Thêm môn học
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="pt-3">
            <div className="glass-panel rounded-2xl border border-dashed border-slate-300/80 dark:border-white/15 bg-white/65 dark:bg-[#2C2C2E]/65 px-4 py-10 text-center space-y-2.5">
              <p className="text-sm font-semibold text-slate-700 dark:text-[#F4F4F5]">
                {effectiveYearFilter !== 'all' && semesterFilter !== 'all'
                  ? `Chưa có lớp học nào trong ${getSemesterLabel(semesterFilter)} (${effectiveYearFilter})`
                  : semesterFilter !== 'all'
                  ? `Chưa có lớp học nào trong ${getSemesterLabel(semesterFilter)}`
                  : effectiveYearFilter !== 'all'
                  ? `Chưa có lớp học nào trong Năm học ${effectiveYearFilter}`
                  : 'Chưa có lớp học nào phù hợp'}
              </p>
              <p className="text-xs text-slate-500 dark:text-[#A1A1AA] max-w-sm mx-auto leading-relaxed">
                {searchQuery.trim()
                  ? 'Thử xóa từ khóa tìm kiếm hoặc chuyển sang xem tất cả học kỳ.'
                  : semesterFilter !== 'all'
                  ? 'Hiện tại học kỳ đang chọn chưa có lớp nào. Nhấn "Tất cả học kỳ" để xem các lớp thuộc học kỳ khác.'
                  : 'Thử chọn năm học hoặc bộ lọc khác để xem danh sách lớp học.'}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
                {semesterFilter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => onSemesterFilterChange('all')}
                    className="inline-flex min-h-[36px] items-center rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white shadow-xs shadow-blue-600/25 hover:bg-blue-700 active:scale-[0.98] transition-all cursor-pointer"
                  >
                    Tất cả học kỳ
                  </button>
                )}
                {searchQuery.trim() && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-xs font-semibold text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#48484A] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                    Xóa từ khóa tìm kiếm
                  </button>
                )}
                {(effectiveSchoolFilter !== 'all' || typeFilter !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setSchoolFilter('all');
                      setTypeFilter('all');
                    }}
                    className="inline-flex min-h-[36px] items-center rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-xs font-semibold text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#48484A] cursor-pointer"
                  >
                    Bỏ lọc trường / loại hình
                  </button>
                )}
                {effectiveYearFilter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => {
                      onYearFilterChange('all');
                      onSemesterFilterChange('all');
                    }}
                    className="inline-flex min-h-[36px] items-center rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 px-3 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-100 dark:hover:bg-blue-950/60 cursor-pointer"
                  >
                    {semesterFilter !== 'all'
                      ? 'Xem tất cả năm học & học kỳ'
                      : 'Xem tất cả năm học'}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
