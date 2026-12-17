import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Eye, MapPin, Pencil, StickyNote, Trash2, X } from 'lucide-react';
import { useHistoryLayer } from '../hooks/useHistoryNavigation';
import type { Course, School, TeachingSession } from '../types/schedule';
import { formatFullDate, getDayOfWeek } from '../utils/date';
import { formatPeriodLabel, getDayLabel, getShiftBadgeClass, SHIFT_MAP } from '../utils/periods';
import { BottomSheet } from './BottomSheet';

interface DayConflictsSheetProps {
  open: boolean;
  date: string | null;
  sessions: TeachingSession[];
  allSessions: TeachingSession[];
  schools: School[];
  courses: Course[];
  onClose: () => void;
  onEditSession: (session: TeachingSession) => void;
  onDeleteSession: (sessionId: string) => void;
  readOnly?: boolean;
  hasUpperOverlay?: boolean;
}

export const DayConflictsSheet: React.FC<DayConflictsSheetProps> = ({
  open,
  date,
  sessions,
  allSessions,
  schools,
  courses,
  onClose,
  onEditSession,
  onDeleteSession,
  readOnly = false,
  hasUpperOverlay = false,
}) => {
  const [confirmDeleteSession, setConfirmDeleteSession] = useState<TeachingSession | null>(null);

  const schoolMap = useMemo(() => new Map(schools.map((s) => [s.id, s])), [schools]);
  const courseMap = useMemo(() => new Map(courses.map((c) => [c.id, c])), [courses]);

  const courseActiveCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of allSessions) {
      if (s.courseId && s.status !== 'off') {
        counts.set(s.courseId, (counts.get(s.courseId) ?? 0) + 1);
      }
    }
    return counts;
  }, [allSessions]);

  // Clear confirmation dialog if sheet closes, switches to readOnly, or target session disappears
  useEffect(() => {
    if (!open || readOnly) {
      setConfirmDeleteSession(null);
      return;
    }
    if (confirmDeleteSession && !sessions.some((s) => s.id === confirmDeleteSession.id)) {
      setConfirmDeleteSession(null);
    }
  }, [open, readOnly, sessions, confirmDeleteSession]);

  // Register delete confirmation modal above the list sheet in Android Back stack
  useHistoryLayer(
    open && !readOnly && Boolean(confirmDeleteSession),
    () => setConfirmDeleteSession(null),
    { priority: 10 }
  );

  // Close delete confirmation on Escape without dismissing the list sheet underneath
  useEffect(() => {
    if (!open || readOnly || !confirmDeleteSession) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setConfirmDeleteSession(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, readOnly, confirmDeleteSession]);

  const sortedSessions = useMemo(
    () =>
      [...sessions].sort((a, b) => {
        if (a.startPeriod !== b.startPeriod) return a.startPeriod - b.startPeriod;
        return a.startTime.localeCompare(b.startTime);
      }),
    [sessions]
  );

  const formattedDate = date ? formatFullDate(date) : '';
  const dayLabel = date ? getDayLabel(getDayOfWeek(date)) : '';

  return (
    <>
      <BottomSheet
        open={open && Boolean(date)}
        onClose={onClose}
        title={date ? `Lịch trùng ngày ${formattedDate}` : 'Lịch trùng'}
        subtitle={
          date
            ? `${dayLabel} · ${sortedSessions.length} buổi dạy bị trùng khung giờ / ca dạy`
            : undefined
        }
        historyPriority={0}
        zIndexClass="z-50"
        disableEscape={hasUpperOverlay || Boolean(confirmDeleteSession)}
        footer={
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] w-full rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white/80 dark:bg-[#3A3A3C] text-sm font-semibold text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#48484A] transition-colors cursor-pointer"
          >
            Đóng
          </button>
        }
      >
        <div className="space-y-3">
          {readOnly && (
            <div className="rounded-xl border border-amber-200/80 dark:border-amber-500/30 bg-amber-50/80 dark:bg-amber-500/15 px-3 py-2.5 flex items-center gap-2 text-xs font-medium text-amber-800 dark:text-amber-200">
              <Eye className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Chế độ chỉ xem — Không thể chỉnh sửa hoặc xóa buổi dạy.</span>
            </div>
          )}

          {sortedSessions.map((ses) => {
            const school = schoolMap.get(ses.schoolId);
            const course = ses.courseId ? courseMap.get(ses.courseId) : undefined;
            const totalSessions = ses.courseId ? courseActiveCounts.get(ses.courseId) : undefined;
            const shiftInfo = SHIFT_MAP[ses.shift];
            const typeLabel = ses.scheduleType === 'fixed' ? 'Cố định' : 'Thỉnh giảng';
            const roomLabel = ses.room?.trim()
              ? /^(phòng|p\.?\s*\d|lab)/i.test(ses.room.trim())
                ? ses.room.trim()
                : `Phòng ${ses.room.trim()}`
              : 'Chưa xếp phòng';

            return (
              <div
                key={ses.id}
                className="rounded-2xl border border-red-300 dark:border-red-900/60 border-l-4 border-l-red-600 dark:border-l-red-500 bg-red-200/80 dark:bg-red-950/80 p-3.5 space-y-2 shadow-xs"
              >
                {/* Row 1: Shift + Periods/Time + Red "Trùng lịch" Badge */}
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs tabular-nums min-w-0">
                    <span
                      className={`inline-block rounded px-1.5 py-[1px] text-[10.5px] font-semibold ${getShiftBadgeClass(
                        ses.shift,
                        false
                      )}`}
                    >
                      {shiftInfo.shortLabel}
                    </span>
                    <span className="font-semibold text-red-950 dark:text-red-100">
                      {formatPeriodLabel(ses.startPeriod, ses.endPeriod)} ({ses.startTime} –{' '}
                      {ses.endTime})
                    </span>
                    {ses.isMakeup && (
                      <span className="inline-block rounded bg-amber-100 dark:bg-amber-500/20 px-1.5 py-[1px] text-[10px] font-semibold text-amber-800 dark:text-amber-200">
                        Dạy bù
                      </span>
                    )}
                  </div>
                  <span className="inline-flex shrink-0 items-center rounded bg-red-600 dark:bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white shadow-xs">
                    Trùng lịch
                  </span>
                </div>

                {/* Row 2: Course Name */}
                <h3 className="text-[15px] font-semibold leading-snug text-red-950 dark:text-red-100">
                  {ses.courseName}
                </h3>

                {/* Row 3: Class Code + Room */}
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-red-900 dark:text-red-200">
                  <span className="font-bold text-red-950 dark:text-red-100">
                    {ses.classCode || 'Chưa có mã lớp'}
                  </span>
                  <span className="text-red-400 dark:text-red-500/70" aria-hidden="true">
                    ·
                  </span>
                  <span className="inline-flex items-center gap-1 font-medium">
                    <MapPin className="h-3.5 w-3.5 shrink-0 opacity-80" aria-hidden="true" />
                    <span>{roomLabel}</span>
                  </span>
                </div>

                {/* Row 4: School + Schedule Type + Progress */}
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-red-900/90 dark:text-red-200/90">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="h-2 w-2 rounded-full shrink-0"
                      style={{ backgroundColor: school?.color ?? '#DC2626' }}
                      aria-hidden="true"
                    />
                    <span className="truncate font-semibold">
                      {school?.name ?? 'Chưa phân trường'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="shrink-0">{typeLabel}</span>
                  </div>

                  {ses.courseId && ses.sessionNumber && course ? (
                    <span className="shrink-0 tabular-nums font-medium">
                      Buổi {ses.sessionNumber}/{totalSessions ?? ses.sessionNumber} ·{' '}
                      {ses.cumulativePeriods}/{course.totalPeriods} tiết
                    </span>
                  ) : (
                    <span className="shrink-0 tabular-nums font-medium">
                      {ses.periodCount} tiết{ses.isStandalone ? ' · Lẻ' : ''}
                    </span>
                  )}
                </div>

                {/* Optional Note */}
                {ses.note && (
                  <div className="flex items-start gap-1.5 text-[11px] text-red-900/85 dark:text-red-200/85 border-t border-red-300/70 dark:border-red-900/60 pt-1.5">
                    <StickyNote className="h-3.5 w-3.5 mt-0.5 shrink-0 opacity-80" />
                    <span className="line-clamp-2">{ses.note}</span>
                  </div>
                )}

                {/* Row 5: Direct Edit / Delete Actions (Hidden & Blocked in Viewer Mode) */}
                {!readOnly && (
                  <div className="pt-2 border-t border-red-300/70 dark:border-red-900/60 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => onEditSession(ses)}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-red-300/80 dark:border-red-800/80 bg-white/90 dark:bg-[#2C2C2E]/90 px-3.5 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-white dark:hover:bg-[#3A3A3C] active:scale-[0.98] transition-all cursor-pointer"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      Sửa
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteSession(ses)}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-red-400/80 dark:border-red-700/80 bg-red-600/10 dark:bg-red-500/15 px-3.5 text-xs font-semibold text-red-800 dark:text-red-200 hover:bg-red-600 hover:text-white dark:hover:bg-red-600 dark:hover:text-white active:scale-[0.98] transition-all cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Xóa
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </BottomSheet>

      {/* Delete Confirmation Dialog */}
      {open && !readOnly && confirmDeleteSession && (
        <div
          className="fixed inset-0 z-[58] flex items-center justify-center p-4 animate-fade-in"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="confirm-delete-conflict-session-title"
        >
          <div
            className="absolute inset-0 bg-slate-900/50 dark:bg-black/70 backdrop-blur-sm"
            onClick={() => setConfirmDeleteSession(null)}
            aria-hidden="true"
          />
          <div className="glass-modal relative z-10 w-full max-w-sm rounded-2xl border border-white/75 dark:border-white/12 bg-white/95 dark:bg-[#2C2C2E]/95 p-5 shadow-2xl space-y-4 animate-sheet-up">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400">
                  <AlertTriangle className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h3
                    id="confirm-delete-conflict-session-title"
                    className="text-sm font-bold text-slate-900 dark:text-[#F4F4F5]"
                  >
                    Xác nhận xóa buổi dạy?
                  </h3>
                  <p className="mt-1 text-xs text-slate-600 dark:text-[#A1A1AA] leading-relaxed">
                    Bạn sắp xóa buổi{' '}
                    <strong className="text-slate-900 dark:text-[#F4F4F5]">
                      {confirmDeleteSession.classCode || confirmDeleteSession.courseName}
                    </strong>{' '}
                    ({SHIFT_MAP[confirmDeleteSession.shift].shortLabel} ·{' '}
                    {formatPeriodLabel(
                      confirmDeleteSession.startPeriod,
                      confirmDeleteSession.endPeriod
                    )}
                    ) ngày {formatFullDate(confirmDeleteSession.date)}.
                  </p>
                  {confirmDeleteSession.courseId && (
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-[#A1A1AA]">
                      Tiến độ số tiết của các buổi còn lại trong môn sẽ được tự động cập nhật.
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setConfirmDeleteSession(null)}
                aria-label="Đóng xác nhận xóa"
                className="flex h-8 w-8 -mr-1 -mt-1 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-[#A1A1AA] dark:hover:bg-white/10 dark:hover:text-[#F4F4F5] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setConfirmDeleteSession(null)}
                className="min-h-[42px] flex-1 rounded-xl border border-slate-200 dark:border-[#3F3F42] text-xs font-semibold text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#3A3A3C] transition-colors cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = confirmDeleteSession.id;
                  setConfirmDeleteSession(null);
                  onDeleteSession(id);
                }}
                className="min-h-[42px] flex-1 rounded-xl bg-rose-600 text-xs font-semibold text-white hover:bg-rose-700 active:scale-[0.98] transition-all cursor-pointer"
              >
                Xác nhận xóa
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
