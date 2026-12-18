import type { AppData, Subject } from '../types/schedule';
import { mergeAcademicYears } from './academic';
import { mergeSubjectsWithLocal } from './subjects';

export function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

// Note: appLock stores only salted SHA-256 hashes (credentialHash & recoveryCodeHash), never plaintext PIN/recovery codes.
export function computeAppDataHash(data: AppData): string {
  const canonical = stripUndefinedDeep({
    version: 1,
    schools: data.schools,
    subjects: data.subjects ?? [],
    courses: data.courses,
    sessions: data.sessions,
    academicYears: data.academicYears ?? [],
    appLock: data.appLock,
  });
  return JSON.stringify(canonical);
}

/**
 * Builds the canonical Firestore document payload matching firestore.rules
 * (strictly keeping allowed keys: version, schools, subjects, courses, sessions, academicYears, appLock, updatedAt, updatedBy).
 */
export function buildCloudSchedulePayload(
  data: AppData,
  clientId: string,
  updatedAt = Date.now()
) {
  return stripUndefinedDeep({
    version: 1 as const,
    schools: data.schools ?? [],
    subjects: data.subjects ?? [],
    courses: data.courses ?? [],
    sessions: data.sessions ?? [],
    academicYears: data.academicYears ?? [],
    appLock: data.appLock,
    updatedAt,
    updatedBy: clientId,
  });
}

export interface MergeRemoteAppDataParams {
  remoteData: AppData;
  localData: AppData;
  pendingUpsertedSubjects?: Map<string, Subject>;
  pendingDeletedSubjectIds?: Set<string>;
  pendingAddedAcademicYears?: Set<string>;
  pendingDeletedAcademicYears?: Set<string>;
  localAcademicYearsUpdatedAt?: number;
  hasPendingLocalChanges?: boolean;
  remoteDocUpdatedAt?: number;
  nowMs?: number;
}

/**
 * Safely merges remote Cloud data with local AppData without dropping locally created
 * 0-class subjects, academicYears, or schools when pulling an older Cloud snapshot.
 */
export function mergeRemoteAppData({
  remoteData,
  localData,
  pendingUpsertedSubjects,
  pendingDeletedSubjectIds,
  pendingAddedAcademicYears,
  pendingDeletedAcademicYears,
  localAcademicYearsUpdatedAt,
  hasPendingLocalChanges = false,
  remoteDocUpdatedAt,
  nowMs = Date.now(),
}: MergeRemoteAppDataParams): { merged: AppData; needsPushBack: boolean } {
  const upsertedMap = pendingUpsertedSubjects ?? new Map<string, Subject>();
  const deletedSubjectSet = pendingDeletedSubjectIds ?? new Set<string>();
  const addedYearSet = pendingAddedAcademicYears ?? new Set<string>();
  const deletedYearSet = pendingDeletedAcademicYears ?? new Set<string>();

  const reconciledSubjects = mergeSubjectsWithLocal({
    remoteSubjects: remoteData.subjects ?? [],
    localSubjects: localData.subjects ?? [],
    pendingUpserted: upsertedMap,
    pendingDeletedIds: deletedSubjectSet,
    hasPendingLocalChanges,
    remoteDocUpdatedAt,
    nowMs,
  });

  // Merge academicYears without clobbering locally added years
  const remoteRawYears = remoteData.academicYears ?? [];
  const remoteYearSet = new Set(remoteRawYears);

  let hadStaleDeletedYear = false;
  for (const delYear of Array.from(deletedYearSet)) {
    if (remoteYearSet.has(delYear)) {
      hadStaleDeletedYear = true;
    } else {
      deletedYearSet.delete(delYear);
    }
  }

  for (const addedYear of Array.from(addedYearSet)) {
    if (remoteYearSet.has(addedYear)) {
      addedYearSet.delete(addedYear);
    }
  }

  const RECENT_LOCAL_GRACE_MS = 120_000;
  const isLocalYearNewerThanRemoteDoc =
    typeof localAcademicYearsUpdatedAt === 'number' &&
    localAcademicYearsUpdatedAt > 0 &&
    (typeof remoteDocUpdatedAt !== 'number' ||
      localAcademicYearsUpdatedAt >= remoteDocUpdatedAt - 5000);
  const isLocalYearRecentlyModified =
    typeof localAcademicYearsUpdatedAt === 'number' &&
    localAcademicYearsUpdatedAt > 0 &&
    nowMs - localAcademicYearsUpdatedAt >= -5000 &&
    nowMs - localAcademicYearsUpdatedAt <= RECENT_LOCAL_GRACE_MS;

  const shouldPreserveLocalYears =
    hasPendingLocalChanges ||
    isLocalYearNewerThanRemoteDoc ||
    isLocalYearRecentlyModified;

  const baseRemoteYears = remoteRawYears.filter((y) => !deletedYearSet.has(y));
  const extraLocalYears: string[] = [];

  for (const y of addedYearSet) {
    if (!deletedYearSet.has(y)) extraLocalYears.push(y);
  }
  if (shouldPreserveLocalYears) {
    for (const y of localData.academicYears ?? []) {
      if (!deletedYearSet.has(y)) extraLocalYears.push(y);
    }
  }

  const mergedAcademicYears = mergeAcademicYears(
    [...baseRemoteYears, ...extraLocalYears],
    remoteData.courses,
    remoteData.sessions
  );

  const hasAddedLocalYearNotOnRemote = mergedAcademicYears.some(
    (y) => !remoteYearSet.has(y)
  );

  // Preserve local schools added prior to sync if not yet on remote
  const mergedSchools = [...(remoteData.schools ?? [])];
  let schoolsChanged = false;
  if (hasPendingLocalChanges) {
    const remoteSchoolIds = new Set(mergedSchools.map((s) => s.id));
    for (const localSchool of localData.schools ?? []) {
      if (!remoteSchoolIds.has(localSchool.id)) {
        mergedSchools.push(localSchool);
        schoolsChanged = true;
      }
    }
  }

  const needsPushBack =
    reconciledSubjects.needsPushBack ||
    hadStaleDeletedYear ||
    hasAddedLocalYearNotOnRemote ||
    schoolsChanged;

  return {
    merged: {
      ...remoteData,
      schools: mergedSchools,
      subjects: reconciledSubjects.subjects,
      academicYears: mergedAcademicYears,
    },
    needsPushBack,
  };
}
