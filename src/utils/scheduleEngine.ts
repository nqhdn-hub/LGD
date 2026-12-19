import type { Course, TeachingSession, WeeklySlot } from '../types/schedule';
import { inferAcademicTerm } from './academic';
import { detectConflicts, type ScheduleConflict } from './conflicts';
import { addDays, getCurrentMinutes, getDayOfWeek, getTodayISO, timeToMinutes } from './date';
import { getPeriodRangeDetails, inferShiftFromPeriod, PERIOD_MAP, SHIFT_MAP } from './periods';

export function createId(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function sortSessions(sessions: TeachingSession[]): TeachingSession[] {
  return [...sessions].sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    if (a.startTime !== b.startTime) return a.startTime.localeCompare(b.startTime);
    if (a.startPeriod !== b.startPeriod) return a.startPeriod - b.startPeriod;
    return a.id.localeCompare(b.id);
  });
}

function buildTrimmedSlotTime(slot: WeeklySlot, periodCount: number) {
  const startPeriod = slot.startPeriod;
  const endPeriod = Math.min(14, startPeriod + periodCount - 1);
  const defaultFullEnd = PERIOD_MAP[slot.endPeriod]?.end;
  const endTime =
    periodCount === slot.periodCount && slot.endTime && slot.endTime !== defaultFullEnd
      ? slot.endTime
      : PERIOD_MAP[endPeriod]?.end ?? slot.endTime;

  return {
    startPeriod,
    endPeriod,
    periodCount,
    startTime: slot.startTime,
    endTime,
    shift: slot.shift ?? inferShiftFromPeriod(startPeriod),
  };
}

/**
 * Generates sessions starting at `startDate` matching `weeklySlots` until `targetPeriods` are fulfilled.
 */
export function generateSessions(
  course: Pick<
    Course,
    'id' | 'schoolId' | 'scheduleType' | 'name' | 'classCode' | 'academicYear' | 'semester'
  >,
  startDate: string,
  targetPeriods: number,
  weeklySlots: WeeklySlot[],
  maxDays = 730
): TeachingSession[] {
  if (targetPeriods <= 0 || weeklySlots.length === 0) return [];

  const slotsByDay = new Map<number, WeeklySlot[]>();
  for (const slot of weeklySlots) {
    const list = slotsByDay.get(slot.dayOfWeek) ?? [];
    list.push(slot);
    slotsByDay.set(slot.dayOfWeek, list);
  }
  for (const [, list] of slotsByDay) {
    list.sort((a, b) => a.startPeriod - b.startPeriod);
  }

  const generated: TeachingSession[] = [];
  let remaining = targetPeriods;
  let currentDate = startDate;
  let dayCount = 0;

  while (remaining > 0 && dayCount < maxDays) {
    const dow = getDayOfWeek(currentDate);
    const daySlots = slotsByDay.get(dow);

    if (daySlots && daySlots.length > 0) {
      for (const slot of daySlots) {
        if (remaining <= 0) break;
        if (slot.startDate && currentDate < slot.startDate) continue;
        if (slot.endDate && currentDate > slot.endDate) continue;
        const slotPeriods = Math.max(1, slot.periodCount);
        const take = Math.min(slotPeriods, remaining);
        const timing = buildTrimmedSlotTime(slot, take);

        generated.push({
          id: createId('ses'),
          courseId: course.id,
          schoolId: course.schoolId,
          scheduleType: course.scheduleType,
          courseName: course.name,
          classCode: course.classCode,
          academicYear: course.academicYear,
          semester: course.semester,
          date: currentDate,
          room: slot.room,
          shift: timing.shift,
          startPeriod: timing.startPeriod,
          endPeriod: timing.endPeriod,
          periodCount: timing.periodCount,
          startTime: timing.startTime,
          endTime: timing.endTime,
          status: 'scheduled',
        });

        remaining -= take;
      }
    }

    currentDate = addDays(currentDate, 1);
    dayCount++;
  }

  return generated;
}

/**
 * Finds the next matching weekday date strictly AFTER `afterDate` using course weeklySlots.
 */
export function findNextSlotAfterDate(
  afterDate: string,
  weeklySlots: WeeklySlot[]
): { date: string; room?: string } {
  if (!weeklySlots || weeklySlots.length === 0) {
    return { date: addDays(afterDate, 7) };
  }
  const slotMap = new Map<number, WeeklySlot>();
  for (const s of weeklySlots) {
    if (!slotMap.has(s.dayOfWeek)) slotMap.set(s.dayOfWeek, s);
  }

  let candidate = addDays(afterDate, 1);
  for (let i = 0; i < 14; i++) {
    const match = slotMap.get(getDayOfWeek(candidate));
    if (match) {
      return { date: candidate, room: match.room };
    }
    candidate = addDays(candidate, 1);
  }
  return { date: addDays(afterDate, 7) };
}

/**
 * Recalculates session numbering & cumulative periods for a course.
 * When `rebalanceLast` is true, adjusts the trailing active session(s) so sum matches `course.totalPeriods` 100%.
 */
export function recalculateCourseSessions(
  course: Course,
  allSessions: TeachingSession[],
  rebalanceLast = false
): TeachingSession[] {
  const otherSessions = allSessions.filter((s) => s.courseId !== course.id);
  let courseSessions = sortSessions(allSessions.filter((s) => s.courseId === course.id));

  if (rebalanceLast) {
    const activeSessions = courseSessions.filter((s) => s.status !== 'off');
    const currentSum = activeSessions.reduce((acc, s) => acc + s.periodCount, 0);
    let diff = course.totalPeriods - currentSum;

    if (diff < 0) {
      // Need to trim from the end backwards
      let toRemove = Math.abs(diff);
      const idsToDelete = new Set<string>();
      const adjustments = new Map<string, Partial<TeachingSession>>();

      for (let i = activeSessions.length - 1; i >= 0 && toRemove > 0; i--) {
        const ses = activeSessions[i];
        if (ses.periodCount <= toRemove) {
          idsToDelete.add(ses.id);
          toRemove -= ses.periodCount;
        } else {
          const newCount = ses.periodCount - toRemove;
          const details = getPeriodRangeDetails(ses.startPeriod, ses.startPeriod + newCount - 1);
          adjustments.set(ses.id, {
            periodCount: newCount,
            endPeriod: details.endPeriod,
            endTime: details.endTime,
          });
          toRemove = 0;
        }
      }

      courseSessions = courseSessions
        .filter((s) => !idsToDelete.has(s.id))
        .map((s) => (adjustments.has(s.id) ? { ...s, ...adjustments.get(s.id) } : s));
    } else if (diff > 0) {
      // Add deficit to last active session if within its shift max period; else append extra session(s)
      const lastActive = activeSessions[activeSessions.length - 1];
      if (lastActive) {
        const maxShiftEnd = lastActive.startPeriod <= 5 ? 5 : lastActive.startPeriod <= 10 ? 10 : 14;
        const canExtend = Math.max(0, maxShiftEnd - lastActive.endPeriod);
        if (canExtend > 0) {
          const addHere = Math.min(canExtend, diff);
          const newEnd = lastActive.endPeriod + addHere;
          const details = getPeriodRangeDetails(lastActive.startPeriod, newEnd);
          courseSessions = courseSessions.map((s) =>
            s.id === lastActive.id
              ? {
                  ...s,
                  endPeriod: details.endPeriod,
                  periodCount: details.periodCount,
                  endTime: details.endTime,
                }
              : s
          );
          diff -= addHere;
        }
      }

      if (diff > 0) {
        const latestDate = courseSessions[courseSessions.length - 1]?.date ?? course.startDate;
        const startMakeup = addDays(latestDate, 1);
        const extra =
          course.weeklySlots.length > 0
            ? generateSessions(course, startMakeup, diff, course.weeklySlots)
            : [
                {
                  id: createId('ses'),
                  courseId: course.id,
                  schoolId: course.schoolId,
                  scheduleType: course.scheduleType,
                  courseName: course.name,
                  classCode: course.classCode,
                  academicYear: course.academicYear,
                  semester: course.semester,
                  date: addDays(latestDate, 7),
                  room: lastActive?.room ?? '',
                  shift: lastActive?.shift ?? 'morning',
                  startPeriod: lastActive?.startPeriod ?? 1,
                  endPeriod: Math.min(14, (lastActive?.startPeriod ?? 1) + diff - 1),
                  periodCount: diff,
                  startTime: PERIOD_MAP[lastActive?.startPeriod ?? 1]?.start ?? '07:30',
                  endTime:
                    PERIOD_MAP[Math.min(14, (lastActive?.startPeriod ?? 1) + diff - 1)]?.end ??
                    '11:00',
                  status: 'scheduled' as const,
                  isMakeup: true,
                },
              ];
        courseSessions = sortSessions([...courseSessions, ...extra]);
      }
    }
  }

  let runningNumber = 0;
  let runningPeriods = 0;

  const numbered = courseSessions.map((s) => {
    if (s.status === 'off') {
      return {
        ...s,
        sessionNumber: undefined,
        cumulativePeriods: undefined,
      };
    }
    runningNumber += 1;
    runningPeriods += s.periodCount;
    return {
      ...s,
      sessionNumber: runningNumber,
      cumulativePeriods: runningPeriods,
    };
  });

  return sortSessions([...otherSessions, ...numbered]);
}

export function rescheduleCourseFromDate(
  course: Course,
  allSessions: TeachingSession[],
  effectiveDate: string,
  newWeeklySlots: WeeklySlot[]
): { updatedCourse: Course; updatedSessions: TeachingSession[] } {
  const otherSessions = allSessions.filter((s) => s.courseId !== course.id);
  const keptSessions = sortSessions(
    allSessions.filter((s) => s.courseId === course.id && s.date < effectiveDate)
  );

  const keptActivePeriods = keptSessions
    .filter((s) => s.status !== 'off')
    .reduce((acc, s) => acc + s.periodCount, 0);

  const remaining = Math.max(0, course.totalPeriods - keptActivePeriods);
  const newGenerated = generateSessions(course, effectiveDate, remaining, newWeeklySlots);

  const updatedCourse: Course = {
    ...course,
    weeklySlots: newWeeklySlots,
  };

  const merged = [...otherSessions, ...keptSessions, ...newGenerated];
  const updatedSessions = recalculateCourseSessions(updatedCourse, merged, false);

  return { updatedCourse, updatedSessions };
}

export interface CustomMakeupOption {
  date: string;
  room: string;
  shift: TeachingSession['shift'];
  startPeriod: number;
  endPeriod: number;
  periodCount: number;
  startTime: string;
  endTime: string;
}

export function getProjectedAutoMakeup(
  course: Course | undefined,
  allSessions: TeachingSession[],
  sessionId: string
): { date: string; room: string } | null {
  const target = allSessions.find((s) => s.id === sessionId);
  if (!target) return null;

  let latestDate = target.date;
  const siblingDates = allSessions
    .filter((s) =>
      course
        ? s.courseId === course.id
        : target.courseId
        ? s.courseId === target.courseId
        : Boolean(target.classCode) && s.classCode === target.classCode
    )
    .map((s) => s.date)
    .sort();
  if (siblingDates.length > 0) {
    latestDate = siblingDates[siblingDates.length - 1];
  }

  const slots = course?.weeklySlots ?? [];
  let cursor = latestDate;
  for (let attempt = 0; attempt < 24; attempt++) {
    const next = findNextSlotAfterDate(cursor, slots);
    const candidateRoom = (next.room || target.room).trim();
    const probe: TeachingSession = {
      ...target,
      id: '__makeup_probe__',
      date: next.date,
      room: candidateRoom,
      status: 'scheduled',
    };
    const conflicts = detectConflicts([probe], allSessions, new Set([sessionId]));
    if (conflicts.length === 0) {
      return {
        date: next.date,
        room: candidateRoom,
      };
    }
    cursor = next.date;
  }

  const fallback = findNextSlotAfterDate(latestDate, slots);
  return {
    date: fallback.date,
    room: (fallback.room || target.room).trim(),
  };
}

export function markSessionOffAndCreateMakeup(
  course: Course | undefined,
  allSessions: TeachingSession[],
  sessionId: string,
  customMakeup?: CustomMakeupOption
): TeachingSession[] {
  const target = allSessions.find((s) => s.id === sessionId);
  if (!target) return allSessions;
  if (target.status === 'off' && target.makeupStatus !== 'pending') return allSessions;

  const projected = customMakeup
    ? { date: customMakeup.date, room: customMakeup.room.trim() }
    : getProjectedAutoMakeup(course, allSessions, sessionId) ?? {
        date: addDays(target.date, 7),
        room: target.room,
      };

  const makeupSession: TeachingSession = {
    id: createId('ses'),
    courseId: target.courseId,
    schoolId: target.schoolId,
    scheduleType: target.scheduleType,
    courseName: target.courseName,
    classCode: target.classCode,
    academicYear: course?.academicYear ?? target.academicYear,
    semester: course?.semester ?? target.semester,
    date: projected.date,
    room: projected.room,
    shift: customMakeup ? customMakeup.shift : target.shift,
    startPeriod: customMakeup ? customMakeup.startPeriod : target.startPeriod,
    endPeriod: customMakeup ? customMakeup.endPeriod : target.endPeriod,
    periodCount: customMakeup ? customMakeup.periodCount : target.periodCount,
    startTime: customMakeup ? customMakeup.startTime : target.startTime,
    endTime: customMakeup ? customMakeup.endTime : target.endTime,
    status: 'scheduled',
    isMakeup: true,
    makeupForSessionId: target.id,
    isStandalone: target.isStandalone,
    note: `Dạy bù cho buổi ngày ${target.date.split('-').reverse().join('/')}`,
  };

  const nextMakeupStatus = customMakeup ? ('manual' as const) : ('auto' as const);

  const updated = allSessions
    .map((s) =>
      s.id === sessionId
        ? {
            ...s,
            status: 'off' as const,
            manualUntaught: undefined,
            makeupStatus: nextMakeupStatus,
            makeupSessionId: makeupSession.id,
            makeupDate: makeupSession.date,
          }
        : s
    )
    .concat(makeupSession);

  if (course) {
    const shouldRebalance = Boolean(
      customMakeup && customMakeup.periodCount !== target.periodCount
    );
    return recalculateCourseSessions(course, updated, shouldRebalance);
  }
  return sortSessions(updated);
}

export function markSessionOffPending(
  course: Course | undefined,
  allSessions: TeachingSession[],
  sessionId: string
): TeachingSession[] {
  const target = allSessions.find((s) => s.id === sessionId);
  if (!target) return allSessions;

  const updated = allSessions.map((s) =>
    s.id === sessionId
      ? {
          ...s,
          status: 'off' as const,
          manualUntaught: undefined,
          makeupStatus: 'pending' as const,
          makeupSessionId: undefined,
          makeupDate: undefined,
        }
      : s
  );

  if (course) {
    return recalculateCourseSessions(course, updated, false);
  }
  return sortSessions(updated);
}

export interface MoveSessionTargetOptions {
  date?: string;
  room?: string;
  shift?: TeachingSession['shift'];
  startPeriod?: number;
  endPeriod?: number;
  note?: string;
}

export interface MarkSessionOffWithRescheduleParams {
  courses: Course[];
  sessions: TeachingSession[];
  sessionId: string;
  mode?: 'off_and_makeup' | 'off_pending' | 'move';
  customMakeup?: CustomMakeupOption;
  moveTo?: MoveSessionTargetOptions;
  checkConflicts?: boolean;
}

export interface MarkSessionOffWithRescheduleResult {
  ok: boolean;
  action: 'off_and_makeup' | 'off_pending' | 'moved' | 'noop';
  sessions: TeachingSession[];
  targetBefore?: TeachingSession;
  targetAfter?: TeachingSession;
  resultingSession?: TeachingSession;
  conflicts: ScheduleConflict[];
  error?: string;
}

/**
 * Shared core pure helper for BOTH Tab 1 UI and AI Assistant:
 * - mode 'off_and_makeup': marks target session 'off' (or fulfills a 'pending' off session) and auto-generates (or places custom) makeup session, then recalculates course totals & detects conflicts.
 * - mode 'off_pending': marks target session 'off' with makeupStatus: 'pending' (no makeup session created yet).
 * - mode 'move': reschedules the target session directly to a new date/period/room, recalculates course order & detects conflicts.
 */
export function markSessionOffWithReschedule({
  courses,
  sessions,
  sessionId,
  mode = 'off_and_makeup',
  customMakeup,
  moveTo,
  checkConflicts = true,
}: MarkSessionOffWithRescheduleParams): MarkSessionOffWithRescheduleResult {
  const targetBefore = sessions.find((s) => s.id === sessionId);
  if (!targetBefore) {
    return {
      ok: false,
      action: 'noop',
      sessions,
      conflicts: [],
      error: 'Không tìm thấy buổi dạy cần xử lý.',
    };
  }

  const course = targetBefore.courseId
    ? courses.find((c) => c.id === targetBefore.courseId)
    : undefined;

  if (mode === 'off_pending') {
    if (targetBefore.status === 'off' && targetBefore.makeupStatus !== 'pending') {
      return {
        ok: false,
        action: 'noop',
        sessions,
        targetBefore,
        conflicts: [],
        error: 'Buổi dạy này đã được đánh dấu nghỉ trước đó.',
      };
    }

    const pendingSessions = markSessionOffPending(course, sessions, sessionId);
    const targetAfter = pendingSessions.find((s) => s.id === sessionId);

    return {
      ok: true,
      action: 'off_pending',
      sessions: pendingSessions,
      targetBefore,
      targetAfter,
      conflicts: [],
    };
  }

  if (mode === 'move') {
    const nextDate = moveTo?.date?.trim() || targetBefore.date;
    const nextRoom =
      moveTo?.room !== undefined ? moveTo.room.trim() : targetBefore.room;

    let periodBounds = {
      shift: targetBefore.shift,
      startPeriod: targetBefore.startPeriod,
      endPeriod: targetBefore.endPeriod,
      startTime: targetBefore.startTime,
      endTime: targetBefore.endTime,
      periodCount: targetBefore.periodCount,
    };

    if (moveTo?.startPeriod !== undefined || moveTo?.endPeriod !== undefined) {
      const safeStart =
        typeof moveTo?.startPeriod === 'number' && Number.isFinite(moveTo.startPeriod)
          ? Math.max(1, Math.min(14, Math.round(moveTo.startPeriod)))
          : targetBefore.startPeriod;
      const safeEnd =
        typeof moveTo?.endPeriod === 'number' && Number.isFinite(moveTo.endPeriod)
          ? Math.max(safeStart, Math.min(14, Math.round(moveTo.endPeriod)))
          : Math.min(14, safeStart + targetBefore.periodCount - 1);
      periodBounds = getPeriodRangeDetails(safeStart, safeEnd);
    } else if (moveTo?.shift !== undefined && moveTo.shift !== targetBefore.shift) {
      const shiftCfg = SHIFT_MAP[moveTo.shift];
      const safeEnd = Math.min(
        shiftCfg.endPeriod,
        shiftCfg.startPeriod + targetBefore.periodCount - 1
      );
      periodBounds = getPeriodRangeDetails(shiftCfg.startPeriod, safeEnd);
    }

    const nextTerm = targetBefore.courseId ? null : inferAcademicTerm(nextDate);
    const movedSession: TeachingSession = {
      ...targetBefore,
      date: nextDate,
      academicYear: targetBefore.courseId
        ? targetBefore.academicYear
        : nextTerm?.academicYear ?? targetBefore.academicYear,
      semester: targetBefore.courseId
        ? targetBefore.semester
        : nextTerm?.semester ?? targetBefore.semester,
      room: nextRoom,
      shift: periodBounds.shift,
      startPeriod: periodBounds.startPeriod,
      endPeriod: periodBounds.endPeriod,
      periodCount: periodBounds.periodCount,
      startTime: periodBounds.startTime,
      endTime: periodBounds.endTime,
    };
    if (moveTo?.note !== undefined) {
      const trimmedNote = moveTo.note.trim();
      if (trimmedNote) movedSession.note = trimmedNote;
      else delete movedSession.note;
    }

    const conflicts = checkConflicts
      ? detectConflicts([movedSession], sessions, new Set([sessionId]))
      : [];

    const mapped = sessions.map((s) => (s.id === sessionId ? movedSession : s));
    const finalSessions = course
      ? recalculateCourseSessions(course, mapped, false)
      : sortSessions(mapped);
    const resultingSession = finalSessions.find((s) => s.id === sessionId);

    return {
      ok: conflicts.length === 0 || !checkConflicts,
      action: 'moved',
      sessions: finalSessions,
      targetBefore,
      targetAfter: resultingSession,
      resultingSession,
      conflicts,
    };
  }

  if (targetBefore.status === 'off' && targetBefore.makeupStatus !== 'pending') {
    return {
      ok: false,
      action: 'noop',
      sessions,
      targetBefore,
      conflicts: [],
      error: 'Buổi dạy này đã được đánh dấu nghỉ trước đó.',
    };
  }

  const oldIds = new Set(sessions.map((s) => s.id));
  const simulated = markSessionOffAndCreateMakeup(
    course,
    sessions,
    sessionId,
    customMakeup
  );
  const makeupSession = simulated.find((s) => !oldIds.has(s.id));
  const conflicts =
    checkConflicts && makeupSession
      ? detectConflicts([makeupSession], sessions, new Set([sessionId]))
      : [];
  const targetAfter = simulated.find((s) => s.id === sessionId);

  return {
    ok: conflicts.length === 0 || !checkConflicts,
    action: 'off_and_makeup',
    sessions: simulated,
    targetBefore,
    targetAfter,
    resultingSession: makeupSession,
    conflicts,
  };
}

export function restoreOffSession(
  course: Course | undefined,
  allSessions: TeachingSession[],
  sessionId: string
): TeachingSession[] {
  const target = allSessions.find((s) => s.id === sessionId);
  if (!target || target.status !== 'off') return allSessions;

  // Remove linked auto-created makeup session if still un-taught
  const updated = allSessions
    .filter(
      (s) =>
        !(
          s.status === 'scheduled' &&
          ((s.makeupForSessionId === sessionId && s.isMakeup) ||
            (target.makeupSessionId && s.id === target.makeupSessionId))
        )
    )
    .map((s) =>
      s.id === sessionId
        ? {
            ...s,
            status: 'scheduled' as const,
            manualUntaught: undefined,
            makeupStatus: undefined,
            makeupSessionId: undefined,
            makeupDate: undefined,
          }
        : s
    );

  if (course) {
    return recalculateCourseSessions(course, updated, false);
  }
  return sortSessions(updated);
}

export function isSessionElapsed(
  session: Pick<TeachingSession, 'date' | 'endTime'>,
  todayISO = getTodayISO(),
  nowMinutes = getCurrentMinutes()
): boolean {
  if (session.date < todayISO) return true;
  if (session.date > todayISO) return false;
  return Boolean(session.endTime) && nowMinutes >= timeToMinutes(session.endTime);
}

export function isSessionTaught(
  session: TeachingSession,
  todayISO = getTodayISO(),
  nowMinutes = getCurrentMinutes()
): boolean {
  if (session.status === 'off') return false;
  if (session.status === 'completed') return true;
  if (session.manualUntaught) return false;
  return isSessionElapsed(session, todayISO, nowMinutes);
}

export function toggleSessionTaughtStatus(
  session: TeachingSession,
  todayISO = getTodayISO(),
  nowMinutes = getCurrentMinutes()
): TeachingSession {
  if (session.status === 'off') return session;
  const taught = isSessionTaught(session, todayISO, nowMinutes);
  if (taught) {
    const elapsed = isSessionElapsed(session, todayISO, nowMinutes);
    return {
      ...session,
      status: 'scheduled',
      manualUntaught: elapsed ? true : undefined,
    };
  }
  return {
    ...session,
    status: 'completed',
    manualUntaught: undefined,
  };
}

export function getCourseProgress(course: Course, allSessions: TeachingSession[]) {
  const today = getTodayISO();
  const nowMinutes = getCurrentMinutes();
  const courseSessions = sortSessions(allSessions.filter((s) => s.courseId === course.id));
  const activeSessions = courseSessions.filter((s) => s.status !== 'off');
  const offCount = courseSessions.filter((s) => s.status === 'off').length;

  const taughtSessions = activeSessions.filter((s) => isSessionTaught(s, today, nowMinutes));
  const taughtPeriods = taughtSessions.reduce((acc, s) => acc + s.periodCount, 0);

  const scheduledTotal = activeSessions.reduce((acc, s) => acc + s.periodCount, 0);
  const completedCount = taughtSessions.length;

  const endDate = activeSessions[activeSessions.length - 1]?.date ?? course.startDate;
  const percent =
    course.totalPeriods > 0 ? Math.min(100, Math.round((taughtPeriods / course.totalPeriods) * 100)) : 0;

  return {
    sessions: courseSessions,
    activeCount: activeSessions.length,
    completedCount,
    offCount,
    taughtPeriods,
    scheduledTotal,
    remainingPeriods: Math.max(0, course.totalPeriods - taughtPeriods),
    endDate,
    percent,
    isFinished: taughtPeriods >= course.totalPeriods && course.totalPeriods > 0,
    isNotStarted:
      taughtPeriods === 0 && courseSessions.every((s) => !isSessionTaught(s, today, nowMinutes)),
  };
}
