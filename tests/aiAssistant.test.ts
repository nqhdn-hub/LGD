import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { AppData, Course, School, Subject, TeachingSession } from '../src/types/schedule';
import {
  getCurrentSemester,
  parseAcademicYearInput,
  validateDeleteAcademicYear,
} from '../src/utils/academic';
import {
  buildMonthTaughtStatsReply,
  buildScheduleDateNavigationReply,
  buildSchoolTaughtStatsReply,
  computeAddClassPreview,
  computeAddSessionPreview,
  computeAddSubjectDraft,
  computeDeleteSessionPreview,
  computeMarkSessionStatusPreview,
  computeRescheduleSessionPreview,
  computeUpdateClassPreview,
  computeUpdateSubjectDraft,
  findMissingDeleteActionMessage,
  findSessionsByDateAndShift,
  normalizeShiftFilter,
  resolveTargetSchool,
  resolveTargetSubject,
} from '../src/utils/aiHelpers';
import {
  clearFirebaseConfigOverride,
  FIREBASE_CONFIG_OVERRIDE_KEY,
  getFirebaseConfig,
  parseFirebaseConfigSnippet,
  reinitializeFirebase,
  saveFirebaseConfigOverride,
} from '../src/firebase';
import {
  buildCloudSchedulePayload,
  mergeRemoteAppData,
} from '../src/utils/cloudSyncHelpers';
import {
  getWeekStartMonday,
  normalizePartialDateToFutureISO,
  parseTargetWeekday,
  resolveWeekdayInNextWeek,
  resolveWeekdayInSameWeek,
} from '../src/utils/date';
import {
  generateSessions,
  markSessionOffWithReschedule,
  restoreOffSession,
} from '../src/utils/scheduleEngine';
import {
  buildGeminiCommandSystemInstruction,
  describeSingleActionPreview,
  detectAutoOffRescheduleCommand,
  detectSessionStatusCommand,
  detectUpdateSubjectCodeCommand,
  extractNextWeekDestinationWeekday,
  extractWeekdaysFromCommand,
  GEMINI_FALLBACK_MODELS,
  GEMINI_RETRY_DELAYS_MS,
  hasExplicitNoMakeupClause,
  normalizeParsedActions,
  parseCommandWithGeminiRest,
  resolveSourceClauseInfo,
  splitRescheduleClauses,
} from '../src/utils/geminiCommand';
import {
  clearSessionCourseFilters,
  loadAppData,
  loadPersistedUIState,
  loadSessionCourseFilters,
  normalizeAppData,
  saveAppDataAuto,
  savePersistedUIState,
  saveSessionCourseFilters,
} from '../src/utils/storage';
import { normalizeSearchText } from '../src/utils/string';
import {
  applySubjectUpdateInAppData,
  mergeSubjectsWithLocal,
  syncSubjectUpdateAcrossCoursesAndSessions,
  validateDeleteSubject,
} from '../src/utils/subjects';
import {
  clampFloatingPosition,
  getDefaultFloatingPosition,
  getFloatingPanelSize,
  loadSavedFloatingPosition,
  loadSavedFloatingPrefs,
  saveFloatingPosition,
  saveFloatingPrefs,
} from '../src/utils/floatingWindow';

const TODAY_ISO = '2026-12-17';
const TOMORROW_ISO = '2026-12-18';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

const SAMPLE_SCHOOLS: School[] = [
  { id: 'sch_cd_dn', name: 'Cao đẳng Đà Nẵng', color: '#2563EB' },
  { id: 'sch_bk', name: 'ĐH Bách Khoa', color: '#10B981' },
];

const SAMPLE_SUBJECTS: Subject[] = [
  { id: 'sub_ltw', name: 'Lập trình web', code: 'LTW', defaultPeriods: 60 },
  { id: 'sub_tk', name: 'Thiết kế Illustrator', defaultPeriods: 45 },
  { id: 'sub_csdl', name: 'Cơ sở dữ liệu', code: 'CSDL', defaultPeriods: 45 },
];

const SAMPLE_COURSES: Course[] = [
  {
    id: 'crs_25dh7b',
    subjectId: 'sub_ltw',
    schoolId: 'sch_cd_dn',
    scheduleType: 'fixed',
    name: 'Lập trình web',
    className: '25ĐH7B',
    classCode: '25ĐH7B-LTW',
    academicYear: '2026-2027',
    semester: 'hk1',
    startDate: '2026-09-07',
    totalPeriods: 60,
    weeklySlots: [
      {
        id: 'slot_1',
        dayOfWeek: 1,
        room: 'A201',
        shift: 'morning',
        startPeriod: 1,
        endPeriod: 3,
        startTime: '07:00',
        endTime: '09:25',
        periodCount: 3,
      },
    ],
    createdAt: '2026-09-01T00:00:00.000Z',
  },
  {
    id: 'crs_csdl',
    subjectId: 'sub_csdl',
    schoolId: 'sch_bk',
    scheduleType: 'visiting',
    name: 'Cơ sở dữ liệu',
    className: '24CT1',
    classCode: '24CT1-CSDL',
    academicYear: '2026-2027',
    semester: 'hk1',
    startDate: '2026-09-08',
    totalPeriods: 45,
    weeklySlots: [
      {
        id: 'slot_2',
        dayOfWeek: 2,
        room: 'C105',
        shift: 'afternoon',
        startPeriod: 6,
        endPeriod: 8,
        startTime: '12:45',
        endTime: '15:10',
        periodCount: 3,
      },
    ],
    createdAt: '2026-09-01T00:00:00.000Z',
  },
];

// ============================================================================
// NHÓM 1 — TRƯỜNG DẠY (SCHOOL)
// ============================================================================

test('Case 1: "thêm trường Cao đẳng Đà Nẵng" -> add_school không đòi thêm môn/lớp, thẻ xác nhận đúng tên', () => {
  const { systemInstruction } = buildGeminiCommandSystemInstruction({
    today: TODAY_ISO,
    schools: [],
    subjects: [],
    courses: [],
  });
  assert.match(systemInstruction, /Không yêu cầu môn học\/lớp học khi thêm\/sửa\/xóa trường/i);

  const actions = normalizeParsedActions(
    {
      actions: [{ intent: 'add_school', school: { name: 'Cao đẳng Đà Nẵng' } }],
    },
    TODAY_ISO
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'add_school');
  assert.equal(actions[0].args.name, 'Cao đẳng Đà Nẵng');
  assert.equal(describeSingleActionPreview(actions[0]), 'Thêm trường "Cao đẳng Đà Nẵng"');
});

test('Case 2: "đổi tên trường Cao đẳng Đà Nẵng thành CĐ Đà Nẵng" -> update_school khớp đúng targetId trường cũ', () => {
  const { systemInstruction } = buildGeminiCommandSystemInstruction({
    today: TODAY_ISO,
    schools: SAMPLE_SCHOOLS.map((s) => ({ id: s.id, name: s.name })),
  });
  assert.match(systemInstruction, /\[id:sch_cd_dn\] Cao đẳng Đà Nẵng/);

  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'update_school',
          school: {
            targetId: 'sch_cd_dn',
            targetName: 'Cao đẳng Đà Nẵng',
            name: 'CĐ Đà Nẵng',
          },
        },
      ],
    },
    TODAY_ISO
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'update_school');
  assert.equal(actions[0].args.targetId, 'sch_cd_dn');
  assert.equal(actions[0].args.name, 'CĐ Đà Nẵng');

  const resolvedById = resolveTargetSchool(
    SAMPLE_SCHOOLS,
    actions[0].args.targetId,
    actions[0].args.targetName
  );
  const resolvedByName = resolveTargetSchool(
    SAMPLE_SCHOOLS,
    undefined,
    'Cao đẳng Đà Nẵng'
  );
  assert.equal(resolvedById?.id, 'sch_cd_dn');
  assert.equal(resolvedByName?.id, 'sch_cd_dn');
});

test('Case 3: "xóa trường CĐ Đà Nẵng" -> delete_school, khớp target & thẻ xác nhận cảnh báo đỏ', () => {
  const renamedSchools: School[] = [
    { id: 'sch_cd_dn', name: 'CĐ Đà Nẵng', color: '#2563EB' },
  ];
  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'delete_school',
          school: { targetId: 'sch_cd_dn', targetName: 'CĐ Đà Nẵng' },
        },
      ],
    },
    TODAY_ISO
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'delete_school');
  const target = resolveTargetSchool(
    renamedSchools,
    actions[0].args.targetId,
    actions[0].args.targetName
  );
  assert.equal(target?.id, 'sch_cd_dn');

  const uiSource = readRepoFile('src/components/AiAssistantSheet.tsx');
  assert.match(uiSource, /pendingAction\?\.type === 'delete_school'[\s\S]*border-rose-300[\s\S]*Cảnh báo · Xóa trường dạy/);
});

// ============================================================================
// NHÓM 2 — MÔN HỌC (SUBJECT) & BẢO TOÀN DỮ LIỆU
// ============================================================================

test('Case 4: "thêm môn Lập trình web, mã LTW, 60 tiết" -> add_subject đủ name, code, totalPeriods', () => {
  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'add_subject',
          subject: { name: 'Lập trình web', code: 'ltw', totalPeriods: 60 },
        },
      ],
    },
    TODAY_ISO
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'add_subject');
  assert.equal(actions[0].args.name, 'Lập trình web');
  assert.equal(actions[0].args.code, 'LTW');
  assert.equal(actions[0].args.totalPeriods, 60);

  const draft = computeAddSubjectDraft(actions[0].args);
  assert.deepEqual(draft, {
    name: 'Lập trình web',
    code: 'LTW',
    periods: '60',
  });
});

test('Case 5: "thêm mã môn TKMH cho môn thiết kế illustrator" -> update_subject điền sẵn TKMH trên thẻ xác nhận', () => {
  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'update_subject',
          subject: {
            targetId: 'sub_tk',
            targetName: 'thiết kế illustrator',
            code: 'tkmh',
          },
        },
      ],
    },
    TODAY_ISO
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'update_subject');
  assert.equal(actions[0].args.code, 'TKMH');

  const draft = computeUpdateSubjectDraft(actions[0].args, SAMPLE_SUBJECTS);
  assert.equal(draft.target?.id, 'sub_tk');
  assert.equal(draft.code, 'TKMH');
  assert.equal(draft.name, 'Thiết kế Illustrator');
  assert.equal(draft.periods, '45');
});

test('Case 6: "sửa môn Lập trình web thành 75 tiết" -> update_subject giữ nguyên code & name, cập nhật totalPeriods: 75', () => {
  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'update_subject',
          subject: {
            targetId: 'sub_ltw',
            targetName: 'Lập trình web',
            name: '',
            code: '',
            totalPeriods: 75,
          },
        },
      ],
    },
    TODAY_ISO
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'update_subject');
  assert.equal(actions[0].args.totalPeriods, 75);

  const draft = computeUpdateSubjectDraft(actions[0].args, SAMPLE_SUBJECTS);
  assert.equal(draft.target?.id, 'sub_ltw');
  assert.equal(draft.name, 'Lập trình web');
  assert.equal(draft.code, 'LTW');
  assert.equal(draft.periods, '75');
});

test('Case 7: Môn mới 0 lớp không mất sau 1.5s và qua serialize/deserialize localStorage', async () => {
  const origLocalStorage = (globalThis as { localStorage?: Storage }).localStorage;
  const memStorage = createMemoryStorage();
  Object.defineProperty(globalThis, 'localStorage', {
    value: memStorage,
    configurable: true,
    writable: true,
  });

  try {
    const zeroClassSubject: Subject = {
      id: 'sub_zero_class',
      name: 'Trí tuệ nhân tạo',
      code: 'TTNT',
      defaultPeriods: 45,
      createdAt: new Date().toISOString(),
    };

    const appData: AppData = {
      version: 1,
      schools: SAMPLE_SCHOOLS,
      subjects: [...SAMPLE_SUBJECTS, zeroClassSubject],
      courses: SAMPLE_COURSES,
      sessions: [],
      academicYears: ['2026-2027'],
    };

    await saveAppDataAuto(appData, null);

    // Simulate remote onSnapshot arriving after ~1.5s without the new 0-class subject
    await new Promise((r) => setTimeout(r, 1550));
    const pendingUpserted = new Map<string, Subject>([[zeroClassSubject.id, zeroClassSubject]]);
    const merged = mergeSubjectsWithLocal({
      remoteSubjects: SAMPLE_SUBJECTS,
      localSubjects: appData.subjects ?? [],
      pendingUpserted,
      pendingDeletedIds: new Set(),
      hasPendingLocalChanges: true,
      nowMs: Date.now(),
    });
    assert.equal(merged.needsPushBack, true);
    assert.ok(merged.subjects.some((s) => s.id === 'sub_zero_class' && s.code === 'TTNT'));

    // Serialize / deserialize roundtrip from localStorage
    const reloaded = loadAppData();
    const persisted = reloaded.subjects?.find((s) => s.id === 'sub_zero_class');
    assert.ok(persisted, 'Môn học 0 lớp phải còn nguyên sau khi loadAppData()');
    assert.equal(persisted?.name, 'Trí tuệ nhân tạo');
    assert.equal(persisted?.code, 'TTNT');
    assert.equal(persisted?.defaultPeriods, 45);
  } finally {
    if (origLocalStorage === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    } else {
      Object.defineProperty(globalThis, 'localStorage', {
        value: origLocalStorage,
        configurable: true,
        writable: true,
      });
    }
  }
});

test('Case 8: "xóa môn LTW" -> delete_subject khớp theo mã LTW & hiện thẻ cảnh báo đỏ', () => {
  const actions = normalizeParsedActions(
    {
      actions: [{ intent: 'delete_subject', subject: { targetName: 'LTW' } }],
    },
    TODAY_ISO
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'delete_subject');

  const target = resolveTargetSubject(
    SAMPLE_SUBJECTS,
    actions[0].args.targetId,
    actions[0].args.targetName
  );
  assert.equal(target?.id, 'sub_ltw');

  const uiSource = readRepoFile('src/components/AiAssistantSheet.tsx');
  assert.match(uiSource, /pendingAction\?\.type === 'delete_subject'[\s\S]*border-rose-300[\s\S]*Cảnh báo · Xóa môn học/);
});

// ============================================================================
// NHÓM 3 — LỚP HỌC (CLASS) & BUỔI DẠY (SESSION)
// ============================================================================

test('Case 9: "mở lớp 25ĐH7B môn Lập trình web thứ 2 tiết 1-3 phòng A201" -> add_class ghép classCode 25ĐH7B-LTW', () => {
  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'add_class',
          course: {
            className: '25đh7b',
            subjectName: 'Lập trình web',
            dayOfWeek: 1,
            startPeriod: 1,
            endPeriod: 3,
            room: 'A201',
          },
        },
      ],
    },
    TODAY_ISO
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'add_class');

  const preview = computeAddClassPreview(actions[0].args, {
    subjects: SAMPLE_SUBJECTS,
    schools: SAMPLE_SCHOOLS,
    selectedSchoolId: 'sch_cd_dn',
    availableAcademicYears: ['2026-2027'],
    todayISO: TODAY_ISO,
  });

  assert.equal(preview.matchedSubject?.id, 'sub_ltw');
  assert.equal(preview.resolvedClassName, '25ĐH7B');
  assert.equal(preview.composedCode, '25ĐH7B-LTW');
  assert.equal(preview.dayOfWeek, 1);
  assert.equal(preview.periodDetails.shift, 'morning');
  assert.equal(preview.periodDetails.startPeriod, 1);
  assert.equal(preview.periodDetails.endPeriod, 3);
  assert.equal(preview.room, 'A201');
  assert.equal(preview.totalPeriods, 60);
});

test('Case 10: "sửa phòng học lớp 25ĐH7B sang B305" -> update_class giữ nguyên toàn bộ trường khác', () => {
  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'update_class',
          course: { targetClassName: '25ĐH7B', room: 'B305' },
        },
      ],
    },
    TODAY_ISO
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'update_class');

  const preview = computeUpdateClassPreview(actions[0].args, {
    courses: SAMPLE_COURSES,
    subjects: SAMPLE_SUBJECTS,
    schools: SAMPLE_SCHOOLS,
  });
  assert.equal(preview.target?.id, 'crs_25dh7b');
  if (!preview.target) assert.fail('Expected target course');
  assert.equal(preview.nextRoom, 'B305');
  assert.equal(preview.nextClassCode, '25ĐH7B-LTW');
  assert.equal(preview.nextSubjectName, 'Lập trình web');
  assert.equal(preview.nextDayOfWeek, 1);
  assert.equal(preview.nextPeriodDetails.shift, 'morning');
  assert.equal(preview.nextPeriodDetails.startPeriod, 1);
  assert.equal(preview.nextPeriodDetails.endPeriod, 3);
  assert.equal(preview.nextTotalPeriods, 60);
  assert.equal(preview.nextSchool?.id, 'sch_cd_dn');
});

test('Case 11: "thêm buổi dạy bù Lập trình web ngày mai tiết 6-8 phòng B102" -> add_session đúng ngày mai & tiết 6-8', () => {
  const { systemInstruction } = buildGeminiCommandSystemInstruction({
    today: TODAY_ISO,
  });
  assert.match(systemInstruction, new RegExp(`Ngày mai: ${TOMORROW_ISO}`));

  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'add_session',
          session: {
            courseName: 'Lập trình web',
            date: TOMORROW_ISO,
            startPeriod: 6,
            endPeriod: 8,
            room: 'B102',
          },
        },
      ],
    },
    TODAY_ISO
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'add_session');
  assert.equal(actions[0].args.date, TOMORROW_ISO);
  assert.equal(actions[0].args.shift, 'afternoon');

  const preview = computeAddSessionPreview(actions[0].args, {
    schools: SAMPLE_SCHOOLS,
    selectedSchoolId: 'sch_cd_dn',
    availableAcademicYears: ['2026-2027'],
    todayISO: TODAY_ISO,
  });
  assert.equal(preview.date, TOMORROW_ISO);
  assert.equal(preview.periodDetails.shift, 'afternoon');
  assert.equal(preview.periodDetails.startPeriod, 6);
  assert.equal(preview.periodDetails.endPeriod, 8);
  assert.equal(preview.room, 'B102');
});

test('Case 12: "xóa buổi dạy bù ngày mai phòng B102" -> delete_session tìm đúng buổi phòng B102 & hiện thẻ đỏ', () => {
  const sessions: TeachingSession[] = [
    {
      id: 'ses_morning_a201',
      courseId: 'crs_csdl',
      schoolId: 'sch_bk',
      scheduleType: 'visiting',
      courseName: 'Cơ sở dữ liệu',
      classCode: '24CT1-CSDL',
      date: TOMORROW_ISO,
      room: 'A201',
      shift: 'morning',
      startPeriod: 1,
      endPeriod: 3,
      periodCount: 3,
      startTime: '07:00',
      endTime: '09:25',
      status: 'scheduled',
    },
    {
      id: 'ses_makeup_b102',
      courseId: null,
      schoolId: 'sch_cd_dn',
      scheduleType: 'visiting',
      courseName: 'Lập trình web',
      classCode: 'LẬP TRÌNH WEB',
      date: TOMORROW_ISO,
      room: 'B102',
      shift: 'afternoon',
      startPeriod: 6,
      endPeriod: 8,
      periodCount: 3,
      startTime: '12:45',
      endTime: '15:10',
      status: 'scheduled',
      isStandalone: true,
    },
  ];

  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'delete_session',
          session: {
            date: TOMORROW_ISO,
            room: 'B102',
          },
        },
      ],
    },
    TODAY_ISO
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'delete_session');
  assert.equal(actions[0].args.room, 'B102');

  const preview = computeDeleteSessionPreview(actions[0].args, sessions, TODAY_ISO);
  assert.equal(preview.target?.id, 'ses_makeup_b102');

  const uiSource = readRepoFile('src/components/AiAssistantSheet.tsx');
  assert.match(uiSource, /pendingAction\?\.type === 'delete_session'[\s\S]*border-rose-300[\s\S]*Cảnh báo · Xóa buổi dạy/);
});

// ============================================================================
// NHÓM 4 — NĂM HỌC (SCHOOL YEAR)
// ============================================================================

test('Case 13: "tạo năm học 2029 2030" -> add_school_year 2029-2030, không hiểu nhầm sang Tab 3', () => {
  const { systemInstruction } = buildGeminiCommandSystemInstruction({
    today: TODAY_ISO,
  });
  assert.match(systemInstruction, /tạo năm học 2029 2030[\s\S]*add_school_year[\s\S]*TUYỆT ĐỐI KHÔNG trả về `navigate_tab`/i);

  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'add_school_year',
          schoolYear: { year: '2029 2030' },
        },
      ],
    },
    TODAY_ISO
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'add_school_year');
  assert.equal(actions[0].args.year, '2029-2030');
});

test('Case 14: "thêm năm học 2030/2031" -> chuẩn hóa thành 2030-2031', () => {
  assert.equal(parseAcademicYearInput('2030/2031'), '2030-2031');

  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'add_school_year',
          schoolYear: { year: '2030/2031' },
        },
      ],
    },
    TODAY_ISO
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'add_school_year');
  assert.equal(actions[0].args.year, '2030-2031');
});

// ============================================================================
// NHÓM 5 — ĐIỀU HƯỚNG, TÌM KIẾM & NGÀY CỤ THỂ (NAVIGATE)
// ============================================================================

test('Case 15: "tìm những môn học có tên lập trình" -> navigate Tab 2 + lọc không dấu/hoa thường', () => {
  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'navigate_tab',
          navigation: { tab: 'courses', searchQuery: 'lập trình' },
        },
      ],
    },
    TODAY_ISO
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'navigate_tab');
  assert.equal(actions[0].args.tab, 'courses');
  assert.equal(actions[0].args.searchQuery, 'lập trình');

  const qNorm = normalizeSearchText(actions[0].args.searchQuery);
  const matched = SAMPLE_COURSES.filter((c) =>
    normalizeSearchText(c.name).includes(qNorm)
  );
  assert.deepEqual(
    matched.map((c) => c.id),
    ['crs_25dh7b']
  );
});

test('Case 16: "bỏ lọc môn học" -> reset searchQuery về chuỗi rỗng ""', () => {
  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'navigate_tab',
          navigation: { tab: 'courses', searchQuery: '' },
        },
      ],
    },
    TODAY_ISO
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'navigate_tab');
  assert.equal(actions[0].args.tab, 'courses');
  assert.equal(actions[0].args.searchQuery, '');
});

test('Case 17: "mở lịch dạy ngày 25/12/2026" -> navigate Tab 1 + tuần 2026-12-21 + tóm tắt chat đúng', () => {
  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'navigate_tab',
          navigation: { tab: 'schedule', targetDate: '25/12/2026' },
        },
      ],
    },
    TODAY_ISO
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'navigate_tab');
  assert.equal(actions[0].args.tab, 'schedule');
  assert.equal(actions[0].args.targetDate, '2026-12-25');
  assert.equal(getWeekStartMonday('2026-12-25'), '2026-12-21');

  const emptyReply = buildScheduleDateNavigationReply('2026-12-25', [], SAMPLE_COURSES);
  assert.match(emptyReply, /Ngày 25\/12\/2026 hiện chưa có lịch dạy nào/);

  const populatedSession: TeachingSession = {
    id: 'ses_xmas',
    courseId: 'crs_25dh7b',
    schoolId: 'sch_cd_dn',
    scheduleType: 'fixed',
    courseName: 'Lập trình web',
    classCode: '25ĐH7B-LTW',
    date: '2026-12-25',
    room: 'A201',
    shift: 'morning',
    startPeriod: 1,
    endPeriod: 3,
    periodCount: 3,
    startTime: '07:00',
    endTime: '09:25',
    status: 'scheduled',
  };
  const populatedReply = buildScheduleDateNavigationReply(
    '2026-12-25',
    [populatedSession],
    SAMPLE_COURSES
  );
  assert.match(populatedReply, /Lịch dạy ngày 25\/12\/2026 \(1 buổi\):/);
  assert.match(populatedReply, /Lập trình web \(25ĐH7B-LTW\) — Tiết 1–3 \(07:00–09:25\) · Phòng A201/);
});

test('Case 18: "chuyển sang tab thống kê, thống kê theo năm học 2029-2030" -> Tab 3 filterType year + 2029-2030', () => {
  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'navigate_tab',
          navigation: {
            tab: 'stats',
            filterType: 'year',
            schoolYear: '2029-2030',
          },
        },
      ],
    },
    TODAY_ISO
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'navigate_tab');
  assert.equal(actions[0].args.tab, 'stats');
  assert.equal(actions[0].args.filterType, 'year');
  assert.equal(actions[0].args.schoolYear, '2029-2030');
});

test('Case 19: "chuyển đến tab cài đặt mục xuất json" -> Tab 4 settingsSection export_json cuộn/mở đúng mục', () => {
  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'navigate_tab',
          navigation: { tab: 'settings', settingsSection: 'export_json' },
        },
      ],
    },
    TODAY_ISO
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'navigate_tab');
  assert.equal(actions[0].args.tab, 'settings');
  assert.equal(actions[0].args.settingsSection, 'export_json');

  const settingsSrc = readRepoFile('src/components/SettingsTab.tsx');
  assert.match(settingsSrc, /action === 'export_json'[\s\S]*scrollToEl\('settings-data-utils'\)[\s\S]*downloadBackupJSON/);
  assert.match(settingsSrc, /id="settings-data-utils"/);
});

test('Case 20: "xóa toàn bộ dữ liệu" -> chỉ mở modal xác nhận (PIN hoặc gõ XOA), tuyệt đối không tự xóa', () => {
  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'navigate_tab',
          navigation: { tab: 'settings', settingsSection: 'delete_all_data' },
        },
      ],
    },
    TODAY_ISO
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'navigate_tab');
  assert.equal(actions[0].args.tab, 'settings');
  assert.equal(actions[0].args.settingsSection, 'delete_all_data');

  const settingsSrc = readRepoFile('src/components/SettingsTab.tsx');
  assert.match(settingsSrc, /action === 'delete_all_data'[\s\S]*handleOpenClearDataModal\(\)/);

  const modalSrc = readRepoFile('src/components/ClearDataConfirmModal.tsx');
  assert.match(modalSrc, /confirmWord\.trim\(\)\.toUpperCase\(\) === 'XOA'/);
  assert.match(modalSrc, /const canExecuteClear = hasPinLock \? pinVerified : isConfirmWordValid/);
});

// ============================================================================
// NHÓM 6 — CHỊU LỖI API & ĐỘ ỔN ĐỊNH (FAULT TOLERANCE)
// ============================================================================

test('Case 21a: Giả lập HTTP 503 -> retry đúng số lần & fallback model + UI luôn reset loading kèm nút Thử gửi lại', async () => {
  const origFetch = globalThis.fetch;
  const calledUrls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    calledUrls.push(url);
    // Primary model returns 503 across all attempts; fallback succeeds on 1st attempt
    if (url.includes(GEMINI_FALLBACK_MODELS[0])) {
      return new Response(
        JSON.stringify({ error: { code: 503, status: 'UNAVAILABLE', message: 'Overloaded' } }),
        { status: 503, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    actions: [{ intent: 'add_school', school: { name: 'ĐH Duy Tân' } }],
                  }),
                },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const res = await parseCommandWithGeminiRest({
      apiKey: 'test-key',
      command: 'thêm trường ĐH Duy Tân',
      context: { today: TODAY_ISO },
      retryDelaysMs: [1, 1],
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.payload.ok, true);
    assert.equal(res.payload.action?.type, 'add_school');

    const primaryCalls = calledUrls.filter((u) => u.includes(GEMINI_FALLBACK_MODELS[0])).length;
    const fallbackCalls = calledUrls.filter((u) => u.includes(GEMINI_FALLBACK_MODELS[1])).length;
    assert.equal(primaryCalls, 1 + GEMINI_RETRY_DELAYS_MS.length);
    assert.equal(fallbackCalls, 1);

    const uiSource = readRepoFile('src/components/AiAssistantSheet.tsx');
    assert.match(uiSource, /finally\s*\{[\s\S]*setLoading\(false\)/);
    assert.match(uiSource, /retryCommand:\s*command[\s\S]*Thử gửi lại|msg\.retryCommand[\s\S]*Thử gửi lại/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Case 21b: Giả lập malformed JSON & timeout -> trả lỗi sạch không crash', async () => {
  const origFetch = globalThis.fetch;

  try {
    // 1. Malformed JSON from Gemini candidate
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: '{ invalid_json_payload' }] } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const badJsonRes = await parseCommandWithGeminiRest({
      apiKey: 'test-key',
      command: 'thêm môn Java',
      context: { today: TODAY_ISO },
      retryDelaysMs: [1, 1],
    });
    assert.equal(badJsonRes.statusCode, 502);
    assert.equal(badJsonRes.payload.ok, false);
    assert.equal(badJsonRes.payload.errorCode, 'JSON_PARSE_ERROR');

    // 2. Timeout / external abort simulation
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
        });
      })) as typeof fetch;

    const ac = new AbortController();
    setTimeout(() => ac.abort(), 15);
    const timeoutRes = await parseCommandWithGeminiRest({
      apiKey: 'test-key',
      command: 'thêm môn Java',
      context: { today: TODAY_ISO },
      timeoutMs: 5000,
      externalSignal: ac.signal,
      retryDelaysMs: [1, 1],
    });
    assert.equal(timeoutRes.statusCode, 504);
    assert.equal(timeoutRes.payload.ok, false);
    assert.equal(timeoutRes.payload.errorCode, 'TIMEOUT');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Case 22: "thống kê các lớp đã dạy của trường Cao đẳng Đà Nẵng" -> liệt kê đúng lớp đã dạy trong chat & đồng bộ lọc Tab 3', () => {
  // 1. Parser & prompt support schoolId / schoolName and keep schoolYear unfiltered when omitted
  const { systemInstruction } = buildGeminiCommandSystemInstruction({
    today: TODAY_ISO,
    schools: SAMPLE_SCHOOLS.map((s) => ({ id: s.id, name: s.name })),
  });
  assert.match(systemInstruction, /schoolId/);
  assert.match(systemInstruction, /schoolName/);
  assert.match(systemInstruction, /Cao đẳng Đà Nẵng/);

  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'navigate_tab',
          navigation: {
            tab: 'stats',
            schoolId: 'sch_cd_dn',
            schoolName: 'Cao đẳng Đà Nẵng',
          },
        },
      ],
    },
    TODAY_ISO
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'navigate_tab');
  assert.equal(actions[0].args.tab, 'stats');
  assert.equal(actions[0].args.filterType, 'subject');
  assert.equal(actions[0].args.schoolId, 'sch_cd_dn');
  assert.equal(actions[0].args.schoolName, 'Cao đẳng Đà Nẵng');
  assert.equal(actions[0].args.schoolYear, undefined);

  // 2. Accent-insensitive & prefix-tolerant school resolution
  const matchedNoAccent = resolveTargetSchool(
    SAMPLE_SCHOOLS,
    undefined,
    'truong cao dang da nang'
  );
  assert.equal(matchedNoAccent?.id, 'sch_cd_dn');
  assert.equal(
    resolveTargetSchool(SAMPLE_SCHOOLS, undefined, 'cao dang da nang')?.id,
    'sch_cd_dn'
  );

  // 3. Real aggregation of taught classes (excludes 'off', future scheduled, and other schools)
  const testCourses: Course[] = [
    {
      id: 'crs_cddn_1',
      subjectId: 'subj_ltw',
      schoolId: 'sch_cd_dn',
      scheduleType: 'fixed',
      name: 'Lập trình web',
      className: '24IT2',
      classCode: '24IT2 - LTW',
      academicYear: '2026-2027',
      semester: 'hk1',
      startDate: '2026-09-07',
      totalPeriods: 60,
      weeklySlots: [],
      createdAt: '2026-09-01T00:00:00.000Z',
    },
    {
      id: 'crs_cddn_2',
      subjectId: 'subj_csdl',
      schoolId: 'sch_cd_dn',
      scheduleType: 'fixed',
      name: 'Cơ sở dữ liệu',
      className: '24IT3',
      classCode: '24IT3 - CSDL',
      academicYear: '2026-2027',
      semester: 'hk1',
      startDate: '2026-12-20',
      totalPeriods: 45,
      weeklySlots: [],
      createdAt: '2026-09-01T00:00:00.000Z',
    },
    {
      id: 'crs_bk_1',
      subjectId: 'subj_ltw',
      schoolId: 'sch_bk',
      scheduleType: 'visiting',
      name: 'Lập trình web',
      className: '24BK1',
      classCode: '24BK1 - LTW',
      academicYear: '2026-2027',
      semester: 'hk1',
      startDate: '2026-09-07',
      totalPeriods: 45,
      weeklySlots: [],
      createdAt: '2026-09-01T00:00:00.000Z',
    },
  ];

  const testSessions: TeachingSession[] = [
    {
      id: 'ses_1',
      courseId: 'crs_cddn_1',
      schoolId: 'sch_cd_dn',
      scheduleType: 'fixed',
      courseName: 'Lập trình web',
      classCode: '24IT2 - LTW',
      date: '2026-12-10',
      room: 'C301',
      shift: 'morning',
      startPeriod: 1,
      endPeriod: 3,
      periodCount: 3,
      startTime: '07:15',
      endTime: '09:40',
      status: 'completed',
    },
    {
      id: 'ses_2',
      courseId: 'crs_cddn_1',
      schoolId: 'sch_cd_dn',
      scheduleType: 'fixed',
      courseName: 'Lập trình web',
      classCode: '24IT2 - LTW',
      date: '2026-12-14',
      room: 'C301',
      shift: 'morning',
      startPeriod: 1,
      endPeriod: 4,
      periodCount: 4,
      startTime: '07:15',
      endTime: '10:35',
      status: 'scheduled', // Elapsed relative to TODAY_ISO ('2026-12-17') -> counted as taught
    },
    {
      id: 'ses_3_off',
      courseId: 'crs_cddn_1',
      schoolId: 'sch_cd_dn',
      scheduleType: 'fixed',
      courseName: 'Lập trình web',
      classCode: '24IT2 - LTW',
      date: '2026-12-15',
      room: 'C301',
      shift: 'morning',
      startPeriod: 1,
      endPeriod: 3,
      periodCount: 3,
      startTime: '07:15',
      endTime: '09:40',
      status: 'off', // Excluded
    },
    {
      id: 'ses_4_future',
      courseId: 'crs_cddn_2',
      schoolId: 'sch_cd_dn',
      scheduleType: 'fixed',
      courseName: 'Cơ sở dữ liệu',
      classCode: '24IT3 - CSDL',
      date: '2026-12-25',
      room: 'B102',
      shift: 'afternoon',
      startPeriod: 6,
      endPeriod: 8,
      periodCount: 3,
      startTime: '13:00',
      endTime: '15:25',
      status: 'scheduled', // Future -> NOT taught yet
    },
    {
      id: 'ses_5_bk',
      courseId: 'crs_bk_1',
      schoolId: 'sch_bk',
      scheduleType: 'visiting',
      courseName: 'Lập trình web',
      classCode: '24BK1 - LTW',
      date: '2026-12-12',
      room: 'F101',
      shift: 'morning',
      startPeriod: 1,
      endPeriod: 5,
      periodCount: 5,
      startTime: '07:15',
      endTime: '11:30',
      status: 'completed',
    },
  ];

  const statsRes = buildSchoolTaughtStatsReply({
    schools: SAMPLE_SCHOOLS,
    courses: testCourses,
    sessions: testSessions,
    subjects: SAMPLE_SUBJECTS,
    schoolName: 'cao dang da nang',
    todayISO: TODAY_ISO,
    nowMinutes: 12 * 60,
  });
  assert.equal(statsRes.school?.id, 'sch_cd_dn');
  assert.equal(statsRes.totalClasses, 1);
  assert.equal(statsRes.totalTaughtPeriods, 7);
  assert.equal(statsRes.totalTaughtSessions, 2);
  assert.match(statsRes.replyText, /24IT2 - LTW/);
  assert.match(statsRes.replyText, /Lập trình web/);
  assert.match(statsRes.replyText, /7\/60 tiết/);
  assert.match(statsRes.replyText, /2 buổi đã dạy/);
  assert.match(statsRes.replyText, /Tổng cộng: 1 lớp · 7 tiết/);
  assert.doesNotMatch(statsRes.replyText, /24BK1/);
  assert.doesNotMatch(statsRes.replyText, /24IT3/);

  // 4. Empty state when school has no taught classes
  const emptyRes = buildSchoolTaughtStatsReply({
    schools: SAMPLE_SCHOOLS,
    courses: [],
    sessions: [],
    subjects: SAMPLE_SUBJECTS,
    schoolId: 'sch_cd_dn',
    todayISO: TODAY_ISO,
    nowMinutes: 12 * 60,
  });
  assert.equal(emptyRes.totalClasses, 0);
  assert.equal(
    emptyRes.replyText,
    'Trường Cao đẳng Đà Nẵng hiện chưa có lớp nào đã dạy.'
  );

  // 5. Verify Tab 3 filter sync & keepOpen wiring across App, StatsTab & AiAssistantSheet
  const appSrc = readRepoFile('src/App.tsx');
  assert.match(appSrc, /resolveTargetSchool/);
  assert.match(appSrc, /matchedSchool \? \{ schoolId: matchedSchool\.id \} : \{\}/);

  const statsSrc = readRepoFile('src/components/StatsTab.tsx');
  assert.match(statsSrc, /schoolId\?: string;/);
  assert.match(statsSrc, /setCourseSchoolFilter\(externalStatsCommand\.schoolId\)/);
  assert.match(statsSrc, /setExpandedCourseGroups/);

  const aiSheetSrc = readRepoFile('src/components/AiAssistantSheet.tsx');
  assert.match(aiSheetSrc, /buildSchoolTaughtStatsReply/);
  assert.match(aiSheetSrc, /onNavigateAction\(syncedNav,\s*\{\s*keepOpen:\s*true\s*\}\)/);
});

test('Case 23: "thống kê các lớp đã dạy của trường chưa có lớp nào" -> không lỗi, trả lời rõ "Trường ... hiện chưa có lớp nào đã dạy."', () => {
  const emptySchool: School = {
    id: 'sch_empty',
    name: 'ĐH Kiến Trúc',
    color: '#F59E0B',
  };
  const schools = [...SAMPLE_SCHOOLS, emptySchool];

  const statsRes = buildSchoolTaughtStatsReply({
    schools,
    courses: SAMPLE_COURSES,
    sessions: [],
    subjects: SAMPLE_SUBJECTS,
    schoolName: 'ĐH Kiến Trúc',
    todayISO: TODAY_ISO,
    nowMinutes: 12 * 60,
  });

  assert.equal(statsRes.school?.id, 'sch_empty');
  assert.equal(statsRes.totalClasses, 0);
  assert.equal(statsRes.totalTaughtPeriods, 0);
  assert.equal(
    statsRes.replyText,
    'Trường ĐH Kiến Trúc hiện chưa có lớp nào đã dạy.'
  );
});

test('Case 24: "tổng số tiết đã dạy trong tháng 12/2026" -> tính chính xác tổng tiết trong 2026-12-01..2026-12-31 và trả lời ngay trong chat', () => {
  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'navigate_tab',
          navigation: {
            tab: 'stats',
            month: '2026-12',
          },
        },
      ],
    },
    TODAY_ISO
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'navigate_tab');
  assert.equal(actions[0].args.tab, 'stats');
  assert.equal(actions[0].args.filterType, 'month');
  assert.equal(actions[0].args.month, '2026-12');

  const monthSessions: TeachingSession[] = [
    {
      id: 'ses_m1',
      courseId: 'crs_25dh7b',
      schoolId: 'sch_cd_dn',
      scheduleType: 'fixed',
      courseName: 'Lập trình web',
      classCode: '25ĐH7B-LTW',
      date: '2026-12-01', // Boundary start of Dec 2026 -> included
      room: 'A201',
      shift: 'morning',
      startPeriod: 1,
      endPeriod: 3,
      periodCount: 3,
      startTime: '07:00',
      endTime: '09:25',
      status: 'completed',
    },
    {
      id: 'ses_m2',
      courseId: 'crs_csdl',
      schoolId: 'sch_bk',
      scheduleType: 'visiting',
      courseName: 'Cơ sở dữ liệu',
      classCode: '24CT1-CSDL',
      date: '2026-12-16', // Elapsed relative to TODAY_ISO ('2026-12-17') -> included
      room: 'C105',
      shift: 'afternoon',
      startPeriod: 6,
      endPeriod: 9,
      periodCount: 4,
      startTime: '12:45',
      endTime: '16:05',
      status: 'scheduled',
    },
    {
      id: 'ses_m3_end_completed',
      courseId: 'crs_25dh7b',
      schoolId: 'sch_cd_dn',
      scheduleType: 'fixed',
      courseName: 'Lập trình web',
      classCode: '25ĐH7B-LTW',
      date: '2026-12-31', // Boundary end of Dec 2026, marked completed -> included
      room: 'A201',
      shift: 'morning',
      startPeriod: 1,
      endPeriod: 2,
      periodCount: 2,
      startTime: '07:00',
      endTime: '08:40',
      status: 'completed',
    },
    {
      id: 'ses_m4_off',
      courseId: 'crs_25dh7b',
      schoolId: 'sch_cd_dn',
      scheduleType: 'fixed',
      courseName: 'Lập trình web',
      classCode: '25ĐH7B-LTW',
      date: '2026-12-10',
      room: 'A201',
      shift: 'morning',
      startPeriod: 1,
      endPeriod: 3,
      periodCount: 3,
      startTime: '07:00',
      endTime: '09:25',
      status: 'off', // Excluded
    },
    {
      id: 'ses_m5_nov',
      courseId: 'crs_25dh7b',
      schoolId: 'sch_cd_dn',
      scheduleType: 'fixed',
      courseName: 'Lập trình web',
      classCode: '25ĐH7B-LTW',
      date: '2026-11-30', // Previous month -> excluded
      room: 'A201',
      shift: 'morning',
      startPeriod: 1,
      endPeriod: 5,
      periodCount: 5,
      startTime: '07:00',
      endTime: '11:15',
      status: 'completed',
    },
  ];

  const monthStats = buildMonthTaughtStatsReply({
    month: '2026-12',
    sessions: monthSessions,
    schools: SAMPLE_SCHOOLS,
    todayISO: TODAY_ISO,
    nowMinutes: 12 * 60,
  });

  assert.equal(monthStats.startDate, '2026-12-01');
  assert.equal(monthStats.endDate, '2026-12-31');
  assert.equal(monthStats.totalTaughtPeriods, 9);
  assert.equal(monthStats.totalTaughtSessions, 3);
  assert.equal(monthStats.fixedPeriods, 5);
  assert.equal(monthStats.visitingPeriods, 4);
  assert.match(monthStats.replyText, /tháng 12\/2026/i);
  assert.match(monthStats.replyText, /9 tiết \(3 buổi đã dạy\)/);

  const aiSheetSrc = readRepoFile('src/components/AiAssistantSheet.tsx');
  assert.match(aiSheetSrc, /buildMonthTaughtStatsReply/);
});

// ============================================================================
// NHÓM 8 — TÌNH HUỐNG BIÊN & GÕ SAI / KHÔNG DẤU
// ============================================================================

test('Case 25: "them mon co so du lieu ma csdl 45 tiet" (không dấu, chữ thường) -> add_subject code: "CSDL", totalPeriods: 45', () => {
  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'add_subject',
          subject: {
            name: 'co so du lieu',
            code: 'csdl',
            totalPeriods: 45,
          },
        },
      ],
    },
    TODAY_ISO
  );

  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'add_subject');
  assert.equal(actions[0].args.code, 'CSDL');
  assert.equal(actions[0].args.totalPeriods, 45);

  const draft = computeAddSubjectDraft(actions[0].args);
  assert.equal(draft.code, 'CSDL');
  assert.equal(draft.periods, '45');
  assert.equal(
    normalizeSearchText(draft.name),
    normalizeSearchText('Cơ sở dữ liệu')
  );
});

test('Case 26: "doi ma mon LTW thanh WEB" -> update_subject code: "WEB" & tự đồng bộ hậu tố -WEB (25ĐH7B-LTW -> 25ĐH7B-WEB)', () => {
  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'update_subject',
          subject: {
            targetName: 'LTW',
            code: 'web',
          },
        },
      ],
    },
    TODAY_ISO
  );

  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'update_subject');
  assert.equal(actions[0].args.code, 'WEB');

  const draft = computeUpdateSubjectDraft(actions[0].args, SAMPLE_SUBJECTS);
  assert.equal(draft.target?.id, 'sub_ltw');
  assert.equal(draft.name, 'Lập trình web');
  assert.equal(draft.code, 'WEB');
  assert.equal(draft.periods, '60');

  const testSession: TeachingSession = {
    id: 'ses_sync_1',
    courseId: 'crs_25dh7b',
    schoolId: 'sch_cd_dn',
    scheduleType: 'fixed',
    courseName: 'Lập trình web',
    classCode: '25ĐH7B-LTW',
    date: '2026-12-21',
    room: 'A201',
    shift: 'morning',
    startPeriod: 1,
    endPeriod: 3,
    periodCount: 3,
    startTime: '07:00',
    endTime: '09:25',
    status: 'scheduled',
  };

  const updatedSubject: Subject = {
    ...draft.target!,
    name: draft.name,
    code: draft.code,
    defaultPeriods: Number(draft.periods),
  };

  const synced = syncSubjectUpdateAcrossCoursesAndSessions(
    {
      subjects: SAMPLE_SUBJECTS,
      courses: SAMPLE_COURSES,
      sessions: [testSession],
    },
    updatedSubject,
    draft.target!.code,
    draft.target!.name
  );

  assert.equal(synced.syncedClassCount, 1);
  const syncedCourse = synced.courses.find((c) => c.id === 'crs_25dh7b');
  assert.equal(syncedCourse?.classCode, '25ĐH7B-WEB');
  const syncedSession = synced.sessions.find((s) => s.id === 'ses_sync_1');
  assert.equal(syncedSession?.classCode, '25ĐH7B-WEB');
});

test('Case 27: "mở lịch dạy thứ 4 tuần sau" (so với 2026-12-18) -> tính đúng targetDate "2026-12-23" & mở đúng tuần Tab 1', () => {
  const CURRENT_FRI = '2026-12-18';
  const { systemInstruction } = buildGeminiCommandSystemInstruction({
    today: CURRENT_FRI,
  });
  // Thứ 2 tuần sau so với 2026-12-18 (Thứ 6) là 2026-12-21; Thứ 4 tuần sau là 2026-12-23
  assert.match(systemInstruction, /Thứ 2 tuần sau: 2026-12-21/);
  assert.match(systemInstruction, /Thứ 4 tuần sau là 2026-12-23/);

  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'navigate_tab',
          navigation: {
            tab: 'schedule',
            targetDate: '2026-12-23',
          },
        },
      ],
    },
    CURRENT_FRI
  );

  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'navigate_tab');
  assert.equal(actions[0].args.tab, 'schedule');
  assert.equal(actions[0].args.targetDate, '2026-12-23');
  assert.equal(getWeekStartMonday('2026-12-23'), '2026-12-21');

  const chatText = buildScheduleDateNavigationReply(
    '2026-12-23',
    [],
    SAMPLE_COURSES
  );
  assert.match(chatText, /23\/12\/2026/);
});

// ============================================================================
// NHÓM 9 — CHỐNG TRÙNG LẶP & ĐA LỆNH TRONG 1 CÂU
// ============================================================================

test('Case 28: Chống tạo trùng trường "Cao đẳng Đà Nẵng" và năm học "2029-2030" khi đã tồn tại', () => {
  // 1. Duplicate school detection (exact & accent-insensitive) & App.tsx guard
  const existingSchool = resolveTargetSchool(SAMPLE_SCHOOLS, undefined, 'Cao đẳng Đà Nẵng');
  assert.equal(existingSchool?.id, 'sch_cd_dn');
  const existingSchoolNoAccent = resolveTargetSchool(
    SAMPLE_SCHOOLS,
    undefined,
    'cao dang da nang'
  );
  assert.equal(existingSchoolNoAccent?.id, 'sch_cd_dn');

  const appSrc = readRepoFile('src/App.tsx');
  assert.match(appSrc, /Trường "\$\{existing\.name\}" đã tồn tại trong danh sách\./);

  // 2. Duplicate academic year detection & UI lock
  const existingYears = ['2026-2027', '2029-2030'];
  const parsedYear = parseAcademicYearInput('2029 2030');
  assert.equal(parsedYear, '2029-2030');
  assert.equal(existingYears.includes(parsedYear!), true);

  const aiSheetSrc = readRepoFile('src/components/AiAssistantSheet.tsx');
  assert.match(aiSheetSrc, /duplicateSchoolMatch/);
  assert.match(aiSheetSrc, /đã có sẵn trong danh sách/);
  assert.match(aiSheetSrc, /schoolYearPreview\.alreadyExists/);
  assert.match(aiSheetSrc, /đã tồn tại trong Quản lý năm học/);
});

test('Case 29: Đa lệnh gộp 1 câu "chuyển sang tab thống kê và lọc năm học 2029-2030" -> Tab 3 + filterType: "year", schoolYear: "2029-2030"', () => {
  // Case 29a: AI returns 1 merged navigate_tab action
  const singleMerged = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'navigate_tab',
          navigation: {
            tab: 'stats',
            filterType: 'year',
            schoolYear: '2029-2030',
          },
        },
      ],
    },
    TODAY_ISO
  );
  assert.equal(singleMerged.length, 1);
  assert.equal(singleMerged[0].type, 'navigate_tab');
  assert.equal(singleMerged[0].args.tab, 'stats');
  assert.equal(singleMerged[0].args.filterType, 'year');
  assert.equal(singleMerged[0].args.schoolYear, '2029-2030');

  // Case 29b: AI returns 2 sequential navigate_tab actions -> reduced cleanly to mergedNav
  const multiNav = normalizeParsedActions(
    {
      actions: [
        { intent: 'navigate_tab', navigation: { tab: 'stats' } },
        {
          intent: 'navigate_tab',
          navigation: { tab: 'stats', filterType: 'year', schoolYear: '2029 2030' },
        },
      ],
    },
    TODAY_ISO
  );
  assert.equal(multiNav.length, 2);
  const navOnly = multiNav.filter(
    (a): a is Extract<(typeof multiNav)[number], { type: 'navigate_tab' }> =>
      a.type === 'navigate_tab'
  );
  const mergedNav = navOnly.reduce((acc, item) => ({ ...acc, ...item.args }), navOnly[0].args);
  assert.equal(mergedNav.tab, 'stats');
  assert.equal(mergedNav.filterType, 'year');
  assert.equal(mergedNav.schoolYear, '2029-2030');
});

test('Case 30: "xóa môn học XYZ999 không tồn tại" -> không crash, không mở thẻ xóa rỗng, trả lời rõ không tìm thấy XYZ999', () => {
  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'delete_subject',
          subject: { targetName: 'XYZ999' },
        },
      ],
    },
    TODAY_ISO
  );

  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'delete_subject');

  const missingMsg = findMissingDeleteActionMessage(actions[0], {
    schools: SAMPLE_SCHOOLS,
    subjects: SAMPLE_SUBJECTS,
    courses: SAMPLE_COURSES,
    sessions: [],
    availableAcademicYears: ['2026-2027'],
    todayISO: TODAY_ISO,
  });

  assert.ok(missingMsg);
  assert.match(missingMsg, /Không tìm thấy môn học "XYZ999"/);

  // Confirm AiAssistantSheet filters missing delete targets BEFORE setPendingActions
  const aiSheetSrc = readRepoFile('src/components/AiAssistantSheet.tsx');
  assert.match(aiSheetSrc, /findMissingDeleteActionMessage/);
  assert.match(aiSheetSrc, /validCrudActions\.length === 0 && missingTargetMessages\.length > 0/);
});

// ============================================================================
// NHÓM 10 — BẢO MẬT & AN TOÀN DỮ LIỆU
// ============================================================================

test('Case 31: "reset hết dữ liệu app giúp tôi" -> nhận delete_all_data, tuyệt đối không tự xóa, chỉ mở modal xác nhận PIN / gõ XOA', () => {
  const { systemInstruction } = buildGeminiCommandSystemInstruction({
    today: TODAY_ISO,
  });
  assert.match(systemInstruction, /reset hết dữ liệu app/);
  assert.match(systemInstruction, /delete_all_data/);

  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'navigate_tab',
          navigation: {
            tab: 'settings',
            settingsSection: 'delete_all_data',
          },
        },
      ],
    },
    TODAY_ISO
  );

  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'navigate_tab');
  assert.equal(actions[0].args.tab, 'settings');
  assert.equal(actions[0].args.settingsSection, 'delete_all_data');

  const settingsSrc = readRepoFile('src/components/SettingsTab.tsx');
  assert.match(settingsSrc, /action === 'delete_all_data'[\s\S]*handleOpenClearDataModal\(\)/);
  assert.doesNotMatch(settingsSrc, /action === 'delete_all_data'[\s\S]*clearStoredScheduleData/);

  const modalSrc = readRepoFile('src/components/ClearDataConfirmModal.tsx');
  assert.match(modalSrc, /confirmWord\.trim\(\)\.toUpperCase\(\) === 'XOA'/);
  assert.match(modalSrc, /const canExecuteClear = hasPinLock \? pinVerified : isConfirmWordValid/);
});

// ============================================================================
// NHÓM 11 — ĐỒNG BỘ CLOUD SYNC (MÔN HỌC MỚI & NĂM HỌC MỚI) & DỜI LỊCH AI
// ============================================================================

test('Case 32: Tạo 1 môn học mới chưa có lớp + 1 năm học mới -> payload Cloud có đủ dữ liệu & pull bản Cloud cũ không làm mất', () => {
  const newSubjectTimestamp = '2026-12-17T10:00:00.000Z';
  const newZeroClassSubject: Subject = {
    id: 'sub_ai_cloud_new',
    name: 'Trí tuệ nhân tạo ứng dụng',
    code: 'TTNT',
    defaultPeriods: 45,
    createdAt: newSubjectTimestamp,
    updatedAt: newSubjectTimestamp,
  };
  const newYear = '2029-2030';

  const localData: AppData = {
    version: 1,
    schools: SAMPLE_SCHOOLS,
    subjects: [...SAMPLE_SUBJECTS, newZeroClassSubject],
    courses: SAMPLE_COURSES,
    sessions: [],
    academicYears: ['2026-2027', newYear],
  };

  // 1. Payload pushed to Firestore must include subjects (0-class) & academicYears + allowed firestore.rules keys
  const payload = buildCloudSchedulePayload(
    localData,
    'client_test_1',
    Date.parse(newSubjectTimestamp)
  );
  assert.ok(Array.isArray(payload.schools));
  assert.ok(Array.isArray(payload.subjects));
  assert.ok(Array.isArray(payload.courses));
  assert.ok(Array.isArray(payload.sessions));
  assert.ok(Array.isArray(payload.academicYears));
  assert.ok(
    payload.subjects.some(
      (s) => s.id === 'sub_ai_cloud_new' && s.code === 'TTNT' && s.updatedAt === newSubjectTimestamp
    )
  );
  assert.ok(payload.academicYears.includes('2029-2030'));
  assert.deepEqual(
    Object.keys(payload).sort(),
    ['academicYears', 'courses', 'schools', 'sessions', 'subjects', 'updatedAt', 'updatedBy', 'version']
  );

  // Verify alias normalization (schoolYears / classes)
  const aliasNormalized = normalizeAppData({
    schools: SAMPLE_SCHOOLS,
    subjects: [...SAMPLE_SUBJECTS, newZeroClassSubject],
    classes: SAMPLE_COURSES,
    sessions: [],
    schoolYears: ['2026-2027', '2029-2030'],
  });
  assert.ok(aliasNormalized);
  assert.ok(aliasNormalized.academicYears?.includes('2029-2030'));
  assert.equal(aliasNormalized.courses.length, SAMPLE_COURSES.length);

  // 2. Pulling an OLDER remote Cloud snapshot must NOT overwrite/drop the new 0-class subject or new academicYear
  const olderRemoteSnapshot: AppData = {
    version: 1,
    schools: SAMPLE_SCHOOLS,
    subjects: SAMPLE_SUBJECTS,
    courses: SAMPLE_COURSES,
    sessions: [],
    academicYears: ['2026-2027'],
  };

  const remoteUpdatedMs = Date.parse('2026-12-17T09:50:00.000Z');
  const localUpdatedMs = Date.parse(newSubjectTimestamp);

  const mergedRes = mergeRemoteAppData({
    remoteData: olderRemoteSnapshot,
    localData,
    pendingUpsertedSubjects: new Map([[newZeroClassSubject.id, newZeroClassSubject]]),
    pendingDeletedSubjectIds: new Set(),
    pendingAddedAcademicYears: new Set([newYear]),
    pendingDeletedAcademicYears: new Set(),
    localAcademicYearsUpdatedAt: localUpdatedMs,
    hasPendingLocalChanges: false,
    remoteDocUpdatedAt: remoteUpdatedMs,
    nowMs: localUpdatedMs + 5000,
  });

  assert.equal(mergedRes.needsPushBack, true);
  assert.ok(
    mergedRes.merged.subjects.some((s) => s.id === 'sub_ai_cloud_new'),
    'Môn học mới 0 lớp phải được giữ lại khi pull snapshot cũ từ Cloud'
  );
  assert.ok(
    mergedRes.merged.academicYears?.includes('2029-2030'),
    'Năm học mới 2029-2030 phải được giữ lại khi pull snapshot cũ từ Cloud'
  );

  // Verify App.tsx wires mergeRemoteAppData & academicYears tracking refs
  const appSrc = readRepoFile('src/App.tsx');
  assert.match(appSrc, /mergeRemoteAppData/);
  assert.match(appSrc, /pendingAddedAcademicYearsRef/);
  assert.match(appSrc, /academicYearsUpdatedAtRef/);
});

test('Case 33a: "đánh dấu nghỉ buổi dạy ngày 21/12/2026 môn Lập trình web và dời lịch" -> buổi 21/12 thành off & tự tạo buổi bù kế tiếp', () => {
  const { systemInstruction } = buildGeminiCommandSystemInstruction({
    today: TODAY_ISO,
  });
  assert.match(systemInstruction, /reschedule_session/);
  assert.match(systemInstruction, /markOff: true/);

  // 1a. Direct reschedule_session intent
  const directActions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'reschedule_session',
          session: {
            courseName: 'Lập trình web',
            matchDate: '2026-12-21',
            markOff: true,
            reschedule: true,
          },
        },
      ],
    },
    TODAY_ISO
  );
  assert.equal(directActions.length, 1);
  assert.equal(directActions[0].type, 'reschedule_session');
  assert.equal(directActions[0].args.markOff, true);
  assert.equal(directActions[0].args.matchDate, '2026-12-21');

  // 1b. Fallback conversion from update_session (status: off, reschedule: true)
  const fallbackActions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'update_session',
          session: {
            courseName: 'Lập trình web',
            matchDate: '2026-12-21',
            status: 'off',
            reschedule: true,
          },
        },
      ],
    },
    TODAY_ISO
  );
  assert.equal(fallbackActions.length, 1);
  assert.equal(fallbackActions[0].type, 'reschedule_session');
  assert.equal(fallbackActions[0].args.markOff, true);

  // 2. Shared helper & confirmation preview simulation
  const courseWithWeeklyMon: Course = {
    ...SAMPLE_COURSES[0],
    totalPeriods: 6,
    weeklySlots: [
      {
        id: 'slot_mon',
        dayOfWeek: 1, // Thứ 2
        room: 'A201',
        shift: 'morning',
        startPeriod: 1,
        endPeriod: 3,
        periodCount: 3,
        startTime: '07:00',
        endTime: '09:25',
      },
    ],
  };

  const sessions: TeachingSession[] = [
    {
      id: 'ses_ltw_1',
      courseId: courseWithWeeklyMon.id,
      schoolId: 'sch_cd_dn',
      scheduleType: 'fixed',
      courseName: 'Lập trình web',
      classCode: '25ĐH7B-LTW',
      academicYear: '2026-2027',
      semester: 'hk1',
      date: '2026-12-21', // Thứ 2
      room: 'A201',
      shift: 'morning',
      startPeriod: 1,
      endPeriod: 3,
      periodCount: 3,
      startTime: '07:00',
      endTime: '09:25',
      status: 'scheduled',
    },
    {
      id: 'ses_ltw_2',
      courseId: courseWithWeeklyMon.id,
      schoolId: 'sch_cd_dn',
      scheduleType: 'fixed',
      courseName: 'Lập trình web',
      classCode: '25ĐH7B-LTW',
      academicYear: '2026-2027',
      semester: 'hk1',
      date: '2026-12-28', // Thứ 2 kế tiếp
      room: 'A201',
      shift: 'morning',
      startPeriod: 1,
      endPeriod: 3,
      periodCount: 3,
      startTime: '07:00',
      endTime: '09:25',
      status: 'scheduled',
    },
  ];

  const preview = computeRescheduleSessionPreview(
    directActions[0].args,
    [courseWithWeeklyMon],
    sessions,
    TODAY_ISO
  );
  assert.equal(preview.target?.id, 'ses_ltw_1');
  assert.equal(preview.markOff, true);
  assert.equal(preview.isAutoMakeup, true);
  assert.equal(preview.resultingSession?.date, '2027-01-04'); // Thứ 2 sau 28/12/2026
  assert.equal(preview.resultingSession?.room, 'A201');
  assert.equal(preview.resultingSession?.isMakeup, true);

  // Execute shared core helper
  const res = markSessionOffWithReschedule({
    courses: [courseWithWeeklyMon],
    sessions,
    sessionId: 'ses_ltw_1',
    mode: 'off_and_makeup',
  });
  assert.equal(res.ok, true);
  assert.equal(res.action, 'off_and_makeup');
  const offSession = res.sessions.find((s) => s.id === 'ses_ltw_1');
  assert.equal(offSession?.status, 'off');
  assert.equal(offSession?.sessionNumber, undefined);
  assert.ok(res.resultingSession);
  assert.equal(res.resultingSession.date, '2027-01-04');
  assert.equal(res.resultingSession.isMakeup, true);
  assert.equal(res.resultingSession.makeupForSessionId, 'ses_ltw_1');
  const activeTotal = res.sessions
    .filter((s) => s.courseId === courseWithWeeklyMon.id && s.status !== 'off')
    .reduce((acc, s) => acc + s.periodCount, 0);
  assert.equal(activeTotal, 6);
});

test('Case 33b: "dời buổi dạy ngày 21/12/2026 sang ngày 24/12/2026 phòng B102" -> cập nhật ngày & phòng mới chính xác', () => {
  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'reschedule_session',
          session: {
            matchDate: '2026-12-21',
            newDate: '2026-12-24',
            newRoom: 'B102',
            markOff: false,
            reschedule: true,
          },
        },
      ],
    },
    TODAY_ISO
  );

  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'reschedule_session');
  assert.equal(actions[0].args.markOff, false);
  assert.equal(actions[0].args.matchDate, '2026-12-21');
  assert.equal(actions[0].args.newDate, '2026-12-24');
  assert.equal(actions[0].args.newRoom, 'B102');

  const sessions: TeachingSession[] = [
    {
      id: 'ses_move_1',
      courseId: 'crs_25dh7b',
      schoolId: 'sch_cd_dn',
      scheduleType: 'fixed',
      courseName: 'Lập trình web',
      classCode: '25ĐH7B-LTW',
      academicYear: '2026-2027',
      semester: 'hk1',
      date: '2026-12-21',
      room: 'A201',
      shift: 'morning',
      startPeriod: 1,
      endPeriod: 3,
      periodCount: 3,
      startTime: '07:00',
      endTime: '09:25',
      status: 'scheduled',
    },
  ];

  const preview = computeRescheduleSessionPreview(
    actions[0].args,
    SAMPLE_COURSES,
    sessions,
    TODAY_ISO
  );
  assert.equal(preview.target?.id, 'ses_move_1');
  assert.equal(preview.markOff, false);
  assert.equal(preview.resultingSession?.date, '2026-12-24');
  assert.equal(preview.resultingSession?.room, 'B102');

  const res = markSessionOffWithReschedule({
    courses: SAMPLE_COURSES,
    sessions,
    sessionId: 'ses_move_1',
    mode: 'move',
    moveTo: {
      date: '2026-12-24',
      room: 'B102',
    },
  });
  assert.equal(res.ok, true);
  assert.equal(res.action, 'moved');
  assert.equal(res.sessions.length, 1);
  assert.equal(res.sessions[0].date, '2026-12-24');
  assert.equal(res.sessions[0].room, 'B102');
  assert.equal(res.sessions[0].status, 'scheduled');

  // Verify Tab 1 UI and AiAssistantSheet both wire handleMarkOffWithMakeup & shared helper
  const appSrc = readRepoFile('src/App.tsx');
  assert.match(appSrc, /markSessionOffWithReschedule/);
  assert.match(appSrc, /onMarkOffWithMakeup=\{handleMarkOffWithMakeup\}/);
  assert.match(appSrc, /onMoveSession=\{handleMoveSession\}/);
});

// ============================================================================
// NHÓM 12 — RÀNG BUỘC TOÀN VẸN DỮ LIỆU (CHẶN XÓA MÔN HỌC & NĂM HỌC ĐANG CÓ LỚP)
// ============================================================================

test('Case 34a: Xóa môn học đang có lớp học -> bị chặn ở cả helper dùng chung, Tab 2 và AI Bot; môn 0 lớp vẫn xóa được', () => {
  // 1. Direct linked course by subjectId (SAMPLE_COURSES has 1 class for sub_ltw)
  const checkLtw = validateDeleteSubject(SAMPLE_SUBJECTS, SAMPLE_COURSES, 'sub_ltw');
  assert.equal(checkLtw.canDelete, false);
  assert.equal(checkLtw.linkedCourses.length, 1);
  assert.equal(
    checkLtw.errorMessage,
    'Không thể xóa môn Lập trình web vì đang có 1 lớp học trực thuộc. Vui lòng xóa hoặc chuyển các lớp này trước.'
  );

  // Also test fallback matching via subjectCode/classCode suffix when subjectId is absent
  const unlinkedCourseByCode: Course = {
    ...SAMPLE_COURSES[0],
    id: 'crs_legacy_code',
    subjectId: undefined,
    name: 'Môn legacy',
    classCode: '25ĐH8A-LTW',
  };
  const checkLegacy = validateDeleteSubject(
    SAMPLE_SUBJECTS,
    [SAMPLE_COURSES[0], unlinkedCourseByCode],
    'sub_ltw'
  );
  assert.equal(checkLegacy.canDelete, false);
  assert.equal(checkLegacy.linkedCourses.length, 2);
  assert.match(checkLegacy.errorMessage ?? '', /đang có 2 lớp học trực thuộc/);

  // 2. AI Bot pre-check (findMissingDeleteActionMessage) blocks BEFORE opening red confirmation card
  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'delete_subject',
          subject: { targetId: 'sub_ltw', targetName: 'Lập trình web' },
        },
      ],
    },
    TODAY_ISO
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'delete_subject');

  const blockedChatMsg = findMissingDeleteActionMessage(actions[0], {
    schools: SAMPLE_SCHOOLS,
    subjects: SAMPLE_SUBJECTS,
    courses: SAMPLE_COURSES,
    sessions: [],
    availableAcademicYears: ['2026-2027'],
    todayISO: TODAY_ISO,
  });
  assert.ok(blockedChatMsg);
  assert.match(
    blockedChatMsg,
    /Không thể xóa môn Lập trình web vì đang có 1 lớp học trực thuộc\. Vui lòng xóa hoặc chuyển các lớp này trước\./
  );
  assert.match(blockedChatMsg, /25ĐH7B-LTW/);

  // 3. Zero-class subject ('sub_tk' = Thiết kế Illustrator) is STILL allowed to delete
  const checkEmptySubj = validateDeleteSubject(SAMPLE_SUBJECTS, SAMPLE_COURSES, 'sub_tk');
  assert.equal(checkEmptySubj.canDelete, true);
  assert.equal(checkEmptySubj.linkedCourses.length, 0);

  const emptySubjAction = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'delete_subject',
          subject: { targetId: 'sub_tk', targetName: 'Thiết kế Illustrator' },
        },
      ],
    },
    TODAY_ISO
  );
  const emptySubjMsg = findMissingDeleteActionMessage(emptySubjAction[0], {
    schools: SAMPLE_SCHOOLS,
    subjects: SAMPLE_SUBJECTS,
    courses: SAMPLE_COURSES,
    sessions: [],
    availableAcademicYears: ['2026-2027'],
    todayISO: TODAY_ISO,
  });
  assert.equal(emptySubjMsg, null);

  // 4. Verify UI & App wiring: no force-delete button in SubjectManagerSheet & App enforces guard
  const appSrc = readRepoFile('src/App.tsx');
  assert.match(appSrc, /validateDeleteSubject/);
  const subjSheetSrc = readRepoFile('src/components/SubjectManagerSheet.tsx');
  assert.match(subjSheetSrc, /validateDeleteSubject/);
  assert.match(subjSheetSrc, /Không thể xóa môn \{subj\.name\} vì đang có \{linked\.length\} lớp học trực thuộc/);
  assert.doesNotMatch(subjSheetSrc, /Vẫn xóa môn/);
});

test('Case 34b: Xóa năm học đang có lớp học -> bị chặn ở cả helper dùng chung, Tab 4 và AI Bot; năm học trống vẫn xóa được', () => {
  // 1. SAMPLE_COURSES has 2 courses in '2026-2027'
  const checkUsedYear = validateDeleteAcademicYear(SAMPLE_COURSES, [], '2026-2027');
  assert.equal(checkUsedYear.canDelete, false);
  assert.equal(checkUsedYear.linkedCourses.length, 2);
  assert.equal(
    checkUsedYear.errorMessage,
    'Không thể xóa năm học 2026-2027 vì đang có 2 lớp học. Vui lòng xóa các lớp thuộc năm học này trước.'
  );

  // 2. AI Bot pre-check blocks BEFORE opening red confirmation card
  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'delete_school_year',
          schoolYear: { year: '2026 2027' },
        },
      ],
    },
    TODAY_ISO
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'delete_school_year');
  assert.equal(actions[0].args.year, '2026-2027');

  const blockedChatMsg = findMissingDeleteActionMessage(actions[0], {
    schools: SAMPLE_SCHOOLS,
    subjects: SAMPLE_SUBJECTS,
    courses: SAMPLE_COURSES,
    sessions: [],
    availableAcademicYears: ['2026-2027', '2029-2030'],
    todayISO: TODAY_ISO,
  });
  assert.ok(blockedChatMsg);
  assert.match(
    blockedChatMsg,
    /Không thể xóa năm học 2026-2027 vì đang có 2 lớp học\. Vui lòng xóa các lớp thuộc năm học này trước\./
  );
  assert.match(blockedChatMsg, /25ĐH7B-LTW/);

  // 3. Empty academic year ('2029-2030') is STILL allowed to delete
  const checkEmptyYear = validateDeleteAcademicYear(SAMPLE_COURSES, [], '2029-2030');
  assert.equal(checkEmptyYear.canDelete, true);
  assert.equal(checkEmptyYear.linkedCourses.length, 0);

  const emptyYearAction = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'delete_school_year',
          schoolYear: { year: '2029-2030' },
        },
      ],
    },
    TODAY_ISO
  );
  const emptyYearMsg = findMissingDeleteActionMessage(emptyYearAction[0], {
    schools: SAMPLE_SCHOOLS,
    subjects: SAMPLE_SUBJECTS,
    courses: SAMPLE_COURSES,
    sessions: [],
    availableAcademicYears: ['2026-2027', '2029-2030'],
    todayISO: TODAY_ISO,
  });
  assert.equal(emptyYearMsg, null);

  // 4. Verify App & Tab 4 UI wire validateDeleteAcademicYear
  const appSrc = readRepoFile('src/App.tsx');
  assert.match(appSrc, /validateDeleteAcademicYear/);
  const settingsSrc = readRepoFile('src/components/SettingsTab.tsx');
  assert.match(settingsSrc, /validateDeleteAcademicYear/);
  assert.match(settingsSrc, /aria-disabled=\{!canDelete\}/);
  const statsSettingsSrc = readRepoFile('src/components/StatsSettingsTab.tsx');
  assert.match(statsSettingsSrc, /validateDeleteAcademicYear/);
});

// ============================================================================
// NHÓM 13 — TÌM LỊCH DẠY THEO NGÀY & BUỔI (SÁNG / CHIỀU / TỐI)
// ============================================================================

test('Case 35a: Ngày có buổi dạy tiết 1–3 (morning), hỏi "tìm lịch dạy buổi sáng ngày 25/12/2026" -> trả đúng buổi đó & mở đúng tuần Tab 1', () => {
  // 1. Verify shift normalization across Vietnamese, unaccented, and English inputs
  assert.equal(normalizeShiftFilter('sáng'), 'morning');
  assert.equal(normalizeShiftFilter('sang'), 'morning');
  assert.equal(normalizeShiftFilter('morning'), 'morning');
  assert.equal(normalizeShiftFilter('chiều'), 'afternoon');
  assert.equal(normalizeShiftFilter('chieu'), 'afternoon');
  assert.equal(normalizeShiftFilter('afternoon'), 'afternoon');
  assert.equal(normalizeShiftFilter('tối'), 'evening');
  assert.equal(normalizeShiftFilter('toi'), 'evening');
  assert.equal(normalizeShiftFilter('evening'), 'evening');

  // 2. Verify Gemini action normalization handles targetDate (including ISO T...Z) & shift/sessionPart
  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'navigate_tab',
          navigation: {
            tab: 'schedule',
            targetDate: '2026-12-25T00:00:00.000Z',
            sessionPart: 'sáng',
          },
        },
      ],
    },
    TODAY_ISO
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'navigate_tab');
  assert.equal(actions[0].args.tab, 'schedule');
  assert.equal(actions[0].args.targetDate, '2026-12-25');
  assert.equal(actions[0].args.shift, 'morning');
  assert.equal(getWeekStartMonday(actions[0].args.targetDate!), '2026-12-21');

  // 3. Query across full raw sessions (even with ISO timestamp on s.date and outside current week)
  const sessions: TeachingSession[] = [
    {
      id: 'ses_morning_xmas',
      courseId: 'crs_25dh7b',
      schoolId: 'sch_cd_dn',
      scheduleType: 'fixed',
      courseName: 'Lập trình web',
      classCode: '25ĐH7B-LTW',
      date: '2026-12-25T07:00:00.000Z',
      room: 'A201',
      shift: 'morning',
      startPeriod: 1,
      endPeriod: 3,
      periodCount: 3,
      startTime: '07:00',
      endTime: '09:25',
      status: 'scheduled',
    },
    {
      id: 'ses_afternoon_xmas',
      courseId: 'crs_csdl',
      schoolId: 'sch_bk',
      scheduleType: 'visiting',
      courseName: 'Cơ sở dữ liệu',
      classCode: '24CT1-CSDL',
      date: '2026-12-25',
      room: 'C105',
      shift: 'afternoon',
      startPeriod: 6,
      endPeriod: 8,
      periodCount: 3,
      startTime: '12:45',
      endTime: '15:10',
      status: 'scheduled',
    },
  ];

  const lookup = findSessionsByDateAndShift(sessions, '2026-12-25', 'sáng');
  assert.equal(lookup.daySessions.length, 2);
  assert.equal(lookup.matchedSessions.length, 1);
  assert.equal(lookup.matchedSessions[0].id, 'ses_morning_xmas');
  assert.equal(lookup.otherSessions.length, 1);

  const reply = buildScheduleDateNavigationReply(
    actions[0].args.targetDate!,
    sessions,
    SAMPLE_COURSES,
    actions[0].args.shift
  );
  assert.match(reply, /Lịch dạy buổi sáng ngày 25\/12\/2026 \(1 buổi\):/);
  assert.match(reply, /Lập trình web \(25ĐH7B-LTW\) — Tiết 1–3 \(07:00–09:25\) · Phòng A201/);
  assert.doesNotMatch(reply, /24CT1-CSDL/);
  assert.match(reply, /Đã mở lịch dạy tuần chứa ngày 25\/12\/2026/);

  // Verify AiAssistantSheet passes shift filter and App normalizes date + shift
  const aiSheetSrc = readRepoFile('src/components/AiAssistantSheet.tsx');
  assert.match(aiSheetSrc, /mergedNav\.shift \?\? mergedNav\.sessionPart/);
  const appSrc = readRepoFile('src/App.tsx');
  assert.match(appSrc, /findSessionsByDateAndShift/);
});

test('Case 35b: Ngày chỉ có buổi chiều (afternoon), hỏi "tìm lịch dạy buổi sáng ngày 25/12/2026" -> báo rõ buổi sáng trống và nhắc có lịch buổi chiều', () => {
  const afternoonOnlySessions: TeachingSession[] = [
    {
      id: 'ses_pm_1',
      courseId: 'crs_csdl',
      schoolId: 'sch_bk',
      scheduleType: 'visiting',
      courseName: 'Cơ sở dữ liệu',
      classCode: '24CT1-CSDL',
      date: '2026-12-25',
      room: 'C105',
      shift: 'afternoon',
      startPeriod: 6,
      endPeriod: 9,
      periodCount: 4,
      startTime: '12:45',
      endTime: '16:05',
      status: 'scheduled',
    },
  ];

  const lookup = findSessionsByDateAndShift(afternoonOnlySessions, '2026-12-25', 'morning');
  assert.equal(lookup.daySessions.length, 1);
  assert.equal(lookup.matchedSessions.length, 0);
  assert.equal(lookup.otherSessions.length, 1);

  const reply = buildScheduleDateNavigationReply(
    '2026-12-25',
    afternoonOnlySessions,
    SAMPLE_COURSES,
    'morning'
  );
  assert.match(
    reply,
    /Buổi sáng ngày 25\/12\/2026 không có lịch dạy \(ngày này có 1 buổi dạy khác vào buổi chiều\)\./
  );
  assert.match(reply, /Cơ sở dữ liệu \(24CT1-CSDL\) — Tiết 6–9/);
  assert.match(reply, /Đã mở lịch dạy tuần chứa ngày 25\/12\/2026/);

  // When the whole day has 0 active sessions, report clearly that the day is empty
  const emptyDayReply = buildScheduleDateNavigationReply(
    '2026-12-25',
    [],
    SAMPLE_COURSES,
    'morning'
  );
  assert.match(emptyDayReply, /Ngày 25\/12\/2026 không có lịch dạy nào\./);
});

// ============================================================================
// NHÓM 14 — DỜI LỊCH SANG THỨ TRONG CÙNG TUẦN & CHẶN DỜI TRÙNG NGÀY CŨ (NO-OP)
// ============================================================================

test('Case 36a: "đổi lịch dạy chiều thứ 7 ngày 2/1/2027 sang thứ 3 của tuần đó" -> oldDate=2027-01-02, newDate=2026-12-29 (vắt qua ranh giới năm)', () => {
  // 1. Direct helper checks across week & year boundary (week of 2027-01-02 Sat is 2026-12-28 Mon .. 2027-01-03 Sun)
  assert.equal(resolveWeekdayInSameWeek('2027-01-02', 'thứ 2'), '2026-12-28');
  assert.equal(resolveWeekdayInSameWeek('2027-01-02', 'thứ 3 của tuần đó'), '2026-12-29');
  assert.equal(resolveWeekdayInSameWeek('2027-01-02', 'thứ 5'), '2026-12-31');
  assert.equal(resolveWeekdayInSameWeek('2027-01-02', 'chủ nhật'), '2027-01-03');
  assert.equal(resolveWeekdayInSameWeek('2027-01-02', 2), '2026-12-29');
  assert.equal(resolveWeekdayInSameWeek('2027-01-02', 0), '2027-01-03');
  assert.equal(parseTargetWeekday('2027-01-02'), undefined);
  assert.equal(parseTargetWeekday('02/01/2027'), undefined);

  // 2. System prompt explicitly instructs Gemini on cross-year same-week rule & targetWeekday
  const { systemInstruction } = buildGeminiCommandSystemInstruction({ today: TODAY_ISO });
  assert.match(systemInstruction, /targetWeekday/);
  assert.match(systemInstruction, /2026-12-29/);

  const t12Session: TeachingSession = {
    id: 'ses_t12_sat',
    courseId: null,
    schoolId: 'sch_cd_dn',
    scheduleType: 'visiting',
    courseName: 'T12-GDMN',
    classCode: 'T12-GDMN',
    date: '2027-01-02',
    room: 'B201',
    shift: 'afternoon',
    startPeriod: 6,
    endPeriod: 9,
    periodCount: 4,
    startTime: '12:45',
    endTime: '16:05',
    status: 'scheduled',
    isStandalone: true,
  };

  // 3. Even if Gemini echoes newDate === matchDate alongside targetWeekday: 2, normalization resolves 2026-12-29
  const withWeekdayActions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'reschedule_session',
          session: {
            targetId: 'ses_t12_sat',
            courseName: 'T12-GDMN',
            matchDate: '2027-01-02',
            newDate: '2027-01-02',
            targetWeekday: 2,
            sameWeek: true,
            markOff: false,
            reschedule: true,
          },
        },
      ],
    },
    TODAY_ISO
  );
  assert.equal(withWeekdayActions.length, 1);
  assert.equal(withWeekdayActions[0].type, 'reschedule_session');
  assert.equal(withWeekdayActions[0].args.matchDate, '2027-01-02');
  assert.equal(withWeekdayActions[0].args.newDate, '2026-12-29');

  // 4. Fallback via rawCommand phrase "sang thứ 3 của tuần đó" when Gemini omitted targetWeekday
  const fromCommandActions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'reschedule_session',
          session: {
            targetId: 'ses_t12_sat',
            matchDate: '2027-01-02',
            newDate: '2027-01-02',
            markOff: false,
            reschedule: true,
          },
        },
      ],
    },
    TODAY_ISO,
    undefined,
    'đổi lịch dạy chiều thứ 7 ngày 2/1 sang thứ 3 của tuần đó'
  );
  assert.equal(fromCommandActions[0].type, 'reschedule_session');
  assert.equal(fromCommandActions[0].args.newDate, '2026-12-29');

  // Ensure "tuần sau" is NOT mistaken for same-week
  const nextWeekActions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'reschedule_session',
          session: {
            targetId: 'ses_t12_sat',
            matchDate: '2027-01-02',
            newDate: '2027-01-05',
            markOff: false,
            reschedule: true,
          },
        },
      ],
    },
    TODAY_ISO,
    undefined,
    'đổi lịch dạy chiều thứ 7 ngày 2/1 sang thứ 3 tuần sau'
  );
  assert.equal(nextWeekActions[0].type, 'reschedule_session');
  assert.equal(nextWeekActions[0].args.newDate, '2027-01-05');

  // 5. Preview resolves oldDate=2027-01-02 -> newDate=2026-12-29 even when matchDate was omitted
  const preview = computeRescheduleSessionPreview(
    {
      targetId: 'ses_t12_sat',
      targetWeekday: 2,
      markOff: false,
      reschedule: true,
    },
    SAMPLE_COURSES,
    [t12Session],
    TODAY_ISO
  );
  assert.equal(preview.target?.date, '2027-01-02');
  assert.equal(preview.resultingSession?.date, '2026-12-29');
  assert.equal(preview.isNoOp, false);
  assert.equal(preview.error, undefined);
});

test('Case 36b: Chặn xác nhận dời lịch khi ngày mới trùng ngày cũ và không đổi tiết/phòng (no-op)', () => {
  const t12Session: TeachingSession = {
    id: 'ses_t12_sat',
    courseId: null,
    schoolId: 'sch_cd_dn',
    scheduleType: 'visiting',
    courseName: 'T12-GDMN',
    classCode: 'T12-GDMN',
    date: '2027-01-02',
    room: 'B201',
    shift: 'afternoon',
    startPeriod: 6,
    endPeriod: 9,
    periodCount: 4,
    startTime: '12:45',
    endTime: '16:05',
    status: 'scheduled',
    isStandalone: true,
  };

  // Same date, same period, same room -> blocked as no-op
  const noOpPreview = computeRescheduleSessionPreview(
    {
      targetId: 'ses_t12_sat',
      matchDate: '2027-01-02',
      newDate: '2027-01-02',
      markOff: false,
      reschedule: true,
    },
    SAMPLE_COURSES,
    [t12Session],
    TODAY_ISO
  );
  assert.equal(noOpPreview.isNoOp, true);
  assert.ok(noOpPreview.error);
  assert.match(noOpPreview.error, /trùng với ngày cũ \(02\/01\/2027\)/);

  // Same date, DIFFERENT room -> allowed (valid room change)
  const roomChangePreview = computeRescheduleSessionPreview(
    {
      targetId: 'ses_t12_sat',
      matchDate: '2027-01-02',
      newDate: '2027-01-02',
      newRoom: 'C305',
      markOff: false,
      reschedule: true,
    },
    SAMPLE_COURSES,
    [t12Session],
    TODAY_ISO
  );
  assert.equal(roomChangePreview.isNoOp, false);
  assert.equal(roomChangePreview.error, undefined);
  assert.equal(roomChangePreview.resultingSession?.room, 'C305');

  // Verify AiAssistantSheet blocks confirm button & execution when isNoOp / error is set
  const aiSheetSrc = readRepoFile('src/components/AiAssistantSheet.tsx');
  assert.match(aiSheetSrc, /p\.isNoOp \|\| p\.error/);
  assert.match(aiSheetSrc, /Boolean\(rescheduleSessionPreview\.isNoOp\)/);
});

// ============================================================================
// NHÓM 15 — TẠO LỚP NHIỀU THỨ TRONG TUẦN & CHUẨN HÓA NGÀY BẮT ĐẦU "DD/MM"
// ============================================================================

test('Case 37: "tạo lớp 26ĐH học môn xử lý âm thanh học vào sáng t4 t6 từ ngày 15/2" (today=2026-12-18) -> đủ Thứ 4 & Thứ 6, Ca Sáng, startDate="2027-02-15"', () => {
  const todayDec18 = '2026-12-18';
  const rawCmd =
    'tạo lớp 26ĐH học môn xử lý âm thanh học vào sáng t4 t6 từ ngày 15/2';

  // 1. Date helper rolls past DD/MM in current year forward to next year (2027-02-15)
  assert.equal(normalizePartialDateToFutureISO('15/2', todayDec18), '2027-02-15');
  assert.equal(normalizePartialDateToFutureISO('15/02', todayDec18), '2027-02-15');
  assert.equal(normalizePartialDateToFutureISO('25/12', todayDec18), '2026-12-25');
  assert.equal(normalizePartialDateToFutureISO('15/2/2026', todayDec18), '2026-02-15');

  // 2. Weekday extraction catches all abbreviated Vietnamese weekdays without false positives
  assert.deepEqual(extractWeekdaysFromCommand(rawCmd), [3, 5]);
  assert.deepEqual(
    extractWeekdaysFromCommand('mở lớp 26ĐH môn Tin học vào chiều t2, t4, cn phòng T4'),
    [1, 3, 0]
  );

  // 3. System instruction includes weekdays/schedules & DD/MM future-year rule
  const { systemInstruction } = buildGeminiCommandSystemInstruction({
    today: todayDec18,
  });
  assert.match(systemInstruction, /weekdays/);
  assert.match(systemInstruction, /schedules/);
  assert.match(systemInstruction, /2027-02-15/);

  // 4A. Gemini returns full weekdays + partial startDate "15/2"
  const fullActions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'add_class',
          course: {
            className: '26ĐH',
            subjectName: 'Xử lý âm thanh',
            weekdays: [3, 5],
            schedules: [
              { dayOfWeek: 3, shift: 'morning' },
              { dayOfWeek: 5, shift: 'morning' },
            ],
            shift: 'morning',
            startDate: '15/2',
          },
        },
      ],
    },
    todayDec18,
    undefined,
    rawCmd
  );
  assert.equal(fullActions.length, 1);
  assert.equal(fullActions[0].type, 'add_class');
  assert.equal(fullActions[0].args.startDate, '2027-02-15');
  assert.deepEqual(fullActions[0].args.weekdays, [3, 5]);
  assert.equal(fullActions[0].args.schedules?.length, 2);

  // 4B. Even if Gemini dropped t4 (only returned dayOfWeek: 5) AND fell back to todayIso or past year 2026-02-15, rawCommand recovery fixes BOTH
  const recoveredActions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'add_class',
          course: {
            className: '26ĐH',
            subjectName: 'xử lý âm thanh',
            dayOfWeek: 5,
            shift: 'morning',
            startDate: '2026-12-18',
          },
        },
      ],
    },
    todayDec18,
    undefined,
    rawCmd
  );
  assert.equal(recoveredActions.length, 1);
  assert.equal(recoveredActions[0].type, 'add_class');
  assert.equal(recoveredActions[0].args.startDate, '2027-02-15');
  assert.deepEqual(recoveredActions[0].args.weekdays, [3, 5]);

  // 4C. If Gemini used Vietnamese 2..8 numbering (4 = Thứ 4, 6 = Thứ 6), convert cleanly to [3, 5] without phantom Thu 5/Thu 7
  const viNumberedActions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'add_class',
          course: {
            className: '26ĐH',
            subjectName: 'Xử lý âm thanh',
            schedules: [
              { dayOfWeek: 4, shift: 'morning' },
              { dayOfWeek: 6, shift: 'morning' },
            ],
            startDate: '15/2',
          },
        },
      ],
    },
    todayDec18,
    undefined,
    rawCmd
  );
  assert.equal(viNumberedActions[0].type, 'add_class');
  assert.deepEqual(viNumberedActions[0].args.weekdays, [3, 5]);
  assert.equal(viNumberedActions[0].args.startDate, '2027-02-15');

  // 5. computeAddClassPreview outputs both Thứ 4 & Thứ 6, Ca Sáng (Tiết 1–5), and startDate 2027-02-15 (HK2)
  const preview = computeAddClassPreview(recoveredActions[0].args, {
    subjects: SAMPLE_SUBJECTS,
    schools: SAMPLE_SCHOOLS,
    selectedSchoolId: 'sch_cd_dn',
    availableAcademicYears: ['2026-2027'],
    todayISO: todayDec18,
  });
  assert.equal(preview.startDate, '2027-02-15');
  assert.equal(preview.semester, 'hk2');
  assert.equal(preview.academicYear, '2026-2027');
  assert.deepEqual(preview.weekdays, [3, 5]);
  assert.equal(preview.scheduleSlots.length, 2);
  assert.equal(preview.weeklyScheduleSummary, 'Thứ 4, Thứ 6 · Ca Sáng · Tiết 1–5');

  // 6. Schedule generator produces real sessions on BOTH Wednesdays (2027-02-17) and Fridays (2027-02-19)
  const generated = generateSessions(
    {
      id: 'crs_26dh_xlat',
      schoolId: 'sch_cd_dn',
      scheduleType: 'fixed',
      name: preview.resolvedSubjName,
      classCode: preview.composedCode,
      academicYear: preview.academicYear,
      semester: preview.semester,
    },
    preview.startDate,
    10,
    preview.scheduleSlots.map((slot, idx) => ({
      id: `slot_${idx}`,
      dayOfWeek: slot.dayOfWeek,
      room: slot.room,
      shift: slot.periodDetails.shift,
      startPeriod: slot.periodDetails.startPeriod,
      endPeriod: slot.periodDetails.endPeriod,
      startTime: slot.periodDetails.startTime,
      endTime: slot.periodDetails.endTime,
      periodCount: slot.periodDetails.periodCount,
      startDate: preview.startDate,
    }))
  );
  assert.equal(generated.length, 2);
  assert.equal(generated[0].date, '2027-02-17'); // Wednesday (Thứ 4)
  assert.equal(generated[1].date, '2027-02-19'); // Friday (Thứ 6)

  // 7. Verify AiAssistantSheet wires scheduleSlots & weeklyScheduleSummary
  const aiSheetSrc = readRepoFile('src/components/AiAssistantSheet.tsx');
  assert.match(aiSheetSrc, /classPreview\.scheduleSlots\.map/);
  assert.match(aiSheetSrc, /classPreview\.weeklyScheduleSummary/);
});

test('Case 38: Dời lịch sang thứ X tuần sau/tuần tới ("Dời lịch chiều thứ 7 sang thứ 3 tuần sau") phải ra 2026-12-22 thay vì 2026-12-15', () => {
  const todayDec18 = '2026-12-18';
  const rawCmdNextTue = 'Dời lịch chiều thứ 7 sang thứ 3 tuần sau';

  // 1. Direct helper checks (reference 2026-12-19 Saturday -> Monday 2026-12-14 -> Next Monday 2026-12-21)
  assert.equal(resolveWeekdayInNextWeek('2026-12-19', 'thứ 3'), '2026-12-22');
  assert.equal(resolveWeekdayInNextWeek('2026-12-19', 2), '2026-12-22');
  assert.equal(resolveWeekdayInNextWeek('2026-12-19', 'thứ 5'), '2026-12-24');
  assert.equal(resolveWeekdayInNextWeek('2026-12-19', 'chủ nhật'), '2026-12-27');
  assert.equal(extractNextWeekDestinationWeekday(rawCmdNextTue)?.weekday, 2);
  assert.equal(
    extractNextWeekDestinationWeekday('đổi lịch dạy chiều thứ 7 ngày 2/1 sang thứ 3 của tuần đó'),
    undefined
  );

  // 2. Regression case: Gemini returns BOTH newDate='2026-12-22' AND targetWeekday=2 (previously corrupted to '2026-12-15')
  const validWithWeekday = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'reschedule_session',
          session: {
            targetId: 'ses_sat_1219',
            matchDate: '2026-12-19',
            newDate: '2026-12-22',
            targetWeekday: 2,
            markOff: false,
            reschedule: true,
          },
        },
      ],
    },
    todayDec18,
    undefined,
    rawCmdNextTue
  );
  assert.equal(validWithWeekday.length, 1);
  assert.equal(validWithWeekday[0].type, 'reschedule_session');
  assert.equal(validWithWeekday[0].args.matchDate, '2026-12-19');
  assert.equal(validWithWeekday[0].args.newDate, '2026-12-22');
  assert.equal(validWithWeekday[0].args.sameWeek, false);
  assert.equal(validWithWeekday[0].args.relativeWeek, 'next');

  // 3. Even if Gemini wrongly calculates sameWeek (newDate='2026-12-15', sameWeek=true), deterministic post-processing forces 2026-12-22
  const corruptedByAi = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'reschedule_session',
          session: {
            targetId: 'ses_sat_1219',
            matchDate: '2026-12-19',
            newDate: '2026-12-15',
            targetWeekday: 2,
            sameWeek: true,
            markOff: false,
            reschedule: true,
          },
        },
      ],
    },
    todayDec18,
    undefined,
    rawCmdNextTue
  );
  assert.equal(corruptedByAi[0].type, 'reschedule_session');
  assert.equal(corruptedByAi[0].args.newDate, '2026-12-22');
  assert.equal(corruptedByAi[0].args.sameWeek, false);
  assert.equal(corruptedByAi[0].args.relativeWeek, 'next');

  // 4. Same protection when Gemini routes through update_session intent instead of reschedule_session
  const viaUpdateIntent = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'update_session',
          session: {
            targetId: 'ses_sat_1219',
            matchDate: '2026-12-19',
            newDate: '2026-12-15',
            targetWeekday: 2,
          },
        },
      ],
    },
    todayDec18,
    undefined,
    rawCmdNextTue
  );
  assert.equal(viaUpdateIntent[0].type, 'reschedule_session');
  assert.equal(viaUpdateIntent[0].args.newDate, '2026-12-22');
  assert.equal(viaUpdateIntent[0].args.relativeWeek, 'next');

  // 5. Fallback via rawCommand when Gemini omits both newDate and targetWeekday
  const omittedNewDate = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'reschedule_session',
          session: {
            targetId: 'ses_sat_1219',
            matchDate: '2026-12-19',
            markOff: false,
            reschedule: true,
          },
        },
      ],
    },
    todayDec18,
    undefined,
    rawCmdNextTue
  );
  assert.equal(omittedNewDate[0].type, 'reschedule_session');
  assert.equal(omittedNewDate[0].args.newDate, '2026-12-22');

  // 6. Preview resolves target.date=2026-12-19 -> resultingSession.date=2026-12-22 even when matchDate & newDate are omitted
  const satSession: TeachingSession = {
    id: 'ses_sat_1219',
    courseId: null,
    schoolId: 'sch_cd_dn',
    scheduleType: 'visiting',
    courseName: 'T12-GDMN',
    classCode: 'T12-GDMN',
    date: '2026-12-19',
    room: 'B201',
    shift: 'afternoon',
    startPeriod: 6,
    endPeriod: 9,
    periodCount: 4,
    startTime: '12:45',
    endTime: '16:05',
    status: 'scheduled',
    isStandalone: true,
  };
  const nextWeekPreview = computeRescheduleSessionPreview(
    {
      targetId: 'ses_sat_1219',
      targetWeekday: 2,
      relativeWeek: 'next',
      markOff: false,
      reschedule: true,
    },
    SAMPLE_COURSES,
    [satSession],
    todayDec18
  );
  assert.equal(nextWeekPreview.target?.date, '2026-12-19');
  assert.equal(nextWeekPreview.resultingSession?.date, '2026-12-22');
  assert.equal(nextWeekPreview.isNoOp, false);
  assert.equal(nextWeekPreview.error, undefined);

  // 7. Also supports "tuần tới" phrasing
  const nextWeekToiActions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'reschedule_session',
          session: {
            targetId: 'ses_sat_1219',
            matchDate: '2026-12-19',
            markOff: false,
            reschedule: true,
          },
        },
      ],
    },
    todayDec18,
    undefined,
    'chuyển buổi chiều thứ 7 sang thứ 5 tuần tới'
  );
  assert.equal(nextWeekToiActions[0].type, 'reschedule_session');
  assert.equal(nextWeekToiActions[0].args.newDate, '2026-12-24');
  assert.equal(nextWeekToiActions[0].args.relativeWeek, 'next');
});

test('Case 39: Cửa sổ Trợ lý AI nổi lơ lửng tinh gọn (Draggable Floating Window) không chặn nền, bỏ quick chips/lời chào dài và thu gọn kích thước', () => {
  // 1. Mobile 360px viewport sizing (normal, compact height, minimized)
  const mobileVp = { width: 360, height: 640 };
  const mobileNormal = getFloatingPanelSize(mobileVp, { minimized: false, compactHeight: false });
  const mobileCompact = getFloatingPanelSize(mobileVp, { minimized: false, compactHeight: true });
  const mobileMin = getFloatingPanelSize(mobileVp, { minimized: true, compactHeight: false });
  assert.equal(mobileNormal.width, 336); // calc(100vw - 24px)
  assert.ok(mobileNormal.height <= 360 && mobileNormal.height >= 240);
  assert.ok(mobileCompact.height < mobileNormal.height);
  assert.equal(mobileMin.height, 48);

  // 2. Desktop viewport sizing (compact width 340-360, max height 410) + viewport clamping
  const desktopVp = { width: 1440, height: 900 };
  const desktopSize = getFloatingPanelSize(desktopVp, { minimized: false, compactHeight: false });
  assert.ok(desktopSize.width >= 340 && desktopSize.width <= 360);
  assert.ok(desktopSize.height <= 420);
  const clampedNegative = clampFloatingPosition({ x: -200, y: -150 }, desktopSize, desktopVp);
  assert.deepEqual(clampedNegative, { x: 8, y: 8 });
  const clampedOverflow = clampFloatingPosition({ x: 3000, y: 3000 }, desktopSize, desktopVp);
  assert.equal(clampedOverflow.x, desktopVp.width - desktopSize.width - 8);
  assert.equal(clampedOverflow.y, desktopVp.height - desktopSize.height - 8);

  const defaultMobilePos = getDefaultFloatingPosition(mobileNormal, mobileVp);
  assert.ok(defaultMobilePos.x >= 8 && defaultMobilePos.y >= 8);

  // 3. localStorage persistence for position & compact/translucent preferences
  const memStorage = createMemoryStorage();
  saveFloatingPosition({ x: 184, y: 92 }, memStorage);
  assert.deepEqual(loadSavedFloatingPosition(memStorage), { x: 184, y: 92 });

  saveFloatingPrefs({ compactHeight: true, translucent: true }, memStorage);
  assert.deepEqual(loadSavedFloatingPrefs(memStorage), {
    compactHeight: true,
    translucent: true,
  });

  // 4. Verify AiAssistantSheet markup wires compact non-blocking floating window, no quick chips or welcome message
  const aiSheetSrc = readRepoFile('src/components/AiAssistantSheet.tsx');
  assert.doesNotMatch(aiSheetSrc, /<BottomSheet\b/);
  assert.doesNotMatch(aiSheetSrc, /EXAMPLE_PROMPTS/);
  assert.doesNotMatch(aiSheetSrc, /Xin chào! Hãy nhập hoặc nói lệnh/);
  assert.match(aiSheetSrc, /useState<ChatEntry\[]>\(\[\]\)/);
  assert.match(aiSheetSrc, /pointer-events-none/);
  assert.match(aiSheetSrc, /pointerEvents:\s*'auto'/);
  assert.match(aiSheetSrc, /GripHorizontal/);
  assert.match(aiSheetSrc, /touchAction:\s*'none'/);
  assert.match(aiSheetSrc, /onPointerDown=\{handleHeaderPointerDown\}/);
  assert.match(aiSheetSrc, /onPointerMove=\{handleHeaderPointerMove\}/);
  assert.match(aiSheetSrc, /onPointerUp=\{finishHeaderDrag\}/);
  assert.match(aiSheetSrc, /aria-label="Thu gọn Trợ lý AI"/);
  assert.match(aiSheetSrc, /aria-label=\{compactHeight \? 'Mở rộng chiều cao cửa sổ' : 'Thu nhỏ chiều cao cửa sổ'\}/);
  assert.match(aiSheetSrc, /aria-label=\{isTranslucent \? 'Tắt độ trong suốt nhẹ' : 'Bật độ trong suốt nhẹ'\}/);
  assert.match(aiSheetSrc, /toggleVoiceInput/);
});

test('Case 40: Tách 2 vế câu dời lịch ("chiều thứ 7 tuần sau sang thứ 3 tuần kế tiếp" -> 26/12 -> 29/12) và chặn mở thẻ lỗi rỗng khi không tìm thấy buổi dạy', () => {
  const todayDec18 = '2026-12-18'; // Thứ 6

  // 1. splitRescheduleClauses + resolveSourceClauseInfo
  const split = splitRescheduleClauses(
    'đổi lịch chiều thứ 7 tuần sau sang thứ 3 tuần kế tiếp'
  );
  assert.equal(split.hasConnector, true);
  assert.match(split.sourceClause, /chieu thu 7 tuan sau/);
  assert.match(split.destClause, /^thu 3 tuan ke tiep/);

  const sourceInfo = resolveSourceClauseInfo(split.sourceClause, todayDec18);
  assert.equal(sourceInfo.date, '2026-12-26');
  assert.equal(sourceInfo.hasExplicitWeekModifier, true);
  assert.equal(sourceInfo.sourceShift, 'afternoon');

  // 2. normalizeParsedActions overrides wrong AI matchDate (2026-12-19) + stale targetId + wrong newDate (2026-12-15/22)
  const actions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'reschedule_session',
          session: {
            targetId: 'ses_sat_1219',
            matchDate: '2026-12-19',
            newDate: '2026-12-15',
            markOff: false,
            reschedule: true,
          },
        },
      ],
    },
    todayDec18,
    undefined,
    'đổi lịch chiều thứ 7 tuần sau sang thứ 3 tuần kế tiếp'
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'reschedule_session');
  assert.equal(actions[0].args.matchDate, '2026-12-26');
  assert.equal(actions[0].args.newDate, '2026-12-29');
  assert.equal(actions[0].args.sourceShift, 'afternoon');
  assert.equal(actions[0].args.targetId, undefined);
  assert.equal(actions[0].args.relativeWeek, 'next');
  assert.equal(actions[0].args.sameWeek, false);

  // 3. "tuần sau sang thứ 3 tuần đó" -> source 2026-12-26, destination 2026-12-22
  const sameWeekDestActions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'reschedule_session',
          session: {
            matchDate: '2026-12-19',
            newDate: '2026-12-15',
            markOff: false,
            reschedule: true,
          },
        },
      ],
    },
    todayDec18,
    undefined,
    'đổi lịch chiều thứ 7 tuần sau sang thứ 3 tuần đó'
  );
  assert.equal(sameWeekDestActions[0].type, 'reschedule_session');
  assert.equal(sameWeekDestActions[0].args.matchDate, '2026-12-26');
  assert.equal(sameWeekDestActions[0].args.newDate, '2026-12-22');
  assert.equal(sameWeekDestActions[0].args.sameWeek, true);

  // 4. Bare "chiều thứ 7 sang thứ 3 tuần sau" -> source 2026-12-19, destination 2026-12-22
  const bareSourceActions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'reschedule_session',
          session: {
            matchDate: '2026-12-19',
            newDate: '2026-12-15',
            markOff: false,
            reschedule: true,
          },
        },
      ],
    },
    todayDec18,
    undefined,
    'đổi lịch chiều thứ 7 sang thứ 3 tuần sau'
  );
  assert.equal(bareSourceActions[0].type, 'reschedule_session');
  assert.equal(bareSourceActions[0].args.matchDate, '2026-12-19');
  assert.equal(bareSourceActions[0].args.newDate, '2026-12-22');

  // 5. Preview disambiguates afternoon session on 2026-12-26 vs morning session on same day & schedules to 2026-12-29
  const morningDec26: TeachingSession = {
    id: 'ses_sat_1226_morning',
    courseId: 'crs_25dh7b',
    schoolId: 'sch_cd_dn',
    scheduleType: 'fixed',
    courseName: 'Lập trình web',
    classCode: '25ĐH7B',
    date: '2026-12-26',
    room: 'A101',
    shift: 'morning',
    startPeriod: 1,
    endPeriod: 4,
    periodCount: 4,
    startTime: '07:00',
    endTime: '10:20',
    status: 'scheduled',
    isStandalone: true,
  };
  const afternoonDec26: TeachingSession = {
    ...morningDec26,
    id: 'ses_sat_1226_afternoon',
    room: 'B204',
    shift: 'afternoon',
    startPeriod: 6,
    endPeriod: 9,
    startTime: '12:45',
    endTime: '16:05',
  };
  const preview = computeRescheduleSessionPreview(
    actions[0].args,
    SAMPLE_COURSES,
    [morningDec26, afternoonDec26],
    todayDec18
  );
  assert.equal(preview.target?.id, 'ses_sat_1226_afternoon');
  assert.equal(preview.target?.date, '2026-12-26');
  assert.equal(preview.resultingSession?.date, '2026-12-29');
  assert.equal(preview.error, undefined);

  // 6. Suppress empty red confirmation card when no session exists on 2026-12-26 (even if a session exists on 2026-12-19)
  const sat1219Only: TeachingSession = {
    ...afternoonDec26,
    id: 'ses_sat_1219',
    date: '2026-12-19',
  };
  const missingMsg = findMissingDeleteActionMessage(actions[0], {
    schools: SAMPLE_SCHOOLS,
    subjects: SAMPLE_SUBJECTS,
    courses: SAMPLE_COURSES,
    sessions: [sat1219Only],
    availableAcademicYears: ['2026-2027'],
    todayISO: todayDec18,
  });
  assert.ok(missingMsg);
  assert.match(missingMsg, /Không tìm thấy buổi dạy phù hợp/);
  assert.match(missingMsg, /26\/12\/2026/);
});

test('Case 41: "đánh dấu lịch sáng thứ 5 tuần này là đã dạy" (today=2026-12-18) -> mark_session_status (không gọi reschedule_session), date=2026-12-17, shift=morning, status=taught', () => {
  const todayDec18 = '2026-12-18'; // Thứ 6

  // 1. System prompt explicitly separates mark_session_status from reschedule_session
  const { systemInstruction } = buildGeminiCommandSystemInstruction({ today: todayDec18 });
  assert.match(systemInstruction, /mark_session_status/);
  assert.match(systemInstruction, /2026-12-17/);

  // 2. Deterministic status command detector catches "đánh dấu lịch sáng thứ 5 tuần này là đã dạy"
  const cmd = 'đánh dấu lịch sáng thứ 5 tuần này là đã dạy';
  const detected = detectSessionStatusCommand(cmd, todayDec18);
  assert.ok(detected);
  assert.equal(detected.date, '2026-12-17');
  assert.equal(detected.shift, 'morning');
  assert.equal(detected.status, 'taught');

  // 3. Even if Gemini wrongly classifies as reschedule_session moving 26ĐH1A-TKMH from 18/12 -> 17/12,
  // normalizeParsedActions forces mark_session_status with date: 2026-12-17, shift: morning, status: taught
  const overriddenFromReschedule = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'reschedule_session',
          session: {
            targetId: 'ses_fri_tkmh',
            classCode: '26ĐH1A-TKMH',
            courseName: 'Thiết kế minh họa',
            matchDate: '2026-12-18',
            newDate: '2026-12-17',
            markOff: false,
            reschedule: true,
          },
        },
      ],
    },
    todayDec18,
    undefined,
    cmd
  );
  assert.equal(overriddenFromReschedule.length, 1);
  assert.equal(overriddenFromReschedule[0].type, 'mark_session_status');
  assert.equal(overriddenFromReschedule[0].args.date, '2026-12-17');
  assert.equal(overriddenFromReschedule[0].args.shift, 'morning');
  assert.equal(overriddenFromReschedule[0].args.status, 'taught');
  assert.equal(overriddenFromReschedule[0].args.targetId, undefined);
  assert.equal(overriddenFromReschedule[0].args.classCode, undefined);

  // 4. Direct mark_session_status & update_session_status alias
  const directStatusActions = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'update_session_status',
          session: {
            date: '2026-12-17',
            shift: 'morning',
            status: 'taught',
          },
        },
      ],
    },
    todayDec18,
    undefined,
    cmd
  );
  assert.equal(directStatusActions.length, 1);
  assert.equal(directStatusActions[0].type, 'mark_session_status');
  assert.equal(directStatusActions[0].args.date, '2026-12-17');
  assert.equal(directStatusActions[0].args.shift, 'morning');
  assert.equal(directStatusActions[0].args.status, 'taught');

  // 5. Additional Vietnamese variants (taught / untaught / off) & shift preservation when "sang đã dạy" appears
  const afternoonToTaught = detectSessionStatusCommand(
    'chuyển buổi chiều thứ 5 tuần này sang đã dạy',
    todayDec18
  );
  assert.deepEqual(afternoonToTaught, {
    status: 'taught',
    date: '2026-12-17',
    shift: 'afternoon',
  });

  assert.equal(detectSessionStatusCommand('báo đã dạy sáng thứ 5', todayDec18)?.status, 'taught');
  assert.equal(detectSessionStatusCommand('đã hoàn thành buổi sáng thứ 5', todayDec18)?.status, 'taught');
  assert.equal(detectSessionStatusCommand('đánh dấu sáng thứ 5 chưa dạy', todayDec18)?.status, 'untaught');
  assert.equal(detectSessionStatusCommand('nghỉ dạy sáng thứ 5 không dạy bù', todayDec18)?.status, 'off');
  assert.equal(detectSessionStatusCommand('hủy luôn buổi sáng thứ 5', todayDec18)?.status, 'off');
  assert.equal(detectSessionStatusCommand('nghỉ dạy sáng thứ 5', todayDec18), null);

  // Commands containing "dời", "đổi sang ngày", "chuyển sang ngày" must NOT become mark_session_status
  assert.equal(
    detectSessionStatusCommand('đánh dấu nghỉ buổi dạy ngày 21/12/2026 môn Lập trình web và dời lịch', todayDec18),
    null
  );
  assert.equal(
    detectSessionStatusCommand('đổi sang ngày 20/12 buổi sáng thứ 5 đã dạy', todayDec18),
    null
  );
  assert.equal(
    detectSessionStatusCommand('chuyển sang ngày 20/12 buổi sáng thứ 5', todayDec18),
    null
  );

  // 6. Preview picks the exact Thursday morning (2026-12-17, Tiết 1-5) session rather than Friday or Thursday afternoon
  const thuMorning: TeachingSession = {
    id: 'ses_thu_morning',
    courseId: 'crs_25dh7b',
    schoolId: 'sch_cd_dn',
    scheduleType: 'fixed',
    courseName: 'Lập trình web',
    classCode: '25ĐH7B-LTW',
    date: '2026-12-17',
    room: 'A101',
    shift: 'morning',
    startPeriod: 1,
    endPeriod: 5,
    periodCount: 5,
    startTime: '07:00',
    endTime: '11:15',
    status: 'scheduled',
    isStandalone: false,
  };
  const thuAfternoon: TeachingSession = {
    ...thuMorning,
    id: 'ses_thu_afternoon',
    courseName: 'Cơ sở dữ liệu',
    classCode: '24CT1-CSDL',
    room: 'B202',
    shift: 'afternoon',
    startPeriod: 6,
    endPeriod: 9,
    periodCount: 4,
    startTime: '12:45',
    endTime: '16:05',
  };
  const friTkmh: TeachingSession = {
    ...thuMorning,
    id: 'ses_fri_tkmh',
    courseName: 'Thiết kế minh họa',
    classCode: '26ĐH1A-TKMH',
    date: '2026-12-18',
    room: 'C301',
  };

  const preview = computeMarkSessionStatusPreview(
    overriddenFromReschedule[0].args,
    [friTkmh, thuAfternoon, thuMorning],
    todayDec18
  );
  assert.equal(preview.target?.id, 'ses_thu_morning');
  assert.equal(preview.target?.date, '2026-12-17');
  assert.equal(preview.target?.shift, 'morning');
  assert.equal(preview.nextSessionStatus, 'completed');
  assert.equal(preview.afterLabel, 'Đã dạy');

  // If Thursday has no morning session, strict shift lookup must NOT fall back to Thursday afternoon
  const missingMorningMsg = findMissingDeleteActionMessage(overriddenFromReschedule[0], {
    schools: SAMPLE_SCHOOLS,
    subjects: SAMPLE_SUBJECTS,
    courses: SAMPLE_COURSES,
    sessions: [friTkmh, thuAfternoon],
    availableAcademicYears: ['2026-2027'],
    todayISO: todayDec18,
  });
  assert.ok(missingMorningMsg);
  assert.match(missingMorningMsg, /buổi sáng ngày 17\/12\/2026/);

  // 7. Verify UI confirmation card & App.tsx atomic persistence + Cloud Sync wiring
  const aiSheetSrc = readRepoFile('src/components/AiAssistantSheet.tsx');
  assert.match(aiSheetSrc, /Cập nhật trạng thái · Buổi dạy/);
  assert.match(aiSheetSrc, /onUpdateSessionStatus/);
  assert.match(aiSheetSrc, /→ \{markSessionStatusPreview\.afterLabel\}/);

  const appSrc = readRepoFile('src/App.tsx');
  assert.match(appSrc, /const handleUpdateSessionStatus = useCallback/);
  assert.match(appSrc, /onUpdateSessionStatus=\{handleUpdateSessionStatus\}/);
});

test('Case 42: AI Bot off-marking defaults to autoReschedule = true and skips conflicted makeup dates unless user explicitly cancels makeup', () => {
  const todayDec18 = '2026-12-18'; // Friday

  // 1. Pre-processor detects default auto-reschedule for all common off phrasings
  assert.deepEqual(
    detectAutoOffRescheduleCommand('cho nghỉ buổi sáng thứ 5 tuần này', todayDec18),
    {
      date: '2026-12-17',
      sourceShift: 'morning',
      markOff: true,
      reschedule: true,
    }
  );
  assert.deepEqual(
    detectAutoOffRescheduleCommand('cho nghỉ buổi chiều thứ 7', todayDec18),
    {
      date: '2026-12-19',
      sourceShift: 'afternoon',
      markOff: true,
      reschedule: true,
    }
  );
  assert.deepEqual(
    detectAutoOffRescheduleCommand('báo nghỉ lớp T12-GDMN ngày 19/12', todayDec18),
    {
      date: '2026-12-19',
      sourceShift: undefined,
      classCode: 'T12-GDMN',
      markOff: true,
      reschedule: true,
    }
  );

  // 2. Explicit opt-out phrases disable auto-reschedule and stay status-only ('off')
  for (const noMakeupCmd of [
    'cho nghỉ buổi sáng thứ 5 tuần này không dạy bù',
    'nghỉ không dạy bù buổi sáng thứ 5',
    'hủy luôn buổi sáng thứ 5',
  ]) {
    assert.equal(hasExplicitNoMakeupClause(noMakeupCmd), true);
    assert.equal(detectAutoOffRescheduleCommand(noMakeupCmd, todayDec18), null);
    const statusParsed = normalizeParsedActions(
      {
        actions: [
          {
            intent: 'reschedule_session',
            session: { matchDate: '2026-12-17', markOff: true, reschedule: false },
          },
        ],
      },
      todayDec18,
      undefined,
      noMakeupCmd
    );
    assert.equal(statusParsed.length, 1);
    assert.equal(statusParsed[0].type, 'mark_session_status');
    assert.equal(statusParsed[0].args.status, 'off');
  }

  // 3. Even if Gemini returns update_session / mark_session_status / reschedule_session(reschedule: false) / unknown,
  //    normalization forces reschedule_session with markOff: true, reschedule: true & no hallucinated newDate
  const cmdThuMorningOff = 'cho nghỉ buổi sáng thứ 5 tuần này';
  for (const rawPayload of [
    {
      intent: 'mark_session_status',
      session: { date: '2026-12-18', shift: 'morning', status: 'off', classCode: '26ĐH1A-TKMH' },
    },
    {
      intent: 'update_session',
      session: { date: '2026-12-17', shift: 'morning', status: 'off' },
    },
    {
      intent: 'reschedule_session',
      session: {
        matchDate: '2026-12-17',
        markOff: true,
        reschedule: false,
        newDate: '2026-12-20',
      },
    },
    { intent: 'unknown' },
  ]) {
    const normalized = normalizeParsedActions(
      { actions: [rawPayload] },
      todayDec18,
      undefined,
      cmdThuMorningOff
    );
    assert.equal(normalized.length, 1);
    assert.equal(normalized[0].type, 'reschedule_session');
    assert.equal(normalized[0].args.markOff, true);
    assert.equal(normalized[0].args.reschedule, true);
    assert.equal(normalized[0].args.matchDate, '2026-12-17');
    assert.equal(normalized[0].args.sourceShift, 'morning');
    assert.equal(normalized[0].args.newDate, undefined);
    assert.equal(normalized[0].args.classCode, undefined);
  }

  // 4. End-to-end auto-makeup calculation: Thursday 2026-12-17 -> off, auto-makeup added next week (2026-12-24)
  const courseThuMorning: Course = {
    id: 'crs_thu_morn',
    schoolId: 'sch_cd_dn',
    name: 'Thiết kế đồ họa',
    className: '26ĐH1A',
    classCode: '26ĐH1A-TKDH',
    academicYear: '2026-2027',
    semester: 'hk1',
    scheduleType: 'fixed',
    totalPeriods: 10,
    startDate: '2026-12-10',
    createdAt: '2026-12-01T00:00:00.000Z',
    weeklySlots: [
      {
        id: 'slot_thu_morn',
        dayOfWeek: 4, // Thursday
        shift: 'morning',
        startPeriod: 1,
        endPeriod: 5,
        periodCount: 5,
        startTime: '07:00',
        endTime: '11:15',
        room: 'B302',
      },
    ],
  };

  const baseSessions = generateSessions(
    courseThuMorning,
    courseThuMorning.startDate,
    courseThuMorning.totalPeriods,
    courseThuMorning.weeklySlots
  );
  assert.deepEqual(
    baseSessions.map((s) => s.date),
    ['2026-12-10', '2026-12-17']
  );

  const offAction = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'update_session',
          session: { date: '2026-12-17', shift: 'morning', status: 'off' },
        },
      ],
    },
    todayDec18,
    undefined,
    cmdThuMorningOff
  )[0];
  assert.equal(offAction.type, 'reschedule_session');

  const preview = computeRescheduleSessionPreview(
    offAction.args,
    [courseThuMorning],
    baseSessions,
    todayDec18
  );
  assert.equal(preview.target?.id, baseSessions[1].id);
  assert.equal(preview.target?.date, '2026-12-17');
  assert.equal(preview.markOff, true);
  assert.equal(preview.isAutoMakeup, true);
  assert.equal(preview.resultingSession?.date, '2026-12-24');
  assert.equal(preview.resultingSession?.shift, 'morning');
  assert.equal(preview.resultingSession?.startPeriod, 1);
  assert.equal(preview.resultingSession?.endPeriod, 5);
  assert.equal(preview.resultingSession?.room, 'B302');

  const execRes = markSessionOffWithReschedule({
    courses: [courseThuMorning],
    sessions: baseSessions,
    sessionId: preview.target!.id,
    mode: 'off_and_makeup',
    customMakeup: preview.customMakeup,
    checkConflicts: true,
  });
  assert.equal(execRes.ok, true);
  assert.equal(execRes.targetAfter?.status, 'off');
  assert.equal(execRes.targetAfter?.sessionNumber, undefined);
  assert.equal(execRes.resultingSession?.date, '2026-12-24');
  assert.equal(execRes.resultingSession?.isMakeup, true);
  assert.equal(execRes.resultingSession?.makeupForSessionId, preview.target!.id);

  // 5. Conflict skipping: if 2026-12-24 morning is occupied by another class, auto-makeup advances to 2026-12-31
  const blockerDec24: TeachingSession = {
    id: 'ses_blocker_dec24',
    courseId: 'crs_other',
    schoolId: 'sch_cd_dn',
    scheduleType: 'fixed',
    courseName: 'Môn khác',
    classCode: '26KH-MK',
    date: '2026-12-24',
    room: 'A105',
    shift: 'morning',
    startPeriod: 1,
    endPeriod: 5,
    periodCount: 5,
    startTime: '07:00',
    endTime: '11:15',
    status: 'scheduled',
    isStandalone: false,
  };
  const conflictSkipRes = markSessionOffWithReschedule({
    courses: [courseThuMorning],
    sessions: [...baseSessions, blockerDec24],
    sessionId: preview.target!.id,
    mode: 'off_and_makeup',
    checkConflicts: true,
  });
  assert.equal(conflictSkipRes.ok, true);
  assert.equal(conflictSkipRes.resultingSession?.date, '2026-12-31');
  assert.equal(conflictSkipRes.conflicts.length, 0);

  // 6. Verify confirmation card copy & atomic persistence + Cloud Sync wiring
  const aiSheetSrc = readRepoFile('src/components/AiAssistantSheet.tsx');
  assert.match(aiSheetSrc, /Nghỉ dạy · Buổi dạy/);
  assert.match(aiSheetSrc, /Buổi nghỉ:/);
  assert.match(aiSheetSrc, /→[\s\S]{0,150}Nghỉ dạy \(off\)/);
  assert.match(aiSheetSrc, /Lịch bù dự kiến:/);
  assert.match(aiSheetSrc, /Tự động xếp bù vào/);

  const appSrc = readRepoFile('src/App.tsx');
  assert.match(
    appSrc,
    /const commitMarkOffWithMakeup = useCallback[\s\S]*markSessionOffWithReschedule[\s\S]*applyAtomicStateMutation\([\s\S]*,\s*true\s*\)/
  );
});

// ============================================================================
// NHÓM 19 — ĐỔI MÃ MÔN HỌC (update_subject): TÁCH TARGET vs NEW CODE & SYNC LỚP
// ============================================================================

test('Case 43: Có môn s1 { name: "Thiết kế minh họa Illustrator", code: "TKMH" } -> "đổi mã môn TKMH thành TK26" và "đổi mã môn thiết kế minh họa Illustrator thành TK26" -> s1.code === "TK26" + đồng bộ lớp/buổi dạy', async () => {
  const s1: Subject = {
    id: 's1',
    name: 'Thiết kế minh họa Illustrator',
    code: 'TKMH',
    defaultPeriods: 45,
  };
  const linkedCourse: Course = {
    id: 'c_illustrator',
    schoolId: 'sch_cd_dn',
    subjectId: 's1',
    name: 'Thiết kế minh họa Illustrator',
    className: '26ĐH1A',
    classCode: '26ĐH1A-TKMH',
    academicYear: '2026-2027',
    semester: 'hk1',
    scheduleType: 'fixed',
    totalPeriods: 45,
    startDate: '2026-12-14',
    createdAt: '2026-12-01T00:00:00.000Z',
    weeklySlots: [],
  };
  const linkedSession: TeachingSession = {
    id: 'ses_illustrator_1',
    courseId: 'c_illustrator',
    schoolId: 'sch_cd_dn',
    scheduleType: 'fixed',
    courseName: 'Thiết kế minh họa Illustrator',
    classCode: '26ĐH1A-TKMH',
    date: '2026-12-21',
    room: 'P301',
    shift: 'morning',
    startPeriod: 1,
    endPeriod: 3,
    periodCount: 3,
    startTime: '07:00',
    endTime: '09:25',
    status: 'scheduled',
  };

  // 1. System prompt explicitly documents separated target lookup vs newCode fields
  const { systemInstruction } = buildGeminiCommandSystemInstruction({
    today: '2026-12-18',
    subjects: [s1],
  });
  assert.match(systemInstruction, /oldCode/);
  assert.match(systemInstruction, /newCode/);
  assert.match(systemInstruction, /targetSubject/);

  // 2. Deterministic parser handles both code-to-code & name-to-code commands
  assert.deepEqual(detectUpdateSubjectCodeCommand('đổi mã môn TKMH thành TK26'), {
    oldCode: 'TKMH',
    targetSubject: 'TKMH',
    newCode: 'TK26',
  });
  assert.deepEqual(
    detectUpdateSubjectCodeCommand('đổi mã môn thiết kế minh họa Illustrator thành TK26'),
    {
      targetSubject: 'thiết kế minh họa Illustrator',
      newCode: 'TK26',
    }
  );
  // Must not hijack class code changes ("mã lớp")
  assert.equal(detectUpdateSubjectCodeCommand('đổi mã lớp 26ĐH1A-TKMH thành 26ĐH1B-TKMH'), null);

  // 3. Normalization succeeds even when Gemini swaps shared `code` / puts code into `name` / misclassifies intent
  const cmdByCode = 'đổi mã môn TKMH thành TK26';
  for (const rawPayload of [
    {
      intent: 'update_subject',
      subject: { targetId: 's1', oldCode: 'TKMH', newCode: 'TK26', code: 'TK26' },
    },
    {
      intent: 'update_subject',
      subject: { code: 'TKMH', newCode: 'TK26' },
    },
    {
      intent: 'update_subject',
      subject: { targetId: 's1', code: 'TKMH', name: 'TK26' },
    },
    {
      intent: 'update_class',
      classData: { targetClassCode: 'TKMH', className: 'TK26' },
    },
    { intent: 'unknown' },
  ]) {
    const actions = normalizeParsedActions(
      { actions: [rawPayload] },
      '2026-12-18',
      undefined,
      cmdByCode
    );
    assert.equal(actions.length, 1);
    assert.equal(actions[0].type, 'update_subject');
    if (actions[0].type === 'update_subject') {
      assert.equal(actions[0].args.oldCode, 'TKMH');
      assert.equal(actions[0].args.newCode, 'TK26');
      assert.equal(actions[0].args.code, 'TK26');
      assert.equal(actions[0].args.name, undefined);

      const draft = computeUpdateSubjectDraft(actions[0].args, [s1]);
      assert.equal(draft.target?.id, 's1');
      assert.equal(draft.name, 'Thiết kế minh họa Illustrator');
      assert.equal(draft.code, 'TK26');
      assert.equal(draft.periods, '45');
    }
  }

  // 4. Command by full/partial subject name (including decomposed "hoạ" Unicode)
  const cmdByName = 'đổi mã môn thiết kế minh hoạ illustrator thành tk26';
  const nameAction = normalizeParsedActions(
    {
      actions: [
        {
          intent: 'update_subject',
          subject: {
            targetSubject: 'thiết kế minh hoạ illustrator',
            newCode: 'tk26',
            name: 'TK26',
          },
        },
      ],
    },
    '2026-12-18',
    undefined,
    cmdByName
  )[0];
  assert.equal(nameAction.type, 'update_subject');
  if (nameAction.type === 'update_subject') {
    const draft = computeUpdateSubjectDraft(nameAction.args, [s1]);
    assert.equal(draft.target?.id, 's1');
    assert.equal(draft.name, 'Thiết kế minh họa Illustrator');
    assert.equal(draft.code, 'TK26');
  }

  // Also partial match: "đổi mã môn thiết kế illustrator thành TK26"
  const resolvedPartial = resolveTargetSubject([s1], undefined, 'thiết kế illustrator');
  assert.equal(resolvedPartial?.id, 's1');

  // Preview text displays Mã môn: TKMH → TK26
  const previewTitle = describeSingleActionPreview({
    type: 'update_subject',
    args: {
      targetId: 's1',
      subjectId: 's1',
      targetName: 'Thiết kế minh họa Illustrator',
      oldCode: 'TKMH',
      newCode: 'TK26',
      code: 'TK26',
    },
  });
  assert.match(previewTitle, /Mã môn: TKMH → TK26/);

  // 5. Execute shared updateSubject logic (id priority + fallback by oldCode), verify linked course/session + persistence
  const initialData: AppData = {
    version: 1,
    schools: SAMPLE_SCHOOLS,
    subjects: [s1],
    courses: [linkedCourse],
    sessions: [linkedSession],
    academicYears: ['2026-2027'],
  };

  // Both by id/subjectId + newCode and by oldCode + newCode alone
  const resById = applySubjectUpdateInAppData(initialData, {
    id: 's1',
    subjectId: 's1',
    oldCode: 'TKMH',
    newCode: 'tk26 ',
    code: 'tk26 ',
    name: 'Thiết kế minh họa Illustrator',
    defaultPeriods: 45,
  });
  assert.equal(resById.ok, true);
  assert.equal(resById.oldCode, 'TKMH');
  assert.equal(resById.codeChanged, true);
  assert.equal(resById.syncedClassCount, 1);
  assert.equal(resById.nextData.subjects[0].id, 's1');
  assert.equal(resById.nextData.subjects[0].code, 'TK26');
  assert.equal(resById.nextData.courses[0].classCode, '26ĐH1A-TK26');
  assert.equal(resById.nextData.sessions[0].classCode, '26ĐH1A-TK26');

  const resByOldCode = applySubjectUpdateInAppData(initialData, {
    oldCode: 'TKMH',
    newCode: 'TK26',
  });
  assert.equal(resByOldCode.ok, true);
  assert.equal(resByOldCode.nextData.subjects[0].code, 'TK26');
  assert.equal(resByOldCode.nextData.courses[0].classCode, '26ĐH1A-TK26');

  // Verify localStorage + Cloud payload persistence
  const prevLS = (globalThis as { localStorage?: Storage }).localStorage;
  const memStorage = createMemoryStorage();
  (globalThis as { localStorage: Storage }).localStorage = memStorage;
  try {
    await saveAppDataAuto(resById.nextData, null);
    const reloaded = loadAppData();
    assert.equal(reloaded.subjects.find((s) => s.id === 's1')?.code, 'TK26');
    assert.equal(reloaded.courses[0].classCode, '26ĐH1A-TK26');
  } finally {
    if (prevLS) {
      (globalThis as { localStorage: Storage }).localStorage = prevLS;
    } else {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  }

  const cloudPayload = buildCloudSchedulePayload(resById.nextData, 'client_test_update_subj');
  assert.equal(cloudPayload.subjects.find((s) => s.id === 's1')?.code, 'TK26');
  assert.equal(cloudPayload.courses[0].classCode, '26ĐH1A-TK26');

  // 6. Verify confirmation UI card & App handler wiring
  const aiSheetSrc = readRepoFile('src/components/AiAssistantSheet.tsx');
  assert.match(aiSheetSrc, /Cập nhật · Môn học/);
  assert.match(aiSheetSrc, /Mã môn:\s*\{updateSubjectPreview\.target\.code \|\| 'Chưa có'\}\s*→/);
  assert.match(aiSheetSrc, /subjectId:\s*target\.id[\s\S]*newCode:\s*cleanCode/);

  const appSrc = readRepoFile('src/App.tsx');
  assert.match(
    appSrc,
    /const handleUpdateSubject = useCallback[\s\S]*applySubjectUpdateInAppData\(latestDataRef\.current, updated\)[\s\S]*persistLocalAndCloudImmediate\(nextData, nextHash\)/
  );
});

test('Tab 2 default semester helper & session-scoped filter persistence', () => {
  // Month 8..12 & month 1 -> hk1
  assert.equal(getCurrentSemester(new Date(2026, 7, 15)), 'hk1'); // Aug
  assert.equal(getCurrentSemester(new Date(2026, 11, 19)), 'hk1'); // Dec
  assert.equal(getCurrentSemester(new Date(2027, 0, 10)), 'hk1'); // Jan

  // Month 2..6 -> hk2
  assert.equal(getCurrentSemester(new Date(2027, 1, 1)), 'hk2'); // Feb
  assert.equal(getCurrentSemester(new Date(2027, 4, 20)), 'hk2'); // May
  assert.equal(getCurrentSemester(new Date(2027, 5, 30)), 'hk2'); // Jun

  // Month 7 -> summer
  assert.equal(getCurrentSemester(new Date(2027, 6, 15)), 'summer'); // Jul

  // isCurrent flag overrides month inference
  assert.equal(
    getCurrentSemester(new Date(2026, 11, 19), [
      { semester: 'hk1', isCurrent: false },
      { semester: 'hk2', isCurrent: true },
    ]),
    'hk2'
  );

  // Session storage keeps manual changes within session, while localStorage doesn't override cold launch
  const prevLS = (globalThis as { localStorage?: Storage }).localStorage;
  const prevSS = (globalThis as { sessionStorage?: Storage }).sessionStorage;
  const memLS = createMemoryStorage();
  const memSS = createMemoryStorage();
  (globalThis as { localStorage: Storage }).localStorage = memLS;
  (globalThis as { sessionStorage: Storage }).sessionStorage = memSS;
  try {
    savePersistedUIState({
      activeTab: 'courses',
      calendarMode: 'week',
      weekStart: '2026-12-14',
      monthKey: '2026-12',
      selectedDate: '2026-12-19',
      selectedCourseId: null,
      courseYearFilter: 'all',
      courseSemesterFilter: 'all',
      statYear: '2026-2027',
      statSemester: 'hk1',
    });

    const loadedUI = loadPersistedUIState();
    assert.equal(loadedUI.statSemester, 'hk1');
    assert.equal(loadedUI.courseYearFilter, undefined);
    assert.equal(loadedUI.courseSemesterFilter, undefined);

    saveSessionCourseFilters({
      courseYearFilter: '2026-2027',
      courseSemesterFilter: 'all',
    });
    assert.deepEqual(loadSessionCourseFilters(), {
      courseYearFilter: '2026-2027',
      courseSemesterFilter: 'all',
    });

    clearSessionCourseFilters();
    assert.deepEqual(loadSessionCourseFilters(), {});
  } finally {
    if (prevLS) (globalThis as { localStorage: Storage }).localStorage = prevLS;
    else delete (globalThis as { localStorage?: Storage }).localStorage;
    if (prevSS) (globalThis as { sessionStorage: Storage }).sessionStorage = prevSS;
    else delete (globalThis as { sessionStorage?: Storage }).sessionStorage;
  }

  const coursesTabSrc = readRepoFile('src/components/CoursesTab.tsx');
  assert.match(coursesTabSrc, /Tất cả học kỳ/);
  assert.match(coursesTabSrc, /onSemesterFilterChange\('all'\)/);
});

test('Off-makeup pending flow: mark off without makeup date, then schedule makeup later', () => {
  const course: Course = {
    id: 'c_pending_test',
    schoolId: 'sch_1',
    scheduleType: 'fixed',
    name: 'Lập trình Web',
    classCode: '26ĐH1A-LPW',
    academicYear: '2026-2027',
    semester: 'hk1',
    startDate: '2026-12-21',
    totalPeriods: 10,
    weeklySlots: [
      {
        id: 'sl_1',
        dayOfWeek: 1,
        room: 'A101',
        shift: 'morning',
        startPeriod: 1,
        endPeriod: 5,
        startTime: '07:30',
        endTime: '11:00',
        periodCount: 5,
      },
    ],
    createdAt: '2026-12-01T00:00:00.000Z',
  };

  const initialSessions = generateSessions(course, course.startDate, course.totalPeriods, course.weeklySlots);
  assert.equal(initialSessions.length, 2);

  // 1. Mark session 1 off WITHOUT makeup date -> makeupStatus: 'pending', no new session added
  const pendingRes = markSessionOffWithReschedule({
    courses: [course],
    sessions: initialSessions,
    sessionId: initialSessions[0].id,
    mode: 'off_pending',
    checkConflicts: false,
  });
  assert.equal(pendingRes.ok, true);
  assert.equal(pendingRes.action, 'off_pending');
  assert.equal(pendingRes.sessions.length, 2);
  const offPending = pendingRes.sessions.find((s) => s.id === initialSessions[0].id)!;
  assert.equal(offPending.status, 'off');
  assert.equal(offPending.makeupStatus, 'pending');
  assert.equal(offPending.makeupSessionId, undefined);
  assert.equal(offPending.makeupDate, undefined);
  assert.equal(offPending.cumulativePeriods, undefined);
  const remainingActive = pendingRes.sessions.find((s) => s.id === initialSessions[1].id)!;
  assert.equal(remainingActive.sessionNumber, 1);
  assert.equal(remainingActive.cumulativePeriods, 5);

  // 2. Schedule makeup later ("Xếp bù") on that pending off session -> status transitions 'pending' -> 'manual' with makeupDate
  const makeupRes = markSessionOffWithReschedule({
    courses: [course],
    sessions: pendingRes.sessions,
    sessionId: offPending.id,
    mode: 'off_and_makeup',
    customMakeup: {
      date: '2027-01-05',
      room: 'B202',
      shift: 'afternoon',
      startPeriod: 6,
      endPeriod: 10,
      periodCount: 5,
      startTime: '13:00',
      endTime: '16:30',
    },
    checkConflicts: true,
  });
  assert.equal(makeupRes.ok, true);
  assert.equal(makeupRes.action, 'off_and_makeup');
  assert.equal(makeupRes.sessions.length, 3);
  assert.ok(makeupRes.resultingSession);
  assert.equal(makeupRes.resultingSession.date, '2027-01-05');
  assert.equal(makeupRes.resultingSession.isMakeup, true);
  assert.equal(makeupRes.resultingSession.makeupForSessionId, offPending.id);

  const updatedOff = makeupRes.sessions.find((s) => s.id === offPending.id)!;
  assert.equal(updatedOff.status, 'off');
  assert.equal(updatedOff.makeupStatus, 'manual');
  assert.equal(updatedOff.makeupDate, '2027-01-05');
  assert.equal(updatedOff.makeupSessionId, makeupRes.resultingSession.id);

  // 3. Restoring the off session removes the linked un-taught makeup session and clears makeup flags
  const restored = restoreOffSession(course, makeupRes.sessions, offPending.id);
  assert.equal(restored.length, 2);
  const restoredTarget = restored.find((s) => s.id === offPending.id)!;
  assert.equal(restoredTarget.status, 'scheduled');
  assert.equal(restoredTarget.makeupStatus, undefined);
  assert.equal(restoredTarget.makeupSessionId, undefined);
  assert.equal(restoredTarget.makeupDate, undefined);

  // 4. Verify UI components contain required pending-makeup labels and buttons
  const offSheetSrc = readRepoFile('src/components/OffMakeupSheet.tsx');
  assert.match(offSheetSrc, /Chưa xếp lịch bù \(cập nhật sau\)/);
  assert.match(offSheetSrc, /Để trống/);

  const sessionCardSrc = readRepoFile('src/components/SessionCard.tsx');
  assert.match(sessionCardSrc, /Chờ xếp bù/);
  assert.match(sessionCardSrc, /Xếp bù/);

  const sessionTableSrc = readRepoFile('src/components/SessionTable.tsx');
  assert.match(sessionTableSrc, /Chờ xếp bù/);
  assert.match(sessionTableSrc, /Xếp bù/);

  const editSheetSrc = readRepoFile('src/components/EditSessionSheet.tsx');
  assert.match(editSheetSrc, /Chờ xếp bù/);
  assert.match(editSheetSrc, /Xếp bù/);
});

test('Firebase runtime config override: parse snippet, save/load priority over env, reinitialize, and clear', async () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const store = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, val: string) => {
      store.set(key, val);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
  (globalThis as { window?: unknown }).window = { localStorage: mockLocalStorage };

  try {
    // 1. Parse JS firebaseConfig snippet pasted from Firebase Console
    const jsSnippet = `
      const firebaseConfig = {
        apiKey: "AIzaSyTestKey123",
        authDomain: "lgd-test.firebaseapp.com",
        projectId: "lgd-test",
        storageBucket: "lgd-test.firebasestorage.app",
        appId: "1:999:web:abc123",
        ownerUid: "uid_owner_test"
      };
    `;
    const parsedJs = parseFirebaseConfigSnippet(jsSnippet);
    assert.ok(parsedJs);
    assert.equal(parsedJs.apiKey, 'AIzaSyTestKey123');
    assert.equal(parsedJs.authDomain, 'lgd-test.firebaseapp.com');
    assert.equal(parsedJs.projectId, 'lgd-test');
    assert.equal(parsedJs.appId, '1:999:web:abc123');
    assert.equal(parsedJs.ownerUid, 'uid_owner_test');

    // 2. Parse JSON snippet
    const parsedJson = parseFirebaseConfigSnippet(
      '{"apiKey":"k2","authDomain":"d2","projectId":"p2","appId":"a2"}'
    );
    assert.deepEqual(parsedJson, {
      apiKey: 'k2',
      authDomain: 'd2',
      projectId: 'p2',
      appId: 'a2',
    });

    // 3. Save override into localStorage and prioritize over env
    saveFirebaseConfigOverride({
      apiKey: parsedJs.apiKey!,
      authDomain: parsedJs.authDomain!,
      projectId: parsedJs.projectId!,
      appId: parsedJs.appId!,
      ownerUid: parsedJs.ownerUid,
    });
    assert.ok(store.has(FIREBASE_CONFIG_OVERRIDE_KEY));

    const resolved = getFirebaseConfig();
    assert.equal(resolved.source, 'localStorage');
    assert.equal(resolved.apiKey, 'AIzaSyTestKey123');
    assert.equal(resolved.projectId, 'lgd-test');
    assert.equal(resolved.ownerUid, 'uid_owner_test');

    // 4. Reinitialize Firebase dynamically in runtime
    const configuredAfterSave = await reinitializeFirebase();
    assert.equal(configuredAfterSave, true);

    // 5. Reset to default clears override
    clearFirebaseConfigOverride();
    assert.equal(store.has(FIREBASE_CONFIG_OVERRIDE_KEY), false);
    await reinitializeFirebase();

    // 6. Verify SettingsTab & cloudSync source wiring
    const settingsSrc = readRepoFile('src/components/SettingsTab.tsx');
    assert.match(settingsSrc, /Cấu hình Firebase \(Cloud Sync\)/);
    assert.match(settingsSrc, /Lưu cấu hình/);
    assert.match(settingsSrc, /Khôi phục mặc định/);

    const cloudSyncSrc = readRepoFile('src/utils/cloudSync.ts');
    assert.match(cloudSyncSrc, /getFirebaseConfig/);
  } finally {
    await reinitializeFirebase().catch(() => {});
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }
});


