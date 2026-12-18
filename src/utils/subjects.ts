import type { AppData, Course, Subject } from '../types/schedule';

export const DEFAULT_SUBJECT_PERIODS = 45;

export function formatSubjectName(raw: string | undefined): string {
  return (raw ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
}

export function normalizeSubjectKey(raw: string | undefined): string {
  return formatSubjectName(raw).toLocaleLowerCase('vi');
}

export function formatSubjectCode(raw: string | undefined): string {
  return (raw ?? '').trim().toLocaleUpperCase('vi').replace(/\s+/g, '');
}

export function suggestSubjectCode(rawName: string | undefined): string {
  const cleanName = formatSubjectName(rawName);
  if (!cleanName) return '';
  const ascii = cleanName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toUpperCase();
  const tokens = ascii.match(/[A-Z0-9]+/g) ?? [];
  if (tokens.length === 0) return '';
  if (tokens.length === 1) {
    return tokens[0].slice(0, 6);
  }
  return tokens
    .map((token) => (/^\d+$/.test(token) ? token : token[0]))
    .join('')
    .slice(0, 10);
}

export function formatClassName(raw: string | undefined): string {
  return (raw ?? '').trim().replace(/\s+/g, ' ').toLocaleUpperCase('vi');
}

export function composeClassCode(
  rawClassName: string | undefined,
  rawSubjectCode: string | undefined
): string {
  const cleanClassName = formatClassName(rawClassName);
  const cleanSubjectCode = formatSubjectCode(rawSubjectCode);
  if (!cleanClassName) return '';
  if (!cleanSubjectCode) return cleanClassName;
  if (cleanClassName.endsWith(`-${cleanSubjectCode}`)) {
    return cleanClassName;
  }
  return `${cleanClassName}-${cleanSubjectCode}`;
}

export function extractClassNameFromCourse(
  course: Pick<Course, 'className' | 'classCode'>,
  subject?: Pick<Subject, 'code'> | null
): string {
  const explicit = formatClassName(course.className);
  if (explicit) return explicit;
  const rawCode = formatClassName(course.classCode);
  const subjCode = formatSubjectCode(subject?.code);
  if (subjCode && rawCode.endsWith(`-${subjCode}`) && rawCode.length > subjCode.length + 1) {
    return rawCode.slice(0, -(subjCode.length + 1)).trim();
  }
  return rawCode;
}

export function resolveBaseClassNameForSubjectUpdate(
  course: Pick<Course, 'className' | 'classCode'>,
  oldSubjectCode?: string
): string {
  const explicit = formatClassName(course.className);
  if (explicit) return explicit;
  const rawCode = formatClassName(course.classCode);
  if (!rawCode) return '';
  const cleanOldCode = formatSubjectCode(oldSubjectCode);
  if (cleanOldCode && rawCode.endsWith(`-${cleanOldCode}`) && rawCode.length > cleanOldCode.length + 1) {
    return rawCode.slice(0, -(cleanOldCode.length + 1)).trim();
  }
  const lastDashIdx = rawCode.lastIndexOf('-');
  if (lastDashIdx > 0 && lastDashIdx < rawCode.length - 1) {
    return rawCode.slice(0, lastDashIdx).trim();
  }
  return rawCode;
}

export function doesCourseMatchSubjectForSync(
  course: Pick<Course, 'subjectId' | 'name' | 'classCode'>,
  params: {
    subjectId: string;
    oldSubjectName?: string;
    newSubjectName: string;
    oldSubjectCode?: string;
  }
): boolean {
  if (course.subjectId === params.subjectId) return true;

  const courseNameKey = normalizeSubjectKey(course.name);
  const oldNameKey = normalizeSubjectKey(params.oldSubjectName);
  const newNameKey = normalizeSubjectKey(params.newSubjectName);
  if (
    courseNameKey &&
    ((oldNameKey && courseNameKey === oldNameKey) ||
      (newNameKey && courseNameKey === newNameKey))
  ) {
    return true;
  }

  const cleanOldCode = formatSubjectCode(params.oldSubjectCode);
  if (cleanOldCode) {
    const upperClassCode = formatClassName(course.classCode);
    if (upperClassCode.endsWith(`-${cleanOldCode}`)) {
      return true;
    }
  }

  return false;
}

export function findCoursesLinkedToSubject(
  subject: Pick<Subject, 'id' | 'name' | 'code'>,
  courses: Course[]
): Course[] {
  const cleanCode = formatSubjectCode(subject.code);
  return (courses ?? []).filter((c) => {
    const maybeSubjectCode = (c as Course & { subjectCode?: string }).subjectCode;
    if (cleanCode && maybeSubjectCode && formatSubjectCode(maybeSubjectCode) === cleanCode) {
      return true;
    }
    return doesCourseMatchSubjectForSync(c, {
      subjectId: subject.id,
      newSubjectName: subject.name,
      oldSubjectCode: subject.code,
    });
  });
}

export interface SubjectDeleteValidationResult {
  canDelete: boolean;
  subject?: Subject;
  linkedCourses: Course[];
  errorMessage?: string;
}

export function validateDeleteSubject(
  subjects: Subject[],
  courses: Course[],
  subjectId: string
): SubjectDeleteValidationResult {
  const subject = (subjects ?? []).find((s) => s.id === subjectId);
  if (!subject) {
    return {
      canDelete: false,
      linkedCourses: [],
      errorMessage: 'Không tìm thấy môn học cần xóa.',
    };
  }
  const linkedCourses = findCoursesLinkedToSubject(subject, courses ?? []);
  if (linkedCourses.length > 0) {
    return {
      canDelete: false,
      subject,
      linkedCourses,
      errorMessage: `Không thể xóa môn ${subject.name} vì đang có ${linkedCourses.length} lớp học trực thuộc. Vui lòng xóa hoặc chuyển các lớp này trước.`,
    };
  }
  return {
    canDelete: true,
    subject,
    linkedCourses: [],
  };
}

export function syncSubjectUpdateAcrossCoursesAndSessions(
  prev: Pick<AppData, 'subjects' | 'courses' | 'sessions'>,
  cleanSubject: Subject,
  fallbackOldCode?: string,
  fallbackOldName?: string
): {
  subjects: Subject[];
  courses: Course[];
  sessions: AppData['sessions'];
  syncedClassCount: number;
} {
  const prevSubjects = prev.subjects ?? [];
  const prevSubjInState = prevSubjects.find((s) => s.id === cleanSubject.id);
  const effectiveOldCode = formatSubjectCode(prevSubjInState?.code ?? fallbackOldCode);
  const effectiveOldName = prevSubjInState?.name ?? fallbackOldName;
  const cleanCode = formatSubjectCode(cleanSubject.code ?? '');
  const isCodeUpdated = effectiveOldCode !== cleanCode;

  const nextSubjects = prevSubjects.map((s) =>
    s.id === cleanSubject.id ? cleanSubject : s
  );

  let syncedCount = 0;
  const updatedCourseMetaMap = new Map<string, { courseName: string; classCode: string }>();
  const nextCourses = prev.courses.map((c) => {
    const matched = doesCourseMatchSubjectForSync(c, {
      subjectId: cleanSubject.id,
      oldSubjectName: effectiveOldName,
      newSubjectName: cleanSubject.name,
      oldSubjectCode: effectiveOldCode,
    });
    if (!matched) return c;

    let nextClassName = c.className;
    let nextClassCode = c.classCode;
    if (isCodeUpdated) {
      const baseName = resolveBaseClassNameForSubjectUpdate(c, effectiveOldCode);
      const composed = composeClassCode(baseName, cleanCode);
      if (baseName) nextClassName = baseName;
      if (composed) nextClassCode = composed;
      if (nextClassCode) syncedCount += 1;
    }
    updatedCourseMetaMap.set(c.id, {
      courseName: cleanSubject.name,
      classCode: nextClassCode,
    });
    if (
      c.subjectId === cleanSubject.id &&
      c.name === cleanSubject.name &&
      c.className === nextClassName &&
      c.classCode === nextClassCode &&
      (!('subjectCode' in c) ||
        formatSubjectCode((c as Course & { subjectCode?: string }).subjectCode) === cleanCode)
    ) {
      return c;
    }
    const updatedCourse: Course & { subjectCode?: string } = {
      ...c,
      subjectId: cleanSubject.id,
      name: cleanSubject.name,
      ...(nextClassName ? { className: nextClassName } : {}),
      classCode: nextClassCode,
    };
    if ('subjectCode' in c) {
      if (cleanCode) {
        updatedCourse.subjectCode = cleanCode;
      } else {
        delete updatedCourse.subjectCode;
      }
    }
    return updatedCourse;
  });

  const nextSessions =
    updatedCourseMetaMap.size > 0
      ? prev.sessions.map((s) => {
          if (!s.courseId) return s;
          const meta = updatedCourseMetaMap.get(s.courseId);
          if (!meta) return s;
          if (s.courseName === meta.courseName && s.classCode === meta.classCode) {
            return s;
          }
          return {
            ...s,
            courseName: meta.courseName,
            classCode: meta.classCode,
          };
        })
      : prev.sessions;

  return {
    subjects: nextSubjects,
    courses: nextCourses,
    sessions: nextSessions,
    syncedClassCount: syncedCount,
  };
}

export type SubjectUpdateInput = Partial<Subject> & {
  id?: string;
  subjectId?: string;
  oldCode?: string;
  targetCode?: string;
  newCode?: string;
  subjectCode?: string;
  subjectName?: string;
  targetName?: string;
};

export interface ApplySubjectUpdateResult {
  ok: boolean;
  error?: string;
  duplicateName?: string;
  updatedSubject?: Subject;
  oldCode: string;
  codeChanged: boolean;
  syncedClassCount: number;
  nextData: AppData;
}

/**
 * Shared pure core helper for updateSubject (used by App.tsx & tests):
 * 1. Resolves target subject by id/subjectId (priority), then oldCode/targetCode, then subjectName/name.
 * 2. Updates subject code (newCode ?? code ?? subjectCode) trimmed & uppercased.
 * 3. Propagates new code/name across all linked courses & sessions.
 */
export function applySubjectUpdateInAppData(
  prev: AppData,
  input: SubjectUpdateInput
): ApplySubjectUpdateResult {
  const currentSubjects = prev.subjects ?? [];
  const candidateId = (input.subjectId ?? input.id ?? '').trim();
  const candidateOldCode = formatSubjectCode(input.oldCode ?? input.targetCode);
  const candidateLookupName = normalizeSubjectKey(
    input.targetName ?? input.subjectName ?? input.name
  );

  const prevSubject =
    (candidateId ? currentSubjects.find((s) => s.id === candidateId) : undefined) ??
    (candidateOldCode
      ? currentSubjects.find((s) => formatSubjectCode(s.code) === candidateOldCode)
      : undefined) ??
    (candidateLookupName
      ? currentSubjects.find((s) => normalizeSubjectKey(s.name) === candidateLookupName)
      : undefined);

  if (!prevSubject) {
    return {
      ok: false,
      error: 'Không tìm thấy môn học cần cập nhật trong danh mục.',
      oldCode: candidateOldCode,
      codeChanged: false,
      syncedClassCount: 0,
      nextData: prev,
    };
  }

  const cleanName = formatSubjectName(input.name) || prevSubject.name;
  const key = normalizeSubjectKey(cleanName);
  if (!cleanName || !key) {
    return {
      ok: false,
      error: 'Tên môn học không được để trống.',
      oldCode: formatSubjectCode(prevSubject.code),
      codeChanged: false,
      syncedClassCount: 0,
      nextData: prev,
    };
  }

  const duplicate = currentSubjects.find(
    (s) => s.id !== prevSubject.id && normalizeSubjectKey(s.name) === key
  );
  if (duplicate) {
    return {
      ok: false,
      duplicateName: duplicate.name,
      error: `Môn học "${duplicate.name}" đã tồn tại trong danh mục.`,
      oldCode: formatSubjectCode(prevSubject.code),
      codeChanged: false,
      syncedClassCount: 0,
      nextData: prev,
    };
  }

  const hasExplicitNewCodeField =
    input.newCode !== undefined ||
    input.code !== undefined ||
    input.subjectCode !== undefined;
  const rawNextCode = input.newCode ?? input.code ?? input.subjectCode;
  const cleanCode = hasExplicitNewCodeField
    ? formatSubjectCode(rawNextCode)
    : formatSubjectCode(prevSubject.code);

  const oldCode = formatSubjectCode(prevSubject.code);
  const oldName = prevSubject.name;
  const codeChanged = oldCode !== cleanCode;

  const rawPeriods = Number(input.defaultPeriods ?? prevSubject.defaultPeriods);
  if (!Number.isFinite(rawPeriods) || rawPeriods < 1 || rawPeriods > 500) {
    return {
      ok: false,
      error: 'Số tiết môn học phải từ 1 đến 500.',
      oldCode,
      codeChanged: false,
      syncedClassCount: 0,
      nextData: prev,
    };
  }
  const cleanPeriods = Math.round(rawPeriods);

  const cleanSubject: Subject = {
    ...prevSubject,
    ...(input.createdAt ? { createdAt: input.createdAt } : {}),
    id: prevSubject.id,
    name: cleanName,
    ...(cleanCode ? { code: cleanCode } : {}),
    defaultPeriods: cleanPeriods,
    updatedAt: input.updatedAt || new Date().toISOString(),
  };
  if (!cleanCode) {
    delete cleanSubject.code;
  }

  const synced = syncSubjectUpdateAcrossCoursesAndSessions(
    prev,
    cleanSubject,
    oldCode,
    oldName
  );

  return {
    ok: true,
    updatedSubject: cleanSubject,
    oldCode,
    codeChanged,
    syncedClassCount: synced.syncedClassCount,
    nextData: {
      ...prev,
      subjects: synced.subjects,
      courses: synced.courses,
      sessions: synced.sessions,
    },
  };
}

/**
 * Deterministic ID for auto-migrated subjects so repeated normalization/migration
 * on legacy un-migrated data (localStorage, JSON import, Firestore) stays idempotent.
 */
export function makeDeterministicSubjectId(normalizedNameKey: string): string {
  let hash = 2166136261;
  for (let i = 0; i < normalizedNameKey.length; i++) {
    hash ^= normalizedNameKey.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hex = (hash >>> 0).toString(16).padStart(8, '0');
  return `subj_m_${hex}_${normalizedNameKey.length}`;
}

export function migrateAndNormalizeSubjects(
  rawSubjects: unknown,
  rawCourses: Course[],
  options?: { autoCreateMissing?: boolean }
): { subjects: Subject[]; courses: Course[] } {
  const autoCreateMissing = options?.autoCreateMissing ?? !Array.isArray(rawSubjects);
  const subjects: Subject[] = [];
  const subjectById = new Map<string, Subject>();
  const subjectByKey = new Map<string, Subject>();

  if (Array.isArray(rawSubjects)) {
    for (const item of rawSubjects) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const cleanName = formatSubjectName(typeof obj.name === 'string' ? obj.name : '');
      const key = normalizeSubjectKey(cleanName);
      if (!cleanName || !key) continue;
      const rawId = typeof obj.id === 'string' ? obj.id.trim() : '';
      const id = rawId || makeDeterministicSubjectId(key);
      if (subjectById.has(id) || subjectByKey.has(key)) continue;

      const cleanCode = formatSubjectCode(typeof obj.code === 'string' ? obj.code : '');
      const rawPeriods =
        typeof obj.defaultPeriods === 'number' &&
        Number.isFinite(obj.defaultPeriods) &&
        obj.defaultPeriods > 0
          ? Math.round(obj.defaultPeriods)
          : undefined;
      const inferredCoursePeriods =
        rawPeriods ??
        rawCourses.find(
          (c) =>
            (c.subjectId === id || normalizeSubjectKey(c.name) === key) &&
            typeof c.totalPeriods === 'number' &&
            Number.isFinite(c.totalPeriods) &&
            c.totalPeriods > 0
        )?.totalPeriods;
      const defaultPeriods =
        rawPeriods ??
        (inferredCoursePeriods ? Math.round(inferredCoursePeriods) : DEFAULT_SUBJECT_PERIODS);

      const subj: Subject = {
        id,
        name: cleanName,
        ...(cleanCode ? { code: cleanCode } : {}),
        defaultPeriods,
        ...(typeof obj.createdAt === 'string' && obj.createdAt ? { createdAt: obj.createdAt } : {}),
        ...(typeof obj.updatedAt === 'string' && obj.updatedAt ? { updatedAt: obj.updatedAt } : {}),
      };
      subjects.push(subj);
      subjectById.set(subj.id, subj);
      subjectByKey.set(key, subj);
    }
  }

  const courses: Course[] = rawCourses.map((course) => {
    const cleanCourseName = formatSubjectName(course.name);

    // 1. Existing valid subjectId link
    if (course.subjectId && subjectById.has(course.subjectId)) {
      const linked = subjectById.get(course.subjectId)!;
      return {
        ...course,
        subjectId: linked.id,
        name: linked.name || cleanCourseName,
      };
    }

    // 2. Match existing subject by normalized course name, or auto-create during migration
    const nameKey = normalizeSubjectKey(cleanCourseName);
    if (!nameKey) {
      if (!course.subjectId) return course;
      const next = { ...course };
      delete next.subjectId;
      return next;
    }

    let matched = subjectByKey.get(nameKey);
    if (!matched && autoCreateMissing) {
      const defaultPeriods =
        typeof course.totalPeriods === 'number' &&
        Number.isFinite(course.totalPeriods) &&
        course.totalPeriods > 0
          ? Math.round(course.totalPeriods)
          : DEFAULT_SUBJECT_PERIODS;

      matched = {
        id: makeDeterministicSubjectId(nameKey),
        name: cleanCourseName,
        defaultPeriods,
        ...(course.createdAt ? { createdAt: course.createdAt } : {}),
      };
      subjects.push(matched);
      subjectById.set(matched.id, matched);
      subjectByKey.set(nameKey, matched);
    }

    if (!matched) {
      if (!course.subjectId) return course;
      const next = { ...course };
      delete next.subjectId;
      return next;
    }

    return {
      ...course,
      subjectId: matched.id,
      name: matched.name,
    };
  });

  return { subjects, courses };
}

function getSubjectTimestampMs(subj: Pick<Subject, 'createdAt' | 'updatedAt'>): number {
  const updatedMs = subj.updatedAt ? Date.parse(subj.updatedAt) : NaN;
  if (Number.isFinite(updatedMs)) return updatedMs;
  const createdMs = subj.createdAt ? Date.parse(subj.createdAt) : NaN;
  return Number.isFinite(createdMs) ? createdMs : 0;
}

function areSubjectsEquivalent(a: Subject, b: Subject): boolean {
  return (
    a.id === b.id &&
    formatSubjectName(a.name) === formatSubjectName(b.name) &&
    formatSubjectCode(a.code) === formatSubjectCode(b.code) &&
    a.defaultPeriods === b.defaultPeriods
  );
}

export interface MergeSubjectsWithLocalParams {
  remoteSubjects: Subject[];
  localSubjects: Subject[];
  pendingUpserted: Map<string, Subject>;
  pendingDeletedIds: Set<string>;
  hasPendingLocalChanges?: boolean;
  remoteDocUpdatedAt?: number;
  nowMs?: number;
}

/**
 * Merges incoming remote subjects with local subjects by ID (never blindly replacing the array):
 * - Preserves pending local additions/edits until confirmed on the server.
 * - Preserves local subjects missing on server when local has unsynced edits or newer createdAt/updatedAt.
 * - Keeps 0-class subjects intact without ever re-deriving subjects from classes.
 */
export function mergeSubjectsWithLocal({
  remoteSubjects,
  localSubjects,
  pendingUpserted,
  pendingDeletedIds,
  hasPendingLocalChanges = false,
  remoteDocUpdatedAt,
  nowMs = Date.now(),
}: MergeSubjectsWithLocalParams): { subjects: Subject[]; needsPushBack: boolean } {
  const remoteIdSet = new Set(remoteSubjects.map((s) => s.id));
  let hadStaleDeleted = false;
  for (const delId of Array.from(pendingDeletedIds)) {
    if (remoteIdSet.has(delId)) {
      hadStaleDeleted = true;
    } else {
      pendingDeletedIds.delete(delId);
    }
  }

  const baseRemote = remoteSubjects.filter((s) => !pendingDeletedIds.has(s.id));
  const remoteById = new Map(baseRemote.map((s) => [s.id, s]));
  const merged = [...baseRemote];
  let needsPushBack = hadStaleDeleted;

  const upsertIntoMerged = (candidate: Subject, preferCandidate: boolean) => {
    const idxById = merged.findIndex((s) => s.id === candidate.id);
    if (idxById >= 0) {
      if (preferCandidate) {
        merged[idxById] = candidate;
      }
      return;
    }
    const normKey = normalizeSubjectKey(candidate.name);
    const idxByName = normKey
      ? merged.findIndex((s) => normalizeSubjectKey(s.name) === normKey)
      : -1;
    if (idxByName >= 0) {
      if (preferCandidate) {
        merged[idxByName] = candidate;
      }
      return;
    }
    merged.push(candidate);
  };

  // 1. Apply explicit pending upserts first and only clear entries once confirmed on server
  for (const [subjId, pendingSubj] of Array.from(pendingUpserted.entries())) {
    const remoteMatch = remoteById.get(subjId);
    const isConfirmed =
      Boolean(remoteMatch) &&
      areSubjectsEquivalent(remoteMatch!, pendingSubj) &&
      getSubjectTimestampMs(remoteMatch!) >= getSubjectTimestampMs(pendingSubj);

    if (isConfirmed) {
      pendingUpserted.delete(subjId);
      continue;
    }

    needsPushBack = true;
    upsertIntoMerged(pendingSubj, true);
  }

  // 2. Protect any local subjects that have newer createdAt/updatedAt or haven't reached server yet
  const RECENT_LOCAL_GRACE_MS = 120_000;
  for (const localSubj of localSubjects) {
    if (pendingDeletedIds.has(localSubj.id)) continue;
    if (pendingUpserted.has(localSubj.id)) continue;

    const localTs = getSubjectTimestampMs(localSubj);
    const remoteMatch = remoteById.get(localSubj.id);

    if (remoteMatch) {
      const remoteTs = getSubjectTimestampMs(remoteMatch);
      if (
        (localTs > remoteTs || (hasPendingLocalChanges && localTs >= remoteTs)) &&
        !areSubjectsEquivalent(localSubj, remoteMatch)
      ) {
        needsPushBack = true;
        upsertIntoMerged(localSubj, true);
      }
      continue;
    }

    // Local subject is not yet present on the server by ID
    const normKey = normalizeSubjectKey(localSubj.name);
    const sameNameRemote = normKey
      ? merged.find((s) => normalizeSubjectKey(s.name) === normKey)
      : undefined;

    const isLocalNewerThanRemoteDoc =
      localTs > 0 &&
      (typeof remoteDocUpdatedAt !== 'number' || localTs >= remoteDocUpdatedAt - 5000);
    const isRecentlyCreatedLocally =
      localTs > 0 && nowMs - localTs >= -5000 && nowMs - localTs <= RECENT_LOCAL_GRACE_MS;

    if (hasPendingLocalChanges || isLocalNewerThanRemoteDoc || isRecentlyCreatedLocally) {
      if (sameNameRemote) {
        const remoteNameTs = getSubjectTimestampMs(sameNameRemote);
        if (localTs > remoteNameTs && !areSubjectsEquivalent(localSubj, sameNameRemote)) {
          needsPushBack = true;
          upsertIntoMerged(localSubj, true);
        }
      } else {
        needsPushBack = true;
        upsertIntoMerged(localSubj, true);
      }
    }
  }

  return { subjects: merged, needsPushBack };
}
