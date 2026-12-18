import * as XLSX from 'xlsx';
import type {
  AppData,
  Course,
  School,
  ShiftType,
  Subject,
  TeachingSession,
  WeeklySlot,
} from '../types/schedule';
import { inferAcademicTerm, mergeAcademicYears, parseAcademicYearInput } from './academic';
import { timeToMinutes } from './date';
import { PERIODS, SCHOOL_COLOR_PALETTE } from './periods';
import { createId, recalculateCourseSessions, sortSessions } from './scheduleEngine';
import { DEFAULT_SUBJECT_PERIODS, formatSubjectName, normalizeSubjectKey } from './subjects';

export type ExcelRowStatus = 'valid' | 'warning' | 'error';

export interface ParsedExcelRow {
  rowNumber: number; // 1-based Excel row index (Row 1 = header, Row 2+ = data)
  schoolName: string;
  academicYear: string;
  courseName: string;
  classCode: string;
  room: string;
  dateDisplay: string;
  dateISO: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  periodCount: number;
  shift: ShiftType;
  startPeriod: number;
  endPeriod: number;
  note: string;
  status: ExcelRowStatus;
  reasons: string[];
}

export interface ExcelValidationSummary {
  fileName: string;
  totalRows: number;
  validCount: number;
  warningCount: number;
  errorCount: number;
  rows: ParsedExcelRow[];
}

export interface ExcelMergeResult {
  mergedData: AppData;
  importedSessions: number;
  createdCourses: number;
  createdSchools: number;
  skippedCount: number;
}

const TEMPLATE_HEADERS = [
  'TenTruong',
  'NamHoc',
  'TenMon',
  'MaLop',
  'PhongHoc',
  'NgayDay (DD/MM/YYYY)',
  'GioBatDau (HH:mm)',
  'GioKetThuc (HH:mm)',
  'SoTiet',
  'GhiChu',
] as const;

type CanonicalField =
  | 'schoolName'
  | 'academicYear'
  | 'courseName'
  | 'classCode'
  | 'room'
  | 'date'
  | 'startTime'
  | 'endTime'
  | 'periodCount'
  | 'note';

function normalizeHeaderKey(raw: unknown): string {
  return String(raw ?? '')
    .replace(/\([^)]*\)/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

const HEADER_ALIAS_MAP: Record<string, CanonicalField> = {
  tentruong: 'schoolName',
  truong: 'schoolName',
  truongday: 'schoolName',
  school: 'schoolName',
  namhoc: 'academicYear',
  academicyear: 'academicYear',
  tenmon: 'courseName',
  monhoc: 'courseName',
  mon: 'courseName',
  course: 'courseName',
  malop: 'classCode',
  lop: 'classCode',
  classcode: 'classCode',
  phonghoc: 'room',
  phong: 'room',
  room: 'room',
  ngayday: 'date',
  ngay: 'date',
  date: 'date',
  giobatdau: 'startTime',
  batdau: 'startTime',
  starttime: 'startTime',
  gioketthuc: 'endTime',
  ketthuc: 'endTime',
  endtime: 'endTime',
  sotiet: 'periodCount',
  tiet: 'periodCount',
  periodcount: 'periodCount',
  ghichu: 'note',
  note: 'note',
};

function normalizeTextKey(raw: string | undefined): string {
  return (raw ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(year, month - 1, day, 12, 0, 0, 0);
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day;
}

function parseExcelDateCell(raw: unknown): { ok: true; iso: string; display: string } | { ok: false; display: string } {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const y = raw.getFullYear();
    const m = raw.getMonth() + 1;
    const d = raw.getDate();
    if (!isValidCalendarDate(y, m, d)) {
      return { ok: false, display: String(raw) };
    }
    const dd = String(d).padStart(2, '0');
    const mm = String(m).padStart(2, '0');
    return { ok: true, iso: `${y}-${mm}-${dd}`, display: `${dd}/${mm}/${y}` };
  }

  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 100000) {
    const parsed = XLSX.SSF.parse_date_code(raw);
    if (parsed && isValidCalendarDate(parsed.y, parsed.m, parsed.d)) {
      const dd = String(parsed.d).padStart(2, '0');
      const mm = String(parsed.m).padStart(2, '0');
      return { ok: true, iso: `${parsed.y}-${mm}-${dd}`, display: `${dd}/${mm}/${parsed.y}` };
    }
    return { ok: false, display: String(raw) };
  }

  const text = String(raw ?? '').trim();
  if (!text) return { ok: false, display: '' };

  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (!match) {
    return { ok: false, display: text };
  }
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  if (!isValidCalendarDate(year, month, day)) {
    return { ok: false, display: text };
  }
  const dd = String(day).padStart(2, '0');
  const mm = String(month).padStart(2, '0');
  return { ok: true, iso: `${year}-${mm}-${dd}`, display: `${dd}/${mm}/${year}` };
}

function parseExcelTimeCell(raw: unknown): { ok: true; hhmm: string } | { ok: false; display: string } {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const h = raw.getHours();
    const m = raw.getMinutes();
    return {
      ok: true,
      hhmm: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
    };
  }

  if (typeof raw === 'number' && Number.isFinite(raw)) {
    // Excel time fraction of a day (0 <= raw < 1) or datetime serial with fractional part
    const fraction = raw >= 1 ? raw - Math.floor(raw) : raw;
    if (fraction >= 0 && fraction < 1) {
      const totalMinutes = Math.round(fraction * 24 * 60);
      if (totalMinutes >= 0 && totalMinutes < 24 * 60) {
        const h = Math.floor(totalMinutes / 60);
        const m = totalMinutes % 60;
        return {
          ok: true,
          hhmm: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
        };
      }
    }
    return { ok: false, display: String(raw) };
  }

  const text = String(raw ?? '').trim();
  if (!text) return { ok: false, display: '' };

  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(text);
  if (!match) {
    return { ok: false, display: text };
  }
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) {
    return { ok: false, display: text };
  }
  return {
    ok: true,
    hhmm: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
  };
}

function inferShiftAndPeriodsFromTime(
  startTime: string,
  periodCount: number
): { shift: ShiftType; startPeriod: number; endPeriod: number } {
  const startMin = timeToMinutes(startTime);
  const shift: ShiftType =
    startMin < 12 * 60 + 30
      ? 'morning'
      : startMin < 17 * 60 + 30
      ? 'afternoon'
      : 'evening';

  const shiftPeriods = PERIODS.filter((p) => p.shift === shift);
  let closest = shiftPeriods[0];
  let bestDiff = Math.abs(startMin - timeToMinutes(closest.start));
  for (const p of shiftPeriods) {
    const diff = Math.abs(startMin - timeToMinutes(p.start));
    if (diff < bestDiff) {
      bestDiff = diff;
      closest = p;
    }
  }

  const safeCount = Math.max(1, Math.min(14, periodCount || 1));
  const startPeriod = closest.number;
  const endPeriod = Math.min(14, startPeriod + safeCount - 1);
  return { shift, startPeriod, endPeriod };
}

export function downloadExcelTemplate(): void {
  const sampleRows = [
    TEMPLATE_HEADERS as unknown as (string | number)[],
    [
      'Cao đẳng Đà Nẵng',
      '2026-2027',
      'Lập trình Web',
      '25CDTH01',
      'P.302',
      '20/08/2026',
      '07:30',
      '11:00',
      5,
      'Buổi dạy mẫu ca sáng',
    ],
    [
      'Cao đẳng Đại Việt',
      '2026-2027',
      'Cơ sở dữ liệu',
      '25DVCN02',
      'B.204',
      '21/08/2026',
      '13:30',
      '17:00',
      5,
      'Buổi dạy mẫu ca chiều',
    ],
  ];

  const guideRows = [
    ['Cột', 'Bắt buộc', 'Định dạng / Hướng dẫn'],
    ['TenTruong', 'Có', 'Tên trường dạy (VD: Cao đẳng Đà Nẵng). Tự tạo mới nếu chưa có trên app.'],
    ['NamHoc', 'Không (tự suy luận)', 'Định dạng YYYY-YYYY (VD: 2026-2027). Nếu bỏ trống, app tự nhận diện theo NgayDay.'],
    ['TenMon', 'Có', 'Tên môn học (VD: Lập trình Web).'],
    ['MaLop', 'Có', 'Mã lớp (VD: 25CDTH01).'],
    ['PhongHoc', 'Không', 'Phòng học (VD: P.302).'],
    ['NgayDay (DD/MM/YYYY)', 'Có', 'Ngày dạy đúng chuẩn Ngày/Tháng/Năm (VD: 20/08/2026).'],
    ['GioBatDau (HH:mm)', 'Có', 'Giờ bắt đầu 24h (VD: 07:30 hoặc 13:30).'],
    ['GioKetThuc (HH:mm)', 'Có', 'Giờ kết thúc 24h, phải lớn hơn GioBatDau (VD: 11:00).'],
    ['SoTiet', 'Có', 'Số tiết là số nguyên từ 1 đến 14 (VD: 5).'],
    ['GhiChu', 'Không', 'Ghi chú buổi dạy (tùy chọn).'],
  ];

  const wb = XLSX.utils.book_new();
  const wsData = XLSX.utils.aoa_to_sheet(sampleRows);
  wsData['!cols'] = [
    { wch: 24 },
    { wch: 13 },
    { wch: 24 },
    { wch: 14 },
    { wch: 12 },
    { wch: 22 },
    { wch: 18 },
    { wch: 18 },
    { wch: 10 },
    { wch: 26 },
  ];
  XLSX.utils.book_append_sheet(wb, wsData, 'LichGiangDay');

  const wsGuide = XLSX.utils.aoa_to_sheet(guideRows);
  wsGuide['!cols'] = [{ wch: 24 }, { wch: 20 }, { wch: 68 }];
  XLSX.utils.book_append_sheet(wb, wsGuide, 'HuongDan');

  XLSX.writeFile(wb, 'LGD_HUNG_mau_nhap_lich.xlsx');
}

export async function parseAndValidateExcelFile(
  file: File,
  existingData: AppData
): Promise<{ ok: true; summary: ExcelValidationSummary } | { ok: false; error: string }> {
  try {
    const buffer = await file.arrayBuffer();
    const isCsv = file.name.toLowerCase().endsWith('.csv');
    let workbook: XLSX.WorkBook;

    if (isCsv) {
      const decoder = new TextDecoder('utf-8');
      const text = decoder.decode(buffer).replace(/^\uFEFF/, '');
      workbook = XLSX.read(text, { type: 'string' });
    } else {
      workbook = XLSX.read(buffer, { type: 'array' });
    }

    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      return { ok: false, error: 'File Excel không có trang tính (sheet) nào.' };
    }

    const sheet = workbook.Sheets[firstSheetName];
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: true,
      defval: '',
    });

    if (matrix.length < 2) {
      return {
        ok: false,
        error: 'File chưa có dòng dữ liệu nào (cần hàng tiêu đề ở dòng 1 và ít nhất 1 dòng lịch ở dòng 2 trở đi).',
      };
    }

    const headerRow = matrix[0] ?? [];
    const colIndexMap = new Map<CanonicalField, number>();
    headerRow.forEach((cell, idx) => {
      const normalized = normalizeHeaderKey(cell);
      const mapped = HEADER_ALIAS_MAP[normalized];
      if (mapped && !colIndexMap.has(mapped)) {
        colIndexMap.set(mapped, idx);
      }
    });

    const missingHeaders: string[] = [];
    if (!colIndexMap.has('schoolName')) missingHeaders.push('TenTruong');
    if (!colIndexMap.has('courseName')) missingHeaders.push('TenMon');
    if (!colIndexMap.has('classCode')) missingHeaders.push('MaLop');
    if (!colIndexMap.has('date')) missingHeaders.push('NgayDay');
    if (!colIndexMap.has('startTime')) missingHeaders.push('GioBatDau');
    if (!colIndexMap.has('endTime')) missingHeaders.push('GioKetThuc');
    if (!colIndexMap.has('periodCount')) missingHeaders.push('SoTiet');

    if (missingHeaders.length > 0) {
      return {
        ok: false,
        error: `Thiếu cột chuẩn ở dòng tiêu đề: ${missingHeaders.join(', ')}. Vui lòng tải file mẫu để đúng cấu trúc cột.`,
      };
    }

    const existingSchoolNameById = new Map(
      existingData.schools.map((s) => [s.id, normalizeTextKey(s.name)])
    );
    const activeExistingSessions = existingData.sessions.filter((s) => s.status !== 'off');

    const parsedRows: ParsedExcelRow[] = [];
    const acceptedInFile: ParsedExcelRow[] = [];

    for (let r = 1; r < matrix.length; r++) {
      const rawRow = matrix[r] ?? [];
      const hasAnyValue = rawRow.some((cell) => String(cell ?? '').trim() !== '');
      if (!hasAnyValue) continue;

      const excelRowNumber = r + 1;
      const getCell = (field: CanonicalField): unknown => {
        const idx = colIndexMap.get(field);
        return idx !== undefined ? rawRow[idx] : '';
      };

      const schoolName = String(getCell('schoolName') ?? '').trim();
      const rawAcademicYear = String(getCell('academicYear') ?? '').trim();
      const courseName = String(getCell('courseName') ?? '').trim();
      const classCode = String(getCell('classCode') ?? '').trim();
      const room = String(getCell('room') ?? '').trim();
      const note = String(getCell('note') ?? '').trim();

      const parsedDate = parseExcelDateCell(getCell('date'));
      const parsedStart = parseExcelTimeCell(getCell('startTime'));
      const parsedEnd = parseExcelTimeCell(getCell('endTime'));

      const rawPeriods = String(getCell('periodCount') ?? '').trim();
      const numericPeriods = Number(rawPeriods);
      const validPeriods =
        rawPeriods !== '' &&
        Number.isFinite(numericPeriods) &&
        Number.isInteger(numericPeriods) &&
        numericPeriods >= 1 &&
        numericPeriods <= 14;

      const errors: string[] = [];

      if (!schoolName) errors.push('Thiếu Tên trường (TenTruong)');
      if (!courseName) errors.push('Thiếu Tên môn (TenMon)');
      if (!classCode) errors.push('Thiếu Mã lớp (MaLop)');

      if (!parsedDate.ok) {
        errors.push(
          parsedDate.display
            ? `Sai định dạng NgayDay "${parsedDate.display}" (cần DD/MM/YYYY)`
            : 'Thiếu Ngày dạy (NgayDay)'
        );
      }

      if (!parsedStart.ok) {
        errors.push(
          parsedStart.display
            ? `Sai định dạng GioBatDau "${parsedStart.display}" (cần HH:mm)`
            : 'Thiếu Giờ bắt đầu (GioBatDau)'
        );
      }

      if (!parsedEnd.ok) {
        errors.push(
          parsedEnd.display
            ? `Sai định dạng GioKetThuc "${parsedEnd.display}" (cần HH:mm)`
            : 'Thiếu Giờ kết thúc (GioKetThuc)'
        );
      }

      if (parsedStart.ok && parsedEnd.ok) {
        if (timeToMinutes(parsedEnd.hhmm) <= timeToMinutes(parsedStart.hhmm)) {
          errors.push(`Giờ kết thúc (${parsedEnd.hhmm}) phải sau giờ bắt đầu (${parsedStart.hhmm})`);
        }
      }

      if (!validPeriods) {
        errors.push(
          rawPeriods
            ? `Số tiết "${rawPeriods}" không hợp lệ (cần số nguyên 1–14)`
            : 'Thiếu Số tiết (SoTiet)'
        );
      }

      let resolvedAcademicYear = '';
      if (rawAcademicYear) {
        const parsedYear = parseAcademicYearInput(rawAcademicYear);
        if (!parsedYear) {
          errors.push(`Sai định dạng NamHoc "${rawAcademicYear}" (VD: 2026-2027)`);
        } else {
          resolvedAcademicYear = parsedYear;
        }
      } else if (parsedDate.ok) {
        resolvedAcademicYear = inferAcademicTerm(parsedDate.iso).academicYear;
      }

      const periodCount = validPeriods ? numericPeriods : 0;
      const startTime = parsedStart.ok ? parsedStart.hhmm : parsedStart.display;
      const endTime = parsedEnd.ok ? parsedEnd.hhmm : parsedEnd.display;
      const dateISO = parsedDate.ok ? parsedDate.iso : '';
      const dateDisplay = parsedDate.ok ? parsedDate.display : parsedDate.display;

      const timing = parsedStart.ok
        ? inferShiftAndPeriodsFromTime(parsedStart.hhmm, periodCount || 1)
        : { shift: 'morning' as ShiftType, startPeriod: 1, endPeriod: 1 };

      if (errors.length > 0) {
        parsedRows.push({
          rowNumber: excelRowNumber,
          schoolName,
          academicYear: resolvedAcademicYear || rawAcademicYear,
          courseName,
          classCode,
          room,
          dateDisplay,
          dateISO,
          startTime,
          endTime,
          periodCount,
          shift: timing.shift,
          startPeriod: timing.startPeriod,
          endPeriod: timing.endPeriod,
          note,
          status: 'error',
          reasons: errors,
        });
        continue;
      }

      // Check Warnings (duplicates / time overlaps with existing app data or earlier valid rows in file)
      const warnings: string[] = [];
      const normSchool = normalizeTextKey(schoolName);
      const normClass = normalizeTextKey(classCode);
      const normCourse = normalizeTextKey(courseName);
      const rowStartMin = timeToMinutes(startTime);
      const rowEndMin = timeToMinutes(endTime);

      // 1) Duplicate or overlap against existing sessions on app
      for (const ex of activeExistingSessions) {
        if (ex.date !== dateISO) continue;
        const exSchoolName = existingSchoolNameById.get(ex.schoolId) ?? '';
        const sameClass = normalizeTextKey(ex.classCode) === normClass;
        const sameCourse = normalizeTextKey(ex.courseName) === normCourse;
        const sameSchool = !exSchoolName || exSchoolName === normSchool;

        if (
          sameSchool &&
          sameClass &&
          sameCourse &&
          ex.startTime === startTime &&
          ex.endTime === endTime
        ) {
          warnings.push('Buổi dạy đã tồn tại trên ứng dụng');
          break;
        }

        const exStartMin = timeToMinutes(ex.startTime);
        const exEndMin = timeToMinutes(ex.endTime);
        if (rowStartMin < exEndMin && rowEndMin > exStartMin) {
          warnings.push(
            `Trùng giờ với ca đã có trên app (${ex.classCode} · ${ex.startTime}–${ex.endTime})`
          );
          break;
        }
      }

      // 2) Duplicate or overlap against earlier valid rows in this Excel file
      if (warnings.length === 0) {
        for (const prev of acceptedInFile) {
          if (prev.dateISO !== dateISO) continue;
          const sameIdentity =
            normalizeTextKey(prev.schoolName) === normSchool &&
            normalizeTextKey(prev.classCode) === normClass &&
            normalizeTextKey(prev.courseName) === normCourse &&
            prev.startTime === startTime &&
            prev.endTime === endTime;

          if (sameIdentity) {
            warnings.push(`Trùng lặp với dòng ${prev.rowNumber} trong file Excel`);
            break;
          }

          const prevStartMin = timeToMinutes(prev.startTime);
          const prevEndMin = timeToMinutes(prev.endTime);
          if (rowStartMin < prevEndMin && rowEndMin > prevStartMin) {
            warnings.push(
              `Trùng giờ với dòng ${prev.rowNumber} (${prev.classCode} · ${prev.startTime}–${prev.endTime}) trong file`
            );
            break;
          }
        }
      }

      const rowStatus: ExcelRowStatus = warnings.length > 0 ? 'warning' : 'valid';
      const parsedRow: ParsedExcelRow = {
        rowNumber: excelRowNumber,
        schoolName,
        academicYear: resolvedAcademicYear,
        courseName,
        classCode,
        room,
        dateDisplay,
        dateISO,
        startTime,
        endTime,
        periodCount,
        shift: timing.shift,
        startPeriod: timing.startPeriod,
        endPeriod: timing.endPeriod,
        note,
        status: rowStatus,
        reasons: rowStatus === 'warning' ? warnings : ['Hợp lệ'],
      };

      if (rowStatus === 'valid') {
        acceptedInFile.push(parsedRow);
      }
      parsedRows.push(parsedRow);
    }

    if (parsedRows.length === 0) {
      return {
        ok: false,
        error: 'Không tìm thấy dòng dữ liệu hợp lệ nào bên dưới dòng tiêu đề.',
      };
    }

    const validCount = parsedRows.filter((r) => r.status === 'valid').length;
    const warningCount = parsedRows.filter((r) => r.status === 'warning').length;
    const errorCount = parsedRows.filter((r) => r.status === 'error').length;

    return {
      ok: true,
      summary: {
        fileName: file.name,
        totalRows: parsedRows.length,
        validCount,
        warningCount,
        errorCount,
        rows: parsedRows,
      },
    };
  } catch {
    return {
      ok: false,
      error: 'Không thể đọc file Excel/CSV. Vui lòng kiểm tra lại định dạng file (.xlsx, .xls, .csv).',
    };
  }
}

/**
 * Merges ONLY rows with status === 'valid' into existing AppData without ever overwriting existing entries.
 */
export function mergeValidExcelRows(
  existing: AppData,
  rows: ParsedExcelRow[]
): ExcelMergeResult {
  const validRows = rows.filter((r) => r.status === 'valid');
  const skippedCount = rows.length - validRows.length;

  const nextSchools: School[] = [...existing.schools];
  const schoolByNormName = new Map<string, School>();
  for (const s of nextSchools) {
    const key = normalizeTextKey(s.name);
    if (key && !schoolByNormName.has(key)) {
      schoolByNormName.set(key, s);
    }
  }

  let createdSchools = 0;
  const resolveOrCreateSchool = (name: string): School => {
    const key = normalizeTextKey(name);
    const found = schoolByNormName.get(key);
    if (found) return found;
    const color = SCHOOL_COLOR_PALETTE[nextSchools.length % SCHOOL_COLOR_PALETTE.length].hex;
    const created: School = {
      id: createId('school'),
      name: name.trim(),
      color,
    };
    nextSchools.push(created);
    schoolByNormName.set(key, created);
    createdSchools += 1;
    return created;
  };

  const nextSubjects: Subject[] = [...(existing.subjects ?? [])];
  const subjectByNormName = new Map<string, Subject>();
  for (const subj of nextSubjects) {
    const key = normalizeSubjectKey(subj.name);
    if (key && !subjectByNormName.has(key)) {
      subjectByNormName.set(key, subj);
    }
  }

  const resolveOrCreateSubject = (name: string, defaultPeriods?: number): Subject => {
    const cleanName = formatSubjectName(name);
    const key = normalizeSubjectKey(cleanName);
    const found = subjectByNormName.get(key);
    if (found) return found;
    const created: Subject = {
      id: createId('subj'),
      name: cleanName,
      defaultPeriods:
        defaultPeriods && Number.isFinite(defaultPeriods) && defaultPeriods > 0
          ? Math.round(defaultPeriods)
          : DEFAULT_SUBJECT_PERIODS,
      createdAt: new Date().toISOString(),
    };
    nextSubjects.push(created);
    subjectByNormName.set(key, created);
    return created;
  };

  // Group valid rows by (schoolId, classCode, courseName, academicYear)
  const nextCourses: Course[] = [...existing.courses];
  let nextSessions: TeachingSession[] = [...existing.sessions];
  const touchedCourseIds = new Set<string>();
  let createdCourses = 0;

  const groupMap = new Map<string, { school: School; rows: ParsedExcelRow[] }>();
  for (const row of validRows) {
    const school = resolveOrCreateSchool(row.schoolName);
    const groupKey = `${school.id}::${normalizeTextKey(row.classCode)}::${normalizeTextKey(
      row.courseName
    )}::${row.academicYear}`;
    const bucket = groupMap.get(groupKey) ?? { school, rows: [] };
    bucket.rows.push(row);
    groupMap.set(groupKey, bucket);
  }

  for (const { school, rows: groupRows } of groupMap.values()) {
    const sample = groupRows[0];
    const sortedDates = [...groupRows].map((r) => r.dateISO).sort();
    const minDate = sortedDates[0];
    const inferredTerm = inferAcademicTerm(minDate);
    const academicYear = sample.academicYear || inferredTerm.academicYear;

    // Try matching an existing course by (schoolId, normalized classCode, normalized courseName)
    let targetCourse = nextCourses.find(
      (c) =>
        c.schoolId === school.id &&
        normalizeTextKey(c.classCode) === normalizeTextKey(sample.classCode) &&
        normalizeTextKey(c.name) === normalizeTextKey(sample.courseName) &&
        (c.academicYear || inferAcademicTerm(c.startDate).academicYear) === academicYear
    );

    if (!targetCourse) {
      const slotMap = new Map<string, WeeklySlot>();
      for (const r of groupRows) {
        const [y, m, d] = r.dateISO.split('-').map(Number);
        const dow = new Date(y, (m || 1) - 1, d || 1, 12, 0, 0, 0).getDay();
        const slotKey = `${dow}-${r.shift}-${r.startPeriod}-${r.endPeriod}`;
        if (!slotMap.has(slotKey)) {
          slotMap.set(slotKey, {
            id: createId('slot'),
            dayOfWeek: dow,
            room: r.room,
            shift: r.shift,
            startPeriod: r.startPeriod,
            endPeriod: r.endPeriod,
            startTime: r.startTime,
            endTime: r.endTime,
            periodCount: r.periodCount,
          });
        }
      }

      const totalGroupPeriods = groupRows.reduce((acc, r) => acc + r.periodCount, 0);
      const linkedSubject = resolveOrCreateSubject(sample.courseName, totalGroupPeriods);

      targetCourse = {
        id: createId('crs'),
        subjectId: linkedSubject.id,
        schoolId: school.id,
        scheduleType: 'fixed',
        name: linkedSubject.name,
        classCode: sample.classCode.trim(),
        academicYear,
        semester: inferredTerm.semester,
        startDate: minDate,
        totalPeriods: totalGroupPeriods,
        weeklySlots: Array.from(slotMap.values()),
        createdAt: new Date().toISOString(),
      };
      nextCourses.push(targetCourse);
      createdCourses += 1;
    }

    touchedCourseIds.add(targetCourse.id);

    for (const r of groupRows) {
      const sesTerm = inferAcademicTerm(r.dateISO);
      nextSessions.push({
        id: createId('ses'),
        courseId: targetCourse.id,
        schoolId: school.id,
        scheduleType: targetCourse.scheduleType,
        courseName: targetCourse.name,
        classCode: targetCourse.classCode,
        academicYear: r.academicYear || targetCourse.academicYear || sesTerm.academicYear,
        semester: targetCourse.semester ?? sesTerm.semester,
        date: r.dateISO,
        room: r.room,
        shift: r.shift,
        startPeriod: r.startPeriod,
        endPeriod: r.endPeriod,
        periodCount: r.periodCount,
        startTime: r.startTime,
        endTime: r.endTime,
        status: 'scheduled',
        ...(r.note ? { note: r.note } : {}),
      });
    }
  }

  const courseMap = new Map(nextCourses.map((c) => [c.id, c]));
  for (const cid of touchedCourseIds) {
    const course = courseMap.get(cid);
    if (course) {
      nextSessions = recalculateCourseSessions(course, nextSessions, false);
    }
  }
  nextSessions = sortSessions(nextSessions);

  const nextAcademicYears = mergeAcademicYears(
    existing.academicYears,
    nextCourses,
    nextSessions
  );

  return {
    mergedData: {
      version: 1,
      schools: nextSchools,
      subjects: nextSubjects,
      courses: nextCourses,
      sessions: nextSessions,
      academicYears: nextAcademicYears,
      ...(existing.appLock ? { appLock: existing.appLock } : {}),
    },
    importedSessions: validRows.length,
    createdCourses,
    createdSchools,
    skippedCount,
  };
}
