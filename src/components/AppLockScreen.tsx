import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Delete,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  Lock,
  Moon,
  Sun,
} from 'lucide-react';
import { useHistoryLayer } from '../hooks/useHistoryNavigation';
import type { AppLockConfig } from '../types/schedule';
import {
  generateRandomSalt,
  getAppLockModeLabel,
  isBiometricReady,
  verifyAppLockCredential,
  verifyAppLockRecoveryCode,
  verifyBiometricCredential,
} from '../utils/appLock';
import { hasBiometricDek, loadBiometricDek } from '../utils/biometricStorage';
import {
  deriveEncryptionKeyFromCredential,
  deriveWrappingKeyFromCredential,
  ENCRYPTION_SALT_BYTES,
  generateAndWrapDek,
  isWebCryptoAvailable,
  PBKDF2_ITERATIONS,
  unwrapDekWithKek,
} from '../utils/cryptoStorage';
import {
  getStoredEnvelopeInfo,
  isLocalDataEncrypted,
  isLocalDataV2Encrypted,
  type UnlockCryptoMaterial,
} from '../utils/storage';

interface AppLockScreenProps {
  config: AppLockConfig;
  isDark: boolean;
  onToggleDark: () => void;
  onUnlock: (material: UnlockCryptoMaterial | null) => Promise<boolean> | boolean | void;
  onRecoverSuccess: () => void;
}

export const AppLockScreen: React.FC<AppLockScreenProps> = ({
  config,
  isDark,
  onToggleDark,
  onUnlock,
  onRecoverSuccess,
}) => {
  const isPinMode = config.mode === 'pin4' || config.mode === 'pin6';
  const expectedPinLength = config.mode === 'pin6' ? 6 : 4;

  const [viewMode, setViewMode] = useState<'credential' | 'recovery'>('credential');
  const [pinValue, setPinValue] = useState('');
  const [passwordValue, setPasswordValue] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [recoveryInput, setRecoveryInput] = useState('');

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [biometricFallbackHint, setBiometricFallbackHint] = useState<string | null>(null);
  const [biometricDekReady, setBiometricDekReady] = useState<boolean>(false);
  const [failedCount, setFailedCount] = useState(0);
  const [shakeCount, setShakeCount] = useState(0);
  const [isErrorFlash, setIsErrorFlash] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);

  const verifyingRef = useRef(false);
  const autoBiometricTriggeredRef = useRef(false);
  const passwordInputRef = useRef<HTMLInputElement>(null);
  const recoveryInputRef = useRef<HTMLInputElement>(null);
  const encryptedOnDisk = isLocalDataEncrypted();
  const v2EncryptedOnDisk = isLocalDataV2Encrypted();
  const biometricFlagReady = isBiometricReady(config);
  const biometricReady =
    biometricFlagReady &&
    (!isWebCryptoAvailable() ? !encryptedOnDisk : v2EncryptedOnDisk && biometricDekReady);

  useEffect(() => {
    let cancelled = false;
    if (!biometricFlagReady) {
      setBiometricDekReady(false);
      setBiometricFallbackHint(null);
      return;
    }
    const credLabel = isPinMode ? 'mã PIN' : 'mật khẩu';
    if (!isWebCryptoAvailable()) {
      setBiometricDekReady(!encryptedOnDisk);
      if (encryptedOnDisk) {
        setBiometricFallbackHint(
          `Môi trường hiện tại chưa hỗ trợ Web Crypto API. Vui lòng nhập ${credLabel} để mở khóa.`
        );
      }
      return;
    }
    if (encryptedOnDisk && !v2EncryptedOnDisk) {
      setBiometricDekReady(false);
      setBiometricFallbackHint(
        `Vui lòng nhập ${credLabel} 1 lần để nâng cấp khóa bảo vệ và kích hoạt mở khóa vân tay.`
      );
      return;
    }
    void hasBiometricDek().then((available) => {
      if (cancelled) return;
      setBiometricDekReady(available);
      if (!available) {
        setBiometricFallbackHint(
          `Khóa vân tay chưa khả dụng trên trình duyệt này (hoặc chế độ ẩn danh). Vui lòng nhập ${credLabel} để mở khóa.`
        );
      } else {
        setBiometricFallbackHint(null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [biometricFlagReady, encryptedOnDisk, v2EncryptedOnDisk, isPinMode]);

  useHistoryLayer(
    viewMode === 'recovery',
    () => {
      setViewMode('credential');
      setErrorMsg(null);
      setPinValue('');
      setPasswordValue('');
    },
    { allowWhileLocked: true, priority: 100 }
  );

  const triggerError = useCallback((msg: string) => {
    setErrorMsg(msg);
    setFailedCount((c) => c + 1);
    setShakeCount((s) => s + 1);
    setIsErrorFlash(true);
    try {
      navigator.vibrate?.([45, 35, 45]);
    } catch {}
    window.setTimeout(() => {
      setIsErrorFlash(false);
    }, 420);
  }, []);

  const completeCredentialUnlock = useCallback(
    async (credential: string): Promise<boolean> => {
      if (!isWebCryptoAvailable()) {
        const res = await onUnlock(null);
        return res !== false;
      }

      const storedInfo = getStoredEnvelopeInfo();
      let material: UnlockCryptoMaterial;
      try {
        if (storedInfo?.version === 2) {
          const kek = await deriveWrappingKeyFromCredential(
            credential,
            storedInfo.salt,
            storedInfo.iterations
          );
          const dek = await unwrapDekWithKek(
            storedInfo.wrappedDek,
            storedInfo.wrapIv,
            kek,
            false
          );
          material = {
            kind: 'dek',
            session: {
              dek,
              salt: storedInfo.salt,
              iterations: storedInfo.iterations,
              wrapIv: storedInfo.wrapIv,
              wrappedDek: storedInfo.wrappedDek,
            },
          };
        } else if (storedInfo?.version === 1) {
          const v1Key = await deriveEncryptionKeyFromCredential(
            credential,
            storedInfo.salt,
            storedInfo.iterations
          );
          const newSalt = generateRandomSalt(ENCRYPTION_SALT_BYTES);
          const nextSession = await generateAndWrapDek(
            credential,
            newSalt,
            PBKDF2_ITERATIONS
          );
          material = {
            kind: 'v1_legacy',
            v1Key,
            nextSession,
          };
        } else {
          const salt = config.encryptionSalt || generateRandomSalt(ENCRYPTION_SALT_BYTES);
          const iterations = config.encryptionIterations || PBKDF2_ITERATIONS;
          const nextSession = await generateAndWrapDek(credential, salt, iterations);
          material = {
            kind: 'dek',
            session: nextSession,
          };
        }
      } catch {
        return false;
      }

      const res = await onUnlock(material);
      return res !== false;
    },
    [config.encryptionSalt, config.encryptionIterations, onUnlock]
  );

  const verifyPin = useCallback(
    async (candidate: string) => {
      if (verifyingRef.current) return;
      verifyingRef.current = true;
      setIsVerifying(true);
      try {
        const ok = await verifyAppLockCredential(config, candidate);
        if (ok) {
          const unlocked = await completeCredentialUnlock(candidate);
          if (unlocked) {
            setErrorMsg(null);
            return;
          }
          triggerError('Không thể giải mã dữ liệu cục bộ bằng mã PIN này.');
          window.setTimeout(() => {
            setPinValue('');
          }, 260);
        } else {
          triggerError('Mã PIN chưa đúng. Vui lòng thử lại.');
          window.setTimeout(() => {
            setPinValue('');
          }, 260);
        }
      } finally {
        verifyingRef.current = false;
        setIsVerifying(false);
      }
    },
    [config, completeCredentialUnlock, triggerError]
  );

  const handleDigitPress = useCallback(
    (digit: string) => {
      if (viewMode !== 'credential' || !isPinMode || verifyingRef.current) return;
      setErrorMsg(null);
      setPinValue((prev) => {
        if (prev.length >= expectedPinLength) return prev;
        const next = prev + digit;
        if (next.length === expectedPinLength) {
          void verifyPin(next);
        }
        return next;
      });
    },
    [viewMode, isPinMode, expectedPinLength, verifyPin]
  );

  const handleBackspace = useCallback(() => {
    if (viewMode !== 'credential' || !isPinMode || verifyingRef.current) return;
    setErrorMsg(null);
    setPinValue((prev) => prev.slice(0, -1));
  }, [viewMode, isPinMode]);

  // Support physical keyboard entry for PIN mode
  useEffect(() => {
    if (viewMode !== 'credential' || !isPinMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        handleDigitPress(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setPinValue('');
        setErrorMsg(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewMode, isPinMode, handleDigitPress, handleBackspace]);

  const handleBiometricUnlock = useCallback(
    async (silentOnCancel = false) => {
      if (verifyingRef.current || !biometricReady) return;
      verifyingRef.current = true;
      setIsVerifying(true);
      setErrorMsg(null);
      try {
        const res = await verifyBiometricCredential();
        if (res.ok) {
          if (!isWebCryptoAvailable()) {
            const ok = await onUnlock(null);
            if (ok === false) {
              setErrorMsg(
                `Không thể mở khóa dữ liệu. Vui lòng nhập ${isPinMode ? 'mã PIN' : 'mật khẩu'} để mở khóa.`
              );
            }
            return;
          }

          const dek = await loadBiometricDek();
          const envInfo = getStoredEnvelopeInfo();
          if (!dek || envInfo?.version !== 2) {
            setBiometricDekReady(false);
            const fallbackMsg = `Không thể đọc khóa vân tay từ trình duyệt. Vui lòng nhập ${isPinMode ? 'mã PIN' : 'mật khẩu'} để mở khóa.`;
            setBiometricFallbackHint(fallbackMsg);
            setErrorMsg(fallbackMsg);
            return;
          }

          const unlocked = await onUnlock({
            kind: 'dek',
            session: {
              dek,
              salt: envInfo.salt,
              iterations: envInfo.iterations,
              wrapIv: envInfo.wrapIv,
              wrappedDek: envInfo.wrappedDek,
            },
          });
          if (unlocked === false) {
            setBiometricDekReady(false);
            const fallbackMsg = `Khóa vân tay không khớp dữ liệu hiện tại. Vui lòng nhập ${isPinMode ? 'mã PIN' : 'mật khẩu'} để mở khóa.`;
            setBiometricFallbackHint(fallbackMsg);
            setErrorMsg(fallbackMsg);
          }
          return;
        }
        if (!silentOnCancel) {
          if (res.cancelled) {
            setErrorMsg(
              isPinMode
                ? 'Đã hủy quét vân tay. Vui lòng nhập mã PIN để mở khóa.'
                : 'Đã hủy quét vân tay. Vui lòng nhập mật khẩu để mở khóa.'
            );
          } else if (res.message) {
            setErrorMsg(res.message);
          }
        }
      } finally {
        verifyingRef.current = false;
        setIsVerifying(false);
      }
    },
    [biometricReady, isPinMode, onUnlock]
  );

  useEffect(() => {
    if (!biometricReady || viewMode !== 'credential' || autoBiometricTriggeredRef.current) {
      return;
    }
    const inIframe = (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();
    if (inIframe) return;

    autoBiometricTriggeredRef.current = true;
    const timer = window.setTimeout(() => {
      void handleBiometricUnlock(true);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [biometricReady, viewMode, handleBiometricUnlock]);

  useEffect(() => {
    if (viewMode === 'credential' && !isPinMode) {
      window.setTimeout(() => passwordInputRef.current?.focus(), 60);
    } else if (viewMode === 'recovery') {
      window.setTimeout(() => recoveryInputRef.current?.focus(), 60);
    }
  }, [viewMode, isPinMode]);

  const handleSubmitPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (verifyingRef.current) return;
    if (!passwordValue) {
      triggerError('Vui lòng nhập mật khẩu.');
      return;
    }
    verifyingRef.current = true;
    setIsVerifying(true);
    try {
      const ok = await verifyAppLockCredential(config, passwordValue);
      if (ok) {
        const unlocked = await completeCredentialUnlock(passwordValue);
        if (unlocked) {
          setErrorMsg(null);
          return;
        }
        triggerError('Không thể giải mã dữ liệu cục bộ bằng mật khẩu này.');
        setPasswordValue('');
      } else {
        triggerError('Mật khẩu chưa đúng. Vui lòng thử lại.');
        setPasswordValue('');
      }
    } finally {
      verifyingRef.current = false;
      setIsVerifying(false);
    }
  };

  const handleSubmitRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (verifyingRef.current) return;
    if (!recoveryInput.trim()) {
      triggerError('Vui lòng nhập mã khôi phục dự phòng.');
      return;
    }
    verifyingRef.current = true;
    setIsVerifying(true);
    try {
      const ok = await verifyAppLockRecoveryCode(config, recoveryInput);
      if (ok) {
        setErrorMsg(null);
        onRecoverSuccess();
      } else {
        triggerError('Mã khôi phục không khớp. Vui lòng kiểm tra lại.');
      }
    } finally {
      verifyingRef.current = false;
      setIsVerifying(false);
    }
  };

  const keypadDigits = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-between bg-gradient-to-br from-slate-50 via-blue-50/40 to-slate-100 dark:bg-none dark:bg-[#1C1C1E] text-slate-900 dark:text-[#F4F4F5] px-5 pt-safe pb-safe transition-colors duration-200 overflow-y-auto">
      {/* Subtle Ambient Light Layer */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-24 -right-20 h-72 w-72 rounded-full bg-blue-200/40 dark:bg-blue-500/[0.07] blur-3xl" />
        <div className="absolute bottom-1/4 -left-24 h-72 w-72 rounded-full bg-sky-100/50 dark:bg-white/[0.03] blur-3xl" />
      </div>

      {/* Top Bar */}
      <div className="relative z-10 mx-auto flex w-full max-w-md items-center justify-between pt-3">
        {viewMode === 'recovery' ? (
          <button
            type="button"
            onClick={() => {
              setViewMode('credential');
              setErrorMsg(null);
              setPinValue('');
              setPasswordValue('');
            }}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold text-slate-600 hover:bg-white/60 dark:text-[#A1A1AA] dark:hover:bg-[#2C2C2E]/70 transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
            Quay lại
          </button>
        ) : (
          <span className="text-xs font-medium text-slate-500 dark:text-[#A1A1AA] pl-1">
            {getAppLockModeLabel(config.mode)}
          </span>
        )}

        <button
          type="button"
          onClick={onToggleDark}
          aria-label={isDark ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
          className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/70 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 backdrop-blur-md text-slate-700 dark:text-amber-300 shadow-xs hover:bg-white/95 dark:hover:bg-[#3A3A3C]/90 transition-colors cursor-pointer"
        >
          {isDark ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
        </button>
      </div>

      {/* Center / Main Lock Content */}
      <div className="relative z-10 mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center py-6">
        {/* Brand Identity */}
        <div className="flex flex-col items-center text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-sm shadow-blue-600/25">
            {viewMode === 'recovery' ? (
              <KeyRound className="h-6 w-6" />
            ) : (
              <Lock className="h-6 w-6" />
            )}
          </div>
          <h1 className="mt-4 text-xl font-bold tracking-tight text-blue-600 dark:text-blue-400">
            LGD HUNG
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-[#A1A1AA]">
            {viewMode === 'recovery'
              ? 'Mở khóa bằng mã khôi phục dự phòng'
              : config.mode === 'pin4'
              ? 'Nhập mã PIN 4 số để mở khóa'
              : config.mode === 'pin6'
              ? 'Nhập mã PIN 6 số để mở khóa'
              : 'Nhập mật khẩu để mở khóa'}
          </p>
        </div>

        {/* Mode 1: Numeric PIN Keypad */}
        {viewMode === 'credential' && isPinMode && (
          <div className="mt-7 w-full flex flex-col items-center">
            {/* PIN Dots */}
            <div
              key={shakeCount}
              className={`flex items-center justify-center gap-3.5 py-2 ${
                shakeCount > 0 ? 'animate-pin-shake' : ''
              }`}
              aria-label={`Đã nhập ${pinValue.length} trên ${expectedPinLength} chữ số`}
            >
              {Array.from({ length: expectedPinLength }).map((_, idx) => {
                const filled = idx < pinValue.length;
                return (
                  <span
                    key={idx}
                    className={`h-4 w-4 rounded-full border-2 transition-all duration-150 ${
                      isErrorFlash
                        ? 'border-rose-500 bg-rose-500 scale-105'
                        : filled
                        ? 'border-blue-600 bg-blue-600 dark:border-blue-500 dark:bg-blue-500 scale-110'
                        : 'border-slate-300 dark:border-[#52525B] bg-transparent'
                    }`}
                  />
                );
              })}
            </div>

            {/* Reserved Error / Hint Message */}
            <div className="mt-2 min-h-[24px] px-4 text-center">
              {errorMsg ? (
                <p className="text-xs font-medium text-rose-600 dark:text-rose-400" role="alert">
                  {errorMsg}
                </p>
              ) : failedCount >= 3 ? (
                <p className="text-xs text-slate-500 dark:text-[#A1A1AA]">
                  Quên mã PIN? Chạm &ldquo;Quên mã?&rdquo; bên dưới để dùng mã khôi phục.
                </p>
              ) : null}
            </div>

            {/* Large One-Handed Glass Keypad */}
            <div className="mt-5 grid w-full max-w-[292px] grid-cols-3 gap-x-4 gap-y-3.5">
              {keypadDigits.map((digit) => (
                <button
                  key={digit}
                  type="button"
                  disabled={isVerifying}
                  onClick={() => handleDigitPress(digit)}
                  className="glass-panel mx-auto flex h-[68px] w-[68px] items-center justify-center rounded-full border border-white/75 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 text-2xl font-semibold tabular-nums text-slate-900 dark:text-[#F4F4F5] hover:bg-white/95 dark:hover:bg-[#3A3A3C]/85 active:scale-95 active:bg-blue-50/90 dark:active:bg-blue-950/60 active:border-blue-300 dark:active:border-blue-700 transition-all cursor-pointer select-none"
                >
                  {digit}
                </button>
              ))}

              {/* Bottom-Left: Forgot PIN */}
              <button
                type="button"
                onClick={() => {
                  setViewMode('recovery');
                  setErrorMsg(null);
                  setPinValue('');
                }}
                className="mx-auto flex h-[68px] w-[68px] items-center justify-center rounded-full text-xs font-semibold text-blue-600 dark:text-blue-400 hover:bg-white/50 dark:hover:bg-white/5 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
              >
                Quên mã?
              </button>

              {/* Bottom-Center: 0 */}
              <button
                type="button"
                disabled={isVerifying}
                onClick={() => handleDigitPress('0')}
                className="glass-panel mx-auto flex h-[68px] w-[68px] items-center justify-center rounded-full border border-white/75 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 text-2xl font-semibold tabular-nums text-slate-900 dark:text-[#F4F4F5] hover:bg-white/95 dark:hover:bg-[#3A3A3C]/85 active:scale-95 active:bg-blue-50/90 dark:active:bg-blue-950/60 active:border-blue-300 dark:active:border-blue-700 transition-all cursor-pointer select-none"
              >
                0
              </button>

              {/* Bottom-Right: Backspace */}
              <button
                type="button"
                disabled={isVerifying || pinValue.length === 0}
                onClick={handleBackspace}
                aria-label="Xóa một chữ số"
                className="mx-auto flex h-[68px] w-[68px] items-center justify-center rounded-full text-slate-600 dark:text-[#A1A1AA] hover:bg-white/50 dark:hover:bg-white/5 active:scale-95 disabled:opacity-35 disabled:cursor-not-allowed transition-all cursor-pointer"
              >
                <Delete className="h-6 w-6" />
              </button>
            </div>

            {biometricReady && (
              <button
                type="button"
                disabled={isVerifying}
                onClick={() => void handleBiometricUnlock(false)}
                aria-label="Mở khóa bằng vân tay"
                className="glass-panel mt-5 inline-flex min-h-[46px] items-center justify-center gap-2 rounded-2xl border border-white/75 dark:border-white/12 bg-white/80 dark:bg-[#2C2C2E]/80 px-5 text-xs font-semibold text-[#2563EB] dark:text-blue-400 shadow-xs hover:bg-white/95 dark:hover:bg-[#3A3A3C]/90 active:scale-95 disabled:opacity-50 transition-all cursor-pointer"
              >
                <Fingerprint className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span>{isVerifying ? 'Đang xác thực...' : 'Mở khóa bằng vân tay'}</span>
              </button>
            )}
            {biometricFallbackHint && !biometricReady && (
              <p className="mt-4 max-w-[290px] text-center text-[11px] text-slate-500 dark:text-[#A1A1AA] leading-relaxed">
                {biometricFallbackHint}
              </p>
            )}
          </div>
        )}

        {/* Mode 2: Password Form */}
        {viewMode === 'credential' && !isPinMode && (
          <form onSubmit={handleSubmitPassword} className="mt-7 w-full max-w-sm space-y-4">
            <div key={shakeCount} className={shakeCount > 0 ? 'animate-pin-shake' : ''}>
              <div className="relative">
                <input
                  ref={passwordInputRef}
                  type={showPassword ? 'text' : 'password'}
                  value={passwordValue}
                  onChange={(e) => {
                    setPasswordValue(e.target.value);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  placeholder="Nhập mật khẩu mở khóa..."
                  autoComplete="current-password"
                  className={`w-full min-h-[48px] rounded-xl border bg-white/80 dark:bg-[#3A3A3C]/80 backdrop-blur-md pl-4 pr-12 text-sm text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 ${
                    isErrorFlash
                      ? 'border-rose-500 focus:border-rose-500 focus:ring-rose-500/20'
                      : 'border-white/70 dark:border-white/12 focus:border-blue-500 focus:ring-blue-500/20'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:text-[#A1A1AA] dark:hover:text-[#F4F4F5] cursor-pointer"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {errorMsg && (
              <p className="text-xs font-medium text-rose-600 dark:text-rose-400 text-center" role="alert">
                {errorMsg}
              </p>
            )}

            <button
              type="submit"
              disabled={isVerifying}
              className="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white shadow-sm shadow-blue-600/25 hover:bg-blue-700 active:scale-[0.99] disabled:opacity-60 transition-all cursor-pointer"
            >
              {isVerifying ? 'Đang kiểm tra...' : 'Mở khóa'}
            </button>

            {biometricReady && (
              <button
                type="button"
                disabled={isVerifying}
                onClick={() => void handleBiometricUnlock(false)}
                aria-label="Mở khóa bằng vân tay"
                className="glass-panel inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-white/75 dark:border-white/12 bg-white/80 dark:bg-[#2C2C2E]/80 px-4 text-xs font-semibold text-[#2563EB] dark:text-blue-400 shadow-xs hover:bg-white/95 dark:hover:bg-[#3A3A3C]/90 active:scale-[0.99] disabled:opacity-50 transition-all cursor-pointer"
              >
                <Fingerprint className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span>{isVerifying ? 'Đang xác thực...' : 'Mở khóa bằng vân tay'}</span>
              </button>
            )}
            {biometricFallbackHint && !biometricReady && (
              <p className="text-center text-[11px] text-slate-500 dark:text-[#A1A1AA] leading-relaxed">
                {biometricFallbackHint}
              </p>
            )}

            <div className="text-center">
              <button
                type="button"
                onClick={() => {
                  setViewMode('recovery');
                  setErrorMsg(null);
                  setPasswordValue('');
                }}
                className="min-h-[40px] px-3 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                Quên mật khẩu? Dùng mã khôi phục
              </button>
            </div>
          </form>
        )}

        {/* Mode 3: Recovery Code Form */}
        {viewMode === 'recovery' && (
          <form onSubmit={handleSubmitRecovery} className="mt-7 w-full max-w-sm space-y-4">
            <div className="glass-panel rounded-2xl border border-white/70 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 p-4 space-y-3">
              <p className="text-xs text-slate-600 dark:text-[#A1A1AA] leading-relaxed">
                Nhập <strong className="text-slate-900 dark:text-[#F4F4F5]">Mã khôi phục dự phòng</strong> đã được cấp lúc thiết lập khóa.
                {encryptedOnDisk
                  ? ' Khi mở khóa bằng mã khôi phục, ứng dụng sẽ đồng bộ lại dữ liệu từ Google Cloud (nếu đã đăng nhập); dữ liệu mã hóa cục bộ theo PIN cũ sẽ được đặt lại.'
                  : ' Toàn bộ lịch giảng dạy sẽ được giữ nguyên an toàn.'}
              </p>

              <div key={shakeCount} className={shakeCount > 0 ? 'animate-pin-shake' : ''}>
                <input
                  ref={recoveryInputRef}
                  type="text"
                  value={recoveryInput}
                  onChange={(e) => {
                    setRecoveryInput(e.target.value.toUpperCase());
                    if (errorMsg) setErrorMsg(null);
                  }}
                  placeholder="XXXX-XXXX-XXXX hoặc mã riêng"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  spellCheck={false}
                  className={`w-full min-h-[48px] rounded-xl border bg-white/80 dark:bg-[#3A3A3C]/80 px-3.5 text-center font-mono text-base font-semibold tracking-wider text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 ${
                    isErrorFlash
                      ? 'border-rose-500 focus:border-rose-500 focus:ring-rose-500/20'
                      : 'border-slate-200/80 dark:border-white/12 focus:border-blue-500 focus:ring-blue-500/20'
                  }`}
                />
              </div>

              {errorMsg && (
                <p className="text-xs font-medium text-rose-600 dark:text-rose-400 text-center" role="alert">
                  {errorMsg}
                </p>
              )}

              <button
                type="submit"
                disabled={isVerifying}
                className="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white shadow-sm shadow-blue-600/25 hover:bg-blue-700 active:scale-[0.99] disabled:opacity-60 transition-all cursor-pointer"
              >
                {isVerifying
                  ? 'Đang xác minh...'
                  : encryptedOnDisk
                  ? 'Mở khóa bằng mã khôi phục'
                  : 'Mở khóa & giữ nguyên dữ liệu'}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Quiet Footer */}
      <div className="relative z-10 pb-4 text-center">
        <p className="text-[11px] text-slate-400 dark:text-[#A1A1AA]">
          Dữ liệu được mã hóa cục bộ AES-GCM &amp; PBKDF2 trên thiết bị
        </p>
      </div>
    </div>
  );
};
