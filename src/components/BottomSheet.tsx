import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { useHistoryLayer } from '../hooks/useHistoryNavigation';

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidthClass?: string;
  preventDismiss?: boolean;
  historyPriority?: number;
  disableEscape?: boolean;
  zIndexClass?: string;
}

export const BottomSheet: React.FC<BottomSheetProps> = ({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  maxWidthClass = 'sm:max-w-lg',
  preventDismiss = false,
  historyPriority = 0,
  disableEscape = false,
  zIndexClass = 'z-50',
}) => {
  useHistoryLayer(open, onClose, { priority: historyPriority });

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !preventDismiss && !disableEscape) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose, preventDismiss, disableEscape]);

  if (!open) return null;

  return (
    <div
      className={`fixed inset-0 ${zIndexClass} flex items-end justify-center sm:items-center sm:p-4 animate-fade-in`}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="absolute inset-0 bg-slate-900/40 dark:bg-black/60 backdrop-blur-sm"
        onClick={preventDismiss ? undefined : onClose}
        aria-hidden="true"
      />
      <div
        className={`glass-modal relative z-10 flex w-full flex-col max-h-[92vh] sm:max-h-[88vh] rounded-t-3xl sm:rounded-2xl bg-white/85 dark:bg-[#2C2C2E]/88 border border-white/75 dark:border-white/12 animate-sheet-up ${maxWidthClass}`}
      >
        <div className="flex justify-center pt-2.5 pb-1 sm:hidden">
          <div className="h-1 w-10 rounded-full bg-slate-400/50 dark:bg-white/20" />
        </div>
        <div className="flex items-start justify-between gap-3 px-5 pt-2 pb-3 sm:pt-4 border-b border-slate-200/60 dark:border-white/10">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 dark:text-[#F4F4F5] leading-snug">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-xs text-slate-500 dark:text-[#A1A1AA] truncate">
                {subtitle}
              </p>
            )}
          </div>
          {!preventDismiss && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng"
              className="flex h-10 w-10 -mr-2 -mt-1 shrink-0 items-center justify-center rounded-full text-slate-500 hover:bg-slate-200/60 hover:text-slate-900 dark:text-[#A1A1AA] dark:hover:bg-white/10 dark:hover:text-[#F4F4F5] transition-colors cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>

        {footer && (
          <div className="border-t border-slate-200/60 dark:border-white/10 px-5 py-3.5 pb-safe bg-white/60 dark:bg-[#2C2C2E]/60 backdrop-blur-md rounded-b-none sm:rounded-b-2xl">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};
