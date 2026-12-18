import type { AppTab, ScheduleType, SessionStatus, ShiftType } from './schedule';

export interface AiAddSchoolArgs {
  name: string;
  shortName?: string;
  address?: string;
}

export interface AiUpdateSchoolArgs {
  targetId?: string;
  targetName?: string;
  name?: string;
  shortName?: string;
  address?: string;
}

export interface AiDeleteSchoolArgs {
  targetId?: string;
  targetName: string;
}

export interface AiAddSchoolYearArgs {
  year: string;
}

export interface AiUpdateSchoolYearArgs {
  targetYear?: string;
  year: string;
}

export interface AiDeleteSchoolYearArgs {
  year: string;
}

export interface AiAddSubjectArgs {
  name: string;
  code?: string;
  subjectCode?: string;
  maMon?: string;
  defaultPeriods: number;
  totalPeriods?: number;
}

export interface AiUpdateSubjectArgs {
  targetId?: string;
  subjectId?: string;
  targetSubject?: string;
  targetName?: string;
  subjectName?: string;
  oldCode?: string;
  targetCode?: string;
  name?: string;
  code?: string;
  newCode?: string;
  newSubjectCode?: string;
  subjectCode?: string;
  maMon?: string;
  defaultPeriods?: number;
  totalPeriods?: number;
}

export interface AiDeleteSubjectArgs {
  targetId?: string;
  targetName: string;
}

export interface AiAddClassScheduleSlot {
  dayOfWeek: number;
  shift?: ShiftType;
  startPeriod?: number;
  endPeriod?: number;
  room?: string;
}

export interface AiAddClassArgs {
  subjectName: string;
  subjectCode?: string;
  className: string;
  schoolName?: string;
  scheduleType?: ScheduleType;
  totalPeriods?: number;
  startDate?: string;
  dayOfWeek?: number;
  weekdays?: number[];
  schedules?: AiAddClassScheduleSlot[];
  shift?: ShiftType;
  startPeriod?: number;
  endPeriod?: number;
  room?: string;
}

export interface AiUpdateClassArgs {
  targetId?: string;
  targetClassCode?: string;
  targetClassName?: string;
  subjectName?: string;
  subjectCode?: string;
  className?: string;
  schoolName?: string;
  scheduleType?: ScheduleType;
  totalPeriods?: number;
  room?: string;
  dayOfWeek?: number;
  shift?: ShiftType;
  startPeriod?: number;
  endPeriod?: number;
}

export interface AiDeleteClassArgs {
  targetId?: string;
  targetClassCode?: string;
  targetClassName?: string;
}

export interface AiAddSessionArgs {
  courseName: string;
  classCode?: string;
  schoolName?: string;
  date: string;
  scheduleType?: ScheduleType;
  shift?: ShiftType;
  startPeriod?: number;
  endPeriod?: number;
  room?: string;
  note?: string;
  status?: SessionStatus;
}

export interface AiUpdateSessionArgs {
  targetId?: string;
  courseName?: string;
  classCode?: string;
  matchDate?: string;
  date?: string;
  shift?: ShiftType;
  startPeriod?: number;
  endPeriod?: number;
  room?: string;
  note?: string;
  status?: SessionStatus;
  reschedule?: boolean;
}

export type AiSessionTargetStatus = 'taught' | 'untaught' | 'off';

export interface AiMarkSessionStatusArgs {
  targetId?: string;
  courseName?: string;
  classCode?: string;
  date?: string;
  matchDate?: string;
  shift?: ShiftType;
  room?: string;
  status: AiSessionTargetStatus;
}

export interface AiRescheduleSessionArgs {
  targetId?: string;
  courseName?: string;
  classCode?: string;
  matchDate?: string;
  markOff: boolean;
  reschedule?: boolean;
  newDate?: string;
  targetWeekday?: number;
  targetWeekdayText?: string;
  sameWeek?: boolean;
  relativeWeek?: 'same' | 'next';
  sourceShift?: ShiftType;
  shift?: ShiftType;
  startPeriod?: number;
  endPeriod?: number;
  newRoom?: string;
  room?: string;
  note?: string;
}

export interface AiDeleteSessionArgs {
  targetId?: string;
  courseName?: string;
  classCode?: string;
  date?: string;
  startPeriod?: number;
  room?: string;
}

export type AiStatsFilterType = 'school' | 'year' | 'month' | 'subject';

export type AiSettingsSection =
  | 'manage_subjects'
  | 'manage_schools'
  | 'export_json'
  | 'import_json'
  | 'api_key'
  | 'security_pin'
  | 'delete_all_data';

export interface AiNavigateTabArgs {
  tab: AppTab;
  targetDate?: string;
  shift?: ShiftType;
  sessionPart?: string;
  filterType?: AiStatsFilterType;
  schoolId?: string;
  schoolName?: string;
  schoolYear?: string;
  month?: string;
  settingsSection?: AiSettingsSection;
  searchQuery?: string;
}

export type AiParsedAction =
  | { type: 'add_school'; args: AiAddSchoolArgs }
  | { type: 'update_school'; args: AiUpdateSchoolArgs }
  | { type: 'delete_school'; args: AiDeleteSchoolArgs }
  | { type: 'add_school_year'; args: AiAddSchoolYearArgs }
  | { type: 'update_school_year'; args: AiUpdateSchoolYearArgs }
  | { type: 'delete_school_year'; args: AiDeleteSchoolYearArgs }
  | { type: 'add_subject'; args: AiAddSubjectArgs }
  | { type: 'update_subject'; args: AiUpdateSubjectArgs }
  | { type: 'delete_subject'; args: AiDeleteSubjectArgs }
  | { type: 'add_class'; args: AiAddClassArgs }
  | { type: 'update_class'; args: AiUpdateClassArgs }
  | { type: 'delete_class'; args: AiDeleteClassArgs }
  | { type: 'add_session'; args: AiAddSessionArgs }
  | { type: 'update_session'; args: AiUpdateSessionArgs }
  | { type: 'mark_session_status'; args: AiMarkSessionStatusArgs }
  | { type: 'reschedule_session'; args: AiRescheduleSessionArgs }
  | { type: 'delete_session'; args: AiDeleteSessionArgs }
  | { type: 'navigate_tab'; args: AiNavigateTabArgs };

export interface AiCommandRequestContext {
  today: string;
  currentAcademicYear?: string;
  academicYears?: string[];
  schools: { id: string; name: string }[];
  subjects: { id: string; name: string; code?: string; defaultPeriods: number }[];
  courses: {
    id: string;
    name: string;
    classCode: string;
    className?: string;
    subjectId?: string;
    schoolId?: string;
  }[];
  sessions?: {
    id: string;
    courseId: string | null;
    courseName: string;
    classCode: string;
    date: string;
    startPeriod: number;
    endPeriod: number;
    room: string;
    status: SessionStatus;
  }[];
}

export interface AiCommandResponse {
  ok: boolean;
  action?: AiParsedAction | null;
  actions?: AiParsedAction[];
  message?: string;
  error?: string;
  errorCode?: string;
}
