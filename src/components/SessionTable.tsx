import React from 'react';
import { StickyNote } from 'lucide-react';
import type { Course, School, TeachingSession } from '../types/schedule';
import { formatShortDate, getTodayISO } from '../utils/date';
import { formatPeriodLabel, getDayLabel, getShiftBadgeClass, SHIFT_MAP } from '../utils/periods';

export interface SessionTableDayGroup {
  date: string;
  sessions: TeachingSession[];
}

interface SessionTableProps {
  groups: SessionTableDayGroup[];
  schoolMap: Map<string, School>;
  courseMap: Map<string, Course>;
  showCourseInfo?: boolean; // true for Week View (Tab 1), false for Course Detail (Tab 2)
  onSelectSession: (session: TeachingSession) => void;
  showEmptyRowLabel?: string; // e.g., "Trống" for empty days in Week View
}

export const SessionTable: React.FC<SessionTableProps> = ({
  groups,
  schoolMap,
  courseMap,
  showCourseInfo = true,
  onSelectSession,
  showEmptyRowLabel = 'Trống',
}) => {
  const todayISO = getTodayISO();

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
      <table className="w-full table-fixed border-collapse text-left">
        <thead>
          <tr className="border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/50 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <th className="w-[58px] sm:w-[76px] py-2.5 pl-2.5 pr-1.5 font-semibold whitespace-nowrap">
              Thứ/Ngày
            </th>
            <th className="py-2.5 px-2 font-semibold">Buổi dạy</th>
            <th className="w-[74px] sm:w-[96px] py-2.5 pl-1 pr-2.5 text-right font-semibold whitespace-nowrap">
              Tiến độ
            </th>
          </tr>
        </thead>
        <tbody>
          {groups.map((group, groupIdx) => {
            const isToday = group.date === todayISO;
            const dow = new Date(`${group.date}T12:00:00`).getDay();
            const isLastGroup = groupIdx === groups.length - 1;
            const dayBorderClass = !isLastGroup
              ? 'border-b border-slate-200/80 dark:border-slate-800'
              : '';

            const dayCell = (rowSpan = 1) => (
              <td
                rowSpan={rowSpan}
                className={`py-2.5 pl-2.5 pr-1.5 align-top border-r border-slate-100 dark:border-slate-800/70 ${dayBorderClass} ${
                  isToday
                    ? 'bg-blue-50/75 dark:bg-blue-950/35'
                    : 'bg-slate-50/30 dark:bg-slate-950/20'
                }`}
              >
                <div
                  className={`text-[11px] leading-tight whitespace-nowrap ${
                    isToday
                      ? 'font-semibold text-[#2563EB] dark:text-blue-400'
                      : 'font-medium text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {getDayLabel(dow)}
                </div>
                <div
                  className={`mt-0.5 text-[13px] font-bold leading-tight tabular-nums whitespace-nowrap ${
                    isToday
                      ? 'text-[#2563EB] dark:text-blue-400'
                      : 'text-slate-900 dark:text-slate-100'
                  }`}
                >
                  {formatShortDate(group.date)}
                </div>
              </td>
            );

            if (group.sessions.length === 0) {
              return (
                <tr
                  key={group.date}
                  className={`${dayBorderClass} ${
                    isToday ? 'bg-blue-50/40 dark:bg-blue-950/20' : ''
                  }`}
                >
                  {dayCell(1)}
                  <td
                    colSpan={2}
                    className="py-3 px-2.5 align-middle text-xs text-slate-400 dark:text-slate-500"
                  >
                    {showEmptyRowLabel}
                  </td>
                </tr>
              );
            }

            return group.sessions.map((ses, sesIdx) => {
              const isFirst = sesIdx === 0;
              const isLastSes = sesIdx === group.sessions.length - 1;
              const isOff = ses.status === 'off';
              const school = schoolMap.get(ses.schoolId);
              const course = ses.courseId ? courseMap.get(ses.courseId) : undefined;
              const shiftInfo = SHIFT_MAP[ses.shift];
              const shortPeriod = formatPeriodLabel(ses.startPeriod, ses.endPeriod).replace(
                'Tiết ',
                'T'
              );
              const rowBorderClass = isLastSes
                ? dayBorderClass
                : 'border-b border-slate-100 dark:border-slate-800/70';

              return (
                <tr
                  key={ses.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectSession(ses)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectSession(ses);
                    }
                  }}
                  className={`cursor-pointer transition-colors hover:bg-slate-50/90 active:bg-blue-50/60 dark:hover:bg-slate-800/50 dark:active:bg-blue-950/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 ${
                    isToday && !isOff ? 'bg-blue-50/35 dark:bg-blue-950/15' : ''
                  }`}
                >
                  {isFirst && dayCell(group.sessions.length)}

                  {/* Col 2: Buổi dạy */}
                  <td className={`py-2.5 px-2 align-middle ${rowBorderClass}`}>
                    <div
                      className={`relative min-w-0 ${showCourseInfo ? 'pl-2.5' : ''} ${
                        isOff ? 'opacity-55' : ''
                      }`}
                    >
                      {showCourseInfo && (
                        <span
                          aria-hidden="true"
                          className="absolute left-0 top-0.5 bottom-0.5 w-[3px] rounded-full"
                          style={{
                            backgroundColor: isOff ? '#94A3B8' : school?.color ?? '#2563EB',
                          }}
                        />
                      )}

                      {/* Line 1: Shift badge + Period & Time + Room */}
                      <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 text-[11px] leading-tight tabular-nums">
                        <span
                          className={`inline-block rounded px-1.5 py-[1px] text-[10px] font-semibold ${getShiftBadgeClass(
                            ses.shift,
                            isOff
                          )}`}
                        >
                          {shiftInfo.shortLabel}
                        </span>
                        <span
                          className={`text-slate-700 dark:text-slate-200 ${
                            showCourseInfo ? 'font-normal' : 'font-medium'
                          } ${isOff ? 'line-through' : ''}`}
                        >
                          {shortPeriod} · {ses.startTime}–{ses.endTime}
                        </span>
                        {ses.room && (
                          <span
                            className={`font-medium text-slate-600 dark:text-slate-300 ${
                              isOff ? 'line-through' : ''
                            }`}
                          >
                            · {ses.room}
                          </span>
                        )}
                      </div>

                      {/* Line 2: Course info (Week view) or optional Note (Course detail) */}
                      {showCourseInfo ? (
                        <div className="mt-1 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 leading-snug">
                          <span
                            className={`text-[13px] font-semibold text-slate-900 dark:text-slate-100 ${
                              isOff ? 'line-through text-slate-500 dark:text-slate-400' : ''
                            }`}
                          >
                            {ses.courseName}
                          </span>
                          <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                            {ses.classCode}
                          </span>
                          <span className="text-[10px] font-medium text-slate-400 dark:text-slate-500">
                            {ses.scheduleType === 'fixed' ? 'CĐ' : 'TG'}
                          </span>
                        </div>
                      ) : ses.note ? (
                        <div className="mt-1 flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                          <StickyNote className="h-3 w-3 shrink-0 text-slate-400" />
                          <span className="truncate">{ses.note}</span>
                        </div>
                      ) : null}
                    </div>
                  </td>

                  {/* Col 3: Tiến độ / Trạng thái */}
                  <td
                    className={`py-2.5 pl-1 pr-2.5 align-middle text-right tabular-nums ${rowBorderClass}`}
                  >
                    {isOff ? (
                      <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500 line-through whitespace-nowrap">
                        Đã nghỉ
                      </span>
                    ) : ses.courseId && ses.sessionNumber && course ? (
                      <div className="leading-tight">
                        <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                          Buổi {ses.sessionNumber}
                        </div>
                        <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {ses.cumulativePeriods}/{course.totalPeriods}t
                        </div>
                        {ses.isMakeup && (
                          <div className="mt-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300 whitespace-nowrap">
                            Dạy bù
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="leading-tight">
                        <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                          {ses.periodCount}t
                        </div>
                        <div className="mt-0.5 text-[10px] text-slate-400 dark:text-slate-500 whitespace-nowrap">
                          {ses.isMakeup ? 'Dạy bù' : 'Lẻ'}
                        </div>
                      </div>
                    )}
                  </td>
                </tr>
              );
            });
          })}
        </tbody>
      </table>
    </div>
  );
};
