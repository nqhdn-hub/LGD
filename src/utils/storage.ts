import type {
  AppData,
  AppTab,
  CalendarMode,
  Course,
  School,
  SemesterType,
  Subject,
  TeachingSession,
} from '../types/schedule';
import { migrateAndNormalizeSubjects, normalizeSubjectKey } from './subjects';
import { inferAcademicTerm, mergeAcademicYears } from './academic';
import {
  generateRandomSalt,
  loadStandaloneAppLock,
  normalizeAppLockConfig,
  saveStandaloneAppLock,
} from './appLock';
import {
  decryptJsonWithKey,
  encryptJsonWithDek,
  isEncryptedEnvelope,
  isEncryptedEnvelopeV1,
  isEncryptedEnvelopeV2,
  isWebCryptoAvailable,
  type EncryptedStorageEnvelopeV2,
  type WrappedDekSession,
} from './cryptoStorage';
import { getTodayISO } from './date';
import { recalculateCourseSessions, sortSessions } from './scheduleEngine';

export const STORAGE_KEY = 'lgd_hung_data_v1';
export const THEME_KEY = 'lgd_hung_theme';
export const SYNC_ID_KEY = 'lgd_hung_sync_id';
export const UI_STATE_KEY = 'lgd_hung_ui_state_v1';
export const PENDING_CLOUD_SYNC_KEY = 'lgd_hung_pending_sync_uid_v1';
export const DEFAULT_SYNC_ID = 'lgd-hung-main';

export function loadPendingCloudSyncUid(): string | null {
  try {
    const val = localStorage.getItem(PENDING_CLOUD_SYNC_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function savePendingCloudSyncUid(uid: string): void {
  try {
    const clean = uid.trim() || 'local';
    localStorage.setItem(PENDING_CLOUD_SYNC_KEY, clean);
  } catch {
    // Ignore storage quota errors
  }
}

export function clearPendingCloudSyncUid(): void {
  try {
    localStorage.removeItem(PENDING_CLOUD_SYNC_KEY);
  } catch {
    // Ignore storage errors
  }
}

export const COURSE_FILTERS_SESSION_KEY = 'lgd_hung_course_filters_session_v1';

export interface PersistedUIState {
  activeTab: AppTab;
  calendarMode: CalendarMode;
  weekStart: string;
  monthKey: string;
  selectedDate: string;
  selectedCourseId: string | null;
  courseYearFilter: string;
  courseSemesterFilter: 'all' | SemesterType;
  statYear: string;
  statSemester: 'all' | SemesterType;
}

export interface SessionCourseFilters {
  courseYearFilter?: string;
  courseSemesterFilter?: 'all' | SemesterType;
}

const VALID_TABS: ReadonlySet<string> = new Set(['schedule', 'courses', 'stats', 'settings']);
const VALID_CALENDAR_MODES: ReadonlySet<string> = new Set(['week', 'month']);
const VALID_SEMESTERS: ReadonlySet<string> = new Set(['all', 'hk1', 'hk2', 'summer']);

function parsePersistedSemester(value: unknown): ('all' | SemesterType) | undefined {
  if (typeof value !== 'string') return undefined;
  if (VALID_SEMESTERS.has(value)) return value as 'all' | SemesterType;
  if (value === 'HK1') return 'hk1';
  if (value === 'HK2') return 'hk2';
  if (value === 'HK3') return 'summer';
  return undefined;
}

export function loadSessionCourseFilters(): SessionCourseFilters {
  try {
    const raw = sessionStorage.getItem(COURSE_FILTERS_SESSION_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};

    const result: SessionCourseFilters = {};
    if (typeof parsed.courseYearFilter === 'string' && parsed.courseYearFilter.trim()) {
      result.courseYearFilter = parsed.courseYearFilter;
    }
    const sem = parsePersistedSemester(parsed.courseSemesterFilter);
    if (sem) {
      result.courseSemesterFilter = sem;
    }
    return result;
  } catch {
    return {};
  }
}

export function saveSessionCourseFilters(filters: SessionCourseFilters): void {
  try {
    sessionStorage.setItem(COURSE_FILTERS_SESSION_KEY, JSON.stringify(filters));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearSessionCourseFilters(): void {
  try {
    sessionStorage.removeItem(COURSE_FILTERS_SESSION_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function loadPersistedUIState(): Partial<PersistedUIState> {
  try {
    const raw =
      localStorage.getItem(UI_STATE_KEY) ?? sessionStorage.getItem(UI_STATE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};

    const result: Partial<PersistedUIState> = {};
    if (typeof parsed.activeTab === 'string' && VALID_TABS.has(parsed.activeTab)) {
      result.activeTab = parsed.activeTab as AppTab;
    }
    if (typeof parsed.calendarMode === 'string' && VALID_CALENDAR_MODES.has(parsed.calendarMode)) {
      result.calendarMode = parsed.calendarMode as CalendarMode;
    }
    if (typeof parsed.weekStart === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.weekStart)) {
      result.weekStart = parsed.weekStart;
    }
    if (typeof parsed.monthKey === 'string' && /^\d{4}-\d{2}$/.test(parsed.monthKey)) {
      result.monthKey = parsed.monthKey;
    }
    if (
      typeof parsed.selectedDate === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(parsed.selectedDate)
    ) {
      result.selectedDate = parsed.selectedDate;
    }
    if (parsed.selectedCourseId === null || typeof parsed.selectedCourseId === 'string') {
      result.selectedCourseId =
        parsed.selectedCourseId && parsed.selectedCourseId.trim()
          ? parsed.selectedCourseId
          : null;
    }
    if (typeof parsed.statYear === 'string' && parsed.statYear.trim()) {
      result.statYear = parsed.statYear;
    }
    const statSem = parsePersistedSemester(parsed.statSemester);
    if (statSem) {
      result.statSemester = statSem;
    }
    return result;
  } catch {
    return {};
  }
}

export function savePersistedUIState(state: PersistedUIState): void {
  try {
    const serialized = JSON.stringify(state);
    localStorage.setItem(UI_STATE_KEY, serialized);
    sessionStorage.setItem(UI_STATE_KEY, serialized);
  } catch {
    // Ignore storage quota errors
  }
}

export function sanitizeSyncId(raw: string): string {
  return raw
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[/\\#?[\]]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

export function loadSyncId(): string {
  try {
    const raw = localStorage.getItem(SYNC_ID_KEY);
    if (!raw) return DEFAULT_SYNC_ID;
    const clean = sanitizeSyncId(raw);
    return clean.length >= 3 ? clean : DEFAULT_SYNC_ID;
  } catch {
    return DEFAULT_SYNC_ID;
  }
}

export function saveSyncId(syncId: string): void {
  try {
    const clean = sanitizeSyncId(syncId) || DEFAULT_SYNC_ID;
    localStorage.setItem(SYNC_ID_KEY, clean);
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function hasStoredLocalData(): boolean {
  try {
    return Boolean(localStorage.getItem(STORAGE_KEY));
  } catch {
    return false;
  }
}

export function isLocalDataEncrypted(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    return isEncryptedEnvelope(JSON.parse(raw));
  } catch {
    return false;
  }
}

export function isLocalDataV2Encrypted(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    return isEncryptedEnvelopeV2(JSON.parse(raw));
  } catch {
    return false;
  }
}

export type StoredEnvelopeInfo =
  | {
      version: 2;
      salt: string;
      iterations: number;
      wrapIv: string;
      wrappedDek: string;
    }
  | {
      version: 1;
      salt: string;
      iterations: number;
    };

export function getStoredEnvelopeInfo(): StoredEnvelopeInfo | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (isEncryptedEnvelopeV2(parsed)) {
      return {
        version: 2,
        salt: parsed.salt,
        iterations: parsed.iterations,
        wrapIv: parsed.wrapIv,
        wrappedDek: parsed.wrappedDek,
      };
    }
    if (isEncryptedEnvelopeV1(parsed)) {
      return {
        version: 1,
        salt: parsed.salt,
        iterations: parsed.iterations,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function clearStoredScheduleData(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function createEmptyAppData(): AppData {
  return {
    version: 1,
    schools: [],
    subjects: [],
    courses: [],
    sessions: [],
    academicYears: [],
  };
}

function normalizeAcademicFields(
  rawCourses: Course[],
  rawSessions: TeachingSession[]
): { courses: Course[]; sessions: TeachingSession[] } {
  const courses = rawCourses.map((c) => {
    const inferred = inferAcademicTerm(c.startDate);
    return {
      ...c,
      academicYear: c.academicYear?.trim() || inferred.academicYear,
      semester: c.semester || inferred.semester,
    };
  });
  const courseMap = new Map(courses.map((c) => [c.id, c]));
  const sessions = sortSessions(
    rawSessions.map((s) => {
      const parent = s.courseId ? courseMap.get(s.courseId) : undefined;
      const inferred = inferAcademicTerm(s.date);
      return {
        ...s,
        academicYear: s.academicYear?.trim() || parent?.academicYear || inferred.academicYear,
        semester: s.semester || parent?.semester || inferred.semester,
      };
    })
  );
  return { courses, sessions };
}

export function normalizeAppData(raw: unknown): AppData | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const rawCourses = Array.isArray(obj.courses)
    ? obj.courses
    : Array.isArray(obj.classes)
    ? obj.classes
    : null;
  if (!Array.isArray(obj.schools) || !rawCourses || !Array.isArray(obj.sessions)) {
    return null;
  }
  const schools = (obj.schools as School[]).filter(
    (s) => s && typeof s.id === 'string' && typeof s.name === 'string'
  );
  const { courses: academicCourses, sessions } = normalizeAcademicFields(
    rawCourses as Course[],
    obj.sessions as TeachingSession[]
  );
  const { subjects, courses } = migrateAndNormalizeSubjects(obj.subjects, academicCourses);
  const rawYears = Array.isArray(obj.academicYears)
    ? obj.academicYears
    : Array.isArray(obj.schoolYears)
    ? obj.schoolYears
    : undefined;
  const savedYears = rawYears
    ? rawYears.filter((y): y is string => typeof y === 'string')
    : undefined;
  const appLock = normalizeAppLockConfig(obj.appLock);
  return {
    version: 1,
    schools,
    subjects,
    courses,
    sessions,
    academicYears: mergeAcademicYears(savedYears, courses, sessions),
    ...(appLock ? { appLock } : {}),
  };
}

export type RamEncryptionSession = WrappedDekSession;

let storageWriteChain: Promise<void> = Promise.resolve();

function enqueueStorageWrite(task: () => Promise<void> | void): Promise<void> {
  const next = storageWriteChain.then(task, task);
  storageWriteChain = next.catch(() => {});
  return next;
}

function buildFallbackAppData(): AppData {
  const empty = createEmptyAppData();
  const standaloneLock = loadStandaloneAppLock();
  if (standaloneLock) {
    empty.appLock = standaloneLock;
  }
  return empty;
}

function applyStandaloneFallbacks(normalized: AppData): AppData {
  const standaloneLock = loadStandaloneAppLock();
  // standaloneLock is authoritative so DEK re-wrapping on PIN change stays synced without re-encrypting ciphertext
  if (standaloneLock) {
    normalized.appLock = standaloneLock;
  }
  return normalized;
}

export function loadAppData(): AppData {
  try {
    const standaloneLock = loadStandaloneAppLock();
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const empty = buildFallbackAppData();
      if (!standaloneLock?.enabled) {
        saveAppData(empty);
      }
      return empty;
    }
    const parsed = JSON.parse(raw) as unknown;
    // Do NOT overwrite encrypted storage when loading synchronously before PIN unlock
    if (isEncryptedEnvelope(parsed)) {
      const placeholder = createEmptyAppData();
      if (standaloneLock) {
        placeholder.appLock = standaloneLock;
      }
      return placeholder;
    }
    const normalized = normalizeAppData(parsed);
    if (!normalized) {
      return buildFallbackAppData();
    }
    return applyStandaloneFallbacks(normalized);
  } catch {
    return buildFallbackAppData();
  }
}

export type UnlockCryptoMaterial =
  | {
      kind: 'dek';
      session: RamEncryptionSession;
    }
  | {
      kind: 'v1_legacy';
      v1Key: CryptoKey;
      nextSession: RamEncryptionSession;
    };

export type DecryptLocalDataResult =
  | { status: 'decrypted'; data: AppData; session: RamEncryptionSession }
  | { status: 'migrated_v1'; data: AppData; session: RamEncryptionSession }
  | { status: 'migrated_plain'; data: AppData; session: RamEncryptionSession }
  | { status: 'empty'; data: AppData; session: RamEncryptionSession }
  | { status: 'decrypt_failed' };

export async function loadAndDecryptLocalAppData(
  material: UnlockCryptoMaterial
): Promise<DecryptLocalDataResult> {
  const nextSession = material.kind === 'dek' ? material.session : material.nextSession;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { status: 'empty', data: buildFallbackAppData(), session: nextSession };
    }

    const parsed = JSON.parse(raw) as unknown;
    if (isEncryptedEnvelopeV2(parsed)) {
      if (material.kind !== 'dek') {
        return { status: 'decrypt_failed' };
      }
      try {
        const json = await decryptJsonWithKey(parsed, material.session.dek);
        const decryptedObj = JSON.parse(json) as unknown;
        const normalized = normalizeAppData(decryptedObj);
        if (!normalized) {
          return { status: 'decrypt_failed' };
        }
        return {
          status: 'decrypted',
          data: applyStandaloneFallbacks(normalized),
          session: material.session,
        };
      } catch {
        return { status: 'decrypt_failed' };
      }
    }

    if (isEncryptedEnvelopeV1(parsed)) {
      if (material.kind !== 'v1_legacy') {
        return { status: 'decrypt_failed' };
      }
      try {
        const json = await decryptJsonWithKey(parsed, material.v1Key);
        const decryptedObj = JSON.parse(json) as unknown;
        const normalized = normalizeAppData(decryptedObj);
        if (!normalized) {
          return { status: 'decrypt_failed' };
        }
        return {
          status: 'migrated_v1',
          data: applyStandaloneFallbacks(normalized),
          session: material.nextSession,
        };
      } catch {
        return { status: 'decrypt_failed' };
      }
    }

    // Legacy unencrypted JSON detected: return as migrated_plain so caller encrypts with DEK immediately
    const normalizedPlain = normalizeAppData(parsed);
    if (!normalizedPlain) {
      return { status: 'empty', data: buildFallbackAppData(), session: nextSession };
    }
    return {
      status: 'migrated_plain',
      data: applyStandaloneFallbacks(normalizedPlain),
      session: nextSession,
    };
  } catch {
    return { status: 'empty', data: buildFallbackAppData(), session: nextSession };
  }
}

export function saveAppData(data: AppData): void {
  void enqueueStorageWrite(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      if (data.appLock) {
        saveStandaloneAppLock(data.appLock);
      }
    } catch {
      // Ignore storage quota errors cleanly
    }
  });
}

async function persistAppDataInternal(
  data: AppData,
  ramSession: RamEncryptionSession | null,
  strict: boolean
): Promise<void> {
  const execute = async () => {
    const lockEnabled = Boolean(data.appLock?.enabled && data.appLock?.credentialHash);
    if (lockEnabled && isWebCryptoAvailable()) {
      if (!ramSession) {
        // Security guard: never overwrite encrypted localStorage with plaintext when RAM DEK is absent
        if (strict) {
          throw new Error('Missing RAM DEK while app lock is enabled.');
        }
        return;
      }
      const envelope = await encryptJsonWithDek(JSON.stringify(data), ramSession);
      // Atomic ordering: commit encrypted blob to STORAGE_KEY FIRST before updating standalone lock metadata
      localStorage.setItem(STORAGE_KEY, JSON.stringify(envelope));
    } else {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    }

    if (data.appLock) {
      saveStandaloneAppLock(data.appLock);
    }
  };

  if (strict) {
    await enqueueStorageWrite(execute);
    return;
  }

  await enqueueStorageWrite(async () => {
    try {
      await execute();
    } catch (err) {
      console.error('[storage] Failed to persist AppData to localStorage:', err);
    }
  });
}

export function saveAppDataAuto(
  data: AppData,
  ramSession: RamEncryptionSession | null
): Promise<void> {
  return persistAppDataInternal(data, ramSession, false);
}

export function saveAppDataStrict(
  data: AppData,
  ramSession: RamEncryptionSession | null
): Promise<void> {
  return persistAppDataInternal(data, ramSession, true);
}

/**
 * Updates only the wrapped DEK header (KEK salt/iterations/wrapIv/wrappedDek) on disk
 * without re-encrypting the existing schedule ciphertext. Returns true if updated in place,
 * false if the stored payload is not yet a v2 envelope (caller should perform a full write).
 */
export async function rewrapStoredEnvelopeStrict(
  nextLock: NonNullable<AppData['appLock']>,
  nextSession: RamEncryptionSession
): Promise<boolean> {
  let updatedInPlace = false;
  await enqueueStorageWrite(() => {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as unknown;
    if (!isEncryptedEnvelopeV2(parsed)) return;

    const updatedEnvelope: EncryptedStorageEnvelopeV2 = {
      ...parsed,
      iterations: nextSession.iterations,
      salt: nextSession.salt,
      wrapIv: nextSession.wrapIv,
      wrappedDek: nextSession.wrappedDek,
    };
    // Commit updated wrapped DEK header FIRST, then standalone lock metadata
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updatedEnvelope));
    saveStandaloneAppLock(nextLock);
    updatedInPlace = true;
  });
  return updatedInPlace;
}

export function validateBackupData(raw: unknown): { valid: true; data: AppData } | { valid: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: 'Định dạng file JSON không hợp lệ.' };
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.schools) || !Array.isArray(obj.courses) || !Array.isArray(obj.sessions)) {
    return { valid: false, error: 'File sao lưu thiếu dữ liệu schools, courses hoặc sessions.' };
  }
  const normalized = normalizeAppData(obj);
  if (!normalized) {
    return { valid: false, error: 'Không thể chuẩn hóa dữ liệu từ file sao lưu.' };
  }
  return {
    valid: true,
    data: normalized,
  };
}

export interface MergeImportStats {
  addedSchools: number;
  addedSubjects: number;
  addedAcademicYears: number;
  addedCourses: number;
  addedSessions: number;
  skippedSchools: number;
  skippedSubjects: number;
  skippedAcademicYears: number;
  skippedCourses: number;
  skippedSessions: number;
  addedTotal: number;
  skippedTotal: number;
}

export interface MergeImportResult {
  mergedData: AppData;
  stats: MergeImportStats;
}

function normalizeTextKey(raw: string | undefined): string {
  return (raw ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function makeCourseNaturalKey(schoolId: string, classCode: string, startDate: string): string {
  return `${schoolId}::${normalizeTextKey(classCode)}::${startDate.trim()}`;
}

function makeSessionSlotKey(
  schoolId: string,
  classCode: string,
  date: string,
  startPeriod: number,
  endPeriod: number,
  startTime: string
): string {
  return `${schoolId}::${normalizeTextKey(classCode)}::${date.trim()}::${startPeriod}-${endPeriod}::${startTime.trim()}`;
}

function makeSessionCourseKey(
  courseId: string,
  date: string,
  startPeriod: number,
  endPeriod: number,
  startTime: string
): string {
  return `${courseId}::${date.trim()}::${startPeriod}-${endPeriod}::${startTime.trim()}`;
}

/**
 * Safely merges incoming JSON backup data into existing AppData in merge-only mode:
 * - Never deletes or overwrites any existing school, academic year, course, session, or appLock.
 * - Matches duplicates by ID or natural identity (school name; school + classCode + startDate; session slot).
 */
export function mergeBackupData(existing: AppData, incoming: AppData): MergeImportResult {
  const mergedSchools: School[] = [...existing.schools];
  const existingSchoolIds = new Set(existing.schools.map((s) => s.id));
  const existingSchoolByName = new Map<string, School>();
  for (const s of existing.schools) {
    const key = normalizeTextKey(s.name);
    if (key && !existingSchoolByName.has(key)) {
      existingSchoolByName.set(key, s);
    }
  }

  const schoolIdRemap = new Map<string, string>();
  let addedSchools = 0;
  let skippedSchools = 0;

  for (const incSchool of incoming.schools) {
    const normName = normalizeTextKey(incSchool.name);
    if (existingSchoolIds.has(incSchool.id)) {
      schoolIdRemap.set(incSchool.id, incSchool.id);
      skippedSchools += 1;
      continue;
    }
    const nameMatch = normName ? existingSchoolByName.get(normName) : undefined;
    if (nameMatch) {
      schoolIdRemap.set(incSchool.id, nameMatch.id);
      skippedSchools += 1;
      continue;
    }
    mergedSchools.push(incSchool);
    existingSchoolIds.add(incSchool.id);
    if (normName) {
      existingSchoolByName.set(normName, incSchool);
    }
    schoolIdRemap.set(incSchool.id, incSchool.id);
    addedSchools += 1;
  }

  const resolveSchoolId = (rawSchoolId: string) => schoolIdRemap.get(rawSchoolId) ?? rawSchoolId;

  const existingSubjectsList = existing.subjects ?? [];
  const incomingSubjectsList = incoming.subjects ?? [];
  const mergedSubjects: Subject[] = [...existingSubjectsList];
  const existingSubjectIds = new Set(existingSubjectsList.map((s) => s.id));
  const existingSubjectByName = new Map<string, Subject>();
  for (const s of existingSubjectsList) {
    const key = normalizeSubjectKey(s.name);
    if (key && !existingSubjectByName.has(key)) {
      existingSubjectByName.set(key, s);
    }
  }

  const subjectIdRemap = new Map<string, string>();
  let addedSubjects = 0;
  let skippedSubjects = 0;

  for (const incSubject of incomingSubjectsList) {
    const normName = normalizeSubjectKey(incSubject.name);
    if (existingSubjectIds.has(incSubject.id)) {
      subjectIdRemap.set(incSubject.id, incSubject.id);
      skippedSubjects += 1;
      continue;
    }
    const nameMatch = normName ? existingSubjectByName.get(normName) : undefined;
    if (nameMatch) {
      subjectIdRemap.set(incSubject.id, nameMatch.id);
      skippedSubjects += 1;
      continue;
    }
    mergedSubjects.push(incSubject);
    existingSubjectIds.add(incSubject.id);
    if (normName) {
      existingSubjectByName.set(normName, incSubject);
    }
    subjectIdRemap.set(incSubject.id, incSubject.id);
    addedSubjects += 1;
  }

  const resolveSubjectId = (rawSubjectId?: string) =>
    rawSubjectId ? subjectIdRemap.get(rawSubjectId) ?? rawSubjectId : undefined;

  const mergedCourses: Course[] = [...existing.courses];
  const existingCourseIds = new Set(existing.courses.map((c) => c.id));
  const existingCourseByKey = new Map<string, Course>();
  for (const c of existing.courses) {
    if (c.classCode.trim() && c.startDate.trim()) {
      const key = makeCourseNaturalKey(c.schoolId, c.classCode, c.startDate);
      if (!existingCourseByKey.has(key)) {
        existingCourseByKey.set(key, c);
      }
    }
  }

  const courseIdRemap = new Map<string, string>();
  let addedCourses = 0;
  let skippedCourses = 0;

  for (const incCourse of incoming.courses) {
    const resolvedSchoolId = resolveSchoolId(incCourse.schoolId);
    const resolvedSubjectId = resolveSubjectId(incCourse.subjectId);
    if (existingCourseIds.has(incCourse.id)) {
      courseIdRemap.set(incCourse.id, incCourse.id);
      skippedCourses += 1;
      continue;
    }
    const naturalKey =
      incCourse.classCode.trim() && incCourse.startDate.trim()
        ? makeCourseNaturalKey(resolvedSchoolId, incCourse.classCode, incCourse.startDate)
        : '';
    const naturalMatch = naturalKey ? existingCourseByKey.get(naturalKey) : undefined;
    if (naturalMatch) {
      courseIdRemap.set(incCourse.id, naturalMatch.id);
      skippedCourses += 1;
      continue;
    }

    const addedCourse: Course = {
      ...incCourse,
      schoolId: resolvedSchoolId,
      ...(resolvedSubjectId ? { subjectId: resolvedSubjectId } : {}),
    };
    mergedCourses.push(addedCourse);
    existingCourseIds.add(addedCourse.id);
    if (naturalKey) {
      existingCourseByKey.set(naturalKey, addedCourse);
    }
    courseIdRemap.set(incCourse.id, addedCourse.id);
    addedCourses += 1;
  }

  let mergedSessions: TeachingSession[] = [...existing.sessions];
  const existingSessionIds = new Set(existing.sessions.map((s) => s.id));
  const existingSessionSlotKeys = new Set<string>();
  const existingSessionCourseKeys = new Set<string>();

  for (const s of existing.sessions) {
    existingSessionSlotKeys.add(
      makeSessionSlotKey(
        s.schoolId,
        s.classCode,
        s.date,
        s.startPeriod,
        s.endPeriod,
        s.startTime
      )
    );
    if (s.courseId) {
      existingSessionCourseKeys.add(
        makeSessionCourseKey(s.courseId, s.date, s.startPeriod, s.endPeriod, s.startTime)
      );
    }
  }

  const coursesWithAddedSessions = new Set<string>();
  let addedSessions = 0;
  let skippedSessions = 0;

  for (const incSes of incoming.sessions) {
    const resolvedSchoolId = resolveSchoolId(incSes.schoolId);
    const resolvedCourseId = incSes.courseId
      ? courseIdRemap.get(incSes.courseId) ?? incSes.courseId
      : null;

    if (existingSessionIds.has(incSes.id)) {
      skippedSessions += 1;
      continue;
    }

    const slotKey = makeSessionSlotKey(
      resolvedSchoolId,
      incSes.classCode,
      incSes.date,
      incSes.startPeriod,
      incSes.endPeriod,
      incSes.startTime
    );
    const courseKey = resolvedCourseId
      ? makeSessionCourseKey(
          resolvedCourseId,
          incSes.date,
          incSes.startPeriod,
          incSes.endPeriod,
          incSes.startTime
        )
      : '';

    if (
      existingSessionSlotKeys.has(slotKey) ||
      (courseKey && existingSessionCourseKeys.has(courseKey))
    ) {
      skippedSessions += 1;
      continue;
    }

    const addedSes: TeachingSession = {
      ...incSes,
      schoolId: resolvedSchoolId,
      courseId: resolvedCourseId,
    };
    mergedSessions.push(addedSes);
    existingSessionIds.add(addedSes.id);
    existingSessionSlotKeys.add(slotKey);
    if (courseKey) {
      existingSessionCourseKeys.add(courseKey);
    }
    if (resolvedCourseId) {
      coursesWithAddedSessions.add(resolvedCourseId);
    }
    addedSessions += 1;
  }

  if (coursesWithAddedSessions.size > 0) {
    const courseMap = new Map(mergedCourses.map((c) => [c.id, c]));
    for (const cid of coursesWithAddedSessions) {
      const course = courseMap.get(cid);
      if (course) {
        mergedSessions = recalculateCourseSessions(course, mergedSessions, false);
      }
    }
  }
  mergedSessions = sortSessions(mergedSessions);

  const existingEffectiveYears = mergeAcademicYears(
    existing.academicYears,
    existing.courses,
    existing.sessions
  );
  const existingYearSet = new Set(existingEffectiveYears);
  const incomingEffectiveYears = mergeAcademicYears(
    incoming.academicYears,
    incoming.courses,
    incoming.sessions
  );
  const nextAcademicYears = mergeAcademicYears(
    [...existingEffectiveYears, ...incomingEffectiveYears],
    mergedCourses,
    mergedSessions
  );

  let addedAcademicYears = 0;
  let skippedAcademicYears = 0;
  for (const y of incomingEffectiveYears) {
    if (existingYearSet.has(y)) {
      skippedAcademicYears += 1;
    }
  }
  for (const y of nextAcademicYears) {
    if (!existingYearSet.has(y)) {
      addedAcademicYears += 1;
    }
  }

  const addedTotal =
    addedSchools + addedSubjects + addedAcademicYears + addedCourses + addedSessions;
  const skippedTotal =
    skippedSchools + skippedSubjects + skippedAcademicYears + skippedCourses + skippedSessions;

  return {
    mergedData: {
      version: 1,
      schools: mergedSchools,
      subjects: mergedSubjects,
      courses: mergedCourses,
      sessions: mergedSessions,
      academicYears: nextAcademicYears,
      ...(existing.appLock ? { appLock: existing.appLock } : {}),
    },
    stats: {
      addedSchools,
      addedSubjects,
      addedAcademicYears,
      addedCourses,
      addedSessions,
      skippedSchools,
      skippedSubjects,
      skippedAcademicYears,
      skippedCourses,
      skippedSessions,
      addedTotal,
      skippedTotal,
    },
  };
}

export function formatMergeSummaryMessage(stats: MergeImportStats): string {
  if (stats.addedTotal === 0) {
    return stats.skippedTotal > 0
      ? `Không có dữ liệu mới (bỏ qua ${stats.skippedTotal} mục đã tồn tại).`
      : 'File JSON không chứa dữ liệu nào để thêm.';
  }

  const parts: string[] = [];
  if (stats.addedSchools > 0) parts.push(`${stats.addedSchools} trường`);
  if (stats.addedSubjects > 0) parts.push(`${stats.addedSubjects} môn học`);
  if (stats.addedAcademicYears > 0) parts.push(`${stats.addedAcademicYears} năm học`);
  if (stats.addedCourses > 0 || stats.addedSessions > 0) {
    parts.push(`${stats.addedCourses} lớp học`);
    parts.push(`${stats.addedSessions} buổi dạy`);
  }

  const skippedSuffix =
    stats.skippedTotal > 0 ? ` (bỏ qua ${stats.skippedTotal} mục đã tồn tại)` : '';

  return `Đã thêm mới ${parts.join(', ')}${skippedSuffix}.`;
}

export function downloadBackupJSON(data: AppData): void {
  const today = getTodayISO();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `LGD_HUNG_backup_${today}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
