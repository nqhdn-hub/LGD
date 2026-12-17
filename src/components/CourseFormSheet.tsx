import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Plus, Settings, Trash2, X } from 'lucide-react';
import type {
  Course,
  ScheduleType,
  School,
  SemesterType,
  Subject,
  WeeklySlot,
} from '../types/schedule';
import {
  getCourseAcademicTerm,
  inferAcademicTerm,
  normalizeAcademicYear,
} from '../utils/academic';
import { formatFullDate, getDayOfWeek, getTodayISO } from '../utils/date';
import { DAY_OF_WEEK_LABELS, SHIFT_MAP } from '../utils/periods';
import { createId, generateSessions } from '../utils/scheduleEngine';
import {
  composeClassCode,
  extractClassNameFromCourse,
  formatClassName,
  formatSubjectCode,
  formatSubjectName,
  normalizeSubjectKey,
} from '../utils/subjects';
import { AcademicTermPicker } from './AcademicTermPicker';
import { BottomSheet } from './BottomSheet';
import { ShiftPeriodPicker, type ShiftTimeValue } from './ShiftPeriodPicker';

interface CourseFormSheetProps {
  open: boolean;
  onClose: () => void;
  schools: School[];
  subjects: Subject[];
  availableAcademicYears: string[];
  editingCourse?: Course | null;
  duplicateCourse?: Course | null;
  onSaveCreate: (course: Course) => boolean;
  onSaveEditMeta: (course: Course) => void;
  onQuickAddSubject: (input: {
    name: string;
    code?: string;
    defaultPeriods?: number;
  }) => Subject | null;
  onAddAcademicYear?: (year: string) => void;
  onOpenSettings?: () => void;
}

function makeDefaultSlot(dayOfWeek: number, defaultStartDate?: string): WeeklySlot {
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

export const CourseFormSheet: React.FC<CourseFormSheetProps> = ({
  open,
  onClose,
  schools,
  subjects,
  availableAcademicYears,
  editingCourse,
  duplicateCourse,
  onSaveCreate,
  onSaveEditMeta,
  onQuickAddSubject,
  onAddAcademicYear,
  onOpenSettings,
}) => {
  const isEditing = !!editingCourse;
  const isDuplicating = !isEditing && !!duplicateCourse;
  const classNameInputRef = useRef<HTMLInputElement>(null);
  const initialTerm = useMemo(() => inferAcademicTerm(getTodayISO()), []);
  const [schoolId, setSchoolId] = useState(schools[0]?.id ?? '');
  const [scheduleType, setScheduleType] = useState<ScheduleType>('fixed');
  const [subjectId, setSubjectId] = useState('');
  const [name, setName] = useState('');
  const [className, setClassName] = useState('');
  const [startDate, setStartDate] = useState(getTodayISO());
  const [academicYear, setAcademicYear] = useState(() =>
    availableAcademicYears.length > 0
      ? availableAcademicYears.includes(initialTerm.academicYear)
        ? initialTerm.academicYear
        : availableAcademicYears[0]
      : ''
  );
  const [semester, setSemester] = useState<SemesterType>(initialTerm.semester);
  const [totalPeriods, setTotalPeriods] = useState(45);
  const [weeklySlots, setWeeklySlots] = useState<WeeklySlot[]>([]);
  const [error, setError] = useState<string | null>(null);

  // Quick-add subject inline sub-form state
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickSubjName, setQuickSubjName] = useState('');
  const [quickSubjCode, setQuickSubjCode] = useState('');
  const [quickSubjPeriods, setQuickSubjPeriods] = useState('');
  const [quickSubjError, setQuickSubjError] = useState<string | null>(null);

  const sortedSubjects = useMemo(
    () => [...subjects].sort((a, b) => a.name.localeCompare(b.name, 'vi')),
    [subjects]
  );

  const selectedSubject = useMemo(
    () => subjects.find((s) => s.id === subjectId) ?? null,
    [subjects, subjectId]
  );

  useEffect(() => {
    if (!open) return;
    setError(null);
    setQuickAddOpen(false);
    setQuickSubjName('');
    setQuickSubjCode('');
    setQuickSubjPeriods('');
    setQuickSubjError(null);

    const resolveLinkedSubject = (course: Course): Subject | undefined => {
      if (course.subjectId) {
        const byId = subjects.find((s) => s.id === course.subjectId);
        if (byId) return byId;
      }
      const key = normalizeSubjectKey(course.name);
      return key ? subjects.find((s) => normalizeSubjectKey(s.name) === key) : undefined;
    };

    if (editingCourse) {
      const term = getCourseAcademicTerm(editingCourse);
      const linked = resolveLinkedSubject(editingCourse);
      const extractedClassName = extractClassNameFromCourse(editingCourse, linked);
      setSchoolId(editingCourse.schoolId);
      setScheduleType(editingCourse.scheduleType);
      setSubjectId(linked?.id ?? '');
      setName(linked?.name ?? editingCourse.name);
      setClassName(extractedClassName);
      setStartDate(editingCourse.startDate);
      setAcademicYear(term.academicYear);
      setSemester(term.semester);
      setTotalPeriods(editingCourse.totalPeriods);
      setWeeklySlots(editingCourse.weeklySlots.map((s) => ({ ...s })));
    } else if (duplicateCourse) {
      const today = getTodayISO();
      const term = inferAcademicTerm(today);
      const hasSchool = schools.some((sc) => sc.id === duplicateCourse.schoolId);
      const linked = resolveLinkedSubject(duplicateCourse);
      const extractedClassName = extractClassNameFromCourse(duplicateCourse, linked);
      const resolvedYear =
        availableAcademicYears.length > 0
          ? availableAcademicYears.includes(term.academicYear)
            ? term.academicYear
            : availableAcademicYears[0]
          : duplicateCourse.academicYear || '';
      setSchoolId(hasSchool ? duplicateCourse.schoolId : (schools[0]?.id ?? ''));
      setScheduleType(duplicateCourse.scheduleType);
      setSubjectId(linked?.id ?? '');
      setName(linked?.name ?? duplicateCourse.name);
      setClassName(extractedClassName);
      setStartDate(today);
      setAcademicYear(resolvedYear);
      setSemester(term.semester);
      setTotalPeriods(duplicateCourse.totalPeriods);
      setWeeklySlots(
        duplicateCourse.weeklySlots.length > 0
          ? duplicateCourse.weeklySlots.map((s) => ({
              id: createId('slot'),
              dayOfWeek: s.dayOfWeek,
              room: s.room,
              shift: s.shift,
              startPeriod: s.startPeriod,
              endPeriod: s.endPeriod,
              startTime: s.startTime,
              endTime: s.endTime,
              periodCount: s.periodCount,
              startDate: today,
              endDate: '',
            }))
          : [makeDefaultSlot(getDayOfWeek(today), today)]
      );
      const timer = window.setTimeout(() => {
        const input = classNameInputRef.current;
        if (input) {
          input.focus();
          input.select();
        }
      }, 60);
      return () => window.clearTimeout(timer);
    } else {
      const today = getTodayISO();
      const term = inferAcademicTerm(today);
      const resolvedYear =
        availableAcademicYears.length > 0
          ? availableAcademicYears.includes(term.academicYear)
            ? term.academicYear
            : availableAcademicYears[0]
          : '';
      setSchoolId(schools[0]?.id ?? '');
      setScheduleType('fixed');
      setSubjectId('');
      setName('');
      setClassName('');
      setStartDate(today);
      setAcademicYear(resolvedYear);
      setSemester(term.semester);
      setTotalPeriods(45);
      setWeeklySlots([makeDefaultSlot(getDayOfWeek(today), today)]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingCourse, duplicateCourse]);

  useEffect(() => {
    if (!open || isEditing) return;
    if (!schoolId && schools.length > 0) {
      setSchoolId(schools[0].id);
    }
    if (!academicYear && availableAcademicYears.length > 0) {
      setAcademicYear(availableAcademicYears[0]);
    }
  }, [open, isEditing, schoolId, academicYear, schools, availableAcademicYears]);

  const applySubjectSelection = (nextSubj: Subject | null) => {
    if (!nextSubj) {
      setSubjectId('');
      if (!isEditing) setName('');
      return;
    }
    setSubjectId(nextSubj.id);
    setName(nextSubj.name);
    if (!isEditing && nextSubj.defaultPeriods && nextSubj.defaultPeriods > 0) {
      setTotalPeriods(nextSubj.defaultPeriods);
    }
  };

  const composedClassCode = useMemo(
    () => composeClassCode(className, selectedSubject?.code),
    [className, selectedSubject?.code]
  );

  const handleSaveQuickSubject = () => {
    const cleanName = formatSubjectName(quickSubjName);
    const cleanCode = formatSubjectCode(quickSubjCode);
    const key = normalizeSubjectKey(cleanName);
    if (!cleanName || !key) {
      setQuickSubjError('Vui lòng nhập tên môn học.');
      return;
    }
    const existingMatch = subjects.find((s) => normalizeSubjectKey(s.name) === key);
    if (existingMatch) {
      setQuickSubjError(`Môn "${existingMatch.name}" đã có trong danh mục.`);
      return;
    }
    let parsedPeriods: number | undefined;
    if (quickSubjPeriods.trim()) {
      const n = Number(quickSubjPeriods.trim());
      if (!Number.isFinite(n) || n < 1 || n > 500) {
        setQuickSubjError('Số tiết mặc định phải từ 1 đến 500.');
        return;
      }
      parsedPeriods = Math.round(n);
    }

    const created = onQuickAddSubject({
      name: cleanName,
      code: cleanCode || undefined,
      defaultPeriods: parsedPeriods,
    });
    if (!created) return;

    applySubjectSelection(created);
    setQuickAddOpen(false);
    setQuickSubjName('');
    setQuickSubjCode('');
    setQuickSubjPeriods('');
    setQuickSubjError(null);
    setError(null);
  };

  const handleMainStartDateChange = (nextDate: string) => {
    const prevDate = startDate;
    setStartDate(nextDate);
    if (nextDate) {
      const inferred = inferAcademicTerm(nextDate);
      if (availableAcademicYears.includes(inferred.academicYear)) {
        setAcademicYear(inferred.academicYear);
      }
      setSemester(inferred.semester);
    }
    setWeeklySlots((prev) =>
      prev.map((sl) => {
        if (!sl.startDate || sl.startDate === prevDate || sl.startDate < nextDate) {
          return { ...sl, startDate: nextDate };
        }
        return sl;
      })
    );
  };

  const missingSchool = schools.length === 0;
  const missingYear = availableAcademicYears.length === 0 && !academicYear.trim();
  const isMissingPrereqs = !isEditing && (missingSchool || missingYear);

  const handleUpdateSlotShift = (slotId: string, shiftVal: ShiftTimeValue) => {
    setWeeklySlots((prev) =>
      prev.map((sl) => (sl.id === slotId ? { ...sl, ...shiftVal } : sl))
    );
  };

  const handleAddSlot = () => {
    const usedDays = new Set(weeklySlots.map((s) => s.dayOfWeek));
    const nextDay = DAY_OF_WEEK_LABELS.find((d) => !usedDays.has(d.value))?.value ?? 1;
    setWeeklySlots((prev) => [...prev, makeDefaultSlot(nextDay, startDate)]);
  };

  const normalizedSlots = useMemo(
    () =>
      weeklySlots.map((sl) => ({
        ...sl,
        startDate: sl.startDate && sl.startDate > startDate ? sl.startDate : undefined,
        endDate: sl.endDate && sl.endDate.trim() ? sl.endDate.trim() : undefined,
      })),
    [weeklySlots, startDate]
  );

  const preview = useMemo(() => {
    if (isEditing || normalizedSlots.length === 0 || totalPeriods <= 0 || !startDate) return null;
    const list = generateSessions(
      {
        id: 'preview',
        schoolId,
        scheduleType,
        name: name || 'Môn',
        classCode: composedClassCode || 'LOP',
      },
      startDate,
      totalPeriods,
      normalizedSlots
    );
    const last = list[list.length - 1];
    const generatedPeriods = list.reduce((sum, s) => sum + s.periodCount, 0);
    return {
      sessionCount: list.length,
      endDate: last?.date,
      lastPeriods: last?.periodCount,
      generatedPeriods,
    };
  }, [isEditing, normalizedSlots, totalPeriods, startDate, schoolId, scheduleType, name, composedClassCode]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedName = selectedSubject?.name ?? name.trim();
    const cleanClassName = formatClassName(className);
    const finalClassCode = composeClassCode(cleanClassName, selectedSubject?.code);

    if (!resolvedName) {
      setError('Vui lòng chọn môn học.');
      return;
    }
    if (!cleanClassName || !finalClassCode) {
      setError('Vui lòng nhập tên lớp.');
      return;
    }
    if (!schoolId) {
      setError('Vui lòng chọn trường dạy.');
      return;
    }
    if (!Number.isFinite(totalPeriods) || totalPeriods < 1) {
      setError('Tổng số tiết phải lớn hơn 0.');
      return;
    }
    if (!isEditing && weeklySlots.length === 0) {
      setError('Vui lòng thêm ít nhất 1 buổi học trong tuần.');
      return;
    }

    const cleanYear = normalizeAcademicYear(academicYear);
    if (!cleanYear) {
      setError('Vui lòng chọn hoặc nhập năm học.');
      return;
    }

    if (isEditing && editingCourse) {
      onSaveEditMeta({
        ...editingCourse,
        subjectId: subjectId || undefined,
        schoolId,
        scheduleType,
        name: resolvedName,
        className: cleanClassName,
        classCode: finalClassCode,
        academicYear: cleanYear,
        semester,
        totalPeriods: Math.round(totalPeriods),
      });
      onClose();
    } else {
      const ok = onSaveCreate({
        id: createId('course'),
        ...(subjectId ? { subjectId } : {}),
        schoolId,
        scheduleType,
        name: resolvedName,
        className: cleanClassName,
        classCode: finalClassCode,
        academicYear: cleanYear,
        semester,
        startDate,
        totalPeriods: Math.round(totalPeriods),
        weeklySlots: normalizedSlots,
        createdAt: new Date().toISOString(),
      });
      if (ok) onClose();
    }
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={
        isEditing
          ? 'Sửa thông tin lớp học'
          : isDuplicating
          ? 'Nhân bản lớp học'
          : 'Thêm lớp học mới'
      }
      subtitle={
        isEditing
          ? 'Để đổi lịch dạy các buổi còn lại, hãy dùng "Điều chỉnh lịch từ ngày..."'
          : isDuplicating
          ? 'Đã điền sẵn thông tin từ lớp gốc và đặt lại tiến độ về 0 tiết.'
          : 'Hệ thống tự động rải lịch từ ngày bắt đầu đến đủ tổng số tiết.'
      }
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
            form="course-form"
            disabled={isMissingPrereqs}
            className="min-h-[46px] flex-[1.5] rounded-xl bg-blue-600 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            {isEditing ? 'Lưu thay đổi' : 'Tạo & rải lịch'}
          </button>
        </div>
      }
    >
      <form id="course-form" onSubmit={handleSubmit} className="space-y-4">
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
                . Vui lòng thêm ở Tab 4 (Cài đặt) trước khi tạo lớp học.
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

        {/* School selector */}
        <label className="block">
          <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-[#A1A1AA]">
            Trường dạy
          </span>
          <select
            value={schoolId}
            disabled={schools.length === 0}
            onChange={(e) => setSchoolId(e.target.value)}
            className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60"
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

        {/* Independent Schedule Type Toggle */}
        <div>
          <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-[#A1A1AA]">
            Kiểu lịch
          </span>
          <div className="grid grid-cols-2 rounded-2xl border border-slate-200/70 dark:border-white/10 bg-slate-200/55 dark:bg-[#1C1C1E]/65 p-1">
            <button
              type="button"
              onClick={() => setScheduleType('fixed')}
              className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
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
              className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                scheduleType === 'visiting'
                  ? 'bg-white dark:bg-[#3A3A3C] text-blue-600 dark:text-blue-400 shadow-sm'
                  : 'text-slate-600 dark:text-[#A1A1AA]'
              }`}
            >
              Thỉnh giảng
            </button>
          </div>
        </div>

        {/* Subject Select + Inline Quick-Add */}
        <div className="space-y-2">
          <span className="block text-xs font-medium text-slate-700 dark:text-[#A1A1AA]">
            Môn học
          </span>
          <div className="flex items-center gap-2">
            <select
              value={subjectId}
              aria-label="Chọn môn học"
              onChange={(e) => {
                const nextId = e.target.value;
                const found = subjects.find((s) => s.id === nextId) ?? null;
                applySubjectSelection(found);
                if (error) setError(null);
              }}
              className="min-w-0 flex-1 min-h-[44px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              {isEditing && !subjectId && name ? (
                <option value="">{name} (chưa gắn danh mục)</option>
              ) : (
                <option value="">
                  {sortedSubjects.length === 0 ? '-- Chưa có môn học --' : '-- Chọn môn học --'}
                </option>
              )}
              {sortedSubjects.map((subj) => (
                <option key={subj.id} value={subj.id}>
                  {subj.name}
                  {subj.code ? ` (${subj.code})` : ''}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => {
                setQuickAddOpen((v) => !v);
                setQuickSubjError(null);
              }}
              className={`inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl border px-2.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                quickAddOpen
                  ? 'border-slate-300 dark:border-[#3F3F42] bg-slate-100 dark:bg-[#3A3A3C] text-slate-700 dark:text-[#F4F4F5]'
                  : 'border-blue-200 dark:border-blue-500/40 bg-blue-50/80 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-500/25'
              }`}
            >
              {quickAddOpen ? (
                <X className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <Plus className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>
                {quickAddOpen ? (
                  'Đóng'
                ) : (
                  <>
                    Thêm môn<span className="hidden min-[380px]:inline"> mới</span>
                  </>
                )}
              </span>
            </button>
          </div>

          {selectedSubject && (selectedSubject.code || selectedSubject.defaultPeriods) && !quickAddOpen && (
            <p className="text-[11px] text-slate-500 dark:text-[#A1A1AA] tabular-nums">
              Gợi ý môn:
              {selectedSubject.code ? ` Mã ${selectedSubject.code}` : ''}
              {selectedSubject.code && selectedSubject.defaultPeriods ? ' ·' : ''}
              {selectedSubject.defaultPeriods ? ` Mặc định ${selectedSubject.defaultPeriods} tiết` : ''}
            </p>
          )}

          {quickAddOpen && (
            <div className="rounded-2xl border border-blue-200/80 dark:border-blue-500/30 bg-blue-50/50 dark:bg-blue-950/25 p-3 space-y-2.5 animate-fade-in">
              <div className="text-xs font-semibold text-blue-900 dark:text-blue-200">
                Thêm nhanh môn học mới
              </div>
              {quickSubjError && (
                <p className="text-[11.5px] font-medium text-rose-600 dark:text-rose-400">
                  {quickSubjError}
                </p>
              )}
              <input
                type="text"
                placeholder="Tên môn học (VD: Lập trình Web) *"
                value={quickSubjName}
                onChange={(e) => {
                  setQuickSubjName(e.target.value);
                  if (quickSubjError) setQuickSubjError(null);
                }}
                className="w-full min-h-[38px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="Mã môn (VD: LTW)"
                  value={quickSubjCode}
                  onChange={(e) => {
                    setQuickSubjCode(e.target.value.toUpperCase());
                    if (quickSubjError) setQuickSubjError(null);
                  }}
                  className="w-full min-h-[38px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2.5 text-xs font-semibold uppercase text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none"
                />
                <input
                  type="number"
                  min={1}
                  max={500}
                  placeholder="Số tiết mặc định"
                  value={quickSubjPeriods}
                  onChange={(e) => {
                    setQuickSubjPeriods(e.target.value);
                    if (quickSubjError) setQuickSubjError(null);
                  }}
                  className="w-full min-h-[38px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2.5 text-xs tabular-nums text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setQuickAddOpen(false);
                    setQuickSubjError(null);
                  }}
                  className="min-h-[34px] rounded-lg px-2.5 text-xs font-medium text-slate-600 dark:text-[#A1A1AA] hover:bg-white/70 dark:hover:bg-[#3A3A3C] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={handleSaveQuickSubject}
                  className="min-h-[34px] rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
                >
                  Lưu &amp; chọn môn
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Class Name + Total Periods & Auto ClassCode Preview */}
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-[#A1A1AA]">
                Tên lớp <span className="text-rose-500">*</span>
              </span>
              <input
                ref={classNameInputRef}
                type="text"
                placeholder="VD: 25ĐH7B"
                value={className}
                onChange={(e) => {
                  setClassName(e.target.value.toLocaleUpperCase('vi'));
                  if (error) setError(null);
                }}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm font-semibold text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-[#A1A1AA]">
                Tổng số tiết
              </span>
              <input
                type="number"
                min={1}
                max={500}
                value={totalPeriods}
                onChange={(e) => setTotalPeriods(Number(e.target.value))}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm tabular-nums text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </label>
          </div>

          <div className="rounded-xl border border-slate-200/80 dark:border-white/10 bg-slate-50/90 dark:bg-[#1C1C1E]/70 px-3 py-2 space-y-0.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-slate-500 dark:text-[#A1A1AA]">
                Mã lớp học tự động:
              </span>
              <span className="font-mono text-sm font-bold text-blue-600 dark:text-blue-400 break-all">
                {composedClassCode || '—'}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-[#A1A1AA] leading-snug">
              {selectedSubject
                ? selectedSubject.code
                  ? `Ghép theo cú pháp {tên lớp}-{mã môn}: ${formatClassName(className) || '{tên lớp}'}-${selectedSubject.code}`
                  : `Môn "${selectedSubject.name}" chưa đặt mã môn — có thể thêm mã môn trong Cài đặt → Quản lý môn học.`
                : 'Chọn môn học và nhập tên lớp để xem trước mã lớp học.'}
            </p>
          </div>
        </div>

        {/* Start Date (create only) */}
        {!isEditing && (
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-[#A1A1AA]">
              Ngày bắt đầu
            </span>
            <input
              type="date"
              value={startDate}
              onChange={(e) => handleMainStartDateChange(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm tabular-nums text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </label>
        )}

        {/* Academic Year & Semester */}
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

        {/* Weekly Slots (create only) */}
        {!isEditing && (
          <div className="space-y-3 pt-1">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800 dark:text-[#F4F4F5]">
                Khung giờ trong tuần ({weeklySlots.length} buổi/tuần)
              </span>
              <button
                type="button"
                onClick={handleAddSlot}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400 cursor-pointer py-1"
              >
                <Plus className="h-3.5 w-3.5" />
                Thêm buổi trong tuần
              </button>
            </div>

            <div className="space-y-3">
              {weeklySlots.map((slot, index) => (
                <div
                  key={slot.id}
                  className="rounded-2xl border border-slate-200/75 dark:border-white/10 bg-white/55 dark:bg-[#1C1C1E]/60 p-3 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-600 dark:text-[#F4F4F5]">
                      Buổi tuần #{index + 1}
                    </span>
                    {weeklySlots.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setWeeklySlots((prev) => prev.filter((s) => s.id !== slot.id))
                        }
                        aria-label="Xóa buổi trong tuần"
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 dark:text-[#A1A1AA] hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="block">
                      <span className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA]">
                        Thứ trong tuần
                      </span>
                      <select
                        value={slot.dayOfWeek}
                        onChange={(e) =>
                          setWeeklySlots((prev) =>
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
                      <span className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA]">
                        Phòng học
                      </span>
                      <input
                        type="text"
                        placeholder="VD: A204"
                        value={slot.room}
                        onChange={(e) =>
                          setWeeklySlots((prev) =>
                            prev.map((s) =>
                              s.id === slot.id ? { ...s, room: e.target.value } : s
                            )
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
                        min={startDate}
                        value={slot.startDate || startDate}
                        onChange={(e) => {
                          const nextVal = e.target.value || startDate;
                          setWeeklySlots((prev) =>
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
                              setWeeklySlots((prev) =>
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
                        min={slot.startDate || startDate}
                        value={slot.endDate || ''}
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          setWeeklySlots((prev) =>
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
                    onChange={(next) => handleUpdateSlotShift(slot.id, next)}
                  />
                </div>
              ))}
            </div>

            {preview && preview.endDate && (
              <div
                className={`rounded-xl px-3.5 py-2.5 text-xs tabular-nums ${
                  preview.generatedPeriods < totalPeriods
                    ? 'bg-amber-50 dark:bg-amber-950/35 text-amber-800 dark:text-amber-200'
                    : 'bg-blue-50/80 dark:bg-blue-950/35 text-blue-800 dark:text-blue-200'
                }`}
              >
                Dự kiến sinh <strong>{preview.sessionCount} buổi dạy</strong> ({preview.generatedPeriods}/{totalPeriods} tiết) · Kết thúc ngày{' '}
                <strong>{formatFullDate(preview.endDate)}</strong> (buổi cuối {preview.lastPeriods} tiết).
                {preview.generatedPeriods < totalPeriods && (
                  <span className="block mt-1">
                    Chưa đủ {totalPeriods} tiết do giới hạn &ldquo;Đến ngày&rdquo; của các buổi. Hãy nới rộng ngày kết thúc hoặc thêm buổi khác.
                  </span>
                )}
              </div>
            )}
          </div>
        )}
      </form>
    </BottomSheet>
  );
};
