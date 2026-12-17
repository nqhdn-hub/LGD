import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { Course, TeachingSession, WeeklySlot } from '../types/schedule';
import { formatFullDate, getTodayISO } from '../utils/date';
import { DAY_OF_WEEK_LABELS, SHIFT_MAP } from '../utils/periods';
import { createId, generateSessions } from '../utils/scheduleEngine';
import { BottomSheet } from './BottomSheet';
import { ShiftPeriodPicker, type ShiftTimeValue } from './ShiftPeriodPicker';

interface RescheduleSheetProps {
  open: boolean;
  onClose: () => void;
  course: Course | null;
  sessions: TeachingSession[];
  onConfirmReschedule: (courseId: string, effectiveDate: string, newSlots: WeeklySlot[]) => boolean;
}

function makeDefaultSlot(dayOfWeek = 1, defaultStartDate?: string): WeeklySlot {
  const cfg = SHIFT_MAP.morning;
  return {
    id: createId('slot'),
    dayOfWeek,
    room: '',
    shift: cfg.id,
    startPeriod: cfg.startPeriod,
    endPeriod: cfg.endPeriod,
    startTime: cfg.startTime,
    endTime: cfg.endTime,
    periodCount: cfg.periodCount,
    startDate: defaultStartDate,
  };
}

export const RescheduleSheet: React.FC<RescheduleSheetProps> = ({
  open,
  onClose,
  course,
  sessions,
  onConfirmReschedule,
}) => {
  const [effectiveDate, setEffectiveDate] = useState(getTodayISO());
  const [slots, setSlots] = useState<WeeklySlot[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !course) return;
    const today = getTodayISO();
    setError(null);
    setEffectiveDate(today);
    setSlots(
      course.weeklySlots.length > 0
        ? course.weeklySlots.map((s) => ({
            ...s,
            id: createId('slot'),
            startDate: s.startDate && s.startDate > today ? s.startDate : today,
            endDate: s.endDate && s.endDate >= today ? s.endDate : '',
          }))
        : [makeDefaultSlot(1, today)]
    );
  }, [open, course]);

  const handleEffectiveDateChange = (nextDate: string) => {
    const prevDate = effectiveDate;
    setEffectiveDate(nextDate);
    setSlots((prev) =>
      prev.map((sl) => {
        if (!sl.startDate || sl.startDate === prevDate || sl.startDate < nextDate) {
          return {
            ...sl,
            startDate: nextDate,
            endDate: sl.endDate && sl.endDate < nextDate ? '' : sl.endDate,
          };
        }
        return sl;
      })
    );
  };

  const normalizedSlots = useMemo(
    () =>
      slots.map((sl) => ({
        ...sl,
        startDate: sl.startDate && sl.startDate > effectiveDate ? sl.startDate : undefined,
        endDate: sl.endDate && sl.endDate.trim() ? sl.endDate.trim() : undefined,
      })),
    [slots, effectiveDate]
  );

  const calc = useMemo(() => {
    if (!course) return null;
    const kept = sessions.filter(
      (s) => s.courseId === course.id && s.date < effectiveDate && s.status !== 'off'
    );
    const keptPeriods = kept.reduce((sum, s) => sum + s.periodCount, 0);
    const remaining = Math.max(0, course.totalPeriods - keptPeriods);
    const generated =
      normalizedSlots.length > 0 && remaining > 0
        ? generateSessions(course, effectiveDate, remaining, normalizedSlots)
        : [];
    const generatedPeriods = generated.reduce((sum, s) => sum + s.periodCount, 0);
    const newEndDate = generated[generated.length - 1]?.date;
    return {
      keptCount: kept.length,
      keptPeriods,
      remaining,
      newSessionCount: generated.length,
      generatedPeriods,
      newEndDate,
    };
  }, [course, sessions, effectiveDate, normalizedSlots]);

  if (!course) return null;

  const handleUpdateShift = (slotId: string, val: ShiftTimeValue) => {
    setSlots((prev) => prev.map((s) => (s.id === slotId ? { ...s, ...val } : s)));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveDate) {
      setError('Vui lòng chọn ngày bắt đầu áp dụng.');
      return;
    }
    if (calc && calc.remaining > 0 && normalizedSlots.length === 0) {
      setError('Vui lòng thêm ít nhất 1 buổi trong tuần để rải số tiết còn lại.');
      return;
    }
    const ok = onConfirmReschedule(course.id, effectiveDate, normalizedSlots);
    if (ok) onClose();
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Điều chỉnh lịch từ ngày..."
      subtitle={`${course.classCode} · ${course.name}`}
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
            form="reschedule-form"
            className="min-h-[46px] flex-[1.5] rounded-xl bg-blue-600 text-sm font-semibold text-white hover:bg-blue-700 cursor-pointer"
          >
            Áp dụng lịch mới
          </button>
        </div>
      }
    >
      <form id="reschedule-form" onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        <label className="block">
          <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-[#A1A1AA]">
            Ngày bắt đầu áp dụng lịch mới
          </span>
          <input
            type="date"
            value={effectiveDate}
            onChange={(e) => handleEffectiveDateChange(e.target.value)}
            className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm tabular-nums text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />
        </label>

        {calc && (
          <div className="rounded-xl border border-slate-200/75 dark:border-white/10 bg-white/55 dark:bg-[#1C1C1E]/60 p-3 text-xs text-slate-600 dark:text-[#A1A1AA] space-y-1 tabular-nums">
            <p>
              Giữ nguyên trước ngày {formatFullDate(effectiveDate)}:{' '}
              <strong className="text-slate-900 dark:text-[#F4F4F5]">
                {calc.keptCount} buổi ({calc.keptPeriods} tiết)
              </strong>
            </p>
            <p>
              Số tiết còn lại cần rải:{' '}
              <strong className="text-blue-600 dark:text-blue-400">
                {calc.remaining}/{course.totalPeriods} tiết
              </strong>
            </p>
          </div>
        )}

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-800 dark:text-[#F4F4F5]">
              Lịch tuần mới ({slots.length} buổi/tuần)
            </span>
            <button
              type="button"
              onClick={() => {
                const used = new Set(slots.map((s) => s.dayOfWeek));
                const nextDay = DAY_OF_WEEK_LABELS.find((d) => !used.has(d.value))?.value ?? 1;
                setSlots((prev) => [...prev, makeDefaultSlot(nextDay, effectiveDate)]);
              }}
              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400 cursor-pointer py-1"
            >
              <Plus className="h-3.5 w-3.5" />
              Thêm buổi
            </button>
          </div>

          {slots.map((slot, idx) => (
            <div
              key={slot.id}
              className="rounded-2xl border border-slate-200/75 dark:border-white/10 bg-white/55 dark:bg-[#1C1C1E]/60 p-3 space-y-3"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-600 dark:text-[#F4F4F5]">
                  Buổi tuần #{idx + 1}
                </span>
                {slots.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setSlots((prev) => prev.filter((s) => s.id !== slot.id))}
                    aria-label="Xóa buổi"
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 dark:text-[#A1A1AA] hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <label className="block">
                  <span className="mb-1 block text-[11px] text-slate-500 dark:text-[#A1A1AA]">
                    Thứ trong tuần
                  </span>
                  <select
                    value={slot.dayOfWeek}
                    onChange={(e) =>
                      setSlots((prev) =>
                        prev.map((s) =>
                          s.id === slot.id ? { ...s, dayOfWeek: Number(e.target.value) } : s
                        )
                      )
                    }
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none"
                  >
                    {DAY_OF_WEEK_LABELS.map((d) => (
                      <option key={d.value} value={d.value}>
                        {d.full}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block">
                  <span className="mb-1 block text-[11px] text-slate-500 dark:text-[#A1A1AA]">
                    Phòng học
                  </span>
                  <input
                    type="text"
                    placeholder="VD: B302"
                    value={slot.room}
                    onChange={(e) =>
                      setSlots((prev) =>
                        prev.map((s) => (s.id === slot.id ? { ...s, room: e.target.value } : s))
                      )
                    }
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <label className="block">
                  <span className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA]">
                    Từ ngày
                  </span>
                  <input
                    type="date"
                    min={effectiveDate}
                    value={slot.startDate || effectiveDate}
                    onChange={(e) => {
                      const nextVal = e.target.value || effectiveDate;
                      setSlots((prev) =>
                        prev.map((s) =>
                          s.id === slot.id
                            ? {
                                ...s,
                                startDate: nextVal,
                                endDate: s.endDate && s.endDate < nextVal ? '' : s.endDate,
                              }
                            : s
                        )
                      );
                    }}
                    className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2.5 text-xs sm:text-sm tabular-nums text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA]">
                    <span>Đến ngày (tùy chọn)</span>
                    {slot.endDate && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          setSlots((prev) =>
                            prev.map((s) => (s.id === slot.id ? { ...s, endDate: '' } : s))
                          );
                        }}
                        className="text-blue-600 hover:text-blue-700 dark:text-blue-400 font-medium cursor-pointer"
                      >
                        Xóa
                      </button>
                    )}
                  </span>
                  <input
                    type="date"
                    min={slot.startDate || effectiveDate}
                    value={slot.endDate || ''}
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      setSlots((prev) =>
                        prev.map((s) =>
                          s.id === slot.id ? { ...s, endDate: nextVal } : s
                        )
                      );
                    }}
                    className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2.5 text-xs sm:text-sm tabular-nums text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none"
                  />
                </label>
              </div>

              <ShiftPeriodPicker
                value={{
                  shift: slot.shift,
                  startPeriod: slot.startPeriod,
                  endPeriod: slot.endPeriod,
                  startTime: slot.startTime,
                  endTime: slot.endTime,
                  periodCount: slot.periodCount,
                }}
                onChange={(next) => handleUpdateShift(slot.id, next)}
              />
            </div>
          ))}
        </div>

        {calc && calc.newEndDate && (
          <div
            className={`rounded-xl px-3.5 py-2.5 text-xs tabular-nums ${
              calc.generatedPeriods < calc.remaining
                ? 'bg-amber-50 dark:bg-amber-950/35 text-amber-800 dark:text-amber-200'
                : 'bg-blue-50/80 dark:bg-blue-950/35 text-blue-800 dark:text-blue-200'
            }`}
          >
            Lịch mới sẽ tạo <strong>{calc.newSessionCount} buổi tiếp theo</strong> ({calc.generatedPeriods}/{calc.remaining} tiết còn lại) · Dự kiến hoàn thành{' '}
            <strong>{formatFullDate(calc.newEndDate)}</strong>.
            {calc.generatedPeriods < calc.remaining && (
              <span className="block mt-1">
                Chưa đủ số tiết còn lại do giới hạn &ldquo;Đến ngày&rdquo; của các buổi. Hãy nới rộng ngày kết thúc hoặc thêm buổi khác.
              </span>
            )}
          </div>
        )}
      </form>
    </BottomSheet>
  );
};
