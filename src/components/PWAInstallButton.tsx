import React, { useState } from 'react';
import { Download, Smartphone } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return (
      <div className="flex items-center gap-2.5 text-xs text-slate-500 dark:text-slate-400">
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
        className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
      >
        <Smartphone className="h-4 w-4 text-blue-600 dark:text-blue-400" />
        Hướng dẫn thêm vào màn hình chính ({isIOS ? 'Safari iOS' : 'Chrome Android'})
      </button>

      {showGuide && (
        <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed space-y-1">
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
