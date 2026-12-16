import { getDayLabel } from './periods';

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
