import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Settings } from 'lucide-react';
import type { ScheduleType, School, SemesterType, TeachingSession } from '../types/schedule';
import { inferAcademicTerm, normalizeAcademicYear } from '../utils/academic';
import { getTodayISO } from '../utils/date';
import { SHIFT_MAP } from '../utils/periods';
import { createId } from '../utils/scheduleEngine';
import { AcademicTermPicker } from './AcademicTermPicker';
import { BottomSheet } from './BottomSheet';
import { ShiftPeriodPicker, type ShiftTimeValue } from './ShiftPeriodPicker';

interface StandaloneSessionSheetProps {
  open: boolean;
  onClose: () => void;
  schools: School[];
  availableAcademicYears: string[];
  initialDate?: string;
  onCreateSession: (session: TeachingSession) => boolean;
  onAddAcademicYear?: (year: string) => void;
  onOpenSettings?: () => void;
}

export const StandaloneSessionSheet: React.FC<StandaloneSessionSheetProps> = ({
  open,
  onClose,
  schools,
  availableAcademicYears,
  initialDate,
  onCreateSession,
  onAddAcademicYear,
  onOpenSettings,
}) => {
  const defaultTerm = useMemo(() => inferAcademicTerm(initialDate || getTodayISO()), [initialDate]);
  const [date, setDate] = useState(initialDate || getTodayISO());
  const [academicYear, setAcademicYear] = useState(() =>
    availableAcademicYears.length > 0
      ? availableAcademicYears.includes(defaultTerm.academicYear)
        ? defaultTerm.academicYear
        : availableAcademicYears[0]
      : ''
  );
  const [semester, setSemester] = useState<SemesterType>(defaultTerm.semester);
  const [schoolId, setSchoolId] = useState(schools[0]?.id ?? '');
  const [scheduleType, setScheduleType] = useState<ScheduleType>('visiting');
  const [courseName, setCourseName] = useState('');
  const [classCode, setClassCode] = useState('');
  const [room, setRoom] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [shiftVal, setShiftVal] = useState<ShiftTimeValue>({
    shift: 'afternoon',
    startPeriod: SHIFT_MAP.afternoon.startPeriod,
    endPeriod: SHIFT_MAP.afternoon.endPeriod,
    startTime: SHIFT_MAP.afternoon.startTime,
    endTime: SHIFT_MAP.afternoon.endTime,
    periodCount: SHIFT_MAP.afternoon.periodCount,
  });

  useEffect(() => {
    if (!open) return;
    const nextDate = initialDate || getTodayISO();
    const term = inferAcademicTerm(nextDate);
    const resolvedYear =
      availableAcademicYears.length > 0
        ? availableAcademicYears.includes(term.academicYear)
          ? term.academicYear
          : availableAcademicYears[0]
        : '';
    setError(null);
    setDate(nextDate);
    setAcademicYear(resolvedYear);
    setSemester(term.semester);
    setSchoolId(schools[0]?.id ?? '');
    setScheduleType('visiting');
    setCourseName('');
    setClassCode('');
    setRoom('');
    setNote('');
    setShiftVal({
      shift: 'afternoon',
      startPeriod: SHIFT_MAP.afternoon.startPeriod,
      endPeriod: SHIFT_MAP.afternoon.endPeriod,
      startTime: SHIFT_MAP.afternoon.startTime,
      endTime: SHIFT_MAP.afternoon.endTime,
      periodCount: SHIFT_MAP.afternoon.periodCount,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialDate]);

  useEffect(() => {
    if (!open) return;
    if (!schoolId && schools.length > 0) {
      setSchoolId(schools[0].id);
    }
    if (!academicYear && availableAcademicYears.length > 0) {
      setAcademicYear(availableAcademicYears[0]);
    }
  }, [open, schoolId, academicYear, schools, availableAcademicYears]);

  const missingSchool = schools.length === 0;
  const missingYear = availableAcademicYears.length === 0 && !academicYear.trim();
  const isMissingPrereqs = missingSchool || missingYear;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!courseName.trim()) {
      setError('Vui lòng nhập tên môn học.');
      return;
    }
    if (!classCode.trim()) {
      setError('Vui lòng nhập mã lớp.');
      return;
    }
    if (!schoolId) {
      setError('Vui lòng chọn trường dạy.');
      return;
    }
    const cleanYear = normalizeAcademicYear(academicYear);
    if (!cleanYear) {
      setError('Vui lòng chọn hoặc nhập năm học.');
      return;
    }
    const ok = onCreateSession({
      id: createId('ses'),
      courseId: null,
      schoolId,
      scheduleType,
      courseName: courseName.trim(),
      classCode: classCode.trim().toUpperCase(),
      academicYear: cleanYear,
      semester,
      date,
      room: room.trim(),
      shift: shiftVal.shift,
      startPeriod: shiftVal.startPeriod,
      endPeriod: shiftVal.endPeriod,
      periodCount: shiftVal.periodCount,
      startTime: shiftVal.startTime,
      endTime: shiftVal.endTime,
      status: 'scheduled',
      isStandalone: true,
      note: note.trim() || undefined,
    });
    if (ok) onClose();
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Thêm buổi dạy lẻ"
      subtitle="Phù hợp cho buổi dạy thay, dạy bù đột xuất hoặc chuyên đề."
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
            form="standalone-form"
            disabled={isMissingPrereqs}
            className="min-h-[46px] flex-[1.5] rounded-xl bg-blue-600 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            Thêm buổi dạy
          </button>
        </div>
      }
    >
      <form id="standalone-form" onSubmit={handleSubmit} className="space-y-4">
        {isMissingPrereqs && (
          <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/35 p-3 space-y-2">
            <div className="flex items-start gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
              <p className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                Bạn chưa tạo{' '}
                <strong>
                  {missingSchool && missingYear
                    ? 'Trường dạy và Năm học'
                    : missingSchool
                    ? 'Trường dạy'
                    : 'Năm học'}
                </strong>
                . Vui lòng thêm ở Tab 4 (Cài đặt) trước khi tạo buổi dạy lẻ.
              </p>
            </div>
            {onOpenSettings && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSettings();
                }}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-amber-600 px-3 text-xs font-semibold text-white hover:bg-amber-700 cursor-pointer"
              >
                <Settings className="h-3.5 w-3.5" />
                Thêm ở Tab 4 (Cài đặt)
              </button>
            )}
          </div>
        )}

        {error && (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-[#A1A1AA]">
              Ngày dạy
            </span>
            <input
              type="date"
              value={date}
              onChange={(e) => {
                const nextDate = e.target.value;
                setDate(nextDate);
                if (nextDate) {
                  const inferred = inferAcademicTerm(nextDate);
                  if (availableAcademicYears.includes(inferred.academicYear)) {
                    setAcademicYear(inferred.academicYear);
                  }
                  setSemester(inferred.semester);
                }
              }}
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm tabular-nums text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-[#A1A1AA]">
              Phòng học
            </span>
            <input
              type="text"
              placeholder="VD: C102"
              value={room}
              onChange={(e) => setRoom(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none"
            />
          </label>
        </div>

        <AcademicTermPicker
          academicYear={academicYear}
          semester={semester}
          availableYears={availableAcademicYears}
          onAddAcademicYear={onAddAcademicYear}
          onChange={({ academicYear: nextYear, semester: nextSem }) => {
            setAcademicYear(nextYear);
            setSemester(nextSem);
          }}
        />

        <label className="block">
          <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-[#A1A1AA]">
            Trường dạy
          </span>
          <select
            value={schoolId}
            disabled={schools.length === 0}
            onChange={(e) => setSchoolId(e.target.value)}
            className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none disabled:opacity-60"
          >
            {schools.length === 0 && (
              <option value="">-- Chưa có trường dạy --</option>
            )}
            {schools.map((sc) => (
              <option key={sc.id} value={sc.id}>
                {sc.name}
              </option>
            ))}
          </select>
        </label>

        <div>
          <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-[#A1A1AA]">
            Kiểu lịch
          </span>
          <div className="grid grid-cols-2 rounded-2xl border border-slate-200/70 dark:border-white/10 bg-slate-200/55 dark:bg-[#1C1C1E]/65 p-1">
            <button
              type="button"
              onClick={() => setScheduleType('fixed')}
              className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                scheduleType === 'fixed'
                  ? 'bg-white dark:bg-[#3A3A3C] text-blue-600 dark:text-blue-400 shadow-sm'
                  : 'text-slate-600 dark:text-[#A1A1AA]'
              }`}
            >
              Cố định
            </button>
            <button
              type="button"
              onClick={() => setScheduleType('visiting')}
              className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                scheduleType === 'visiting'
                  ? 'bg-white dark:bg-[#3A3A3C] text-blue-600 dark:text-blue-400 shadow-sm'
                  : 'text-slate-600 dark:text-[#A1A1AA]'
              }`}
            >
              Thỉnh giảng
            </button>
          </div>
        </div>

        <div className="grid grid-cols-5 gap-3">
          <label className="block col-span-3">
            <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-[#A1A1AA]">
              Tên môn học
            </span>
            <input
              type="text"
              placeholder="VD: Ôn tập SQL"
              value={courseName}
              onChange={(e) => setCourseName(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none"
            />
          </label>
          <label className="block col-span-2">
            <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-[#A1A1AA]">
              Mã lớp
            </span>
            <input
              type="text"
              placeholder="QT23B"
              value={classCode}
              onChange={(e) => setClassCode(e.target.value.toUpperCase())}
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm font-semibold uppercase text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none"
            />
          </label>
        </div>

        <div className="space-y-1.5">
          <span className="block text-xs font-medium text-slate-700 dark:text-[#A1A1AA]">
            Ca dạy & Tiết học
          </span>
          <div className="rounded-2xl border border-slate-200/75 dark:border-white/10 bg-white/55 dark:bg-[#1C1C1E]/60 p-3">
            <ShiftPeriodPicker value={shiftVal} onChange={setShiftVal} />
          </div>
        </div>

        <label className="block">
          <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-[#A1A1AA]">
            Ghi chú (tùy chọn)
          </span>
          <input
            type="text"
            placeholder="VD: Dạy thay cô Lan"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none"
          />
        </label>
      </form>
    </BottomSheet>
  );
};
