import React, { useState } from 'react';
import { Download, Smartphone } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return (
      <div className="flex items-center gap-2.5 text-xs text-slate-500 dark:text-[#A1A1AA]">
        <Smartphone className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
        <span>Ứng dụng đang chạy ở chế độ cài đặt trên màn hình chính.</span>
      </div>
    );
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700 active:scale-[0.99] transition-all cursor-pointer"
      >
        <Download className="h-4 w-4" />
        Cài đặt LGD HUNG vào màn hình chính
      </button>
    );
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => setShowGuide((v) => !v)}
        className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200/80 dark:border-white/12 bg-white/80 dark:bg-[#3A3A3C]/75 px-4 py-2 text-xs font-medium text-slate-700 dark:text-[#F4F4F5] hover:bg-white dark:hover:bg-[#48484A] transition-colors cursor-pointer"
      >
        <Smartphone className="h-4 w-4 text-blue-600 dark:text-blue-400" />
        Hướng dẫn thêm vào màn hình chính ({isIOS ? 'Safari iOS' : 'Chrome Android'})
      </button>

      {showGuide && (
        <div className="rounded-xl border border-slate-200/70 dark:border-white/10 bg-slate-50/75 dark:bg-[#1C1C1E]/75 p-3.5 text-xs text-slate-600 dark:text-[#A1A1AA] leading-relaxed space-y-1">
          {isIOS ? (
            <>
              <p>1. Chạm nút <strong>Chia sẻ</strong> ở thanh dưới Safari.</p>
              <p>2. Chọn <strong>Thêm vào MH chính</strong> rồi nhấn <strong>Thêm</strong>.</p>
            </>
          ) : (
            <>
              <p>1. Mở menu <strong>⋮</strong> ở góc trên bên phải Chrome Android.</p>
              <p>2. Chọn <strong>Thêm vào màn hình chính</strong> hoặc <strong>Cài đặt ứng dụng</strong>.</p>
              <p>Biểu tượng <strong>LGD HUNG</strong> sẽ xuất hiện như ứng dụng gốc và hoạt động offline.</p>
            </>
          )}
        </div>
      )}
    </div>
  );
};
