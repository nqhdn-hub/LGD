import React, { useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  BookOpen,
  CalendarPlus,
  Check,
  ChevronRight,
  Cloud,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Fingerprint,
  KeyRound,
  Lock,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useHistoryLayer } from '../hooks/useHistoryNavigation';
import { isStaticViewerEmail } from '../config/sharing';
import type { AiSettingsSection } from '../types/ai';
import type {
  AppData,
  AppLockConfig,
  Course,
  School,
  Subject,
  TeachingSession,
} from '../types/schedule';
import {
  getCourseAcademicTerm,
  getCurrentSystemAcademicTerm,
  getSemesterLabel,
  getSessionAcademicTerm,
  getSuggestedAcademicYears,
  parseAcademicYearInput,
  validateDeleteAcademicYear,
} from '../utils/academic';
import { getAppLockModeLabel, loadBiometricCredentialId, loadStandaloneAppLock } from '../utils/appLock';
import {
  downloadExcelTemplate,
  type ExcelMergeResult,
  type ExcelValidationSummary,
  parseAndValidateExcelFile,
  type ParsedExcelRow,
} from '../utils/excelImport';
import { downloadScheduleICS } from '../utils/icsExport';
import { SCHOOL_COLOR_PALETTE } from '../utils/periods';
import {
  downloadBackupJSON,
  formatMergeSummaryMessage,
  isLocalDataEncrypted,
  mergeBackupData,
  type MergeImportStats,
  type RamEncryptionSession,
  validateBackupData,
} from '../utils/storage';
import { maskGeminiApiKey } from '../utils/aiStorage';
import {
  parseFirebaseConfigSnippet,
  type FirebaseRuntimeConfig,
} from '../utils/cloudSync';
import { ClearDataConfirmModal } from './ClearDataConfirmModal';
import { ExcelImportModal } from './ExcelImportModal';
import { PWAInstallButton } from './PWAInstallButton';

interface SettingsTabProps {
  data: AppData;
  schools: School[];
  subjects: Subject[];
  courses: Course[];
  sessions: TeachingSession[];
  availableAcademicYears: string[];
  onOpenSubjectManager: () => void;
  onAddAcademicYear: (year: string) => void;
  onDeleteAcademicYear: (year: string) => boolean | void;
  onAddSchool: (name: string, color: string) => void;
  onUpdateSchool: (id: string, name: string, color: string) => void;
  onDeleteSchool: (id: string) => void;
  onImportData: (incomingData: AppData) => Promise<MergeImportStats | null> | MergeImportStats | null;
  onImportExcelRows: (
    rows: ParsedExcelRow[]
  ) => Promise<ExcelMergeResult | null> | ExcelMergeResult | null;
  onClearAllData: (verifiedRamSession?: RamEncryptionSession | null) => Promise<void> | void;
  authUser: User | null;
  authLoading: boolean;
  authBusy: boolean;
  isSyncing: boolean;
  lastSyncedAt: number | null;
  firebaseConfigured: boolean;
  firebaseConfigSource?: 'localStorage' | 'env' | 'none';
  firebaseConfigValues?: FirebaseRuntimeConfig;
  onSaveFirebaseConfig?: (config: FirebaseRuntimeConfig) => Promise<boolean> | boolean;
  onResetFirebaseConfig?: () => Promise<boolean> | boolean;
  syncError: string | null;
  onGoogleSignIn: () => Promise<void> | void;
  onGoogleSignOut: () => Promise<void> | void;
  onSyncNow: () => Promise<void> | void;
  readOnly?: boolean;
  ownerEmail?: string;
  isOwnerAccount?: boolean;
  viewerEmails?: string[];
  onAddViewerEmail?: (email: string) => Promise<boolean> | boolean;
  onRemoveViewerEmail?: (email: string) => Promise<void> | void;
  appLock?: AppLockConfig;
  onToggleAppLockEnabled: (enabled: boolean) => void;
  onToggleAutoLockOnLeave: (autoLock: boolean) => void;
  onToggleBiometric: (enabled: boolean) => Promise<void> | void;
  onOpenPinSetup: (intent: 'setup' | 'change') => void;
  onRegenerateRecoveryCode: () => void;
  onLockNow: () => void;
  onFilePickerActiveChange?: (active: boolean) => void;
  onNotify: (msg: string) => void;
  isActive?: boolean;
  onExcelModalOpenChange?: (open: boolean) => void;
  onClearModalOpenChange?: (open: boolean) => void;
  geminiApiKey?: string | null;
  hasSavedGeminiApiKey?: boolean;
  onSaveGeminiApiKey?: (apiKey: string) => Promise<void> | void;
  onDeleteGeminiApiKey?: () => Promise<void> | void;
  onOpenAiAssistant?: () => void;
  aiKeyInputRef?: React.RefObject<HTMLInputElement | null>;
  externalSettingsCommand?: { seq: number; action: AiSettingsSection } | null;
}

export const SettingsTab: React.FC<SettingsTabProps> = ({
  data,
  schools,
  subjects,
  courses,
  sessions,
  availableAcademicYears,
  onOpenSubjectManager,
  onAddAcademicYear,
  onDeleteAcademicYear,
  onAddSchool,
  onUpdateSchool,
  onDeleteSchool,
  onImportData,
  onImportExcelRows,
  onClearAllData,
  authUser,
  authLoading,
  authBusy,
  isSyncing,
  lastSyncedAt,
  firebaseConfigured,
  firebaseConfigSource = 'none',
  firebaseConfigValues,
  onSaveFirebaseConfig,
  onResetFirebaseConfig,
  syncError,
  onGoogleSignIn,
  onGoogleSignOut,
  onSyncNow,
  readOnly = false,
  ownerEmail = '',
  isOwnerAccount = false,
  viewerEmails = [],
  onAddViewerEmail,
  onRemoveViewerEmail,
  appLock,
  onToggleAppLockEnabled,
  onToggleAutoLockOnLeave,
  onToggleBiometric,
  onOpenPinSetup,
  onRegenerateRecoveryCode,
  onLockNow,
  onFilePickerActiveChange,
  onNotify,
  isActive = true,
  onExcelModalOpenChange,
  onClearModalOpenChange,
  geminiApiKey = null,
  hasSavedGeminiApiKey = false,
  onSaveGeminiApiKey,
  onDeleteGeminiApiKey,
  onOpenAiAssistant,
  aiKeyInputRef,
  externalSettingsCommand = null,
}) => {
  const currentTerm = useMemo(() => getCurrentSystemAcademicTerm(), []);
  const [registeringBiometric, setRegisteringBiometric] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [newViewerEmail, setNewViewerEmail] = useState('');
  const [addingViewer, setAddingViewer] = useState(false);
  const [copiedUid, setCopiedUid] = useState(false);
  const biometricEnabled = Boolean(
    appLock?.enabled && appLock?.biometricEnabled && loadBiometricCredentialId()
  );

  React.useEffect(() => {
    setAvatarFailed(false);
  }, [authUser?.photoURL]);

  // Academic year management state
  const [showAddYear, setShowAddYear] = useState(false);
  const [newYearInput, setNewYearInput] = useState('');
  const [yearError, setYearError] = useState<string | null>(null);

  // School management state
  const [showAddSchool, setShowAddSchool] = useState(false);
  const [newSchoolName, setNewSchoolName] = useState('');
  const [newSchoolColor, setNewSchoolColor] = useState(SCHOOL_COLOR_PALETTE[0].hex);
  const [editingSchoolId, setEditingSchoolId] = useState<string | null>(null);
  const [editSchoolName, setEditSchoolName] = useState('');
  const [editSchoolColor, setEditSchoolColor] = useState('');
  const [schoolError, setSchoolError] = useState<string | null>(null);

  // Backup import & clear state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const excelInputRef = useRef<HTMLInputElement>(null);
  const [pendingImport, setPendingImport] = useState<AppData | null>(null);
  const [importingData, setImportingData] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importResultMsg, setImportResultMsg] = useState<string | null>(null);
  const [excelPreview, setExcelPreview] = useState<ExcelValidationSummary | null>(null);
  const [excelError, setExcelError] = useState<string | null>(null);
  const [excelResultMsg, setExcelResultMsg] = useState<string | null>(null);
  const [importingExcel, setImportingExcel] = useState(false);
  const [clearModalOpen, setClearModalOpen] = useState(false);
  const [clearModalHasPin, setClearModalHasPin] = useState(false);
  const [clearingData, setClearingData] = useState(false);

  // Personal Gemini API Key state
  const [aiKeyDraft, setAiKeyDraft] = useState(geminiApiKey ?? '');
  const [showAiKey, setShowAiKey] = useState(false);
  const [savingAiKey, setSavingAiKey] = useState(false);

  // Runtime Firebase configuration override state
  const [showFirebaseConfigForm, setShowFirebaseConfigForm] = useState(() => !firebaseConfigured);
  const [fbSnippetInput, setFbSnippetInput] = useState('');
  const [fbApiKey, setFbApiKey] = useState(firebaseConfigValues?.apiKey ?? '');
  const [fbAuthDomain, setFbAuthDomain] = useState(firebaseConfigValues?.authDomain ?? '');
  const [fbProjectId, setFbProjectId] = useState(firebaseConfigValues?.projectId ?? '');
  const [fbAppId, setFbAppId] = useState(firebaseConfigValues?.appId ?? '');
  const [fbOwnerUid, setFbOwnerUid] = useState(firebaseConfigValues?.ownerUid ?? '');
  const [fbConfigError, setFbConfigError] = useState<string | null>(null);
  const [savingFbConfig, setSavingFbConfig] = useState(false);

  React.useEffect(() => {
    setAiKeyDraft(geminiApiKey ?? '');
  }, [geminiApiKey]);

  React.useEffect(() => {
    setFbApiKey(firebaseConfigValues?.apiKey ?? '');
    setFbAuthDomain(firebaseConfigValues?.authDomain ?? '');
    setFbProjectId(firebaseConfigValues?.projectId ?? '');
    setFbAppId(firebaseConfigValues?.appId ?? '');
    setFbOwnerUid(firebaseConfigValues?.ownerUid ?? '');
  }, [
    firebaseConfigValues?.apiKey,
    firebaseConfigValues?.authDomain,
    firebaseConfigValues?.projectId,
    firebaseConfigValues?.appId,
    firebaseConfigValues?.ownerUid,
  ]);

  React.useEffect(() => {
    onExcelModalOpenChange?.(isActive && Boolean(excelPreview));
  }, [isActive, excelPreview, onExcelModalOpenChange]);

  React.useEffect(() => {
    onClearModalOpenChange?.(isActive && clearModalOpen);
  }, [isActive, clearModalOpen, onClearModalOpenChange]);

  const handleOpenClearDataModal = React.useCallback(() => {
    const effectiveLock = appLock ?? loadStandaloneAppLock();
    const hasPinLock =
      Boolean(
        effectiveLock?.enabled &&
          effectiveLock.credentialHash &&
          effectiveLock.credentialSalt
      ) || isLocalDataEncrypted();
    setClearModalHasPin(hasPinLock);
    setClearModalOpen(true);
  }, [appLock]);

  const lastHandledSettingsSeqRef = useRef<number>(0);

  React.useEffect(() => {
    if (!externalSettingsCommand || !isActive) return;
    if (lastHandledSettingsSeqRef.current === externalSettingsCommand.seq) return;
    lastHandledSettingsSeqRef.current = externalSettingsCommand.seq;
    const action = externalSettingsCommand.action;

    const scrollToEl = (id: string) => {
      window.setTimeout(() => {
        document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 120);
    };

    if (action === 'manage_schools') {
      scrollToEl('settings-schools');
      return;
    }
    if (action === 'api_key') {
      scrollToEl('ai-assistant-config');
      window.setTimeout(() => aiKeyInputRef?.current?.focus(), 200);
      return;
    }
    if (action === 'security_pin') {
      scrollToEl('security-app-lock');
      return;
    }
    if (action === 'export_json') {
      scrollToEl('settings-data-utils');
      downloadBackupJSON(data);
      onNotify('Đã mở Tiện ích Dữ liệu và xuất file sao lưu JSON.');
      return;
    }
    if (action === 'import_json') {
      scrollToEl('settings-data-utils');
      onNotify('Đã mở mục Tiện ích Dữ liệu — hãy bấm "Nhập JSON" để chọn file sao lưu.');
      return;
    }
    if (action === 'delete_all_data') {
      scrollToEl('settings-data-utils');
      if (!readOnly && !clearingData) {
        handleOpenClearDataModal();
      }
    }
  }, [
    externalSettingsCommand,
    isActive,
    aiKeyInputRef,
    data,
    onNotify,
    readOnly,
    clearingData,
    handleOpenClearDataModal,
  ]);

  useHistoryLayer(
    isActive && !readOnly && Boolean(pendingImport),
    () => {
      if (!importingData) setPendingImport(null);
    },
    { priority: 10 }
  );
  useHistoryLayer(
    isActive && !readOnly && showAddYear,
    () => {
      setShowAddYear(false);
      setYearError(null);
    },
    { priority: 5 }
  );
  useHistoryLayer(
    isActive && !readOnly && showAddSchool,
    () => {
      setShowAddSchool(false);
      setSchoolError(null);
    },
    { priority: 5 }
  );
  useHistoryLayer(
    isActive && !readOnly && editingSchoolId !== null,
    () => {
      setEditingSchoolId(null);
      setSchoolError(null);
    },
    { priority: 5 }
  );

  const mergePreview = useMemo(
    () => (pendingImport ? mergeBackupData(data, pendingImport) : null),
    [data, pendingImport]
  );

  const courseMap = useMemo(() => new Map(courses.map((c) => [c.id, c])), [courses]);

  const yearOptions = useMemo(() => {
    return [...availableAcademicYears].sort((a, b) => b.localeCompare(a));
  }, [availableAcademicYears]);

  const suggestedYears = useMemo(
    () => getSuggestedAcademicYears(yearOptions),
    [yearOptions]
  );

  const parsedYearPreview = useMemo(
    () => (newYearInput.trim() ? parseAcademicYearInput(newYearInput) : null),
    [newYearInput]
  );

  const yearUsageMap = useMemo(() => {
    const map = new Map<string, { courses: number; standaloneSessions: number }>();
    for (const c of courses) {
      const y = getCourseAcademicTerm(c).academicYear;
      const entry = map.get(y) ?? { courses: 0, standaloneSessions: 0 };
      entry.courses += 1;
      map.set(y, entry);
    }
    for (const s of sessions) {
      if (!s.courseId) {
        const y = getSessionAcademicTerm(s, courseMap).academicYear;
        const entry = map.get(y) ?? { courses: 0, standaloneSessions: 0 };
        entry.standaloneSessions += 1;
        map.set(y, entry);
      }
    }
    return map;
  }, [courses, sessions, courseMap]);

  const schoolUsageCount = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of courses) {
      map.set(c.schoolId, (map.get(c.schoolId) ?? 0) + 1);
    }
    for (const s of sessions) {
      if (!s.courseId) {
        map.set(s.schoolId, (map.get(s.schoolId) ?? 0) + 1);
      }
    }
    return map;
  }, [courses, sessions]);

  const handleSaveNewYear = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseAcademicYearInput(newYearInput);
    if (!parsed) {
      setYearError('Vui lòng nhập năm bắt đầu gồm 4 chữ số (VD: 2027 → 2027-2028).');
      return;
    }
    if (yearOptions.includes(parsed)) {
      setYearError(`Năm học ${parsed} đã có trong danh sách.`);
      return;
    }
    onAddAcademicYear(parsed);
    setNewYearInput('');
    setYearError(null);
    setShowAddYear(false);
    onNotify(`Đã thêm năm học ${parsed}.`);
  };

  const handleQuickAddYear = (year: string) => {
    onAddAcademicYear(year);
    setNewYearInput('');
    setYearError(null);
    setShowAddYear(false);
    onNotify(`Đã thêm năm học ${year}.`);
  };

  const handleSaveNewSchool = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newSchoolName.trim();
    if (!trimmed) {
      setSchoolError('Vui lòng nhập tên trường.');
      return;
    }
    onAddSchool(trimmed, newSchoolColor);
    setNewSchoolName('');
    setNewSchoolColor(SCHOOL_COLOR_PALETTE[(schools.length + 1) % SCHOOL_COLOR_PALETTE.length].hex);
    setShowAddSchool(false);
    setSchoolError(null);
    onNotify('Đã thêm trường dạy mới.');
  };

  const handleSaveEditSchool = (id: string) => {
    const trimmed = editSchoolName.trim();
    if (!trimmed) {
      setSchoolError('Tên trường không được để trống.');
      return;
    }
    onUpdateSchool(id, trimmed, editSchoolColor);
    setEditingSchoolId(null);
    setSchoolError(null);
    onNotify('Đã cập nhật thông tin trường.');
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    onFilePickerActiveChange?.(false);
    setImportError(null);
    setImportResultMsg(null);
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const res = validateBackupData(parsed);
        if (res.valid) {
          setPendingImport(res.data);
        } else {
          setImportError(res.error);
          setPendingImport(null);
        }
      } catch {
        setImportError('Không thể đọc file JSON. Vui lòng kiểm tra lại file sao lưu.');
        setPendingImport(null);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleExcelFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    onFilePickerActiveChange?.(false);
    setExcelError(null);
    setExcelResultMsg(null);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const res = await parseAndValidateExcelFile(file, data);
    if (res.ok) {
      setExcelPreview(res.summary);
    } else {
      setExcelPreview(null);
      setExcelError(res.error);
    }
  };

  return (
    <div className="space-y-4 lg:grid lg:grid-cols-12 lg:gap-4 lg:space-y-0">
      {readOnly && (
        <div className="lg:col-span-12 rounded-2xl border border-amber-300/75 dark:border-amber-500/30 bg-amber-50/85 dark:bg-amber-500/15 px-3 py-2.5 flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
          <Eye className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
          <div className="space-y-0.5 leading-snug">
            <p className="font-semibold">
              Chế độ chỉ xem · Lịch chia sẻ từ {ownerEmail || 'chủ sở hữu'}
            </p>
            <p className="text-[11px] opacity-90">
              Bạn có thể xem lịch, lọc môn học, xem thống kê và làm mới dữ liệu. Toàn bộ thao tác thêm, sửa, xóa và đồng bộ ghi ngược đã được khóa.
            </p>
          </div>
        </div>
      )}

      {/* Column 1: Security + Academic Years + Schools */}
      <div className="space-y-4 lg:col-span-6">
        {/* Security & App Lock */}
        <section id="security-app-lock" className="space-y-2 scroll-mt-20">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F4F4F5]">
              Bảo mật
            </h2>
            <span className="text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA]">
              {readOnly
                ? 'Chỉ xem'
                : appLock?.enabled
                ? `Đang bật · ${getAppLockModeLabel(appLock.mode)}`
                : appLock
                ? 'Đang tắt'
                : 'Chưa thiết lập'}
            </span>
          </div>

          {readOnly ? (
            <div className="glass-panel rounded-2xl border border-white/75 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 p-3 space-y-2">
              <p className="text-[11.5px] text-slate-500 dark:text-[#A1A1AA] leading-snug">
                Cài đặt khóa bảo mật được khóa chỉnh sửa khi đang xem lịch chia sẻ.
              </p>
              {appLock?.enabled && (
                <button
                  type="button"
                  onClick={onLockNow}
                  className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-900/70 bg-blue-50/70 dark:bg-blue-950/30 px-2.5 text-xs font-semibold text-blue-700 dark:text-blue-300 cursor-pointer"
                >
                  <Lock className="h-3.5 w-3.5" />
                  Khóa màn hình thiết bị ngay
                </button>
              )}
            </div>
          ) : (
            <div className="glass-panel rounded-2xl border border-white/75 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 p-3 space-y-2.5">
              {/* Toggle: Enable / Disable App Lock */}
              <div className="flex items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-[#F4F4F5]">
                    Khóa ứng dụng khi mở
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-[#A1A1AA] leading-snug">
                    {appLock
                      ? `Bảo vệ bằng ${getAppLockModeLabel(appLock.mode)} (mã hóa SHA-256)`
                      : 'Bật để yêu cầu mã PIN 4–6 số hoặc mật khẩu trước khi vào lịch dạy'}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={Boolean(appLock?.enabled)}
                  aria-label="Bật hoặc tắt khóa ứng dụng"
                  onClick={() => onToggleAppLockEnabled(!appLock?.enabled)}
                  className={`relative inline-flex h-6 w-10 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                    appLock?.enabled
                      ? 'bg-blue-600'
                      : 'bg-slate-300 dark:bg-[#3A3A3C]'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                      appLock?.enabled ? 'translate-x-5' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {/* Toggle: Auto-lock after 1 minute grace period */}
              <div className="border-t border-slate-100 dark:border-[#3F3F42] pt-2.5 flex items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-800 dark:text-[#F4F4F5]">
                    Tự động khóa sau 1 phút
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-[#A1A1AA] leading-snug">
                    Tự động khóa sau 1 phút khi thoát ứng dụng.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  disabled={!appLock}
                  aria-checked={appLock ? appLock.autoLockOnLeave : true}
                  aria-label="Tự động khóa sau 1 phút khi thoát ứng dụng"
                  onClick={() => {
                    if (!appLock) return;
                    onToggleAutoLockOnLeave(!appLock.autoLockOnLeave);
                  }}
                  className={`relative inline-flex h-6 w-10 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    (appLock ? appLock.autoLockOnLeave : true)
                      ? 'bg-blue-600'
                      : 'bg-slate-300 dark:bg-[#3A3A3C]'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                      (appLock ? appLock.autoLockOnLeave : true) ? 'translate-x-5' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {/* Toggle: Biometric / Fingerprint unlock (WebAuthn) */}
              <div className="border-t border-slate-100 dark:border-[#3F3F42] pt-2.5 flex items-center justify-between gap-2.5">
                <div className="flex items-start gap-2 min-w-0">
                  <Fingerprint
                    className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                      biometricEnabled
                        ? 'text-[#2563EB] dark:text-blue-400'
                        : 'text-slate-400 dark:text-[#A1A1AA]'
                    }`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-800 dark:text-[#F4F4F5]">
                      Mở khóa bằng vân tay
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-[#A1A1AA] leading-snug">
                      {!appLock?.enabled
                        ? 'Chỉ khả dụng khi đã bật khóa bảo vệ bằng mã PIN hoặc Mật khẩu'
                        : biometricEnabled
                        ? 'Đang bật · Xác thực vân tay / sinh trắc học cục bộ trên thiết bị này'
                        : 'Dùng vân tay hoặc Face ID để mở khóa nhanh kết hợp cùng mã PIN'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  disabled={!appLock?.enabled || registeringBiometric}
                  aria-checked={biometricEnabled}
                  aria-label="Bật hoặc tắt mở khóa bằng vân tay"
                  onClick={async () => {
                    if (!appLock?.enabled || registeringBiometric) return;
                    setRegisteringBiometric(true);
                    try {
                      await onToggleBiometric(!biometricEnabled);
                    } finally {
                      setRegisteringBiometric(false);
                    }
                  }}
                  className={`relative inline-flex h-6 w-10 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    biometricEnabled ? 'bg-blue-600' : 'bg-slate-300 dark:bg-[#3A3A3C]'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                      biometricEnabled ? 'translate-x-5' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {/* Primary setup / change PIN button */}
              <div className="border-t border-slate-100 dark:border-[#3F3F42] pt-2.5 space-y-1.5">
                <button
                  type="button"
                  onClick={() => onOpenPinSetup(appLock ? 'change' : 'setup')}
                  className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-900/70 bg-blue-50/70 dark:bg-blue-950/30 px-3 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100/70 dark:hover:bg-blue-950/50 transition-colors cursor-pointer"
                >
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                  {appLock ? 'Thiết lập / Đổi mã PIN' : 'Thiết lập mã PIN / Mật khẩu'}
                </button>

                {appLock && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11.5px]">
                    <button
                      type="button"
                      onClick={onRegenerateRecoveryCode}
                      className="inline-flex min-h-[30px] items-center gap-1.5 text-slate-600 hover:text-blue-600 dark:text-[#A1A1AA] dark:hover:text-blue-400 cursor-pointer"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      Tạo lại / Đổi mã khôi phục
                    </button>

                    {appLock.enabled && (
                      <button
                        type="button"
                        onClick={onLockNow}
                        className="inline-flex min-h-[30px] items-center gap-1.5 font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400 cursor-pointer"
                      >
                        <Lock className="h-3.5 w-3.5" />
                        Khóa ngay
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Subject Catalog (single entry row opening modal) */}
        {!readOnly && (
          <section>
            <button
              type="button"
              onClick={onOpenSubjectManager}
              className="glass-panel flex min-h-[48px] w-full items-center justify-between gap-2.5 rounded-2xl border border-white/75 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 px-3 py-2.5 text-left hover:bg-white/95 dark:hover:bg-[#3A3A3C]/85 transition-colors cursor-pointer"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">
                  <BookOpen className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-[#F4F4F5]">
                    Quản lý môn học
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-[#A1A1AA] tabular-nums truncate">
                    {subjects.length} môn học · Thêm, sửa tên &amp; mã môn
                  </div>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-400 dark:text-[#A1A1AA]" />
            </button>
          </section>
        )}

        {/* AI Assistant (Personal Gemini API Key) */}
        {!readOnly && (
          <section id="ai-assistant-config" className="space-y-2 scroll-mt-20">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F4F4F5] inline-flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                Trợ lý AI (Gemini API Key)
              </h2>
              <span
                className={`text-[11px] font-medium ${
                  hasSavedGeminiApiKey
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-500 dark:text-[#A1A1AA]'
                }`}
              >
                {hasSavedGeminiApiKey ? 'Đã cấu hình' : 'Chưa cấu hình'}
              </span>
            </div>

            <div className="glass-panel rounded-2xl border border-white/75 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 p-3 space-y-2.5">
              <p className="text-[11.5px] text-slate-500 dark:text-[#A1A1AA] leading-snug">
                Nhập Gemini API Key cá nhân để dùng Trợ lý AI tạo nhanh môn học, lớp học hoặc buổi dạy bằng câu lệnh tiếng Việt hoặc giọng nói. Key chỉ lưu bảo mật trên thiết bị này.
              </p>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!onSaveGeminiApiKey || savingAiKey) return;
                  const clean = aiKeyDraft.trim();
                  if (!clean) {
                    onNotify('Vui lòng nhập Gemini API Key trước khi lưu.');
                    return;
                  }
                  setSavingAiKey(true);
                  try {
                    await onSaveGeminiApiKey(clean);
                    setShowAiKey(false);
                  } finally {
                    setSavingAiKey(false);
                  }
                }}
                className="space-y-2"
              >
                <div className="relative flex items-center">
                  <input
                    ref={aiKeyInputRef}
                    type={showAiKey ? 'text' : 'password'}
                    value={aiKeyDraft}
                    onChange={(e) => setAiKeyDraft(e.target.value)}
                    placeholder="Dán Gemini API Key cá nhân (AIza...)"
                    aria-label="Gemini API Key cá nhân"
                    autoComplete="off"
                    spellCheck={false}
                    className="min-w-0 w-full h-9 rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] pl-2.5 pr-9 text-xs text-slate-900 dark:text-[#F4F4F5] placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                  <button
                    type="button"
                    onClick={() => setShowAiKey((v) => !v)}
                    aria-label={showAiKey ? 'Ẩn API Key' : 'Hiện API Key'}
                    className="absolute right-1.5 flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-[#A1A1AA] dark:hover:bg-[#48484A] dark:hover:text-[#F4F4F5] cursor-pointer"
                  >
                    {showAiKey ? (
                      <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="submit"
                      disabled={savingAiKey || !aiKeyDraft.trim()}
                      className="inline-flex h-8 items-center justify-center gap-1 rounded-xl bg-blue-600 px-3 text-xs font-semibold text-white shadow-xs hover:bg-blue-700 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      {savingAiKey ? 'Đang lưu...' : 'Lưu API Key'}
                    </button>

                    {hasSavedGeminiApiKey && onDeleteGeminiApiKey && (
                      <button
                        type="button"
                        disabled={savingAiKey}
                        onClick={async () => {
                          setSavingAiKey(true);
                          try {
                            await onDeleteGeminiApiKey();
                            setAiKeyDraft('');
                            setShowAiKey(false);
                          } finally {
                            setSavingAiKey(false);
                          }
                        }}
                        className="inline-flex h-8 items-center justify-center gap-1 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/30 px-2.5 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100/80 dark:hover:bg-rose-950/50 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        Xóa Key
                      </button>
                    )}
                  </div>

                  {hasSavedGeminiApiKey && onOpenAiAssistant && (
                    <button
                      type="button"
                      onClick={onOpenAiAssistant}
                      className="inline-flex h-8 items-center gap-1 rounded-xl border border-blue-200 dark:border-blue-900/70 bg-blue-50/70 dark:bg-blue-950/30 px-2.5 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100/70 dark:hover:bg-blue-950/50 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      Mở Trợ lý AI
                    </button>
                  )}
                </div>
              </form>

              {hasSavedGeminiApiKey && geminiApiKey && (
                <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 tabular-nums">
                  Key đang hoạt động: <span className="font-mono">{maskGeminiApiKey(geminiApiKey)}</span>
                  {appLock?.enabled ? ' · Đã mã hóa AES-GCM' : ''}
                </p>
              )}
            </div>
          </section>
        )}

        {/* Academic Year Management */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F4F4F5]">
              Quản lý năm học
            </h2>
            {!readOnly && (
              <button
                type="button"
                onClick={() => {
                  setYearError(null);
                  setShowAddYear((v) => !v);
                }}
                className="inline-flex min-h-[30px] items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Thêm năm học
              </button>
            )}
          </div>

          {!readOnly && yearError && (
            <p className="text-xs text-rose-600 dark:text-rose-400">{yearError}</p>
          )}

          {!readOnly && showAddYear && (
            <form
              onSubmit={handleSaveNewYear}
              className="glass-panel rounded-2xl border border-blue-200/80 dark:border-blue-800/70 bg-white/80 dark:bg-[#2C2C2E]/80 p-2.5 space-y-2"
            >
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11.5px] font-medium text-slate-600 dark:text-[#A1A1AA]">
                    Nhập năm bắt đầu
                  </span>
                  {parsedYearPreview && (
                    <span className="text-[11.5px] font-semibold tabular-nums text-blue-600 dark:text-blue-400">
                      Định dạng: {parsedYearPreview}
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="VD: 2027 (tự thành 2027-2028)"
                  value={newYearInput}
                  onChange={(e) => {
                    setNewYearInput(e.target.value);
                    if (yearError) setYearError(null);
                  }}
                  className="w-full h-9 rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2.5 text-xs tabular-nums text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
              </div>

              {suggestedYears.length > 0 && (
                <div className="space-y-1">
                  <span className="block text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA]">
                    Chọn nhanh năm học:
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {suggestedYears.map((y) => (
                      <button
                        key={y}
                        type="button"
                        onClick={() => handleQuickAddYear(y)}
                        className="min-h-[28px] rounded-lg border border-slate-200 dark:border-[#3F3F42] bg-slate-50/70 dark:bg-[#3A3A3C] px-2 text-[11px] font-semibold tabular-nums text-slate-700 dark:text-[#F4F4F5] hover:border-blue-400 hover:text-blue-600 dark:hover:border-blue-500 dark:hover:text-blue-400 transition-colors cursor-pointer"
                      >
                        + {y}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddYear(false);
                    setYearError(null);
                  }}
                  className="h-8 rounded-xl px-2.5 text-xs font-medium text-slate-600 dark:text-[#A1A1AA] hover:bg-slate-100 dark:hover:bg-[#3A3A3C] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="h-8 rounded-xl bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
                >
                  {parsedYearPreview ? `Lưu ${parsedYearPreview}` : 'Lưu năm học'}
                </button>
              </div>
            </form>
          )}

          <div className="glass-panel divide-y divide-slate-200/70 dark:divide-[#3F3F42] rounded-2xl border border-white/75 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 overflow-hidden">
            {yearOptions.length === 0 ? (
              <div className="p-3 text-center text-xs text-slate-500 dark:text-[#A1A1AA]">
                {readOnly ? (
                  'Chưa có năm học nào.'
                ) : (
                  <>
                    Chưa có năm học nào. Nhấn <strong>+ Thêm năm học</strong> để tạo danh sách năm học.
                  </>
                )}
              </div>
            ) : (
              yearOptions.map((y) => {
                const isCurrent = y === currentTerm.academicYear;
                const usage = yearUsageMap.get(y);
                const totalUsage = (usage?.courses ?? 0) + (usage?.standaloneSessions ?? 0);
                const deleteCheck = validateDeleteAcademicYear(courses, sessions, y);
                const canDelete = deleteCheck.canDelete;

                const usageText = totalUsage > 0
                  ? [
                      usage?.courses ? `${usage.courses} lớp học` : '',
                      usage?.standaloneSessions ? `${usage.standaloneSessions} buổi lẻ` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : 'Chưa có dữ liệu';

                return (
                  <div key={y} className="flex items-center justify-between gap-2 px-3 py-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold tabular-nums text-slate-900 dark:text-[#F4F4F5]">
                          Năm học {y}
                        </span>
                        {isCurrent && (
                          <span className="text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                            · Hiện tại ({getSemesterLabel(currentTerm.semester)})
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-400 dark:text-[#A1A1AA] tabular-nums">
                        {usageText}
                      </p>
                    </div>
                    {!readOnly && (
                      <button
                        type="button"
                        aria-disabled={!canDelete}
                        onClick={() => {
                          if (!canDelete) {
                            setYearError(
                              deleteCheck.errorMessage ??
                                `Không thể xóa năm học ${y} vì đang có dữ liệu giảng dạy.`
                            );
                            onNotify(
                              deleteCheck.errorMessage ??
                                `Không thể xóa năm học ${y} vì đang có dữ liệu giảng dạy.`
                            );
                            return;
                          }
                          const ok = onDeleteAcademicYear(y);
                          if (ok !== false) {
                            setYearError(null);
                            onNotify(`Đã xóa năm học ${y}.`);
                          }
                        }}
                        aria-label={`Xóa năm học ${y}`}
                        title={
                          !canDelete
                            ? deleteCheck.errorMessage ??
                              'Không thể xóa năm học đang có lớp học hoặc buổi dạy'
                            : 'Xóa năm học'
                        }
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors ${
                          canDelete
                            ? 'text-slate-500 hover:bg-rose-50 hover:text-rose-600 dark:text-[#A1A1AA] dark:hover:bg-rose-950/40 dark:hover:text-rose-400 cursor-pointer'
                            : 'text-slate-300 dark:text-[#636366] opacity-40 cursor-not-allowed'
                        }`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* School Management */}
        <section id="settings-schools" className="space-y-2 scroll-mt-20">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F4F4F5]">
              Danh sách Trường dạy
            </h2>
            {!readOnly && (
              <button
                type="button"
                onClick={() => {
                  setSchoolError(null);
                  setShowAddSchool((v) => !v);
                }}
                className="inline-flex min-h-[30px] items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Thêm trường
              </button>
            )}
          </div>

          {!readOnly && schoolError && (
            <p className="text-xs text-rose-600 dark:text-rose-400">{schoolError}</p>
          )}

          {!readOnly && showAddSchool && (
            <form
              onSubmit={handleSaveNewSchool}
              className="glass-panel rounded-2xl border border-blue-200/80 dark:border-blue-800/70 bg-white/80 dark:bg-[#2C2C2E]/80 p-2.5 space-y-2"
            >
              <input
                type="text"
                placeholder="Tên trường mới..."
                value={newSchoolName}
                onChange={(e) => setNewSchoolName(e.target.value)}
                className="w-full h-9 rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2.5 text-xs text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
              <div className="flex flex-wrap gap-1.5">
                {SCHOOL_COLOR_PALETTE.map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    aria-label={c.name}
                    onClick={() => setNewSchoolColor(c.hex)}
                    className={`flex h-7 w-7 items-center justify-center rounded-full transition-transform cursor-pointer ${
                      newSchoolColor === c.hex
                        ? 'ring-2 ring-offset-2 ring-blue-500 dark:ring-offset-[#2C2C2E] scale-105'
                        : 'hover:scale-105'
                    }`}
                    style={{ backgroundColor: c.hex }}
                  >
                    {newSchoolColor === c.hex && <Check className="h-3.5 w-3.5 text-white" />}
                  </button>
                ))}
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddSchool(false)}
                  className="h-8 rounded-xl px-2.5 text-xs font-medium text-slate-600 dark:text-[#A1A1AA] hover:bg-slate-100 dark:hover:bg-[#3A3A3C] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="h-8 rounded-xl bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
                >
                  Lưu trường
                </button>
              </div>
            </form>
          )}

          <div className="glass-panel divide-y divide-slate-200/70 dark:divide-[#3F3F42] rounded-2xl border border-white/75 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 overflow-hidden">
            {schools.length === 0 ? (
              <div className="p-3 text-center text-xs text-slate-500 dark:text-[#A1A1AA]">
                {readOnly ? (
                  'Chưa có trường dạy nào.'
                ) : (
                  <>
                    Chưa có trường dạy nào. Nhấn <strong>+ Thêm trường</strong> để thêm trường dạy.
                  </>
                )}
              </div>
            ) : (
              schools.map((sc) => {
                const usedCount = schoolUsageCount.get(sc.id) ?? 0;
                const isEditing = !readOnly && editingSchoolId === sc.id;

                return (
                  <div key={sc.id} className="px-3 py-2">
                    {isEditing ? (
                      <div className="space-y-2">
                        <input
                          type="text"
                          value={editSchoolName}
                          onChange={(e) => setEditSchoolName(e.target.value)}
                          className="w-full h-9 rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2.5 text-xs text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none"
                        />
                        <div className="flex flex-wrap gap-1.5">
                          {SCHOOL_COLOR_PALETTE.map((c) => (
                            <button
                              key={c.hex}
                              type="button"
                              aria-label={c.name}
                              onClick={() => setEditSchoolColor(c.hex)}
                              className={`flex h-6 w-6 items-center justify-center rounded-full cursor-pointer ${
                                editSchoolColor === c.hex
                                  ? 'ring-2 ring-offset-2 ring-blue-500 dark:ring-offset-[#2C2C2E]'
                                  : ''
                              }`}
                              style={{ backgroundColor: c.hex }}
                            >
                              {editSchoolColor === c.hex && <Check className="h-3 w-3 text-white" />}
                            </button>
                          ))}
                        </div>
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSchoolId(null);
                              setSchoolError(null);
                            }}
                            className="h-8 rounded-lg px-2.5 text-xs font-medium text-slate-500 dark:text-[#A1A1AA] hover:bg-slate-100 dark:hover:bg-[#3A3A3C] cursor-pointer"
                          >
                            Hủy
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSaveEditSchool(sc.id)}
                            className="h-8 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
                          >
                            Cập nhật
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p
                            className="text-xs font-semibold text-slate-900 dark:text-[#F4F4F5] truncate"
                            style={{ color: sc.color }}
                          >
                            {sc.name}
                          </p>
                          <p className="text-[11px] text-slate-400 dark:text-[#A1A1AA] tabular-nums">
                            {usedCount > 0 ? `${usedCount} môn / buổi` : 'Chưa có dữ liệu'}
                          </p>
                        </div>
                        {!readOnly && (
                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setSchoolError(null);
                                setEditingSchoolId(sc.id);
                                setEditSchoolName(sc.name);
                                setEditSchoolColor(sc.color);
                              }}
                              aria-label={`Sửa ${sc.name}`}
                              className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-[#A1A1AA] dark:hover:bg-[#3A3A3C] dark:hover:text-[#F4F4F5] cursor-pointer"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={usedCount > 0}
                              onClick={() => {
                                onDeleteSchool(sc.id);
                                onNotify('Đã xóa trường dạy.');
                              }}
                              aria-label={`Xóa ${sc.name}`}
                              title={
                                usedCount > 0
                                  ? 'Không thể xóa trường đang có dữ liệu'
                                  : 'Xóa trường'
                              }
                              className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30 disabled:cursor-not-allowed dark:text-[#A1A1AA] dark:hover:bg-rose-950/40 dark:hover:text-rose-400 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>

      {/* Column 2: Data Backup & ICS + Cloud Sync + PWA */}
      <div className="space-y-4 lg:col-span-6">
        {/* Data Backup & Restore + Google Calendar ICS */}
        <section id="settings-data-utils" className="space-y-2 scroll-mt-20">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F4F4F5]">
            Tiện ích Dữ liệu
          </h2>

          <div className="glass-panel rounded-2xl border border-white/75 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 p-2.5 sm:p-3 space-y-2">
            <p className="text-[11px] text-slate-500 dark:text-[#A1A1AA] leading-snug">
              {readOnly
                ? `Đang hiển thị dữ liệu chia sẻ (${schools.length} trường · ${availableAcademicYears.length} năm học · ${subjects.length} môn học · ${courses.length} lớp · ${sessions.length} buổi dạy). Có thể xuất sao lưu JSON hoặc file .ics.`
                : `Lưu trực tiếp trên thiết bị (${schools.length} trường · ${availableAcademicYears.length} năm học · ${subjects.length} môn học · ${courses.length} lớp · ${sessions.length} buổi dạy).`}
            </p>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  downloadBackupJSON(data);
                  onNotify('Đã xuất file sao lưu JSON.');
                }}
                className="inline-flex h-8 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-2.5 text-xs font-semibold text-white hover:bg-blue-700 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5 shrink-0" />
                Xuất JSON
              </button>
              {!readOnly ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      onFilePickerActiveChange?.(true);
                      fileInputRef.current?.click();
                    }}
                    className="inline-flex h-8 items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2.5 text-xs font-semibold text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#48484A] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Upload className="h-3.5 w-3.5 shrink-0" />
                    Nhập JSON
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,application/json"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    const count = downloadScheduleICS(sessions, schools, '06:00');
                    if (count === 0) {
                      onNotify('Chưa có buổi dạy đang hoạt động để xuất file .ics.');
                    } else {
                      onNotify(`Đã xuất ${count} buổi dạy ra file .ics (kèm báo nhắc 06:00 sáng).`);
                    }
                  }}
                  title="Xuất lịch .ics (Google Calendar · Nhắc 06:00)"
                  className="inline-flex h-8 items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-slate-50/70 dark:bg-[#3A3A3C] px-2.5 text-xs font-semibold text-slate-800 dark:text-[#F4F4F5] hover:bg-slate-100 dark:hover:bg-[#48484A] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <CalendarPlus className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                  Xuất lịch .ics
                </button>
              )}
            </div>

            {!readOnly && importError && (
              <p className="text-xs text-rose-600 dark:text-rose-400">{importError}</p>
            )}

            {!readOnly && importResultMsg && (
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/75 dark:bg-emerald-950/30 px-3 py-2.5 flex items-start justify-between gap-2">
                <p className="text-xs font-medium text-emerald-900 dark:text-emerald-200 leading-relaxed">
                  {importResultMsg}
                </p>
                <button
                  type="button"
                  onClick={() => setImportResultMsg(null)}
                  aria-label="Đóng thông báo kết quả nhập JSON"
                  className="shrink-0 rounded-md p-0.5 text-emerald-700 hover:bg-emerald-100 dark:text-emerald-300 dark:hover:bg-emerald-900/40 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {!readOnly && pendingImport && mergePreview && (
              <div className="rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/30 p-3 space-y-2.5">
                {mergePreview.stats.addedTotal === 0 ? (
                  <>
                    <p className="text-xs text-blue-900 dark:text-blue-200 leading-relaxed">
                      <strong>Chế độ chỉ gộp dữ liệu:</strong> Tất cả{' '}
                      <strong>{mergePreview.stats.skippedTotal}</strong> mục trong file JSON đều đã tồn tại trên ứng dụng. Dữ liệu hiện có được giữ nguyên hoàn toàn.
                    </p>
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => setPendingImport(null)}
                        className="min-h-[34px] rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
                      >
                        Đóng
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="text-xs text-blue-900 dark:text-blue-200 leading-relaxed">
                      <strong>Chế độ chỉ gộp dữ liệu:</strong> Sẽ thêm mới{' '}
                      {mergePreview.stats.addedSchools > 0 && (
                        <>
                          <strong>{mergePreview.stats.addedSchools}</strong> trường,{' '}
                        </>
                      )}
                      {mergePreview.stats.addedAcademicYears > 0 && (
                        <>
                          <strong>{mergePreview.stats.addedAcademicYears}</strong> năm học,{' '}
                        </>
                      )}
                      {mergePreview.stats.addedSubjects > 0 && (
                        <>
                          <strong>{mergePreview.stats.addedSubjects}</strong> môn học,{' '}
                        </>
                      )}
                      <strong>{mergePreview.stats.addedCourses}</strong> lớp học và{' '}
                      <strong>{mergePreview.stats.addedSessions}</strong> buổi dạy
                      {mergePreview.stats.skippedTotal > 0 ? (
                        <> (bỏ qua <strong>{mergePreview.stats.skippedTotal}</strong> mục đã tồn tại)</>
                      ) : null}
                      . Dữ liệu hiện có sẽ được giữ nguyên hoàn toàn.
                    </p>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        disabled={importingData}
                        onClick={() => setPendingImport(null)}
                        className="min-h-[34px] rounded-lg px-2.5 text-xs font-medium text-slate-600 dark:text-[#A1A1AA] cursor-pointer"
                      >
                        Hủy
                      </button>
                      <button
                        type="button"
                        disabled={importingData}
                        onClick={async () => {
                          setImportingData(true);
                          try {
                            const stats = await onImportData(pendingImport);
                            if (stats) {
                              setImportResultMsg(formatMergeSummaryMessage(stats));
                            }
                            setPendingImport(null);
                          } finally {
                            setImportingData(false);
                          }
                        }}
                        className="min-h-[34px] rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 cursor-pointer"
                      >
                        {importingData ? 'Đang gộp...' : 'Xác nhận gộp'}
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {!readOnly && (
              <>
                <div className="border-t border-slate-100 dark:border-[#3F3F42] pt-2 space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <FileSpreadsheet
                      className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                      aria-hidden="true"
                    />
                    <p className="text-[11.5px] font-semibold text-slate-800 dark:text-[#F4F4F5]">
                      Nhập lịch từ Excel (.xlsx / .csv)
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        downloadExcelTemplate();
                        onNotify('Đã tải file Excel mẫu (LGD_HUNG_mau_nhap_lich.xlsx).');
                      }}
                      className="inline-flex h-8 items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2.5 text-xs font-semibold text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#48484A] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      Tải file mẫu
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onFilePickerActiveChange?.(true);
                        excelInputRef.current?.click();
                      }}
                      className="inline-flex h-8 items-center justify-center gap-1.5 rounded-xl border border-emerald-200 dark:border-emerald-700/60 bg-emerald-50/75 dark:bg-emerald-950/35 px-2.5 text-xs font-semibold text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/55 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Upload className="h-3.5 w-3.5 shrink-0" />
                      Nhập Excel
                    </button>

                    <input
                      ref={excelInputRef}
                      type="file"
                      accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
                      onChange={handleExcelFileChange}
                      className="hidden"
                    />
                  </div>

                  {excelError && (
                    <p className="text-xs text-rose-600 dark:text-rose-400 leading-relaxed">
                      {excelError}
                    </p>
                  )}

                  {excelResultMsg && (
                    <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/75 dark:bg-emerald-950/30 px-2.5 py-2 flex items-start justify-between gap-2">
                      <p className="text-xs font-medium text-emerald-900 dark:text-emerald-200 leading-snug">
                        {excelResultMsg}
                      </p>
                      <button
                        type="button"
                        onClick={() => setExcelResultMsg(null)}
                        aria-label="Đóng thông báo kết quả nhập Excel"
                        className="shrink-0 rounded-md p-0.5 text-emerald-700 hover:bg-emerald-100 dark:text-emerald-300 dark:hover:bg-emerald-900/40 cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                <div className="border-t border-slate-100 dark:border-[#3F3F42] pt-2 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const count = downloadScheduleICS(sessions, schools, '06:00');
                      if (count === 0) {
                        onNotify('Chưa có buổi dạy đang hoạt động để xuất file .ics.');
                      } else {
                        onNotify(`Đã xuất ${count} buổi dạy ra file .ics (kèm báo nhắc 06:00 sáng).`);
                      }
                    }}
                    title="Xuất lịch .ics (Google Calendar · Nhắc 06:00)"
                    className="inline-flex h-8 items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-slate-50/70 dark:bg-[#3A3A3C] px-2.5 text-xs font-semibold text-slate-800 dark:text-[#F4F4F5] hover:bg-slate-100 dark:hover:bg-[#48484A] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <CalendarPlus className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                    Xuất lịch .ics
                  </button>

                  <button
                    type="button"
                    disabled={clearingData}
                    onClick={handleOpenClearDataModal}
                    className="inline-flex h-8 items-center justify-center gap-1.5 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/30 px-2.5 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100/80 dark:hover:bg-rose-950/50 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="h-3.5 w-3.5 shrink-0" />
                    Xóa hết dữ liệu
                  </button>
                </div>
              </>
            )}
          </div>
        </section>

        {/* Cloud Sync (Google Auth + Firestore by UID + Shared Viewer) */}
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F4F4F5]">
              Đồng bộ Cloud
            </h2>
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-[#A1A1AA]">
              <Cloud className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              {authLoading
                ? 'Đang kiểm tra...'
                : readOnly
                ? isSyncing
                  ? 'Đang làm mới...'
                  : 'Chế độ chỉ xem'
                : authUser
                ? isSyncing
                  ? 'Đang đồng bộ...'
                  : 'Đã kết nối'
                : 'Lưu cục bộ'}
            </span>
          </div>

          <div className="glass-panel rounded-2xl border border-white/75 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 p-3 space-y-2.5">
            {authUser ? (
              <>
                <div className="flex items-center gap-2.5 min-w-0">
                  {authUser.photoURL && !avatarFailed ? (
                    <img
                      src={authUser.photoURL}
                      alt={authUser.displayName || authUser.email || 'Google Avatar'}
                      referrerPolicy="no-referrer"
                      onError={() => setAvatarFailed(true)}
                      className="h-9 w-9 shrink-0 rounded-full border border-white/80 dark:border-white/15 object-cover shadow-xs"
                    />
                  ) : (
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-600 text-xs font-bold text-white shadow-xs">
                      {(authUser.displayName || authUser.email || 'G').charAt(0).toUpperCase()}
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="text-xs font-semibold text-slate-900 dark:text-[#F4F4F5] truncate">
                        {authUser.displayName || 'Tài khoản Google'}
                      </p>
                      {readOnly && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-amber-300/70 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300 whitespace-nowrap">
                          <Eye className="h-2.5 w-2.5" aria-hidden="true" />
                          Chế độ chỉ xem
                        </span>
                      )}
                    </div>
                    {authUser.email && (
                      <p className="text-[11px] text-slate-500 dark:text-[#A1A1AA] truncate">
                        {authUser.email}
                      </p>
                    )}
                    <p
                      className={`mt-0.5 text-[11px] font-medium tabular-nums ${
                        readOnly
                          ? 'text-amber-700 dark:text-amber-300'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {readOnly
                        ? isSyncing
                          ? 'Đang tải lịch chia sẻ...'
                          : lastSyncedAt
                          ? `Đang xem lịch của ${ownerEmail} · Cập nhật lúc ${new Date(
                              lastSyncedAt
                            ).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`
                          : `Đang xem lịch của ${ownerEmail}`
                        : isSyncing
                        ? 'Đang đồng bộ dữ liệu...'
                        : lastSyncedAt
                        ? `Đã kết nối · Đã đồng bộ lúc ${new Date(lastSyncedAt).toLocaleTimeString(
                            'vi-VN',
                            { hour: '2-digit', minute: '2-digit' }
                          )}`
                        : 'Đã kết nối · Sẵn sàng đồng bộ tự động'}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={isSyncing || authBusy}
                    onClick={() => void onSyncNow()}
                    className="inline-flex h-8 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-2.5 text-xs font-semibold text-white shadow-xs shadow-blue-600/20 hover:bg-blue-700 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 shrink-0 ${isSyncing ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    {readOnly
                      ? isSyncing
                        ? 'Đang tải...'
                        : 'Làm mới lịch'
                      : isSyncing
                      ? 'Đang đồng bộ...'
                      : 'Đồng bộ ngay'}
                  </button>

                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={() => void onGoogleSignOut()}
                    className="inline-flex h-8 items-center justify-center gap-1.5 rounded-xl border border-slate-200/80 dark:border-white/12 bg-white/80 dark:bg-[#3A3A3C]/80 px-2.5 text-xs font-semibold text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-50 dark:hover:bg-[#48484A] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Đăng xuất
                  </button>
                </div>

                {/* Owner-only Shared Viewers Management */}
                {isOwnerAccount && !readOnly && (
                  <div className="border-t border-slate-100 dark:border-[#3F3F42] pt-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Users className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                        <span className="text-xs font-semibold text-slate-800 dark:text-[#F4F4F5]">
                          Chia sẻ lịch (Chỉ xem)
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(authUser.uid);
                            setCopiedUid(true);
                            onNotify('Đã sao chép UID chủ sở hữu.');
                            window.setTimeout(() => setCopiedUid(false), 1800);
                          } catch {
                            onNotify(`UID: ${authUser.uid}`);
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-[#3F3F42] bg-slate-50/70 dark:bg-[#3A3A3C]/70 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:text-[#A1A1AA] hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                        title={`UID: ${authUser.uid}`}
                      >
                        {copiedUid ? (
                          <Check className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3 w-3" aria-hidden="true" />
                        )}
                        Sao chép UID
                      </button>
                    </div>

                    <p className="text-[11px] text-slate-500 dark:text-[#A1A1AA] leading-snug">
                      Các email Google bên dưới khi đăng nhập sẽ xem trực tiếp lịch của bạn ở chế độ chỉ đọc (không thể thêm, sửa hoặc xóa).
                    </p>

                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (!onAddViewerEmail || addingViewer) return;
                        setAddingViewer(true);
                        try {
                          const ok = await onAddViewerEmail(newViewerEmail);
                          if (ok) setNewViewerEmail('');
                        } finally {
                          setAddingViewer(false);
                        }
                      }}
                      className="flex items-center gap-2"
                    >
                      <input
                        type="email"
                        value={newViewerEmail}
                        onChange={(e) => setNewViewerEmail(e.target.value)}
                        placeholder="Nhập email Google được phép xem..."
                        aria-label="Email Google được phép xem lịch"
                        className="min-w-0 flex-1 h-8 rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2.5 text-xs text-slate-900 dark:text-[#F4F4F5] placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                      />
                      <button
                        type="submit"
                        disabled={addingViewer || !newViewerEmail.trim()}
                        className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl bg-blue-600 px-2.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                        {addingViewer ? 'Đang thêm...' : 'Thêm'}
                      </button>
                    </form>

                    {viewerEmails.length > 0 ? (
                      <div className="divide-y divide-slate-100 dark:divide-[#3F3F42] rounded-xl border border-slate-200/75 dark:border-[#3F3F42] bg-slate-50/60 dark:bg-[#1C1C1E]/50 overflow-hidden">
                        {viewerEmails.map((email) => {
                          const isStatic = isStaticViewerEmail(email);
                          return (
                            <div
                              key={email}
                              className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs"
                            >
                              <div className="min-w-0 flex items-center gap-1.5">
                                <span className="truncate font-medium text-slate-700 dark:text-[#F4F4F5]">
                                  {email}
                                </span>
                                {isStatic && (
                                  <span className="shrink-0 rounded bg-slate-200/75 dark:bg-[#3A3A3C] px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:text-[#A1A1AA]">
                                    Mặc định
                                  </span>
                                )}
                              </div>
                              {!isStatic && onRemoveViewerEmail && (
                                <button
                                  type="button"
                                  onClick={() => void onRemoveViewerEmail(email)}
                                  aria-label={`Thu hồi quyền xem của ${email}`}
                                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400 cursor-pointer"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-400 dark:text-[#A1A1AA]">
                        Chưa có email nào được cấp quyền xem lịch.
                      </p>
                    )}
                  </div>
                )}
              </>
            ) : (
              <>
                <p className="text-[11.5px] text-slate-500 dark:text-[#A1A1AA] leading-snug">
                  {firebaseConfigured
                    ? 'Đăng nhập bằng tài khoản Google để tự động đồng bộ lịch giảng dạy hai chiều giữa điện thoại và máy tính. Nếu tài khoản được chủ sở hữu chia sẻ, ứng dụng tự mở ở chế độ Chỉ xem.'
                    : 'Ứng dụng hiện lưu dữ liệu cục bộ (Offline). Bạn có thể nhập cấu hình Firebase bên dưới để bật đồng bộ Cloud ngay trên thiết bị.'}
                </p>

                <button
                  type="button"
                  disabled={authBusy || authLoading}
                  onClick={() => void onGoogleSignIn()}
                  className="glass-panel inline-flex h-9 w-full items-center justify-center gap-2 rounded-xl border border-white/85 dark:border-white/15 bg-white/85 dark:bg-[#3A3A3C]/85 backdrop-blur-md px-3 text-xs font-semibold text-slate-800 dark:text-[#F4F4F5] shadow-xs hover:bg-white dark:hover:bg-[#48484A] active:scale-[0.99] disabled:opacity-50 transition-all cursor-pointer"
                >
                  <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                    />
                  </svg>
                  <span>{authBusy ? 'Đang mở đăng nhập Google...' : 'Đăng nhập bằng Google'}</span>
                </button>
              </>
            )}

            {syncError && (
              <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 p-2.5 text-xs text-amber-800 dark:text-amber-200 leading-snug break-words select-text">
                {syncError}
              </div>
            )}

            {!readOnly && onSaveFirebaseConfig && (
              <div className="border-t border-slate-100 dark:border-[#3F3F42] pt-2.5 space-y-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setFbConfigError(null);
                    setShowFirebaseConfigForm((v) => !v);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-1 py-0.5 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <KeyRound className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                    <span className="text-xs font-semibold text-slate-800 dark:text-[#F4F4F5] truncate">
                      Cấu hình Firebase (Cloud Sync)
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                        firebaseConfigSource === 'localStorage'
                          ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300'
                          : firebaseConfigSource === 'env'
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                          : 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                      }`}
                    >
                      {firebaseConfigSource === 'localStorage'
                        ? 'Nhập tay'
                        : firebaseConfigSource === 'env'
                        ? 'Mặc định'
                        : 'Chưa có'}
                    </span>
                    <ChevronRight
                      className={`h-3.5 w-3.5 text-slate-400 transition-transform ${
                        showFirebaseConfigForm ? 'rotate-90' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </div>
                </button>

                {showFirebaseConfigForm && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (savingFbConfig) return;
                      const apiKey = fbApiKey.trim();
                      const authDomain = fbAuthDomain.trim();
                      const projectId = fbProjectId.trim();
                      const appId = fbAppId.trim();
                      const ownerUid = fbOwnerUid.trim();

                      if (!apiKey || !authDomain || !projectId || !appId) {
                        setFbConfigError(
                          'Vui lòng nhập đủ 4 trường bắt buộc: apiKey, authDomain, projectId và appId.'
                        );
                        return;
                      }

                      setFbConfigError(null);
                      setSavingFbConfig(true);
                      try {
                        const ok = await onSaveFirebaseConfig({
                          apiKey,
                          authDomain,
                          projectId,
                          appId,
                          ...(ownerUid ? { ownerUid } : {}),
                        });
                        if (ok) {
                          setFbSnippetInput('');
                        }
                      } finally {
                        setSavingFbConfig(false);
                      }
                    }}
                    className="space-y-2 rounded-xl border border-slate-200/80 dark:border-[#3F3F42] bg-slate-50/75 dark:bg-[#1C1C1E]/55 p-2.5"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="firebase-snippet-input"
                          className="text-[11px] font-medium text-slate-600 dark:text-[#A1A1AA]"
                        >
                          Dán nhanh JSON / firebaseConfig
                        </label>
                        {fbSnippetInput.trim() && (
                          <button
                            type="button"
                            onClick={() => {
                              const parsed = parseFirebaseConfigSnippet(fbSnippetInput);
                              if (!parsed) {
                                setFbConfigError(
                                  'Không tách được cấu hình từ đoạn mã đã dán. Vui lòng kiểm tra lại JSON hoặc nhập tay 4 trường bên dưới.'
                                );
                                return;
                              }
                              setFbConfigError(null);
                              if (parsed.apiKey) setFbApiKey(parsed.apiKey);
                              if (parsed.authDomain) setFbAuthDomain(parsed.authDomain);
                              if (parsed.projectId) setFbProjectId(parsed.projectId);
                              if (parsed.appId) setFbAppId(parsed.appId);
                              if (parsed.ownerUid) setFbOwnerUid(parsed.ownerUid);
                              onNotify('Đã tự động bóc tách thông số Firebase vào biểu mẫu.');
                            }}
                            className="text-[11px] font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400 cursor-pointer"
                          >
                            Bóc tách tự động
                          </button>
                        )}
                      </div>
                      <textarea
                        id="firebase-snippet-input"
                        rows={2}
                        value={fbSnippetInput}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setFbSnippetInput(raw);
                          setFbConfigError(null);
                          const parsed = parseFirebaseConfigSnippet(raw);
                          if (parsed) {
                            if (parsed.apiKey) setFbApiKey(parsed.apiKey);
                            if (parsed.authDomain) setFbAuthDomain(parsed.authDomain);
                            if (parsed.projectId) setFbProjectId(parsed.projectId);
                            if (parsed.appId) setFbAppId(parsed.appId);
                            if (parsed.ownerUid) setFbOwnerUid(parsed.ownerUid);
                          }
                        }}
                        placeholder='Dán {"apiKey": "...", "authDomain": "...", "projectId": "...", "appId": "..."}'
                        className="w-full rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2.5 py-1.5 font-mono text-[11px] text-slate-900 dark:text-[#F4F4F5] placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 resize-y"
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      <label className="block">
                        <span className="mb-0.5 block text-[10.5px] font-medium text-slate-600 dark:text-[#A1A1AA]">
                          apiKey *
                        </span>
                        <input
                          type="text"
                          value={fbApiKey}
                          onChange={(e) => {
                            setFbApiKey(e.target.value);
                            if (fbConfigError) setFbConfigError(null);
                          }}
                          placeholder="AIza..."
                          className="w-full h-8 rounded-lg border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2 font-mono text-[11px] text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none"
                        />
                      </label>

                      <label className="block">
                        <span className="mb-0.5 block text-[10.5px] font-medium text-slate-600 dark:text-[#A1A1AA]">
                          authDomain *
                        </span>
                        <input
                          type="text"
                          value={fbAuthDomain}
                          onChange={(e) => {
                            setFbAuthDomain(e.target.value);
                            if (fbConfigError) setFbConfigError(null);
                          }}
                          placeholder="project.firebaseapp.com"
                          className="w-full h-8 rounded-lg border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2 font-mono text-[11px] text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none"
                        />
                      </label>

                      <label className="block">
                        <span className="mb-0.5 block text-[10.5px] font-medium text-slate-600 dark:text-[#A1A1AA]">
                          projectId *
                        </span>
                        <input
                          type="text"
                          value={fbProjectId}
                          onChange={(e) => {
                            setFbProjectId(e.target.value);
                            if (fbConfigError) setFbConfigError(null);
                          }}
                          placeholder="your-project-id"
                          className="w-full h-8 rounded-lg border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2 font-mono text-[11px] text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none"
                        />
                      </label>

                      <label className="block">
                        <span className="mb-0.5 block text-[10.5px] font-medium text-slate-600 dark:text-[#A1A1AA]">
                          appId *
                        </span>
                        <input
                          type="text"
                          value={fbAppId}
                          onChange={(e) => {
                            setFbAppId(e.target.value);
                            if (fbConfigError) setFbConfigError(null);
                          }}
                          placeholder="1:...:web:..."
                          className="w-full h-8 rounded-lg border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2 font-mono text-[11px] text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none"
                        />
                      </label>
                    </div>

                    <label className="block">
                      <span className="mb-0.5 block text-[10.5px] font-medium text-slate-600 dark:text-[#A1A1AA]">
                        ownerUid (tùy chọn)
                      </span>
                      <input
                        type="text"
                        value={fbOwnerUid}
                        onChange={(e) => setFbOwnerUid(e.target.value)}
                        placeholder="Firebase Auth UID chủ sở hữu (có thể để trống)"
                        className="w-full h-8 rounded-lg border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-2 font-mono text-[11px] text-slate-900 dark:text-[#F4F4F5] focus:border-blue-500 focus:outline-none"
                      />
                    </label>

                    {fbConfigError && (
                      <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                        {fbConfigError}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <button
                        type="submit"
                        disabled={savingFbConfig}
                        className="inline-flex h-8 flex-1 items-center justify-center rounded-xl bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {savingFbConfig ? 'Đang lưu...' : 'Lưu cấu hình'}
                      </button>
                      {onResetFirebaseConfig && firebaseConfigSource === 'localStorage' && (
                        <button
                          type="button"
                          disabled={savingFbConfig}
                          onClick={async () => {
                            setFbConfigError(null);
                            setSavingFbConfig(true);
                            try {
                              await onResetFirebaseConfig();
                              setFbSnippetInput('');
                            } finally {
                              setSavingFbConfig(false);
                            }
                          }}
                          className="inline-flex h-8 items-center justify-center rounded-xl border border-slate-200 dark:border-[#3F3F42] bg-white dark:bg-[#3A3A3C] px-3 text-xs font-semibold text-slate-700 dark:text-[#F4F4F5] hover:bg-slate-100 dark:hover:bg-[#48484A] disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          Khôi phục mặc định
                        </button>
                      )}
                    </div>
                  </form>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Install PWA Section */}
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-[#F4F4F5]">
            Thêm vào màn hình chính
          </h2>
          <div className="glass-panel rounded-2xl border border-white/75 dark:border-white/12 bg-white/75 dark:bg-[#2C2C2E]/75 p-2.5 sm:p-3">
            <PWAInstallButton />
          </div>
        </section>
      </div>

      {!readOnly && (
        <>
          <ExcelImportModal
            open={Boolean(excelPreview)}
            summary={excelPreview}
            busy={importingExcel}
            onClose={() => {
              if (!importingExcel) setExcelPreview(null);
            }}
            onConfirmImport={async () => {
              if (!excelPreview || importingExcel) return;
              setImportingExcel(true);
              try {
                const res = await onImportExcelRows(excelPreview.rows);
                if (res) {
                  const msg =
                    res.skippedCount > 0
                      ? `Đã thêm ${res.importedSessions} buổi dạy hợp lệ (${res.createdCourses} lớp mới, bỏ qua ${res.skippedCount} dòng cảnh báo/lỗi).`
                      : `Đã thêm ${res.importedSessions} buổi dạy hợp lệ (${res.createdCourses} lớp mới).`;
                  setExcelResultMsg(msg);
                }
                setExcelPreview(null);
              } finally {
                setImportingExcel(false);
              }
            }}
          />

          <ClearDataConfirmModal
            open={clearModalOpen}
            hasPinLock={clearModalHasPin}
            appLock={appLock}
            busy={clearingData}
            onClose={() => {
              if (!clearingData) setClearModalOpen(false);
            }}
            onConfirmClear={async (verifiedRamSession) => {
              setClearingData(true);
              try {
                await onClearAllData(verifiedRamSession);
                setClearModalOpen(false);
              } finally {
                setClearingData(false);
              }
            }}
          />
        </>
      )}
    </div>
  );
};
