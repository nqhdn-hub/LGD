import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, Eye, EyeOff, Lock, ShieldAlert, Trash2 } from 'lucide-react';
import type { AppLockConfig } from '../types/schedule';
import {
  getAppLockModeLabel,
  loadStandaloneAppLock,
  verifyAppLockCredential,
} from '../utils/appLock';
import {
  decryptJsonWithKey,
  deriveEncryptionKeyFromCredential,
  deriveWrappingKeyFromCredential,
  type EncryptedStorageEnvelope,
  isWebCryptoAvailable,
  unwrapDekWithKek,
} from '../utils/cryptoStorage';
import {
  getStoredEnvelopeInfo,
  isLocalDataEncrypted,
  STORAGE_KEY,
  type RamEncryptionSession,
} from '../utils/storage';
import { BottomSheet } from './BottomSheet';

interface ClearDataConfirmModalProps {
  open: boolean;
  hasPinLock: boolean;
  appLock?: AppLockConfig;
  busy?: boolean;
  onClose: () => void;
  onConfirmClear: (verifiedRamSession?: RamEncryptionSession | null) => Promise<void> | void;
}

export const ClearDataConfirmModal: React.FC<ClearDataConfirmModalProps> = ({
  open,
  hasPinLock,
  appLock,
  busy = false,
  onClose,
  onConfirmClear,
}) => {
  const effectiveLock = appLock ?? loadStandaloneAppLock();
  const lockMode = effectiveLock?.mode ?? 'password';
  const isPinMode = lockMode === 'pin4' || lockMode === 'pin6';
  const expectedPinLength = lockMode === 'pin6' ? 6 : 4;

  const pinInputRef = useRef<HTMLInputElement>(null);
  const confirmTextInputRef = useRef<HTMLInputElement>(null);

  const [secretInput, setSecretInput] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [pinVerified, setPinVerified] = useState(false);
  const [verifiedSession, setVerifiedSession] = useState<RamEncryptionSession | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [confirmWord, setConfirmWord] = useState('');

  useEffect(() => {
    if (!open) return;
    setSecretInput('');
    setShowSecret(false);
    setVerifying(false);
    setPinVerified(false);
    setVerifiedSession(null);
    setErrorMsg(null);
    setConfirmWord('');

    const timer = window.setTimeout(() => {
      if (hasPinLock) {
        pinInputRef.current?.focus();
      } else {
        confirmTextInputRef.current?.focus();
      }
    }, 80);
    return () => window.clearTimeout(timer);
  }, [open, hasPinLock]);

  const verifyCurrentCredential = useCallback(
    async (candidate: string) => {
      if (verifying || busy || pinVerified) return;
      if (!candidate) {
        setErrorMsg(
          isPinMode
            ? `Vui lòng nhập ${getAppLockModeLabel(lockMode).toLowerCase()} hiện tại.`
            : 'Vui lòng nhập mật khẩu hiện tại.'
        );
        return;
      }

      setVerifying(true);
      setErrorMsg(null);

      try {
        let valid = true;
        let unwrappedSession: RamEncryptionSession | null = null;

        if (effectiveLock?.credentialHash && effectiveLock?.credentialSalt) {
          const hashOk = await verifyAppLockCredential(effectiveLock, candidate);
          if (!hashOk) {
            valid = false;
          }
        } else if (!isLocalDataEncrypted()) {
          valid = false;
        }

        if (valid && isWebCryptoAvailable()) {
          const storedInfo = getStoredEnvelopeInfo();
          if (storedInfo?.version === 2) {
            try {
              const kek = await deriveWrappingKeyFromCredential(
                candidate,
                storedInfo.salt,
                storedInfo.iterations
              );
              const dek = await unwrapDekWithKek(
                storedInfo.wrappedDek,
                storedInfo.wrapIv,
                kek,
                false
              );
              unwrappedSession = {
                dek,
                salt: storedInfo.salt,
                iterations: storedInfo.iterations,
                wrapIv: storedInfo.wrapIv,
                wrappedDek: storedInfo.wrappedDek,
              };
            } catch {
              valid = false;
            }
          } else if (storedInfo?.version === 1) {
            try {
              const v1Key = await deriveEncryptionKeyFromCredential(
                candidate,
                storedInfo.salt,
                storedInfo.iterations
              );
              const raw = localStorage.getItem(STORAGE_KEY);
              if (raw) {
                const parsed = JSON.parse(raw) as EncryptedStorageEnvelope;
                await decryptJsonWithKey(parsed, v1Key);
              }
            } catch {
              valid = false;
            }
          }
        }

        if (!valid) {
          setPinVerified(false);
          setVerifiedSession(null);
          setErrorMsg(
            isPinMode
              ? 'Mã PIN chưa đúng. Dữ liệu không bị xóa, vui lòng thử lại.'
              : 'Mật khẩu chưa đúng. Dữ liệu không bị xóa, vui lòng thử lại.'
          );
          if (isPinMode) {
            setSecretInput('');
          }
          window.setTimeout(() => {
            pinInputRef.current?.focus();
            if (!isPinMode) pinInputRef.current?.select();
          }, 40);
          return;
        }

        setPinVerified(true);
        setVerifiedSession(unwrappedSession);
        setErrorMsg(null);
      } finally {
        setVerifying(false);
      }
    },
    [verifying, busy, pinVerified, isPinMode, lockMode, effectiveLock]
  );

  const isConfirmWordValid = confirmWord.trim().toUpperCase() === 'XOA';
  const canExecuteClear = hasPinLock ? pinVerified : isConfirmWordValid;

  const handleConfirmClearClick = async () => {
    if (!canExecuteClear || busy || verifying) return;
    await onConfirmClear(hasPinLock ? verifiedSession : null);
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <BottomSheet
      open={open}
      onClose={() => {
        if (!busy && !verifying) onClose();
      }}
      preventDismiss={busy || verifying}
      historyPriority={12}
      title={hasPinLock ? 'Xác thực trước khi xóa hết dữ liệu' : 'Cảnh báo xóa hết dữ liệu'}
      subtitle={
        hasPinLock
          ? 'Nhập đúng mã PIN / mật khẩu hiện tại để mở khóa nút xóa vĩnh viễn.'
          : 'Hành động này sẽ xóa sạch dữ liệu giảng dạy và không thể hoàn tác.'
      }
      footer={
        <div className="flex gap-2.5">
          <button
            type="button"
            disabled={busy || verifying}
            onClick={onClose}
            className="min-h-[44px] flex-1 rounded-xl border border-slate-200 dark:border-[#3F3F42] text-sm font-medium text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#3A3A3C] disabled:opacity-50 cursor-pointer"
          >
            Hủy
          </button>
          <button
            type="button"
            disabled={!canExecuteClear || busy || verifying}
            onClick={() => void handleConfirmClearClick()}
            className="inline-flex min-h-[44px] flex-[1.5] items-center justify-center gap-1.5 rounded-xl bg-rose-600 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <Trash2 className="h-4 w-4 shrink-0" />
            {busy ? 'Đang xóa...' : 'Xóa vĩnh viễn'}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Explicit irreversible warning */}
        <div className="rounded-2xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/85 dark:bg-rose-950/35 p-3.5 flex items-start gap-2.5">
          <AlertTriangle
            className="h-4.5 w-4.5 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400"
            aria-hidden="true"
          />
          <div className="space-y-1 text-xs leading-relaxed text-rose-900 dark:text-rose-200">
            <p className="font-semibold">Hành động không thể hoàn tác</p>
            <p>
              Toàn bộ <strong>lịch dạy, lớp học, môn học, trường dạy, năm học và thống kê</strong>{' '}
              sẽ bị xóa vĩnh viễn khỏi thiết bị (và đồng bộ trạng thái trống lên Cloud nếu đang đăng
              nhập). Chế độ giao diện Sáng/Tối vẫn được giữ nguyên.
            </p>
          </div>
        </div>

        {hasPinLock ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void verifyCurrentCredential(secretInput);
            }}
            className="space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-[#F4F4F5]">
                <Lock className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                {isPinMode
                  ? `Xác thực ${getAppLockModeLabel(lockMode)}`
                  : 'Xác thực mật khẩu khóa ứng dụng'}
              </span>
              {pinVerified && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Đã xác thực
                </span>
              )}
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 px-3 py-2 text-xs font-medium text-rose-700 dark:text-rose-300"
              >
                {errorMsg}
              </div>
            )}

            {pinVerified ? (
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/80 dark:bg-emerald-950/35 px-3 py-2.5 flex items-start gap-2">
                <CheckCircle2
                  className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400"
                  aria-hidden="true"
                />
                <p className="text-xs font-medium text-emerald-900 dark:text-emerald-200 leading-relaxed">
                  Xác thực thành công. Nhấn nút <strong>Xóa vĩnh viễn</strong> bên dưới để xóa sạch
                  toàn bộ dữ liệu giảng dạy.
                </p>
              </div>
            ) : (
              <div className="flex items-stretch gap-2">
                <div className="relative min-w-0 flex-1">
                  <input
                    ref={pinInputRef}
                    type={showSecret ? 'text' : 'password'}
                    inputMode={isPinMode ? 'numeric' : 'text'}
                    maxLength={isPinMode ? expectedPinLength : undefined}
                    autoComplete="current-password"
                    disabled={verifying || busy}
                    placeholder={
                      isPinMode
                        ? `Nhập ${expectedPinLength} chữ số...`
                        : 'Nhập mật khẩu hiện tại...'
                    }
                    aria-label={
                      isPinMode ? `Nhập ${getAppLockModeLabel(lockMode)}` : 'Nhập mật khẩu hiện tại'
                    }
                    value={secretInput}
                    onChange={(e) => {
                      const raw = e.target.value;
                      const nextVal = isPinMode
                        ? raw.replace(/\D/g, '').slice(0, expectedPinLength)
                        : raw;
                      setSecretInput(nextVal);
                      if (errorMsg) setErrorMsg(null);
                      if (isPinMode && nextVal.length === expectedPinLength) {
                        void verifyCurrentCredential(nextVal);
                      }
                    }}
                    className={`h-11 w-full rounded-xl border bg-white dark:bg-[#3A3A3C] pl-3 pr-10 text-sm text-slate-900 dark:text-[#F4F4F5] focus:outline-none focus:ring-2 ${
                      errorMsg
                        ? 'border-rose-400 dark:border-rose-600 focus:border-rose-500 focus:ring-rose-500/20'
                        : 'border-slate-200 dark:border-[#3F3F42] focus:border-blue-500 focus:ring-blue-500/20'
                    } ${isPinMode ? 'font-mono tracking-[0.25em]' : ''}`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowSecret((v) => !v)}
                    aria-label={showSecret ? 'Ẩn mã nhập' : 'Hiện mã nhập'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-[#F4F4F5] cursor-pointer"
                  >
                    {showSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={verifying || busy || !secretInput}
                  className="inline-flex h-11 shrink-0 items-center justify-center rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
                >
                  {verifying ? 'Đang kiểm tra...' : 'Xác thực'}
                </button>
              </div>
            )}
          </form>
        ) : (
          <div className="space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-[#F4F4F5]">
              <ShieldAlert
                className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400"
                aria-hidden="true"
              />
              <span>Xác nhận an toàn bằng từ khóa</span>
            </div>

            <label className="block space-y-1.5">
              <span className="block text-xs text-slate-600 dark:text-[#A1A1AA]">
                Nhập chữ <strong className="font-mono text-rose-600 dark:text-rose-400">XOA</strong>{' '}
                (không phân biệt hoa thường) để bật nút xóa vĩnh viễn:
              </span>
              <input
                ref={confirmTextInputRef}
                type="text"
                autoCapitalize="characters"
                autoComplete="off"
                disabled={busy}
                placeholder="Nhập XOA"
                aria-label="Nhập XOA để xác nhận xóa hết dữ liệu"
                value={confirmWord}
                onChange={(e) => setConfirmWord(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && isConfirmWordValid && !busy) {
                    e.preventDefault();
                    void handleConfirmClearClick();
                  }
                }}
                className="h-11 w-full rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 font-mono text-sm font-semibold uppercase tracking-wider text-slate-900 dark:text-[#F4F4F5] placeholder:font-sans placeholder:font-normal placeholder:normal-case placeholder:tracking-normal focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-500/20"
              />
            </label>
          </div>
        )}
      </div>
    </BottomSheet>,
    document.body
  );
};
