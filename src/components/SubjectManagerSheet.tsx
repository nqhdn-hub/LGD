import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BookOpen, Check, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { useHistoryLayer } from '../hooks/useHistoryNavigation';
import type { Course, Subject } from '../types/schedule';
import {
  findCoursesLinkedToSubject,
  formatSubjectCode,
  formatSubjectName,
  normalizeSubjectKey,
  validateDeleteSubject,
} from '../utils/subjects';
import { normalizeSearchText } from '../utils/string';

interface SubjectManagerSheetProps {
  open: boolean;
  onClose: () => void;
  subjects: Subject[];
  courses: Course[];
  onCreateSubject: (input: { name: string; code?: string; defaultPeriods: number }) => Subject | null;
  onUpdateSubject: (updated: Subject) => boolean;
  onDeleteSubject: (subjectId: string) => boolean | void;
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

  useHistoryLayer(open, onClose, { priority: 5 });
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

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && confirmDeleteId === null) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose, confirmDeleteId]);

  const safeSubjects = useMemo(() => subjects ?? [], [subjects]);
  const safeCourses = useMemo(() => courses ?? [], [courses]);

  const linkedCoursesBySubjectId = useMemo(() => {
    const map = new Map<string, Course[]>();
    for (const s of safeSubjects) {
      const matched = findCoursesLinkedToSubject(s, safeCourses);
      if (matched.length > 0) {
        map.set(s.id, matched);
      }
    }
    return map;
  }, [safeCourses, safeSubjects]);

  const sortedSubjects = useMemo(() => {
    const qNorm = normalizeSearchText(searchQuery);
    return [...safeSubjects]
      .filter((s) => {
        if (!qNorm) return true;
        return (
          normalizeSearchText(s.name).includes(qNorm) ||
          normalizeSearchText(s.code ?? '').includes(qNorm)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  }, [safeSubjects, searchQuery]);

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

    const duplicate = safeSubjects.find(
      (s) => s.id !== editingSubjectId && normalizeSubjectKey(s.name) === key
    );
    if (duplicate) {
      setError(`Môn học "${duplicate.name}" đã tồn tại trong danh mục.`);
      return;
    }

    if (!periodsInput.trim()) {
      setError('Vui lòng nhập số tiết của môn học.');
      return;
    }
    const n = Number(periodsInput.trim());
    if (!Number.isFinite(n) || n < 1 || n > 500) {
      setError('Số tiết phải từ 1 đến 500.');
      return;
    }
    const parsedPeriods = Math.round(n);

    if (editingSubjectId) {
      const existing = safeSubjects.find((s) => s.id === editingSubjectId);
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
        setSearchQuery('');
        resetForm();
      }
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex h-[100dvh] w-screen flex-col overflow-hidden bg-slate-50 dark:bg-[#1C1C1E] animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label="Quản lý môn học"
    >
      {/* Pinned Top Region: Title Bar + Compact Add/Edit Form + Search */}
      <div className="shrink-0 relative z-20 bg-slate-50 dark:bg-[#1C1C1E] border-b border-slate-200/85 dark:border-white/10 shadow-[0_4px_10px_-6px_rgba(15,23,42,0.12)] dark:shadow-[0_4px_12px_-6px_rgba(0,0,0,0.45)]">
        {/* Full-screen Header Bar */}
        <div className="flex items-center justify-between gap-3 px-3 sm:px-5 pt-[max(env(safe-area-inset-top,0px),10px)] pb-2 bg-white dark:bg-[#2C2C2E] border-b border-slate-200/80 dark:border-white/10">
          <div className="min-w-0 flex items-baseline gap-2">
            <h2 className="text-[15px] font-semibold text-slate-900 dark:text-[#F4F4F5] leading-tight truncate">
              Quản lý môn học
            </h2>
            <span className="shrink-0 text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA] tabular-nums">
              {safeSubjects.length} môn
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng quản lý môn học"
            className="flex h-8 w-8 -mr-1 shrink-0 items-center justify-center rounded-full text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 dark:text-[#A1A1AA] dark:hover:bg-white/10 dark:hover:text-[#F4F4F5] transition-colors cursor-pointer"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Compact Add/Edit Form & Search */}
        <div className="px-3 sm:px-5 py-2 space-y-2">
          <form
            onSubmit={handleSubmit}
            className="rounded-xl border border-slate-200/85 dark:border-white/12 bg-white dark:bg-[#2C2C2E] p-2.5 space-y-1.5 shadow-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11.5px] font-semibold text-slate-800 dark:text-[#F4F4F5]">
                {editingSubjectId ? 'Chỉnh sửa môn học' : 'Thêm môn học mới'}
              </span>
              {editingSubjectId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-[11px] font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300 cursor-pointer"
                >
                  Hủy sửa
                </button>
              )}
            </div>

            {error && (
              <div className="rounded-lg bg-rose-50 dark:bg-rose-950/40 px-2.5 py-1.5 text-[11px] text-rose-700 dark:text-rose-300">
                {error}
              </div>
            )}

            {/* Row 1: Subject Name */}
            <label className="block">
              <span className="mb-0.5 block text-[10.5px] font-medium leading-tight text-slate-500 dark:text-[#A1A1AA]">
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
                className="h-8 w-full rounded-lg border border-slate-200 dark:border-[#3F3F42] bg-slate-50/70 dark:bg-[#3A3A3C] px-2.5 text-xs sm:text-[13px] text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:bg-white dark:focus:bg-[#3A3A3C] focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </label>

            {/* Row 2: Subject Code + Default Periods + Submit Button */}
            <div className="flex items-end gap-1.5">
              <label className="block min-w-0 flex-1">
                <span className="mb-0.5 block text-[10.5px] font-medium leading-tight text-slate-500 dark:text-[#A1A1AA]">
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
                  className="h-8 w-full rounded-lg border border-slate-200 dark:border-[#3F3F42] bg-slate-50/70 dark:bg-[#3A3A3C] px-2.5 text-xs font-semibold uppercase text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:bg-white dark:focus:bg-[#3A3A3C] focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
              </label>

              <label className="block w-[78px] sm:w-[96px] shrink-0">
                <span className="mb-0.5 block text-[10.5px] font-medium leading-tight text-slate-500 dark:text-[#A1A1AA] whitespace-nowrap">
                  Số tiết <span className="text-rose-500">*</span>
                </span>
                <input
                  type="number"
                  min={1}
                  max={500}
                  placeholder="45"
                  value={periodsInput}
                  onChange={(e) => {
                    setPeriodsInput(e.target.value);
                    if (error) setError(null);
                  }}
                  className="h-8 w-full rounded-lg border border-slate-200 dark:border-[#3F3F42] bg-slate-50/70 dark:bg-[#3A3A3C] px-2 text-xs tabular-nums text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:bg-white dark:focus:bg-[#3A3A3C] focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
              </label>

              <button
                type="submit"
                className="inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 active:scale-[0.98] transition-all whitespace-nowrap cursor-pointer shadow-xs"
              >
                {editingSubjectId ? (
                  <>
                    <Check className="h-3.5 w-3.5" />
                    <span>Lưu</span>
                  </>
                ) : (
                  <>
                    <Plus className="h-3.5 w-3.5" />
                    <span>Thêm</span>
                  </>
                )}
              </button>
            </div>
          </form>

          {/* Pinned Search Bar */}
          {safeSubjects.length > 0 && (
            <div className="relative flex items-center">
              <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400 dark:text-[#A1A1AA]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm tên môn hoặc mã môn..."
                aria-label="Tìm môn học"
                className="h-8 w-full rounded-lg border border-slate-200/90 dark:border-[#3F3F42] bg-white dark:bg-[#2C2C2E] pl-8 pr-8 text-xs text-slate-900 dark:text-[#F4F4F5] placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Xóa tìm kiếm"
                  className="absolute right-1.5 flex h-6 w-6 items-center justify-center rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-[#F4F4F5] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Scrollable Subjects List */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain touch-pan-y px-3 sm:px-5 py-2.5 pb-[max(env(safe-area-inset-bottom,0px),16px)]">
        {sortedSubjects.length > 0 ? (
          <div className="divide-y divide-slate-200/80 dark:divide-[#3F3F42] rounded-xl border border-slate-200/85 dark:border-white/12 overflow-hidden shadow-xs">
            {sortedSubjects.map((subj, idx) => {
              const linked = linkedCoursesBySubjectId.get(subj.id) ?? [];
              const isConfirmingDelete = confirmDeleteId === subj.id;
              const isEditingRow = editingSubjectId === subj.id;
              const previewCodes = linked
                .slice(0, 3)
                .map((c) => c.classCode)
                .join(', ');

              const zebraClass = isEditingRow
                ? 'bg-blue-50/90 dark:bg-blue-950/35 ring-1 ring-inset ring-blue-500/40'
                : idx % 2 === 0
                ? 'bg-white dark:bg-[#2C2C2E]'
                : 'bg-blue-50/45 dark:bg-[#242426]';

              return (
                <div key={subj.id} className={`px-3 py-2.5 space-y-2 transition-colors ${zebraClass}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-semibold text-slate-900 dark:text-[#F4F4F5] leading-snug break-words">
                        {subj.name}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500 dark:text-[#A1A1AA] tabular-nums">
                        {subj.code && (
                          <span className="inline-flex items-center rounded-md bg-blue-100/75 dark:bg-blue-500/15 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-blue-700 dark:text-blue-300">
                            {subj.code}
                          </span>
                        )}
                        <span className="font-medium text-slate-600 dark:text-[#D4D4D8]">
                          {subj.defaultPeriods} tiết
                        </span>
                        {linked.length > 0 && (
                          <span className="text-[10.5px] font-medium text-slate-400 dark:text-[#A1A1AA]">
                            · {linked.length} lớp học
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleStartEdit(subj)}
                        aria-label={`Sửa môn ${subj.name}`}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 dark:text-[#A1A1AA] dark:hover:bg-[#3A3A3C] dark:hover:text-[#F4F4F5] cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-disabled={linked.length > 0}
                        title={
                          linked.length > 0
                            ? `Không thể xóa môn ${subj.name} vì đang có ${linked.length} lớp học trực thuộc.`
                            : `Xóa môn ${subj.name}`
                        }
                        onClick={() => {
                          if (linked.length > 0) {
                            const check = validateDeleteSubject(safeSubjects, safeCourses, subj.id);
                            setError(
                              check.errorMessage ??
                                `Không thể xóa môn ${subj.name} vì đang có ${linked.length} lớp học trực thuộc. Vui lòng xóa hoặc chuyển các lớp này trước.`
                            );
                            setConfirmDeleteId(isConfirmingDelete ? null : subj.id);
                            return;
                          }
                          setConfirmDeleteId(isConfirmingDelete ? null : subj.id);
                        }}
                        aria-label={`Xóa môn ${subj.name}`}
                        className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
                          linked.length > 0
                            ? 'text-slate-300 dark:text-[#636366] cursor-not-allowed hover:bg-amber-50/70 hover:text-amber-600 dark:hover:bg-amber-950/30 dark:hover:text-amber-400'
                            : 'text-slate-500 hover:bg-rose-50 hover:text-rose-600 dark:text-[#A1A1AA] dark:hover:bg-rose-950/40 dark:hover:text-rose-400 cursor-pointer'
                        }`}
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
                                Không thể xóa môn {subj.name} vì đang có {linked.length} lớp học trực thuộc. Vui lòng xóa hoặc chuyển các lớp này trước.
                              </p>
                              <p className="mt-0.5 text-amber-800/90 dark:text-amber-300/90">
                                Các lớp đang gắn: {previewCodes}
                                {linked.length > 3 ? `, ... (+${linked.length - 3} lớp)` : ''}.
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
                          {linked.length > 0 ? 'Đóng' : 'Hủy'}
                        </button>
                        {linked.length === 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              if (editingSubjectId === subj.id) resetForm();
                              setConfirmDeleteId(null);
                              onDeleteSubject(subj.id);
                            }}
                            className="min-h-[32px] rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer"
                          >
                            Xóa môn
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-slate-300/80 dark:border-white/15 bg-white dark:bg-[#2C2C2E] px-4 py-8 text-center space-y-1.5">
            <BookOpen className="mx-auto h-6 w-6 text-slate-300 dark:text-[#A1A1AA]/60" />
            <p className="text-xs font-semibold text-slate-600 dark:text-[#F4F4F5]">
              {safeSubjects.length === 0 ? 'Chưa có môn học nào trong danh mục' : 'Không tìm thấy môn học phù hợp'}
            </p>
            <p className="text-[11px] text-slate-400 dark:text-[#A1A1AA]">
              {safeSubjects.length === 0
                ? 'Hãy thêm môn học ở biểu mẫu phía trên để dùng chung khi tạo lớp học.'
                : 'Thử nhập từ khóa khác.'}
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
