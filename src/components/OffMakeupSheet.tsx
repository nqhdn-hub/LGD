import React, { useEffect, useMemo, useState } from 'react';
import { CalendarClock, CalendarOff, CalendarPlus } from 'lucide-react';
import type { Course, TeachingSession } from '../types/schedule';
import { addDays, formatDateWithDay, formatFullDate, getTodayISO } from '../utils/date';
import { formatPeriodLabel, SHIFT_MAP } from '../utils/periods';
import { getProjectedAutoMakeup, type CustomMakeupOption } from '../utils/scheduleEngine';
import { BottomSheet } from './BottomSheet';
import { ShiftPeriodPicker, type ShiftTimeValue } from './ShiftPeriodPicker';

export type OffMakeupConfirmPayload =
  | { mode: 'auto' }
  | { mode: 'custom'; customMakeup: CustomMakeupOption }
  | { mode: 'pending' };

interface OffMakeupSheetProps {
  open: boolean;
  onClose: () => void;
  session: TeachingSession | null;
  course?: Course;
  allSessions: TeachingSession[];
  onConfirm: (sessionId: string, payload: OffMakeupConfirmPayload) => boolean;
}

export const OffMakeupSheet: React.FC<OffMakeupSheetProps> = ({
  open,
  onClose,
  session,
  course,
  allSessions,
  onConfirm,
}) => {
  const [option, setOption] = useState<'auto' | 'custom' | 'pending'>('auto');
  const [customDate, setCustomDate] = useState('');
  const [customRoom, setCustomRoom] = useState('');
  const [shiftVal, setShiftVal] = useState<ShiftTimeValue>({
    shift: 'morning',
    startPeriod: 1,
    endPeriod: 5,
    startTime: '07:30',
    endTime: '11:00',
    periodCount: 5,
  });
  const [error, setError] = useState<string | null>(null);

  const isSchedulingPendingMakeup = session?.status === 'off';

  const projectedAuto = useMemo(() => {
    if (!session) return null;
    return getProjectedAutoMakeup(course, allSessions, session.id);
  }, [course, allSessions, session]);

  useEffect(() => {
    if (!open || !session) return;
    const isPending = session.status === 'off';
    const todayISO = getTodayISO();
    const suggestedDate = isPending
      ? session.date >= todayISO
        ? addDays(session.date, 1)
        : todayISO
      : addDays(session.date, 1);

    setOption(isPending ? 'custom' : 'auto');
    setCustomDate(suggestedDate);
    setCustomRoom(session.room);
    setShiftVal({
      shift: session.shift,
      startPeriod: session.startPeriod,
      endPeriod: session.endPeriod,
      startTime: session.startTime,
      endTime: session.endTime,
      periodCount: session.periodCount,
    });
    setError(null);
  }, [open, session]);

  if (!session) return null;

  const periodChanged = shiftVal.periodCount !== session.periodCount;
  const isSubmittingPending =
    !isSchedulingPendingMakeup &&
    (option === 'pending' || (option === 'custom' && !customDate.trim()));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (option === 'auto') {
      const ok = onConfirm(session.id, { mode: 'auto' });
      if (ok) onClose();
      return;
    }

    if (option === 'pending') {
      const ok = onConfirm(session.id, { mode: 'pending' });
      if (ok) onClose();
      return;
    }

    if (!customDate.trim()) {
      if (!isSchedulingPendingMakeup) {
        const ok = onConfirm(session.id, { mode: 'pending' });
        if (ok) onClose();
        return;
      }
      setError('Vui lòng chọn ngày dạy bù cụ thể.');
      return;
    }

    const ok = onConfirm(session.id, {
      mode: 'custom',
      customMakeup: {
        date: customDate.trim(),
        room: customRoom,
        shift: shiftVal.shift,
        startPeriod: shiftVal.startPeriod,
        endPeriod: shiftVal.endPeriod,
        periodCount: shiftVal.periodCount,
        startTime: shiftVal.startTime,
        endTime: shiftVal.endTime,
      },
    });
    if (ok) onClose();
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      historyPriority={8}
      zIndexClass="z-[55]"
      title={isSchedulingPendingMakeup ? 'Xếp lịch dạy bù' : 'Nghỉ / Dời buổi dạy'}
      subtitle={`${session.classCode} · ${session.courseName} (${formatDateWithDay(session.date)})`}
      footer={
        <div className="flex gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[46px] flex-1 rounded-xl border border-slate-200 dark:border-[#3F3F42] text-sm font-medium text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#3A3A3C] cursor-pointer"
          >
            Hủy
          </button>
          <button
            type="submit"
            form="off-makeup-form"
            className={`min-h-[46px] flex-[1.5] rounded-xl text-sm font-semibold text-white cursor-pointer transition-colors ${
              isSubmittingPending
                ? 'bg-amber-600 hover:bg-amber-700'
                : 'bg-blue-600 hover:bg-blue-700'
            }`}
          >
            {isSchedulingPendingMakeup
              ? 'Xác nhận xếp bù'
              : isSubmittingPending
              ? 'Xác nhận nghỉ (chờ bù)'
              : 'Xác nhận nghỉ & dời'}
          </button>
        </div>
      }
    >
      <form id="off-makeup-form" onSubmit={handleSubmit} className="space-y-3.5">
        {error && (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        <p className="text-xs text-slate-500 dark:text-[#A1A1AA] leading-relaxed">
          {isSchedulingPendingMakeup ? (
            <>
              Buổi ngày{' '}
              <strong className="text-slate-800 dark:text-[#F4F4F5]">
                {formatFullDate(session.date)}
              </strong>{' '}
              ({SHIFT_MAP[session.shift].shortLabel} ·{' '}
              {formatPeriodLabel(session.startPeriod, session.endPeriod)}, {session.periodCount}{' '}
              tiết) đang ở trạng thái{' '}
              <strong className="text-amber-600 dark:text-amber-400">Nghỉ · Chờ xếp bù</strong>.
              Chọn phương án tạo buổi bù:
            </>
          ) : (
            <>
              Buổi ngày{' '}
              <strong className="text-slate-800 dark:text-[#F4F4F5]">
                {formatFullDate(session.date)}
              </strong>{' '}
              ({SHIFT_MAP[session.shift].shortLabel} ·{' '}
              {formatPeriodLabel(session.startPeriod, session.endPeriod)}, {session.periodCount}{' '}
              tiết) sẽ chuyển sang trạng thái{' '}
              <strong className="text-rose-600 dark:text-rose-400">Nghỉ</strong>. Chọn phương án xử
              lý lịch bù:
            </>
          )}
        </p>

        {/* Option A: Auto push to end */}
        <button
          type="button"
          onClick={() => {
            setOption('auto');
            setError(null);
          }}
          className={`w-full text-left rounded-2xl border p-3.5 transition-colors cursor-pointer ${
            option === 'auto'
              ? 'border-blue-600/80 bg-blue-50/75 dark:border-blue-500/80 dark:bg-blue-950/35'
              : 'border-slate-200/75 dark:border-white/10 bg-white/60 dark:bg-[#1C1C1E]/60 hover:bg-white/85 dark:hover:bg-[#3A3A3C]/50'
          }`}
        >
          <div className="flex items-start gap-3">
            <span
              className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                option === 'auto'
                  ? 'border-blue-600 dark:border-blue-400'
                  : 'border-slate-300 dark:border-[#52525B]'
              }`}
            >
              {option === 'auto' && (
                <span className="h-2 w-2 rounded-full bg-blue-600 dark:bg-blue-400" />
              )}
            </span>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-[#F4F4F5]">
                <CalendarPlus className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
                Tự động đẩy xuống cuối
              </div>
              <p className="text-xs text-slate-500 dark:text-[#A1A1AA] leading-relaxed">
                Sinh thêm 1 buổi bù cùng số tiết ({session.periodCount} tiết) vào ngày học kế tiếp
                sau buổi cuối cùng của môn.
              </p>
              {projectedAuto && (
                <p className="text-xs font-medium text-blue-700 dark:text-blue-300 tabular-nums pt-0.5">
                  Dự kiến: {formatDateWithDay(projectedAuto.date)}
                  {projectedAuto.room ? ` · Phòng ${projectedAuto.room}` : ''}
                </p>
              )}
            </div>
          </div>
        </button>

        {/* Option B: Custom date, shift & room */}
        <div
          className={`rounded-2xl border transition-colors ${
            option === 'custom'
              ? 'border-blue-600/80 bg-blue-50/45 dark:border-blue-500/80 dark:bg-blue-950/25'
              : 'border-slate-200/75 dark:border-white/10 bg-white/60 dark:bg-[#1C1C1E]/60'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              setOption('custom');
              setError(null);
            }}
            className="w-full text-left p-3.5 cursor-pointer"
          >
            <div className="flex items-start gap-3">
              <span
                className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                  option === 'custom'
                    ? 'border-blue-600 dark:border-blue-400'
                    : 'border-slate-300 dark:border-[#52525B]'
                }`}
              >
                {option === 'custom' && (
                  <span className="h-2 w-2 rounded-full bg-blue-600 dark:bg-blue-400" />
                )}
              </span>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-[#F4F4F5]">
                  <CalendarClock className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  Chọn ngày & ca dạy bù cụ thể
                </div>
                <p className="text-xs text-slate-500 dark:text-[#A1A1AA] leading-relaxed">
                  Tự chọn ngày, ca/tiết và phòng dạy bù; hệ thống tự sắp xếp lại thứ tự buổi và số
                  tiết lũy kế.
                </p>
              </div>
            </div>
          </button>

          {option === 'custom' && (
            <div className="border-t border-blue-200/70 dark:border-blue-900/50 px-3.5 pb-3.5 pt-3 space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <label className="block">
                  <div className="mb-1 flex items-center justify-between gap-1">
                    <span className="text-xs font-medium text-slate-700 dark:text-[#A1A1AA]">
                      Ngày dạy bù
                    </span>
                    {!isSchedulingPendingMakeup && customDate && (
                      <button
                        type="button"
                        onClick={() => {
                          setCustomDate('');
                          setError(null);
                        }}
                        className="text-[11px] font-medium text-amber-700 hover:text-amber-800 dark:text-amber-300 dark:hover:text-amber-200 cursor-pointer"
                      >
                        Để trống
                      </button>
                    )}
                  </div>
                  <input
                    type="date"
                    value={customDate}
                    onChange={(e) => {
                      setCustomDate(e.target.value);
                      setError(null);
                    }}
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm tabular-nums text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-700 dark:text-[#A1A1AA]">
                    Phòng học
                  </span>
                  <input
                    type="text"
                    placeholder="VD: A204"
                    value={customRoom}
                    onChange={(e) => setCustomRoom(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                </label>
              </div>

              {!isSchedulingPendingMakeup && !customDate.trim() && (
                <p className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                  Đang để trống ngày dạy bù — buổi sẽ được đánh dấu Nghỉ · Chờ xếp bù để bạn cập
                  nhật sau.
                </p>
              )}

              <div className="rounded-xl border border-slate-200/75 dark:border-white/10 bg-white/55 dark:bg-[#1C1C1E]/60 p-2.5">
                <ShiftPeriodPicker value={shiftVal} onChange={setShiftVal} />
              </div>

              {course && periodChanged && (
                <p className="text-[11px] text-blue-700 dark:text-blue-300">
                  Số tiết buổi bù ({shiftVal.periodCount} tiết) khác buổi cũ ({session.periodCount}{' '}
                  tiết) — hệ thống sẽ tự cân chỉnh buổi cuối để tổng tiết môn vẫn khớp{' '}
                  {course.totalPeriods} tiết.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Option C: Pending makeup (update later) */}
        {!isSchedulingPendingMakeup && (
          <button
            type="button"
            onClick={() => {
              setOption('pending');
              setError(null);
            }}
            className={`w-full text-left rounded-2xl border p-3.5 transition-colors cursor-pointer ${
              option === 'pending'
                ? 'border-amber-500/90 bg-amber-50/80 dark:border-amber-500/80 dark:bg-amber-950/35'
                : 'border-slate-200/75 dark:border-white/10 bg-white/60 dark:bg-[#1C1C1E]/60 hover:bg-white/85 dark:hover:bg-[#3A3A3C]/50'
            }`}
          >
            <div className="flex items-start gap-3">
              <span
                className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                  option === 'pending'
                    ? 'border-amber-600 dark:border-amber-400'
                    : 'border-slate-300 dark:border-[#52525B]'
                }`}
              >
                {option === 'pending' && (
                  <span className="h-2 w-2 rounded-full bg-amber-600 dark:bg-amber-400" />
                )}
              </span>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-[#F4F4F5]">
                  <CalendarOff className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  Chưa xếp lịch bù (cập nhật sau)
                </div>
                <p className="text-xs text-slate-500 dark:text-[#A1A1AA] leading-relaxed">
                  Chỉ đánh dấu buổi này nghỉ (không cộng tiết, chưa tạo buổi bù). Thẻ sẽ gắn nhãn{' '}
                  <strong className="text-amber-700 dark:text-amber-300">Chờ xếp bù</strong> kèm nút{' '}
                  <strong>Xếp bù</strong> để cập nhật bất cứ lúc nào.
                </p>
              </div>
            </div>
          </button>
        )}
      </form>
    </BottomSheet>
  );
};
