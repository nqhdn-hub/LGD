import type {
  AiAddClassArgs,
  AiAddSchoolArgs,
  AiAddSchoolYearArgs,
  AiAddSessionArgs,
  AiAddSubjectArgs,
  AiCommandRequestContext,
  AiCommandResponse,
  AiDeleteClassArgs,
  AiDeleteSchoolArgs,
  AiDeleteSchoolYearArgs,
  AiDeleteSessionArgs,
  AiDeleteSubjectArgs,
  AiMarkSessionStatusArgs,
  AiNavigateTabArgs,
  AiParsedAction,
  AiRescheduleSessionArgs,
  AiSessionTargetStatus,
  AiSettingsSection,
  AiStatsFilterType,
  AiUpdateClassArgs,
  AiUpdateSchoolArgs,
  AiUpdateSchoolYearArgs,
  AiUpdateSessionArgs,
  AiUpdateSubjectArgs,
} from '../types/ai';
import type { AppTab, ScheduleType, SessionStatus, ShiftType } from '../types/schedule';
import { parseAcademicYearInput } from './academic.ts';
import {
  normalizePartialDateToFutureISO,
  parseTargetWeekday,
  resolveWeekdayInNextWeek,
  resolveWeekdayInSameWeek,
} from './date.ts';
import { suggestSubjectCode } from './subjects.ts';

export const GEMINI_FAST_MODEL = 'gemini-3.5-flash-lite';
export const GEMINI_FALLBACK_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
] as const;
export const GEMINI_RETRY_DELAYS_MS = [1200, 2500] as const;
export const GEMINI_PER_ATTEMPT_TIMEOUT_MS = 12_000;
export const GEMINI_TIMEOUT_MS = 25_000;

interface GeminiGenerateContentResponse {
  candidates?: Array<{
    finishReason?: string;
    content?: {
      parts?: Array<{
        text?: string;
      }>;
    };
  }>;
  error?: {
    code?: number;
    status?: string;
    message?: string;
  };
}

function clampInt(val: unknown, min: number, max: number): number | undefined {
  const num = typeof val === 'number' ? val : typeof val === 'string' ? Number(val) : NaN;
  if (!Number.isFinite(num)) return undefined;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function cleanStr(val: unknown): string {
  return typeof val === 'string' ? val.trim().replace(/\s+/g, ' ') : '';
}

function normalizeShift(val: unknown, startPeriod?: number): ShiftType | undefined {
  if (val === 'morning' || val === 'afternoon' || val === 'evening') return val;
  if (typeof val === 'string') {
    const ascii = val
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd');
    if (ascii === 'morning' || ascii === 'sang' || ascii === 'buoi sang' || ascii.includes('sang')) {
      return 'morning';
    }
    if (
      ascii === 'afternoon' ||
      ascii === 'chieu' ||
      ascii === 'buoi chieu' ||
      ascii.includes('chieu')
    ) {
      return 'afternoon';
    }
    if (ascii === 'evening' || ascii === 'toi' || ascii === 'buoi toi' || ascii.includes('toi')) {
      return 'evening';
    }
  }
  if (typeof startPeriod === 'number' && Number.isFinite(startPeriod)) {
    if (startPeriod <= 5) return 'morning';
    if (startPeriod <= 10) return 'afternoon';
    return 'evening';
  }
  return undefined;
}

function normalizeScheduleType(val: unknown): ScheduleType | undefined {
  if (val === 'fixed' || val === 'visiting') return val;
  return undefined;
}

function normalizeSessionStatus(val: unknown): SessionStatus | undefined {
  if (val === 'scheduled' || val === 'completed' || val === 'off') return val;
  return undefined;
}

function normalizeAiSessionTargetStatus(val: unknown): AiSessionTargetStatus | undefined {
  const s = cleanStr(val)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .toLowerCase();
  if (!s) return undefined;
  if (s === 'taught' || s === 'completed' || s === 'da day' || s === 'da_day' || s === 'hoan thanh') {
    return 'taught';
  }
  if (s === 'untaught' || s === 'scheduled' || s === 'chua day' || s === 'chua_day') {
    return 'untaught';
  }
  if (s === 'off' || s === 'nghi' || s === 'nghi day' || s === 'bao nghi') {
    return 'off';
  }
  return undefined;
}

function normalizeIsoDate(val: unknown): string | undefined {
  const s = cleanStr(val);
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 1990 && year <= 2100) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const year = Number(dmy[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 1990 && year <= 2100) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  return undefined;
}

function addIsoDaysUtc(iso: string, days: number): string {
  const dt = new Date(`${iso}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function getMondayIsoUtc(iso: string): string {
  const dt = new Date(`${iso}T12:00:00Z`);
  const dow = dt.getUTCDay();
  const diff = dow === 0 ? -6 : 1 - dow;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}

function normalizeAsciiCommand(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function splitRescheduleClauses(rawCommand?: string): {
  sourceClause: string;
  destClause: string;
  hasConnector: boolean;
} {
  const raw = cleanStr(rawCommand);
  if (!raw) {
    return { sourceClause: '', destClause: '', hasConnector: false };
  }
  const ascii = normalizeAsciiCommand(raw);
  const connectorRegex =
    /\b(?:doi\s+sang|chuyen\s+sang|chuyen\s+qua|doi\s+qua|doi\s+ve|chuyen\s+ve|doi\s+den|chuyen\s+den|(?:sang|qua|den)\s+(?=(?:thu\s*[2-7]|t[2-7]|chu\s*nhat|cn|ngay|buoi|sang|chieu|toi|tuan|phong|p\.|\d{1,2}[/-]\d{1,2})))\b/g;

  let lastConnectorIndex = -1;
  let lastDestStart = -1;
  for (const m of ascii.matchAll(connectorRegex)) {
    const idx = m.index ?? -1;
    if (idx < 0) continue;
    const matched = m[0];
    // For "sang|qua|den (?=...)", only consume the preposition word itself so the following token stays in destClause
    const prepOnly = /^(sang|qua|den)\s+/.exec(matched);
    if (prepOnly) {
      const before = ascii.slice(0, idx);
      // "buoi sang ..." is always a morning shift noun ("buổi sáng"), never preposition "sang"
      if (prepOnly[1] === 'sang' && /\b(?:buoi|ca|nghi|lich)\s+$/i.test(before)) {
        continue;
      }
      // "hom qua ..." is "hôm qua" (yesterday), never preposition "qua"
      if (prepOnly[1] === 'qua' && /\bhom\s+$/i.test(before)) {
        continue;
      }
    }
    lastConnectorIndex = idx;
    lastDestStart = prepOnly ? idx + prepOnly[1].length : idx + matched.length;
  }

  if (lastConnectorIndex >= 0 && lastDestStart >= 0) {
    return {
      sourceClause: ascii.slice(0, lastConnectorIndex).trim(),
      destClause: ascii.slice(lastDestStart).trim(),
      hasConnector: true,
    };
  }
  return {
    sourceClause: ascii,
    destClause: '',
    hasConnector: false,
  };
}

function extractDestinationTailClause(rawCommand?: string): string {
  const split = splitRescheduleClauses(rawCommand);
  return split.destClause;
}

export function resolveSourceClauseInfo(
  sourceClause: string,
  todayIso: string
): {
  date?: string;
  hasExplicitWeekModifier: boolean;
  sourceShift?: ShiftType;
} {
  if (!sourceClause) {
    return { hasExplicitWeekModifier: false };
  }

  let sourceShift: ShiftType | undefined;
  if (
    /\bbuoi\s+sang\b/.test(sourceClause) ||
    /\bsang\s+(?:hom\s+(?:nay|qua)|nay|mai|kia|thu\s*[2-7]|t[2-7]|chu\s*nhat|cn|ngay|\d{1,2}[/-]\d{1,2})\b/.test(
      sourceClause
    ) ||
    /\b(?:thu\s*[2-7]|t[2-7]|chu\s*nhat|cn)\s+sang\b(?!\s+(?:da\s+day|chua\s+day|nghi|trang\s+thai|thu|ngay|tuan))/.test(
      sourceClause
    ) ||
    /^(?:lich\s+|buoi\s+)?sang\b(?!\s+(?:da\s+day|chua\s+day|nghi|trang\s+thai))/.test(
      sourceClause
    )
  ) {
    sourceShift = 'morning';
  } else if (/\b(?:buoi\s+)?chieu\b/.test(sourceClause)) {
    sourceShift = 'afternoon';
  } else if (/\b(?:buoi\s+)?toi\b/.test(sourceClause)) {
    sourceShift = 'evening';
  }

  // If source clause already specifies an explicit calendar date (DD/MM or YYYY-MM-DD), keep calendar handling
  if (/\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/.test(sourceClause)) {
    return { hasExplicitWeekModifier: false, sourceShift };
  }

  if (/\bhom\s+nay\b/.test(sourceClause)) {
    return { date: todayIso, hasExplicitWeekModifier: true, sourceShift };
  }
  if (/\bhom\s+qua\b/.test(sourceClause)) {
    return {
      date: addIsoDaysUtc(todayIso, -1),
      hasExplicitWeekModifier: true,
      sourceShift,
    };
  }
  if (/\b(?:ngay\s+mai|chieu\s+mai|sang\s+mai|toi\s+mai)\b/.test(sourceClause)) {
    return {
      date: addIsoDaysUtc(todayIso, 1),
      hasExplicitWeekModifier: true,
      sourceShift,
    };
  }
  if (/\b(?:ngay\s+kia|ngay\s+mot)\b/.test(sourceClause)) {
    return {
      date: addIsoDaysUtc(todayIso, 2),
      hasExplicitWeekModifier: true,
      sourceShift,
    };
  }

  const srcWeekday = parseTargetWeekday(sourceClause);
  if (srcWeekday === undefined) {
    return { hasExplicitWeekModifier: false, sourceShift };
  }

  if (/\btuan\s+truoc\b/.test(sourceClause)) {
    return {
      date: addIsoDaysUtc(resolveWeekdayInSameWeek(todayIso, srcWeekday), -7),
      hasExplicitWeekModifier: true,
      sourceShift,
    };
  }

  if (/\b(?:tuan\s+(?:sau|toi|ke(?:\s+tiep)?)|next\s+week)\b/.test(sourceClause)) {
    return {
      date: resolveWeekdayInNextWeek(todayIso, srcWeekday),
      hasExplicitWeekModifier: true,
      sourceShift,
    };
  }

  if (/\b(?:tuan\s+nay|cung\s+tuan)\b/.test(sourceClause)) {
    return {
      date: resolveWeekdayInSameWeek(todayIso, srcWeekday),
      hasExplicitWeekModifier: true,
      sourceShift,
    };
  }

  // Phrase like "thứ 2 tới" (without "tuần"): upcoming occurrence of that weekday
  if (/\b(?:thu\s*[2-7]|t[2-7]|chu\s*nhat|cn)\s+toi\b/.test(sourceClause)) {
    const todayDow = new Date(`${todayIso}T12:00:00Z`).getUTCDay();
    const todayOrder = todayDow === 0 ? 7 : todayDow;
    const targetOrder = srcWeekday === 0 ? 7 : srcWeekday;
    const computed =
      targetOrder <= todayOrder
        ? resolveWeekdayInNextWeek(todayIso, srcWeekday)
        : resolveWeekdayInSameWeek(todayIso, srcWeekday);
    return {
      date: computed,
      hasExplicitWeekModifier: true,
      sourceShift,
    };
  }

  return {
    date: resolveWeekdayInSameWeek(todayIso, srcWeekday),
    hasExplicitWeekModifier: false,
    sourceShift,
  };
}

export function extractNextWeekDestinationWeekday(
  rawCommand?: string
): { weekday: number; rawPhrase: string } | undefined {
  const tailClause = extractDestinationTailClause(rawCommand);
  if (!tailClause) return undefined;
  if (!/\b(?:tuan\s+(?:sau|toi|ke(?:\s+tiep)?)|next\s+week)\b/.test(tailClause)) {
    return undefined;
  }
  if (/\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/.test(tailClause)) {
    return undefined;
  }
  const weekday = parseTargetWeekday(tailClause);
  if (weekday === undefined) return undefined;
  return {
    weekday,
    rawPhrase: tailClause,
  };
}

export function extractSameWeekDestinationWeekday(
  rawCommand?: string,
  allowBareWeekdayWithoutTuanDo = false
): { weekday: number; rawPhrase: string; explicitSameWeek: boolean } | undefined {
  const tailClause = extractDestinationTailClause(rawCommand);
  if (!tailClause) return undefined;

  // Never treat "tuần sau / tuần tới / tuần kế tiếp / tuần trước" or explicit calendar dates (e.g. "24/12") as same-week
  if (
    /\b(?:tuan\s+(?:sau|toi|truoc|ke(?:\s+tiep)?)|next\s+week|last\s+week|thang\s+(?:sau|toi)|nam\s+(?:sau|toi))\b/.test(
      tailClause
    )
  ) {
    return undefined;
  }
  if (/\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/.test(tailClause)) {
    return undefined;
  }

  const weekday = parseTargetWeekday(tailClause);
  if (weekday === undefined) return undefined;

  const explicitSameWeek =
    /\b(?:cua\s+)?tuan\s+(?:do|ay|kia|nay|hoc\s+do)\b/.test(tailClause) ||
    /\b(?:cung\s+tuan|trong\s+tuan(?:\s+(?:do|ay|nay))?)\b/.test(tailClause);

  if (!explicitSameWeek && !allowBareWeekdayWithoutTuanDo) {
    return undefined;
  }

  return {
    weekday,
    rawPhrase: tailClause,
    explicitSameWeek,
  };
}

export function extractWeekdaysFromCommand(rawCommand?: string): number[] {
  const raw = cleanStr(rawCommand);
  if (!raw) return [];
  const ascii = normalizeAsciiCommand(raw)
    // Strip dates and room labels so tokens like "15/2" or "phong t4" aren't mistaken for weekdays
    .replace(/\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/g, ' ')
    .replace(/\b(?:phong|p\.?|toa|nha|lau|tang)\s*[a-z0-9.-]+/g, ' ');

  const matches = ascii.matchAll(
    /\b(chu\s*nhat|chua\s*nhat|cn|thu\s*(?:2|3|4|5|6|7|hai|ba|tu|bon|nam|sau|bay)|t\s*(?:2|3|4|5|6|7))\b/g
  );
  const found: number[] = [];
  const seen = new Set<number>();
  for (const m of matches) {
    const dow = parseTargetWeekday(m[1]);
    if (dow !== undefined && !seen.has(dow)) {
      seen.add(dow);
      found.push(dow);
    }
  }
  const rank = (d: number) => (d === 0 ? 7 : d);
  return found.sort((a, b) => rank(a) - rank(b));
}

export function extractStartDateFromCommand(
  rawCommand: string | undefined,
  todayIso: string
): { iso: string; hasExplicitYear: boolean } | undefined {
  const raw = cleanStr(rawCommand);
  if (!raw) return undefined;
  const ascii = normalizeAsciiCommand(raw);

  const prefixed = /(?:tu\s+ngay|bat\s+dau(?:\s+tu)?(?:\s+ngay)?|khai\s+giang(?:\s+ngay)?|ngay)\s*(\d{1,2}[/-]\d{1,2}(?:[/-]\d{4})?)/.exec(
    ascii
  );
  const fallback = prefixed
    ? null
    : /\b(\d{1,2}[/-]\d{1,2}(?:[/-]\d{4})?)\b/.exec(ascii);
  const dateToken = prefixed?.[1] ?? fallback?.[1];
  if (!dateToken) return undefined;

  const hasExplicitYear = /^\d{1,2}[/-]\d{1,2}[/-]\d{4}$/.test(dateToken);
  const iso = normalizePartialDateToFutureISO(dateToken, todayIso);
  if (!iso) return undefined;
  return { iso, hasExplicitYear };
}

function normalizeSubjectCode(val: unknown): string | undefined {
  const s = cleanStr(val).toLocaleUpperCase('vi').replace(/\s+/g, '');
  return s || undefined;
}

function normalizeSchoolYearValue(val: unknown): string | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return parseAcademicYearInput(String(Math.round(val))) ?? undefined;
  }
  if (typeof val === 'string') {
    return parseAcademicYearInput(val) ?? undefined;
  }
  return undefined;
}

function normalizeAppTab(val: unknown): AppTab | undefined {
  const raw = typeof val === 'number' && Number.isFinite(val) ? String(val) : val;
  const s = cleanStr(raw).toLowerCase();
  if (s === 'schedule' || s === 'tab1' || s === '1' || s.includes('lich')) return 'schedule';
  if (s === 'courses' || s === 'tab2' || s === '2' || s.includes('lop') || s.includes('mon'))
    return 'courses';
  if (s === 'stats' || s === 'tab3' || s === '3' || s.includes('thong')) return 'stats';
  if (s === 'settings' || s === 'tab4' || s === '4' || s.includes('cai')) return 'settings';
  return undefined;
}

function normalizeStatsFilterType(val: unknown): AiStatsFilterType | undefined {
  const s = cleanStr(val).toLowerCase();
  if (s === 'school' || s === 'truong') return 'school';
  if (s === 'year' || s === 'nam' || s === 'academic_year') return 'year';
  if (s === 'month' || s === 'thang') return 'month';
  if (s === 'subject' || s === 'course' || s === 'mon') return 'subject';
  return undefined;
}

function normalizeSettingsSection(val: unknown): AiSettingsSection | undefined {
  const s = cleanStr(val).toLowerCase();
  if (
    s === 'manage_subjects' ||
    s === 'manage_schools' ||
    s === 'export_json' ||
    s === 'import_json' ||
    s === 'api_key' ||
    s === 'security_pin' ||
    s === 'delete_all_data'
  ) {
    return s;
  }
  return undefined;
}

export function stripMarkdownJsonFences(rawText: string): string {
  let cleaned = rawText.trim();
  const fencedMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(cleaned);
  if (fencedMatch && fencedMatch[1]) {
    cleaned = fencedMatch[1].trim();
  } else {
    cleaned = cleaned
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
  }
  return cleaned;
}

export function parseStructuredJsonSafe(rawText: string): Record<string, unknown> {
  const cleaned = stripMarkdownJsonFences(rawText);
  if (!cleaned) {
    throw new Error('Gemini trả về nội dung rỗng.');
  }

  try {
    const direct = JSON.parse(cleaned) as unknown;
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
      return direct as Record<string, unknown>;
    }
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      const slice = cleaned.slice(firstBrace, lastBrace + 1);
      const extracted = JSON.parse(slice) as unknown;
      if (extracted && typeof extracted === 'object' && !Array.isArray(extracted)) {
        return extracted as Record<string, unknown>;
      }
    }
  }

  throw new Error('Không thể đọc cấu trúc JSON từ phản hồi của Gemini.');
}

function extractExplicitDateFromAscii(
  asciiText: string,
  todayIso: string
): string | undefined {
  const isoMatch = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/.exec(asciiText);
  if (isoMatch) {
    return normalizeIsoDate(isoMatch[0]);
  }
  const dmyFull = /\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/.exec(asciiText);
  if (dmyFull) {
    return normalizeIsoDate(dmyFull[0]);
  }
  const dmOnly = /\b(\d{1,2})[/-](\d{1,2})\b/.exec(asciiText);
  if (dmOnly) {
    const day = Number(dmOnly[1]);
    const month = Number(dmOnly[2]);
    const todayYear = Number(todayIso.slice(0, 4));
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && todayYear >= 1990) {
      const candidate = `${todayYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const diffDays =
        (Date.parse(`${candidate}T12:00:00Z`) - Date.parse(`${todayIso}T12:00:00Z`)) /
        86_400_000;
      if (Number.isFinite(diffDays)) {
        if (diffDays < -120) {
          return `${todayYear + 1}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        }
        if (diffDays > 180) {
          return `${todayYear - 1}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        }
      }
      return candidate;
    }
  }
  return undefined;
}

function doesCommandMentionToken(rawCommand: string | undefined, token?: string): boolean {
  const cmdAscii = normalizeAsciiCommand(cleanStr(rawCommand));
  const tokAscii = normalizeAsciiCommand(cleanStr(token));
  if (!cmdAscii || !tokAscii) return false;
  if (cmdAscii.includes(tokAscii)) return true;
  const parts = tokAscii.split(/[\s\-_/]+/).filter((p) => p.length >= 2);
  return parts.length > 0 && parts.some((p) => cmdAscii.includes(p));
}

function extractExplicitClassCodeFromCommand(rawCommand?: string): string | undefined {
  const raw = cleanStr(rawCommand);
  if (!raw) return undefined;
  const m =
    /\b(?:lớp|lop)\s+([0-9A-Za-zÀ-Ỹà-ỹĐđ][0-9A-Za-zÀ-Ỹà-ỹĐđ._-]{1,24})/i.exec(raw);
  if (!m?.[1]) return undefined;
  const candidate = m[1].trim();
  const ascii = normalizeAsciiCommand(candidate);
  if (
    /^(?:nay|do|nay|kia|nay|hoc|day|ngay|mai|hom|buoi|sang|chieu|toi|thu|tuan|nao|co|thi|da|chua|nghi)$/.test(
      ascii
    )
  ) {
    return undefined;
  }
  return candidate.toLocaleUpperCase('vi');
}

export function hasExplicitNoMakeupClause(rawCommand?: string): boolean {
  const ascii = normalizeAsciiCommand(cleanStr(rawCommand));
  if (!ascii) return false;
  return /\b(?:khong\s+(?:day\s+bu|can\s+bu|xep\s+bu|bu)|bo\s+luon|huy\s+luon|nghi\s+han|chi\s+(?:bao\s+nghi|nghi))\b/.test(
    ascii
  );
}

export function detectSessionStatusCommand(
  rawCommand: string | undefined,
  todayIso: string
): {
  status: AiSessionTargetStatus;
  date?: string;
  shift?: ShiftType;
} | null {
  const raw = cleanStr(rawCommand);
  if (!raw) return null;

  const rawLower = raw.toLowerCase();
  const ascii = normalizeAsciiCommand(raw);
  const noMakeupRequested = hasExplicitNoMakeupClause(raw);

  // Never classify reschedule / move / makeup commands as status marking
  if (
    !noMakeupRequested &&
    (/\bdời\b|\bđổi\s+sang\s+(?:ngày|thứ|tuần|buổi|phòng)|\bchuyển\s+sang\s+(?:ngày|thứ|tuần|buổi|phòng)|\bdạy\s+bù\b|\bđổi\s+lịch\b|\bchuyển\s+lịch\b|\brời\s+lịch\b/.test(
      rawLower
    ) ||
      /\b(?:doi\s+lich|roi\s+lich|chuyen\s+lich|day\s+bu|buoi\s+bu|doi\s+sang\s+(?:ngay|thu|tuan|buoi|phong)|chuyen\s+sang\s+(?:ngay|thu|tuan|buoi|phong))\b/.test(
        ascii
      ))
  ) {
    return null;
  }

  // Never classify stats / search / view schedule questions as status marking
  if (
    /\b(?:thong\s+ke|tong\s+so|bao\s+nhieu|xem\s+lich|tim\s+lich|mo\s+lich|kiem\s+tra\s+lich|lop\s+nao|buoi\s+nao|co\s+day\s+khong)\b/.test(
      ascii
    )
  ) {
    return null;
  }

  let status: AiSessionTargetStatus | undefined;

  // Prefer explicit target phrases ("sang/thành/là <status>") first
  if (/\b(?:sang|thanh|la)\s+(?:trang\s+thai\s+)?chua\s+day\b/.test(ascii)) {
    status = 'untaught';
  } else if (
    /\b(?:sang|thanh|la)\s+(?:trang\s+thai\s+)?(?:da\s+day|da\s+hoan\s+thanh|hoan\s+thanh)\b/.test(
      ascii
    )
  ) {
    status = 'taught';
  } else if (
    noMakeupRequested &&
    (/\b(?:sang|thanh|la)\s+(?:trang\s+thai\s+)?(?:nghi\s+day|bao\s+nghi|nghi)\b/.test(ascii) ||
      /\b(?:nghi\s+day|bao\s+nghi|cho\s+nghi|danh\s+dau\s+nghi|huy\s+luon|bo\s+luon|nghi\s+han|nghi)\b/.test(
        ascii
      ))
  ) {
    // Status-only 'off' is used ONLY when the user explicitly opts out of makeup ("nghỉ không dạy bù" / "hủy luôn buổi này")
    status = 'off';
  } else if (
    /\b(?:danh\s+dau|chuyen|bao|cap\s+nhat|sua|xac\s+nhan|ghi\s+nhan|set|dat|huy|bo|ve)\b.*\bchua\s+day\b/.test(
      ascii
    ) ||
    (/\bchua\s+day\b/.test(ascii) && !raw.includes('?'))
  ) {
    status = 'untaught';
  } else if (
    /\b(?:danh\s+dau|chuyen|bao|cap\s+nhat|sua|xac\s+nhan|ghi\s+nhan|set|dat)\b.*\b(?:da\s+day|da\s+hoan\s+thanh|hoan\s+thanh)\b/.test(
      ascii
    ) ||
    /\b(?:bao\s+da\s+day|da\s+hoan\s+thanh|da\s+day\s+xong)\b/.test(ascii)
  ) {
    status = 'taught';
  }

  if (!status) return null;

  // Strip the status phrase itself before extracting date and shift so "sang da day" never triggers morning
  const cleanedForDateAndShift = ascii
    .replace(
      /\b(?:chuyen|doi)\s+tu\s+(?:trang\s+thai\s+)?(?:da\s+day|chua\s+day|nghi\s+day|bao\s+nghi)\s+sang\b/g,
      ' '
    )
    .replace(
      /\b(?:la\s+)?(?:sang\s+)?(?:trang\s+thai\s+)?(?:da\s+day\s+xong|da\s+day|da\s+hoan\s+thanh|hoan\s+thanh|chua\s+day|nghi\s+day|bao\s+nghi|khong\s+day\s+bu|huy\s+luon|bo\s+luon|nghi\s+han)\b/g,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();

  const clauseInfo = resolveSourceClauseInfo(cleanedForDateAndShift, todayIso);
  const explicitDate = extractExplicitDateFromAscii(cleanedForDateAndShift, todayIso);

  return {
    status,
    date: explicitDate ?? clauseInfo.date,
    shift: clauseInfo.sourceShift,
  };
}

export function detectAutoOffRescheduleCommand(
  rawCommand: string | undefined,
  todayIso: string
): {
  date?: string;
  sourceShift?: ShiftType;
  classCode?: string;
  markOff: true;
  reschedule: true;
} | null {
  const raw = cleanStr(rawCommand);
  if (!raw) return null;
  if (hasExplicitNoMakeupClause(raw)) return null;

  const ascii = normalizeAsciiCommand(raw);
  if (
    /\b(?:thong\s+ke|tong\s+so|bao\s+nhieu|xem\s+lich|tim\s+lich|mo\s+lich|kiem\s+tra\s+lich|lop\s+nao|buoi\s+nao|co\s+day\s+khong|lich\s+nghi\s+le|ngay\s+nghi)\b/.test(
      ascii
    )
  ) {
    return null;
  }

  if (detectSessionStatusCommand(raw, todayIso)) {
    return null;
  }

  const hasOffIntent =
    /\b(?:cho\s+nghi|bao\s+nghi|nghi\s+day|danh\s+dau\s+nghi|xin\s+nghi)\b/.test(ascii) ||
    /\bcho\b[^,.;]{0,45}\bnghi\b/.test(ascii) ||
    /\b(?:sang|thanh|la)\s+(?:trang\s+thai\s+)?(?:nghi\s+day|bao\s+nghi)\b/.test(ascii) ||
    /\bnghi\s+(?:buoi|lop|mon|lich|tiet|ngay|hom|sang|chieu|toi|thu\s*[2-7]|t[2-7]|chu\s*nhat|cn)\b/.test(
      ascii
    );

  if (!hasOffIntent) return null;

  const clauses = splitRescheduleClauses(raw);
  const hasExplicitRescheduleClause =
    clauses.hasConnector &&
    (/\b(?:doi|chuyen|roi|day\s+bu|bu)\b/.test(ascii) ||
      extractWeekdaysFromCommand(raw).length >= 2);
  const cleanedSource = (hasExplicitRescheduleClause ? clauses.sourceClause : ascii)
    .replace(/\b(?:cho\s+nghi|bao\s+nghi|nghi\s+day|danh\s+dau\s+nghi|xin\s+nghi)\b/g, ' ')
    .replace(/\bnghi\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const clauseInfo = resolveSourceClauseInfo(cleanedSource, todayIso);
  const explicitDate = extractExplicitDateFromAscii(cleanedSource, todayIso);
  const extractedClassCode = extractExplicitClassCodeFromCommand(raw);

  return {
    date: explicitDate ?? clauseInfo.date,
    sourceShift: clauseInfo.sourceShift,
    ...(extractedClassCode ? { classCode: extractedClassCode } : {}),
    markOff: true,
    reschedule: true,
  };
}

export function detectUpdateSubjectCodeCommand(rawCommand?: string): {
  targetSubject?: string;
  oldCode?: string;
  newCode: string;
} | null {
  const raw = cleanStr(rawCommand).normalize('NFC');
  if (!raw) return null;

  // Guard: do not match class code commands like "đổi mã lớp ..."
  const ascii = normalizeAsciiCommand(raw);
  if (!/\bma\s+mon\b/.test(ascii) || /\bma\s+lop\b/.test(ascii)) {
    return null;
  }

  // Pattern 1: "đổi/sửa/cập nhật mã môn <tên môn hoặc mã cũ> thành/sang/là <mã mới>"
  const renamePattern =
    /(?:đổi|sửa|thay\s+đổi|cập\s+nhật|chuyển|đặt\s+lại|doi|sua|thay\s+doi|cap\s+nhat|chuyen|dat\s+lai)\s+(?:mã\s+môn(?:\s+học)?|ma\s+mon(?:\s+hoc)?)\s+(?:(?:của|cua)\s+)?(?:(?:môn(?:\s+học)?|mon(?:\s+hoc)?)\s+)?(.+?)\s+(?:thành|sang|là|thanh|la|->)\s+([0-9A-Za-zÀ-Ỹà-ỹĐđ._-]{1,24})(?:[.!?\s]*$|\s+(?:nhé|nhe|giúp|giup|với|voi|đi|di)\b)/i;
  const renameMatch = renamePattern.exec(raw);
  if (renameMatch) {
    const rawTarget = cleanStr(renameMatch[1]);
    const newCode = normalizeSubjectCode(renameMatch[2]);
    if (rawTarget && newCode) {
      const isSingleCompactToken = !/\s/.test(rawTarget) && rawTarget.length <= 24;
      const oldCode = isSingleCompactToken ? normalizeSubjectCode(rawTarget) : undefined;
      return {
        targetSubject: rawTarget,
        ...(oldCode ? { oldCode } : {}),
        newCode,
      };
    }
  }

  // Pattern 2: "thêm/đặt/gán mã môn <mã mới> cho môn <tên môn>"
  const assignPattern =
    /(?:thêm|đặt|gán|cấp|tạo|sửa|đổi|them|dat|gan|cap|tao|sua|doi)\s+(?:mã\s+môn(?:\s+học)?|ma\s+mon(?:\s+hoc)?)\s+([0-9A-Za-zÀ-Ỹà-ỹĐđ._-]{1,24})\s+(?:cho|của|cho\s+môn|của\s+môn|cua|cua\s+mon)\s+(?:(?:môn(?:\s+học)?|mon(?:\s+hoc)?)\s+)?(.+?)(?:[.!?\s]*$)/i;
  const assignMatch = assignPattern.exec(raw);
  if (assignMatch) {
    const newCode = normalizeSubjectCode(assignMatch[1]);
    const rawTarget = cleanStr(assignMatch[2]).replace(/[.!?]+$/, '').trim();
    if (rawTarget && newCode) {
      return {
        targetSubject: rawTarget,
        newCode,
      };
    }
  }

  return null;
}

export function normalizeSingleActionItem(
  item: Record<string, unknown>,
  todayIso: string,
  defaultAcademicYear?: string,
  rawCommand?: string
): AiParsedAction | null {
  const intent = cleanStr(item.intent);
  const noMakeupRequested = hasExplicitNoMakeupClause(rawCommand);

  // Explicit or pre-processed session status update (NEVER reschedule_session unless off with default autoReschedule)
  const detectedStatusCmd = detectSessionStatusCommand(rawCommand, todayIso);
  const detectedAutoOffCmd = detectAutoOffRescheduleCommand(rawCommand, todayIso);

  const rawSessionArgs =
    item.session && typeof item.session === 'object'
      ? (item.session as Record<string, unknown>)
      : item;
  const rawItemStatus = normalizeAiSessionTargetStatus(
    rawSessionArgs.status ?? item.status ?? (rawSessionArgs.markOff === true ? 'off' : undefined)
  );
  const isAiOffViaStatusIntent =
    (intent === 'mark_session_status' || intent === 'update_session_status') &&
    rawItemStatus === 'off' &&
    !noMakeupRequested &&
    !detectedStatusCmd;

  const isStatusActionOverride =
    (!isAiOffViaStatusIntent &&
      (intent === 'mark_session_status' || intent === 'update_session_status')) ||
    (Boolean(detectedStatusCmd) &&
      (intent === 'reschedule_session' ||
        intent === 'update_session' ||
        intent === 'navigate_tab' ||
        intent === 'unknown' ||
        intent === 'add_session' ||
        intent === 'delete_session' ||
        !intent));

  if (isStatusActionOverride) {
    const rawArgs = rawSessionArgs;
    let targetId = cleanStr(rawArgs.targetId ?? rawArgs.id ?? item.targetId);
    let courseName = cleanStr(
      rawArgs.courseName ?? rawArgs.subjectName ?? item.courseName ?? item.subjectName
    );
    let classCode = cleanStr(
      rawArgs.classCode ?? rawArgs.className ?? item.classCode ?? item.className
    ).toLocaleUpperCase('vi');
    const room = cleanStr(rawArgs.room ?? item.room);

    const aiDate = normalizeIsoDate(
      rawArgs.date ?? rawArgs.matchDate ?? item.date ?? item.matchDate
    );
    const resolvedDate = detectedStatusCmd?.date ?? aiDate;

    // If AI targeted a different date (e.g. Friday 2026-12-18 while command meant Thursday 2026-12-17),
    // discard stale targetId and hallucinated classCode/courseName not mentioned in rawCommand.
    if (aiDate && resolvedDate && aiDate !== resolvedDate) {
      targetId = '';
      if (rawCommand) {
        if (classCode && !doesCommandMentionToken(rawCommand, classCode)) {
          classCode = '';
        }
        if (courseName && !doesCommandMentionToken(rawCommand, courseName)) {
          courseName = '';
        }
      }
    }

    const shift =
      detectedStatusCmd?.shift ??
      normalizeShift(
        rawArgs.shift ?? rawArgs.sourceShift ?? item.shift ?? item.sourceShift
      );

    const status =
      detectedStatusCmd?.status ??
      normalizeAiSessionTargetStatus(
        rawArgs.status ?? item.status ?? (rawArgs.markOff === true ? 'off' : undefined)
      ) ??
      'taught';

    if (!targetId && !courseName && !classCode && !resolvedDate && !room) {
      return null;
    }

    const normalized: AiMarkSessionStatusArgs = {
      ...(targetId ? { targetId } : {}),
      ...(courseName ? { courseName } : {}),
      ...(classCode ? { classCode } : {}),
      ...(resolvedDate ? { date: resolvedDate, matchDate: resolvedDate } : {}),
      ...(shift ? { shift } : {}),
      ...(room ? { room } : {}),
      status,
    };
    return { type: 'mark_session_status', args: normalized };
  }

  // Off-marking without explicit no-makeup defaults to auto-reschedule (markOff: true, reschedule: true)
  if (
    (detectedAutoOffCmd || isAiOffViaStatusIntent) &&
    intent !== 'reschedule_session' &&
    (isAiOffViaStatusIntent ||
      intent === 'update_session' ||
      intent === 'navigate_tab' ||
      intent === 'unknown' ||
      intent === 'add_session' ||
      intent === 'delete_session' ||
      !intent)
  ) {
    const rawArgs = rawSessionArgs;
    let targetId = cleanStr(rawArgs.targetId ?? rawArgs.id ?? item.targetId);
    let courseName = cleanStr(
      rawArgs.courseName ?? rawArgs.subjectName ?? item.courseName ?? item.subjectName
    );
    let classCode = cleanStr(
      rawArgs.classCode ?? rawArgs.className ?? item.classCode ?? item.className
    ).toLocaleUpperCase('vi');
    if (!classCode && detectedAutoOffCmd?.classCode) {
      classCode = detectedAutoOffCmd.classCode;
    }
    const aiDate = normalizeIsoDate(
      rawArgs.matchDate ?? rawArgs.date ?? item.matchDate ?? item.date
    );
    const matchDate = detectedAutoOffCmd?.date ?? aiDate;
    if (aiDate && matchDate && aiDate !== matchDate) {
      targetId = '';
      if (rawCommand) {
        if (classCode && !doesCommandMentionToken(rawCommand, classCode)) {
          classCode = detectedAutoOffCmd?.classCode ?? '';
        }
        if (courseName && !doesCommandMentionToken(rawCommand, courseName)) {
          courseName = '';
        }
      }
    }
    const sourceShift =
      detectedAutoOffCmd?.sourceShift ??
      normalizeShift(
        rawArgs.sourceShift ?? rawArgs.shift ?? item.sourceShift ?? item.shift
      );
    const newRoom = cleanStr(rawArgs.newRoom ?? item.newRoom);
    const note = cleanStr(rawArgs.note ?? item.note);

    if (!targetId && !courseName && !classCode && !matchDate) {
      return null;
    }

    const normalized: AiRescheduleSessionArgs = {
      ...(targetId ? { targetId } : {}),
      ...(courseName ? { courseName } : {}),
      ...(classCode ? { classCode } : {}),
      ...(matchDate ? { matchDate } : {}),
      markOff: true,
      reschedule: true,
      ...(sourceShift ? { sourceShift } : {}),
      ...(newRoom ? { newRoom } : {}),
      ...(note ? { note } : {}),
    };
    return { type: 'reschedule_session', args: normalized };
  }

  // School CRUD
  if (intent === 'add_school') {
    const rawArgs =
      item.school && typeof item.school === 'object'
        ? (item.school as Record<string, unknown>)
        : item;
    const schoolName = cleanStr(rawArgs.name ?? rawArgs.schoolName);
    if (!schoolName) return null;
    const shortName = cleanStr(rawArgs.shortName ?? rawArgs.code ?? rawArgs.schoolCode);
    const address = cleanStr(rawArgs.address);
    const normalized: AiAddSchoolArgs = {
      name: schoolName,
      ...(shortName ? { shortName } : {}),
      ...(address ? { address } : {}),
    };
    return { type: 'add_school', args: normalized };
  }

  if (intent === 'update_school') {
    const rawArgs =
      item.school && typeof item.school === 'object'
        ? (item.school as Record<string, unknown>)
        : item;
    const targetId = cleanStr(rawArgs.targetId ?? rawArgs.id);
    const targetName = cleanStr(rawArgs.targetName ?? rawArgs.oldName);
    const name = cleanStr(rawArgs.name ?? rawArgs.newName);
    const shortName = cleanStr(rawArgs.shortName ?? rawArgs.code);
    const address = cleanStr(rawArgs.address);
    if (!targetId && !targetName && !name) return null;
    const normalized: AiUpdateSchoolArgs = {
      ...(targetId ? { targetId } : {}),
      ...(targetName ? { targetName } : {}),
      ...(name ? { name } : {}),
      ...(shortName ? { shortName } : {}),
      ...(address ? { address } : {}),
    };
    return { type: 'update_school', args: normalized };
  }

  if (intent === 'delete_school') {
    const rawArgs =
      item.school && typeof item.school === 'object'
        ? (item.school as Record<string, unknown>)
        : item;
    const targetId = cleanStr(rawArgs.targetId ?? rawArgs.id);
    const targetName = cleanStr(rawArgs.targetName ?? rawArgs.name);
    if (!targetId && !targetName) return null;
    const normalized: AiDeleteSchoolArgs = {
      ...(targetId ? { targetId } : {}),
      targetName: targetName || targetId,
    };
    return { type: 'delete_school', args: normalized };
  }

  // Academic Year CRUD (Tab 4 - Quản lý năm học)
  if (intent === 'add_school_year') {
    const rawArgs =
      item.schoolYear && typeof item.schoolYear === 'object'
        ? (item.schoolYear as Record<string, unknown>)
        : item.data && typeof item.data === 'object'
        ? (item.data as Record<string, unknown>)
        : item;
    const year = normalizeSchoolYearValue(
      rawArgs.year ??
        rawArgs.schoolYear ??
        rawArgs.academicYear ??
        rawArgs.name ??
        rawArgs.targetYear ??
        (typeof item.schoolYear === 'string' ? item.schoolYear : undefined) ??
        item.year ??
        item.academicYear
    );
    if (!year) return null;
    return { type: 'add_school_year', args: { year } };
  }

  if (intent === 'update_school_year') {
    const rawArgs =
      item.schoolYear && typeof item.schoolYear === 'object'
        ? (item.schoolYear as Record<string, unknown>)
        : item.data && typeof item.data === 'object'
        ? (item.data as Record<string, unknown>)
        : item;
    const targetYear = normalizeSchoolYearValue(
      rawArgs.targetYear ?? rawArgs.oldYear ?? item.targetYear ?? item.oldYear
    );
    const year = normalizeSchoolYearValue(
      rawArgs.year ??
        rawArgs.newYear ??
        rawArgs.academicYear ??
        (typeof item.schoolYear === 'string' ? item.schoolYear : undefined) ??
        item.year ??
        item.newYear
    );
    if (!year) return null;
    return {
      type: 'update_school_year',
      args: {
        ...(targetYear ? { targetYear } : {}),
        year,
      },
    };
  }

  if (intent === 'delete_school_year') {
    const rawArgs =
      item.schoolYear && typeof item.schoolYear === 'object'
        ? (item.schoolYear as Record<string, unknown>)
        : item.data && typeof item.data === 'object'
        ? (item.data as Record<string, unknown>)
        : item;
    const year = normalizeSchoolYearValue(
      rawArgs.year ??
        rawArgs.targetYear ??
        rawArgs.academicYear ??
        (typeof item.schoolYear === 'string' ? item.schoolYear : undefined) ??
        item.year ??
        item.targetYear
    );
    if (!year) return null;
    return { type: 'delete_school_year', args: { year } };
  }

  // Subject CRUD
  if (intent === 'add_subject') {
    const rawArgs =
      item.subject && typeof item.subject === 'object'
        ? (item.subject as Record<string, unknown>)
        : item;
    const subjName = cleanStr(
      rawArgs.name ?? rawArgs.subjectName ?? item.name ?? item.subjectName
    );
    if (!subjName) return null;
    const explicitCode = normalizeSubjectCode(
      rawArgs.code ??
        rawArgs.subjectCode ??
        rawArgs.maMon ??
        item.code ??
        item.subjectCode ??
        item.maMon
    );
    const code = explicitCode || suggestSubjectCode(subjName);
    const totalPeriods =
      clampInt(
        rawArgs.totalPeriods ??
          rawArgs.defaultPeriods ??
          item.totalPeriods ??
          item.defaultPeriods,
        1,
        500
      ) ?? 45;
    const normalized: AiAddSubjectArgs = {
      name: subjName,
      ...(code ? { code } : {}),
      defaultPeriods: totalPeriods,
      totalPeriods,
    };
    return { type: 'add_subject', args: normalized };
  }

  if (
    intent === 'update_subject' ||
    (detectUpdateSubjectCodeCommand(rawCommand) &&
      (intent === 'update_class' ||
        intent === 'unknown' ||
        intent === 'navigate_tab' ||
        !intent))
  ) {
    const rawArgs =
      item.subject && typeof item.subject === 'object'
        ? (item.subject as Record<string, unknown>)
        : item.data && typeof item.data === 'object'
        ? (item.data as Record<string, unknown>)
        : item;
    const detectedSubjectCodeCmd = detectUpdateSubjectCodeCommand(rawCommand);

    const targetId = cleanStr(
      rawArgs.targetId ??
        rawArgs.subjectId ??
        rawArgs.id ??
        item.targetId ??
        item.subjectId ??
        item.id
    );
    const oldCode = normalizeSubjectCode(
      rawArgs.oldCode ??
        rawArgs.targetCode ??
        item.oldCode ??
        item.targetCode ??
        detectedSubjectCodeCmd?.oldCode
    );
    const targetSubject = cleanStr(
      rawArgs.targetSubject ?? item.targetSubject ?? detectedSubjectCodeCmd?.targetSubject
    );
    const subjectName = cleanStr(rawArgs.subjectName ?? item.subjectName);
    const aiTargetName = cleanStr(
      rawArgs.targetName ?? rawArgs.oldName ?? item.targetName ?? item.oldName
    );
    const rawNewCode = normalizeSubjectCode(
      rawArgs.newCode ??
        rawArgs.newSubjectCode ??
        item.newCode ??
        item.newSubjectCode ??
        detectedSubjectCodeCmd?.newCode
    );
    const rawSharedCode = normalizeSubjectCode(
      rawArgs.code ??
        rawArgs.subjectCode ??
        rawArgs.maMon ??
        item.code ??
        item.subjectCode ??
        item.maMon
    );
    // Prioritize explicit newCode; ignore shared `code` if it merely repeats `oldCode`
    const code =
      rawNewCode ||
      (rawSharedCode && (!oldCode || rawSharedCode !== oldCode) ? rawSharedCode : undefined);

    const effectiveTargetName =
      (aiTargetName && normalizeSubjectCode(aiTargetName) !== code ? aiTargetName : '') ||
      subjectName ||
      targetSubject ||
      oldCode ||
      aiTargetName;

    const rawAiNewName = cleanStr(rawArgs.name ?? rawArgs.newName ?? item.name ?? item.newName);
    const rawAiNameCode = normalizeSubjectCode(rawAiNewName);
    // Prevent AI accidentally putting `oldCode` or `newCode` into `name` during a code-change command
    const name =
      rawAiNewName &&
      ((code && rawAiNameCode === code) ||
        (oldCode && rawAiNameCode === oldCode) ||
        (detectedSubjectCodeCmd && !rawArgs.newName && !item.newName))
        ? ''
        : rawAiNewName;

    const rawPeriods =
      rawArgs.totalPeriods ??
      rawArgs.defaultPeriods ??
      item.totalPeriods ??
      item.defaultPeriods;
    const numericPeriods =
      typeof rawPeriods === 'number'
        ? rawPeriods
        : typeof rawPeriods === 'string' && rawPeriods.trim() !== ''
        ? Number(rawPeriods)
        : NaN;
    const defaultPeriods =
      Number.isFinite(numericPeriods) && numericPeriods > 0
        ? clampInt(numericPeriods, 1, 500)
        : undefined;
    if (
      !targetId &&
      !effectiveTargetName &&
      !oldCode &&
      !targetSubject &&
      !name &&
      !code &&
      defaultPeriods === undefined
    ) {
      return null;
    }
    const normalized: AiUpdateSubjectArgs = {
      ...(targetId ? { targetId, subjectId: targetId } : {}),
      ...(targetSubject ? { targetSubject } : {}),
      ...(effectiveTargetName ? { targetName: effectiveTargetName } : {}),
      ...(subjectName ? { subjectName } : {}),
      ...(oldCode ? { oldCode } : {}),
      ...(name ? { name } : {}),
      ...(code ? { code, newCode: code } : {}),
      ...(defaultPeriods !== undefined ? { defaultPeriods, totalPeriods: defaultPeriods } : {}),
    };
    return { type: 'update_subject', args: normalized };
  }

  if (intent === 'delete_subject') {
    const rawArgs =
      item.subject && typeof item.subject === 'object'
        ? (item.subject as Record<string, unknown>)
        : item;
    const targetId = cleanStr(rawArgs.targetId ?? rawArgs.id);
    const targetName = cleanStr(rawArgs.targetName ?? rawArgs.name);
    if (!targetId && !targetName) return null;
    const normalized: AiDeleteSubjectArgs = {
      ...(targetId ? { targetId } : {}),
      targetName: targetName || targetId,
    };
    return { type: 'delete_subject', args: normalized };
  }

  // Class CRUD
  if (intent === 'add_class') {
    const rawArgs =
      item.course && typeof item.course === 'object'
        ? (item.course as Record<string, unknown>)
        : item;
    const subjectName = cleanStr(rawArgs.subjectName ?? rawArgs.name);
    const className = cleanStr(rawArgs.className).toLocaleUpperCase('vi');
    if (!subjectName || !className) return null;
    const subjectCode = normalizeSubjectCode(rawArgs.subjectCode ?? rawArgs.code);
    const schoolName = cleanStr(rawArgs.schoolName);
    const scheduleType = normalizeScheduleType(rawArgs.scheduleType);
    const totalPeriods = clampInt(rawArgs.totalPeriods ?? rawArgs.defaultPeriods, 1, 500);
    const startPeriod = clampInt(rawArgs.startPeriod, 1, 14);
    const endPeriod = clampInt(rawArgs.endPeriod, startPeriod ?? 1, 14);
    const shift = normalizeShift(rawArgs.shift, startPeriod);
    const room = cleanStr(rawArgs.room);

    // Resolve startDate with DD/MM future-year inference (never fall back to todayIso when command specifies e.g. "từ ngày 15/2")
    const rawStartStr = cleanStr(rawArgs.startDate ?? item.startDate);
    let startDate = normalizePartialDateToFutureISO(rawStartStr, todayIso);
    const cmdStart = extractStartDateFromCommand(rawCommand, todayIso);
    if (cmdStart) {
      if (
        !startDate ||
        (startDate === todayIso && cmdStart.iso !== todayIso) ||
        (!cmdStart.hasExplicitYear &&
          startDate < todayIso &&
          startDate.slice(4) === cmdStart.iso.slice(4))
      ) {
        startDate = cmdStart.iso;
      }
    }
    startDate = startDate ?? todayIso;

    // Collect multi-weekday slots from schedules, weekdays, dayOfWeek, and rawCommand
    type RawSlot = {
      dayOfWeek: number;
      shift?: ShiftType;
      startPeriod?: number;
      endPeriod?: number;
      room?: string;
    };
    const slotByKey = new Map<string, RawSlot>();
    const addSlot = (slot: RawSlot) => {
      if (!Number.isInteger(slot.dayOfWeek) || slot.dayOfWeek < 0 || slot.dayOfWeek > 6) {
        return;
      }
      const key = `${slot.dayOfWeek}|${slot.shift ?? shift ?? ''}|${slot.startPeriod ?? startPeriod ?? ''}|${slot.endPeriod ?? endPeriod ?? ''}|${slot.room ?? room ?? ''}`;
      if (!slotByKey.has(key)) {
        slotByKey.set(key, slot);
      }
    };

    const cmdWeekdays = extractWeekdaysFromCommand(rawCommand);
    const cmdWeekdaySet = new Set(cmdWeekdays);

    const rawSchedules = Array.isArray(rawArgs.schedules)
      ? rawArgs.schedules
      : Array.isArray(item.schedules)
      ? item.schedules
      : [];
    const rawWeekdays = Array.isArray(rawArgs.weekdays)
      ? rawArgs.weekdays
      : Array.isArray(item.weekdays)
      ? item.weekdays
      : [];

    const parseRawNumericDow = (val: unknown): number | undefined => {
      if (typeof val === 'number' && Number.isInteger(val) && val >= 0 && val <= 8) {
        return val;
      }
      if (typeof val === 'string' && /^[0-8]$/.test(val.trim())) {
        return Number(val.trim());
      }
      return undefined;
    };

    const collectedNumericDows: number[] = [];
    for (const entry of rawSchedules) {
      if (entry && typeof entry === 'object') {
        const n = parseRawNumericDow((entry as Record<string, unknown>).dayOfWeek);
        if (n !== undefined) collectedNumericDows.push(n);
      }
    }
    for (const wd of rawWeekdays) {
      const n = parseRawNumericDow(wd);
      if (n !== undefined) collectedNumericDows.push(n);
    }
    const singleRawNum = parseRawNumericDow(rawArgs.dayOfWeek);
    if (singleRawNum !== undefined) collectedNumericDows.push(singleRawNum);

    const shiftViToJsDow = (n: number): number | undefined => {
      if (n === 8) return 0;
      if (n >= 2 && n <= 7) return n - 1;
      return undefined;
    };

    const shouldConvertViNumbering =
      cmdWeekdays.length > 0 &&
      collectedNumericDows.length > 0 &&
      collectedNumericDows.some((n) => !cmdWeekdaySet.has(n)) &&
      collectedNumericDows.every((n) => {
        const shifted = shiftViToJsDow(n);
        return shifted !== undefined && cmdWeekdaySet.has(shifted);
      });

    const resolveDowValue = (val: unknown): number | undefined => {
      const num = parseRawNumericDow(val);
      if (num !== undefined) {
        if (shouldConvertViNumbering) {
          return shiftViToJsDow(num);
        }
        return num >= 0 && num <= 6 ? num : num === 7 ? 6 : 0;
      }
      return parseTargetWeekday(val as string | undefined);
    };

    for (const entry of rawSchedules) {
      if (!entry || typeof entry !== 'object') continue;
      const rec = entry as Record<string, unknown>;
      const dow =
        resolveDowValue(rec.dayOfWeek) ??
        parseTargetWeekday(cleanStr(rec.label ?? rec.weekday));
      if (dow === undefined) continue;
      const slotStart = clampInt(rec.startPeriod, 1, 14);
      const slotEnd = clampInt(rec.endPeriod, slotStart ?? 1, 14);
      const slotShift = normalizeShift(rec.shift, slotStart);
      const slotRoom = cleanStr(rec.room);
      addSlot({
        dayOfWeek: dow,
        ...(slotShift ? { shift: slotShift } : shift ? { shift } : {}),
        ...(slotStart !== undefined
          ? { startPeriod: slotStart }
          : startPeriod !== undefined
          ? { startPeriod }
          : {}),
        ...(slotEnd !== undefined
          ? { endPeriod: slotEnd }
          : endPeriod !== undefined
          ? { endPeriod }
          : {}),
        ...(slotRoom ? { room: slotRoom } : room ? { room } : {}),
      });
    }

    const coveredDays = new Set(Array.from(slotByKey.values()).map((s) => s.dayOfWeek));
    const pushDayIfMissing = (dow: number | undefined) => {
      if (dow === undefined || dow < 0 || dow > 6 || coveredDays.has(dow)) return;
      coveredDays.add(dow);
      addSlot({
        dayOfWeek: dow,
        ...(shift ? { shift } : {}),
        ...(startPeriod !== undefined ? { startPeriod } : {}),
        ...(endPeriod !== undefined ? { endPeriod } : {}),
        ...(room ? { room } : {}),
      });
    };

    for (const wd of rawWeekdays) {
      pushDayIfMissing(resolveDowValue(wd));
    }

    pushDayIfMissing(resolveDowValue(rawArgs.dayOfWeek));

    for (const cmdDow of cmdWeekdays) {
      pushDayIfMissing(cmdDow);
    }

    const rank = (d: number) => (d === 0 ? 7 : d);
    const schedules = Array.from(slotByKey.values()).sort(
      (a, b) => rank(a.dayOfWeek) - rank(b.dayOfWeek)
    );
    const weekdays = Array.from(new Set(schedules.map((s) => s.dayOfWeek)));
    const dayOfWeek = weekdays[0];

    const normalized: AiAddClassArgs = {
      subjectName,
      ...(subjectCode ? { subjectCode } : {}),
      className,
      ...(schoolName ? { schoolName } : {}),
      ...(scheduleType ? { scheduleType } : {}),
      ...(totalPeriods ? { totalPeriods } : {}),
      startDate,
      ...(dayOfWeek !== undefined ? { dayOfWeek } : {}),
      ...(weekdays.length > 0 ? { weekdays } : {}),
      ...(schedules.length > 0 ? { schedules } : {}),
      ...(shift ? { shift } : {}),
      ...(startPeriod !== undefined ? { startPeriod } : {}),
      ...(endPeriod !== undefined ? { endPeriod } : {}),
      ...(room ? { room } : {}),
    };
    return { type: 'add_class', args: normalized };
  }

  if (intent === 'update_class') {
    const rawArgs =
      item.course && typeof item.course === 'object'
        ? (item.course as Record<string, unknown>)
        : item;
    const targetId = cleanStr(rawArgs.targetId ?? rawArgs.id);
    const targetClassCode = cleanStr(rawArgs.targetClassCode ?? rawArgs.classCode).toLocaleUpperCase('vi');
    const targetClassName = cleanStr(rawArgs.targetClassName).toLocaleUpperCase('vi');
    const subjectName = cleanStr(rawArgs.subjectName);
    const subjectCode = normalizeSubjectCode(rawArgs.subjectCode);
    const className = cleanStr(rawArgs.className).toLocaleUpperCase('vi');
    const schoolName = cleanStr(rawArgs.schoolName);
    const scheduleType = normalizeScheduleType(rawArgs.scheduleType);
    const totalPeriods = clampInt(rawArgs.totalPeriods, 1, 500);
    const dayOfWeek = clampInt(rawArgs.dayOfWeek, 0, 6);
    const startPeriod = clampInt(rawArgs.startPeriod, 1, 14);
    const endPeriod = clampInt(rawArgs.endPeriod, startPeriod ?? 1, 14);
    const shift = normalizeShift(rawArgs.shift, startPeriod);
    const room = cleanStr(rawArgs.room);
    if (!targetId && !targetClassCode && !targetClassName && !className) return null;

    const normalized: AiUpdateClassArgs = {
      ...(targetId ? { targetId } : {}),
      ...(targetClassCode ? { targetClassCode } : {}),
      ...(targetClassName ? { targetClassName } : {}),
      ...(subjectName ? { subjectName } : {}),
      ...(subjectCode ? { subjectCode } : {}),
      ...(className ? { className } : {}),
      ...(schoolName ? { schoolName } : {}),
      ...(scheduleType ? { scheduleType } : {}),
      ...(totalPeriods !== undefined ? { totalPeriods } : {}),
      ...(room ? { room } : {}),
      ...(dayOfWeek !== undefined ? { dayOfWeek } : {}),
      ...(shift ? { shift } : {}),
      ...(startPeriod !== undefined ? { startPeriod } : {}),
      ...(endPeriod !== undefined ? { endPeriod } : {}),
    };
    return { type: 'update_class', args: normalized };
  }

  if (intent === 'delete_class') {
    const rawArgs =
      item.course && typeof item.course === 'object'
        ? (item.course as Record<string, unknown>)
        : item;
    const targetId = cleanStr(rawArgs.targetId ?? rawArgs.id);
    const targetClassCode = cleanStr(rawArgs.targetClassCode ?? rawArgs.classCode).toLocaleUpperCase('vi');
    const targetClassName = cleanStr(rawArgs.targetClassName ?? rawArgs.className).toLocaleUpperCase('vi');
    if (!targetId && !targetClassCode && !targetClassName) return null;
    const normalized: AiDeleteClassArgs = {
      ...(targetId ? { targetId } : {}),
      ...(targetClassCode ? { targetClassCode } : {}),
      ...(targetClassName ? { targetClassName } : {}),
    };
    return { type: 'delete_class', args: normalized };
  }

  // Session CRUD
  if (intent === 'add_session') {
    const rawArgs =
      item.session && typeof item.session === 'object'
        ? (item.session as Record<string, unknown>)
        : item;
    const courseName = cleanStr(rawArgs.courseName ?? rawArgs.subjectName);
    if (!courseName) return null;
    const classCode = cleanStr(rawArgs.classCode ?? rawArgs.className).toLocaleUpperCase('vi');
    const schoolName = cleanStr(rawArgs.schoolName);
    const date = normalizeIsoDate(rawArgs.date) ?? todayIso;
    const scheduleType = normalizeScheduleType(rawArgs.scheduleType);
    const startPeriod = clampInt(rawArgs.startPeriod, 1, 14);
    const endPeriod = clampInt(rawArgs.endPeriod, startPeriod ?? 1, 14);
    const shift = normalizeShift(rawArgs.shift, startPeriod);
    const room = cleanStr(rawArgs.room);
    const note = cleanStr(rawArgs.note);
    const status = normalizeSessionStatus(rawArgs.status);

    const normalized: AiAddSessionArgs = {
      courseName,
      ...(classCode ? { classCode } : {}),
      ...(schoolName ? { schoolName } : {}),
      date,
      ...(scheduleType ? { scheduleType } : {}),
      ...(shift ? { shift } : {}),
      ...(startPeriod !== undefined ? { startPeriod } : {}),
      ...(endPeriod !== undefined ? { endPeriod } : {}),
      ...(room ? { room } : {}),
      ...(note ? { note } : {}),
      ...(status ? { status } : {}),
    };
    return { type: 'add_session', args: normalized };
  }

  if (intent === 'reschedule_session') {
    const rawArgs =
      item.session && typeof item.session === 'object'
        ? (item.session as Record<string, unknown>)
        : item;
    let targetId = cleanStr(rawArgs.targetId ?? rawArgs.id ?? item.targetId);
    let courseName = cleanStr(
      rawArgs.courseName ?? rawArgs.subjectName ?? item.courseName ?? item.subjectName
    );
    let classCode = cleanStr(
      rawArgs.classCode ?? rawArgs.className ?? item.classCode ?? item.className
    ).toLocaleUpperCase('vi');
    if (!classCode && detectedAutoOffCmd?.classCode) {
      classCode = detectedAutoOffCmd.classCode;
    }
    const markOff =
      rawArgs.markOff === true ||
      item.markOff === true ||
      normalizeSessionStatus(rawArgs.status) === 'off' ||
      Boolean(detectedAutoOffCmd);
    const rawTargetWeekday = rawArgs.targetWeekday ?? item.targetWeekday;
    const rawTargetWeekdayText = cleanStr(
      rawArgs.targetWeekdayText ?? item.targetWeekdayText
    );
    let targetWeekday =
      parseTargetWeekday(rawTargetWeekday as number | string | undefined) ??
      parseTargetWeekday(rawTargetWeekdayText) ??
      parseTargetWeekday(
        typeof rawArgs.newDate === 'string' ? rawArgs.newDate : undefined
      ) ??
      parseTargetWeekday(
        typeof rawArgs.targetDate === 'string' ? rawArgs.targetDate : undefined
      );
    let targetWeekdayText = rawTargetWeekdayText || undefined;

    const rawMatchDate = normalizeIsoDate(rawArgs.matchDate ?? item.matchDate);
    const rawNewDate = normalizeIsoDate(
      rawArgs.newDate ?? rawArgs.targetDate ?? item.newDate ?? item.targetDate
    );
    const rawDate = normalizeIsoDate(rawArgs.date ?? item.date);

    let matchDate = rawMatchDate || (markOff && !rawNewDate ? rawDate : undefined);
    let newDate = rawNewDate || (rawMatchDate ? rawDate : !markOff ? rawDate : undefined);

    const clauses = splitRescheduleClauses(rawCommand);
    const sourceInfo = rawCommand
      ? resolveSourceClauseInfo(clauses.sourceClause, todayIso)
      : { hasExplicitWeekModifier: false };
    const explicitSourceDate = clauses.sourceClause
      ? extractExplicitDateFromAscii(clauses.sourceClause, todayIso)
      : undefined;
    const resolvedSourceDate = explicitSourceDate ?? sourceInfo.date ?? detectedAutoOffCmd?.date;
    const sourceShift =
      sourceInfo.sourceShift ??
      detectedAutoOffCmd?.sourceShift ??
      normalizeShift(rawArgs.sourceShift ?? item.sourceShift);

    if (resolvedSourceDate) {
      const matchDow = matchDate ? new Date(`${matchDate}T12:00:00Z`).getUTCDay() : undefined;
      const srcClauseDow = parseTargetWeekday(clauses.sourceClause);
      if (
        Boolean(explicitSourceDate) ||
        sourceInfo.hasExplicitWeekModifier ||
        !matchDate ||
        (srcClauseDow !== undefined && matchDow !== srcClauseDow)
      ) {
        if (matchDate && matchDate !== resolvedSourceDate) {
          // Clear stale targetId / unmentioned classCode or courseName that belonged to the wrong week/date
          targetId = '';
          if (rawCommand) {
            if (classCode && !doesCommandMentionToken(rawCommand, classCode)) {
              classCode = detectedAutoOffCmd?.classCode ?? '';
            }
            if (courseName && !doesCommandMentionToken(rawCommand, courseName)) {
              courseName = '';
            }
          }
        }
        matchDate = resolvedSourceDate;
      }
    }

    // Check if the user actually specified a destination clause/phrase (vs single-clause "cho nghỉ buổi chiều thứ 7")
    const asciiCmd = normalizeAsciiCommand(rawCommand || '');
    const hasExplicitMakeupDestination =
      !rawCommand ||
      !markOff ||
      clauses.hasConnector ||
      /\b(?:bu\s+(?:vao|ngay|thu|tuan)|day\s+bu\s+(?:vao|ngay|thu|tuan)|doi\s+sang|chuyen\s+sang|sang\s+(?:phong|tiet)|phong\s+[a-z0-9]|p\.[a-z0-9])\b/.test(
        asciiCmd
      );

    if (markOff && noMakeupRequested && !clauses.hasConnector) {
      const statusDate = matchDate || rawDate;
      if (!targetId && !courseName && !classCode && !statusDate) {
        return null;
      }
      return {
        type: 'mark_session_status',
        args: {
          ...(targetId ? { targetId } : {}),
          ...(courseName ? { courseName } : {}),
          ...(classCode ? { classCode } : {}),
          ...(statusDate ? { date: statusDate, matchDate: statusDate } : {}),
          ...(sourceShift ? { shift: sourceShift } : {}),
          status: 'off',
        },
      };
    }

    const rawRelativeWeek = cleanStr(rawArgs.relativeWeek ?? item.relativeWeek).toLowerCase();
    const destClauseText = clauses.hasConnector
      ? clauses.destClause
      : hasExplicitMakeupDestination
      ? asciiCmd
      : '';
    const hasNextWeekInCommand =
      Boolean(destClauseText) &&
      /\b(?:tuan\s+(?:sau|toi|ke(?:\s+tiep)?)|next\s+week)\b/i.test(destClauseText);
    const cmdNextWeek = rawCommand ? extractNextWeekDestinationWeekday(rawCommand) : undefined;
    const cmdSameWeek =
      rawCommand && !cmdNextWeek && !hasNextWeekInCommand
        ? extractSameWeekDestinationWeekday(
            rawCommand,
            !newDate || (Boolean(matchDate) && newDate === matchDate)
          )
        : undefined;

    let relativeWeek: 'same' | 'next' | undefined =
      cmdNextWeek || (hasExplicitMakeupDestination && rawRelativeWeek === 'next') || hasNextWeekInCommand
        ? 'next'
        : (hasExplicitMakeupDestination &&
            (rawRelativeWeek === 'same' ||
              rawArgs.sameWeek === true ||
              item.sameWeek === true)) ||
          cmdSameWeek?.explicitSameWeek
        ? 'same'
        : undefined;

    let sameWeek = relativeWeek === 'same';

    if (cmdNextWeek) {
      targetWeekday = cmdNextWeek.weekday;
      if (!targetWeekdayText) targetWeekdayText = cmdNextWeek.rawPhrase;
      relativeWeek = 'next';
      sameWeek = false;
    } else if (cmdSameWeek) {
      if (targetWeekday === undefined) {
        targetWeekday = cmdSameWeek.weekday;
      }
      if (!targetWeekdayText) {
        targetWeekdayText = cmdSameWeek.rawPhrase;
      }
      if (cmdSameWeek.explicitSameWeek || !newDate || newDate === matchDate) {
        sameWeek = true;
        relativeWeek = 'same';
      }
    }

    if (markOff && !hasExplicitMakeupDestination) {
      newDate = undefined;
      targetWeekday = undefined;
      targetWeekdayText = undefined;
      relativeWeek = undefined;
      sameWeek = false;
    } else if (relativeWeek === 'next') {
      sameWeek = false;
      if (targetWeekday !== undefined) {
        const refDate = matchDate || todayIso;
        const resolvedNext = resolveWeekdayInNextWeek(refDate, targetWeekday);
        if (resolvedNext) {
          newDate = resolvedNext;
        }
      }
    } else if (
      !hasNextWeekInCommand &&
      targetWeekday !== undefined &&
      matchDate &&
      (!newDate || newDate === matchDate || sameWeek)
    ) {
      const resolved = resolveWeekdayInSameWeek(matchDate, targetWeekday);
      if (resolved) {
        newDate = resolved;
        sameWeek = true;
        relativeWeek = 'same';
      }
    }

    const startPeriod = clampInt(rawArgs.startPeriod ?? item.startPeriod, 1, 14);
    const endPeriod = clampInt(rawArgs.endPeriod ?? item.endPeriod, startPeriod ?? 1, 14);
    const shift = normalizeShift(rawArgs.shift ?? item.shift, startPeriod);
    const newRoom = cleanStr(rawArgs.newRoom ?? item.newRoom);
    const room = cleanStr(rawArgs.room ?? item.room);
    const note = cleanStr(rawArgs.note ?? item.note);
    // For off-marking commands, always default reschedule = true unless user explicitly said "nghỉ không dạy bù" / "hủy luôn buổi này"
    const reschedule = markOff
      ? !noMakeupRequested
      : rawArgs.reschedule === undefined && item.reschedule === undefined
      ? true
      : Boolean(rawArgs.reschedule ?? item.reschedule);

    if (
      !targetId &&
      !courseName &&
      !classCode &&
      !matchDate &&
      !newDate &&
      targetWeekday === undefined
    ) {
      return null;
    }

    const normalized: AiRescheduleSessionArgs = {
      ...(targetId ? { targetId } : {}),
      ...(courseName ? { courseName } : {}),
      ...(classCode ? { classCode } : {}),
      ...(matchDate ? { matchDate } : {}),
      markOff,
      reschedule,
      ...(newDate ? { newDate } : {}),
      ...(targetWeekday !== undefined ? { targetWeekday } : {}),
      ...(targetWeekdayText ? { targetWeekdayText } : {}),
      ...(sameWeek ? { sameWeek: true } : relativeWeek === 'next' ? { sameWeek: false } : {}),
      ...(relativeWeek ? { relativeWeek } : {}),
      ...(sourceShift ? { sourceShift } : {}),
      ...(shift ? { shift } : {}),
      ...(startPeriod !== undefined ? { startPeriod } : {}),
      ...(endPeriod !== undefined ? { endPeriod } : {}),
      ...(newRoom ? { newRoom } : {}),
      ...(room ? { room } : {}),
      ...(note ? { note } : {}),
    };
    return { type: 'reschedule_session', args: normalized };
  }

  if (intent === 'update_session') {
    const rawArgs =
      item.session && typeof item.session === 'object'
        ? (item.session as Record<string, unknown>)
        : item;
    let targetId = cleanStr(rawArgs.targetId ?? rawArgs.id);
    const courseName = cleanStr(rawArgs.courseName ?? rawArgs.subjectName);
    const classCode = cleanStr(rawArgs.classCode ?? rawArgs.className).toLocaleUpperCase('vi');
    let matchDate = normalizeIsoDate(rawArgs.matchDate);
    const date = normalizeIsoDate(rawArgs.date);
    let newDate = normalizeIsoDate(rawArgs.newDate ?? item.newDate);
    const startPeriod = clampInt(rawArgs.startPeriod, 1, 14);
    const endPeriod = clampInt(rawArgs.endPeriod, startPeriod ?? 1, 14);
    const shift = normalizeShift(rawArgs.shift, startPeriod);
    const newRoom = cleanStr(rawArgs.newRoom ?? item.newRoom);
    const room = cleanStr(rawArgs.room);
    const note = cleanStr(rawArgs.note);
    const status = normalizeSessionStatus(rawArgs.status);
    const rescheduleFlag = Boolean(rawArgs.reschedule ?? item.reschedule);
    let targetWeekday =
      parseTargetWeekday(rawArgs.targetWeekday as number | string | undefined) ??
      parseTargetWeekday(rawArgs.targetWeekdayText as string | undefined);
    let targetWeekdayText = cleanStr(rawArgs.targetWeekdayText) || undefined;

    // Off-marking without explicit "nghỉ không dạy bù" defaults to reschedule_session (autoReschedule = true)
    if (status === 'off' || rawArgs.markOff === true) {
      const srcDate = matchDate || date || detectedAutoOffCmd?.date;
      if (noMakeupRequested) {
        if (!targetId && !courseName && !classCode && !srcDate && !room) return null;
        return {
          type: 'mark_session_status',
          args: {
            ...(targetId ? { targetId } : {}),
            ...(courseName ? { courseName } : {}),
            ...(classCode ? { classCode } : {}),
            ...(srcDate ? { date: srcDate, matchDate: srcDate } : {}),
            ...(shift ? { shift } : {}),
            ...(room ? { room } : {}),
            status: 'off',
          },
        };
      }
      if (!targetId && !courseName && !classCode && !srcDate) return null;
      return {
        type: 'reschedule_session',
        args: {
          ...(targetId ? { targetId } : {}),
          ...(courseName ? { courseName } : {}),
          ...(classCode ? { classCode } : {}),
          ...(srcDate ? { matchDate: srcDate } : {}),
          markOff: true,
          reschedule: true,
          ...(newDate ? { newDate } : {}),
          ...(shift ? { sourceShift: shift } : {}),
          ...(newRoom || room ? { newRoom: newRoom || room } : {}),
          ...(note ? { note } : {}),
        },
      };
    }

    const rawRelativeWeek = cleanStr(rawArgs.relativeWeek ?? item.relativeWeek).toLowerCase();
    const clauses = splitRescheduleClauses(rawCommand);
    const destClauseText = clauses.hasConnector
      ? clauses.destClause
      : normalizeAsciiCommand(rawCommand || '');
    const hasNextWeekInCommand =
      Boolean(destClauseText) &&
      /\b(?:tuan\s+(?:sau|toi|ke(?:\s+tiep)?)|next\s+week)\b/i.test(destClauseText);
    const hasRescheduleLanguage =
      Boolean(rawCommand) &&
      /\b(?:doi\s+lich|chuyen\s+lich|roi\s+lich|doi\s+buoi|chuyen\s+buoi|doi\s+sang|chuyen\s+sang|day\s+bu|sang\s+(?:thu\s*[2-7]|chu\s*nhat|cn))\b/i.test(
        normalizeAsciiCommand(rawCommand || '')
      );
    const hasReschedulePayload =
      rescheduleFlag ||
      Boolean(newDate || targetWeekday !== undefined || rawRelativeWeek || rawArgs.sameWeek === true) ||
      hasRescheduleLanguage;

    const sourceInfo =
      hasReschedulePayload && rawCommand
        ? resolveSourceClauseInfo(clauses.sourceClause, todayIso)
        : { hasExplicitWeekModifier: false };
    const sourceShift = sourceInfo.sourceShift;

    if (hasReschedulePayload && sourceInfo.date) {
      const baseSrc = matchDate;
      const matchDow = baseSrc ? new Date(`${baseSrc}T12:00:00Z`).getUTCDay() : undefined;
      const srcClauseDow = parseTargetWeekday(clauses.sourceClause);
      if (
        sourceInfo.hasExplicitWeekModifier ||
        !baseSrc ||
        (srcClauseDow !== undefined && matchDow !== srcClauseDow)
      ) {
        if (baseSrc && baseSrc !== sourceInfo.date) {
          targetId = '';
        }
        matchDate = sourceInfo.date;
      }
    }

    const cmdNextWeek =
      hasReschedulePayload && rawCommand ? extractNextWeekDestinationWeekday(rawCommand) : undefined;
    const cmdSameWeek =
      hasReschedulePayload && rawCommand && !cmdNextWeek && !hasNextWeekInCommand
        ? extractSameWeekDestinationWeekday(
            rawCommand,
            !newDate || (Boolean(matchDate) && newDate === matchDate)
          )
        : undefined;

    let relativeWeek: 'same' | 'next' | undefined =
      cmdNextWeek || rawRelativeWeek === 'next' || hasNextWeekInCommand
        ? 'next'
        : rawRelativeWeek === 'same' || rawArgs.sameWeek === true || cmdSameWeek?.explicitSameWeek
        ? 'same'
        : undefined;
    let sameWeek = relativeWeek === 'same';

    if (cmdNextWeek) {
      targetWeekday = cmdNextWeek.weekday;
      if (!targetWeekdayText) targetWeekdayText = cmdNextWeek.rawPhrase;
      relativeWeek = 'next';
      sameWeek = false;
    } else if (cmdSameWeek) {
      if (targetWeekday === undefined) targetWeekday = cmdSameWeek.weekday;
      if (!targetWeekdayText) targetWeekdayText = cmdSameWeek.rawPhrase;
      if (cmdSameWeek.explicitSameWeek || !newDate || newDate === matchDate) {
        sameWeek = true;
        relativeWeek = 'same';
      }
    }

    if (hasReschedulePayload && (rescheduleFlag || Boolean(newDate || targetWeekday !== undefined || relativeWeek))) {
      const sourceMatch = matchDate;
      let resolvedDestDate = newDate || (matchDate ? date : undefined);
      if (relativeWeek === 'next') {
        sameWeek = false;
        if (targetWeekday !== undefined) {
          const computedNext = resolveWeekdayInNextWeek(sourceMatch || todayIso, targetWeekday);
          if (computedNext) resolvedDestDate = computedNext;
        }
      } else if (
        !hasNextWeekInCommand &&
        targetWeekday !== undefined &&
        sourceMatch &&
        (!resolvedDestDate || resolvedDestDate === sourceMatch || sameWeek)
      ) {
        const computed = resolveWeekdayInSameWeek(sourceMatch, targetWeekday);
        if (computed) {
          resolvedDestDate = computed;
          sameWeek = true;
          relativeWeek = 'same';
        }
      }

      const normalizedReschedule: AiRescheduleSessionArgs = {
        ...(targetId ? { targetId } : {}),
        ...(courseName ? { courseName } : {}),
        ...(classCode ? { classCode } : {}),
        ...(sourceMatch ? { matchDate: sourceMatch } : {}),
        markOff: false,
        reschedule: true,
        ...(resolvedDestDate ? { newDate: resolvedDestDate } : {}),
        ...(targetWeekday !== undefined ? { targetWeekday } : {}),
        ...(targetWeekdayText ? { targetWeekdayText } : {}),
        ...(sameWeek ? { sameWeek: true } : relativeWeek === 'next' ? { sameWeek: false } : {}),
        ...(relativeWeek ? { relativeWeek } : {}),
        ...(sourceShift ? { sourceShift } : {}),
        ...(shift ? { shift } : {}),
        ...(startPeriod !== undefined ? { startPeriod } : {}),
        ...(endPeriod !== undefined ? { endPeriod } : {}),
        ...(newRoom || room ? { newRoom: newRoom || room } : {}),
        ...(note ? { note } : {}),
      };
      return { type: 'reschedule_session', args: normalizedReschedule };
    }

    if (!targetId && !courseName && !classCode && !matchDate && !date) return null;

    const normalized: AiUpdateSessionArgs = {
      ...(targetId ? { targetId } : {}),
      ...(courseName ? { courseName } : {}),
      ...(classCode ? { classCode } : {}),
      ...(matchDate ? { matchDate } : {}),
      ...(date ? { date } : {}),
      ...(shift ? { shift } : {}),
      ...(startPeriod !== undefined ? { startPeriod } : {}),
      ...(endPeriod !== undefined ? { endPeriod } : {}),
      ...(room ? { room } : {}),
      ...(note ? { note } : {}),
      ...(status ? { status } : {}),
    };
    return { type: 'update_session', args: normalized };
  }

  if (intent === 'delete_session') {
    const rawArgs =
      item.session && typeof item.session === 'object'
        ? (item.session as Record<string, unknown>)
        : item;
    const targetId = cleanStr(rawArgs.targetId ?? rawArgs.id);
    const courseName = cleanStr(rawArgs.courseName ?? rawArgs.subjectName ?? item.courseName);
    const classCode = cleanStr(rawArgs.classCode ?? rawArgs.className ?? item.classCode).toLocaleUpperCase('vi');
    const date = normalizeIsoDate(rawArgs.date ?? rawArgs.matchDate ?? item.date ?? item.matchDate);
    const startPeriod = clampInt(rawArgs.startPeriod ?? item.startPeriod, 1, 14);
    const room = cleanStr(rawArgs.room ?? item.room);
    if (!targetId && !courseName && !classCode && !date && !room) return null;

    const normalized: AiDeleteSessionArgs = {
      ...(targetId ? { targetId } : {}),
      ...(courseName ? { courseName } : {}),
      ...(classCode ? { classCode } : {}),
      ...(date ? { date } : {}),
      ...(startPeriod !== undefined ? { startPeriod } : {}),
      ...(room ? { room } : {}),
    };
    return { type: 'delete_session', args: normalized };
  }

  // Navigation / UI Action
  if (intent === 'navigate_tab' || intent === 'navigate' || intent === 'ui_action') {
    const rawArgs =
      item.navigation && typeof item.navigation === 'object'
        ? (item.navigation as Record<string, unknown>)
        : item;
    const settingsSection = normalizeSettingsSection(rawArgs.settingsSection);
    const schoolId = cleanStr(
      rawArgs.schoolId ?? rawArgs.targetSchoolId ?? item.schoolId ?? item.targetSchoolId
    );
    const schoolName = cleanStr(
      rawArgs.schoolName ?? rawArgs.targetSchoolName ?? item.schoolName ?? item.targetSchoolName
    );
    let filterType = normalizeStatsFilterType(rawArgs.filterType ?? item.filterType);
    const rawSchoolYear = cleanStr(rawArgs.schoolYear);
    const parsedSchoolYear = rawSchoolYear ? parseAcademicYearInput(rawSchoolYear) : null;
    const schoolYear =
      parsedSchoolYear ??
      (/^\d{4}-\d{4}$/.test(rawSchoolYear)
        ? rawSchoolYear
        : filterType === 'year'
        ? defaultAcademicYear
        : undefined);
    const rawMonth = cleanStr(rawArgs.month);
    const month = /^\d{4}-\d{2}$/.test(rawMonth) ? rawMonth : undefined;

    const rawSearchVal =
      rawArgs.searchQuery !== undefined
        ? rawArgs.searchQuery
        : item.searchQuery !== undefined
        ? item.searchQuery
        : undefined;
    const hasSearchQuery = rawSearchVal !== undefined && rawSearchVal !== null;
    const searchQuery = hasSearchQuery ? cleanStr(rawSearchVal) : undefined;

    const targetDate = normalizeIsoDate(
      rawArgs.targetDate ??
        rawArgs.date ??
        item.targetDate ??
        item.date
    );
    const rawSessionPart = cleanStr(
      rawArgs.sessionPart ?? rawArgs.shift ?? item.sessionPart ?? item.shift
    );
    const shift = normalizeShift(rawSessionPart);

    let tab = normalizeAppTab(rawArgs.tab ?? item.tab);
    if (!tab) {
      if (settingsSection) tab = 'settings';
      else if (filterType || schoolYear || month || schoolId || schoolName) tab = 'stats';
      else if (searchQuery !== undefined) tab = 'courses';
      else if (targetDate || shift) tab = 'schedule';
    }
    if (!tab) return null;

    if (tab === 'stats' && (schoolId || schoolName) && !filterType) {
      filterType = 'subject';
    } else if (tab === 'stats' && month && !filterType) {
      filterType = 'month';
    }

    const normalized: AiNavigateTabArgs = {
      tab,
      ...(targetDate ? { targetDate } : {}),
      ...(shift ? { shift } : {}),
      ...(rawSessionPart ? { sessionPart: rawSessionPart } : {}),
      ...(filterType ? { filterType } : {}),
      ...(schoolId ? { schoolId } : {}),
      ...(schoolName ? { schoolName } : {}),
      ...(schoolYear ? { schoolYear } : {}),
      ...(month ? { month } : {}),
      ...(settingsSection ? { settingsSection } : {}),
      ...(searchQuery !== undefined ? { searchQuery } : {}),
    };
    return { type: 'navigate_tab', args: normalized };
  }

  return null;
}

export function normalizeParsedActions(
  payload: Record<string, unknown>,
  todayIso: string,
  defaultAcademicYear?: string,
  rawCommand?: string
): AiParsedAction[] {
  const results: AiParsedAction[] = [];
  if (Array.isArray(payload.actions)) {
    for (const rawItem of payload.actions) {
      if (rawItem && typeof rawItem === 'object') {
        const parsed = normalizeSingleActionItem(
          rawItem as Record<string, unknown>,
          todayIso,
          defaultAcademicYear,
          rawCommand
        );
        if (parsed) results.push(parsed);
      }
    }
  }
  if (results.length === 0 && typeof payload.intent === 'string') {
    const single = normalizeSingleActionItem(
      payload,
      todayIso,
      defaultAcademicYear,
      rawCommand
    );
    if (single) results.push(single);
  }
  return results;
}

const ACTION_ITEM_SCHEMA = {
  type: 'OBJECT',
  properties: {
    intent: {
      type: 'STRING',
      enum: [
        'add_school',
        'update_school',
        'delete_school',
        'add_school_year',
        'update_school_year',
        'delete_school_year',
        'add_subject',
        'update_subject',
        'delete_subject',
        'add_class',
        'update_class',
        'delete_class',
        'add_session',
        'update_session',
        'mark_session_status',
        'update_session_status',
        'reschedule_session',
        'delete_session',
        'navigate_tab',
        'unknown',
      ],
      description: 'Loại thao tác cần thực hiện.',
    },
    school: {
      type: 'OBJECT',
      nullable: true,
      description: 'Dùng cho add_school / update_school / delete_school.',
      properties: {
        targetId: { type: 'STRING', nullable: true, description: 'ID trường cũ cần sửa/xóa (khớp từ ngữ cảnh).' },
        targetName: { type: 'STRING', nullable: true, description: 'Tên trường cũ cần sửa/xóa.' },
        name: { type: 'STRING', nullable: true, description: 'Tên trường mới hoặc tên trường cần thêm.' },
        shortName: { type: 'STRING', nullable: true, description: 'Tên viết tắt trường nếu có.' },
        address: { type: 'STRING', nullable: true, description: 'Địa chỉ cơ sở nếu có.' },
      },
    },
    schoolYear: {
      type: 'OBJECT',
      nullable: true,
      description:
        'Dùng cho add_school_year / update_school_year / delete_school_year (Quản lý năm học ở Tab 4). Khi người dùng nói "tạo năm học ...", "thêm năm học ...", "mở năm học mới ..." BẮT BUỘC dùng add_school_year (KHÔNG dùng navigate_tab).',
      properties: {
        targetYear: {
          type: 'STRING',
          nullable: true,
          description: 'Năm học cũ cần sửa (định dạng YYYY-YYYY, vd "2028-2029").',
        },
        year: {
          type: 'STRING',
          nullable: true,
          description:
            'Năm học chuẩn dạng "YYYY-YYYY", ví dụ "2029-2030". Phải chuẩn hóa các cách viết như "2029 2030", "2029/2030" hoặc "2029" thành "2029-2030".',
        },
      },
    },
    subject: {
      type: 'OBJECT',
      nullable: true,
      description:
        'Dùng cho add_subject / update_subject / delete_subject. Với add_subject BẮT BUỘC điền đủ 3 trường: name, code (viết hoa), totalPeriods. Với update_subject, TÁCH RIÊNG phần tìm môn cũ (targetId/subjectId/targetSubject/oldCode/targetName) và mã mới (newCode/code). TUYỆT ĐỐI KHÔNG dùng chung `code` để chứa mã cũ.',
      properties: {
        targetId: { type: 'STRING', nullable: true, description: 'ID môn học cũ cần sửa/xóa (khớp từ ngữ cảnh).' },
        subjectId: { type: 'STRING', nullable: true, description: 'Alias của targetId: ID môn học cần sửa.' },
        targetSubject: { type: 'STRING', nullable: true, description: 'Tên hoặc mã môn cũ dùng để tìm môn cần sửa (vd "TKMH" hoặc "Thiết kế minh họa Illustrator").' },
        oldCode: { type: 'STRING', nullable: true, description: 'Mã môn CŨ dùng để tìm môn cần đổi mã (vd "TKMH"). Không ghi mã mới vào đây.' },
        targetName: { type: 'STRING', nullable: true, description: 'Tên môn cũ cần sửa/xóa.' },
        subjectName: { type: 'STRING', nullable: true, description: 'Tên môn cũ dùng để tìm môn cần sửa.' },
        name: {
          type: 'STRING',
          nullable: true,
          description: 'Tên môn học MỚI (chỉ điền với add_subject hoặc khi đổi tên môn; KHÔNG điền mã môn vào trường này).',
        },
        newCode: {
          type: 'STRING',
          nullable: true,
          description: 'Với update_subject: Mã môn MỚI viết hoa dùng để ghi đè mã cũ (vd "TK26"). Tuyệt đối không ghi oldCode vào đây.',
        },
        code: {
          type: 'STRING',
          nullable: true,
          description:
            'Mã môn học MỚI viết hoa, ví dụ "LTW", "CSDL", "TK26". Bắt buộc với add_subject; với update_subject luôn điền mã MỚI (không chứa mã cũ).',
        },
        totalPeriods: {
          type: 'INTEGER',
          nullable: true,
          description:
            'Tổng số tiết của môn học, ví dụ 45, 60 (bắt buộc với add_subject, mặc định 45 nếu người dùng không nêu; với update_subject giữ nguyên số tiết cũ hoặc để null nếu không đổi).',
        },
        defaultPeriods: {
          type: 'INTEGER',
          nullable: true,
          description: 'Tổng số tiết mặc định (tương đương totalPeriods).',
        },
      },
    },
    course: {
      type: 'OBJECT',
      nullable: true,
      description: 'Dùng cho add_class / update_class / delete_class.',
      properties: {
        targetId: { type: 'STRING', nullable: true, description: 'ID lớp học cũ cần sửa/xóa (khớp từ ngữ cảnh).' },
        targetClassCode: { type: 'STRING', nullable: true, description: 'Mã lớp cũ (vd 25ĐH7B-LTW).' },
        targetClassName: { type: 'STRING', nullable: true, description: 'Tên lớp cũ (vd 25ĐH7B).' },
        subjectName: { type: 'STRING', nullable: true },
        subjectCode: { type: 'STRING', nullable: true },
        className: { type: 'STRING', nullable: true },
        schoolName: { type: 'STRING', nullable: true },
        scheduleType: { type: 'STRING', enum: ['fixed', 'visiting'], nullable: true },
        totalPeriods: { type: 'INTEGER', nullable: true },
        startDate: {
          type: 'STRING',
          nullable: true,
          description:
            'Ngày bắt đầu học (chuẩn "YYYY-MM-DD"). Nếu người dùng ghi dạng "DD/MM" không ghi năm (vd "từ ngày 15/2") mà ngày đó trong năm hiện tại đã qua so với hôm nay, BẮT BUỘC cộng sang năm sau (vd hôm nay 2026-12-18 + "15/2" -> "2027-02-15").',
        },
        dayOfWeek: {
          type: 'INTEGER',
          nullable: true,
          description:
            'Thứ học trong tuần nếu chỉ học 1 buổi/tuần (1=Thứ 2, 2=Thứ 3, 3=Thứ 4, 4=Thứ 5, 5=Thứ 6, 6=Thứ 7, 0=Chủ nhật; t2=1, t3=2, t4=3, t5=4, t6=5, t7=6, cn=0).',
        },
        weekdays: {
          type: 'ARRAY',
          nullable: true,
          items: { type: 'INTEGER' },
          description:
            'Mảng TẤT CẢ các thứ học trong tuần nếu có 2–3 buổi/tuần (1=Thứ 2, 2=Thứ 3, 3=Thứ 4, 4=Thứ 5, 5=Thứ 6, 6=Thứ 7, 0=Chủ nhật). VD: "sáng t4 t6" -> weekdays: [3, 5]. Tuyệt đối không bỏ sót thứ nào!',
        },
        schedules: {
          type: 'ARRAY',
          nullable: true,
          description:
            'Danh sách chi tiết từng buổi học cố định hàng tuần (dùng khi có nhiều buổi/tuần như "sáng t4 t6" hoặc mỗi buổi có ca/tiết/phòng khác nhau).',
          items: {
            type: 'OBJECT',
            properties: {
              dayOfWeek: {
                type: 'INTEGER',
                description:
                  '1=Thứ 2, 2=Thứ 3, 3=Thứ 4, 4=Thứ 5, 5=Thứ 6, 6=Thứ 7, 0=Chủ nhật (t4=3, t6=5, cn=0).',
              },
              shift: { type: 'STRING', enum: ['morning', 'afternoon', 'evening'], nullable: true },
              startPeriod: { type: 'INTEGER', nullable: true },
              endPeriod: { type: 'INTEGER', nullable: true },
              room: { type: 'STRING', nullable: true },
            },
            required: ['dayOfWeek'],
          },
        },
        shift: { type: 'STRING', enum: ['morning', 'afternoon', 'evening'], nullable: true },
        startPeriod: { type: 'INTEGER', nullable: true },
        endPeriod: { type: 'INTEGER', nullable: true },
        room: { type: 'STRING', nullable: true },
      },
    },
    session: {
      type: 'OBJECT',
      nullable: true,
      description:
        'Dùng cho mark_session_status / add_session / update_session / reschedule_session / delete_session.',
      properties: {
        targetId: { type: 'STRING', nullable: true, description: 'ID buổi dạy cần sửa/cập nhật trạng thái/nghỉ/dời/xóa (khớp từ ngữ cảnh).' },
        courseName: { type: 'STRING', nullable: true },
        classCode: { type: 'STRING', nullable: true },
        schoolName: { type: 'STRING', nullable: true },
        matchDate: { type: 'STRING', nullable: true, description: 'Ngày của buổi dạy gốc cần tìm để sửa/nghỉ/dời (YYYY-MM-DD).' },
        date: { type: 'STRING', nullable: true, description: 'Ngày buổi dạy cần cập nhật trạng thái (mark_session_status), ngày dạy mới (update/add) hoặc ngày buổi cần xóa (YYYY-MM-DD).' },
        newDate: {
          type: 'STRING',
          nullable: true,
          description:
            'Ngày dời/bù mới cho reschedule_session (YYYY-MM-DD). Nếu đổi sang "thứ X của tuần đó" / "cùng tuần", BẮT BUỘC tính ngày trong tuần Thứ 2..Chủ nhật chứa matchDate (kể cả vắt qua tháng/năm, KHÔNG được để trùng matchDate) và truyền thêm targetWeekday. Để null nếu nghỉ và tự động dời sang buổi kế tiếp.',
        },
        targetWeekday: {
          type: 'INTEGER',
          nullable: true,
          description:
            'Thứ đích khi người dùng nói dời sang một thứ tương đối ("sang thứ X của tuần đó" hoặc "sang thứ X tuần sau"): 1=Thứ 2, 2=Thứ 3, 3=Thứ 4, 4=Thứ 5, 5=Thứ 6, 6=Thứ 7, 0=Chủ nhật.',
        },
        targetWeekdayText: {
          type: 'STRING',
          nullable: true,
          description: 'Cụm thứ đích gốc người dùng nói (vd "thứ 3", "thứ 3 tuần sau", "chủ nhật").',
        },
        sameWeek: {
          type: 'BOOLEAN',
          nullable: true,
          description:
            'CHỈ đặt true nếu dời sang một thứ khác trong CÙNG TUẦN chứa matchDate ("tuần đó" / "cùng tuần"). ĐẶT false nếu người dùng nói "tuần sau" hoặc "tuần tới".',
        },
        relativeWeek: {
          type: 'STRING',
          enum: ['same', 'next'],
          nullable: true,
          description:
            '"same" nếu dời trong cùng tuần ("tuần đó" / "cùng tuần"); "next" nếu dời sang tuần sau ("tuần sau" / "tuần tới").',
        },
        markOff: { type: 'BOOLEAN', nullable: true, description: 'Với reschedule_session: true nếu đánh dấu nghỉ buổi cũ (off) và tạo buổi bù; false nếu chỉ dời thẳng buổi đó sang ngày/phòng mới.' },
        reschedule: { type: 'BOOLEAN', nullable: true, description: 'true nếu thực hiện dời lịch/bù buổi.' },
        scheduleType: { type: 'STRING', enum: ['fixed', 'visiting'], nullable: true },
        shift: { type: 'STRING', enum: ['morning', 'afternoon', 'evening'], nullable: true },
        startPeriod: { type: 'INTEGER', nullable: true },
        endPeriod: { type: 'INTEGER', nullable: true },
        newRoom: { type: 'STRING', nullable: true, description: 'Phòng học mới khi dời lịch/dạy bù (vd "B102").' },
        room: { type: 'STRING', nullable: true, description: 'Phòng học (dùng khi thêm/sửa hoặc khớp phòng của buổi dạy).' },
        note: { type: 'STRING', nullable: true },
        status: {
          type: 'STRING',
          enum: ['taught', 'untaught', 'off', 'scheduled', 'completed'],
          nullable: true,
          description: 'Với mark_session_status dùng "taught" (đã dạy), "untaught" (chưa dạy), "off" (nghỉ dạy).',
        },
      },
    },
    navigation: {
      type: 'OBJECT',
      nullable: true,
      description:
        'Dùng cho navigate_tab (chuyển tab, tìm/lọc ở Tab 2, xem/lọc thống kê ở Tab 3 hoặc mở mục cài đặt). KHÔNG dùng cho lệnh "tạo năm học" / "thêm năm học" / "mở năm học mới".',
      properties: {
        tab: { type: 'STRING', enum: ['schedule', 'courses', 'stats', 'settings'] },
        targetDate: {
          type: 'STRING',
          nullable: true,
          description:
            'Ngày cụ thể muốn xem/tìm/mở lịch dạy ở Tab 1 ("schedule"), chuẩn định dạng "YYYY-MM-DD". Dựa vào ngày hôm nay trong hệ thống để tự tính đúng ngày tương đối ("hôm nay", "ngày mai", "thứ 4 tuần sau"...).',
        },
        shift: {
          type: 'STRING',
          enum: ['morning', 'afternoon', 'evening'],
          nullable: true,
          description:
            'Buổi trong ngày nếu người dùng hỏi lịch theo buổi: "morning" (sáng/tiết 1-5), "afternoon" (chiều/tiết 6-10), "evening" (tối/tiết 11+). Để null nếu hỏi cả ngày.',
        },
        sessionPart: {
          type: 'STRING',
          nullable: true,
          description: 'Tên buổi người dùng hỏi nếu có ("sáng", "chiều", "tối").',
        },
        searchQuery: {
          type: 'STRING',
          nullable: true,
          description:
            'Từ khóa tìm kiếm/lọc cho Tab 2 (courses), vd "Lập trình", "CSDL". Nếu người dùng nói "bỏ lọc" hoặc "hiện tất cả", trả về chuỗi rỗng "".',
        },
        filterType: { type: 'STRING', enum: ['school', 'year', 'month', 'subject'], nullable: true },
        schoolId: { type: 'STRING', nullable: true, description: 'ID trường dạy khớp từ ngữ cảnh khi người dùng yêu cầu thống kê các lớp/giờ của một trường cụ thể.' },
        schoolName: { type: 'STRING', nullable: true, description: 'Tên trường dạy khi người dùng yêu cầu thống kê các lớp/giờ của trường đó (vd "Cao đẳng Đà Nẵng").' },
        schoolYear: { type: 'STRING', nullable: true, description: 'Năm học dạng YYYY-YYYY để lọc ở Tab 3 Thống kê, vd 2026-2027.' },
        month: { type: 'STRING', nullable: true, description: 'Tháng dạng YYYY-MM.' },
        settingsSection: {
          type: 'STRING',
          enum: [
            'manage_subjects',
            'manage_schools',
            'export_json',
            'import_json',
            'api_key',
            'security_pin',
            'delete_all_data',
          ],
          nullable: true,
        },
      },
      required: ['tab'],
    },
  },
  required: ['intent'],
};

const GEMINI_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    actions: {
      type: 'ARRAY',
      description: 'Danh sách các thao tác bóc tách được theo thứ tự thực hiện.',
      items: ACTION_ITEM_SCHEMA,
    },
    message: {
      type: 'STRING',
      description: 'Thông báo ngắn gọn bằng tiếng Việt mô tả kết quả hoặc yêu cầu làm rõ nếu unknown.',
    },
  },
  required: ['actions'],
};

export function buildGeminiCommandSystemInstruction(
  context: Partial<AiCommandRequestContext>
): { systemInstruction: string; todayIso: string } {
  const todayIso = normalizeIsoDate(context.today) || new Date().toISOString().slice(0, 10);
  const currentAcademicYear = cleanStr(context.currentAcademicYear);
  const academicYears = Array.isArray(context.academicYears) ? context.academicYears.slice(0, 20) : [];
  const schools = Array.isArray(context.schools) ? context.schools.slice(0, 25) : [];
  const subjects = Array.isArray(context.subjects) ? context.subjects.slice(0, 60) : [];
  const courses = Array.isArray(context.courses) ? context.courses.slice(0, 60) : [];
  const sessions = Array.isArray(context.sessions) ? context.sessions.slice(0, 60) : [];

  const weekdayVi = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'][
    new Date(`${todayIso}T12:00:00Z`).getUTCDay()
  ];
  const tomorrowIso = addIsoDaysUtc(todayIso, 1);
  const thisMondayIso = getMondayIsoUtc(todayIso);
  const nextMondayIso = addIsoDaysUtc(thisMondayIso, 7);

  const systemInstruction = [
    'Bạn là Trợ lý AI thông minh của ứng dụng quản lý lịch giảng dạy LGD HUNG.',
    `Hôm nay là ${weekdayVi}, ngày ${todayIso}${currentAcademicYear ? ` (Năm học hiện hành: ${currentAcademicYear})` : ''}. (Ngày mai: ${tomorrowIso}; Thứ 2 tuần này: ${thisMondayIso}; Thứ 2 tuần sau: ${nextMondayIso}).`,
    'Nhiệm vụ: Phân tích câu lệnh tiếng Việt của giảng viên và TRẢ VỀ DUY NHẤT JSON object theo schema gồm mảng `actions` và `message`.',
    'Nếu người dùng gộp nhiều yêu cầu trong 1 câu (vd "chuyển sang tab thống kê và lọc năm học 2026-2027" hoặc "thêm môn X và mở lớp Y"), hãy trả về nhiều phần tử trong `actions` (hoặc gộp lọc vào cùng action `navigate_tab`).',
    '',
    '### 1. Nhóm CRUD dữ liệu (khớp `targetId` từ danh sách ngữ cảnh bên dưới khi sửa/xóa!):',
    '- **Năm học (Tab 4 Quản lý năm học)**: `add_school_year` (`schoolYear.year`), `update_school_year` (`schoolYear.targetYear`, `schoolYear.year`), `delete_school_year` (`schoolYear.year`). QUY TẮC BẮT BUỘC: Khi người dùng dùng động từ tạo/thêm như `"tạo năm học 2029 2030"`, `"thêm năm học 2029-2030"`, `"mở năm học mới 2029/2030"`, BẮT BUỘC trả về `intent: "add_school_year"` với `schoolYear: { year: "2029-2030" }` (chuẩn hóa dấu cách hoặc `/` về `"YYYY-YYYY"`). TUYỆT ĐỐI KHÔNG trả về `navigate_tab` sang Tab 3 Thống kê.',
    '- **Trường dạy**: `add_school` (name, shortName?, address?), `update_school` (targetId/targetName, name?, shortName?, address?), `delete_school` (targetId/targetName). Không yêu cầu môn học/lớp học khi thêm/sửa/xóa trường.',
    '- **Môn học**: `add_subject` (BẮT BUỘC điền đủ 3 trường trong `subject`: `name` [tên môn học], `code` [mã môn học viết hoa, ví dụ "LTW", "CSDL" — nếu người dùng nói rõ mã như "mã LTW" phải giữ đúng `"LTW"`, nếu người dùng không nêu mã thì tự gợi ý mã viết tắt in hoa từ tên môn], và `totalPeriods` [số tiết, mặc định 45 nếu không nêu]), `update_subject`: TÁCH BIỆT HOÀN TOÀN 2 nhóm trường: (1) Nhóm tìm môn cũ (`targetId` / `subjectId` khớp từ danh sách ngữ cảnh, `targetSubject` / `targetName` / `subjectName` là tên môn cũ, `oldCode` là mã môn cũ nếu có), (2) Nhóm giá trị mới (`newCode` và `code` chứa MÃ MỚI viết hoa, `name` chỉ điền nếu người dùng thực sự muốn ĐỔI TÊN môn, `totalPeriods` chỉ điền nếu đổi số tiết — TUYỆT ĐỐI KHÔNG dùng chung `code` để vừa chứa mã cũ vừa chứa mã mới, KHÔNG ghi `oldCode` vào `code`/`newCode`, KHÔNG ghi mã mới vào `name`). VÍ DỤ: `"đổi mã môn TKMH thành TK26"` → `subject: { targetId: "...", oldCode: "TKMH", newCode: "TK26", code: "TK26" }`; `"đổi mã môn thiết kế minh họa Illustrator thành TK26"` → `subject: { targetId: "...", targetSubject: "Thiết kế minh họa Illustrator", subjectName: "Thiết kế minh họa Illustrator", newCode: "TK26", code: "TK26" }`; `"thêm mã môn TKMH cho môn thiết kế illustrator"` → `subject: { targetId: "...", targetSubject: "thiết kế illustrator", newCode: "TKMH", code: "TKMH" }`, `delete_subject` (targetId/targetName).',
    '- **Lớp học**: `add_class` (subjectName, subjectCode?, className, schoolName?, scheduleType?, totalPeriods?, startDate?, dayOfWeek?, weekdays?, schedules?, shift?, startPeriod?, endPeriod?, room? — QUY TẮC BẮT BUỘC: (1) Nếu câu lệnh có nhiều thứ học trong tuần hoặc dùng viết tắt `"t2"`, `"t3"`, `"t4"`, `"t5"`, `"t6"`, `"t7"`, `"cn"` (ví dụ `"vào sáng t4 t6"`, `"t2, t4, t6"`, `"thứ 3 và thứ 5"`), BẮT BUỘC bóc tách ĐẦY ĐỦ tất cả các thứ vào `weekdays` và `schedules` với quy ước `1=Thứ 2(t2), 2=Thứ 3(t3), 3=Thứ 4(t4), 4=Thứ 5(t5), 5=Thứ 6(t6), 6=Thứ 7(t7), 0=Chủ nhật(cn)`, tuyệt đối không bỏ sót khi có 2–3 thứ! VD `"tạo lớp 26ĐH học môn xử lý âm thanh học vào sáng t4 t6 từ ngày 15/2"` -> `weekdays: [3, 5]`, `schedules: [{ dayOfWeek: 3, shift: "morning" }, { dayOfWeek: 5, shift: "morning" }]`, `shift: "morning"`; (2) Nếu `startDate` người dùng chỉ ghi `"DD/MM"` không có năm như `"từ ngày 15/2"` mà ngày đó trong năm hiện tại đã qua so với ngày hôm nay, BẮT BUỘC cộng sang năm sau, VD hôm nay `' + todayIso + '` + `"15/2"` -> `startDate: "' + (Number(todayIso.slice(0, 4)) + 1) + '-02-15"`, tuyệt đối không trả về ngày hôm nay), `update_class` (targetId/targetClassCode/targetClassName và các trường cần sửa như room, className, totalPeriods, schedule...), `delete_class` (targetId/targetClassCode/targetClassName).',
    '- **Cập nhật trạng thái buổi dạy (`mark_session_status`)**: QUY TẮC BẮT BUỘC: Khi câu lệnh chứa các từ khóa `"đánh dấu ... đã dạy"`, `"chuyển ... sang đã dạy"`, `"báo đã dạy"`, `"đã hoàn thành"`, `"chưa dạy"` (và KHÔNG có từ `"dời"`, `"đổi sang ngày"`, `"chuyển sang ngày"`, `"dạy bù"`), BẮT BUỘC phân loại là `intent: "mark_session_status"`, TUYỆT ĐỐI KHÔNG gọi `reschedule_session`. Trả về `session: { targetId?, courseName?, classCode?, date: "YYYY-MM-DD", shift: "morning"|"afternoon"|"evening", status: "taught"|"untaught" }`. Ví dụ với hôm nay `' +
      todayIso +
      '` (Thứ 6 `2026-12-18`): `"đánh dấu lịch sáng thứ 5 tuần này là đã dạy"` → `intent: "mark_session_status"`, `session: { date: "2026-12-17", shift: "morning", status: "taught" }` (tìm đúng buổi Thứ 5 Ca Sáng tiết 1–5, KHÔNG dời lịch buổi Thứ 6 sang Thứ 5). Riêng `"nghỉ không dạy bù"` / `"hủy luôn buổi này"` (khi người dùng từ chối dạy bù rõ ràng) mới đặt `mark_session_status` với `status: "off"` (`reschedule: false`).',
    '- **Buổi dạy (Thêm / Nghỉ dạy & Dời lịch / Sửa / Xóa)**: `add_session` (courseName, classCode?, date, startPeriod?, endPeriod?, shift?, room?, note?, status?), `reschedule_session`: MẶC ĐỊNH KHI NGƯỜI DÙNG NÓI `"cho nghỉ..."`, `"báo nghỉ..."`, `"nghỉ dạy..."` (dù KHÔNG nhắc chữ `"dời lịch"`, ví dụ `"cho nghỉ buổi chiều thứ 7"`, `"báo nghỉ lớp T12-GDMN ngày 19/12"`, `"cho nghỉ buổi sáng thứ 5 tuần này"`), BẮT BUỘC trả `intent: "reschedule_session"` với `markOff: true`, `reschedule: true` (`newDate: null` để hệ thống tự động xếp buổi dạy bù kế tiếp khớp thứ/ca/phòng của lớp, chỉ đặt `reschedule = false` / `mark_session_status` `status: "off"` khi người dùng nói rõ `"nghỉ không dạy bù"` hoặc `"hủy luôn buổi này"`). Ví dụ 1 `"cho nghỉ buổi sáng thứ 5 tuần này"` hoặc `"đánh dấu nghỉ buổi dạy ngày 21/12/2026 môn Lập trình web và dời lịch"` → `intent: "reschedule_session"`, `session: { targetId?, courseName?, classCode?, matchDate: "...", markOff: true, reschedule: true }`; ví dụ 2 `"dời buổi dạy ngày 21/12/2026 sang ngày 24/12/2026 phòng B102"` → trả `intent: "reschedule_session"`, `session: { targetId?, matchDate: "2026-12-21", newDate: "2026-12-24", newRoom: "B102", markOff: false, reschedule: true }`. QUY TẮC TÁCH 2 VẾ NGUỒN / ĐÍCH: (1) Vế nguồn (trước `"sang"` / `"qua"` / `"đến"`) xác định `matchDate` theo ngày hôm nay (`"thứ 7"` / `"thứ 7 tuần này"` → Thứ 7 tuần hiện tại; `"thứ 7 tuần sau"` / `"thứ 7 tuần tới"` → Thứ 2 tuần sau + 5). (2) Vế đích (sau `"sang"` / `"qua"` / `"đến"`) luôn tính `newDate` theo **tuần chứa `matchDate`**: (a) Nếu vế đích có `"tuần đó"` / `"cùng tuần"` / `"tuần này"`: lấy Thứ 2 đầu tuần chứa `matchDate` + offset thứ (`1=Thứ 2..6=Thứ 7, 0=Chủ nhật`) + `sameWeek: true`, `relativeWeek: "same"` (vd `"đổi lịch dạy chiều thứ 7 ngày 2/1/2027 sang thứ 3 của tuần đó"` -> `matchDate: "2027-01-02"`, `newDate: "2026-12-29"`, `targetWeekday: 2`, `sameWeek: true`). (b) Nếu vế đích có `"tuần kế tiếp"` / `"tuần sau"` / `"tuần tới"`: TUYỆT ĐỐI KHÔNG đặt `sameWeek: true`! BẮT BUỘC lấy Thứ 2 đầu tuần chứa `matchDate` + 7 ngày + offset thứ + `relativeWeek: "next"`, `sameWeek: false`, `targetWeekday`. Ví dụ hôm nay `2026-12-18`: `"Dời lịch chiều thứ 7 sang thứ 3 tuần sau"` -> `matchDate: "2026-12-19"`, `newDate: "2026-12-22"`; `"đổi lịch chiều thứ 7 tuần sau sang thứ 3 tuần kế tiếp"` -> vế nguồn Thứ 7 tuần sau là `matchDate: "2026-12-26"` (tuần `2026-12-21..2026-12-27`), vế đích Thứ 3 tuần kế tiếp là `2026-12-28` + 1 = `newDate: "2026-12-29"`, `targetWeekday: 2`, `relativeWeek: "next"`, `sameWeek: false`. `update_session` (chỉ sửa phòng, giờ/tiết hoặc ghi chú đơn lẻ khi KHÔNG dời lịch), `delete_session` (targetId/classCode/courseName/date/startPeriod/room — ví dụ "xóa buổi dạy bù ngày mai phòng B102" truyền date ngày mai + room: "B102").',
    '- Hệ thống tiết chuẩn: Sáng = tiết 1-5 (`morning`), Chiều = tiết 6-10 (`afternoon`), Tối = tiết 11-14 (`evening`). Thứ trong tuần: 1=Thứ 2..6=Thứ 7, 0=Chủ nhật.',
    '',
    '### 2. Nhóm Điều hướng & Thao tác giao diện (`navigate_tab`):',
    '- `tab`: `"schedule"` (Tab 1 Lịch dạy), `"courses"` (Tab 2 Lớp & Môn), `"stats"` (Tab 3 Thống kê), `"settings"` (Tab 4 Cài đặt).',
    `- Với Tab 1 (\`schedule\`): Khi người dùng hỏi, tìm hoặc yêu cầu mở/xem lịch dạy của một ngày cụ thể hoặc một buổi trong ngày (vd "tìm lịch dạy buổi sáng ngày 25/12/2026", "chiều mai có dạy không", "mở lịch dạy ngày 25/12/2026", "xem lịch dạy thứ 4 tuần sau", "lịch dạy hôm nay"), BẮT BUỘC trả về \`navigate_tab\` với \`tab: "schedule"\`, \`targetDate\` chuẩn "YYYY-MM-DD" (dựa vào ngày hôm nay ${todayIso} và mốc Thứ 2 tuần sau ${nextMondayIso}, trong đó tuần tính từ Thứ 2 đến Chủ nhật; ví dụ Thứ 4 tuần sau là ${addIsoDaysUtc(nextMondayIso, 2)}), và \`shift\` ("morning" nếu hỏi buổi sáng, "afternoon" nếu buổi chiều, "evening" nếu buổi tối, hoặc null nếu hỏi cả ngày). TUYỆT ĐỐI KHÔNG tự trả lời "không có lịch" hay \`unknown\` dựa trên danh sách rút gọn \`Buổi dạy gần đây\`, vì ứng dụng sẽ tự tra cứu trên TOÀN BỘ lịch dạy thực tế và phản hồi chi tiết trong chat.`,
    '- Với Tab 2 (`courses`): khi người dùng ra lệnh tìm/lọc môn học, lớp học hoặc trường học (vd: "tìm những môn học có tên Lập trình", "lọc môn Cơ sở dữ liệu", "tìm lớp 25ĐH7B"), BẮT BUỘC trả về `tab: "courses"` và `searchQuery` chứa đúng từ khóa cần tìm (vd `"Lập trình"`, `"Cơ sở dữ liệu"`, `"25ĐH7B"`). Nếu người dùng nói "bỏ lọc", "xóa tìm kiếm" hoặc "hiện tất cả", trả về `tab: "courses"` và `searchQuery: ""` (chuỗi rỗng).',
    '- Với Tab 3 (`stats`): CHỈ dùng khi người dùng muốn XEM/LỌC thống kê, ví dụ `"thống kê năm học 2029-2030"`, `"xem thống kê theo năm học"` → `navigate_tab` với `tab: "stats"`, `filterType: "year"`, `schoolYear: "2029-2030"`. Khi người dùng hỏi tổng số tiết đã dạy theo tháng (vd `"tổng số tiết đã dạy trong tháng 12/2026"`, `"tháng 12/2026 dạy bao nhiêu tiết"`) → trả về `navigate_tab` với `tab: "stats"`, `filterType: "month"`, `month: "2026-12"`. Khi người dùng hỏi/yêu cầu thống kê các lớp đã dạy của một trường cụ thể (vd `"thống kê các lớp đã dạy của trường Cao đẳng Đà Nẵng"`, `"xem các lớp của trường Bách Khoa"`), BẮT BUỘC trả về `navigate_tab` với `tab: "stats"`, `filterType: "subject"`, kèm `schoolId` (khớp từ danh sách Trường trong ngữ cảnh) và `schoolName` (tên trường). Các giá trị `filterType`: `"year"` (Theo Năm học), `"month"` (Theo Tháng), `"subject"` (Theo Môn học/Lớp), `"school"` (Theo Trường); kèm `schoolYear` ("YYYY-YYYY") hoặc `month` ("YYYY-MM"). Lưu ý phân biệt: `"tạo năm học 2029 2030"` / `"thêm năm học 2029-2030"` → `add_school_year`, KHÔNG phải `navigate_tab`.',
    '- Với Tab 4 (`settings`): hỗ trợ `settingsSection`: `"manage_subjects"` (mở modal Quản lý môn học), `"manage_schools"` (mục Trường dạy), `"export_json"` (Xuất JSON), `"import_json"` (Nhập JSON), `"api_key"` (cấu hình Gemini API Key), `"security_pin"` (bảo mật PIN), `"delete_all_data"` (mở modal Xóa hết dữ liệu có xác nhận bảo mật — dùng khi người dùng muốn xóa toàn bộ/reset hết dữ liệu app, KHÔNG dùng cho xóa 1 môn/lớp/trường đơn lẻ).',
    '- Nếu câu lệnh quá mơ hồ/thiếu thông tin bắt buộc tương ứng, trả `actions: [{ intent: "unknown" }]` và `message` tiếng Việt hướng dẫn ngắn gọn.',
    '',
    '### Ngữ cảnh dữ liệu hiện có trên máy:',
    academicYears.length > 0
      ? `- Năm học (${academicYears.length}): ${academicYears.join(', ')}`
      : '- Năm học: (chưa có)',
    schools.length > 0
      ? `- Trường (${schools.length}): ${schools.map((sc) => `[id:${sc.id}] ${sc.name}`).join('; ')}`
      : '- Trường: (chưa có)',
    subjects.length > 0
      ? `- Môn học (${subjects.length}): ${subjects
          .map((s) => `[id:${s.id}] ${s.name}${s.code ? ` (${s.code})` : ''} - ${s.defaultPeriods}t`)
          .join('; ')}`
      : '- Môn học: (chưa có)',
    courses.length > 0
      ? `- Lớp học (${courses.length}): ${courses
          .map((c) => `[id:${c.id}] ${c.classCode} | ${c.name}`)
          .join('; ')}`
      : '- Lớp học: (chưa có)',
    sessions.length > 0
      ? `- Buổi dạy gần đây (${sessions.length}): ${sessions
          .map(
            (se) =>
              `[id:${se.id}] ${se.date} T${se.startPeriod}-${se.endPeriod} ${se.classCode} (${se.courseName})${se.room ? ` P.${se.room}` : ''} [${se.status}]`
          )
          .join('; ')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  return { systemInstruction, todayIso };
}

export function describeSingleActionPreview(action: AiParsedAction): string {
  switch (action.type) {
    case 'add_school':
      return `Thêm trường "${action.args.name}"`;
    case 'update_school':
      return `Cập nhật trường "${action.args.targetName || action.args.name || ''}"`;
    case 'delete_school':
      return `Xóa trường "${action.args.targetName}"`;
    case 'add_school_year':
      return `Thêm năm học ${action.args.year}`;
    case 'update_school_year':
      return `Cập nhật năm học ${action.args.targetYear ? `${action.args.targetYear} → ` : ''}${action.args.year}`;
    case 'delete_school_year':
      return `Xóa năm học ${action.args.year}`;
    case 'add_subject':
      return `Thêm môn "${action.args.name}"${action.args.code ? ` [${action.args.code}]` : ''} (${action.args.totalPeriods ?? action.args.defaultPeriods} tiết)`;
    case 'update_subject': {
      const nextCode = action.args.newCode || action.args.code;
      const codeDiff = nextCode
        ? action.args.oldCode && action.args.oldCode !== nextCode
          ? ` [Mã môn: ${action.args.oldCode} → ${nextCode}]`
          : ` [${nextCode}]`
        : '';
      return `Cập nhật môn "${action.args.targetName || action.args.subjectName || action.args.targetSubject || action.args.oldCode || action.args.name || ''}"${codeDiff}`;
    }
    case 'delete_subject':
      return `Xóa môn "${action.args.targetName}"`;
    case 'add_class':
      return `Thêm lớp "${action.args.className}" (${action.args.subjectName})`;
    case 'update_class':
      return `Cập nhật lớp "${action.args.targetClassCode || action.args.targetClassName || action.args.className || ''}"`;
    case 'delete_class':
      return `Xóa lớp "${action.args.targetClassCode || action.args.targetClassName || ''}"`;
    case 'add_session':
      return `Thêm buổi dạy "${action.args.courseName}" (${action.args.date.split('-').reverse().join('/')})`;
    case 'update_session':
      return `Cập nhật buổi dạy ${action.args.classCode || action.args.courseName || ''}`;
    case 'mark_session_status': {
      const statusVi =
        action.args.status === 'taught'
          ? 'Đã dạy'
          : action.args.status === 'off'
          ? 'Nghỉ dạy'
          : 'Chưa dạy';
      const shiftVi =
        action.args.shift === 'morning'
          ? 'sáng '
          : action.args.shift === 'afternoon'
          ? 'chiều '
          : action.args.shift === 'evening'
          ? 'tối '
          : '';
      const dateVi = action.args.date ? action.args.date.split('-').reverse().join('/') : '';
      const targetDesc =
        action.args.classCode ||
        action.args.courseName ||
        `${shiftVi}${dateVi}`.trim();
      return `Cập nhật trạng thái ${targetDesc ? `${targetDesc} ` : ''}→ ${statusVi}`.trim();
    }
    case 'reschedule_session': {
      const label =
        action.args.classCode ||
        action.args.courseName ||
        (action.args.matchDate ? action.args.matchDate.split('-').reverse().join('/') : '');
      return action.args.markOff
        ? `Nghỉ dạy & dời lịch ${label}`.trim()
        : `Dời lịch buổi dạy ${label}`.trim();
    }
    case 'delete_session':
      return `Xóa buổi dạy ${[
        action.args.classCode || action.args.courseName || '',
        action.args.room ? `P.${action.args.room}` : '',
      ]
        .filter(Boolean)
        .join(' · ')}`.trim();
    case 'navigate_tab':
      if (action.args.tab === 'schedule' && action.args.targetDate) {
        const dmy = action.args.targetDate.split('-').reverse().join('/');
        const shiftVi =
          action.args.shift === 'morning'
            ? 'buổi sáng '
            : action.args.shift === 'afternoon'
            ? 'buổi chiều '
            : action.args.shift === 'evening'
            ? 'buổi tối '
            : '';
        return `Mở lịch dạy ${shiftVi}ngày ${dmy}`;
      }
      if (action.args.tab === 'stats' && (action.args.schoolName || action.args.schoolId)) {
        return `Thống kê các lớp của trường "${action.args.schoolName || action.args.schoolId}"`;
      }
      if (action.args.tab === 'stats' && action.args.month) {
        const [y, m] = action.args.month.split('-');
        return `Thống kê số tiết tháng ${m}/${y}`;
      }
      return action.args.searchQuery !== undefined
        ? action.args.searchQuery.trim()
          ? `Chuyển Tab 2 và lọc "${action.args.searchQuery.trim()}"`
          : 'Chuyển Tab 2 và bỏ lọc'
        : `Chuyển giao diện (${action.args.tab})`;
  }
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
  }
  return new Promise((resolve, reject) => {
    const timerId = globalThis.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      globalThis.clearTimeout(timerId);
      reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

type SingleAttemptOutcome =
  | {
      kind: 'ok';
      statusCode: number;
      payload: AiCommandResponse;
    }
  | {
      kind: 'fatal';
      statusCode: number;
      payload: AiCommandResponse;
    }
  | {
      kind: 'not_found';
      statusCode: number;
      payload: AiCommandResponse;
    }
  | {
      kind: 'retryable';
      statusCode: number;
      payload: AiCommandResponse;
    };

async function callSingleGeminiModel(options: {
  model: string;
  apiKey: string;
  systemInstruction: string;
  command: string;
  todayIso: string;
  currentAcademicYear?: string;
  attemptTimeoutMs: number;
  overallSignal: AbortSignal;
}): Promise<SingleAttemptOutcome> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    options.model
  )}:generateContent?key=${encodeURIComponent(options.apiKey)}`;

  const attemptController = new AbortController();
  let attemptTimedOut = false;

  const onOverallAbort = () => attemptController.abort();
  if (options.overallSignal.aborted) {
    attemptController.abort();
  } else {
    options.overallSignal.addEventListener('abort', onOverallAbort, { once: true });
  }

  const attemptTimerId = globalThis.setTimeout(() => {
    attemptTimedOut = true;
    attemptController.abort();
  }, Math.max(1000, options.attemptTimeoutMs));

  const generationConfig: Record<string, unknown> = {
    responseMimeType: 'application/json',
    responseSchema: GEMINI_RESPONSE_SCHEMA,
  };
  if (!options.model.startsWith('gemini-4-')) {
    generationConfig.temperature = 0.1;
  }

  try {
    const geminiRes = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      signal: attemptController.signal,
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: options.systemInstruction }],
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: options.command }],
          },
        ],
        generationConfig,
      }),
    });

    const rawBodyText = await geminiRes.text();
    let resJson: GeminiGenerateContentResponse = {};
    try {
      resJson = rawBodyText ? (JSON.parse(rawBodyText) as GeminiGenerateContentResponse) : {};
    } catch {
      const payload: AiCommandResponse = {
        ok: false,
        errorCode: 'INVALID_UPSTREAM_RESPONSE',
        error: `Gemini trả về dữ liệu không hợp lệ (HTTP ${geminiRes.status}, model ${options.model}).`,
      };
      return {
        kind: geminiRes.status === 503 || geminiRes.status === 429 ? 'retryable' : 'fatal',
        statusCode: geminiRes.ok ? 502 : geminiRes.status,
        payload,
      };
    }

    if (!geminiRes.ok) {
      const apiMsg = resJson.error?.message?.trim() || `HTTP ${geminiRes.status}`;
      const apiStatus = resJson.error?.status || '';
      const lower = `${apiMsg} ${apiStatus}`.toLowerCase();

      if (
        geminiRes.status === 401 ||
        geminiRes.status === 403 ||
        lower.includes('api_key_invalid') ||
        lower.includes('api key not valid') ||
        lower.includes('permission_denied')
      ) {
        return {
          kind: 'fatal',
          statusCode: geminiRes.status,
          payload: {
            ok: false,
            errorCode: 'INVALID_API_KEY',
            error: `Gemini API Key không hợp lệ hoặc chưa được cấp quyền (HTTP ${geminiRes.status}: ${apiMsg}). Vui lòng kiểm tra lại Key ở Tab 4.`,
          },
        };
      }

      if (geminiRes.status === 404 || lower.includes('not_found')) {
        return {
          kind: 'not_found',
          statusCode: 404,
          payload: {
            ok: false,
            errorCode: apiStatus || 'NOT_FOUND',
            error: `Model ${options.model} không khả dụng (HTTP 404: ${apiMsg}).`,
          },
        };
      }

      if (geminiRes.status === 429 || lower.includes('quota') || lower.includes('rate')) {
        return {
          kind: 'retryable',
          statusCode: 429,
          payload: {
            ok: false,
            errorCode: 'RATE_LIMIT',
            error: `API Key đã vượt giới hạn lượt gọi Gemini (HTTP 429, model ${options.model}: ${apiMsg}). Vui lòng thử lại sau ít giây.`,
          },
        };
      }

      if (
        geminiRes.status === 503 ||
        geminiRes.status === 502 ||
        geminiRes.status === 500 ||
        lower.includes('unavailable') ||
        lower.includes('overloaded')
      ) {
        return {
          kind: 'retryable',
          statusCode: geminiRes.status,
          payload: {
            ok: false,
            errorCode: apiStatus || `HTTP_${geminiRes.status}`,
            error: `Máy chủ Gemini đang tạm thời quá tải (HTTP ${geminiRes.status}, model ${options.model}: ${apiMsg}).`,
          },
        };
      }

      return {
        kind: 'fatal',
        statusCode: geminiRes.status,
        payload: {
          ok: false,
          errorCode: apiStatus || `HTTP_${geminiRes.status}`,
          error: `Lỗi Gemini API (HTTP ${geminiRes.status}, model ${options.model}): ${apiMsg}`,
        },
      };
    }

    const parts = resJson.candidates?.[0]?.content?.parts ?? [];
    const outputText = parts
      .map((p) => (typeof p.text === 'string' ? p.text : ''))
      .join('')
      .trim();

    if (!outputText) {
      const finishReason = resJson.candidates?.[0]?.finishReason;
      return {
        kind: 'fatal',
        statusCode: 502,
        payload: {
          ok: false,
          errorCode: 'EMPTY_RESPONSE',
          error: `Gemini không trả về kết quả phân tích${finishReason ? ` (${finishReason})` : ''}. Bạn vui lòng thử lại.`,
        },
      };
    }

    let parsedObj: Record<string, unknown>;
    try {
      parsedObj = parseStructuredJsonSafe(outputText);
    } catch (parseErr) {
      const parseMsg = parseErr instanceof Error ? parseErr.message : 'Lỗi đọc JSON.';
      return {
        kind: 'fatal',
        statusCode: 502,
        payload: {
          ok: false,
          errorCode: 'JSON_PARSE_ERROR',
          error: `Không thể phân tích JSON từ Gemini: ${parseMsg}`,
        },
      };
    }

    const actions = normalizeParsedActions(
      parsedObj,
      options.todayIso,
      options.currentAcademicYear,
      options.command
    );
    const firstAction = actions[0] ?? null;

    if (actions.length > 0) {
      const hasCrud = actions.some((a) => a.type !== 'navigate_tab');
      const summaryLine = actions.map(describeSingleActionPreview).join(' · ');
      const navWithSearch = actions.find(
        (a): a is Extract<AiParsedAction, { type: 'navigate_tab' }> =>
          a.type === 'navigate_tab' &&
          a.args.tab === 'courses' &&
          a.args.searchQuery !== undefined
      );
      const searchReply = navWithSearch
        ? navWithSearch.args.searchQuery!.trim()
          ? `Đã chuyển sang Tab 2 và lọc theo từ khóa: "${navWithSearch.args.searchQuery!.trim()}".`
          : 'Đã chuyển sang Tab 2 và bỏ lọc để hiển thị tất cả lớp & môn.'
        : undefined;
      const previewText = hasCrud
        ? `Mình đã phân tích xong: ${summaryLine}. Hãy kiểm tra thẻ xác nhận bên dưới trước khi thực hiện.`
        : searchReply || cleanStr(parsedObj.message) || `Đã nhận lệnh: ${summaryLine}.`;

      return {
        kind: 'ok',
        statusCode: 200,
        payload: {
          ok: true,
          action: firstAction,
          actions,
          message: previewText,
        },
      };
    }

    const fallbackText =
      cleanStr(parsedObj.message) ||
      'Mình chưa nhận diện được yêu cầu cụ thể. Bạn có thể nói rõ thêm/sửa/xóa trường, môn học, lớp học, buổi dạy hoặc chuyển tab nhé.';

    return {
      kind: 'ok',
      statusCode: 200,
      payload: {
        ok: true,
        action: null,
        actions: [],
        message: fallbackText,
      },
    };
  } catch (err) {
    if (options.overallSignal.aborted) {
      throw err;
    }

    if (attemptTimedOut) {
      return {
        kind: 'retryable',
        statusCode: 504,
        payload: {
          ok: false,
          errorCode: 'TIMEOUT',
          error: `Hết thời gian chờ phản hồi từ model ${options.model} (HTTP 504).`,
        },
      };
    }

    const rawMsg = err instanceof Error ? err.message : 'Lỗi kết nối Gemini API.';
    return {
      kind: 'retryable',
      statusCode: 502,
      payload: {
        ok: false,
        errorCode: 'NETWORK_ERROR',
        error: `Không thể kết nối tới Gemini API (${options.model}): ${rawMsg}`,
      },
    };
  } finally {
    globalThis.clearTimeout(attemptTimerId);
    options.overallSignal.removeEventListener('abort', onOverallAbort);
  }
}

export async function parseCommandWithGeminiRest(options: {
  apiKey: string;
  command: string;
  context: Partial<AiCommandRequestContext>;
  timeoutMs?: number;
  externalSignal?: AbortSignal;
  retryDelaysMs?: readonly number[];
}): Promise<{ statusCode: number; payload: AiCommandResponse }> {
  const cleanKey = options.apiKey.trim();
  const cleanCommand = cleanStr(options.command);

  if (!cleanKey) {
    return {
      statusCode: 400,
      payload: {
        ok: false,
        errorCode: 'MISSING_API_KEY',
        error: 'Bạn chưa cấu hình Gemini API Key cá nhân. Hãy nhập Key trong Tab 4 (Cài đặt).',
      },
    };
  }

  if (!cleanCommand) {
    return {
      statusCode: 400,
      payload: {
        ok: false,
        error: 'Vui lòng nhập hoặc nói câu lệnh để Trợ lý AI xử lý.',
      },
    };
  }

  const { systemInstruction, todayIso } = buildGeminiCommandSystemInstruction(options.context);
  const currentAcademicYear = cleanStr(options.context.currentAcademicYear) || undefined;

  const timeoutMs = options.timeoutMs ?? GEMINI_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (options.externalSignal) {
    if (options.externalSignal.aborted) {
      controller.abort();
    } else {
      options.externalSignal.addEventListener('abort', onExternalAbort);
    }
  }

  const startedAt = Date.now();
  const timeoutId = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  let lastFailure: { statusCode: number; payload: AiCommandResponse } | null = null;

  try {
    const retryDelays = options.retryDelaysMs ?? GEMINI_RETRY_DELAYS_MS;
    for (let modelIdx = 0; modelIdx < GEMINI_FALLBACK_MODELS.length; modelIdx++) {
      const model = GEMINI_FALLBACK_MODELS[modelIdx];
      const maxRetriesForModel = retryDelays.length;

      for (let attempt = 0; attempt <= maxRetriesForModel; attempt++) {
        if (controller.signal.aborted) {
          throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
        }

        const elapsed = Date.now() - startedAt;
        const remainingMs = timeoutMs - elapsed;
        if (remainingMs <= 500) {
          timedOut = true;
          controller.abort();
          throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
        }

        const outcome = await callSingleGeminiModel({
          model,
          apiKey: cleanKey,
          systemInstruction,
          command: cleanCommand,
          todayIso,
          currentAcademicYear,
          attemptTimeoutMs: Math.min(GEMINI_PER_ATTEMPT_TIMEOUT_MS, remainingMs),
          overallSignal: controller.signal,
        });

        if (outcome.kind === 'ok' || outcome.kind === 'fatal') {
          return {
            statusCode: outcome.statusCode,
            payload: outcome.payload,
          };
        }

        lastFailure = {
          statusCode: outcome.statusCode,
          payload: outcome.payload,
        };

        if (outcome.kind === 'not_found') {
          break;
        }

        const canRetrySameModel =
          attempt < maxRetriesForModel &&
          (outcome.statusCode === 503 || outcome.statusCode === 429);

        if (canRetrySameModel) {
          const delayMs = retryDelays[attempt];
          const remainingForWait = timeoutMs - (Date.now() - startedAt);
          if (remainingForWait > delayMs + 800 || delayMs <= 50) {
            await sleepWithAbort(delayMs, controller.signal);
            continue;
          }
        }

        if (
          modelIdx < GEMINI_FALLBACK_MODELS.length - 1 &&
          (outcome.statusCode === 503 ||
            outcome.statusCode === 404 ||
            outcome.statusCode === 429 ||
            outcome.statusCode === 504)
        ) {
          break;
        }

        return lastFailure;
      }
    }

    return (
      lastFailure ?? {
        statusCode: 503,
        payload: {
          ok: false,
          errorCode: 'SERVICE_UNAVAILABLE',
          error:
            'Tất cả các model Gemini đều đang tạm thời quá tải (HTTP 503). Vui lòng bấm Thử gửi lại sau ít giây.',
        },
      }
    );
  } catch (err) {
    const isAbort =
      timedOut || (err instanceof Error && err.name === 'AbortError');
    if (isAbort) {
      const timeoutSec = Math.round(timeoutMs / 1000);
      return {
        statusCode: 504,
        payload: {
          ok: false,
          errorCode: 'TIMEOUT',
          error: lastFailure?.payload.error
            ? `${lastFailure.payload.error} (Hết thời gian chờ ${timeoutSec} giây). Bạn có thể bấm Thử gửi lại.`
            : `Hết thời gian chờ (${timeoutSec} giây) khi gọi Gemini API. Mạng đang chậm hoặc máy chủ không phản hồi — bạn có thể bấm Thử gửi lại ngay.`,
        },
      };
    }

    const rawMsg = err instanceof Error ? err.message : 'Lỗi kết nối Gemini API.';
    return {
      statusCode: 502,
      payload: {
        ok: false,
        errorCode: 'NETWORK_ERROR',
        error: `Không thể kết nối tới Gemini API: ${rawMsg}`,
      },
    };
  } finally {
    globalThis.clearTimeout(timeoutId);
    if (options.externalSignal) {
      options.externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}
