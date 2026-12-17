import React, { useEffect, useState } from 'react';
import { Check, Copy, Eye, EyeOff, KeyRound, ShieldCheck } from 'lucide-react';
import type { AppLockConfig, AppLockMode } from '../types/schedule';
import {
  createAppLockConfig,
  getAppLockModeLabel,
  verifyAppLockCredential,
  verifyAppLockRecoveryCode,
} from '../utils/appLock';
import { BottomSheet } from './BottomSheet';

export type PinSetupSheetIntent = 'setup' | 'change' | 'recovery_only';

interface PinSetupSheetProps {
  open: boolean;
  intent: PinSetupSheetIntent;
  existingConfig?: AppLockConfig;
  initialRecoveryCode?: string;
  afterRecoveryUnlock?: boolean;
  onClose: () => void;
  onSaveConfig: (config: AppLockConfig) => void;
  onNotify: (msg: string) => void;
}

export const PinSetupSheet: React.FC<PinSetupSheetProps> = ({
  open,
  intent,
  existingConfig,
  initialRecoveryCode,
  afterRecoveryUnlock = false,
  onClose,
  onSaveConfig,
  onNotify,
}) => {
  const needsCurrentVerification =
    intent === 'change' && Boolean(existingConfig?.enabled && existingConfig.credentialHash);

  const [step, setStep] = useState<'verify_current' | 'choose_new' | 'show_recovery'>('choose_new');
  const [verifyMode, setVerifyMode] = useState<'credential' | 'recovery'>('credential');
  const [currentSecret, setCurrentSecret] = useState('');
  const [recoveryVerifyInput, setRecoveryVerifyInput] = useState('');

  const [mode, setMode] = useState<AppLockMode>('pin4');
  const [secret, setSecret] = useState('');
  const [confirmSecret, setConfirmSecret] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [autoLockOnLeave, setAutoLockOnLeave] = useState(true);

  const [generatedRecoveryCode, setGeneratedRecoveryCode] = useState('');
  const [copiedRecovery, setCopiedRecovery] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setCurrentSecret('');
    setRecoveryVerifyInput('');
    setSecret('');
    setConfirmSecret('');
    setShowSecret(false);
    setCopiedRecovery(false);
    setVerifyMode('credential');

    if (intent === 'recovery_only' && initialRecoveryCode) {
      setGeneratedRecoveryCode(initialRecoveryCode);
      setStep('show_recovery');
      return;
    }

    setMode(existingConfig?.mode ?? 'pin4');
    setAutoLockOnLeave(existingConfig?.autoLockOnLeave ?? true);
    setGeneratedRecoveryCode('');
    setStep(needsCurrentVerification ? 'verify_current' : 'choose_new');
  }, [open, intent, existingConfig, initialRecoveryCode, needsCurrentVerification]);

  const handleModeSwitch = (nextMode: AppLockMode) => {
    setMode(nextMode);
    setSecret('');
    setConfirmSecret('');
    setError(null);
  };

  const handleVerifyCurrent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!existingConfig) {
      setStep('choose_new');
      return;
    }
    setError(null);
    setIsSaving(true);
    try {
      const ok =
        verifyMode === 'recovery'
          ? await verifyAppLockRecoveryCode(existingConfig, recoveryVerifyInput)
          : await verifyAppLockCredential(existingConfig, currentSecret);
      if (!ok) {
        setError(
          verifyMode === 'recovery'
            ? 'Mã khôi phục không đúng. Vui lòng kiểm tra lại.'
            : 'Mã PIN / mật khẩu hiện tại chưa đúng.'
        );
        return;
      }
      setCurrentSecret('');
      setRecoveryVerifyInput('');
      setStep('choose_new');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveNewCredential = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode === 'pin4' && !/^\d{4}$/.test(secret)) {
      setError('Mã PIN 4 số cần đúng 4 chữ số (0–9).');
      return;
    }
    if (mode === 'pin6' && !/^\d{6}$/.test(secret)) {
      setError('Mã PIN 6 số cần đúng 6 chữ số (0–9).');
      return;
    }
    if (mode === 'password' && secret.trim().length < 4) {
      setError('Mật khẩu cần tối thiểu 4 ký tự.');
      return;
    }
    if (secret !== confirmSecret) {
      setError('Mã xác nhận chưa khớp. Vui lòng nhập lại giống nhau.');
      return;
    }

    setIsSaving(true);
    try {
      const { config, recoveryCode } = await createAppLockConfig({
        mode,
        credential: secret,
        autoLockOnLeave,
      });
      onSaveConfig(config);
      setGeneratedRecoveryCode(recoveryCode);
      setStep('show_recovery');
      onNotify(`Đã thiết lập khóa bảo vệ (${getAppLockModeLabel(mode)}).`);
    } finally {
      setIsSaving(false);
    }
  };

  const handleCopyRecovery = async () => {
    try {
      await navigator.clipboard.writeText(generatedRecoveryCode);
      setCopiedRecovery(true);
      onNotify('Đã sao chép mã khôi phục dự phòng.');
      window.setTimeout(() => setCopiedRecovery(false), 2000);
    } catch {
      onNotify('Không thể sao chép tự động, vui lòng ghi lại mã trên màn hình.');
    }
  };

  const isPinMode = mode === 'pin4' || mode === 'pin6';
  const pinLen = mode === 'pin6' ? 6 : 4;

  const title =
    step === 'show_recovery'
      ? 'Mã khôi phục dự phòng'
      : step === 'verify_current'
      ? 'Xác nhận mã khóa hiện tại'
      : existingConfig
      ? 'Đổi mã PIN / Mật khẩu'
      : 'Thiết lập khóa ứng dụng';

  const subtitle =
    step === 'show_recovery'
      ? 'Lưu lại mã này để mở khóa khi lỡ quên mã PIN'
      : step === 'verify_current'
      ? 'Xác thực trước khi thay đổi khóa bảo vệ'
      : 'Bảo vệ lịch giảng dạy riêng tư trên thiết bị';

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      footer={
        step === 'show_recovery' ? (
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 transition-colors cursor-pointer"
          >
            Tôi đã lưu mã, hoàn tất
          </button>
        ) : undefined
      }
    >
      {step === 'verify_current' && existingConfig && (
        <form onSubmit={handleVerifyCurrent} className="space-y-4">
          {verifyMode === 'credential' ? (
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-[#F4F4F5]">
                Nhập {getAppLockModeLabel(existingConfig.mode)} hiện tại
              </label>
              <input
                type="password"
                inputMode={existingConfig.mode === 'password' ? 'text' : 'numeric'}
                value={currentSecret}
                onChange={(e) => {
                  const val =
                    existingConfig.mode === 'password'
                      ? e.target.value
                      : e.target.value.replace(/\D/g, '').slice(0, existingConfig.mode === 'pin6' ? 6 : 4);
                  setCurrentSecret(val);
                  if (error) setError(null);
                }}
                placeholder={
                  existingConfig.mode === 'pin4'
                    ? '••••'
                    : existingConfig.mode === 'pin6'
                    ? '••••••'
                    : 'Nhập mật khẩu hiện tại...'
                }
                autoFocus
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3.5 text-sm text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>
          ) : (
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-[#F4F4F5]">
                Nhập mã khôi phục dự phòng
              </label>
              <input
                type="text"
                value={recoveryVerifyInput}
                onChange={(e) => {
                  setRecoveryVerifyInput(e.target.value.toUpperCase());
                  if (error) setError(null);
                }}
                placeholder="LGD-XXXX-XXXX"
                autoFocus
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3.5 text-center font-mono text-sm font-semibold tracking-wider text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>
          )}

          {error && <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{error}</p>}

          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setVerifyMode((m) => (m === 'credential' ? 'recovery' : 'credential'));
                setError(null);
              }}
              className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              {verifyMode === 'credential'
                ? 'Quên mã hiện tại? Dùng mã khôi phục'
                : 'Quay lại nhập mã khóa hiện tại'}
            </button>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] rounded-xl px-4 text-xs font-semibold text-slate-600 dark:text-[#A1A1AA] hover:bg-slate-100 dark:hover:bg-[#3A3A3C] cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="min-h-[42px] rounded-xl bg-blue-600 px-5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 cursor-pointer"
            >
              Tiếp tục
            </button>
          </div>
        </form>
      )}

      {step === 'choose_new' && (
        <form onSubmit={handleSaveNewCredential} className="space-y-4">
          {afterRecoveryUnlock && (
            <div className="rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/70 dark:bg-blue-950/30 p-3 text-xs text-blue-900 dark:text-blue-200 leading-relaxed">
              Đã mở khóa bằng mã khôi phục. Bạn có thể thiết lập mã PIN / mật khẩu mới ngay bên dưới, hoặc đóng cửa sổ này nếu muốn tạm tắt khóa.
            </div>
          )}

          {/* Mode Selector */}
          <div className="space-y-1.5">
            <span className="block text-xs font-semibold text-slate-700 dark:text-[#F4F4F5]">
              Kiểu khóa bảo vệ
            </span>
            <div className="grid grid-cols-3 rounded-2xl border border-slate-200/70 dark:border-white/10 bg-slate-200/55 dark:bg-[#1C1C1E]/65 p-1 gap-1">
              {(
                [
                  { id: 'pin4', label: 'PIN 4 số' },
                  { id: 'pin6', label: 'PIN 6 số' },
                  { id: 'password', label: 'Mật khẩu' },
                ] as { id: AppLockMode; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleModeSwitch(opt.id)}
                  className={`min-h-[36px] rounded-lg px-2 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    mode === opt.id
                      ? 'bg-white dark:bg-[#3A3A3C] text-blue-600 dark:text-blue-400 shadow-xs'
                      : 'text-slate-600 dark:text-[#A1A1AA] hover:text-slate-900 dark:hover:text-[#F4F4F5]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Primary Credential Input */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="pin-setup-secret"
                className="text-xs font-semibold text-slate-700 dark:text-[#F4F4F5]"
              >
                {isPinMode ? `Nhập mã PIN mới (${pinLen} chữ số)` : 'Nhập mật khẩu mới'}
              </label>
              {isPinMode && (
                <span className="text-[11px] font-medium tabular-nums text-slate-400 dark:text-[#A1A1AA]">
                  {secret.length}/{pinLen}
                </span>
              )}
            </div>
            <div className="relative">
              <input
                id="pin-setup-secret"
                type={showSecret ? 'text' : 'password'}
                inputMode={isPinMode ? 'numeric' : 'text'}
                maxLength={isPinMode ? pinLen : 64}
                value={secret}
                onChange={(e) => {
                  const val = isPinMode
                    ? e.target.value.replace(/\D/g, '').slice(0, pinLen)
                    : e.target.value;
                  setSecret(val);
                  if (error) setError(null);
                }}
                placeholder={
                  mode === 'pin4'
                    ? 'Ví dụ: 1234'
                    : mode === 'pin6'
                    ? 'Ví dụ: 123456'
                    : 'Tối thiểu 4 ký tự chữ hoặc số'
                }
                autoComplete="new-password"
                className={`w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] pl-3.5 pr-11 text-sm text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 ${
                  isPinMode ? 'font-mono tracking-[0.25em] tabular-nums' : ''
                }`}
              />
              <button
                type="button"
                onClick={() => setShowSecret((v) => !v)}
                aria-label={showSecret ? 'Ẩn mã' : 'Hiện mã'}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5] cursor-pointer"
              >
                {showSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {/* Confirm Credential Input */}
          <div className="space-y-1.5">
            <label
              htmlFor="pin-setup-confirm"
              className="block text-xs font-semibold text-slate-700 dark:text-[#F4F4F5]"
            >
              {isPinMode ? 'Xác nhận lại mã PIN' : 'Xác nhận lại mật khẩu'}
            </label>
            <input
              id="pin-setup-confirm"
              type={showSecret ? 'text' : 'password'}
              inputMode={isPinMode ? 'numeric' : 'text'}
              maxLength={isPinMode ? pinLen : 64}
              value={confirmSecret}
              onChange={(e) => {
                const val = isPinMode
                  ? e.target.value.replace(/\D/g, '').slice(0, pinLen)
                  : e.target.value;
                setConfirmSecret(val);
                if (error) setError(null);
              }}
              placeholder={isPinMode ? 'Nhập lại mã PIN giống trên' : 'Nhập lại mật khẩu giống trên'}
              autoComplete="new-password"
              className={`w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3.5 text-sm text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 ${
                isPinMode ? 'font-mono tracking-[0.25em] tabular-nums' : ''
              }`}
            />
          </div>

          {/* Auto-lock checkbox */}
          <label className="flex items-start gap-3 rounded-xl border border-slate-200/75 dark:border-white/10 bg-white/55 dark:bg-[#1C1C1E]/60 p-3 cursor-pointer">
            <input
              type="checkbox"
              checked={autoLockOnLeave}
              onChange={(e) => setAutoLockOnLeave(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
            />
            <span className="text-xs leading-relaxed text-slate-700 dark:text-[#F4F4F5]">
              <strong>Tự động khóa lại khi rời ứng dụng / tải lại trang</strong>
              <span className="block text-[11px] text-slate-500 dark:text-[#A1A1AA]">
                Yêu cầu nhập lại mã khóa mỗi khi bạn rời app hoặc tải lại trình duyệt.
              </span>
            </span>
          </label>

          {error && <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{error}</p>}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl px-4 text-xs font-semibold text-slate-600 dark:text-[#A1A1AA] hover:bg-slate-100 dark:hover:bg-[#3A3A3C] cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-blue-600 px-5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 transition-colors cursor-pointer"
            >
              <ShieldCheck className="h-4 w-4" />
              {isSaving ? 'Đang mã hóa...' : 'Lưu & tạo mã khôi phục'}
            </button>
          </div>
        </form>
      )}

      {step === 'show_recovery' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-blue-200/80 dark:border-blue-800/50 bg-blue-50/75 dark:bg-blue-950/35 p-4 space-y-3">
            <div className="flex items-center gap-2 text-blue-700 dark:text-blue-300">
              <KeyRound className="h-4 w-4 shrink-0" />
              <span className="text-xs font-semibold">Mã khôi phục dự phòng của bạn</span>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-xl border border-blue-200/80 dark:border-blue-800/60 bg-white/75 dark:bg-[#1C1C1E]/75 px-3.5 py-3">
              <span className="font-mono text-lg font-bold tracking-wider text-slate-900 dark:text-[#F4F4F5] tabular-nums select-all">
                {generatedRecoveryCode}
              </span>
              <button
                type="button"
                onClick={handleCopyRecovery}
                className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 transition-colors cursor-pointer"
              >
                {copiedRecovery ? (
                  <>
                    <Check className="h-3.5 w-3.5" />
                    Đã chép
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Sao chép
                  </>
                )}
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-[#A1A1AA] leading-relaxed">
              Mã PIN và mã khôi phục chỉ được lưu dưới dạng băm bảo mật <strong className="text-slate-900 dark:text-[#F4F4F5]">SHA-256</strong>. Hãy lưu lại mã này ở nơi an toàn để mở khóa khi lỡ quên mã PIN mà không làm mất lịch dạy.
            </p>
          </div>
        </div>
      )}
    </BottomSheet>
  );
};
