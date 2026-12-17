import React, { useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Clock } from 'lucide-react';
import type { Course, School, SemesterType, TeachingSession } from '../types/schedule';
import {
  getCourseAcademicTerm,
  getCurrentSystemAcademicTerm,
  getSemesterLabel,
  getSessionAcademicTerm,
  SEMESTER_OPTIONS,
} from '../utils/academic';
import { formatMonthLabel, getCurrentMinutes, getTodayISO, shiftMonthKey } from '../utils/date';
import { getCourseProgress, isSessionTaught } from '../utils/scheduleEngine';

type StatsPerspective = 'school' | 'year' | 'course';

interface StatsTabProps {
  schools: School[];
  courses: Course[];
  sessions: TeachingSession[];
  availableAcademicYears: string[];
  statYear: string;
  onStatYearChange: (year: string) => void;
  statSemester: 'all' | SemesterType;
  onStatSemesterChange: (semester: 'all' | SemesterType) => void;
  onOpenCourseDetail?: (courseId: string) => void;
}

export const StatsTab: React.FC<StatsTabProps> = ({
  schools,
  courses,
  sessions,
  availableAcademicYears,
  statYear,
  onStatYearChange,
  statSemester,
  onStatSemesterChange,
  onOpenCourseDetail,
}) => {
  const todayISO = getTodayISO();
  const nowMinutes = getCurrentMinutes();
  const currentTerm = useMemo(() => getCurrentSystemAcademicTerm(), []);

  const [perspective, setPerspective] = useState<StatsPerspective>('school');
  const [periodView, setPeriodView] = useState<'month' | 'term'>('term');
  const [statMonth, setStatMonth] = useState(todayISO.slice(0, 7));
  const [countMode, setCountMode] = useState<'taught_only' | 'all_scheduled'>('taught_only');
  const [yearPerspectiveSelection, setYearPerspectiveSelection] = useState<string>(statYear);
  const [courseYear, setCourseYear] = useState<string>(statYear);

  React.useEffect(() => {
    setYearPerspectiveSelection((prev) =>
      prev === 'all' || availableAcademicYears.includes(prev) ? prev : statYear
    );
  }, [statYear, availableAcademicYears]);

  const schoolMap = useMemo(() => new Map(schools.map((s) => [s.id, s])), [schools]);
  const courseMap = useMemo(() => new Map(courses.map((c) => [c.id, c])), [courses]);

  const yearOptions = useMemo(() => {
    const set = new Set(availableAcademicYears);
    if (statYear) set.add(statYear);
    set.add(currentTerm.academicYear);
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [availableAcademicYears, statYear, currentTerm.academicYear]);

  // 1. Perspective: Theo Trường
  const schoolStats = useMemo(() => {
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

  // 3. Perspective: Theo Môn học
  const courseStats = useMemo(() => {
    const filtered = courses.filter((c) => {
      const term = getCourseAcademicTerm(c);
      if (courseYear !== 'all' && term.academicYear !== courseYear) return false;
      if (statSemester !== 'all' && term.semester !== statSemester) return false;
      return true;
    });

    const items = filtered.map((course) => {
      const school = schoolMap.get(course.schoolId);
      const progress = getCourseProgress(course, sessions);
      return { course, school, progress };
    });

    const finishedCount = items.filter((i) => i.progress.isFinished).length;
    const totalTaught = items.reduce((sum, i) => sum + i.progress.taughtPeriods, 0);
    const totalPlanned = items.reduce((sum, i) => sum + i.course.totalPeriods, 0);

    return {
      items,
      finishedCount,
      inProgressCount: items.filter((i) => !i.progress.isFinished && i.progress.taughtPeriods > 0).length,
      totalTaught,
      totalPlanned,
    };
  }, [courses, sessions, schoolMap, courseYear, statSemester]);

  return (
    <div className="space-y-4 pb-8">
      {/* Top Heading + Count Mode (for School & Year perspectives) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-[#F4F4F5]">
            Thống kê giờ giảng
          </h2>
          <p className="text-[11px] text-slate-500 dark:text-[#A1A1AA] tabular-nums">
            Hiện tại: {currentTerm.academicYear} · {getSemesterLabel(currentTerm.semester)}
          </p>
        </div>

        {perspective !== 'course' && (
          <div className="inline-grid grid-cols-2 rounded-2xl border border-white/60 dark:border-white/10 bg-slate-200/55 dark:bg-[#2C2C2E]/70 backdrop-blur-lg p-1 shadow-[inset_0_1px_2px_rgba(15,23,42,0.06)]">
            <button
              type="button"
              onClick={() => setCountMode('taught_only')}
              className={`min-h-[32px] rounded-xl px-2.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                countMode === 'taught_only'
                  ? 'bg-white/95 dark:bg-[#3A3A3C]/95 text-blue-600 dark:text-blue-400 shadow-sm'
                  : 'text-slate-600 dark:text-[#A1A1AA]'
              }`}
            >
              Đã dạy
            </button>
            <button
              type="button"
              onClick={() => setCountMode('all_scheduled')}
              className={`min-h-[32px] rounded-xl px-2.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                countMode === 'all_scheduled'
                  ? 'bg-white/95 dark:bg-[#3A3A3C]/95 text-blue-600 dark:text-blue-400 shadow-sm'
                  : 'text-slate-600 dark:text-[#A1A1AA]'
              }`}
            >
              Cả lịch
            </button>
          </div>
        )}
      </div>

      {/* 3-Perspective Segment Filter */}
      <div
        role="tablist"
        aria-label="Góc nhìn thống kê"
        className="grid w-full grid-cols-3 rounded-2xl border border-white/60 dark:border-white/10 bg-slate-200/55 dark:bg-[#2C2C2E]/70 backdrop-blur-lg p-1 shadow-[inset_0_1px_2px_rgba(15,23,42,0.06)]"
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
              className={`min-h-[38px] rounded-xl px-2 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'bg-white/95 dark:bg-[#3A3A3C]/95 text-blue-600 dark:text-blue-400 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* ================================================================= */}
      {/* PERSPECTIVE 1: THEO TRƯỜNG                                        */}
      {/* ================================================================= */}
      {perspective === 'school' && (
        <div className="space-y-3.5 animate-fade-in">
          {/* Month vs Term Switcher + Period Navigator */}
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="inline-grid grid-cols-2 rounded-2xl border border-white/60 dark:border-white/10 bg-slate-200/55 dark:bg-[#2C2C2E]/70 backdrop-blur-lg p-1 shadow-[inset_0_1px_2px_rgba(15,23,42,0.06)] self-start">
              <button
                type="button"
                onClick={() => setPeriodView('term')}
                className={`min-h-[32px] rounded-xl px-3 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  periodView === 'term'
                    ? 'bg-white/95 dark:bg-[#3A3A3C]/95 text-blue-600 dark:text-blue-400 shadow-sm'
                    : 'text-slate-600 dark:text-[#A1A1AA]'
                }`}
              >
                Theo Học kỳ
              </button>
              <button
                type="button"
                onClick={() => setPeriodView('month')}
                className={`min-h-[32px] rounded-xl px-3 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  periodView === 'month'
                    ? 'bg-white/95 dark:bg-[#3A3A3C]/95 text-blue-600 dark:text-blue-400 shadow-sm'
                    : 'text-slate-600 dark:text-[#A1A1AA]'
                }`}
              >
                Theo Tháng
              </button>
            </div>

            {periodView === 'month' ? (
              <div className="flex items-center justify-between gap-2 sm:min-w-[220px]">
                <button
                  type="button"
                  onClick={() => setStatMonth(shiftMonthKey(statMonth, -1))}
                  aria-label="Tháng trước"
                  className="glass-panel flex h-10 w-10 items-center justify-center rounded-xl border border-white/75 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 text-slate-600 dark:text-[#A1A1AA] hover:bg-white/95 dark:hover:bg-[#3A3A3C]/85 cursor-pointer"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="text-sm font-semibold text-slate-800 dark:text-[#F4F4F5] tabular-nums">
                  {formatMonthLabel(statMonth)}
                </span>
                <button
                  type="button"
                  onClick={() => setStatMonth(shiftMonthKey(statMonth, 1))}
                  aria-label="Tháng sau"
                  className="glass-panel flex h-10 w-10 items-center justify-center rounded-xl border border-white/75 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 text-slate-600 dark:text-[#A1A1AA] hover:bg-white/95 dark:hover:bg-[#3A3A3C]/85 cursor-pointer"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2 flex-1 sm:max-w-md">
                <select
                  value={statYear}
                  onChange={(e) => onStatYearChange(e.target.value)}
                  aria-label="Chọn năm học thống kê"
                  className="w-full min-h-[40px] rounded-xl border border-white/75 dark:border-white/12 bg-white/75 dark:bg-[#3A3A3C]/75 backdrop-blur-md px-3 text-xs font-semibold tabular-nums text-slate-800 dark:text-[#F4F4F5] shadow-xs focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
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
                  className="w-full min-h-[40px] rounded-xl border border-white/75 dark:border-white/12 bg-white/75 dark:bg-[#3A3A3C]/75 backdrop-blur-md px-3 text-xs font-semibold text-slate-800 dark:text-[#F4F4F5] shadow-xs focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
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

          {/* Summary KPI Strip */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="glass-panel rounded-2xl border border-white/75 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 p-3">
              <p className="text-[11px] text-slate-500 dark:text-[#A1A1AA]">
                {countMode === 'taught_only' ? 'Đã dạy' : 'Tổng tiết'}
              </p>
              <p className="mt-1 text-xl font-bold text-blue-600 dark:text-blue-400 tabular-nums">
                {schoolStats.grandTotal}
              </p>
            </div>
            <div className="glass-panel rounded-2xl border border-white/75 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 p-3">
              <p className="text-[11px] text-slate-500 dark:text-[#A1A1AA]">Cố định</p>
              <p className="mt-1 text-xl font-bold text-slate-900 dark:text-[#F4F4F5] tabular-nums">
                {schoolStats.grandFixed}
              </p>
            </div>
            <div className="glass-panel rounded-2xl border border-white/75 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 p-3">
              <p className="text-[11px] text-slate-500 dark:text-[#A1A1AA]">Thỉnh giảng</p>
              <p className="mt-1 text-xl font-bold text-slate-900 dark:text-[#F4F4F5] tabular-nums">
                {schoolStats.grandVisiting}
              </p>
            </div>
          </div>

          {/* School Breakdown Table */}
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
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: row.school.color }}
                        />
                        <span className="font-medium text-slate-800 dark:text-[#F4F4F5] truncate">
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
                      ? `Tổng năm ${statYear}`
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
      {/* PERSPECTIVE 2: THEO NĂM HỌC                                       */}
      {/* ================================================================= */}
      {perspective === 'year' && (
        <div className="space-y-3.5 animate-fade-in">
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
              className="min-h-[40px] rounded-xl border border-white/75 dark:border-white/12 bg-white/75 dark:bg-[#3A3A3C]/75 backdrop-blur-md px-3 text-xs font-semibold tabular-nums text-slate-800 dark:text-[#F4F4F5] shadow-xs focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  Năm học {y}{y === currentTerm.academicYear ? ' (Hiện tại)' : ''}
                </option>
              ))}
              <option value="all">Tất cả năm học ({yearOptions.length})</option>
            </select>
          </div>

          <div className="space-y-4">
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
                    {yr.totalSessions} buổi · {countMode === 'taught_only' ? 'Đã dạy' : 'Cả lịch'}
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
        </div>
      )}

      {/* ================================================================= */}
      {/* PERSPECTIVE 3: THEO MÔN HỌC                                       */}
      {/* ================================================================= */}
      {perspective === 'course' && (
        <div className="space-y-3.5 animate-fade-in">
          {/* Term Filter */}
          <div className="grid grid-cols-2 gap-2.5">
            <select
              value={courseYear}
              onChange={(e) => {
                const val = e.target.value;
                setCourseYear(val);
                if (val !== 'all') onStatYearChange(val);
              }}
              aria-label="Lọc môn học theo năm học"
              className="w-full min-h-[40px] rounded-xl border border-white/75 dark:border-white/12 bg-white/75 dark:bg-[#3A3A3C]/75 backdrop-blur-md px-3 text-xs font-semibold tabular-nums text-slate-800 dark:text-[#F4F4F5] shadow-xs focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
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
              className="w-full min-h-[40px] rounded-xl border border-white/75 dark:border-white/12 bg-white/75 dark:bg-[#3A3A3C]/75 backdrop-blur-md px-3 text-xs font-semibold text-slate-800 dark:text-[#F4F4F5] shadow-xs focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              <option value="all">Cả năm học (Tất cả HK)</option>
              {SEMESTER_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Summary Strip */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="glass-panel rounded-2xl border border-white/75 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 p-3">
              <p className="text-[11px] text-slate-500 dark:text-[#A1A1AA]">Tổng môn</p>
              <p className="mt-1 text-xl font-bold text-slate-900 dark:text-[#F4F4F5] tabular-nums">
                {courseStats.items.length}
              </p>
            </div>
            <div className="glass-panel rounded-2xl border border-white/75 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 p-3">
              <p className="text-[11px] text-slate-500 dark:text-[#A1A1AA]">Hoàn thành</p>
              <p className="mt-1 text-xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                {courseStats.finishedCount}
              </p>
            </div>
            <div className="glass-panel rounded-2xl border border-white/75 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 p-3">
              <p className="text-[11px] text-slate-500 dark:text-[#A1A1AA]">Tiết đã dạy</p>
              <p className="mt-1 text-lg sm:text-xl font-bold text-blue-600 dark:text-blue-400 tabular-nums">
                {courseStats.totalTaught}
                <span className="text-xs font-medium text-slate-400 dark:text-[#A1A1AA]">
                  /{courseStats.totalPlanned}
                </span>
              </p>
            </div>
          </div>

          {/* Course Progress Table */}
          {courseStats.items.length > 0 ? (
            <div className="glass-panel overflow-hidden rounded-2xl border border-white/75 dark:border-white/12 bg-white/85 dark:bg-[#2C2C2E]/85">
              <table className="w-full table-fixed border-collapse text-left">
                <thead>
                  <tr className="border-b border-slate-200/75 dark:border-[#3F3F42] bg-slate-100/75 dark:bg-[#2C2C2E]/90 text-[11px] font-semibold text-slate-500 dark:text-[#A1A1AA]">
                    <th className="py-2.5 pl-3 pr-1.5 font-semibold">Môn · Lớp · Trường</th>
                    <th className="w-[68px] sm:w-[92px] py-2.5 px-1.5 text-right font-semibold whitespace-nowrap">
                      Đã dạy
                    </th>
                    <th className="w-[92px] sm:w-[112px] py-2.5 pl-1 pr-3 text-right font-semibold whitespace-nowrap">
                      Trạng thái
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-[#3F3F42]">
                  {courseStats.items.map(({ course, school, progress }) => {
                    const isFinished = progress.isFinished;
                    const isInProgress = !isFinished && progress.taughtPeriods > 0;
                    const shortSchool =
                      school?.name.replace(/^Trường\s+/i, '') ?? 'Chưa phân trường';

                    return (
                      <tr
                        key={course.id}
                        role={onOpenCourseDetail ? 'button' : undefined}
                        tabIndex={onOpenCourseDetail ? 0 : undefined}
                        onClick={onOpenCourseDetail ? () => onOpenCourseDetail(course.id) : undefined}
                        onKeyDown={
                          onOpenCourseDetail
                            ? (e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  onOpenCourseDetail(course.id);
                                }
                              }
                            : undefined
                        }
                        className={`odd:bg-white/85 even:bg-slate-100/75 dark:odd:bg-[#2C2C2E]/85 dark:even:bg-[#3A3A3C]/85 ${
                          onOpenCourseDetail
                            ? 'cursor-pointer transition-colors hover:bg-slate-200/55 active:bg-blue-50/70 dark:hover:bg-[#48484A]/80 dark:active:bg-blue-950/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500'
                            : ''
                        }`}
                      >
                        <td className="py-3 pl-3 pr-1.5 align-middle">
                          <div className="min-w-0">
                            <div className="text-[13px] font-semibold leading-snug text-slate-900 dark:text-[#F4F4F5] line-clamp-2">
                              {course.name}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-1 gap-y-0.5 text-[11px] leading-tight text-slate-500 dark:text-[#A1A1AA]">
                              <span
                                className="h-2 w-2 rounded-full shrink-0"
                                style={{ backgroundColor: school?.color ?? '#2563EB' }}
                                aria-hidden="true"
                              />
                              <span className="font-semibold text-slate-700 dark:text-[#F4F4F5]">
                                {course.classCode}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="truncate">{shortSchool}</span>
                            </div>
                          </div>
                        </td>

                        <td className="py-3 px-1.5 align-middle text-right tabular-nums">
                          <div className="text-xs font-semibold text-slate-900 dark:text-[#F4F4F5] whitespace-nowrap">
                            {progress.taughtPeriods}/{course.totalPeriods}
                          </div>
                          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-[#3A3A3C]">
                            <div
                              className={`h-full rounded-full transition-all duration-300 ${
                                isFinished ? 'bg-emerald-500' : 'bg-[#2563EB]'
                              }`}
                              style={{ width: `${progress.percent}%` }}
                            />
                          </div>
                        </td>

                        <td className="py-3 pl-1 pr-3 align-middle text-right">
                          {isFinished ? (
                            <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200/80 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300 whitespace-nowrap">
                              <Check className="h-3 w-3 shrink-0 stroke-[2.5]" aria-hidden="true" />
                              Hoàn thành
                            </span>
                          ) : isInProgress ? (
                            <span className="inline-flex items-center gap-1 rounded-lg border border-blue-200/80 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300 whitespace-nowrap">
                              <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                              Đang dạy
                            </span>
                          ) : (
                            <span className="inline-flex items-center rounded-lg border border-slate-200/80 bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-600 dark:border-[#3F3F42] dark:bg-[#3A3A3C] dark:text-[#A1A1AA] whitespace-nowrap">
                              Chưa dạy
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="glass-panel rounded-2xl border border-dashed border-slate-300/80 dark:border-white/15 bg-white/65 dark:bg-[#2C2C2E]/65 px-4 py-10 text-center space-y-1.5">
              <p className="text-sm font-medium text-slate-600 dark:text-[#F4F4F5]">
                Chưa có môn học nào trong học kỳ này
              </p>
              <p className="text-xs text-slate-400 dark:text-[#A1A1AA]">
                Chọn Năm học hoặc Học kỳ khác để xem thống kê chi tiết theo môn.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
