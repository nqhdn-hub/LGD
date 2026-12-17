import React, { useEffect, useMemo } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { useHistoryLayer } from '../hooks/useHistoryNavigation';
import type { School } from '../types/schedule';
import type { ScheduleConflict } from '../utils/conflicts';
import { formatDateWithDay } from '../utils/date';
import { formatPeriodLabel, SHIFT_MAP } from '../utils/periods';

interface ConflictWarningSheetProps {
  open: boolean;
  conflicts: ScheduleConflict[];
  schools: School[];
  onBackToEdit: () => void;
  onForceSave: () => void;
}

const MAX_VISIBLE = 15;

export const ConflictWarningSheet: React.FC<ConflictWarningSheetProps> = ({
  open,
  conflicts,
  schools,
  onBackToEdit,
  onForceSave,
}) => {
  const schoolMap = useMemo(() => new Map(schools.map((s) => [s.id, s])), [schools]);

  useHistoryLayer(open && conflicts.length > 0, onBackToEdit, { priority: 20 });

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onBackToEdit();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onBackToEdit]);

  if (!open || conflicts.length === 0) return null;

  const visible = conflicts.slice(0, MAX_VISIBLE);
  const remainingCount = conflicts.length - visible.length;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center sm:p-4 animate-fade-in"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="conflict-dialog-title"
    >
      <div
        className="absolute inset-0 bg-slate-900/45 dark:bg-black/65 backdrop-blur-sm"
        onClick={onBackToEdit}
        aria-hidden="true"
      />
      <div className="glass-modal relative z-10 flex w-full sm:max-w-lg flex-col max-h-[88vh] rounded-t-3xl sm:rounded-2xl bg-white/88 dark:bg-[#2C2C2E]/90 border border-amber-300/80 dark:border-amber-600/40 animate-sheet-up">
        <div className="flex justify-center pt-2.5 pb-1 sm:hidden">
          <div className="h-1 w-10 rounded-full bg-slate-400/50 dark:bg-white/20" />
        </div>

        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 pt-2 pb-3 sm:pt-4 border-b border-amber-200/60 dark:border-amber-900/40 bg-amber-50/70 dark:bg-amber-950/30 rounded-t-3xl sm:rounded-t-2xl">
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <h2
                id="conflict-dialog-title"
                className="text-base font-semibold text-amber-950 dark:text-amber-100 leading-snug"
              >
                Phát hiện trùng lịch ({conflicts.length})
              </h2>
              <p className="mt-0.5 text-xs text-amber-800/80 dark:text-amber-200/80">
                Vui lòng kiểm tra các buổi bị xung đột bên dưới trước khi lưu.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onBackToEdit}
            aria-label="Đóng cảnh báo"
            className="flex h-9 w-9 -mr-1.5 -mt-1 shrink-0 items-center justify-center rounded-full text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/40 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Conflict List */}
        <div className="flex-1 overflow-y-auto px-5 py-3.5 space-y-2.5">
          {visible.map((conflict) => {
            const ex = conflict.existing;
            const exSchool = schoolMap.get(ex.schoolId);
            const reasonText = conflict.reasons
              .map((r) => (r === 'time_overlap' ? 'Trùng giờ / tiết' : 'Trùng môn & lớp'))
              .join(' · ');

            return (
              <div
                key={conflict.id}
                className="rounded-xl border border-slate-200/70 dark:border-white/10 bg-white/65 dark:bg-[#1C1C1E]/75 p-3 space-y-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                  <span className="font-semibold text-slate-900 dark:text-[#F4F4F5] tabular-nums">
                    {formatDateWithDay(ex.date)}
                  </span>
                  <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                    {reasonText}
                  </span>
                </div>
                <p className="text-xs text-slate-700 dark:text-[#A1A1AA] tabular-nums">
                  {SHIFT_MAP[ex.shift].shortLabel} · {formatPeriodLabel(ex.startPeriod, ex.endPeriod)} ({ex.startTime}–{ex.endTime})
                </p>
                <p className="text-xs font-medium text-slate-900 dark:text-[#F4F4F5]">
                  {ex.courseName} - <span className="font-semibold">{ex.classCode}</span>
                </p>
                <p className="text-[11px] font-medium" style={{ color: exSchool?.color ?? '#64748B' }}>
                  {exSchool?.name ?? 'Chưa phân trường'}
                </p>
              </div>
            );
          })}

          {remainingCount > 0 && (
            <p className="pt-1 text-center text-xs text-slate-500 dark:text-[#A1A1AA]">
              Và {remainingCount} xung đột khác...
            </p>
          )}
        </div>

        {/* Actions */}
        <div className="border-t border-slate-200/60 dark:border-white/10 px-5 py-3.5 pb-safe bg-white/60 dark:bg-[#2C2C2E]/60 backdrop-blur-md sm:rounded-b-2xl flex flex-col-reverse sm:flex-row gap-2.5">
          <button
            type="button"
            onClick={onForceSave}
            className="min-h-[44px] flex-1 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/35 px-4 text-xs sm:text-sm font-semibold text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50 cursor-pointer transition-colors"
          >
            Vẫn lưu (Bỏ qua cảnh báo)
          </button>
          <button
            type="button"
            onClick={onBackToEdit}
            className="min-h-[44px] flex-1 rounded-xl bg-blue-600 px-4 text-xs sm:text-sm font-semibold text-white hover:bg-blue-700 cursor-pointer transition-colors"
          >
            Quay lại chỉnh sửa
          </button>
        </div>
      </div>
    </div>
  );
};
