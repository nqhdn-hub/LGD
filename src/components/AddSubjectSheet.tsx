import React, { useEffect, useRef, useState } from 'react';
import { BookPlus } from 'lucide-react';
import type { Subject } from '../types/schedule';
import { formatSubjectCode, formatSubjectName, normalizeSubjectKey } from '../utils/subjects';
import { BottomSheet } from './BottomSheet';

interface AddSubjectSheetProps {
  open: boolean;
  onClose: () => void;
  subjects: Subject[];
  onCreateSubject: (input: {
    name: string;
    code?: string;
    defaultPeriods: number;
  }) => Subject | null;
}

export const AddSubjectSheet: React.FC<AddSubjectSheetProps> = ({
  open,
  onClose,
  subjects,
  onCreateSubject,
}) => {
  const nameInputRef = useRef<HTMLInputElement>(null);
  const [nameInput, setNameInput] = useState('');
  const [codeInput, setCodeInput] = useState('');
  const [periodsInput, setPeriodsInput] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setNameInput('');
    setCodeInput('');
    setPeriodsInput('');
    setError(null);
    const timer = window.setTimeout(() => {
      nameInputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [open]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = formatSubjectName(nameInput);
    const cleanCode = formatSubjectCode(codeInput);
    const key = normalizeSubjectKey(cleanName);

    if (!cleanName || !key) {
      setError('Vui lòng nhập tên môn học.');
      return;
    }

    const duplicate = (subjects ?? []).find((s) => normalizeSubjectKey(s.name) === key);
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

    const created = onCreateSubject({
      name: cleanName,
      code: cleanCode || undefined,
      defaultPeriods: parsedPeriods,
    });
    if (created) {
      onClose();
    }
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Thêm môn học mới"
      subtitle="Lưu vào danh mục gốc để sử dụng khi tạo lớp học"
      historyPriority={5}
      footer={
        <div className="flex gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] flex-1 rounded-xl border border-slate-200 dark:border-[#3F3F42] text-sm font-medium text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#3A3A3C] cursor-pointer"
          >
            Hủy
          </button>
          <button
            type="submit"
            form="add-subject-form"
            className="inline-flex min-h-[44px] flex-[1.5] items-center justify-center gap-1.5 rounded-xl bg-blue-600 text-sm font-semibold text-white hover:bg-blue-700 cursor-pointer"
          >
            <BookPlus className="h-4 w-4" />
            Thêm môn học
          </button>
        </div>
      }
    >
      <form id="add-subject-form" onSubmit={handleSubmit} className="space-y-3.5">
        {error && (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        <label className="block">
          <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-[#A1A1AA]">
            Tên môn học <span className="text-rose-500">*</span>
          </span>
          <input
            ref={nameInputRef}
            type="text"
            placeholder="VD: Xử lý ảnh & Thị giác máy tính"
            value={nameInput}
            onChange={(e) => {
              setNameInput(e.target.value);
              if (error) setError(null);
            }}
            className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />
        </label>

        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-[#A1A1AA]">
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
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm font-semibold uppercase text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </label>

          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-[#A1A1AA]">
              Số tiết <span className="text-rose-500">*</span>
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
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm tabular-nums text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </label>
        </div>

        <p className="text-[11px] text-slate-500 dark:text-[#A1A1AA] leading-relaxed">
          Mã môn học dùng để tự động ghép mã lớp theo cú pháp{' '}
          <span className="font-mono font-semibold text-slate-700 dark:text-[#F4F4F5]">
            {'{tên lớp}-{mã môn học}'}
          </span>{' '}
          (VD: <span className="font-mono font-semibold">25ĐH7B-XLAT</span>).
        </p>
      </form>
    </BottomSheet>
  );
};
