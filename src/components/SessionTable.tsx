import React from 'react';
import { Check, StickyNote } from 'lucide-react';
import type { Course, School, TeachingSession } from '../types/schedule';
import { formatShortDate, getCurrentMinutes, getTodayISO } from '../utils/date';
import { formatPeriodLabel, getDayLabel, getShiftBadgeClass, SHIFT_MAP } from '../utils/periods';
import { isSessionTaught } from '../utils/scheduleEngine';

export interface SessionTableDayGroup {
  date: string;
  sessions: TeachingSession[];
}

interface SessionTableProps {
  groups: SessionTableDayGroup[];
  schoolMap: Map<string, School>;
  courseMap: Map<string, Course>;
  showCourseInfo?: boolean; // true for Week View (Tab 1), false for Course Detail (Tab 2)
  showStatusColumn?: boolean; // 4th column (Tình trạng) for Course Detail (Tab 2)
  onSelectSession: (session: TeachingSession) => void;
  onToggleSessionStatus?: (session: TeachingSession) => void;
  onScheduleMakeup?: (session: TeachingSession) => void;
  showEmptyRowLabel?: string; // e.g., "Trống" for empty days in Week View
  highlightedDate?: string | null;
  readOnly?: boolean;
}

export const SessionTable: React.FC<SessionTableProps> = ({
  groups,
  schoolMap,
  courseMap,
  showCourseInfo = true,
  showStatusColumn = false,
  onSelectSession,
  onToggleSessionStatus,
  onScheduleMakeup,
  showEmptyRowLabel = '',
  highlightedDate = null,
  readOnly = false,
}) => {
  const todayISO = getTodayISO();
  const nowMinutes = getCurrentMinutes();

  return (
    <div className="glass-panel overflow-hidden rounded-2xl border border-white/75 dark:border-white/12 bg-white/80 dark:bg-[#2C2C2E]/80">
      <table className="w-full table-fixed border-collapse text-left">
        <thead>
          <tr className="border-b border-slate-200/75 dark:border-[#3F3F42] bg-slate-100/70 dark:bg-[#2C2C2E]/90 text-[11px] font-semibold text-slate-500 dark:text-[#A1A1AA]">
            <th
              className={`${
                showStatusColumn ? 'w-[54px] sm:w-[76px]' : 'w-[66px] sm:w-[78px]'
              } py-2.5 pl-2.5 pr-1 font-semibold whitespace-nowrap`}
            >
              Thứ/Ngày
            </th>
            <th className={`py-2.5 ${showStatusColumn ? 'px-1.5' : 'px-2'} font-semibold`}>
              {showStatusColumn ? 'Buổi dạy & Phòng' : 'Buổi dạy'}
            </th>
            <th
              className={`${
                showStatusColumn
                  ? 'w-[54px] sm:w-[76px] py-2.5 px-1'
                  : 'w-[74px] sm:w-[96px] py-2.5 pl-1 pr-2.5'
              } text-right font-semibold whitespace-nowrap`}
            >
              Tiến độ
            </th>
            {showStatusColumn && (
              <th className="w-[82px] sm:w-[98px] py-2.5 pl-1 pr-2.5 text-right font-semibold whitespace-nowrap">
                Tình trạng
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {groups.map((group, groupIdx) => {
            const isToday = group.date === todayISO;
            const isHighlighted = Boolean(highlightedDate && group.date === highlightedDate);
            const isTodayActive = isToday && group.sessions.some((s) => s.status !== 'off');
            const isAltGroup = groupIdx % 2 === 1;
            const dow = new Date(`${group.date}T12:00:00`).getDay();
            const isLastGroup = groupIdx === groups.length - 1;
            const dayBorderClass = !isLastGroup
              ? 'border-b border-slate-200/80 dark:border-[#3F3F42]'
              : '';

            const hasGroupConflict = group.sessions.some((s, idx) => {
              if (s.status === 'off') return false;
              return group.sessions.some((other, oIdx) => {
                if (oIdx === idx || other.status === 'off') return false;
                const periodOverlap =
                  s.startPeriod <= other.endPeriod && s.endPeriod >= other.startPeriod;
                const timeOverlap = s.startTime < other.endTime && s.endTime > other.startTime;
                return periodOverlap || timeOverlap;
              });
            });

            const dayBgClass = hasGroupConflict
              ? 'bg-red-200/80 dark:bg-red-950/80'
              : isHighlighted
              ? 'bg-blue-50/90 dark:bg-blue-500/20'
              : isTodayActive
              ? 'bg-red-50/85 dark:bg-red-500/15'
              : isAltGroup
              ? 'bg-slate-100/75 dark:bg-[#3A3A3C]/85'
              : 'bg-white/85 dark:bg-[#2C2C2E]/85';

            const rowHoverClass = isHighlighted
              ? 'hover:bg-blue-100/75 active:bg-blue-100/90 dark:hover:bg-blue-500/25 dark:active:bg-blue-500/30'
              : isTodayActive
              ? 'hover:bg-red-100/70 active:bg-red-100/85 dark:hover:bg-red-500/20 dark:active:bg-red-500/25'
              : isAltGroup
              ? 'hover:bg-slate-200/65 active:bg-blue-50/75 dark:hover:bg-[#48484A]/85 dark:active:bg-blue-950/40'
              : 'hover:bg-slate-50/90 active:bg-blue-50/70 dark:hover:bg-[#3A3A3C]/85 dark:active:bg-blue-950/35';

            const dayCell = (rowSpan = 1, firstSession?: TeachingSession) => (
              <td
                rowSpan={rowSpan}
                onClick={
                  showStatusColumn && firstSession
                    ? () => onSelectSession(firstSession)
                    : undefined
                }
                className={`py-2.5 pl-2.5 pr-1 align-top border-r border-slate-200/70 dark:border-[#3F3F42] ${
                  isHighlighted && !hasGroupConflict
                    ? 'border-l-4 border-l-blue-600 dark:border-l-blue-400'
                    : isTodayActive
                    ? 'border-l-2 border-l-red-400 dark:border-l-red-400/80'
                    : ''
                } ${dayBorderClass} ${dayBgClass} ${
                  showStatusColumn && firstSession ? 'cursor-pointer' : ''
                }`}
              >
                <div
                  className={`${
                    showCourseInfo ? 'text-[12px] sm:text-[13px]' : 'text-[11px]'
                  } leading-tight whitespace-nowrap ${
                    isHighlighted && !hasGroupConflict
                      ? 'font-bold text-blue-700 dark:text-blue-300'
                      : isTodayActive
                      ? 'font-bold text-red-600 dark:text-red-400'
                      : isToday
                      ? 'font-semibold text-slate-600 dark:text-[#A1A1AA]'
                      : 'font-medium text-slate-500 dark:text-[#A1A1AA]'
                  }`}
                >
                  {isToday ? 'Hôm nay' : getDayLabel(dow, showCourseInfo && dow === 0)}
                </div>
                <div
                  className={`mt-0.5 text-[12px] sm:text-[13px] font-bold leading-tight tabular-nums whitespace-nowrap ${
                    isHighlighted && !hasGroupConflict
                      ? 'text-blue-700 dark:text-blue-300'
                      : isTodayActive
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-slate-900 dark:text-[#F4F4F5]'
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
                  data-schedule-date={group.date}
                  className={`${dayBorderClass} ${dayBgClass}`}
                >
                  {dayCell(1)}
                  <td
                    colSpan={showStatusColumn ? 3 : 2}
                    className={`py-3 px-2.5 align-middle text-xs ${
                      isHighlighted
                        ? 'font-medium text-blue-700/85 dark:text-blue-300/85'
                        : 'text-slate-400 dark:text-[#A1A1AA]'
                    }`}
                  >
                    {showEmptyRowLabel || (isHighlighted ? 'Chưa có lịch dạy trong ngày này' : null)}
                  </td>
                </tr>
              );
            }

            return group.sessions.map((ses, sesIdx) => {
              const isFirst = sesIdx === 0;
              const isLastSes = sesIdx === group.sessions.length - 1;
              const isOff = ses.status === 'off';
              const isPendingMakeup = isOff && ses.makeupStatus === 'pending';
              const isTaught = isSessionTaught(ses, todayISO, nowMinutes);

              // Check if this session overlaps with any other active session on the same day group
              const hasConflict =
                !isOff &&
                group.sessions.some((other, oIdx) => {
                  if (oIdx === sesIdx || other.status === 'off') return false;
                  const periodOverlap =
                    ses.startPeriod <= other.endPeriod && ses.endPeriod >= other.startPeriod;
                  const timeOverlap =
                    ses.startTime < other.endTime && ses.endTime > other.startTime;
                  return periodOverlap || timeOverlap;
                });

              const school = schoolMap.get(ses.schoolId);
              const course = ses.courseId ? courseMap.get(ses.courseId) : undefined;
              const shiftInfo = SHIFT_MAP[ses.shift];
              const shortPeriod = formatPeriodLabel(ses.startPeriod, ses.endPeriod).replace(
                'Tiết ',
                'T'
              );
              const rowBorderClass = isLastSes
                ? dayBorderClass
                : 'border-b border-slate-200/60 dark:border-[#3F3F42]/70';

              const handleSelectKeyDown = (e: React.KeyboardEvent) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectSession(ses);
                }
              };

              const conflictRowClass = hasConflict
                ? 'border-l-4 border-l-red-600 dark:border-l-red-500 bg-red-200/80 dark:bg-red-950/80 border-b border-b-red-300 dark:border-b-red-900/60'
                : '';

              return (
                <tr
                  key={ses.id}
                  data-schedule-date={isFirst ? group.date : undefined}
                  role={showStatusColumn ? undefined : 'button'}
                  tabIndex={showStatusColumn ? undefined : 0}
                  onClick={showStatusColumn ? undefined : () => onSelectSession(ses)}
                  onKeyDown={showStatusColumn ? undefined : handleSelectKeyDown}
                  className={`${
                    showStatusColumn
                      ? ''
                      : 'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500'
                  } transition-colors ${dayBgClass} ${rowHoverClass} ${conflictRowClass}`}
                >
                  {isFirst && dayCell(group.sessions.length, group.sessions[0])}

                  {/* Col 2: Buổi dạy (& Phòng) */}
                  <td
                    role={showStatusColumn ? 'button' : undefined}
                    tabIndex={showStatusColumn ? 0 : undefined}
                    onClick={showStatusColumn ? () => onSelectSession(ses) : undefined}
                    onKeyDown={showStatusColumn ? handleSelectKeyDown : undefined}
                    className={`py-3 ${showStatusColumn ? 'px-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500' : 'px-2'} align-middle ${rowBorderClass}`}
                  >
                    <div
                      className={`min-w-0 flex flex-col ${showCourseInfo ? 'gap-0.5' : 'gap-1.5'} ${
                        isOff ? (isPendingMakeup ? 'opacity-90' : 'opacity-55') : ''
                      }`}
                    >
                      {showCourseInfo ? (
                        <>
                          {/* Line 1 (Week View): Single-line Class Code · Truncated School */}
                          <div className="flex items-center gap-1.5 min-w-0 leading-tight">
                            <span
                              className={`shrink-0 text-[14px] font-bold ${
                                isOff
                                  ? 'line-through text-slate-500 dark:text-[#A1A1AA]'
                                  : hasConflict
                                  ? 'text-red-950 dark:text-red-100'
                                  : 'text-slate-900 dark:text-[#F4F4F5]'
                              }`}
                              style={!isOff && !hasConflict && school?.color ? { color: school.color } : undefined}
                            >
                              {course?.classCode || ses.classCode || course?.name || ses.courseName}
                            </span>
                            <span
                              className="shrink-0 text-slate-400 dark:text-[#52525B]"
                              aria-hidden="true"
                            >
                              ·
                            </span>
                            <span
                              className={`truncate min-w-0 flex-1 text-[12px] font-medium ${
                                isOff
                                  ? 'text-slate-500 dark:text-[#A1A1AA]'
                                  : hasConflict
                                  ? 'text-red-900/90 dark:text-red-200/90'
                                  : 'text-slate-600 dark:text-[#A1A1AA]'
                              }`}
                              style={!isOff && !hasConflict && school?.color ? { color: school.color } : undefined}
                            >
                              {school?.name.replace(/^Trường\s+/i, '') ?? 'Chưa phân trường'}
                            </span>
                          </div>

                          {/* Line 2 (Week View): Shift badge + Room + Conflict Badge */}
                          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] leading-tight">
                            <span
                              className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold leading-tight ${getShiftBadgeClass(
                                ses.shift,
                                isOff
                              )}`}
                            >
                              {shiftInfo.shortLabel}
                            </span>
                            {ses.room && (
                              <span
                                className={`font-medium ${
                                  isOff
                                    ? 'line-through text-slate-500 dark:text-[#A1A1AA]'
                                    : hasConflict
                                    ? 'text-red-900 dark:text-red-200'
                                    : 'text-slate-600 dark:text-[#A1A1AA]'
                                }`}
                              >
                                {/^(phòng|p\.?\s*\d|lab)/i.test(ses.room)
                                  ? ses.room
                                  : `Phòng ${ses.room}`}
                              </span>
                            )}
                            {hasConflict && (
                              <span className="inline-flex items-center rounded bg-red-600 dark:bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white shadow-xs">
                                Trùng lịch
                              </span>
                            )}
                            {isPendingMakeup && (
                              <span className="inline-flex items-center rounded-md border border-amber-300/90 bg-amber-100/95 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/20 dark:text-amber-300">
                                Chờ xếp bù
                              </span>
                            )}
                          </div>
                        </>
                      ) : (
                        <>
                          {/* Line 1 (Course Detail): Shift badge + Period & Time */}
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
                              className={`font-medium text-slate-700 dark:text-[#F4F4F5] ${
                                isOff ? 'line-through' : ''
                              }`}
                            >
                              {shortPeriod} · {ses.startTime}–{ses.endTime}
                            </span>
                            {!showStatusColumn && ses.room && (
                              <span
                                className={`font-medium text-slate-600 dark:text-[#A1A1AA] ${
                                  isOff ? 'line-through' : ''
                                }`}
                              >
                                · {ses.room}
                              </span>
                            )}
                          </div>

                          {/* Room line in 4-column Course Detail */}
                          {showStatusColumn && ses.room && (
                            <div
                              className={`mt-0.5 text-[11px] font-medium text-slate-600 dark:text-[#A1A1AA] truncate ${
                                isOff ? 'line-through' : ''
                              }`}
                            >
                              Phòng {ses.room}
                            </div>
                          )}

                          {/* Optional Note (Course detail) */}
                          {ses.note && (
                            <div className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-500 dark:text-[#A1A1AA]">
                              <StickyNote className="h-3 w-3 shrink-0 text-slate-400 dark:text-[#A1A1AA]" />
                              <span className="truncate">{ses.note}</span>
                            </div>
                          )}
                          {isPendingMakeup ? (
                            <div>
                              <span className="inline-flex items-center rounded-md border border-amber-300/90 bg-amber-100/95 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/20 dark:text-amber-300">
                                Chờ xếp bù
                              </span>
                            </div>
                          ) : isOff && ses.makeupDate ? (
                            <div className="text-[10.5px] font-medium text-slate-500 dark:text-[#A1A1AA] tabular-nums">
                              Đã bù {formatShortDate(ses.makeupDate)}
                            </div>
                          ) : null}
                        </>
                      )}
                    </div>
                  </td>

                  {/* Col 3: Tiến độ */}
                  <td
                    onClick={showStatusColumn ? () => onSelectSession(ses) : undefined}
                    className={`py-2.5 ${
                      showStatusColumn ? 'px-1 cursor-pointer' : 'pl-1 pr-2.5'
                    } align-middle text-right tabular-nums ${rowBorderClass}`}
                  >
                    {isOff ? (
                      showStatusColumn ? (
                        <span className="text-[11px] text-slate-400 dark:text-[#A1A1AA]/70 line-through">
                          —
                        </span>
                      ) : isPendingMakeup && !readOnly && onScheduleMakeup ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onScheduleMakeup(ses);
                          }}
                          className="inline-flex min-h-[30px] items-center justify-center rounded-lg bg-amber-500 px-2.5 text-[11px] font-semibold text-white shadow-xs hover:bg-amber-600 active:scale-[0.97] transition-all cursor-pointer whitespace-nowrap"
                        >
                          Xếp bù
                        </button>
                      ) : (
                        <span className="text-[11px] font-medium text-slate-400 dark:text-[#A1A1AA] line-through whitespace-nowrap">
                          Đã nghỉ
                        </span>
                      )
                    ) : ses.courseId && ses.sessionNumber && course ? (
                      <div className="leading-tight">
                        <div className="text-[11px] font-semibold text-slate-800 dark:text-[#F4F4F5] whitespace-nowrap">
                          Buổi {ses.sessionNumber}
                        </div>
                        <div className="mt-0.5 text-[10px] text-slate-500 dark:text-[#A1A1AA] whitespace-nowrap">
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
                        <div className="text-[11px] font-semibold text-slate-700 dark:text-[#F4F4F5] whitespace-nowrap">
                          {ses.periodCount}t
                        </div>
                        <div className="mt-0.5 text-[10px] text-slate-400 dark:text-[#A1A1AA] whitespace-nowrap">
                          {ses.isMakeup ? 'Dạy bù' : 'Lẻ'}
                        </div>
                      </div>
                    )}
                  </td>

                  {/* Col 4: Tình trạng (Course Detail 4-column mode) */}
                  {showStatusColumn && (
                    <td
                      onClick={isOff || readOnly ? () => onSelectSession(ses) : undefined}
                      className={`py-1.5 pl-1 pr-2.5 align-middle text-right ${rowBorderClass} ${
                        isOff || readOnly ? 'cursor-pointer' : ''
                      }`}
                    >
                      {isOff ? (
                        isPendingMakeup && !readOnly && onScheduleMakeup ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onScheduleMakeup(ses);
                            }}
                            className="inline-flex min-h-[32px] items-center justify-center rounded-lg bg-amber-500 px-2.5 text-[11px] font-semibold text-white shadow-xs hover:bg-amber-600 active:scale-[0.97] transition-all cursor-pointer whitespace-nowrap"
                          >
                            Xếp bù
                          </button>
                        ) : (
                          <span className="inline-block py-2 text-[11px] font-medium text-slate-400 dark:text-[#A1A1AA]/70 line-through opacity-75 whitespace-nowrap">
                            {isPendingMakeup ? 'Chờ xếp bù' : 'Đã nghỉ'}
                          </span>
                        )
                      ) : readOnly ? (
                        <div className="inline-flex min-h-[38px] w-full items-center justify-end">
                          <span
                            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] leading-none whitespace-nowrap border ${
                              isTaught
                                ? 'font-semibold bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30'
                                : 'font-medium bg-slate-100 text-slate-600 border-slate-200/80 dark:bg-[#3A3A3C] dark:text-[#A1A1AA] dark:border-[#3F3F42]'
                            }`}
                          >
                            {isTaught && (
                              <Check className="h-3 w-3 shrink-0 stroke-[2.5]" aria-hidden="true" />
                            )}
                            <span>{isTaught ? 'Đã dạy' : 'Chưa dạy'}</span>
                          </span>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleSessionStatus?.(ses);
                          }}
                          aria-pressed={isTaught}
                          aria-label={
                            isTaught
                              ? `Đánh dấu buổi ${formatShortDate(ses.date)} là chưa dạy`
                              : `Đánh dấu buổi ${formatShortDate(ses.date)} là đã dạy`
                          }
                          className="inline-flex min-h-[38px] w-full items-center justify-end rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer"
                        >
                          <span
                            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] leading-none whitespace-nowrap border transition-colors ${
                              isTaught
                                ? 'font-semibold bg-emerald-50 text-emerald-700 border-emerald-200/80 hover:bg-emerald-100/80 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30 dark:hover:bg-emerald-500/25'
                                : 'font-medium bg-slate-100 text-slate-600 border-slate-200/80 hover:bg-slate-200/70 dark:bg-[#3A3A3C] dark:text-[#A1A1AA] dark:border-[#3F3F42] dark:hover:bg-[#48484A] dark:hover:text-[#F4F4F5]'
                            }`}
                          >
                            {isTaught && (
                              <Check className="h-3 w-3 shrink-0 stroke-[2.5]" aria-hidden="true" />
                            )}
                            <span>{isTaught ? 'Đã dạy' : 'Chưa dạy'}</span>
                          </span>
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              );
            });
          })}
        </tbody>
      </table>
    </div>
  );
};
