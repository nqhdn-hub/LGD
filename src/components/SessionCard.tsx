import React from 'react';
import { CalendarPlus, StickyNote } from 'lucide-react';
import type { Course, School, TeachingSession } from '../types/schedule';
import { formatShortDate } from '../utils/date';
import { formatPeriodLabel, SHIFT_MAP } from '../utils/periods';

interface SessionCardProps {
  session: TeachingSession;
  course?: Course;
  school?: School;
  totalSessions?: number;
  totalCoursePeriods?: number;
  highlightUpcoming?: boolean;
  onClick: () => void;
  onScheduleMakeup?: (session: TeachingSession) => void;
  readOnly?: boolean;
  showDateLabel?: string;
}

export const SessionCard: React.FC<SessionCardProps> = ({
  session,
  course,
  school,
  totalSessions,
  totalCoursePeriods,
  highlightUpcoming = false,
  onClick,
  onScheduleMakeup,
  readOnly = false,
  showDateLabel,
}) => {
  const displayClassCode = course?.classCode || session.classCode;
  const displayCourseName = course?.name || session.courseName;
  const isOff = session.status === 'off';
  const isPendingMakeup = isOff && session.makeupStatus === 'pending';
  const shiftInfo = SHIFT_MAP[session.shift];
  const schoolColor = school?.color ?? '#2563EB';
  const typeLabel = session.scheduleType === 'fixed' ? 'Cố định' : 'Thỉnh giảng';

  const shiftTextClass =
    session.shift === 'morning'
      ? 'text-amber-700 dark:text-amber-300'
      : session.shift === 'afternoon'
      ? 'text-blue-700 dark:text-blue-300'
      : 'text-violet-700 dark:text-violet-300';

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onClick();
        }
      }}
      className={`glass-panel group relative w-full text-left rounded-2xl bg-white/75 dark:bg-[#2C2C2E]/75 p-3.5 pl-4 transition-all cursor-pointer active:scale-[0.995] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
        highlightUpcoming && !isOff
          ? 'border border-blue-500/90 dark:border-blue-500/90 ring-1 ring-blue-500/20'
          : isPendingMakeup
          ? 'border border-amber-300/90 dark:border-amber-500/45 hover:bg-white/95 dark:hover:bg-[#3A3A3C]/85'
          : 'border border-white/75 dark:border-white/12 hover:bg-white/90 dark:hover:bg-[#3A3A3C]/80'
      } ${isOff ? (isPendingMakeup ? 'opacity-90' : 'opacity-60') : ''}`}
    >
      {/* Thin vertical school color bar on the left */}
      <span
        aria-hidden="true"
        className="absolute left-2 top-3 bottom-3 w-[3px] rounded-full"
        style={{
          backgroundColor: isPendingMakeup ? '#F59E0B' : isOff ? '#A1A1AA' : schoolColor,
        }}
      />

      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          {/* Row 1: Shift + Period + Time */}
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs tabular-nums">
            {showDateLabel && (
              <>
                <span className="font-semibold text-slate-900 dark:text-[#F4F4F5]">
                  {showDateLabel}
                </span>
                <span className="text-slate-300 dark:text-[#3F3F42]" aria-hidden="true">·</span>
              </>
            )}
            <span className={`font-semibold ${isOff ? 'text-slate-500 dark:text-[#A1A1AA] line-through' : shiftTextClass}`}>
              {shiftInfo.shortLabel}
            </span>
            <span className="text-slate-300 dark:text-[#3F3F42]" aria-hidden="true">·</span>
            <span className={`text-slate-600 dark:text-[#A1A1AA] ${isOff ? 'line-through' : ''}`}>
              {formatPeriodLabel(session.startPeriod, session.endPeriod)} ({session.startTime} – {session.endTime})
            </span>
          </div>

          {/* Row 2: Course Name */}
          <h3
            className={`mt-1 text-[15px] font-semibold leading-snug text-slate-900 dark:text-[#F4F4F5] ${
              isOff ? 'line-through text-slate-500 dark:text-[#A1A1AA]' : ''
            }`}
          >
            {displayCourseName}
          </h3>

          {/* Row 3: Class Code - Room */}
          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-slate-600 dark:text-[#A1A1AA]">
            <span className="font-semibold text-slate-800 dark:text-[#F4F4F5]">
              {displayClassCode}
            </span>
            {session.room && (
              <>
                <span className="text-slate-400 dark:text-[#A1A1AA]" aria-hidden="true">-</span>
                <span>Phòng {session.room}</span>
              </>
            )}
            {session.isMakeup && !isOff && (
              <>
                <span className="text-slate-300 dark:text-[#3F3F42]" aria-hidden="true">·</span>
                <span className="font-medium text-amber-700 dark:text-amber-300">Dạy bù</span>
              </>
            )}
            {isOff && (
              <>
                <span className="text-slate-300 dark:text-[#3F3F42]" aria-hidden="true">·</span>
                <span className="font-semibold text-rose-600 dark:text-rose-400">Nghỉ</span>
                {isPendingMakeup ? (
                  <span className="inline-flex items-center rounded-md border border-amber-300/90 bg-amber-100/90 px-1.5 py-0.5 text-[10.5px] font-bold text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/20 dark:text-amber-300">
                    Chờ xếp bù
                  </span>
                ) : session.makeupDate ? (
                  <span className="text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA] tabular-nums">
                    (Đã bù {formatShortDate(session.makeupDate)})
                  </span>
                ) : null}
              </>
            )}
          </div>

          {/* Row 4: School + Schedule Type + Progress */}
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-[#A1A1AA]">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="truncate font-medium" style={{ color: isOff ? undefined : schoolColor }}>
                {school?.name ?? 'Chưa phân trường'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="shrink-0">{typeLabel}</span>
            </div>

            {!isOff && session.courseId && session.sessionNumber && totalCoursePeriods ? (
              <span className="shrink-0 tabular-nums text-slate-500 dark:text-[#A1A1AA]">
                Buổi {session.sessionNumber}/{totalSessions ?? session.sessionNumber} ·{' '}
                {session.cumulativePeriods}/{totalCoursePeriods} tiết
              </span>
            ) : !isOff ? (
              <span className="shrink-0 tabular-nums text-slate-500 dark:text-[#A1A1AA]">
                {session.periodCount} tiết{session.isStandalone ? ' · Lẻ' : ''}
              </span>
            ) : null}
          </div>

          {/* Row 5: Optional note */}
          {session.note && (
            <div className="mt-2 flex items-start gap-1.5 text-[11px] text-slate-500 dark:text-[#A1A1AA] border-t border-slate-100 dark:border-[#3F3F42] pt-1.5">
              <StickyNote className="h-3.5 w-3.5 mt-0.5 shrink-0 text-slate-400 dark:text-[#A1A1AA]" />
              <span className="line-clamp-1">{session.note}</span>
            </div>
          )}
        </div>

        {isPendingMakeup && !readOnly && onScheduleMakeup && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onScheduleMakeup(session);
            }}
            className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-xl bg-amber-500 px-2.5 text-xs font-semibold text-white shadow-xs shadow-amber-500/25 hover:bg-amber-600 active:scale-[0.97] transition-all cursor-pointer whitespace-nowrap"
          >
            <CalendarPlus className="h-3.5 w-3.5 shrink-0" />
            Xếp bù
          </button>
        )}
      </div>
    </div>
  );
};
