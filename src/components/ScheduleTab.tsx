import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Plus, Settings } from 'lucide-react';
import type { CalendarMode, Course, School, TeachingSession } from '../types/schedule';
import {
  addDays,
  formatDateWithDay,
  formatMonthLabel,
  formatShortDate,
  getCurrentMinutes,
  getMonthGridDates,
  getTodayISO,
  getWeekDays,
  shiftMonthKey,
  timeToMinutes,
} from '../utils/date';
import {
  getDayLabel,
  getShiftBadgeClass,
  getShiftDotColor,
} from '../utils/periods';
import { getDayConflictingSessions } from '../utils/conflicts';
import { SessionCard } from './SessionCard';
import { SessionTable } from './SessionTable';

export interface ScheduleExternalSwipeBridge {
  onOuterTouchStart: (e: React.TouchEvent<HTMLElement>) => void;
  onOuterTouchMove: (e: React.TouchEvent<HTMLElement>) => void;
  onOuterTouchEnd: (e: React.TouchEvent<HTMLElement>) => void;
  onOuterTouchCancel: () => void;
}

interface ScheduleTabProps {
  mode: CalendarMode;
  onModeChange: (mode: CalendarMode) => void;
  weekStart: string;
  onWeekStartChange: (nextMonday: string) => void;
  monthKey: string;
  onMonthKeyChange: (nextMonthKey: string) => void;
  selectedDate: string;
  onSelectedDateChange: (iso: string) => void;
  schools: School[];
  courses: Course[];
  sessions: TeachingSession[];
  availableAcademicYears: string[];
  onSelectSession: (session: TeachingSession) => void;
  onScheduleMakeup?: (session: TeachingSession) => void;
  onOpenDayConflicts: (dateISO: string) => void;
  onOpenQuickAdd: (prefillDate?: string) => void;
  onOpenCreateCourse: () => void;
  onOpenSettings: () => void;
  readOnly?: boolean;
  modalOpen?: boolean;
  isActive?: boolean;
  scheduleCommand?: { seq: number; targetDate: string } | null;
  innerSwipeClaimedRef?: React.MutableRefObject<boolean>;
  externalSwipeBridgeRef?: React.MutableRefObject<ScheduleExternalSwipeBridge | null>;
}

const WEEKDAY_HEADERS = [1, 2, 3, 4, 5, 6, 0];

export const ScheduleTab: React.FC<ScheduleTabProps> = ({
  mode,
  onModeChange,
  weekStart,
  onWeekStartChange,
  monthKey,
  onMonthKeyChange,
  selectedDate,
  onSelectedDateChange,
  schools,
  courses,
  sessions,
  availableAcademicYears,
  onSelectSession,
  onScheduleMakeup,
  onOpenDayConflicts,
  onOpenQuickAdd,
  onOpenCreateCourse,
  onOpenSettings,
  readOnly = false,
  modalOpen = false,
  isActive = true,
  scheduleCommand = null,
  innerSwipeClaimedRef,
  externalSwipeBridgeRef,
}) => {
  const todayISO = getTodayISO();
  const currentMins = getCurrentMinutes();

  const schoolMap = useMemo(() => new Map(schools.map((s) => [s.id, s])), [schools]);
  const courseMap = useMemo(() => new Map(courses.map((c) => [c.id, c])), [courses]);

  const courseActiveCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of sessions) {
      if (s.courseId && s.status !== 'off') {
        counts.set(s.courseId, (counts.get(s.courseId) ?? 0) + 1);
      }
    }
    return counts;
  }, [sessions]);

  const sessionsByDate = useMemo(() => {
    const map = new Map<string, TeachingSession[]>();
    for (const s of sessions) {
      const list = map.get(s.date) ?? [];
      list.push(s);
      map.set(s.date, list);
    }
    return map;
  }, [sessions]);

  const todaySessions = useMemo(() => sessionsByDate.get(todayISO) ?? [], [sessionsByDate, todayISO]);

  // Identify next upcoming session today
  const nextUpcomingTodayId = useMemo(() => {
    const activeToday = todaySessions.filter((s) => s.status !== 'off');
    const upcoming = activeToday.find((s) => timeToMinutes(s.endTime) >= currentMins);
    return upcoming?.id ?? activeToday[0]?.id ?? null;
  }, [todaySessions, currentMins]);

  const weekDays = useMemo(() => getWeekDays(weekStart), [weekStart]);
  const monthGrid = useMemo(() => getMonthGridDates(monthKey), [monthKey]);
  const selectedDaySessions = useMemo(
    () => sessionsByDate.get(selectedDate) ?? [],
    [sessionsByDate, selectedDate]
  );
  const selectedDayConflicts = useMemo(
    () => getDayConflictingSessions(selectedDaySessions),
    [selectedDaySessions]
  );

  const renderSessionCard = (session: TeachingSession, highlightUpcoming = false) => {
    const course = session.courseId ? courseMap.get(session.courseId) : undefined;
    const totalSessions = session.courseId ? courseActiveCounts.get(session.courseId) : undefined;
    return (
      <SessionCard
        key={session.id}
        session={session}
        course={course}
        school={schoolMap.get(session.schoolId)}
        totalSessions={totalSessions}
        totalCoursePeriods={course?.totalPeriods}
        highlightUpcoming={highlightUpcoming}
        onClick={() => onSelectSession(session)}
        onScheduleMakeup={onScheduleMakeup}
        readOnly={readOnly}
      />
    );
  };

  const thisWeekStart = useMemo(() => {
    const d = new Date();
    const dow = d.getDay();
    const diff = dow === 0 ? -6 : 1 - dow;
    d.setDate(d.getDate() + diff);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }, []);

  const viewportRef = useRef<HTMLDivElement>(null);
  const weekPaneRef = useRef<HTMLDivElement>(null);
  const weekScrollRef = useRef<HTMLDivElement>(null);
  const monthPaneRef = useRef<HTMLDivElement>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [dragOffsetPx, setDragOffsetPx] = useState(0);

  const activeHighlightedDate = useMemo(() => {
    if (!scheduleCommand?.targetDate) return null;
    return weekDays.includes(scheduleCommand.targetDate) ? scheduleCommand.targetDate : null;
  }, [scheduleCommand, weekDays]);

  useEffect(() => {
    if (!scheduleCommand?.targetDate || !isActive) return;
    const targetDate = scheduleCommand.targetDate;
    const timer = window.setTimeout(() => {
      if (mode === 'week') {
        const rowEl = weekScrollRef.current?.querySelector(
          `[data-schedule-date="${targetDate}"]`
        );
        if (rowEl instanceof HTMLElement) {
          rowEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      } else {
        const cellEl = monthPaneRef.current?.querySelector(
          `[data-month-date="${targetDate}"]`
        );
        if (cellEl instanceof HTMLElement) {
          cellEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }
    }, 130);
    return () => window.clearTimeout(timer);
  }, [scheduleCommand?.seq, scheduleCommand?.targetDate, isActive, modalOpen, mode, weekStart]);

  const gestureRef = useRef<{
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    startTime: number;
    axis: 'pending' | 'horizontal' | 'vertical' | 'ignored';
    paneWidth: number;
  } | null>(null);

  const hasScheduleData = courses.length > 0 || sessions.length > 0;

  // Cancel any in-progress drag cleanly if a modal opens or this tab becomes inactive
  useEffect(() => {
    if (!modalOpen && isActive) return;
    gestureRef.current = null;
    if (innerSwipeClaimedRef) innerSwipeClaimedRef.current = false;
    setIsDragging(false);
    setDragOffsetPx(0);
  }, [modalOpen, isActive, innerSwipeClaimedRef]);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (innerSwipeClaimedRef) innerSwipeClaimedRef.current = false;
    if (
      !isActive ||
      modalOpen ||
      !hasScheduleData ||
      e.touches.length !== 1 ||
      Boolean(document.querySelector('[aria-modal="true"]'))
    ) {
      gestureRef.current = null;
      return;
    }
    const active = document.activeElement;
    if (
      active instanceof HTMLInputElement ||
      active instanceof HTMLTextAreaElement ||
      active instanceof HTMLSelectElement ||
      (active instanceof HTMLElement && active.isContentEditable)
    ) {
      gestureRef.current = null;
      return;
    }
    const target = e.target as HTMLElement | null;
    if (target && target.closest('input, textarea, select, [contenteditable="true"]')) {
      gestureRef.current = null;
      return;
    }
    const touch = e.touches[0];
    const clientX = touch.clientX;
    const clientY = touch.clientY;
    // Ignore edge touches (< 20px) so OS back gestures on Android/iOS stay undisturbed
    if (clientX < 20 || clientX > window.innerWidth - 20) {
      gestureRef.current = null;
      return;
    }
    gestureRef.current = {
      startX: clientX,
      startY: clientY,
      lastX: clientX,
      lastY: clientY,
      startTime: Date.now(),
      axis: 'pending',
      paneWidth: viewportRef.current?.clientWidth || window.innerWidth,
    };
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || !isActive || modalOpen || e.touches.length !== 1) return;
    if (gesture.axis === 'vertical' || gesture.axis === 'ignored') return;

    const touch = e.touches[0];
    gesture.lastX = touch.clientX;
    gesture.lastY = touch.clientY;

    const deltaX = touch.clientX - gesture.startX;
    const deltaY = touch.clientY - gesture.startY;
    const absX = Math.abs(deltaX);
    const absY = Math.abs(deltaY);

    if (gesture.axis === 'pending') {
      if (absX < 10 && absY < 10) return;
      if (absX > absY * 1.5) {
        if (mode === 'month' && deltaX < 0) {
          // Left swipe on Month view yields to outer Tab Carousel (Tab 1 Month -> Tab 2)
          gesture.axis = 'ignored';
          if (innerSwipeClaimedRef) innerSwipeClaimedRef.current = false;
          return;
        }
        gesture.axis = 'horizontal';
        if (innerSwipeClaimedRef) innerSwipeClaimedRef.current = true;
        setIsDragging(true);
      } else {
        gesture.axis = 'vertical';
        if (innerSwipeClaimedRef) innerSwipeClaimedRef.current = false;
        return;
      }
    }

    if (gesture.axis !== 'horizontal') return;

    // Apply gentle rubber-band resistance on outer left edge (Week view); clamp Month drag >= 0
    let offset = deltaX;
    const maxSwipe = gesture.paneWidth;
    if (mode === 'week') {
      if (deltaX > 0) {
        offset = Math.min(44, deltaX * 0.22);
      } else {
        offset = Math.max(-maxSwipe, deltaX);
      }
    } else {
      offset = Math.max(0, Math.min(maxSwipe, deltaX));
    }
    setDragOffsetPx(offset);
  };

  const finishTouchGesture = (cancelled: boolean, touch?: React.Touch) => {
    const gesture = gestureRef.current;
    gestureRef.current = null;
    if (innerSwipeClaimedRef) innerSwipeClaimedRef.current = false;
    if (!gesture) return;

    const endX = touch ? touch.clientX : gesture.lastX;
    const endY = touch ? touch.clientY : gesture.lastY;
    const deltaX = endX - gesture.startX;
    const deltaY = endY - gesture.startY;
    const absDeltaX = Math.abs(deltaX);
    const absDeltaY = Math.abs(deltaY);
    const wasHorizontal = gesture.axis === 'horizontal';

    setIsDragging(false);
    setDragOffsetPx(0);

    if (cancelled || !isActive || modalOpen || !wasHorizontal) return;

    // Require |deltaX| >= 60px and |deltaX| > |deltaY| * 1.5
    const meetsThreshold = absDeltaX >= 60 && absDeltaX > absDeltaY * 1.5;
    if (!meetsThreshold) return;

    if (deltaX < 0 && mode === 'week') {
      onModeChange('month');
    } else if (deltaX > 0 && mode === 'month') {
      onModeChange('week');
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.changedTouches.length !== 1) {
      finishTouchGesture(true);
      return;
    }
    finishTouchGesture(false, e.changedTouches[0]);
  };

  const handleTouchCancel = () => {
    finishTouchGesture(true);
  };

  const outerHandlersRef = useRef<ScheduleExternalSwipeBridge>({
    onOuterTouchStart: () => {},
    onOuterTouchMove: () => {},
    onOuterTouchEnd: () => {},
    onOuterTouchCancel: () => {},
  });

  outerHandlersRef.current = {
    onOuterTouchStart: (e) => {
      if (viewportRef.current && e.target instanceof Node && viewportRef.current.contains(e.target)) {
        return;
      }
      handleTouchStart(e as React.TouchEvent<HTMLDivElement>);
    },
    onOuterTouchMove: (e) => {
      if (viewportRef.current && e.target instanceof Node && viewportRef.current.contains(e.target)) {
        return;
      }
      handleTouchMove(e as React.TouchEvent<HTMLDivElement>);
    },
    onOuterTouchEnd: (e) => {
      if (viewportRef.current && e.target instanceof Node && viewportRef.current.contains(e.target)) {
        return;
      }
      handleTouchEnd(e as React.TouchEvent<HTMLDivElement>);
    },
    onOuterTouchCancel: () => {
      finishTouchGesture(true);
    },
  };

  useEffect(() => {
    if (!externalSwipeBridgeRef) return;
    externalSwipeBridgeRef.current = {
      onOuterTouchStart: (e) => outerHandlersRef.current.onOuterTouchStart(e),
      onOuterTouchMove: (e) => outerHandlersRef.current.onOuterTouchMove(e),
      onOuterTouchEnd: (e) => outerHandlersRef.current.onOuterTouchEnd(e),
      onOuterTouchCancel: () => outerHandlersRef.current.onOuterTouchCancel(),
    };
    return () => {
      externalSwipeBridgeRef.current = null;
    };
  }, [externalSwipeBridgeRef]);

  const baseTranslatePercent = mode === 'week' ? 0 : -50;

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Pinned Top Mode Control Row (Opaque background so scrolling rows never bleed through) */}
      <div className="shrink-0 z-20 bg-slate-50 dark:bg-[#1C1C1E] pt-2.5 pb-2.5">
        <div className="flex items-center justify-between gap-2">
          <div
            className="inline-grid grid-cols-2 rounded-xl border border-slate-200/80 dark:border-white/10 bg-slate-200/85 dark:bg-[#2C2C2E] p-0.5 shadow-[inset_0_1px_2px_rgba(15,23,42,0.06)] w-full max-w-[228px]"
            role="tablist"
            aria-label="Chế độ xem lịch"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'week'}
              onClick={() => onModeChange('week')}
              className={`min-h-[32px] py-1.5 rounded-[10px] px-2.5 text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                mode === 'week'
                  ? 'bg-blue-600 text-white shadow-sm shadow-blue-600/25'
                  : 'text-slate-600 hover:text-slate-900 dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]'
              }`}
            >
              Theo Tuần
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'month'}
              onClick={() => onModeChange('month')}
              className={`min-h-[32px] py-1.5 rounded-[10px] px-2.5 text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                mode === 'month'
                  ? 'bg-blue-600 text-white shadow-sm shadow-blue-600/25'
                  : 'text-slate-600 hover:text-slate-900 dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5]'
              }`}
            >
              Theo Tháng
            </button>
          </div>

          {!readOnly && (
            <button
              type="button"
              onClick={() => onOpenQuickAdd(mode === 'month' ? selectedDate : todayISO)}
              className="inline-flex min-h-[34px] py-1.5 shrink-0 items-center gap-1 rounded-xl border border-slate-200/85 dark:border-white/12 bg-white dark:bg-[#2C2C2E] px-2.5 text-xs font-semibold text-blue-600 dark:text-blue-400 shadow-xs hover:bg-slate-50 dark:hover:bg-[#3A3A3C] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Thêm buổi
            </button>
          )}
        </div>
      </div>

      {courses.length === 0 && sessions.length === 0 ? (
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain no-scrollbar touch-pan-y pb-[calc(max(env(safe-area-inset-bottom,0px),10px)_+_76px)]">
          {readOnly ? (
          <div className="glass-panel rounded-2xl border border-dashed border-slate-300/80 dark:border-white/15 bg-white/70 dark:bg-[#2C2C2E]/70 px-5 py-12 text-center space-y-2">
            <CalendarDays className="mx-auto h-8 w-8 text-slate-300 dark:text-[#A1A1AA]/70" />
            <p className="text-sm font-semibold text-slate-700 dark:text-[#F4F4F5]">
              Chưa có lịch giảng dạy nào
            </p>
            <p className="text-xs text-slate-500 dark:text-[#A1A1AA] max-w-sm mx-auto leading-relaxed">
              Lịch chia sẻ từ chủ sở hữu hiện đang trống hoặc chưa có buổi dạy nào được tạo.
            </p>
          </div>
        ) : schools.length === 0 || availableAcademicYears.length === 0 ? (
          <div className="glass-panel rounded-2xl border border-dashed border-slate-300/80 dark:border-white/15 bg-white/70 dark:bg-[#2C2C2E]/70 px-5 py-12 text-center space-y-3">
            <CalendarDays className="mx-auto h-8 w-8 text-slate-300 dark:text-[#A1A1AA]/70" />
            <div className="space-y-1">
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
                trước khi tạo môn học và xếp lịch.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={onOpenSettings}
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm shadow-blue-600/25 hover:bg-blue-700 active:scale-[0.98] transition-all cursor-pointer"
              >
                <Settings className="h-4 w-4" />
                Mở Cài đặt
              </button>
            </div>
          </div>
        ) : (
          <div className="glass-panel rounded-2xl border border-dashed border-slate-300/80 dark:border-white/15 bg-white/70 dark:bg-[#2C2C2E]/70 px-5 py-12 text-center space-y-3">
            <CalendarDays className="mx-auto h-8 w-8 text-slate-300 dark:text-[#A1A1AA]/70" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-slate-700 dark:text-[#F4F4F5]">
                Chưa có lớp học nào
              </p>
              <p className="text-xs text-slate-500 dark:text-[#A1A1AA] max-w-sm mx-auto leading-relaxed">
                Hãy thêm lớp học đầu tiên để tự động tạo lịch giảng dạy theo tuần và tháng.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={onOpenCreateCourse}
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-sm shadow-blue-600/25 hover:bg-blue-700 active:scale-[0.98] transition-all cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                Thêm lớp học mới
              </button>
            </div>
          </div>
        )}
        </div>
      ) : (
        /* Sliding Carousel (200% width flex track inside overflow-x-hidden viewport) */
        <div
          ref={viewportRef}
          className="flex-1 min-h-0 -mx-1 overflow-x-hidden overflow-y-hidden"
          style={{ touchAction: 'pan-y' }}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchCancel}
        >
          <div
            className={`flex w-[200%] h-full items-stretch will-change-transform ${
              isDragging ? '' : 'transition-transform duration-300 ease-out'
            }`}
            style={{
              transform: `translateX(calc(${baseTranslatePercent}% + ${dragOffsetPx}px))`,
            }}
          >
            {/* Pane 1 (Left 50%): Week View */}
            <div
              ref={weekPaneRef}
              aria-hidden={mode !== 'week'}
              inert={mode !== 'week'}
              className="w-1/2 h-full shrink-0 px-1 flex flex-col overflow-hidden"
            >
              {/* Pinned Week Navigation Bar */}
              <div className="shrink-0 z-20 bg-slate-50 dark:bg-[#1C1C1E] pb-2.5 border-b border-slate-200/85 dark:border-white/10 shadow-[0_4px_10px_-6px_rgba(15,23,42,0.12)] dark:shadow-[0_4px_12px_-6px_rgba(0,0,0,0.45)]">
                <div className="flex items-center justify-between gap-1 rounded-2xl border border-slate-200/85 dark:border-white/12 bg-white dark:bg-[#2C2C2E] p-1 shadow-xs">
                  <button
                    type="button"
                    onClick={() => onWeekStartChange(addDays(weekStart, -7))}
                    className="inline-flex h-8 shrink-0 items-center gap-0.5 rounded-xl px-2 sm:px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-[#A1A1AA] dark:hover:bg-[#3A3A3C] dark:hover:text-[#F4F4F5] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <ChevronLeft className="h-4 w-4 shrink-0" />
                    <span className="hidden sm:inline">Tuần trước</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onWeekStartChange(thisWeekStart)}
                    className={`h-8 min-w-0 flex-1 rounded-xl px-2 text-center text-xs font-semibold tabular-nums transition-colors whitespace-nowrap truncate cursor-pointer ${
                      weekStart === thisWeekStart
                        ? 'bg-blue-500/12 text-[#2563EB] dark:bg-blue-500/20 dark:text-blue-400'
                        : 'text-slate-800 hover:bg-slate-100 dark:text-[#F4F4F5] dark:hover:bg-[#3A3A3C]'
                    }`}
                    title="Quay về tuần này"
                  >
                    Tuần này ({formatShortDate(weekDays[0])} – {formatShortDate(weekDays[6])})
                  </button>

                  <button
                    type="button"
                    onClick={() => onWeekStartChange(addDays(weekStart, 7))}
                    className="inline-flex h-8 shrink-0 items-center gap-0.5 rounded-xl px-2 sm:px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-[#A1A1AA] dark:hover:bg-[#3A3A3C] dark:hover:text-[#F4F4F5] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <span className="hidden sm:inline">Tuần sau</span>
                    <ChevronRight className="h-4 w-4 shrink-0" />
                  </button>
                </div>
              </div>

              {/* Scrollable 3-Column Weekly Schedule Table */}
              <div
                ref={weekScrollRef}
                className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain no-scrollbar touch-pan-y pt-2.5 pb-[calc(max(env(safe-area-inset-bottom,0px),10px)_+_76px)]"
              >
                <SessionTable
                  groups={weekDays.map((date) => ({
                    date,
                    sessions: (sessionsByDate.get(date) ?? []).filter(
                      (s) => s.status !== 'off' || s.makeupStatus === 'pending'
                    ),
                  }))}
                  schoolMap={schoolMap}
                  courseMap={courseMap}
                  showCourseInfo
                  highlightedDate={activeHighlightedDate}
                  onSelectSession={onSelectSession}
                  onScheduleMakeup={onScheduleMakeup}
                  readOnly={readOnly}
                />
              </div>
            </div>

            {/* Pane 2 (Right 50%): Month View */}
            <div
              ref={monthPaneRef}
              aria-hidden={mode !== 'month'}
              inert={mode !== 'month'}
              className="w-1/2 h-full shrink-0 px-1 flex flex-col overflow-hidden"
            >
              {/* Pinned Month Navigator + Shift Legend */}
              <div className="shrink-0 z-20 bg-slate-50 dark:bg-[#1C1C1E] pb-2 border-b border-slate-200/85 dark:border-white/10 shadow-[0_4px_10px_-6px_rgba(15,23,42,0.12)] dark:shadow-[0_4px_12px_-6px_rgba(0,0,0,0.45)]">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-[15px] font-semibold text-slate-900 dark:text-[#F4F4F5]">
                    {formatMonthLabel(monthKey)}
                  </h2>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onMonthKeyChange(shiftMonthKey(monthKey, -1))}
                      aria-label="Tháng trước"
                      className="flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200/85 dark:border-white/12 bg-white dark:bg-[#2C2C2E] text-slate-600 dark:text-[#A1A1AA] shadow-xs hover:bg-slate-50 dark:hover:bg-[#3A3A3C] transition-colors cursor-pointer"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onMonthKeyChange(todayISO.slice(0, 7));
                        onSelectedDateChange(todayISO);
                      }}
                      className="h-8 rounded-xl border border-slate-200/85 dark:border-white/12 bg-white dark:bg-[#2C2C2E] px-2.5 text-xs font-semibold text-slate-700 dark:text-[#F4F4F5] shadow-xs hover:bg-slate-50 dark:hover:bg-[#3A3A3C] transition-colors whitespace-nowrap cursor-pointer"
                    >
                      Hôm nay
                    </button>
                    <button
                      type="button"
                      onClick={() => onMonthKeyChange(shiftMonthKey(monthKey, 1))}
                      aria-label="Tháng sau"
                      className="flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200/85 dark:border-white/12 bg-white dark:bg-[#2C2C2E] text-slate-600 dark:text-[#A1A1AA] shadow-xs hover:bg-slate-50 dark:hover:bg-[#3A3A3C] transition-colors cursor-pointer"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Compact Shift Legend (Sáng · Chiều · Tối) */}
                <div className="mt-1.5 flex items-center gap-3.5 text-[11px] font-medium text-slate-600 dark:text-[#A1A1AA]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className={`h-2.5 w-2.5 rounded-sm ${getShiftDotColor('morning')}`} />
                    Sáng
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className={`h-2.5 w-2.5 rounded-sm ${getShiftDotColor('afternoon')}`} />
                    Chiều
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className={`h-2.5 w-2.5 rounded-sm ${getShiftDotColor('evening')}`} />
                    Tối
                  </span>
                </div>
              </div>

              {/* Scrollable Month Grid + Selected Day Detail */}
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain no-scrollbar touch-pan-y pt-2.5 pb-[calc(max(env(safe-area-inset-bottom,0px),10px)_+_76px)]">
                <div className="space-y-4 lg:grid lg:grid-cols-12 lg:gap-6 lg:space-y-0">
                  <div className="lg:col-span-8">
                    {/* Month Grid */}
            <div className="glass-panel overflow-hidden rounded-2xl border border-white/75 dark:border-white/12 bg-white/85 dark:bg-[#2C2C2E]/85">
              {/* Weekday Header Row */}
              <div className="grid grid-cols-7 border-b border-slate-200/75 dark:border-[#3F3F42] bg-slate-100/75 dark:bg-[#2C2C2E]/90">
                {WEEKDAY_HEADERS.map((dow) => (
                  <div
                    key={dow}
                    className="py-2 text-center text-[11px] font-semibold text-slate-500 dark:text-[#A1A1AA]"
                  >
                    {getDayLabel(dow, true)}
                  </div>
                ))}
              </div>

              {/* Day Cells — zero school dots, full-width bold class-code badges */}
              <div className="grid grid-cols-7">
                {monthGrid.map((cell, idx) => {
                  const daySessions = sessionsByDate.get(cell.date) ?? [];
                  const conflictingSessions = getDayConflictingSessions(daySessions);
                  const conflictingIds = new Set(conflictingSessions.map((s) => s.id));
                  const hasDayConflict = conflictingSessions.length >= 2;

                  const isToday = cell.date === todayISO;
                  const isSelected = cell.date === selectedDate;
                  const dayNum = Number(cell.date.slice(8, 10));
                  const isLastRow = idx >= monthGrid.length - 7;
                  const isLastCol = (idx + 1) % 7 === 0;

                  return (
                    <div
                      key={cell.date}
                      data-month-date={cell.date}
                      role="button"
                      tabIndex={0}
                      title={
                        hasDayConflict
                          ? `Ngày ${formatShortDate(cell.date)} có ${conflictingSessions.length} buổi trùng lịch — Chạm để xem danh sách`
                          : undefined
                      }
                      aria-label={
                        hasDayConflict
                          ? `Ngày ${formatShortDate(cell.date)}, có ${conflictingSessions.length} buổi trùng lịch, chạm để mở danh sách`
                          : undefined
                      }
                      onClick={() => {
                        onSelectedDateChange(cell.date);
                        if (hasDayConflict) {
                          onOpenDayConflicts(cell.date);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault();
                          onSelectedDateChange(cell.date);
                          if (hasDayConflict) {
                            onOpenDayConflicts(cell.date);
                          }
                        }
                      }}
                      className={`min-h-[82px] sm:min-h-[96px] p-1 flex flex-col items-stretch text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 ${
                        !isLastRow ? 'border-b border-slate-200/70 dark:border-[#3F3F42]' : ''
                      } ${!isLastCol ? 'border-r border-slate-200/70 dark:border-[#3F3F42]' : ''} ${
                        hasDayConflict
                          ? `bg-red-200/80 dark:bg-red-950/80 hover:bg-red-300/80 dark:hover:bg-red-900/80 ring-1 ring-inset ${
                              isSelected
                                ? 'ring-red-600 dark:ring-red-500'
                                : 'ring-red-400 dark:ring-red-500/80'
                            }`
                          : isToday
                          ? `bg-blue-50/85 dark:bg-blue-950/45 hover:bg-blue-100/75 dark:hover:bg-blue-900/50 ring-1 ring-inset ${
                              isSelected
                                ? 'ring-blue-600 dark:ring-blue-400'
                                : 'ring-blue-400/60 dark:ring-blue-500/50'
                            }`
                          : isSelected
                          ? 'bg-blue-50/85 dark:bg-blue-950/45 ring-1 ring-inset ring-blue-500/75'
                          : cell.inCurrentMonth
                          ? 'bg-white/85 dark:bg-[#2C2C2E]/85 hover:bg-slate-100/75 dark:hover:bg-[#3A3A3C]/85'
                          : 'bg-slate-100/65 dark:bg-[#1C1C1E]/65 text-slate-400 dark:text-[#A1A1AA]/60'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1 px-0.5">
                        <span className="w-3" aria-hidden="true" />
                        <span
                          className={`inline-flex h-6 min-w-[24px] items-center justify-center rounded-full px-1 text-xs tabular-nums ${
                            hasDayConflict
                              ? 'font-bold text-red-900 dark:text-red-100 bg-red-300/80 dark:bg-red-900/80'
                              : isToday
                              ? 'bg-blue-600 font-bold text-white'
                              : isSelected
                              ? 'font-bold text-blue-700 dark:text-blue-300'
                              : cell.inCurrentMonth
                              ? 'font-medium text-slate-700 dark:text-[#F4F4F5]'
                              : 'font-normal text-slate-400 dark:text-[#A1A1AA]/60'
                          }`}
                        >
                          {dayNum}
                        </span>
                        {hasDayConflict ? (
                          <span
                            className="h-2 w-2 rounded-full bg-red-600 dark:bg-red-500 shadow-xs shrink-0"
                            title="Có buổi dạy bị trùng lịch"
                            aria-label="Có buổi dạy bị trùng lịch"
                          />
                        ) : (
                          <span className="w-2" aria-hidden="true" />
                        )}
                      </div>

                      {/* 3 Fixed Vertical Shift Slots: Sáng (Row 1) · Chiều (Row 2) · Tối (Row 3) */}
                      <div className="flex flex-col gap-1 w-full min-w-0">
                        {(['morning', 'afternoon', 'evening'] as const).map((slotShift) => {
                          const slotSessions = daySessions.filter((s) => s.shift === slotShift);
                          return (
                            <div
                              key={slotShift}
                              className="min-h-[20px] sm:min-h-[22px] flex flex-col gap-0.5 w-full min-w-0"
                            >
                              {slotSessions.map((ses) => {
                                const isConflictingSes = hasDayConflict && conflictingIds.has(ses.id);
                                const linkedCourse = ses.courseId
                                  ? courseMap.get(ses.courseId)
                                  : undefined;
                                const displayClassCode = linkedCourse?.classCode || ses.classCode;
                                const displayCourseName = linkedCourse?.name || ses.courseName;
                                return (
                                  <button
                                    key={ses.id}
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (isConflictingSes) {
                                        onSelectedDateChange(cell.date);
                                        onOpenDayConflicts(cell.date);
                                      } else {
                                        onSelectSession(ses);
                                      }
                                    }}
                                    aria-label={
                                      isConflictingSes
                                        ? `Xem ${conflictingSessions.length} buổi trùng lịch ngày ${formatShortDate(cell.date)}`
                                        : readOnly
                                        ? `Xem chi tiết buổi dạy ${displayClassCode} — ${displayCourseName}`
                                        : `Chỉnh sửa buổi dạy ${displayClassCode} — ${displayCourseName}`
                                    }
                                    className={`h-[20px] sm:h-[22px] w-full rounded px-0.5 flex items-center justify-center text-center text-[10.5px] sm:text-[11.5px] font-semibold leading-none tracking-tight cursor-pointer transition-all hover:brightness-95 dark:hover:brightness-110 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${getShiftBadgeClass(
                                      ses.shift,
                                      ses.status === 'off'
                                    )} ${
                                      ses.status === 'off' && ses.makeupStatus === 'pending'
                                        ? 'ring-1 ring-inset ring-amber-500/85 text-amber-800 dark:text-amber-300'
                                        : ''
                                    } ${!cell.inCurrentMonth ? 'opacity-50' : ''}`}
                                    title={
                                      isConflictingSes
                                        ? `Trùng lịch: Chạm để xem danh sách ngày ${formatShortDate(cell.date)}`
                                        : readOnly
                                        ? `Chạm để xem: ${displayClassCode} — ${displayCourseName}`
                                        : `Chạm để sửa: ${displayClassCode} — ${displayCourseName}`
                                    }
                                  >
                                    <span className="truncate w-full">
                                      {displayClassCode || displayCourseName.slice(0, 6)}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Selected Day Detail Panel */}
          <section className="space-y-3 lg:col-span-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-[#F4F4F5]">
                {formatDateWithDay(selectedDate)}
                {selectedDate === todayISO && (
                  <span
                    className={`ml-1.5 text-xs font-medium ${
                      selectedDaySessions.some((s) => s.status !== 'off')
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-blue-600 dark:text-blue-400'
                    }`}
                  >
                    (Hôm nay)
                  </span>
                )}
              </h3>
              <span className="text-xs text-slate-500 dark:text-[#A1A1AA] tabular-nums">
                {selectedDaySessions.filter((s) => s.status !== 'off').length} buổi
              </span>
            </div>

            {selectedDayConflicts.length >= 2 && (
              <button
                type="button"
                onClick={() => onOpenDayConflicts(selectedDate)}
                className="w-full flex items-center justify-between gap-2 rounded-xl border border-red-300 dark:border-red-500/60 bg-red-100/90 dark:bg-red-950/75 px-3.5 py-2.5 text-left text-xs font-semibold text-red-900 dark:text-red-100 hover:bg-red-200/80 dark:hover:bg-red-900/75 transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <span className="inline-flex items-center rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white shrink-0">
                    Trùng lịch
                  </span>
                  <span className="truncate">
                    Có {selectedDayConflicts.length} buổi bị trùng giờ dạy
                  </span>
                </span>
                <span className="shrink-0 text-[11px] font-bold underline decoration-red-500/60 underline-offset-2">
                  Xem danh sách
                </span>
              </button>
            )}

            {selectedDaySessions.length > 0 ? (
              <div className="space-y-2.5">
                {selectedDaySessions.map((s) =>
                  renderSessionCard(s, selectedDate === todayISO && s.id === nextUpcomingTodayId)
                )}
              </div>
            ) : (
              <div className="glass-panel rounded-2xl border border-dashed border-slate-300/80 dark:border-white/15 bg-white/65 dark:bg-[#2C2C2E]/65 px-4 py-8 text-center">
                <CalendarDays className="mx-auto h-6 w-6 text-slate-300 dark:text-[#A1A1AA]/60" />
                <p className="mt-2 text-xs font-medium text-slate-600 dark:text-[#A1A1AA]">
                  Không có buổi dạy nào trong ngày này
                </p>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() => onOpenQuickAdd(selectedDate)}
                    className="mt-3 inline-flex min-h-[38px] items-center gap-1 rounded-lg px-3 text-xs font-semibold text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-[#3A3A3C] transition-colors cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Thêm buổi lẻ vào {formatShortDate(selectedDate)}
                  </button>
                )}
              </div>
            )}
          </section>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
