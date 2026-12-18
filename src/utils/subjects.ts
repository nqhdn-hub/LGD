import type { Course, Subject } from '../types/schedule';

export const DEFAULT_SUBJECT_PERIODS = 45;

export function formatSubjectName(raw: string | undefined): string {
  return (raw ?? '').trim().replace(/\s+/g, ' ');
}

export function normalizeSubjectKey(raw: string | undefined): string {
  return formatSubjectName(raw).toLowerCase();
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
