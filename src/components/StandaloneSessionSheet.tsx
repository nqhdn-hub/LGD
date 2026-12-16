import React, { useEffect, useMemo, useState } from 'react';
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
}

export const StandaloneSessionSheet: React.FC<StandaloneSessionSheetProps> = ({
  open,
  onClose,
  schools,
  availableAcademicYears,
  initialDate,
  onCreateSession,
  onAddAcademicYear,
}) => {
  const defaultTerm = useMemo(() => inferAcademicTerm(initialDate || getTodayISO()), [initialDate]);
  const [date, setDate] = useState(initialDate || getTodayISO());
  const [academicYear, setAcademicYear] = useState(defaultTerm.academicYear);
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
    setError(null);
    setDate(nextDate);
    setAcademicYear(term.academicYear);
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
  }, [open, initialDate, schools]);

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
            className="min-h-[46px] flex-1 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            Hủy
          </button>
          <button
            type="submit"
            form="standalone-form"
            className="min-h-[46px] flex-[1.5] rounded-xl bg-blue-600 text-sm font-semibold text-white hover:bg-blue-700 cursor-pointer"
          >
            Thêm buổi dạy
          </button>
        </div>
      }
    >
      <form id="standalone-form" onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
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
                  setAcademicYear(inferred.academicYear);
                  setSemester(inferred.semester);
                }
              }}
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm tabular-nums text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Phòng học
            </span>
            <input
              type="text"
              placeholder="VD: C102"
              value={room}
              onChange={(e) => setRoom(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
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
          <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
            Trường dạy
          </span>
          <select
            value={schoolId}
            onChange={(e) => setSchoolId(e.target.value)}
            className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
          >
            {schools.map((sc) => (
              <option key={sc.id} value={sc.id}>
                {sc.name}
              </option>
            ))}
          </select>
        </label>

        <div>
          <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
            Kiểu lịch
          </span>
          <div className="grid grid-cols-2 rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
            <button
              type="button"
              onClick={() => setScheduleType('fixed')}
              className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                scheduleType === 'fixed'
                  ? 'bg-white dark:bg-slate-950 text-blue-600 dark:text-blue-400 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Cố định
            </button>
            <button
              type="button"
              onClick={() => setScheduleType('visiting')}
              className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                scheduleType === 'visiting'
                  ? 'bg-white dark:bg-slate-950 text-blue-600 dark:text-blue-400 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Thỉnh giảng
            </button>
          </div>
        </div>

        <div className="grid grid-cols-5 gap-3">
          <label className="block col-span-3">
            <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Tên môn học
            </span>
            <input
              type="text"
              placeholder="VD: Ôn tập SQL"
              value={courseName}
              onChange={(e) => setCourseName(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
            />
          </label>
          <label className="block col-span-2">
            <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Mã lớp
            </span>
            <input
              type="text"
              placeholder="QT23B"
              value={classCode}
              onChange={(e) => setClassCode(e.target.value.toUpperCase())}
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-semibold uppercase text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
            />
          </label>
        </div>

        <div className="space-y-1.5">
          <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Ca dạy & Tiết học
          </span>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 p-3">
            <ShiftPeriodPicker value={shiftVal} onChange={setShiftVal} />
          </div>
        </div>

        <label className="block">
          <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
            Ghi chú (tùy chọn)
          </span>
          <input
            type="text"
            placeholder="VD: Dạy thay cô Lan"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
          />
        </label>
      </form>
    </BottomSheet>
  );
};
