import type { School, TeachingSession } from '../types/schedule';
import { getTodayISO, timeToMinutes } from './date';
import { formatPeriodLabel, SHIFT_MAP } from './periods';

const REMINDER_HOUR_MINUTES = 6 * 60; // 06:00 AM

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = '';
  let currentBytes = 0;
  let maxBytes = 75;

  for (const ch of line) {
    const chBytes = encoder.encode(ch).length;
    if (currentBytes + chBytes > maxBytes && current.length > 0) {
      parts.push(current);
      current = ` ${ch}`;
      currentBytes = 1 + chBytes;
      maxBytes = 75;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }
  if (current.length > 0) {
    parts.push(current);
  }
  return parts.join('\r\n');
}

function toIcsLocalDateTime(isoDate: string, hhmm: string): string {
  const datePart = isoDate.replace(/-/g, '');
  const [hRaw, mRaw] = hhmm.split(':');
  const h = String(Math.max(0, Math.min(23, Number(hRaw) || 0))).padStart(2, '0');
  const m = String(Math.max(0, Math.min(59, Number(mRaw) || 0))).padStart(2, '0');
  return `${datePart}T${h}${m}00`;
}

function toIcsUtcStamp(date = new Date()): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  const ss = String(date.getUTCSeconds()).padStart(2, '0');
  return `${y}${m}${d}T${hh}${mm}${ss}Z`;
}

/**
 * Formats an RFC 5545 VALARM TRIGGER relative to DTSTART so that the alarm fires
 * at 06:00 AM on the session date (e.g. 07:30 -> -PT1H30M, 13:30 -> -PT7H30M).
 */
export function buildMorningAlarmTrigger(startTime: string, targetMinutes = REMINDER_HOUR_MINUTES): string {
  const startMins = timeToMinutes(startTime || '07:30');
  const diff = startMins - targetMinutes;
  if (diff === 0) return 'PT0S';
  const sign = diff > 0 ? '-' : '';
  const abs = Math.abs(diff);
  const hours = Math.floor(abs / 60);
  const mins = abs % 60;
  return `${sign}PT${hours > 0 ? `${hours}H` : ''}${mins > 0 ? `${mins}M` : ''}`;
}

export function buildScheduleIcsContent(
  sessions: TeachingSession[],
  schools: School[],
  alarmTime = '06:00'
): { content: string; exportedCount: number } {
  const schoolMap = new Map(schools.map((s) => [s.id, s]));
  const activeSessions = sessions.filter((s) => s.status !== 'off');
  const dtStamp = toIcsUtcStamp();
  const targetAlarmMinutes = timeToMinutes(alarmTime || '06:00');
  const displayAlarmTime = /^\d{2}:\d{2}$/.test(alarmTime) ? alarmTime : '06:00';

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//LGD HUNG//Lich Giang Day//VI',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:LGD HUNG - Lịch giảng dạy',
    'X-WR-TIMEZONE:Asia/Ho_Chi_Minh',
    'BEGIN:VTIMEZONE',
    'TZID:Asia/Ho_Chi_Minh',
    'X-LIC-LOCATION:Asia/Ho_Chi_Minh',
    'BEGIN:STANDARD',
    'TZOFFSETFROM:+0700',
    'TZOFFSETTO:+0700',
    'TZNAME:+07',
    'DTSTART:19700101T000000',
    'END:STANDARD',
    'END:VTIMEZONE',
  ];

  for (const ses of activeSessions) {
    const school = schoolMap.get(ses.schoolId);
    const schoolName = school?.name ?? 'Chưa phân trường';
    const shiftLabel = SHIFT_MAP[ses.shift]?.shortLabel ?? 'Sáng';
    const periodLabel = formatPeriodLabel(ses.startPeriod, ses.endPeriod);
    const summary = `[${ses.classCode}] ${ses.courseName} (Ca ${shiftLabel} · ${periodLabel})`;
    const location = ses.room ? `Phòng ${ses.room} - ${schoolName}` : schoolName;

    const descParts = [
      `Môn: ${ses.courseName}`,
      `Lớp: ${ses.classCode}`,
      `Ca ${shiftLabel} (${periodLabel}, ${ses.startTime}–${ses.endTime})`,
      ses.room ? `Phòng: ${ses.room}` : 'Phòng: Chưa xếp',
      `Trường: ${schoolName}`,
      ses.isMakeup ? 'Ghi chú: Buổi dạy bù' : null,
      ses.note ? `Nội dung: ${ses.note}` : null,
    ].filter((part): part is string => Boolean(part));

    const trigger = buildMorningAlarmTrigger(ses.startTime, targetAlarmMinutes);
    const alarmDesc = `Nhắc lịch dạy ${displayAlarmTime}: ${ses.courseName} (${ses.classCode})${
      ses.room ? ` - P.${ses.room}` : ''
    }`;

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${ses.id}@lgd-hung.local`);
    lines.push(`DTSTAMP:${dtStamp}`);
    lines.push(`DTSTART;TZID=Asia/Ho_Chi_Minh:${toIcsLocalDateTime(ses.date, ses.startTime)}`);
    lines.push(`DTEND;TZID=Asia/Ho_Chi_Minh:${toIcsLocalDateTime(ses.date, ses.endTime)}`);
    lines.push(`SUMMARY:${escapeIcsText(summary)}`);
    lines.push(`LOCATION:${escapeIcsText(location)}`);
    lines.push(`DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`);
    lines.push('STATUS:CONFIRMED');
    lines.push('BEGIN:VALARM');
    lines.push('ACTION:DISPLAY');
    lines.push(`DESCRIPTION:${escapeIcsText(alarmDesc)}`);
    lines.push(`TRIGGER:${trigger}`);
    lines.push('END:VALARM');
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');

  return {
    content: lines.map(foldIcsLine).join('\r\n') + '\r\n',
    exportedCount: activeSessions.length,
  };
}

export function downloadScheduleICS(
  sessions: TeachingSession[],
  schools: School[],
  alarmTime = '06:00'
): number {
  const { content, exportedCount } = buildScheduleIcsContent(sessions, schools, alarmTime);
  if (exportedCount === 0) return 0;

  const today = getTodayISO();
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `LGD_HUNG_lich_day_${today}.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return exportedCount;
}
