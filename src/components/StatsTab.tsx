import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Plus, Settings } from 'lucide-react';
import type {
  Course,
  ScheduleType,
  School,
  SemesterType,
  Subject,
  TeachingSession,
} from '../types/schedule';
import {
  formatTermShort,
  getCourseAcademicTerm,
  getCurrentAcademicYear,
  getCurrentSystemAcademicTerm,
  getSemesterLabel,
  getSessionAcademicTerm,
  SEMESTER_OPTIONS,
} from '../utils/academic';
import {
  formatMonthLabel,
  getCurrentMinutes,
  getTodayISO,
  shiftMonthKey,
} from '../utils/date';
import { getCourseProgress, isSessionTaught } from '../utils/scheduleEngine';

export type StatsPerspective = 'school' | 'year' | 'course';

export interface StatsExternalCommand {
  seq: number;
  perspective?: StatsPerspective;
  periodView?: 'month' | 'term';
  schoolYear?: string;
  month?: string;
  schoolId?: string;
}

interface StatsTabProps {
  schools: School[];
  subjects?: Subject[];
  courses: Course[];
  sessions: TeachingSession[];
  availableAcademicYears: string[];
  statYear: string;
  onStatYearChange: (year: string) => void;
  statSemester: 'all' | SemesterType;
  onStatSemesterChange: (semester: 'all' | SemesterType) => void;
  externalStatsCommand?: StatsExternalCommand | null;
  onOpenCourseDetail?: (courseId: string) => void;
  onOpenCreateCourse?: () => void;
  onOpenSettings?: () => void;
  readOnly?: boolean;
}

export const StatsTab: React.FC<StatsTabProps> = ({
  schools,
  subjects = [],
  courses,
  sessions,
  availableAcademicYears,
  statYear,
  onStatYearChange,
  statSemester,
  onStatSemesterChange,
  externalStatsCommand = null,
  onOpenCourseDetail,
  onOpenCreateCourse,
  onOpenSettings,
  readOnly = false,
}) => {
  const todayISO = getTodayISO();
  const nowMinutes = getCurrentMinutes();
  const currentTerm = useMemo(() => getCurrentSystemAcademicTerm(), []);
  const currentAcademicYear = useMemo(() => getCurrentAcademicYear(), []);

  const [perspective, setPerspective] = useState<StatsPerspective>('school');
  const [periodView, setPeriodView] = useState<'month' | 'term'>('term');
  const [statMonth, setStatMonth] = useState(todayISO.slice(0, 7));
  const [countMode, setCountMode] = useState<'taught_only' | 'all_scheduled'>('taught_only');
  const [yearPerspectiveSelection, setYearPerspectiveSelection] = useState<string>(() =>
    statYear && statYear !== 'all' ? statYear : currentAcademicYear
  );
  const [courseYear, setCourseYear] = useState<string>(() =>
    statYear && statYear !== 'all' ? statYear : currentAcademicYear
  );
  const [courseSchoolFilter, setCourseSchoolFilter] = useState<string>('all');
  const [courseTypeFilter, setCourseTypeFilter] = useState<'all' | ScheduleType>('all');
  const [courseStatusFilter, setCourseStatusFilter] = useState<'all' | 'teaching' | 'finished'>('all');
  const [expandedCourseGroups, setExpandedCourseGroups] = useState<Record<string, boolean>>({});

  const schoolMap = useMemo(() => new Map(schools.map((s) => [s.id, s])), [schools]);
  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const courseMap = useMemo(() => new Map(courses.map((c) => [c.id, c])), [courses]);

  const yearOptions = useMemo(() => {
    const set = new Set<string>(availableAcademicYears);
    set.add(currentAcademicYear);
    if (statYear && statYear !== 'all') set.add(statYear);
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [availableAcademicYears, currentAcademicYear, statYear]);

  React.useEffect(() => {
    setYearPerspectiveSelection((prev) => {
      if (prev === 'all' || yearOptions.includes(prev)) return prev;
      return statYear && statYear !== 'all' ? statYear : currentAcademicYear;
    });
  }, [statYear, yearOptions, currentAcademicYear]);

  React.useEffect(() => {
    setCourseYear((prev) => {
      if (prev === 'all' || yearOptions.includes(prev)) return prev;
      return statYear && statYear !== 'all' ? statYear : currentAcademicYear;
    });
  }, [statYear, yearOptions, currentAcademicYear]);

  const lastHandledStatsSeqRef = React.useRef<number>(0);

  React.useEffect(() => {
    if (!externalStatsCommand) return;
    if (lastHandledStatsSeqRef.current === externalStatsCommand.seq) return;
    lastHandledStatsSeqRef.current = externalStatsCommand.seq;
    if (externalStatsCommand.perspective) {
      setPerspective(externalStatsCommand.perspective);
    }
    if (externalStatsCommand.periodView) {
      setPeriodView(externalStatsCommand.periodView);
    }
    if (externalStatsCommand.month && /^\d{4}-\d{2}$/.test(externalStatsCommand.month)) {
      setStatMonth(externalStatsCommand.month);
    }
    if (externalStatsCommand.schoolYear) {
      setYearPerspectiveSelection(externalStatsCommand.schoolYear);
      setCourseYear(externalStatsCommand.schoolYear);
      onStatYearChange(externalStatsCommand.schoolYear);
    }
    if (externalStatsCommand.schoolId !== undefined) {
      setCourseSchoolFilter(externalStatsCommand.schoolId);
      setCourseStatusFilter('all');
      if (!externalStatsCommand.schoolYear) {
        setCourseYear('all');
      }
      const nextExpanded: Record<string, boolean> = {};
      for (const course of courses) {
        if (
          externalStatsCommand.schoolId !== 'all' &&
          course.schoolId !== externalStatsCommand.schoolId
        ) {
          continue;
        }
        const linkedSubject = course.subjectId
          ? subjectMap.get(course.subjectId)
          : undefined;
        const trimmedName = (linkedSubject?.name || course.name)
          .trim()
          .replace(/\s+/g, ' ');
        const normalizedKey = (trimmedName || course.classCode.trim()).toLowerCase();
        if (normalizedKey) {
          nextExpanded[normalizedKey] = true;
        }
      }
      setExpandedCourseGroups((prev) => ({ ...prev, ...nextExpanded }));
    }
  }, [externalStatsCommand, onStatYearChange, courses, subjectMap]);

  // 1. Perspective: Theo Trường
  const schoolStats = useMemo(() => {
    const activeSessions = sessions.filter((s) => {
      if (s.status === 'off') return false;
      if (periodView === 'month') {
        return s.date.startsWith(statMonth);
      }
      const term = getSessionAcademicTerm(s, courseMap);
      if (statYear !== 'all' && term.academicYear !== statYear) return false;
      if (statSemester !== 'all' && term.semester !== statSemester) return false;
      return true;
    });

    const relevant =
      countMode === 'taught_only'
        ? activeSessions.filter((s) => isSessionTaught(s, todayISO, nowMinutes))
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

    const grandFixed = rows.reduce((sum, r) => sum + r.fixedPeriods, 0);
    const grandVisiting = rows.reduce((sum, r) => sum + r.visitingPeriods, 0);
    const grandTotal = grandFixed + grandVisiting;
    const totalSessions = rows.reduce((sum, r) => sum + r.sessionCount, 0);

    return { rows, grandFixed, grandVisiting, grandTotal, totalSessions };
  }, [
    schools,
    sessions,
    courseMap,
    periodView,
    statMonth,
    statYear,
    statSemester,
    countMode,
    todayISO,
    nowMinutes,
  ]);

  // 2. Perspective: Theo Năm học (HK1, HK2, HK Hè + Tổng cả năm, tách Cố định / Thỉnh giảng)
  const yearBreakdownList = useMemo(() => {
    const targetYears =
      yearPerspectiveSelection === 'all'
        ? yearOptions
        : [yearPerspectiveSelection];

    return targetYears.map((year) => {
      const yearSessions = sessions.filter((s) => {
        if (s.status === 'off') return false;
        const term = getSessionAcademicTerm(s, courseMap);
        if (term.academicYear !== year) return false;
        if (countMode === 'taught_only') {
          return isSessionTaught(s, todayISO, nowMinutes);
        }
        return true;
      });

      const semesterRows = SEMESTER_OPTIONS.map((opt) => {
        const semSessions = yearSessions.filter(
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
      });

      const grandFixed = semesterRows.reduce((sum, r) => sum + r.fixedPeriods, 0);
      const grandVisiting = semesterRows.reduce((sum, r) => sum + r.visitingPeriods, 0);
      const grandTotal = grandFixed + grandVisiting;
      const totalSessions = semesterRows.reduce((sum, r) => sum + r.sessionCount, 0);

      return {
        year,
        isCurrent: year === currentTerm.academicYear,
        semesterRows,
        grandFixed,
        grandVisiting,
        grandTotal,
        totalSessions,
      };
    });
  }, [
    yearPerspectiveSelection,
    yearOptions,
    sessions,
    courseMap,
    countMode,
    todayISO,
    nowMinutes,
    currentTerm.academicYear,
  ]);

  // 3. Perspective: Theo Môn học (Gom nhóm theo Tên môn học chuẩn hóa trim + case-insensitive)
  const courseStats = useMemo(() => {
    const filteredClasses = courses.filter((c) => {
      const term = getCourseAcademicTerm(c);
      if (courseYear !== 'all' && term.academicYear !== courseYear) return false;
      if (statSemester !== 'all' && term.semester !== statSemester) return false;
      if (courseSchoolFilter !== 'all' && c.schoolId !== courseSchoolFilter) return false;
      if (courseTypeFilter !== 'all' && c.scheduleType !== courseTypeFilter) return false;
      return true;
    });

    interface GroupBucket {
      key: string;
      name: string;
      classes: {
        course: Course;
        school: School | undefined;
        progress: ReturnType<typeof getCourseProgress>;
        term: ReturnType<typeof getCourseAcademicTerm>;
      }[];
      taughtPeriods: number;
      totalPeriods: number;
      fixedTaught: number;
      fixedTotal: number;
      visitingTaught: number;
      visitingTotal: number;
    }

    const groupMap = new Map<string, GroupBucket>();

    for (const course of filteredClasses) {
      const linkedSubject = course.subjectId ? subjectMap.get(course.subjectId) : undefined;
      const trimmedName = (linkedSubject?.name || course.name).trim().replace(/\s+/g, ' ');
      const normalizedKey = (trimmedName || course.classCode.trim()).toLowerCase();
      const school = schoolMap.get(course.schoolId);
      const progress = getCourseProgress(course, sessions);
      const term = getCourseAcademicTerm(course);

      let bucket = groupMap.get(normalizedKey);
      if (!bucket) {
        bucket = {
          key: normalizedKey,
          name: trimmedName || course.classCode,
          classes: [],
          taughtPeriods: 0,
          totalPeriods: 0,
          fixedTaught: 0,
          fixedTotal: 0,
          visitingTaught: 0,
          visitingTotal: 0,
        };
        groupMap.set(normalizedKey, bucket);
      }

      bucket.classes.push({ course, school, progress, term });
      bucket.taughtPeriods += progress.taughtPeriods;
      bucket.totalPeriods += course.totalPeriods;
      if (course.scheduleType === 'fixed') {
        bucket.fixedTaught += progress.taughtPeriods;
        bucket.fixedTotal += course.totalPeriods;
      } else {
        bucket.visitingTaught += progress.taughtPeriods;
        bucket.visitingTotal += course.totalPeriods;
      }
    }

    const allGroups = Array.from(groupMap.values())
      .map((g) => {
        const sortedClasses = [...g.classes].sort((a, b) => {
          if (a.term.academicYear !== b.term.academicYear) {
            return b.term.academicYear.localeCompare(a.term.academicYear);
          }
          if (a.course.startDate !== b.course.startDate) {
            return b.course.startDate.localeCompare(a.course.startDate);
          }
          return a.course.classCode.localeCompare(b.course.classCode);
        });
        const percent =
          g.totalPeriods > 0
            ? Math.min(100, Math.round((g.taughtPeriods / g.totalPeriods) * 100))
            : 0;
        const isFinished =
          sortedClasses.length > 0 && sortedClasses.every((item) => item.progress.isFinished);
        const uniqueSchools = Array.from(
          new Map(
            sortedClasses
              .filter((c) => c.school)
              .map((c) => [c.school!.id, c.school!])
          ).values()
        );

        return {
          ...g,
          classes: sortedClasses,
          classCount: sortedClasses.length,
          percent,
          isFinished,
          uniqueSchools,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'vi'));

    const allClasses = allGroups.flatMap((g) => g.classes);
    const totalGroupCount = allGroups.length;
    const totalClassCount = allClasses.length;
    const finishedClassCount = allClasses.filter(
      ({ course, progress }) => course.totalPeriods > 0 && progress.taughtPeriods >= course.totalPeriods
    ).length;
    const teachingClassCount = totalClassCount - finishedClassCount;

    const groups = allGroups.filter((g) => {
      if (courseStatusFilter === 'finished') return g.isFinished;
      if (courseStatusFilter === 'teaching') return !g.isFinished;
      return true;
    });

    return {
      totalGroupCount,
      totalClassCount,
      teachingClassCount,
      finishedClassCount,
      groups,
    };
  }, [
    courses,
    sessions,
    schoolMap,
    subjectMap,
    courseYear,
    statSemester,
    courseSchoolFilter,
    courseTypeFilter,
    courseStatusFilter,
  ]);

  const isEmpty = courses.length === 0 && sessions.length === 0;
  const hasCourseTableHeader =
    !isEmpty && perspective === 'course' && courseStats.groups.length > 0;

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Pinned Top Header, Perspective Tabs, Filters & KPI Strip (Opaque background so scrolled content never bleeds through) */}
      <div
        className={`shrink-0 relative z-20 bg-slate-50 dark:bg-[#1C1C1E] pt-2.5 ${
          hasCourseTableHeader
            ? ''
            : 'pb-2.5 border-b border-slate-200/85 dark:border-white/10 shadow-[0_4px_10px_-6px_rgba(15,23,42,0.12)] dark:shadow-[0_4px_12px_-6px_rgba(0,0,0,0.45)]'
        }`}
      >
        <div className="space-y-2">
          {/* Top Heading + Count Mode (for School & Year perspectives) */}
          <div className="flex flex-wrap items-center justify-between gap-2 py-0.5">
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold leading-tight text-slate-900 dark:text-[#F4F4F5]">
                Thống kê giờ giảng
              </h2>
              <p className="mt-0.5 text-[11px] leading-tight text-slate-500 dark:text-[#A1A1AA] tabular-nums">
                Hiện tại: {currentTerm.academicYear} · {getSemesterLabel(currentTerm.semester)}
              </p>
            </div>

            {perspective !== 'course' && (
              <div className="inline-grid grid-cols-2 rounded-xl border border-slate-200/80 dark:border-white/10 bg-slate-200/85 dark:bg-[#2C2C2E] p-0.5 shadow-[inset_0_1px_2px_rgba(15,23,42,0.06)]">
                <button
                  type="button"
                  onClick={() => setCountMode('taught_only')}
                  className={`rounded-[10px] py-1 px-2.5 text-xs font-semibold leading-tight transition-colors whitespace-nowrap cursor-pointer ${
                    countMode === 'taught_only'
                      ? 'bg-white dark:bg-[#3A3A3C] text-blue-600 dark:text-blue-400 shadow-sm'
                      : 'text-slate-600 dark:text-[#A1A1AA]'
                  }`}
                >
                  Đã dạy
                </button>
                <button
                  type="button"
                  onClick={() => setCountMode('all_scheduled')}
                  className={`rounded-[10px] py-1 px-2.5 text-xs font-semibold leading-tight transition-colors whitespace-nowrap cursor-pointer ${
                    countMode === 'all_scheduled'
                      ? 'bg-white dark:bg-[#3A3A3C] text-blue-600 dark:text-blue-400 shadow-sm'
                      : 'text-slate-600 dark:text-[#A1A1AA]'
                  }`}
                >
                  Tất cả
                </button>
              </div>
            )}
          </div>

          {/* 3-Perspective Segment Filter */}
          <div
            role="tablist"
            aria-label="Góc nhìn thống kê"
            className="grid w-full grid-cols-3 rounded-xl border border-slate-200/80 dark:border-white/10 bg-slate-200/85 dark:bg-[#2C2C2E] p-1 shadow-[inset_0_1px_2px_rgba(15,23,42,0.06)]"
          >
            {(
              [
                { id: 'school', label: 'Theo Trường' },
                { id: 'year', label: 'Theo Năm học' },
                { id: 'course', label: 'Theo Môn học' },
              ] as const
            ).map((tab) => {
              const active = perspective === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setPerspective(tab.id)}
                  className={`rounded-lg py-1.5 px-1.5 text-xs font-semibold leading-tight transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-white dark:bg-[#3A3A3C] text-blue-600 dark:text-blue-400 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900 dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Pinned Mode-Specific Controls & KPI Strips */}
          {isEmpty ? (
            perspective === 'course' ? (
              <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                <div className="flex flex-col justify-center gap-0 sm:flex-row sm:items-center sm:justify-between sm:gap-1.5 rounded-xl border border-slate-200/85 dark:border-white/12 bg-white dark:bg-[#2C2C2E] px-2 sm:px-2.5 py-1.5 min-w-0 shadow-xs">
                  <span className="truncate text-[10.5px] sm:text-[11px] font-medium leading-tight text-slate-500 dark:text-[#A1A1AA]">
                    Tổng số lớp
                  </span>
                  <div className="flex items-baseline gap-1 leading-tight whitespace-nowrap shrink-0">
                    <span className="text-sm sm:text-base font-bold leading-tight text-slate-900 dark:text-[#F4F4F5] tabular-nums">
                      0
                    </span>
                    <span className="text-[10px] font-medium leading-tight text-slate-500 dark:text-[#A1A1AA] tabular-nums">
                      (0 môn)
                    </span>
                  </div>
                </div>
                <div className="flex flex-col justify-center gap-0 sm:flex-row sm:items-center sm:justify-between sm:gap-1.5 rounded-xl border border-slate-200/85 dark:border-white/12 bg-white dark:bg-[#2C2C2E] px-2 sm:px-2.5 py-1.5 min-w-0 shadow-xs">
                  <span className="truncate text-[10.5px] sm:text-[11px] font-medium leading-tight text-slate-500 dark:text-[#A1A1AA]">
                    Lớp đang dạy
                  </span>
                  <span className="text-sm sm:text-base font-bold leading-tight text-[#2563EB] dark:text-blue-400 tabular-nums shrink-0">
                    0
                  </span>
                </div>
                <div className="flex flex-col justify-center gap-0 sm:flex-row sm:items-center sm:justify-between sm:gap-1.5 rounded-xl border border-slate-200/85 dark:border-white/12 bg-white dark:bg-[#2C2C2E] px-2 sm:px-2.5 py-1.5 min-w-0 shadow-xs">
                  <span className="truncate text-[10.5px] sm:text-[11px] font-medium leading-tight text-slate-500 dark:text-[#A1A1AA]">
                    Lớp hoàn thành
                  </span>
                  <span className="text-sm sm:text-base font-bold leading-tight text-emerald-600 dark:text-emerald-400 tabular-nums shrink-0">
                    0
                  </span>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                <div className="flex items-center justify-between gap-1 rounded-xl border border-slate-200/85 dark:border-white/12 bg-white dark:bg-[#2C2C2E] px-2 sm:px-2.5 py-1.5 whitespace-nowrap min-w-0 shadow-xs">
                  <span className="truncate text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA]">
                    {countMode === 'taught_only' ? 'Đã dạy' : 'Tổng tiết'}
                  </span>
                  <span className="shrink-0 text-[13px] sm:text-sm font-bold text-blue-600 dark:text-blue-400 tabular-nums">
                    0
                  </span>
                </div>
                <div className="flex items-center justify-between gap-1 rounded-xl border border-slate-200/85 dark:border-white/12 bg-white dark:bg-[#2C2C2E] px-2 sm:px-2.5 py-1.5 whitespace-nowrap min-w-0 shadow-xs">
                  <span className="truncate text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA]">
                    Cố định
                  </span>
                  <span className="shrink-0 text-[13px] sm:text-sm font-bold text-slate-900 dark:text-[#F4F4F5] tabular-nums">
                    0
                  </span>
                </div>
                <div className="flex items-center justify-between gap-1 rounded-xl border border-slate-200/85 dark:border-white/12 bg-white dark:bg-[#2C2C2E] px-2 sm:px-2.5 py-1.5 whitespace-nowrap min-w-0 shadow-xs">
                  <span className="truncate text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA]">
                    Thỉnh giảng
                  </span>
                  <span className="shrink-0 text-[13px] sm:text-sm font-bold text-slate-900 dark:text-[#F4F4F5] tabular-nums">
                    0
                  </span>
                </div>
              </div>
            )
          ) : (
            <>
              {/* Pinned Controls for Perspective 1: Theo Trường */}
              {perspective === 'school' && (
                <div className="space-y-2">
                  {/* Month vs Term Switcher + Period Navigator */}
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="inline-grid grid-cols-2 rounded-xl border border-slate-200/80 dark:border-white/10 bg-slate-200/85 dark:bg-[#2C2C2E] p-0.5 shadow-[inset_0_1px_2px_rgba(15,23,42,0.06)] self-start">
                      <button
                        type="button"
                        onClick={() => setPeriodView('term')}
                        className={`rounded-[10px] py-1 px-2.5 text-xs font-semibold leading-tight transition-colors whitespace-nowrap cursor-pointer ${
                          periodView === 'term'
                            ? 'bg-white dark:bg-[#3A3A3C] text-blue-600 dark:text-blue-400 shadow-sm'
                            : 'text-slate-600 dark:text-[#A1A1AA]'
                        }`}
                      >
                        Theo Học kỳ
                      </button>
                      <button
                        type="button"
                        onClick={() => setPeriodView('month')}
                        className={`rounded-[10px] py-1 px-2.5 text-xs font-semibold leading-tight transition-colors whitespace-nowrap cursor-pointer ${
                          periodView === 'month'
                            ? 'bg-white dark:bg-[#3A3A3C] text-blue-600 dark:text-blue-400 shadow-sm'
                            : 'text-slate-600 dark:text-[#A1A1AA]'
                        }`}
                      >
                        Theo Tháng
                      </button>
                    </div>

                    {periodView === 'month' ? (
                      <div className="flex items-center justify-between gap-2 sm:min-w-[210px]">
                        <button
                          type="button"
                          onClick={() => setStatMonth(shiftMonthKey(statMonth, -1))}
                          aria-label="Tháng trước"
                          className="flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200/85 dark:border-white/12 bg-white dark:bg-[#2C2C2E] text-slate-600 dark:text-[#A1A1AA] hover:bg-slate-100 dark:hover:bg-[#3A3A3C] cursor-pointer shadow-xs"
                        >
                          <ChevronLeft className="h-4 w-4" />
                        </button>
                        <span className="text-xs font-semibold text-slate-800 dark:text-[#F4F4F5] tabular-nums">
                          {formatMonthLabel(statMonth)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setStatMonth(shiftMonthKey(statMonth, 1))}
                          aria-label="Tháng sau"
                          className="flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200/85 dark:border-white/12 bg-white dark:bg-[#2C2C2E] text-slate-600 dark:text-[#A1A1AA] hover:bg-slate-100 dark:hover:bg-[#3A3A3C] cursor-pointer shadow-xs"
                        >
                          <ChevronRight className="h-4 w-4" />
                        </button>
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-1.5 flex-1 sm:max-w-md">
                        <select
                          value={statYear}
                          onChange={(e) => onStatYearChange(e.target.value)}
                          aria-label="Chọn năm học thống kê"
                          className="h-8 w-full rounded-xl border border-slate-200/85 dark:border-white/12 bg-white dark:bg-[#2C2C2E] px-2.5 py-1 text-xs font-semibold tabular-nums text-slate-800 dark:text-[#F4F4F5] shadow-xs focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                        >
                          {yearOptions.map((y) => (
                            <option key={y} value={y}>
                              Năm học {y}
                            </option>
                          ))}
                          <option value="all">Tất cả năm học</option>
                        </select>
                        <select
                          value={statSemester}
                          onChange={(e) => onStatSemesterChange(e.target.value as 'all' | SemesterType)}
                          aria-label="Chọn học kỳ thống kê"
                          className="h-8 w-full rounded-xl border border-slate-200/85 dark:border-white/12 bg-white dark:bg-[#2C2C2E] px-2.5 py-1 text-xs font-semibold text-slate-800 dark:text-[#F4F4F5] shadow-xs focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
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
                  </div>

                  {/* Summary KPI Strip (1-line compact horizontal layout) */}
                  <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                    <div className="flex items-center justify-between gap-1 rounded-xl border border-slate-200/85 dark:border-white/12 bg-white dark:bg-[#2C2C2E] px-2 sm:px-2.5 py-1.5 whitespace-nowrap min-w-0 shadow-xs">
                      <span className="truncate text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA]">
                        {countMode === 'taught_only' ? 'Đã dạy' : 'Tổng tiết'}
                      </span>
                      <span className="shrink-0 text-[13px] sm:text-sm font-bold text-blue-600 dark:text-blue-400 tabular-nums">
                        {schoolStats.grandTotal}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-1 rounded-xl border border-slate-200/85 dark:border-white/12 bg-white dark:bg-[#2C2C2E] px-2 sm:px-2.5 py-1.5 whitespace-nowrap min-w-0 shadow-xs">
                      <span className="truncate text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA]">
                        Cố định
                      </span>
                      <span className="shrink-0 text-[13px] sm:text-sm font-bold text-slate-900 dark:text-[#F4F4F5] tabular-nums">
                        {schoolStats.grandFixed}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-1 rounded-xl border border-slate-200/85 dark:border-white/12 bg-white dark:bg-[#2C2C2E] px-2 sm:px-2.5 py-1.5 whitespace-nowrap min-w-0 shadow-xs">
                      <span className="truncate text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA]">
                        Thỉnh giảng
                      </span>
                      <span className="shrink-0 text-[13px] sm:text-sm font-bold text-slate-900 dark:text-[#F4F4F5] tabular-nums">
                        {schoolStats.grandVisiting}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* Pinned Controls for Perspective 2: Theo Năm học */}
              {perspective === 'year' && (
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-medium text-slate-600 dark:text-[#A1A1AA]">
                    Chọn năm học hiển thị
                  </label>
                  <select
                    value={yearPerspectiveSelection}
                    onChange={(e) => {
                      const val = e.target.value;
                      setYearPerspectiveSelection(val);
                      if (val !== 'all') onStatYearChange(val);
                    }}
                    aria-label="Chọn năm học thống kê chi tiết"
                    className="h-8 rounded-xl border border-slate-200/85 dark:border-white/12 bg-white dark:bg-[#2C2C2E] px-2.5 py-1 text-xs font-semibold tabular-nums text-slate-800 dark:text-[#F4F4F5] shadow-xs focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  >
                    {yearOptions.map((y) => (
                      <option key={y} value={y}>
                        Năm học {y}{y === currentTerm.academicYear ? ' (Hiện tại)' : ''}
                      </option>
                    ))}
                    <option value="all">Tất cả năm học ({yearOptions.length})</option>
                  </select>
                </div>
              )}

              {/* Pinned Controls for Perspective 3: Theo Môn học */}
              {perspective === 'course' && (
                <div className="space-y-2">
                  {/* 3 Compact KPI Cards (counted by Class) */}
                  <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                    <div className="flex flex-col justify-center gap-0 sm:flex-row sm:items-center sm:justify-between sm:gap-1.5 rounded-xl border border-slate-200/85 dark:border-white/12 bg-white dark:bg-[#2C2C2E] px-2 sm:px-2.5 py-1.5 min-w-0 shadow-xs">
                      <span className="truncate text-[10.5px] sm:text-[11px] font-medium leading-tight text-slate-500 dark:text-[#A1A1AA]">
                        Tổng số lớp
                      </span>
                      <div className="flex items-baseline gap-1 leading-tight whitespace-nowrap shrink-0">
                        <span className="text-sm sm:text-base font-bold leading-tight text-slate-900 dark:text-[#F4F4F5] tabular-nums">
                          {courseStats.totalClassCount}
                        </span>
                        <span className="text-[10px] font-medium leading-tight text-slate-500 dark:text-[#A1A1AA] tabular-nums">
                          ({courseStats.totalGroupCount} môn)
                        </span>
                      </div>
                    </div>
                    <div className="flex flex-col justify-center gap-0 sm:flex-row sm:items-center sm:justify-between sm:gap-1.5 rounded-xl border border-slate-200/85 dark:border-white/12 bg-white dark:bg-[#2C2C2E] px-2 sm:px-2.5 py-1.5 min-w-0 shadow-xs">
                      <span className="truncate text-[10.5px] sm:text-[11px] font-medium leading-tight text-slate-500 dark:text-[#A1A1AA]">
                        Lớp đang dạy
                      </span>
                      <span className="text-sm sm:text-base font-bold leading-tight text-[#2563EB] dark:text-blue-400 tabular-nums shrink-0">
                        {courseStats.teachingClassCount}
                      </span>
                    </div>
                    <div className="flex flex-col justify-center gap-0 sm:flex-row sm:items-center sm:justify-between sm:gap-1.5 rounded-xl border border-slate-200/85 dark:border-white/12 bg-white dark:bg-[#2C2C2E] px-2 sm:px-2.5 py-1.5 min-w-0 shadow-xs">
                      <span className="truncate text-[10.5px] sm:text-[11px] font-medium leading-tight text-slate-500 dark:text-[#A1A1AA]">
                        Lớp hoàn thành
                      </span>
                      <span className="text-sm sm:text-base font-bold leading-tight text-emerald-600 dark:text-emerald-400 tabular-nums shrink-0">
                        {courseStats.finishedClassCount}
                      </span>
                    </div>
                  </div>

                  {/* Filter Panel: Năm học, Học kỳ, Trường dạy, Kiểu lịch, Trạng thái */}
                  <div className="rounded-xl border border-slate-200/85 dark:border-white/12 bg-white dark:bg-[#2C2C2E] p-2 space-y-1.5 shadow-xs">
                    <div className="grid grid-cols-2 gap-1.5">
                      <select
                        value={courseYear}
                        onChange={(e) => {
                          const val = e.target.value;
                          setCourseYear(val);
                          if (val !== 'all') onStatYearChange(val);
                        }}
                        aria-label="Lọc môn học theo năm học"
                        className="w-full h-8 rounded-lg border border-slate-200/85 dark:border-white/12 bg-slate-50 dark:bg-[#3A3A3C] px-2.5 py-1 text-xs font-semibold tabular-nums text-slate-800 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                      >
                        <option value="all">Tất cả năm học</option>
                        {yearOptions.map((y) => (
                          <option key={y} value={y}>
                            Năm học {y}
                          </option>
                        ))}
                      </select>

                      <select
                        value={statSemester}
                        onChange={(e) => onStatSemesterChange(e.target.value as 'all' | SemesterType)}
                        aria-label="Lọc môn học theo học kỳ"
                        className="w-full h-8 rounded-lg border border-slate-200/85 dark:border-white/12 bg-slate-50 dark:bg-[#3A3A3C] px-2.5 py-1 text-xs font-semibold text-slate-800 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                      >
                        <option value="all">Tất cả học kỳ</option>
                        {SEMESTER_OPTIONS.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      <select
                        value={courseSchoolFilter}
                        onChange={(e) => setCourseSchoolFilter(e.target.value)}
                        aria-label="Lọc môn học theo trường dạy"
                        className="w-full h-8 rounded-lg border border-slate-200/85 dark:border-white/12 bg-slate-50 dark:bg-[#3A3A3C] px-2.5 py-1 text-xs font-semibold text-slate-800 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                      >
                        <option value="all">Tất cả trường</option>
                        {schools.map((sc) => (
                          <option key={sc.id} value={sc.id}>
                            {sc.name}
                          </option>
                        ))}
                      </select>

                      <select
                        value={courseTypeFilter}
                        onChange={(e) => setCourseTypeFilter(e.target.value as 'all' | ScheduleType)}
                        aria-label="Lọc môn học theo kiểu lịch"
                        className="w-full h-8 rounded-lg border border-slate-200/85 dark:border-white/12 bg-slate-50 dark:bg-[#3A3A3C] px-2.5 py-1 text-xs font-semibold text-slate-800 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                      >
                        <option value="all">Tất cả kiểu lịch</option>
                        <option value="fixed">Cố định</option>
                        <option value="visiting">Thỉnh giảng</option>
                      </select>
                    </div>

                    <div
                      role="tablist"
                      aria-label="Lọc theo trạng thái môn học"
                      className="grid grid-cols-3 rounded-xl border border-slate-200/80 dark:border-white/10 bg-slate-200/85 dark:bg-[#1C1C1E] p-0.5 gap-1"
                    >
                      {(
                        [
                          { id: 'all', label: 'Tất cả' },
                          { id: 'teaching', label: 'Đang dạy' },
                          { id: 'finished', label: 'Đã hoàn thành' },
                        ] as const
                      ).map((st) => (
                        <button
                          key={st.id}
                          type="button"
                          role="tab"
                          aria-selected={courseStatusFilter === st.id}
                          onClick={() => setCourseStatusFilter(st.id)}
                          className={`rounded-lg py-1 px-1.5 text-[11.5px] sm:text-xs font-semibold leading-tight transition-colors whitespace-nowrap cursor-pointer ${
                            courseStatusFilter === st.id
                              ? 'bg-white dark:bg-[#3A3A3C] text-[#2563EB] dark:text-blue-400 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900 dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]'
                          }`}
                        >
                          {st.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Pinned Table Header Row for Theo Môn học */}
                  {courseStats.groups.length > 0 && (
                    <div className="overflow-hidden rounded-t-2xl border border-slate-200/85 dark:border-[#3F3F42] bg-slate-100 dark:bg-[#2C2C2E] shadow-[0_4px_10px_-6px_rgba(15,23,42,0.12)] dark:shadow-[0_4px_12px_-6px_rgba(0,0,0,0.45)]">
                      <table className="w-full table-fixed border-collapse text-left">
                        <thead>
                          <tr className="text-[11px] font-semibold text-slate-500 dark:text-[#A1A1AA]">
                            <th className="py-2.5 pl-3 pr-1.5 font-semibold">Môn học · Số lớp</th>
                            <th className="w-[106px] sm:w-[144px] py-2.5 px-1.5 text-right font-semibold whitespace-nowrap">
                              Tổng số tiết
                            </th>
                            <th className="w-[82px] sm:w-[112px] py-2.5 pl-1.5 pr-2.5 text-right font-semibold whitespace-nowrap">
                              Tiến độ
                            </th>
                          </tr>
                        </thead>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Scrollable Content Region */}
      <div
        className={`relative z-0 flex-1 min-h-0 overflow-y-auto overscroll-y-contain no-scrollbar touch-pan-y pb-[calc(max(env(safe-area-inset-bottom,0px),10px)_+_76px)] ${
          hasCourseTableHeader ? '' : 'pt-2.5'
        }`}
      >
        {isEmpty ? (
          <div className="animate-fade-in">
            {/* Clean Empty Notice */}
            {readOnly ? (
              <div className="glass-panel rounded-2xl border border-dashed border-slate-300/80 dark:border-white/15 bg-white/70 dark:bg-[#2C2C2E]/70 px-5 py-10 text-center space-y-1">
                <p className="text-sm font-semibold text-slate-700 dark:text-[#F4F4F5]">
                  Chưa có dữ liệu thống kê
                </p>
                <p className="text-xs text-slate-500 dark:text-[#A1A1AA] max-w-sm mx-auto leading-relaxed">
                  Chủ sở hữu lịch hiện chưa có dữ liệu lớp học hoặc buổi dạy để thống kê.
                </p>
              </div>
            ) : schools.length === 0 || availableAcademicYears.length === 0 ? (
              <div className="glass-panel rounded-2xl border border-dashed border-slate-300/80 dark:border-white/15 bg-white/70 dark:bg-[#2C2C2E]/70 px-5 py-10 text-center space-y-3">
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-slate-700 dark:text-[#F4F4F5]">
                    Chưa có dữ liệu Trường dạy / Năm học
                  </p>
                  <p className="text-xs text-slate-500 dark:text-[#A1A1AA] max-w-sm mx-auto leading-relaxed">
                    Vui lòng vào Cài đặt để thêm Trường dạy và Năm học, sau đó tạo lớp học để xem thống kê.
                  </p>
                </div>
                {onOpenSettings && (
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm shadow-blue-600/25 hover:bg-blue-700 active:scale-[0.98] transition-all cursor-pointer"
                  >
                    <Settings className="h-4 w-4" />
                    Mở Cài đặt
                  </button>
                )}
              </div>
            ) : (
              <div className="glass-panel rounded-2xl border border-dashed border-slate-300/80 dark:border-white/15 bg-white/70 dark:bg-[#2C2C2E]/70 px-5 py-10 text-center space-y-3">
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-slate-700 dark:text-[#F4F4F5]">
                    Chưa có dữ liệu thống kê
                  </p>
                  <p className="text-xs text-slate-500 dark:text-[#A1A1AA] max-w-sm mx-auto leading-relaxed">
                    Thêm lớp học để thống kê số tiết theo Trường dạy, Năm học và Tiến độ từng môn.
                  </p>
                </div>
                {onOpenCreateCourse && (
                  <button
                    type="button"
                    onClick={onOpenCreateCourse}
                    className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm shadow-blue-600/25 hover:bg-blue-700 active:scale-[0.98] transition-all cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                    Thêm lớp học mới
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <>
            {/* ================================================================= */}
            {/* PERSPECTIVE 1: THEO TRƯỜNG (SCROLLABLE TABLE)                     */}
            {/* ================================================================= */}
            {perspective === 'school' && (
              <div className="animate-fade-in">
                <div className="glass-panel overflow-hidden rounded-2xl border border-white/75 dark:border-white/12 bg-white/85 dark:bg-[#2C2C2E]/85">
                  <table className="w-full table-fixed text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200/75 dark:border-[#3F3F42] text-[11px] font-semibold text-slate-500 dark:text-[#A1A1AA] bg-slate-100/75 dark:bg-[#2C2C2E]/90">
                        <th className="py-2.5 pl-3.5 pr-2 font-semibold">Trường dạy</th>
                        <th className="w-[58px] sm:w-[80px] py-2.5 px-1.5 text-right font-semibold whitespace-nowrap">
                          Cố định
                        </th>
                        <th className="w-[74px] sm:w-[96px] py-2.5 px-1.5 text-right font-semibold whitespace-nowrap">
                          Thỉnh giảng
                        </th>
                        <th className="w-[68px] sm:w-[88px] py-2.5 pl-1.5 pr-3.5 text-right font-semibold whitespace-nowrap">
                          Tổng cộng
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/70 dark:divide-[#3F3F42] text-xs">
                      {schoolStats.rows.map((row) => (
                        <tr
                          key={row.school.id}
                          className="odd:bg-white/85 even:bg-slate-100/75 dark:odd:bg-[#2C2C2E]/85 dark:even:bg-[#3A3A3C]/85"
                        >
                          <td className="py-3 pl-3.5 pr-2">
                            <div className="min-w-0">
                              <span
                                className="block font-semibold text-slate-800 dark:text-[#F4F4F5] truncate"
                                style={{ color: row.school.color }}
                              >
                                {row.school.name}
                              </span>
                            </div>
                          </td>
                          <td className="py-3 px-1.5 text-right tabular-nums text-slate-600 dark:text-[#A1A1AA]">
                            {row.fixedPeriods}
                          </td>
                          <td className="py-3 px-1.5 text-right tabular-nums text-slate-600 dark:text-[#A1A1AA]">
                            {row.visitingPeriods}
                          </td>
                          <td className="py-3 pl-1.5 pr-3.5 text-right tabular-nums font-semibold text-slate-900 dark:text-[#F4F4F5]">
                            {row.totalPeriods}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-slate-200 dark:border-[#3F3F42] bg-blue-50/50 dark:bg-blue-950/30 text-xs font-semibold">
                        <td className="py-3 pl-3.5 pr-2 text-slate-900 dark:text-[#F4F4F5]">
                          {periodView === 'month'
                            ? `Tổng ${formatMonthLabel(statMonth)}`
                            : statSemester === 'all'
                            ? statYear === 'all'
                              ? 'Tổng tất cả năm học'
                              : `Tổng năm ${statYear}`
                            : `Tổng ${getSemesterLabel(statSemester)}`}
                          <span className="ml-1.5 text-[11px] font-normal text-slate-500 dark:text-[#A1A1AA] tabular-nums">
                            ({schoolStats.totalSessions} buổi)
                          </span>
                        </td>
                        <td className="py-3 px-1.5 text-right tabular-nums text-slate-800 dark:text-[#F4F4F5]">
                          {schoolStats.grandFixed}
                        </td>
                        <td className="py-3 px-1.5 text-right tabular-nums text-slate-800 dark:text-[#F4F4F5]">
                          {schoolStats.grandVisiting}
                        </td>
                        <td className="py-3 pl-1.5 pr-3.5 text-right tabular-nums text-blue-700 dark:text-blue-400">
                          {schoolStats.grandTotal}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            )}

            {/* ================================================================= */}
            {/* PERSPECTIVE 2: THEO NĂM HỌC (SCROLLABLE CARDS)                    */}
            {/* ================================================================= */}
            {perspective === 'year' && (
              <div className="space-y-3 animate-fade-in">
                {yearBreakdownList.map((yr) => (
                  <div
                    key={yr.year}
                    className="glass-panel overflow-hidden rounded-2xl border border-white/75 dark:border-white/12 bg-white/85 dark:bg-[#2C2C2E]/85"
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-slate-200/75 dark:border-[#3F3F42] bg-slate-100/75 dark:bg-[#2C2C2E]/90 px-3.5 py-2.5">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold tabular-nums text-slate-900 dark:text-[#F4F4F5]">
                          Năm học {yr.year}
                        </span>
                        {yr.isCurrent && (
                          <span className="rounded-lg bg-blue-50 dark:bg-blue-500/15 px-2 py-0.5 text-[10px] font-semibold text-blue-600 dark:text-blue-400">
                            Hiện tại
                          </span>
                        )}
                      </div>
                      <span className="text-xs font-medium tabular-nums text-slate-500 dark:text-[#A1A1AA]">
                        {yr.totalSessions} buổi · {countMode === 'taught_only' ? 'Đã dạy' : 'Tất cả'}
                      </span>
                    </div>

                    <table className="w-full table-fixed text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-100 dark:border-[#3F3F42] text-[11px] font-semibold text-slate-500 dark:text-[#A1A1AA]">
                          <th className="py-2 pl-3.5 pr-2 font-semibold">Học kỳ</th>
                          <th className="w-[58px] sm:w-[80px] py-2 px-1.5 text-right font-semibold whitespace-nowrap">
                            Cố định
                          </th>
                          <th className="w-[74px] sm:w-[96px] py-2 px-1.5 text-right font-semibold whitespace-nowrap">
                            Thỉnh giảng
                          </th>
                          <th className="w-[68px] sm:w-[88px] py-2 pl-1.5 pr-3.5 text-right font-semibold whitespace-nowrap">
                            Tổng
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-[#3F3F42] text-xs">
                        {yr.semesterRows.map((row) => {
                          const isCurrentSem = yr.isCurrent && row.semester.id === currentTerm.semester;
                          return (
                            <tr
                              key={row.semester.id}
                              className={isCurrentSem ? 'bg-blue-50/40 dark:bg-blue-950/20' : ''}
                            >
                              <td className="py-3 pl-3.5 pr-2">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="font-medium text-slate-800 dark:text-[#F4F4F5] truncate">
                                    {row.semester.label}
                                  </span>
                                  <span className="text-[11px] text-slate-400 dark:text-[#A1A1AA] tabular-nums shrink-0">
                                    ({row.sessionCount}b)
                                  </span>
                                </div>
                              </td>
                              <td className="py-3 px-1.5 text-right tabular-nums text-slate-600 dark:text-[#A1A1AA]">
                                {row.fixedPeriods}
                              </td>
                              <td className="py-3 px-1.5 text-right tabular-nums text-slate-600 dark:text-[#A1A1AA]">
                                {row.visitingPeriods}
                              </td>
                              <td className="py-3 pl-1.5 pr-3.5 text-right tabular-nums font-semibold text-slate-900 dark:text-[#F4F4F5]">
                                {row.totalPeriods}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="border-t border-slate-200 dark:border-[#3F3F42] bg-blue-50/50 dark:bg-blue-950/30 text-xs font-semibold">
                          <td className="py-3 pl-3.5 pr-2 text-slate-900 dark:text-[#F4F4F5]">
                            Tổng cả năm {yr.year}
                          </td>
                          <td className="py-3 px-1.5 text-right tabular-nums text-slate-800 dark:text-[#F4F4F5]">
                            {yr.grandFixed}
                          </td>
                          <td className="py-3 px-1.5 text-right tabular-nums text-slate-800 dark:text-[#F4F4F5]">
                            {yr.grandVisiting}
                          </td>
                          <td className="py-3 pl-1.5 pr-3.5 text-right tabular-nums text-blue-700 dark:text-blue-400">
                            {yr.grandTotal}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                ))}
              </div>
            )}

            {/* ================================================================= */}
            {/* PERSPECTIVE 3: THEO MÔN HỌC (SCROLLABLE SUBJECT ROWS)             */}
            {/* ================================================================= */}
            {perspective === 'course' && (
              <div className="animate-fade-in">
                {courseStats.groups.length > 0 ? (
                  <div className="overflow-hidden rounded-b-2xl border-x border-b border-slate-200/85 dark:border-white/12 bg-white/90 dark:bg-[#2C2C2E]/90 shadow-[0_6px_24px_-6px_rgba(15,23,42,0.07)] dark:shadow-[0_8px_28px_-6px_rgba(0,0,0,0.38)]">
                    <table className="w-full table-fixed border-collapse text-left">
                      <colgroup>
                        <col />
                        <col className="w-[106px] sm:w-[144px]" />
                        <col className="w-[82px] sm:w-[112px]" />
                      </colgroup>
                      <tbody>
                        {courseStats.groups.map((group, groupIdx) => {
                          const isExpanded = Boolean(expandedCourseGroups[group.key]);
                          const isAlt = groupIdx % 2 === 1;
                          const rowBgClass = isAlt
                            ? 'bg-slate-100/75 dark:bg-[#3A3A3C]/85'
                            : 'bg-white/85 dark:bg-[#2C2C2E]/85';
                          const isLastGroup = groupIdx === courseStats.groups.length - 1;

                          const toggleExpand = () => {
                            setExpandedCourseGroups((prev) => ({
                              ...prev,
                              [group.key]: !prev[group.key],
                            }));
                          };

                          return (
                            <React.Fragment key={group.key}>
                              <tr
                                role="button"
                                tabIndex={0}
                                aria-expanded={isExpanded}
                                onClick={toggleExpand}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    toggleExpand();
                                  }
                                }}
                                className={`group cursor-pointer transition-colors hover:bg-slate-200/55 active:bg-blue-50/70 dark:hover:bg-[#48484A]/80 dark:active:bg-blue-950/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 ${rowBgClass} ${
                                  !isLastGroup || isExpanded
                                    ? 'border-b border-slate-200/70 dark:border-[#3F3F42]'
                                    : ''
                                }`}
                              >
                                {/* Col 1: Tên môn học (in đậm) + Tổng số lớp */}
                                <td className="py-3 pl-3 pr-1.5 align-middle">
                                  <div className="min-w-0">
                                    <div className="text-[13px] sm:text-sm font-bold leading-snug text-slate-900 dark:text-[#F4F4F5] line-clamp-2">
                                      {group.name}
                                    </div>
                                    <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] leading-tight text-slate-500 dark:text-[#A1A1AA]">
                                      <span className="font-semibold text-[#2563EB] dark:text-blue-400 tabular-nums">
                                        {group.classCount} lớp
                                      </span>
                                      {group.uniqueSchools.length > 0 && (
                                        <>
                                          <span aria-hidden="true">·</span>
                                          <span className="truncate">
                                            {group.uniqueSchools.map((sc, idx) => (
                                              <React.Fragment key={sc.id}>
                                                {idx > 0 && (
                                                  <span className="text-slate-400 dark:text-[#A1A1AA]">
                                                    ,{' '}
                                                  </span>
                                                )}
                                                <span className="font-semibold" style={{ color: sc.color }}>
                                                  {sc.name.replace(/^Trường\s+/i, '')}
                                                </span>
                                              </React.Fragment>
                                            ))}
                                          </span>
                                        </>
                                      )}
                                    </div>
                                  </div>
                                </td>

                                {/* Col 2: Tổng số tiết (cộng dồn + tách nhỏ Cố định / Thỉnh giảng) */}
                                <td className="py-3 px-1.5 align-middle text-right tabular-nums">
                                  <div className="text-xs font-bold text-slate-900 dark:text-[#F4F4F5] whitespace-nowrap">
                                    {group.taughtPeriods}/{group.totalPeriods} tiết
                                  </div>
                                  <div className="mt-0.5 flex flex-wrap items-center justify-end gap-x-1.5 gap-y-0.5 text-[10.5px] leading-tight text-slate-500 dark:text-[#A1A1AA]">
                                    {group.fixedTotal > 0 && (
                                      <span className="whitespace-nowrap">
                                        CĐ {group.fixedTaught}/{group.fixedTotal}
                                      </span>
                                    )}
                                    {group.fixedTotal > 0 && group.visitingTotal > 0 && (
                                      <span aria-hidden="true">·</span>
                                    )}
                                    {group.visitingTotal > 0 && (
                                      <span className="whitespace-nowrap">
                                        TG {group.visitingTaught}/{group.visitingTotal}
                                      </span>
                                    )}
                                  </div>
                                </td>

                                {/* Col 3: Tiến độ chung (%) + thanh #2563EB + Expand Chevron */}
                                <td className="py-3 pl-1.5 pr-2.5 align-middle text-right tabular-nums">
                                  <div className="flex items-center justify-end gap-1.5">
                                    <div className="flex-1 min-w-0">
                                      <div className="text-xs font-bold text-[#2563EB] dark:text-blue-400 whitespace-nowrap">
                                        {group.percent}%
                                      </div>
                                      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-[#3A3A3C]">
                                        <div
                                          className="h-full rounded-full bg-[#2563EB] transition-all duration-300"
                                          style={{ width: `${group.percent}%` }}
                                        />
                                      </div>
                                    </div>
                                    <ChevronDown
                                      className={`h-4 w-4 shrink-0 text-slate-400 dark:text-[#A1A1AA] transition-transform duration-200 ${
                                        isExpanded ? 'rotate-180 text-[#2563EB] dark:text-blue-400' : ''
                                      }`}
                                      aria-hidden="true"
                                    />
                                  </div>
                                </td>
                              </tr>

                              {/* Expandable Child Class List */}
                              {isExpanded && (
                                <tr
                                  className={`bg-slate-50/75 dark:bg-[#1C1C1E]/55 ${
                                    !isLastGroup ? 'border-b border-slate-200/80 dark:border-[#3F3F42]' : ''
                                  }`}
                                >
                                  <td colSpan={3} className="p-0">
                                    <div className="divide-y divide-slate-200/60 dark:divide-white/8">
                                      {group.classes.map(({ course, school, progress, term }) => {
                                        const shortSchool =
                                          school?.name.replace(/^Trường\s+/i, '') ?? 'Chưa phân trường';
                                        const typeShort = course.scheduleType === 'fixed' ? 'CĐ' : 'TG';
                                        const termLabel = formatTermShort(term.academicYear, term.semester);

                                        return (
                                          <button
                                            key={course.id}
                                            type="button"
                                            onClick={() => onOpenCourseDetail?.(course.id)}
                                            className="flex w-full min-h-[48px] items-center justify-between gap-2.5 pl-5 pr-2.5 py-2.5 text-left transition-colors hover:bg-blue-50/60 active:bg-blue-100/70 dark:hover:bg-white/5 dark:active:bg-blue-950/35 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
                                          >
                                            <div className="min-w-0 flex-1">
                                              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs leading-snug">
                                                <span className="font-semibold text-slate-900 dark:text-[#F4F4F5]">
                                                  {course.classCode}
                                                </span>
                                                <span
                                                  className="text-slate-300 dark:text-[#3F3F42]"
                                                  aria-hidden="true"
                                                >
                                                  ·
                                                </span>
                                                <span
                                                  className="truncate font-semibold text-slate-600 dark:text-[#A1A1AA]"
                                                  style={
                                                    school?.color ? { color: school.color } : undefined
                                                  }
                                                >
                                                  {shortSchool}
                                                </span>
                                                <span
                                                  className="text-slate-300 dark:text-[#3F3F42]"
                                                  aria-hidden="true"
                                                >
                                                  ·
                                                </span>
                                                <span className="text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA] tabular-nums whitespace-nowrap">
                                                  {termLabel} ({typeShort})
                                                </span>
                                              </div>
                                            </div>

                                            <div className="flex items-center gap-2 shrink-0 tabular-nums">
                                              <div className="text-right">
                                                <div className="text-[11px] font-semibold text-slate-800 dark:text-[#F4F4F5] whitespace-nowrap">
                                                  {progress.taughtPeriods}/{course.totalPeriods}t ·{' '}
                                                  <span className="text-[#2563EB] dark:text-blue-400">
                                                    {progress.percent}%
                                                  </span>
                                                </div>
                                                <div className="mt-1 h-1 w-16 overflow-hidden rounded-full bg-slate-200/80 dark:bg-[#3A3A3C] ml-auto">
                                                  <div
                                                    className="h-full rounded-full bg-[#2563EB] transition-all duration-300"
                                                    style={{ width: `${progress.percent}%` }}
                                                  />
                                                </div>
                                              </div>
                                              <ChevronRight
                                                className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-[#A1A1AA]"
                                                aria-hidden="true"
                                              />
                                            </div>
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="glass-panel rounded-2xl border border-dashed border-slate-300/80 dark:border-white/15 bg-white/65 dark:bg-[#2C2C2E]/65 px-4 py-10 text-center space-y-2">
                    <p className="text-sm font-medium text-slate-600 dark:text-[#F4F4F5]">
                      Chưa có môn học nào phù hợp
                    </p>
                    <p className="text-xs text-slate-400 dark:text-[#A1A1AA]">
                      Thử đổi bộ lọc Năm học, Học kỳ, Trường, Kiểu lịch hoặc Trạng thái.
                    </p>
                    {(courseYear !== 'all' ||
                      statSemester !== 'all' ||
                      courseSchoolFilter !== 'all' ||
                      courseTypeFilter !== 'all' ||
                      courseStatusFilter !== 'all') &&
                      courses.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setCourseYear('all');
                            onStatSemesterChange('all');
                            setCourseSchoolFilter('all');
                            setCourseTypeFilter('all');
                            setCourseStatusFilter('all');
                          }}
                          className="mt-1 inline-flex min-h-[36px] items-center rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 px-3 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-100 dark:hover:bg-blue-950/60 cursor-pointer"
                        >
                          Đặt lại tất cả bộ lọc
                        </button>
                      )}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
