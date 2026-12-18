import { getDayLabel } from './periods.ts';

export function toISODate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseISODate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0, 0);
}

export function getTodayISO(): string {
  return toISODate(new Date());
}

export function addDays(iso: string, days: number): string {
  const d = parseISODate(iso);
  d.setDate(d.getDate() + days);
  return toISODate(d);
}

export function getDayOfWeek(iso: string): number {
  return parseISODate(iso).getDay();
}

export function formatShortDate(iso: string): string {
  const [, m, d] = iso.split('-');
  return `${d}/${m}`;
}

export function formatFullDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export function formatDateWithDay(iso: string): string {
  const dow = getDayOfWeek(iso);
  return `${getDayLabel(dow)}, ${formatShortDate(iso)}`;
}

export function getWeekStartMonday(iso: string): string {
  const d = parseISODate(iso);
  const dow = d.getDay();
  const diff = dow === 0 ? -6 : 1 - dow;
  d.setDate(d.getDate() + diff);
  return toISODate(d);
}

export function getWeekDays(weekStartMondayISO: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(weekStartMondayISO, i));
}

export function getMonthKey(iso: string): string {
  return iso.slice(0, 7); // YYYY-MM
}

export function shiftMonthKey(monthKey: string, delta: number): string {
  const [y, m] = monthKey.split('-').map(Number);
  const d = new Date(y, (m || 1) - 1 + delta, 1, 12, 0, 0, 0);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  return `Tháng ${m}/${y}`;
}

/**
 * Returns 35 or 42 ISO dates representing a full Monday–Sunday monthly calendar grid.
 */
export function getMonthGridDates(monthKey: string): { date: string; inCurrentMonth: boolean }[] {
  const [y, m] = monthKey.split('-').map(Number);
  const firstDayISO = `${y}-${String(m).padStart(2, '0')}-01`;
  const firstDow = getDayOfWeek(firstDayISO);
  const leadingOffset = firstDow === 0 ? 6 : firstDow - 1;
  const gridStart = addDays(firstDayISO, -leadingOffset);

  const daysInMonth = new Date(y, m, 0).getDate();
  const totalCells = leadingOffset + daysInMonth > 35 ? 42 : 35;

  const cells: { date: string; inCurrentMonth: boolean }[] = [];
  for (let i = 0; i < totalCells; i++) {
    const iso = addDays(gridStart, i);
    cells.push({
      date: iso,
      inCurrentMonth: iso.startsWith(monthKey),
    });
  }
  return cells;
}

export function getCurrentMinutes(): number {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

export function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Parses a weekday representation (JS dayOfWeek 0..6, or Vietnamese/English weekday label such as
 * "thứ 3", "thứ 3 của tuần đó", "chủ nhật", "cn", "t3") into JS dayOfWeek (0=Sunday, 1=Monday..6=Saturday).
 * Rejects calendar date strings like "2027-01-02" or "02/01/2027".
 */
export function parseTargetWeekday(raw: number | string | undefined | null): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === 'number') {
    if (Number.isInteger(raw) && raw >= 0 && raw <= 6) {
      return raw;
    }
    return undefined;
  }

  const trimmed = String(raw).trim();
  if (!trimmed) return undefined;
  if (/^\d{4}-\d{1,2}-\d{1,2}/.test(trimmed) || /^\d{1,2}[/-]\d{1,2}/.test(trimmed)) {
    return undefined;
  }

  const normalized = trimmed
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

  if (/^[0-6]$/.test(normalized)) {
    return Number(normalized);
  }

  if (/\b(chu nhat|chua nhat|cn|sunday|sun)\b/.test(normalized)) return 0;
  if (/\b(thu\s*2|t\s*2|thu\s*hai|monday|mon)\b/.test(normalized)) return 1;
  if (/\b(thu\s*3|t\s*3|thu\s*ba|tuesday|tue)\b/.test(normalized)) return 2;
  if (/\b(thu\s*4|t\s*4|thu\s*tu|thu\s*bon|wednesday|wed)\b/.test(normalized)) return 3;
  if (/\b(thu\s*5|t\s*5|thu\s*nam|thursday|thurs)\b/.test(normalized)) return 4;
  if (/\b(thu\s*6|t\s*6|thu\s*sau|friday|fri)\b/.test(normalized)) return 5;
  if (/\b(thu\s*7|t\s*7|thu\s*bay|saturday|sat)\b/.test(normalized)) return 6;

  return undefined;
}

/**
 * Given a source ISO date (YYYY-MM-DD) and a target weekday (0=Sunday, 1=Monday..6=Saturday,
 * or Vietnamese/English weekday phrase like "thứ 3", "thứ 3 của tuần đó", "chủ nhật"),
 * computes Monday of the week containing sourceDate and adds the weekday offset (Mon=+0 .. Sun=+6).
 * Safely handles month and year boundaries (e.g. 2027-01-02 Saturday + "thứ 3" -> 2026-12-29).
 */
export function resolveWeekdayInSameWeek(
  sourceDate: string,
  targetWeekday: number | string
): string {
  const cleanSource = String(sourceDate ?? '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanSource)) return '';
  const targetDow = parseTargetWeekday(targetWeekday);
  if (targetDow === undefined) return '';

  const mondayISO = getWeekStartMonday(cleanSource);
  const offsetFromMonday = targetDow === 0 ? 6 : targetDow - 1;
  return addDays(mondayISO, offsetFromMonday);
}

/**
 * Given a reference ISO date (YYYY-MM-DD) and a target weekday (0=Sunday, 1=Monday..6=Saturday,
 * or Vietnamese/English weekday phrase), computes Monday of referenceDate's week + 7 days + weekday offset.
 * Example: 2026-12-19 (Sat) -> Mon 2026-12-14 -> +7 = Mon 2026-12-21 -> Thứ 3 (+1) = 2026-12-22.
 */
export function resolveWeekdayInNextWeek(
  referenceDate: string,
  targetWeekday: number | string
): string {
  const cleanRef = String(referenceDate ?? '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanRef)) return '';
  const targetDow = parseTargetWeekday(targetWeekday);
  if (targetDow === undefined) return '';

  const mondayOfRefWeek = getWeekStartMonday(cleanRef);
  const nextMondayISO = addDays(mondayOfRefWeek, 7);
  const offsetFromMonday = targetDow === 0 ? 6 : targetDow - 1;
  return addDays(nextMondayISO, offsetFromMonday);
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1990 || year > 2100) {
    return false;
  }
  const dt = new Date(year, month - 1, day, 12, 0, 0, 0);
  return (
    dt.getFullYear() === year &&
    dt.getMonth() === month - 1 &&
    dt.getDate() === day
  );
}

/**
 * Normalizes a date input that may be "YYYY-MM-DD", "DD/MM/YYYY", or yearless "DD/MM" (e.g. "15/2").
 * For yearless "DD/MM", if that date in todayISO's year is strictly earlier than todayISO,
 * automatically rolls forward to (todayYear + 1) instead of falling back to todayISO.
 */
export function normalizePartialDateToFutureISO(
  raw: string | undefined | null,
  todayISO: string
): string | undefined {
  const s = String(raw ?? '').trim();
  if (!s) return undefined;

  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (isValidCalendarDate(year, month, day)) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
    return undefined;
  }

  const dmyMatch = /^(?:ngay\s*)?(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/i.exec(s);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    const year = Number(dmyMatch[3]);
    if (isValidCalendarDate(year, month, day)) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
    return undefined;
  }

  const dmMatch = /^(?:ngay\s*)?(\d{1,2})[/-](\d{1,2})$/i.exec(s);
  if (dmMatch) {
    const day = Number(dmMatch[1]);
    const month = Number(dmMatch[2]);
    const cleanToday = /^\d{4}-\d{2}-\d{2}$/.test(todayISO) ? todayISO : getTodayISO();
    const todayYear = Number(cleanToday.slice(0, 4));

    if (!isValidCalendarDate(todayYear, month, day)) {
      // Handle e.g. 29/02 if next year is leap year
      if (isValidCalendarDate(todayYear + 1, month, day)) {
        return `${todayYear + 1}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      }
      return undefined;
    }

    const thisYearCandidate = `${todayYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    if (thisYearCandidate < cleanToday) {
      const nextYear = todayYear + 1;
      if (isValidCalendarDate(nextYear, month, day)) {
        return `${nextYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      }
    }
    return thisYearCandidate;
  }

  return undefined;
}


