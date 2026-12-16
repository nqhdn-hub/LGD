import React, { useState } from 'react';
import { Clock } from 'lucide-react';
import type { ShiftType } from '../types/schedule';
import {
  formatPeriodLabel,
  getPeriodRangeDetails,
  PERIODS,
  SHIFT_CONFIGS,
  SHIFT_MAP,
} from '../utils/periods';

export interface ShiftTimeValue {
  shift: ShiftType;
  startPeriod: number;
  endPeriod: number;
  startTime: string;
  endTime: string;
  periodCount: number;
}

interface ShiftPeriodPickerProps {
  value: ShiftTimeValue;
  onChange: (next: ShiftTimeValue) => void;
  compact?: boolean;
}

export const ShiftPeriodPicker: React.FC<ShiftPeriodPickerProps> = ({
  value,
  onChange,
  compact = false,
}) => {
  const [showCustomTime, setShowCustomTime] = useState(false);

  const handleQuickShift = (shift: ShiftType) => {
    const cfg = SHIFT_MAP[shift];
    onChange({
      shift: cfg.id,
      startPeriod: cfg.startPeriod,
      endPeriod: cfg.endPeriod,
      startTime: cfg.startTime,
      endTime: cfg.endTime,
      periodCount: cfg.periodCount,
    });
  };

  const handleStartPeriodChange = (newStart: number) => {
    const adjustedEnd = Math.max(newStart, value.endPeriod);
    const details = getPeriodRangeDetails(newStart, adjustedEnd);
    onChange({
      shift: details.shift,
      startPeriod: details.startPeriod,
      endPeriod: details.endPeriod,
      startTime: details.startTime,
      endTime: details.endTime,
      periodCount: details.periodCount,
    });
  };

  const handleEndPeriodChange = (newEnd: number) => {
    const adjustedEnd = Math.max(value.startPeriod, newEnd);
    const details = getPeriodRangeDetails(value.startPeriod, adjustedEnd);
    onChange({
      shift: details.shift,
      startPeriod: details.startPeriod,
      endPeriod: details.endPeriod,
      startTime: details.startTime,
      endTime: details.endTime,
      periodCount: details.periodCount,
    });
  };

  const isExactShiftMatch = (shiftId: ShiftType) => {
    const cfg = SHIFT_MAP[shiftId];
    return value.startPeriod === cfg.startPeriod && value.endPeriod === cfg.endPeriod;
  };

  const isInShift = (shiftId: ShiftType) => value.shift === shiftId;

  const activeShiftBtnClass = (shiftId: ShiftType) => {
    if (isExactShiftMatch(shiftId)) {
      if (shiftId === 'morning') {
        return 'bg-amber-500/15 border-amber-500 text-amber-900 dark:bg-amber-500/20 dark:border-amber-400 dark:text-amber-200';
      }
      if (shiftId === 'afternoon') {
        return 'bg-blue-600 border-blue-600 text-white dark:bg-blue-600 dark:border-blue-500 dark:text-white';
      }
      return 'bg-violet-600/15 border-violet-500 text-violet-900 dark:bg-violet-500/20 dark:border-violet-400 dark:text-violet-200';
    }
    if (isInShift(shiftId)) {
      return 'bg-blue-50/70 border-blue-300 text-blue-800 dark:bg-blue-950/50 dark:border-blue-700 dark:text-blue-200';
    }
    return 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50 dark:bg-[#2C2C2E] dark:border-[#3F3F42] dark:text-[#A1A1AA] dark:hover:bg-[#3A3A3C]';
  };

  return (
    <div className="space-y-2.5">
      {/* 3 Quick Shift Buttons */}
      <div className="grid grid-cols-3 gap-2">
        {SHIFT_CONFIGS.map((cfg) => (
          <button
            key={cfg.id}
            type="button"
            onClick={() => handleQuickShift(cfg.id)}
            className={`min-h-[46px] rounded-xl border px-2 py-1.5 text-center transition-colors cursor-pointer ${activeShiftBtnClass(cfg.id)}`}
          >
            <div className="text-xs font-semibold leading-tight whitespace-nowrap">
              {cfg.shortLabel}
            </div>
            <div className="mt-0.5 text-[11px] opacity-80 tabular-nums whitespace-nowrap">
              T{cfg.periodRangeLabel}
            </div>
          </button>
        ))}
      </div>

      {/* Start Period - End Period Selectors */}
      <div className="grid grid-cols-2 gap-2.5">
        <label className="block">
          <span className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA]">
            Tiết bắt đầu
          </span>
          <select
            value={value.startPeriod}
            onChange={(e) => handleStartPeriodChange(Number(e.target.value))}
            className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          >
            {PERIODS.map((p) => (
              <option key={p.number} value={p.number}>
                Tiết {p.number} ({p.start})
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA]">
            Tiết kết thúc
          </span>
          <select
            value={value.endPeriod}
            onChange={(e) => handleEndPeriodChange(Number(e.target.value))}
            className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          >
            {PERIODS.filter((p) => p.number >= value.startPeriod).map((p) => (
              <option key={p.number} value={p.number}>
                Tiết {p.number} ({p.end})
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Live Summary + Optional Manual Time Override */}
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="text-slate-600 dark:text-[#A1A1AA] tabular-nums">
          <span className="font-medium text-slate-900 dark:text-[#F4F4F5]">
            {SHIFT_MAP[value.shift].label}
          </span>
          <span className="mx-1.5 text-slate-400 dark:text-[#A1A1AA]" aria-hidden="true">·</span>
          <span>{formatPeriodLabel(value.startPeriod, value.endPeriod)}</span>
          <span className="mx-1.5 text-slate-400 dark:text-[#A1A1AA]" aria-hidden="true">·</span>
          <span className="font-semibold text-blue-600 dark:text-blue-400">
            {value.periodCount} tiết
          </span>
          {!compact && (
            <>
              <span className="mx-1.5 text-slate-400 dark:text-[#A1A1AA]" aria-hidden="true">·</span>
              <span>
                {value.startTime}–{value.endTime}
              </span>
            </>
          )}
        </div>
        <button
          type="button"
          onClick={() => setShowCustomTime((v) => !v)}
          className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300 py-1 cursor-pointer whitespace-nowrap"
        >
          <Clock className="h-3.5 w-3.5" />
          {showCustomTime ? 'Ẩn giờ' : 'Sửa giờ'}
        </button>
      </div>

      {showCustomTime && (
        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <label className="block">
            <span className="mb-1 block text-[11px] text-slate-500 dark:text-[#A1A1AA]">
              Giờ bắt đầu
            </span>
            <input
              type="time"
              value={value.startTime}
              onChange={(e) => onChange({ ...value, startTime: e.target.value })}
              className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm tabular-nums text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] text-slate-500 dark:text-[#A1A1AA]">
              Giờ kết thúc
            </span>
            <input
              type="time"
              value={value.endTime}
              onChange={(e) => onChange({ ...value, endTime: e.target.value })}
              className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm tabular-nums text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </label>
        </div>
      )}
    </div>
  );
};
