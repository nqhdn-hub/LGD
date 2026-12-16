import type { ShiftType } from '../types/schedule';

export interface PeriodDef {
  number: number;
  shift: ShiftType;
  start: string;
  end: string;
}

export interface ShiftConfig {
  id: ShiftType;
  label: string;
  shortLabel: string;
  periodRangeLabel: string;
  startPeriod: number;
  endPeriod: number;
  startTime: string;
  endTime: string;
  periodCount: number;
}

export const PERIODS: PeriodDef[] = [
  // Ca Sáng (Tiết 1-5: 07:30 - 11:00)
  { number: 1, shift: 'morning', start: '07:30', end: '08:10' },
  { number: 2, shift: 'morning', start: '08:10', end: '08:50' },
  { number: 3, shift: 'morning', start: '08:55', end: '09:35' },
  { number: 4, shift: 'morning', start: '09:40', end: '10:20' },
  { number: 5, shift: 'morning', start: '10:20', end: '11:00' },
  // Ca Chiều (Tiết 6-10: 13:30 - 17:00)
  { number: 6, shift: 'afternoon', start: '13:30', end: '14:10' },
  { number: 7, shift: 'afternoon', start: '14:10', end: '14:50' },
  { number: 8, shift: 'afternoon', start: '14:55', end: '15:35' },
  { number: 9, shift: 'afternoon', start: '15:40', end: '16:20' },
  { number: 10, shift: 'afternoon', start: '16:20', end: '17:00' },
  // Ca Tối (Tiết 11-14: 18:00 - 21:00)
  { number: 11, shift: 'evening', start: '18:00', end: '18:45' },
  { number: 12, shift: 'evening', start: '18:45', end: '19:30' },
  { number: 13, shift: 'evening', start: '19:30', end: '20:15' },
  { number: 14, shift: 'evening', start: '20:15', end: '21:00' },
];

export const PERIOD_MAP: Record<number, PeriodDef> = Object.fromEntries(
  PERIODS.map((p) => [p.number, p])
);

export const SHIFT_CONFIGS: ShiftConfig[] = [
  {
    id: 'morning',
    label: 'Ca Sáng',
    shortLabel: 'Sáng',
    periodRangeLabel: '1–5',
    startPeriod: 1,
    endPeriod: 5,
    startTime: '07:30',
    endTime: '11:00',
    periodCount: 5,
  },
  {
    id: 'afternoon',
    label: 'Ca Chiều',
    shortLabel: 'Chiều',
    periodRangeLabel: '6–10',
    startPeriod: 6,
    endPeriod: 10,
    startTime: '13:30',
    endTime: '17:00',
    periodCount: 5,
  },
  {
    id: 'evening',
    label: 'Ca Tối',
    shortLabel: 'Tối',
    periodRangeLabel: '11–14',
    startPeriod: 11,
    endPeriod: 14,
    startTime: '18:00',
    endTime: '21:00',
    periodCount: 4,
  },
];

export const SHIFT_MAP: Record<ShiftType, ShiftConfig> = {
  morning: SHIFT_CONFIGS[0],
  afternoon: SHIFT_CONFIGS[1],
  evening: SHIFT_CONFIGS[2],
};

export function inferShiftFromPeriod(startPeriod: number): ShiftType {
  if (startPeriod <= 5) return 'morning';
  if (startPeriod <= 10) return 'afternoon';
  return 'evening';
}

export function getPeriodRangeDetails(startPeriod: number, endPeriod: number) {
  const safeStart = Math.max(1, Math.min(14, startPeriod));
  const safeEnd = Math.max(safeStart, Math.min(14, endPeriod));
  const shift = inferShiftFromPeriod(safeStart);
  return {
    shift,
    startPeriod: safeStart,
    endPeriod: safeEnd,
    periodCount: safeEnd - safeStart + 1,
    startTime: PERIOD_MAP[safeStart]?.start ?? '07:30',
    endTime: PERIOD_MAP[safeEnd]?.end ?? '11:00',
  };
}

export function formatPeriodLabel(startPeriod: number, endPeriod: number): string {
  if (startPeriod === endPeriod) return `Tiết ${startPeriod}`;
  return `Tiết ${startPeriod}–${endPeriod}`;
}

export const DAY_OF_WEEK_LABELS: { value: number; short: string; full: string }[] = [
  { value: 1, short: 'T2', full: 'Thứ 2' },
  { value: 2, short: 'T3', full: 'Thứ 3' },
  { value: 3, short: 'T4', full: 'Thứ 4' },
  { value: 4, short: 'T5', full: 'Thứ 5' },
  { value: 5, short: 'T6', full: 'Thứ 6' },
  { value: 6, short: 'T7', full: 'Thứ 7' },
  { value: 0, short: 'CN', full: 'Chủ nhật' },
];

export function getDayLabel(dayOfWeek: number, short = false): string {
  const found = DAY_OF_WEEK_LABELS.find((d) => d.value === dayOfWeek);
  return found ? (short ? found.short : found.full) : '';
}

export const SCHOOL_COLOR_PALETTE: { name: string; hex: string }[] = [
  { name: 'Xanh dương', hex: '#2563EB' },
  { name: 'Xanh ngọc', hex: '#0D9488' },
  { name: 'Cam hổ phách', hex: '#D97706' },
  { name: 'Xanh lá', hex: '#16A34A' },
  { name: 'Tím chàm', hex: '#4F46E5' },
  { name: 'Tím', hex: '#7C3AED' },
  { name: 'Hồng đỏ', hex: '#E11D48' },
  { name: 'Xanh trời', hex: '#0284C7' },
  { name: 'Xám xanh', hex: '#475569' },
];

// Month grid badge styles optimized for bold class code visibility on Light & Dark modes
export function getShiftBadgeClass(shift: ShiftType, isOff?: boolean): string {
  if (isOff) {
    return 'bg-slate-100 text-slate-400 line-through dark:bg-slate-800/70 dark:text-slate-500';
  }
  switch (shift) {
    case 'morning':
      return 'bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200';
    case 'afternoon':
      return 'bg-blue-100 text-blue-900 dark:bg-blue-500/20 dark:text-blue-200';
    case 'evening':
      return 'bg-violet-100 text-violet-900 dark:bg-violet-500/20 dark:text-violet-200';
  }
}

export function getShiftDotColor(shift: ShiftType): string {
  switch (shift) {
    case 'morning':
      return 'bg-amber-500';
    case 'afternoon':
      return 'bg-blue-600';
    case 'evening':
      return 'bg-violet-600';
  }
}
