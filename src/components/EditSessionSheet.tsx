import React, { useEffect, useState } from 'react';
import { CalendarOff, Eye, RotateCcw, Trash2 } from 'lucide-react';
import type { Course, School, SemesterType, SessionStatus, TeachingSession } from '../types/schedule';
import {
  formatTermShort,
  getCourseAcademicTerm,
  getSemesterLabel,
  inferAcademicTerm,
  normalizeAcademicYear,
} from '../utils/academic';
import { formatFullDate } from '../utils/date';
import { formatPeriodLabel, SHIFT_MAP } from '../utils/periods';
import { isSessionElapsed, isSessionTaught } from '../utils/scheduleEngine';
import { useHistoryLayer } from '../hooks/useHistoryNavigation';
import { AcademicTermPicker } from './AcademicTermPicker';
import { BottomSheet } from './BottomSheet';
import { ShiftPeriodPicker, type ShiftTimeValue } from './ShiftPeriodPicker';

interface EditSessionSheetProps {
  open: boolean;
  onClose: () => void;
  session: TeachingSession | null;
  school?: School;
  course?: Course;
  availableAcademicYears: string[];
  onSaveSession: (updated: TeachingSession, rebalanceCourse: boolean) => boolean;
  onOpenOffMakeup: (sessionId: string) => void;
  onRestoreOff: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => void;
  onAddAcademicYear?: (year: string) => void;
  readOnly?: boolean;
}

export const EditSessionSheet: React.FC<EditSessionSheetProps> = ({
  open,
  onClose,
  session,
  school,
  course,
  availableAcademicYears,
  onSaveSession,
  onOpenOffMakeup,
  onRestoreOff,
  onDeleteSession,
  onAddAcademicYear,
  readOnly = false,
}) => {
  const [date, setDate] = useState('');
  const [room, setRoom] = useState('');
  const [note, setNote] = useState('');
  const [status, setStatus] = useState<SessionStatus>('scheduled');
  const [academicYear, setAcademicYear] = useState('');
  const [semester, setSemester] = useState<SemesterType>('hk1');
  const [shiftVal, setShiftVal] = useState<ShiftTimeValue>({
    shift: 'morning',
    startPeriod: 1,
    endPeriod: 5,
    startTime: '07:30',
    endTime: '11:00',
    periodCount: 5,
  });
  const [confirmDelete, setConfirmDelete] = useState(false);

  useHistoryLayer(open && !readOnly && confirmDelete, () => setConfirmDelete(false), {
    priority: 10,
  });

  useEffect(() => {
    if (!open || !session) return;
    const inferred = course
      ? getCourseAcademicTerm(course)
      : inferAcademicTerm(session.date);
    setDate(session.date);
    setRoom(session.room);
    setNote(session.note ?? '');
    setStatus(
      session.status === 'off'
        ? 'off'
        : isSessionTaught(session)
        ? 'completed'
        : 'scheduled'
    );
    setAcademicYear(session.academicYear?.trim() || inferred.academicYear);
    setSemester(session.semester || inferred.semester);
    setShiftVal({
      shift: session.shift,
      startPeriod: session.startPeriod,
      endPeriod: session.endPeriod,
      startTime: session.startTime,
      endTime: session.endTime,
      periodCount: session.periodCount,
    });
    setConfirmDelete(false);
  }, [open, session, course]);

  if (!session) return null;

  const isOff = session.status === 'off';
  const periodChanged = shiftVal.periodCount !== session.periodCount;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    const resolvedTerm = course
      ? getCourseAcademicTerm(course)
      : {
          academicYear:
            normalizeAcademicYear(academicYear) || inferAcademicTerm(date).academicYear,
          semester,
        };
    const nextStatus = isOff ? 'off' : status;
    const elapsedAfterEdit = isSessionElapsed({ date, endTime: shiftVal.endTime });
    const updated: TeachingSession = {
      ...session,
      date,
      room: room.trim(),
      note: note.trim() || undefined,
      status: nextStatus,
      manualUntaught:
        nextStatus === 'scheduled' && elapsedAfterEdit ? true : undefined,
      academicYear: resolvedTerm.academicYear,
      semester: resolvedTerm.semester,
      shift: shiftVal.shift,
      startPeriod: shiftVal.startPeriod,
      endPeriod: shiftVal.endPeriod,
      periodCount: shiftVal.periodCount,
      startTime: shiftVal.startTime,
      endTime: shiftVal.endTime,
    };
    const ok = onSaveSession(updated, Boolean(course && !isOff && periodChanged));
    if (ok) onClose();
  };

  const termBadge = formatTermShort(
    course ? getCourseAcademicTerm(course).academicYear : academicYear,
    course ? getCourseAcademicTerm(course).semester : semester
  );

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      historyPriority={5}
      zIndexClass="z-[52]"
      disableEscape={confirmDelete}
      title={session.courseName}
      subtitle={`${session.classCode} · ${school?.name ?? ''}${
        session.scheduleType === 'fixed' ? ' · Cố định' : ' · Thỉnh giảng'
      }${termBadge ? ` · ${termBadge}` : ''}`}
      footer={
        readOnly ? (
          <button
            type="button"
            onClick={onClose}
            className="min-h-[46px] w-full rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white/80 dark:bg-[#3A3A3C] text-sm font-semibold text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#48484A] cursor-pointer"
          >
            Đóng
          </button>
        ) : (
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
              form="edit-session-form"
              className="min-h-[46px] flex-[1.5] rounded-xl bg-blue-600 text-sm font-semibold text-white hover:bg-blue-700 cursor-pointer"
            >
              Lưu buổi dạy
            </button>
          </div>
        )
      }
    >
      <form id="edit-session-form" onSubmit={handleSubmit} className="space-y-4">
        {readOnly && (
          <div className="rounded-xl border border-amber-200/80 dark:border-amber-500/30 bg-amber-50/80 dark:bg-amber-500/15 px-3 py-2.5 flex items-center gap-2 text-xs font-medium text-amber-800 dark:text-amber-200">
            <Eye className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Chế độ chỉ xem — Không thể chỉnh sửa hoặc xóa buổi dạy này.</span>
          </div>
        )}

        {isOff && (
          <div
            className={`rounded-xl border p-3 flex flex-wrap items-center justify-between gap-2 ${
              session.makeupStatus === 'pending'
                ? 'border-amber-300 dark:border-amber-500/40 bg-amber-50/85 dark:bg-amber-950/35'
                : 'border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/30'
            }`}
          >
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                {session.makeupStatus === 'pending' && (
                  <span className="inline-flex items-center rounded-md border border-amber-300/90 bg-amber-100 px-1.5 py-0.5 text-[10.5px] font-bold text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/20 dark:text-amber-300">
                    Chờ xếp bù
                  </span>
                )}
                <p
                  className={`text-xs ${
                    session.makeupStatus === 'pending'
                      ? 'text-amber-900 dark:text-amber-200'
                      : 'text-rose-700 dark:text-rose-300'
                  }`}
                >
                  Buổi này đang ở trạng thái <strong>Nghỉ</strong> (không tính tiết).
                  {session.makeupDate && (
                    <>
                      {' '}
                      Đã xếp bù ngày{' '}
                      <strong className="tabular-nums">{formatFullDate(session.makeupDate)}</strong>.
                    </>
                  )}
                </p>
              </div>
            </div>
            {!readOnly && (
              <div className="flex items-center gap-1.5 shrink-0">
                {session.makeupStatus === 'pending' && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenOffMakeup(session.id);
                    }}
                    className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg bg-amber-500 px-3 text-xs font-semibold text-white shadow-xs hover:bg-amber-600 cursor-pointer"
                  >
                    Xếp bù
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onRestoreOff(session.id);
                    onClose();
                  }}
                  className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg bg-white dark:bg-[#2C2C2E] border border-rose-200 dark:border-rose-800 px-2.5 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-[#3A3A3C] cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Khôi phục
                </button>
              </div>
            )}
          </div>
        )}

        {/* Date + Room */}
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-[#A1A1AA]">
              Ngày dạy
            </span>
            {readOnly ? (
              <div className="flex min-h-[44px] items-center rounded-xl border border-slate-200/80 dark:border-[#3F3F42] bg-slate-50/80 dark:bg-[#3A3A3C]/60 px-3 text-sm tabular-nums text-slate-900 dark:text-[#F4F4F5]">
                {formatFullDate(date)}
              </div>
            ) : (
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm tabular-nums text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            )}
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-[#A1A1AA]">
              Phòng học
            </span>
            <input
              type="text"
              placeholder={readOnly ? 'Chưa ghi phòng' : 'VD: A204'}
              value={room}
              disabled={readOnly}
              onChange={(e) => setRoom(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-80 disabled:bg-slate-50/80 dark:disabled:bg-[#3A3A3C]/60"
            />
          </label>
        </div>

        {/* Academic Year & Semester */}
        {!course && (
          readOnly ? (
            <div className="rounded-xl border border-slate-200/80 dark:border-[#3F3F42] bg-slate-50/80 dark:bg-[#3A3A3C]/60 px-3 py-2.5 text-xs font-medium text-slate-700 dark:text-[#F4F4F5] tabular-nums">
              Năm học {academicYear} · {getSemesterLabel(semester)}
            </div>
          ) : (
            <AcademicTermPicker
              academicYear={academicYear}
              semester={semester}
              availableYears={availableAcademicYears}
              onAddAcademicYear={onAddAcademicYear}
              onChange={({ academicYear: nextYear, semester: nextSem }) => {
                setAcademicYear(nextYear);
                setSemester(nextSem);
              }}
              compact
            />
          )
        )}

        {/* Shift & Period */}
        <div className="space-y-1.5">
          <span className="block text-xs font-medium text-slate-700 dark:text-[#A1A1AA]">
            Ca dạy &amp; Tiết học
          </span>
          {readOnly ? (
            <div className="rounded-2xl border border-slate-200/75 dark:border-white/10 bg-slate-50/75 dark:bg-[#1C1C1E]/60 px-3.5 py-3 text-xs tabular-nums text-slate-700 dark:text-[#F4F4F5]">
              <span className="font-semibold">{SHIFT_MAP[shiftVal.shift].label}</span>
              <span className="mx-1.5 text-slate-400" aria-hidden="true">·</span>
              <span>{formatPeriodLabel(shiftVal.startPeriod, shiftVal.endPeriod)}</span>
              <span className="mx-1.5 text-slate-400" aria-hidden="true">·</span>
              <span className="font-semibold text-blue-600 dark:text-blue-400">
                {shiftVal.periodCount} tiết
              </span>
              <span className="mx-1.5 text-slate-400" aria-hidden="true">·</span>
              <span>
                {shiftVal.startTime}–{shiftVal.endTime}
              </span>
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200/75 dark:border-white/10 bg-white/55 dark:bg-[#1C1C1E]/60 p-3">
              <ShiftPeriodPicker value={shiftVal} onChange={setShiftVal} />
            </div>
          )}
          {!readOnly && course && !isOff && periodChanged && (
            <p className="text-[11px] text-blue-600 dark:text-blue-400">
              Hệ thống sẽ tự động tính lại số tiết lũy kế và cân chỉnh buổi cuối cùng để tổng số tiết của môn vẫn khớp {course.totalPeriods} tiết.
            </p>
          )}
        </div>

        {/* Status toggle (if not off) */}
        {!isOff && (
          <div>
            <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-[#A1A1AA]">
              Trạng thái buổi dạy
            </span>
            {readOnly ? (
              <div className="rounded-xl border border-slate-200/80 dark:border-[#3F3F42] bg-slate-50/80 dark:bg-[#3A3A3C]/60 px-3 py-2.5 text-xs font-semibold">
                <span
                  className={
                    status === 'completed'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-700 dark:text-[#F4F4F5]'
                  }
                >
                  {status === 'completed' ? 'Đã dạy xong' : 'Chưa dạy'}
                </span>
              </div>
            ) : (
              <div className="grid grid-cols-2 rounded-2xl border border-slate-200/70 dark:border-white/10 bg-slate-200/55 dark:bg-[#1C1C1E]/65 p-1">
                <button
                  type="button"
                  onClick={() => setStatus('scheduled')}
                  className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    status === 'scheduled'
                      ? 'bg-white dark:bg-[#3A3A3C] text-slate-900 dark:text-[#F4F4F5] shadow-sm'
                      : 'text-slate-500 dark:text-[#A1A1AA]'
                  }`}
                >
                  Chưa dạy
                </button>
                <button
                  type="button"
                  onClick={() => setStatus('completed')}
                  className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    status === 'completed'
                      ? 'bg-white dark:bg-[#3A3A3C] text-emerald-600 dark:text-emerald-400 shadow-sm'
                      : 'text-slate-500 dark:text-[#A1A1AA]'
                  }`}
                >
                  Đã dạy xong
                </button>
              </div>
            )}
          </div>
        )}

        {/* Quick Lesson Note */}
        <label className="block">
          <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-[#A1A1AA]">
            Ghi chú bài giảng
          </span>
          <textarea
            rows={2}
            placeholder={readOnly ? 'Không có ghi chú' : 'Nội dung đã dạy, dặn dò sinh viên...'}
            value={note}
            disabled={readOnly}
            onChange={(e) => setNote(e.target.value)}
            className="w-full rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 py-2.5 text-sm text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 resize-none disabled:opacity-80 disabled:bg-slate-50/80 dark:disabled:bg-[#3A3A3C]/60"
          />
        </label>

        {/* Actions: Report Off + Auto Makeup / Delete */}
        {!readOnly && (
          <div className="border-t border-slate-100 dark:border-[#3F3F42] pt-3 flex flex-wrap items-center justify-between gap-2">
            {!isOff ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenOffMakeup(session.id);
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30 px-3 text-xs font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/50 cursor-pointer"
              >
                <CalendarOff className="h-4 w-4" />
                Nghỉ / Dời lịch
              </button>
            ) : (
              <span />
            )}

            {!confirmDelete ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex min-h-[40px] items-center gap-1 rounded-xl px-3 text-xs font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40 cursor-pointer"
              >
                <Trash2 className="h-4 w-4" />
                Xóa buổi
              </button>
            ) : (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="min-h-[34px] rounded-lg px-2 text-xs text-slate-500 dark:text-[#A1A1AA] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onDeleteSession(session.id);
                    onClose();
                  }}
                  className="min-h-[34px] rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer"
                >
                  Xác nhận xóa
                </button>
              </div>
            )}
          </div>
        )}
      </form>
    </BottomSheet>
  );
};
