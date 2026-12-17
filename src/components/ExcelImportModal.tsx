import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  X,
  XCircle,
} from 'lucide-react';
import { useHistoryLayer } from '../hooks/useHistoryNavigation';
import type { ExcelRowStatus, ExcelValidationSummary } from '../utils/excelImport';

interface ExcelImportModalProps {
  open: boolean;
  summary: ExcelValidationSummary | null;
  busy?: boolean;
  onClose: () => void;
  onConfirmImport: () => Promise<void> | void;
}

type StatusFilter = 'all' | ExcelRowStatus;

export const ExcelImportModal: React.FC<ExcelImportModalProps> = ({
  open,
  summary,
  busy = false,
  onClose,
  onConfirmImport,
}) => {
  const [filter, setFilter] = useState<StatusFilter>('all');

  useHistoryLayer(
    open && Boolean(summary),
    () => {
      if (!busy) onClose();
    },
    { priority: 10 }
  );

  useEffect(() => {
    if (open) {
      setFilter('all');
    }
  }, [open, summary?.fileName]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onClose]);

  const filteredRows = useMemo(() => {
    if (!summary) return [];
    if (filter === 'all') return summary.rows;
    return summary.rows.filter((r) => r.status === filter);
  }, [summary, filter]);

  if (!open || !summary || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center sm:p-4 animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="excel-import-dialog-title"
    >
      <div
        className="absolute inset-0 bg-slate-900/45 dark:bg-black/65 backdrop-blur-sm"
        onClick={() => {
          if (!busy) onClose();
        }}
        aria-hidden="true"
      />

      <div className="glass-modal relative z-10 flex w-full sm:max-w-2xl flex-col max-h-[90vh] rounded-t-3xl sm:rounded-2xl bg-white/90 dark:bg-[#2C2C2E]/95 border border-white/75 dark:border-white/12 animate-sheet-up">
        <div className="flex justify-center pt-2.5 pb-1 sm:hidden">
          <div className="h-1 w-10 rounded-full bg-slate-400/50 dark:bg-white/20" />
        </div>

        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 pt-2 pb-3 sm:pt-4 border-b border-slate-200/70 dark:border-white/10">
          <div className="flex items-start gap-2.5 min-w-0">
            <FileSpreadsheet className="h-5 w-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <h2
                id="excel-import-dialog-title"
                className="text-base font-semibold text-slate-900 dark:text-[#F4F4F5] leading-snug"
              >
                Xem trước nhập lịch Excel
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-[#A1A1AA] truncate">
                {summary.fileName} · {summary.totalRows} dòng dữ liệu
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Đóng hộp thoại xem trước Excel"
            className="flex h-9 w-9 -mr-1.5 -mt-1 shrink-0 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 dark:text-[#A1A1AA] dark:hover:bg-[#3A3A3C] disabled:opacity-40 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Summary table & Filter */}
        <div className="px-5 pt-3.5 pb-2.5 space-y-3 border-b border-slate-200/60 dark:border-white/10">
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => setFilter((f) => (f === 'valid' ? 'all' : 'valid'))}
              className={`rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                filter === 'valid'
                  ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-500/20'
                  : 'border-emerald-200/80 dark:border-emerald-500/25 bg-emerald-50/60 dark:bg-emerald-500/10 hover:bg-emerald-50 dark:hover:bg-emerald-500/15'
              }`}
            >
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                Hợp lệ
              </div>
              <p className="mt-0.5 text-lg font-bold tabular-nums text-emerald-800 dark:text-emerald-200">
                {summary.validCount}
              </p>
            </button>

            <button
              type="button"
              onClick={() => setFilter((f) => (f === 'warning' ? 'all' : 'warning'))}
              className={`rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                filter === 'warning'
                  ? 'border-amber-500 bg-amber-50 dark:bg-amber-500/20'
                  : 'border-amber-200/80 dark:border-amber-500/25 bg-amber-50/60 dark:bg-amber-500/10 hover:bg-amber-50 dark:hover:bg-amber-500/15'
              }`}
            >
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                Cảnh báo
              </div>
              <p className="mt-0.5 text-lg font-bold tabular-nums text-amber-800 dark:text-amber-200">
                {summary.warningCount}
              </p>
            </button>

            <button
              type="button"
              onClick={() => setFilter((f) => (f === 'error' ? 'all' : 'error'))}
              className={`rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                filter === 'error'
                  ? 'border-rose-500 bg-rose-50 dark:bg-rose-500/20'
                  : 'border-rose-200/80 dark:border-rose-500/25 bg-rose-50/60 dark:bg-rose-500/10 hover:bg-rose-50 dark:hover:bg-rose-500/15'
              }`}
            >
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                <XCircle className="h-3.5 w-3.5 shrink-0" />
                Lỗi
              </div>
              <p className="mt-0.5 text-lg font-bold tabular-nums text-rose-800 dark:text-rose-200">
                {summary.errorCount}
              </p>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-[#A1A1AA]">
            <span>
              Chạm vào ô trạng thái phía trên để lọc nhanh, hoặc xem toàn bộ bên dưới.
            </span>
            {filter !== 'all' && (
              <button
                type="button"
                onClick={() => setFilter('all')}
                className="font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                Hiện tất cả ({summary.totalRows})
              </button>
            )}
          </div>
        </div>

        {/* Rows preview list */}
        <div className="flex-1 overflow-y-auto px-5 py-3.5 space-y-2.5">
          {filteredRows.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500 dark:text-[#A1A1AA]">
              Không có dòng nào thuộc trạng thái đang lọc.
            </div>
          ) : (
            filteredRows.map((row) => {
              const badgeStyles =
                row.status === 'valid'
                  ? 'border-emerald-300/80 dark:border-emerald-500/35 bg-emerald-50/80 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
                  : row.status === 'warning'
                  ? 'border-amber-300/80 dark:border-amber-500/35 bg-amber-50/80 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300'
                  : 'border-rose-300/80 dark:border-rose-500/35 bg-rose-50/80 dark:bg-rose-500/15 text-rose-800 dark:text-rose-300';

              const cardBorder =
                row.status === 'valid'
                  ? 'border-emerald-200/75 dark:border-emerald-500/20 bg-white/75 dark:bg-[#1C1C1E]/75'
                  : row.status === 'warning'
                  ? 'border-amber-200/90 dark:border-amber-500/30 bg-amber-50/35 dark:bg-amber-950/20'
                  : 'border-rose-200/90 dark:border-rose-500/30 bg-rose-50/40 dark:bg-rose-950/20';

              const statusLabel =
                row.status === 'valid'
                  ? 'Hợp lệ'
                  : row.status === 'warning'
                  ? 'Cảnh báo'
                  : 'Lỗi';

              return (
                <div
                  key={`${row.rowNumber}-${row.classCode}-${row.dateDisplay}`}
                  className={`rounded-xl border p-3 space-y-1.5 ${cardBorder}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="inline-flex items-center rounded-md bg-slate-100 dark:bg-[#3A3A3C] px-2 py-0.5 text-[11px] font-bold tabular-nums text-slate-700 dark:text-[#F4F4F5]">
                        Dòng {row.rowNumber}
                      </span>
                      <span className="text-xs font-semibold text-slate-900 dark:text-[#F4F4F5] truncate">
                        {row.classCode || '(Chưa có mã lớp)'}
                        {row.courseName ? ` · ${row.courseName}` : ''}
                      </span>
                    </div>

                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${badgeStyles}`}
                    >
                      {row.status === 'valid' && <CheckCircle2 className="h-3 w-3" />}
                      {row.status === 'warning' && <AlertTriangle className="h-3 w-3" />}
                      {row.status === 'error' && <XCircle className="h-3 w-3" />}
                      {statusLabel}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-600 dark:text-[#A1A1AA] tabular-nums">
                    <span>{row.schoolName || '(Chưa có trường)'}</span>
                    {row.academicYear && <span>· {row.academicYear}</span>}
                    <span>· {row.dateDisplay || '(Chưa có ngày)'}</span>
                    <span>
                      · {row.startTime || '--:--'}–{row.endTime || '--:--'}
                    </span>
                    <span>· {row.periodCount > 0 ? `${row.periodCount} tiết` : '? tiết'}</span>
                    {row.room && <span>· {row.room}</span>}
                  </div>

                  {row.status !== 'valid' && row.reasons.length > 0 && (
                    <div
                      className={`text-[11px] font-medium leading-relaxed ${
                        row.status === 'warning'
                          ? 'text-amber-800 dark:text-amber-300'
                          : 'text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      {row.reasons.map((reason, idx) => (
                        <p key={idx}>• {reason}</p>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-slate-200/70 dark:border-white/10 px-5 py-3.5 pb-safe bg-white/75 dark:bg-[#2C2C2E]/80 backdrop-blur-md sm:rounded-b-2xl space-y-2.5">
          <p className="text-[11px] text-slate-500 dark:text-[#A1A1AA] leading-relaxed">
            Chế độ chỉ gộp dữ liệu: Chỉ thêm <strong>{summary.validCount}</strong> dòng hợp lệ vào dữ liệu hiện có (bỏ qua{' '}
            <strong>{summary.warningCount + summary.errorCount}</strong> dòng cảnh báo/lỗi, tuyệt đối không ghi đè dữ liệu cũ).
          </p>

          <div className="flex flex-col-reverse sm:flex-row gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="min-h-[44px] sm:min-w-[110px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-4 text-xs sm:text-sm font-semibold text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#48484A] disabled:opacity-50 cursor-pointer transition-colors"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={busy || summary.validCount === 0}
              onClick={() => void onConfirmImport()}
              className="min-h-[44px] flex-1 rounded-xl bg-blue-600 px-4 text-xs sm:text-sm font-semibold text-white shadow-xs shadow-blue-600/20 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
            >
              {busy
                ? 'Đang gộp dữ liệu...'
                : summary.validCount > 0
                ? `Xác nhận nhập ${summary.validCount} dòng hợp lệ`
                : 'Không có dòng hợp lệ để nhập'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
