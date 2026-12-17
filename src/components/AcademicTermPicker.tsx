import React, { useMemo, useState } from 'react';
import { Plus, X } from 'lucide-react';
import type { SemesterType } from '../types/schedule';
import {
  getSuggestedAcademicYears,
  parseAcademicYearInput,
  SEMESTER_OPTIONS,
} from '../utils/academic';

interface AcademicTermPickerProps {
  academicYear: string;
  semester: SemesterType;
  availableYears: string[];
  onChange: (next: { academicYear: string; semester: SemesterType }) => void;
  onAddAcademicYear?: (year: string) => void;
  compact?: boolean;
}

const CUSTOM_OPTION = '__custom__';

export const AcademicTermPicker: React.FC<AcademicTermPickerProps> = ({
  academicYear,
  semester,
  availableYears,
  onChange,
  onAddAcademicYear,
  compact = false,
}) => {
  const [addingMode, setAddingMode] = useState(false);
  const [yearInput, setYearInput] = useState('');
  const [addError, setAddError] = useState<string | null>(null);

  const yearOptions = useMemo(() => {
    const set = new Set(availableYears);
    if (academicYear.trim()) set.add(academicYear.trim());
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [availableYears, academicYear]);

  const suggestedYears = useMemo(
    () => getSuggestedAcademicYears(yearOptions),
    [yearOptions]
  );

  const parsedPreview = useMemo(
    () => (yearInput.trim() ? parseAcademicYearInput(yearInput) : null),
    [yearInput]
  );

  const inputHeight = compact ? 'min-h-[40px]' : 'min-h-[44px]';

  const commitNewYear = (formattedYear: string) => {
    onAddAcademicYear?.(formattedYear);
    onChange({ academicYear: formattedYear, semester });
    setYearInput('');
    setAddError(null);
    setAddingMode(false);
  };

  const handleConfirmInput = () => {
    const parsed = parseAcademicYearInput(yearInput);
    if (!parsed) {
      setAddError('Nhập năm bắt đầu gồm 4 chữ số (VD: 2027 → 2027-2028).');
      return;
    }
    commitNewYear(parsed);
  };

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-2 gap-3">
        <div className="block">
          <div className="mb-1.5 flex items-center justify-between gap-1 text-xs font-medium text-slate-700 dark:text-[#A1A1AA]">
            <span>Năm học</span>
            <button
              type="button"
              onClick={() => {
                setAddError(null);
                setYearInput('');
                setAddingMode((v) => !v);
              }}
              className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400 cursor-pointer whitespace-nowrap"
            >
              {addingMode ? (
                <>
                  <X className="h-3 w-3" />
                  Đóng
                </>
              ) : (
                <>
                  <Plus className="h-3 w-3" />
                  Thêm năm học
                </>
              )}
            </button>
          </div>

          <select
            value={academicYear}
            onChange={(e) => {
              if (e.target.value === CUSTOM_OPTION) {
                setAddError(null);
                setYearInput('');
                setAddingMode(true);
              } else {
                onChange({ academicYear: e.target.value, semester });
              }
            }}
            className={`w-full ${inputHeight} rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm tabular-nums text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20`}
          >
            {yearOptions.length === 0 && (
              <option value="">-- Chưa có năm học --</option>
            )}
            {yearOptions.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
            <option value={CUSTOM_OPTION}>+ Thêm năm học mới...</option>
          </select>
        </div>

        <label className="block">
          <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-[#A1A1AA]">
            Học kỳ
          </span>
          <select
            value={semester}
            onChange={(e) =>
              onChange({ academicYear, semester: e.target.value as SemesterType })
            }
            className={`w-full ${inputHeight} rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-sm text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20`}
          >
            {SEMESTER_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {addingMode && (
        <div className="rounded-xl border border-blue-200 dark:border-blue-800/80 bg-blue-50/50 dark:bg-blue-950/25 p-3 space-y-2.5 animate-fade-in">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-blue-800 dark:text-blue-200">
              Thêm năm học mới
            </span>
            {parsedPreview && (
              <span className="text-[11px] font-semibold tabular-nums text-blue-600 dark:text-blue-400">
                → {parsedPreview}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              inputMode="numeric"
              value={yearInput}
              placeholder="Nhập năm bắt đầu (VD: 2027)"
              autoFocus
              onChange={(e) => {
                setYearInput(e.target.value);
                if (addError) setAddError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleConfirmInput();
                }
              }}
              className="min-w-0 flex-1 min-h-[38px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-xs sm:text-sm tabular-nums text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
            <button
              type="button"
              onClick={handleConfirmInput}
              className="min-h-[38px] shrink-0 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer whitespace-nowrap"
            >
              {parsedPreview ? `Thêm ${parsedPreview}` : 'Thêm'}
            </button>
          </div>

          {addError && (
            <p className="text-[11px] text-rose-600 dark:text-rose-400">{addError}</p>
          )}

          {suggestedYears.length > 0 && (
            <div className="space-y-1.5">
              <span className="block text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA]">
                Chọn nhanh:
              </span>
              <div className="flex flex-wrap gap-1.5">
                {suggestedYears.map((y) => (
                  <button
                    key={y}
                    type="button"
                    onClick={() => commitNewYear(y)}
                    className="min-h-[30px] rounded-lg border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#2C2C2E] px-2.5 text-xs font-semibold tabular-nums text-slate-700 dark:text-[#F4F4F5] hover:border-blue-400 hover:text-blue-600 dark:hover:border-blue-500 dark:hover:text-blue-400 transition-colors cursor-pointer"
                  >
                    + {y}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
