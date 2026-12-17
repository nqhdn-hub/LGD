import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BookOpen, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { useHistoryLayer } from '../hooks/useHistoryNavigation';
import type { Course, Subject } from '../types/schedule';
import {
  doesCourseMatchSubjectForSync,
  formatSubjectCode,
  formatSubjectName,
  normalizeSubjectKey,
} from '../utils/subjects';
import { normalizeSearchText } from '../utils/string';
import { BottomSheet } from './BottomSheet';

interface SubjectManagerSheetProps {
  open: boolean;
  onClose: () => void;
  subjects: Subject[];
  courses: Course[];
  onCreateSubject: (input: { name: string; code?: string; defaultPeriods?: number }) => Subject | null;
  onUpdateSubject: (updated: Subject) => boolean;
  onDeleteSubject: (subjectId: string) => void;
}

export const SubjectManagerSheet: React.FC<SubjectManagerSheetProps> = ({
  open,
  onClose,
  subjects,
  courses,
  onCreateSubject,
  onUpdateSubject,
  onDeleteSubject,
}) => {
  const [nameInput, setNameInput] = useState('');
  const [codeInput, setCodeInput] = useState('');
  const [periodsInput, setPeriodsInput] = useState('');
  const [editingSubjectId, setEditingSubjectId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [error, setError] = useState<string | null>(null);

  useHistoryLayer(open && confirmDeleteId !== null, () => setConfirmDeleteId(null), {
    priority: 12,
  });

  useEffect(() => {
    if (!open) return;
    setNameInput('');
    setCodeInput('');
    setPeriodsInput('');
    setEditingSubjectId(null);
    setConfirmDeleteId(null);
    setSearchQuery('');
    setError(null);
  }, [open]);

  const linkedCoursesBySubjectId = useMemo(() => {
    const map = new Map<string, Course[]>();
    for (const s of subjects) {
      const matched = courses.filter((c) =>
        doesCourseMatchSubjectForSync(c, {
          subjectId: s.id,
          newSubjectName: s.name,
          oldSubjectCode: s.code,
        })
      );
      if (matched.length > 0) {
        map.set(s.id, matched);
      }
    }
    return map;
  }, [courses, subjects]);

  const sortedSubjects = useMemo(() => {
    const qNorm = normalizeSearchText(searchQuery);
    return [...subjects]
      .filter((s) => {
        if (!qNorm) return true;
        return (
          normalizeSearchText(s.name).includes(qNorm) ||
          normalizeSearchText(s.code ?? '').includes(qNorm)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  }, [subjects, searchQuery]);

  const resetForm = () => {
    setNameInput('');
    setCodeInput('');
    setPeriodsInput('');
    setEditingSubjectId(null);
    setError(null);
  };

  const handleStartEdit = (subj: Subject) => {
    setConfirmDeleteId(null);
    setEditingSubjectId(subj.id);
    setNameInput(subj.name);
    setCodeInput(subj.code ?? '');
    setPeriodsInput(subj.defaultPeriods ? String(subj.defaultPeriods) : '');
    setError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = formatSubjectName(nameInput);
    const cleanCode = formatSubjectCode(codeInput);
    const key = normalizeSubjectKey(cleanName);

    if (!cleanName || !key) {
      setError('Vui lòng nhập tên môn học.');
      return;
    }

    const duplicate = subjects.find(
      (s) => s.id !== editingSubjectId && normalizeSubjectKey(s.name) === key
    );
    if (duplicate) {
      setError(`Môn học "${duplicate.name}" đã tồn tại trong danh mục.`);
      return;
    }

    let parsedPeriods: number | undefined;
    if (periodsInput.trim()) {
      const n = Number(periodsInput.trim());
      if (!Number.isFinite(n) || n < 1 || n > 500) {
        setError('Số tiết mặc định phải từ 1 đến 500.');
        return;
      }
      parsedPeriods = Math.round(n);
    }

    if (editingSubjectId) {
      const existing = subjects.find((s) => s.id === editingSubjectId);
      if (!existing) {
        resetForm();
        return;
      }
      const ok = onUpdateSubject({
        ...existing,
        name: cleanName,
        code: cleanCode || undefined,
        defaultPeriods: parsedPeriods,
      });
      if (ok) {
        resetForm();
      }
    } else {
      const created = onCreateSubject({
        name: cleanName,
        code: cleanCode || undefined,
        defaultPeriods: parsedPeriods,
      });
      if (created) {
        resetForm();
      }
    }
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Quản lý môn học"
      subtitle={`${subjects.length} môn học trong danh mục gốc`}
      historyPriority={5}
      disableEscape={confirmDeleteId !== null}
      footer={
        <button
          type="button"
          onClick={onClose}
          className="min-h-[44px] w-full rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white/80 dark:bg-[#3A3A3C] text-sm font-semibold text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#48484A] cursor-pointer"
        >
          Đóng
        </button>
      }
    >
      <div className="space-y-4">
        {/* Add / Edit Subject Form */}
        <form
          onSubmit={handleSubmit}
          className="rounded-2xl border border-slate-200/80 dark:border-white/12 bg-white/70 dark:bg-[#1C1C1E]/65 p-3 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-800 dark:text-[#F4F4F5]">
              {editingSubjectId ? 'Chỉnh sửa môn học' : 'Thêm môn học mới'}
            </span>
            {editingSubjectId && (
              <button
                type="button"
                onClick={resetForm}
                className="text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5] cursor-pointer"
              >
                Hủy sửa
              </button>
            )}
          </div>

          {error && (
            <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <label className="block">
            <span className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-[#A1A1AA]">
              Tên môn học <span className="text-rose-500">*</span>
            </span>
            <input
              type="text"
              placeholder="VD: Lập trình Web cơ bản"
              value={nameInput}
              onChange={(e) => {
                setNameInput(e.target.value);
                if (error) setError(null);
              }}
              className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </label>

          <div className="grid grid-cols-2 gap-2.5">
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-[#A1A1AA]">
                Mã môn học
              </span>
              <input
                type="text"
                placeholder="VD: XLAT"
                value={codeInput}
                onChange={(e) => {
                  setCodeInput(e.target.value.toLocaleUpperCase('vi'));
                  if (error) setError(null);
                }}
                className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm font-semibold uppercase text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-[#A1A1AA]">
                Số tiết mặc định
              </span>
              <input
                type="number"
                min={1}
                max={500}
                placeholder="VD: 45"
                value={periodsInput}
                onChange={(e) => {
                  setPeriodsInput(e.target.value);
                  if (error) setError(null);
                }}
                className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm tabular-nums text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </label>
          </div>

          <button
            type="submit"
            className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 active:scale-[0.99] transition-all cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            {editingSubjectId ? 'Lưu thay đổi môn học' : 'Thêm vào danh mục'}
          </button>
        </form>

        {/* Search & List */}
        {subjects.length > 0 && (
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-slate-400 dark:text-[#A1A1AA]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm tên môn hoặc mã môn..."
              aria-label="Tìm môn học"
              className="w-full min-h-[38px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white/80 dark:bg-[#3A3A3C]/80 pl-9 pr-8 text-xs text-slate-900 dark:text-[#F4F4F5] placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Xóa tìm kiếm"
                className="absolute right-2 flex h-6 w-6 items-center justify-center rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-[#F4F4F5] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}

        {sortedSubjects.length > 0 ? (
          <div className="divide-y divide-slate-200/70 dark:divide-[#3F3F42] rounded-2xl border border-slate-200/75 dark:border-white/10 bg-white/75 dark:bg-[#1C1C1E]/55 overflow-hidden">
            {sortedSubjects.map((subj) => {
              const linked = linkedCoursesBySubjectId.get(subj.id) ?? [];
              const isConfirmingDelete = confirmDeleteId === subj.id;
              const previewCodes = linked
                .slice(0, 3)
                .map((c) => c.classCode)
                .join(', ');

              return (
                <div key={subj.id} className="p-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-semibold text-slate-900 dark:text-[#F4F4F5] leading-snug break-words">
                        {subj.name}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500 dark:text-[#A1A1AA] tabular-nums">
                        {subj.code && (
                          <span className="inline-flex items-center rounded-md bg-blue-50 dark:bg-blue-500/15 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-blue-700 dark:text-blue-300">
                            {subj.code}
                          </span>
                        )}
                        {subj.defaultPeriods && (
                          <span className="font-medium text-slate-600 dark:text-[#D4D4D8]">
                            Mặc định {subj.defaultPeriods} tiết
                          </span>
                        )}
                        <span>
                          {linked.length > 0 ? `${linked.length} lớp học` : 'Chưa có lớp'}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleStartEdit(subj)}
                        aria-label={`Sửa môn ${subj.name}`}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-[#A1A1AA] dark:hover:bg-[#3A3A3C] dark:hover:text-[#F4F4F5] cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(isConfirmingDelete ? null : subj.id)}
                        aria-label={`Xóa môn ${subj.name}`}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-600 dark:text-[#A1A1AA] dark:hover:bg-rose-950/40 dark:hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {isConfirmingDelete && (
                    <div
                      className={`rounded-xl border p-2.5 space-y-2 ${
                        linked.length > 0
                          ? 'border-amber-300 dark:border-amber-700/70 bg-amber-50/90 dark:bg-amber-950/40'
                          : 'border-rose-200 dark:border-rose-900/60 bg-rose-50/80 dark:bg-rose-950/30'
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        <AlertTriangle
                          className={`h-4 w-4 shrink-0 mt-0.5 ${
                            linked.length > 0
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        />
                        <div className="text-[11.5px] leading-relaxed min-w-0">
                          {linked.length > 0 ? (
                            <>
                              <p className="font-semibold text-amber-900 dark:text-amber-200">
                                Cảnh báo: Đang có {linked.length} lớp học thuộc môn này (
                                {previewCodes}
                                {linked.length > 3 ? ', ...' : ''}).
                              </p>
                              <p className="mt-0.5 text-amber-800/90 dark:text-amber-300/90">
                                Nếu xóa môn khỏi danh mục, các lớp học và lịch dạy hiện tại vẫn được giữ nguyên nhưng sẽ bị gỡ liên kết môn học.
                              </p>
                            </>
                          ) : (
                            <p className="font-medium text-rose-700 dark:text-rose-300">
                              Xác nhận xóa môn &ldquo;{subj.name}&rdquo; khỏi danh mục?
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="min-h-[32px] rounded-lg px-2.5 text-xs font-medium text-slate-600 dark:text-[#A1A1AA] hover:bg-white/70 dark:hover:bg-[#3A3A3C] cursor-pointer"
                        >
                          Hủy
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (editingSubjectId === subj.id) resetForm();
                            setConfirmDeleteId(null);
                            onDeleteSubject(subj.id);
                          }}
                          className="min-h-[32px] rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer"
                        >
                          {linked.length > 0 ? 'Vẫn xóa môn' : 'Xóa môn'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-slate-300/80 dark:border-white/15 px-4 py-8 text-center space-y-1.5">
            <BookOpen className="mx-auto h-6 w-6 text-slate-300 dark:text-[#A1A1AA]/60" />
            <p className="text-xs font-semibold text-slate-600 dark:text-[#F4F4F5]">
              {subjects.length === 0 ? 'Chưa có môn học nào trong danh mục' : 'Không tìm thấy môn học phù hợp'}
            </p>
            <p className="text-[11px] text-slate-400 dark:text-[#A1A1AA]">
              {subjects.length === 0
                ? 'Hãy thêm môn học ở biểu mẫu phía trên để dùng chung khi tạo lớp học.'
                : 'Thử nhập từ khóa khác.'}
            </p>
          </div>
        )}
      </div>
    </BottomSheet>
  );
};
