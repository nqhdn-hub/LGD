import type { TeachingSession } from '../types/schedule';
import { timeToMinutes } from './date';

export type ConflictReason = 'time_overlap' | 'same_course_shift';

export interface ScheduleConflict {
  id: string;
  date: string;
  candidate: TeachingSession;
  existing: TeachingSession;
  reasons: ConflictReason[];
}

function norm(str: string): string {
  return str.trim().toLowerCase();
}

export function sessionsOverlap(a: TeachingSession, b: TeachingSession): boolean {
  if (a.status === 'off' || b.status === 'off' || a.date !== b.date) return false;
  const periodOverlap = a.startPeriod <= b.endPeriod && a.endPeriod >= b.startPeriod;
  const timeOverlap =
    timeToMinutes(a.startTime) < timeToMinutes(b.endTime) &&
    timeToMinutes(a.endTime) > timeToMinutes(b.startTime);
  return periodOverlap || timeOverlap;
}

export function getDayConflictingSessions(daySessions: TeachingSession[]): TeachingSession[] {
  const active = daySessions.filter((s) => s.status !== 'off');
  if (active.length < 2) return [];
  const conflicting = active.filter((s, idx) =>
    active.some((other, oIdx) => oIdx !== idx && sessionsOverlap(s, other))
  );
  return conflicting.length >= 2 ? conflicting : [];
}

export function detectConflicts(
  candidates: TeachingSession[],
  existingSessions: TeachingSession[],
  excludeIds: Set<string> = new Set()
): ScheduleConflict[] {
  const conflicts: ScheduleConflict[] = [];
  const activeExisting = existingSessions.filter(
    (s) => s.status !== 'off' && !excludeIds.has(s.id)
  );
  const activeCandidates = candidates.filter((c) => c.status !== 'off');

  const checkPair = (candidate: TeachingSession, existing: TeachingSession): ConflictReason[] => {
    if (candidate.date !== existing.date) return [];

    const reasons: ConflictReason[] = [];

    const periodOverlap =
      candidate.startPeriod <= existing.endPeriod &&
      candidate.endPeriod >= existing.startPeriod;

    const timeOverlap =
      timeToMinutes(candidate.startTime) < timeToMinutes(existing.endTime) &&
      timeToMinutes(candidate.endTime) > timeToMinutes(existing.startTime);

    if (periodOverlap || timeOverlap) {
      reasons.push('time_overlap');
    }

    const sameShift = candidate.shift === existing.shift;
    const sameCourseAndClass =
      norm(candidate.courseName) !== '' &&
      norm(candidate.classCode) !== '' &&
      norm(candidate.courseName) === norm(existing.courseName) &&
      norm(candidate.classCode) === norm(existing.classCode);

    if (sameShift && sameCourseAndClass) {
      reasons.push('same_course_shift');
    }

    return reasons;
  };

  for (const candidate of activeCandidates) {
    for (const existing of activeExisting) {
      if (existing.id === candidate.id) continue;
      const reasons = checkPair(candidate, existing);
      if (reasons.length > 0) {
        conflicts.push({
          id: `${candidate.id}__${existing.id}`,
          date: candidate.date,
          candidate,
          existing,
          reasons,
        });
      }
    }
  }

  // Also check internal conflicts among the candidate sessions themselves (e.g. overlapping slots on same day)
  for (let i = 0; i < activeCandidates.length; i++) {
    for (let j = i + 1; j < activeCandidates.length; j++) {
      const a = activeCandidates[i];
      const b = activeCandidates[j];
      const reasons = checkPair(a, b);
      if (reasons.length > 0) {
        conflicts.push({
          id: `self_${a.id}__${b.id}`,
          date: a.date,
          candidate: a,
          existing: b,
          reasons,
        });
      }
    }
  }

  return conflicts.sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return a.existing.startTime.localeCompare(b.existing.startTime);
  });
}
