import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Copy, Eye, EyeOff, KeyRound, ShieldCheck } from 'lucide-react';
import type { AppLockConfig, AppLockMode } from '../types/schedule';
import {
  createAppLockConfig,
  generateRandomSalt,
  getAppLockModeLabel,
  normalizeRecoveryCode,
  regenerateAppLockRecoveryCode,
  verifyAppLockCredential,
  verifyAppLockRecoveryCode,
} from '../utils/appLock';
import {
  deriveWrappingKeyFromCredential,
  ENCRYPTION_SALT_BYTES,
  generateAndWrapDek,
  isWebCryptoAvailable,
  PBKDF2_ITERATIONS,
  rewrapDekWithNewCredential,
  unwrapDekWithKek,
} from '../utils/cryptoStorage';
import { getStoredEnvelopeInfo, type RamEncryptionSession } from '../utils/storage';
import { BottomSheet } from './BottomSheet';

export type PinSetupSheetIntent =
  | 'setup'
  | 'change'
  | 'recovery_only'
  | 'change_recovery'
  | 'verify_enable'
  | 'verify_biometric';

type RecoveryCreationMode = 'auto' | 'custom';

export interface SaveAppLockOptions {
  rewrapOnly?: boolean;
}

interface PinSetupSheetProps {
  open: boolean;
  intent: PinSetupSheetIntent;
  existingConfig?: AppLockConfig;
  initialRecoveryCode?: string;
  afterRecoveryUnlock?: boolean;
  onClose: () => void;
  onSaveConfig: (
    config: AppLockConfig,
    ramSession?: RamEncryptionSession | null,
    options?: SaveAppLockOptions
  ) => Promise<void> | void;
  onVerifyEnable?: (
    ramSession: RamEncryptionSession | null,
    updatedConfig: AppLockConfig
  ) => Promise<void> | void;
  onVerifyBiometric?: (ramSession: RamEncryptionSession | null) => Promise<void> | void;
  onCancelBiometricVerify?: () => void;
  onNotify: (msg: string) => void;
}

function copyTextFallback(text: string): boolean {
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export const PinSetupSheet: React.FC<PinSetupSheetProps> = ({
  open,
  intent,
  existingConfig,
  initialRecoveryCode,
  afterRecoveryUnlock = false,
  onClose,
  onSaveConfig,
  onVerifyEnable,
  onVerifyBiometric,
  onCancelBiometricVerify,
  onNotify,
}) => {
  const wasOpenRef = useRef(false);
  const verifiedOldSecretRef = useRef('');

  const [step, setStep] = useState<
    'verify_current' | 'choose_new' | 'choose_recovery' | 'show_recovery'
  >('choose_new');
  const [verifyMode, setVerifyMode] = useState<'credential' | 'recovery'>('credential');
  const [currentSecret, setCurrentSecret] = useState('');
  const [recoveryVerifyInput, setRecoveryVerifyInput] = useState('');

  const [mode, setMode] = useState<AppLockMode>('pin4');
  const [secret, setSecret] = useState('');
  const [confirmSecret, setConfirmSecret] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [autoLockOnLeave, setAutoLockOnLeave] = useState(true);

  const [recoveryMode, setRecoveryMode] = useState<RecoveryCreationMode>('auto');
  const [customRecovery, setCustomRecovery] = useState('');
  const [confirmCustomRecovery, setConfirmCustomRecovery] = useState('');
  const [showCustomRecovery, setShowCustomRecovery] = useState(false);

  const [generatedRecoveryCode, setGeneratedRecoveryCode] = useState('');
  const [savedRecoveryMode, setSavedRecoveryMode] = useState<RecoveryCreationMode>('auto');
  const [copiedRecovery, setCopiedRecovery] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Only reset internal wizard state when the modal transitions from closed -> open.
  // Do NOT depend on `existingConfig` while open, otherwise saving config mid-flow would reset step back to `choose_new`.
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      verifiedOldSecretRef.current = '';
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;
    verifiedOldSecretRef.current = '';

    const needsVerification =
      ((intent === 'change' || intent === 'change_recovery') &&
        Boolean(existingConfig?.enabled && existingConfig.credentialHash)) ||
      ((intent === 'verify_enable' || intent === 'verify_biometric') &&
        Boolean(existingConfig?.credentialHash));

    setError(null);
    setIsSaving(false);
    setCurrentSecret('');
    setRecoveryVerifyInput('');
    setSecret('');
    setConfirmSecret('');
    setShowSecret(false);
    setRecoveryMode('auto');
    setCustomRecovery('');
    setConfirmCustomRecovery('');
    setShowCustomRecovery(false);
    setCopiedRecovery(false);
    setVerifyMode('credential');

    if (intent === 'recovery_only' && initialRecoveryCode) {
      setGeneratedRecoveryCode(initialRecoveryCode);
      setSavedRecoveryMode('auto');
      setStep('show_recovery');
      return;
    }

    setMode(existingConfig?.mode ?? 'pin4');
    setAutoLockOnLeave(existingConfig?.autoLockOnLeave ?? true);
    setGeneratedRecoveryCode('');

    if (needsVerification) {
      setStep('verify_current');
    } else if (intent === 'change_recovery') {
      setStep('choose_recovery');
    } else {
      setStep('choose_new');
    }
  }, [open, intent, existingConfig, initialRecoveryCode]);

  const handleModeSwitch = (nextMode: AppLockMode) => {
    setMode(nextMode);
    setSecret('');
    setConfirmSecret('');
    setError(null);
  };

  const handleRecoveryModeSwitch = (nextMode: RecoveryCreationMode) => {
    setRecoveryMode(nextMode);
    setError(null);
  };

  const validateCustomRecoveryFields = (pinOrPassword?: string): string | null => {
    if (recoveryMode !== 'custom') return null;
    const trimmed = customRecovery.trim();
    const trimmedConfirm = confirmCustomRecovery.trim();

    if (trimmed.length < 8) {
      return 'Mã khôi phục tự nhập cần tối thiểu 8 ký tự.';
    }
    if (trimmed !== trimmedConfirm) {
      return 'Mã khôi phục nhập lại chưa khớp. Vui lòng kiểm tra lại.';
    }
    if (
      pinOrPassword &&
      normalizeRecoveryCode(trimmed) === normalizeRecoveryCode(pinOrPassword)
    ) {
      return 'Mã khôi phục không nên đặt trùng với mã PIN / mật khẩu.';
    }
    return null;
  };

  const handleVerifyCurrent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!existingConfig) {
      setStep(intent === 'change_recovery' ? 'choose_recovery' : 'choose_new');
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
        const msg =
          verifyMode === 'recovery'
            ? 'Mã khôi phục không đúng. Vui lòng kiểm tra lại.'
            : 'Mã PIN / mật khẩu hiện tại chưa đúng.';
        setError(msg);
        onNotify(msg);
        return;
      }
      const matchedSecret = currentSecret;
      setCurrentSecret('');
      setRecoveryVerifyInput('');

      const buildOrUnwrapSession = async (
        secretInput: string,
        fallbackSalt: string,
        fallbackIterations: number
      ): Promise<RamEncryptionSession | null> => {
        if (!isWebCryptoAvailable()) return null;
        const envInfo = getStoredEnvelopeInfo();
        if (envInfo?.version === 2) {
          const kek = await deriveWrappingKeyFromCredential(
            secretInput,
            envInfo.salt,
            envInfo.iterations
          );
          const dek = await unwrapDekWithKek(envInfo.wrappedDek, envInfo.wrapIv, kek, false);
          return {
            dek,
            salt: envInfo.salt,
            iterations: envInfo.iterations,
            wrapIv: envInfo.wrapIv,
            wrappedDek: envInfo.wrappedDek,
          };
        }
        return generateAndWrapDek(secretInput, fallbackSalt, fallbackIterations);
      };

      if (intent === 'verify_enable') {
        if (verifyMode === 'credential') {
          const salt =
            existingConfig.encryptionSalt || generateRandomSalt(ENCRYPTION_SALT_BYTES);
          const iterations = existingConfig.encryptionIterations || PBKDF2_ITERATIONS;
          const ramSession = await buildOrUnwrapSession(matchedSecret, salt, iterations);
          const updatedConfig: AppLockConfig = {
            ...existingConfig,
            enabled: true,
            encryptionSalt: ramSession?.salt || salt,
            encryptionIterations: ramSession?.iterations || iterations,
            updatedAt: new Date().toISOString(),
          };
          await onVerifyEnable?.(ramSession, updatedConfig);
          onClose();
          return;
        }
        setStep('choose_new');
        return;
      }

      if (intent === 'verify_biometric') {
        const salt =
          existingConfig.encryptionSalt || generateRandomSalt(ENCRYPTION_SALT_BYTES);
        const iterations = existingConfig.encryptionIterations || PBKDF2_ITERATIONS;
        const ramSession = await buildOrUnwrapSession(matchedSecret, salt, iterations);
        await onVerifyBiometric?.(ramSession);
        onClose();
        return;
      }

      if (intent === 'change' && verifyMode === 'credential') {
        verifiedOldSecretRef.current = matchedSecret;
      } else {
        verifiedOldSecretRef.current = '';
      }
      setStep(intent === 'change_recovery' ? 'choose_recovery' : 'choose_new');
    } catch {
      const msg = 'Không thể xác thực lúc này. Vui lòng thử lại.';
      setError(msg);
      onNotify(msg);
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveNewCredential = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setError(null);

    let validationError: string | null = null;
    if (mode === 'pin4' && !/^\d{4}$/.test(secret)) {
      validationError = 'Mã PIN 4 số cần đúng 4 chữ số (0–9).';
    } else if (mode === 'pin6' && !/^\d{6}$/.test(secret)) {
      validationError = 'Mã PIN 6 số cần đúng 6 chữ số (0–9).';
    } else if (mode === 'password' && secret.trim().length < 4) {
      validationError = 'Mật khẩu cần tối thiểu 4 ký tự.';
    } else if (secret !== confirmSecret) {
      validationError = 'Mã PIN / mật khẩu xác nhận chưa khớp.';
    } else {
      validationError = validateCustomRecoveryFields(secret);
    }

    if (validationError) {
      setError(validationError);
      onNotify(validationError);
      return;
    }

    setIsSaving(true);
    try {
      const { config, recoveryCode } = await createAppLockConfig({
        mode,
        credential: secret,
        autoLockOnLeave,
        customRecoveryCode: recoveryMode === 'custom' ? customRecovery.trim() : undefined,
      });

      let ramSession: RamEncryptionSession | null = null;
      let rewrapOnly = false;
      if (isWebCryptoAvailable()) {
        const newSalt = config.encryptionSalt || generateRandomSalt(ENCRYPTION_SALT_BYTES);
        const newIterations = config.encryptionIterations || PBKDF2_ITERATIONS;
        const envInfo = getStoredEnvelopeInfo();
        const oldSecret = verifiedOldSecretRef.current;

        if (intent === 'change' && oldSecret && envInfo?.version === 2) {
          // Wrap the SAME DEK with the new PIN's KEK (no full data re-encryption needed)
          ramSession = await rewrapDekWithNewCredential({
            wrappedDek: envInfo.wrappedDek,
            wrapIv: envInfo.wrapIv,
            oldCredential: oldSecret,
            oldSalt: envInfo.salt,
            oldIterations: envInfo.iterations,
            newCredential: secret,
            newSalt,
            newIterations,
          });
          rewrapOnly = true;
        } else {
          ramSession = await generateAndWrapDek(secret, newSalt, newIterations);
        }
      }

      await onSaveConfig(config, ramSession, { rewrapOnly });
      verifiedOldSecretRef.current = '';
      setSecret('');
      setConfirmSecret('');
      setCustomRecovery('');
      setConfirmCustomRecovery('');
      setGeneratedRecoveryCode(recoveryCode);
      setSavedRecoveryMode(recoveryMode);
      setStep('show_recovery');
      onNotify(
        rewrapOnly
          ? `Đã đổi mã khóa (${getAppLockModeLabel(mode)}) & bọc lại khóa DEK an toàn.`
          : `Đã lưu mã khóa (${getAppLockModeLabel(mode)}) & mã hóa dữ liệu cục bộ.`
      );
    } catch {
      const msg = 'Không thể lưu mã khóa lúc này. Vui lòng thử lại.';
      setError(msg);
      onNotify(msg);
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveNewRecoveryOnly = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving || !existingConfig) return;
    setError(null);

    const validationError = validateCustomRecoveryFields();
    if (validationError) {
      setError(validationError);
      onNotify(validationError);
      return;
    }

    setIsSaving(true);
    try {
      const { config, recoveryCode } = await regenerateAppLockRecoveryCode(
        existingConfig,
        recoveryMode === 'custom' ? customRecovery.trim() : undefined
      );
      await onSaveConfig(config);
      setGeneratedRecoveryCode(recoveryCode);
      setSavedRecoveryMode(recoveryMode);
      setStep('show_recovery');
      onNotify('Đã cập nhật mã khôi phục mới.');
    } catch {
      const msg = 'Không thể tạo mã khôi phục mới. Vui lòng thử lại.';
      setError(msg);
      onNotify(msg);
    } finally {
      setIsSaving(false);
    }
  };

  const handleCopyRecovery = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(generatedRecoveryCode);
      } else if (!copyTextFallback(generatedRecoveryCode)) {
        throw new Error('Clipboard unavailable');
      }
      setCopiedRecovery(true);
      onNotify('Đã sao chép mã khôi phục dự phòng.');
      window.setTimeout(() => setCopiedRecovery(false), 2000);
    } catch {
      if (copyTextFallback(generatedRecoveryCode)) {
        setCopiedRecovery(true);
        onNotify('Đã sao chép mã khôi phục dự phòng.');
        window.setTimeout(() => setCopiedRecovery(false), 2000);
      } else {
        onNotify('Không thể sao chép tự động, vui lòng ghi lại mã trên màn hình.');
      }
    }
  };

  const renderRecoverySelectorSection = () => (
    <div className="space-y-3 rounded-xl border border-slate-200/80 dark:border-white/10 bg-slate-50/70 dark:bg-[#1C1C1E]/55 p-3.5">
      <div className="space-y-1.5">
        <span className="block text-xs font-semibold text-slate-700 dark:text-[#F4F4F5]">
          Chế độ tạo Mã khôi phục
        </span>
        <div className="grid grid-cols-2 rounded-xl border border-slate-200/80 dark:border-white/10 bg-slate-200/60 dark:bg-[#2C2C2E]/80 p-1 gap-1">
          <button
            type="button"
            onClick={() => handleRecoveryModeSwitch('auto')}
            className={`min-h-[36px] rounded-lg px-2.5 text-xs font-semibold transition-colors cursor-pointer ${
              recoveryMode === 'auto'
                ? 'bg-white dark:bg-[#3A3A3C] text-blue-600 dark:text-blue-400 shadow-xs'
                : 'text-slate-600 dark:text-[#A1A1AA] hover:text-slate-900 dark:hover:text-[#F4F4F5]'
            }`}
          >
            Tự động (Ngẫu nhiên)
          </button>
          <button
            type="button"
            onClick={() => handleRecoveryModeSwitch('custom')}
            className={`min-h-[36px] rounded-lg px-2.5 text-xs font-semibold transition-colors cursor-pointer ${
              recoveryMode === 'custom'
                ? 'bg-white dark:bg-[#3A3A3C] text-blue-600 dark:text-blue-400 shadow-xs'
                : 'text-slate-600 dark:text-[#A1A1AA] hover:text-slate-900 dark:hover:text-[#F4F4F5]'
            }`}
          >
            Tự nhập mã riêng
          </button>
        </div>
      </div>

      {recoveryMode === 'auto' ? (
        <p className="text-[11px] text-slate-500 dark:text-[#A1A1AA] leading-relaxed">
          Hệ thống sẽ tự sinh một mã ngẫu nhiên định dạng{' '}
          <span className="font-mono font-semibold text-slate-700 dark:text-[#F4F4F5]">
            XXXX-XXXX-XXXX
          </span>{' '}
          và hiển thị ngay sau khi bạn bấm lưu.
        </p>
      ) : (
        <div className="space-y-3">
          <div className="flex items-start gap-2 rounded-lg border border-amber-300/75 dark:border-amber-500/30 bg-amber-50/80 dark:bg-amber-500/15 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-300" />
            <span>Không nên đặt trùng mã PIN hoặc thông tin dễ đoán</span>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="custom-recovery-input"
                className="text-xs font-semibold text-slate-700 dark:text-[#F4F4F5]"
              >
                Mã khôi phục riêng (tối thiểu 8 ký tự)
              </label>
              <span className="text-[11px] font-medium tabular-nums text-slate-400 dark:text-[#A1A1AA]">
                {customRecovery.trim().length} ký tự
              </span>
            </div>
            <div className="relative">
              <input
                id="custom-recovery-input"
                type={showCustomRecovery ? 'text' : 'password'}
                value={customRecovery}
                onChange={(e) => {
                  setCustomRecovery(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="VD: ThầyHùng@2026 hoặc chuỗi dễ nhớ"
                autoComplete="off"
                spellCheck={false}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] pl-3.5 pr-11 text-sm text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
              <button
                type="button"
                onClick={() => setShowCustomRecovery((v) => !v)}
                aria-label={showCustomRecovery ? 'Ẩn mã khôi phục' : 'Hiện mã khôi phục'}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5] cursor-pointer"
              >
                {showCustomRecovery ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="custom-recovery-confirm"
              className="block text-xs font-semibold text-slate-700 dark:text-[#F4F4F5]"
            >
              Nhập lại mã khôi phục để xác nhận
            </label>
            <input
              id="custom-recovery-confirm"
              type={showCustomRecovery ? 'text' : 'password'}
              value={confirmCustomRecovery}
              onChange={(e) => {
                setConfirmCustomRecovery(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Nhập lại đúng chuỗi mã khôi phục ở trên"
              autoComplete="off"
              spellCheck={false}
              className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3.5 text-sm text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>
        </div>
      )}
    </div>
  );

  const isPinMode = mode === 'pin4' || mode === 'pin6';
  const pinLen = mode === 'pin6' ? 6 : 4;

  const handleSheetClose = () => {
    if (intent === 'verify_biometric') {
      onCancelBiometricVerify?.();
    }
    verifiedOldSecretRef.current = '';
    onClose();
  };

  const title =
    step === 'show_recovery'
      ? 'Mã khôi phục dự phòng'
      : step === 'verify_current'
      ? intent === 'verify_enable'
        ? 'Xác nhận PIN để bật khóa & mã hóa'
        : intent === 'verify_biometric'
        ? 'Xác nhận PIN để lưu khóa vân tay'
        : 'Xác nhận mã khóa hiện tại'
      : step === 'choose_recovery'
      ? 'Tạo lại / Đổi mã khôi phục'
      : existingConfig
      ? 'Đổi mã PIN / Mật khẩu'
      : 'Thiết lập khóa ứng dụng';

  const subtitle =
    step === 'show_recovery'
      ? 'Lưu lại mã này để mở khóa khi lỡ quên mã PIN'
      : step === 'verify_current'
      ? intent === 'verify_enable'
        ? 'Nhập PIN hiện tại để bọc khóa dữ liệu AES-GCM cho bộ nhớ cục bộ'
        : intent === 'verify_biometric'
        ? 'Xác thực PIN để nạp khóa DEK không trích xuất vào IndexedDB cho mở khóa vân tay'
        : 'Xác thực trước khi thay đổi khóa bảo vệ'
      : step === 'choose_recovery'
      ? 'Chọn tạo mã ngẫu nhiên mới hoặc tự nhập mã khôi phục dễ nhớ'
      : 'Bảo vệ lịch giảng dạy riêng tư bằng AES-GCM trên thiết bị';

  return (
    <BottomSheet
      open={open}
      onClose={handleSheetClose}
      preventDismiss={step === 'show_recovery'}
      title={title}
      subtitle={subtitle}
      footer={
        step === 'show_recovery' ? (
          <button
            type="button"
            onClick={handleSheetClose}
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 transition-colors cursor-pointer"
          >
            Tôi đã lưu mã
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
                      : e.target.value
                          .replace(/\D/g, '')
                          .slice(0, existingConfig.mode === 'pin6' ? 6 : 4);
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
                placeholder="XXXX-XXXX-XXXX hoặc mã riêng"
                autoFocus
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3.5 text-center font-mono text-sm font-semibold tracking-wider text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>
          )}

          {error && (
            <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
              {error}
            </p>
          )}

          {intent !== 'verify_biometric' && (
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
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={handleSheetClose}
              className="min-h-[42px] rounded-xl px-4 text-xs font-semibold text-slate-600 dark:text-[#A1A1AA] hover:bg-slate-100 dark:hover:bg-[#3A3A3C] cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="min-h-[42px] rounded-xl bg-blue-600 px-5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 cursor-pointer"
            >
              {intent === 'verify_biometric' ? 'Xác nhận & Lưu vân tay' : 'Tiếp tục'}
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

          {/* Recovery Mode Selector (Auto Random vs Custom) */}
          {renderRecoverySelectorSection()}

          {/* Auto-lock checkbox */}
          <label className="flex items-start gap-3 rounded-xl border border-slate-200/75 dark:border-white/10 bg-white/55 dark:bg-[#1C1C1E]/60 p-3 cursor-pointer">
            <input
              type="checkbox"
              checked={autoLockOnLeave}
              onChange={(e) => setAutoLockOnLeave(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
            />
            <span className="text-xs leading-relaxed text-slate-700 dark:text-[#F4F4F5]">
              <strong>Tự động khóa sau 1 phút</strong>
              <span className="block text-[11px] text-slate-500 dark:text-[#A1A1AA]">
                Tự động khóa sau 1 phút khi thoát ứng dụng.
              </span>
            </span>
          </label>

          {error && (
            <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={isSaving}
              onClick={handleSheetClose}
              className="min-h-[44px] rounded-xl px-4 text-xs font-semibold text-slate-600 dark:text-[#A1A1AA] hover:bg-slate-100 dark:hover:bg-[#3A3A3C] disabled:opacity-50 cursor-pointer"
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

      {step === 'choose_recovery' && existingConfig && (
        <form onSubmit={handleSaveNewRecoveryOnly} className="space-y-4">
          <p className="text-xs text-slate-600 dark:text-[#A1A1AA] leading-relaxed">
            Mã PIN / mật khẩu hiện tại vẫn giữ nguyên. Mã khôi phục cũ sẽ bị vô hiệu hóa ngay sau khi bạn lưu mã khôi phục mới.
          </p>

          {renderRecoverySelectorSection()}

          {error && (
            <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={isSaving}
              onClick={handleSheetClose}
              className="min-h-[44px] rounded-xl px-4 text-xs font-semibold text-slate-600 dark:text-[#A1A1AA] hover:bg-slate-100 dark:hover:bg-[#3A3A3C] disabled:opacity-50 cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-blue-600 px-5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 transition-colors cursor-pointer"
            >
              <KeyRound className="h-4 w-4" />
              {isSaving ? 'Đang lưu...' : 'Lưu mã khôi phục mới'}
            </button>
          </div>
        </form>
      )}

      {step === 'show_recovery' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-blue-200/80 dark:border-blue-800/50 bg-blue-50/75 dark:bg-blue-950/35 p-4 space-y-3">
            <div className="flex items-center gap-2 text-blue-700 dark:text-blue-300">
              <KeyRound className="h-4 w-4 shrink-0" />
              <span className="text-xs font-semibold">
                {savedRecoveryMode === 'custom'
                  ? 'Mã khôi phục riêng của bạn đã được lưu'
                  : 'Mã khôi phục dự phòng của bạn'}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-xl border border-blue-200/80 dark:border-blue-800/60 bg-white/85 dark:bg-[#1C1C1E]/85 px-3.5 py-3">
              <span className="min-w-0 break-all font-mono text-base sm:text-lg font-bold tracking-wider text-slate-900 dark:text-[#F4F4F5] tabular-nums select-all">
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
                    Sao chép mã
                  </>
                )}
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-[#A1A1AA] leading-relaxed">
              Mã PIN và mã khôi phục chỉ lưu dạng băm <strong className="text-slate-900 dark:text-[#F4F4F5]">SHA-256</strong>, còn dữ liệu lịch dạy cục bộ được mã hóa bằng <strong className="text-slate-900 dark:text-[#F4F4F5]">AES-GCM + PBKDF2</strong> với khóa chỉ giữ tạm trong RAM. Hãy ghi nhớ hoặc sao chép mã này trước khi bấm <strong>Tôi đã lưu mã</strong>.
            </p>
          </div>
        </div>
      )}
    </BottomSheet>
  );
};
