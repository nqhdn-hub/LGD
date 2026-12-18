import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { AppData, Course, School, Subject, TeachingSession } from '../src/types/schedule';
import { parseAcademicYearInput } from '../src/utils/academic';
import {
  buildScheduleDateNavigationReply,
  computeAddClassPreview,
  computeAddSessionPreview,
  computeAddSubjectDraft,
  computeDeleteSessionPreview,
  computeUpdateClassPreview,
  computeUpdateSubjectDraft,
  resolveTargetSchool,
  resolveTargetSubject,
} from '../src/utils/aiHelpers';
import { getWeekStartMonday } from '../src/utils/date';
import {
  buildGeminiCommandSystemInstruction,
  describeSingleActionPreview,
  GEMINI_FALLBACK_MODELS,
  GEMINI_RETRY_DELAYS_MS,
  normalizeParsedActions,
  parseCommandWithGeminiRest,
} from '../src/utils/geminiCommand';
import { loadAppData, saveAppDataAuto } from '../src/utils/storage';
import { normalizeSearchText } from '../src/utils/string';
import { mergeSubjectsWithLocal } from '../src/utils/subjects';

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
