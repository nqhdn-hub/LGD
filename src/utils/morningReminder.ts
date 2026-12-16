import type { ReminderSettings, School, TeachingSession } from '../types/schedule';
import { formatDateWithDay, getTodayISO } from './date';
import { formatPeriodLabel, SHIFT_MAP } from './periods';
import { sortSessions } from './scheduleEngine';

export const REMINDER_STORAGE_KEY = 'lgd_hung_reminder_v1';
export const REMINDER_LAST_NOTIFIED_KEY = 'lgd_hung_reminder_last_date_v1';
export const REMINDER_CACHE_NAME = 'lgd-hung-reminder-v1';
export const DEFAULT_REMINDER_TIME = '06:00';

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  enabled: false,
  time: DEFAULT_REMINDER_TIME,
};

export function normalizeReminderSettings(raw: unknown): ReminderSettings | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : false;
  const rawTime = typeof obj.time === 'string' ? obj.time.trim() : DEFAULT_REMINDER_TIME;
  const time = /^\d{2}:\d{2}$/.test(rawTime) ? rawTime : DEFAULT_REMINDER_TIME;
  return { enabled, time };
}

export function loadStandaloneReminder(): ReminderSettings {
  try {
    const raw = localStorage.getItem(REMINDER_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_REMINDER_SETTINGS };
    return normalizeReminderSettings(JSON.parse(raw)) ?? { ...DEFAULT_REMINDER_SETTINGS };
  } catch {
    return { ...DEFAULT_REMINDER_SETTINGS };
  }
}

export function saveStandaloneReminder(settings: ReminderSettings): void {
  try {
    localStorage.setItem(REMINDER_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

export function getLocalLastNotifiedDate(): string | null {
  try {
    return localStorage.getItem(REMINDER_LAST_NOTIFIED_KEY);
  } catch {
    return null;
  }
}

export function setLocalLastNotifiedDate(isoDate: string): void {
  try {
    localStorage.setItem(REMINDER_LAST_NOTIFIED_KEY, isoDate);
  } catch {
    // Ignore storage errors
  }
}

export function getCurrentLocalTimeHHmm(): string {
  const now = new Date();
  const h = String(now.getHours()).padStart(2, '0');
  const m = String(now.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

export function getNotificationPermissionState(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function getActiveSessionsForDate(
  sessions: TeachingSession[],
  targetDate: string
): TeachingSession[] {
  return sortSessions(sessions.filter((s) => s.date === targetDate && s.status !== 'off'));
}

export interface MorningNotificationPayload {
  title: string;
  body: string;
  tag: string;
  sessionCount: number;
}

export function buildMorningNotificationPayload(
  activeSessions: TeachingSession[],
  schools: School[],
  dateISO: string,
  isTest = false
): MorningNotificationPayload {
  const schoolMap = new Map(schools.map((s) => [s.id, s]));
  const dateLabel = formatDateWithDay(dateISO);

  if (activeSessions.length === 0) {
    return {
      title: isTest
        ? `[Thử nghiệm] Nhắc lịch giảng dạy (${dateLabel})`
        : `Lịch giảng dạy (${dateLabel})`,
      body:
        'Hôm nay bạn không có ca dạy nào (hoặc các buổi đều đã báo nghỉ). Mẫu khi có lịch: "Hôm nay có 1 ca dạy — Ca Sáng (Tiết 1–5, 07:30–11:00): Tên môn (Mã lớp) · Phòng A204 · Tên trường".',
      tag: isTest ? `morning-reminder-test-${Date.now()}` : `morning-reminder-${dateISO}`,
      sessionCount: 0,
    };
  }

  const lines = activeSessions.map((ses) => {
    const shiftLabel = SHIFT_MAP[ses.shift]?.shortLabel ?? 'Sáng';
    const periodLabel = formatPeriodLabel(ses.startPeriod, ses.endPeriod);
    const schoolName = schoolMap.get(ses.schoolId)?.name ?? 'Chưa phân trường';
    const roomPart = ses.room ? `Phòng ${ses.room}` : 'Chưa xếp phòng';
    return `• Ca ${shiftLabel} (${periodLabel}, ${ses.startTime}–${ses.endTime}): ${ses.courseName} (${ses.classCode}) · ${roomPart} · ${schoolName}`;
  });

  return {
    title: `${isTest ? '[Thử nghiệm] ' : ''}Hôm nay có ${activeSessions.length} ca dạy (${dateLabel})`,
    body: lines.join('\n'),
    tag: isTest ? `morning-reminder-test-${Date.now()}` : `morning-reminder-${dateISO}`,
    sessionCount: activeSessions.length,
  };
}

async function getSwRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing) return existing;
    return await navigator.serviceWorker.ready;
  } catch {
    return null;
  }
}

export async function syncReminderStateToServiceWorker(
  reminder: ReminderSettings,
  schools: School[],
  sessions: TeachingSession[]
): Promise<void> {
  const todayISO = getTodayISO();
  const compactSessions = sessions
    .filter((s) => s.status !== 'off' && s.date >= todayISO)
    .slice(0, 200)
    .map((s) => ({
      id: s.id,
      date: s.date,
      shift: s.shift,
      startPeriod: s.startPeriod,
      endPeriod: s.endPeriod,
      startTime: s.startTime,
      endTime: s.endTime,
      courseName: s.courseName,
      classCode: s.classCode,
      room: s.room,
      schoolId: s.schoolId,
      status: s.status,
    }));

  const payload = {
    reminder,
    schools: schools.map((s) => ({ id: s.id, name: s.name })),
    sessions: compactSessions,
    lastNotifiedDate: getLocalLastNotifiedDate(),
  };

  // Persist directly into Cache API so Service Worker can read it even on cold wakeup
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(REMINDER_CACHE_NAME);
      await cache.put(
        '/__reminder_state__',
        new Response(JSON.stringify(payload), {
          headers: { 'Content-Type': 'application/json' },
        })
      );
    } catch {
      // Ignore cache write errors
    }
  }

  const reg = await getSwRegistration();
  if (reg?.active) {
    reg.active.postMessage({ type: 'SYNC_REMINDER_DATA', payload });
  }

  // Register Periodic Background Sync if browser supports it (Chrome Android PWA)
  if (reminder.enabled && reg && 'periodicSync' in reg) {
    try {
      const periodicSync = (reg as ServiceWorkerRegistration & {
        periodicSync?: { register: (tag: string, options?: { minInterval?: number }) => Promise<void> };
      }).periodicSync;
      await periodicSync?.register('morning-schedule-check', {
        minInterval: 60 * 60 * 1000, // 1 hour minimum check cadence
      });
    } catch {
      // Periodic sync permission may not be granted in all contexts; fallback timers handle it
    }
  }
}

async function getSwLastNotifiedDate(): Promise<string | null> {
  if (typeof caches === 'undefined') return null;
  try {
    const cache = await caches.open(REMINDER_CACHE_NAME);
    const res = await cache.match('/__reminder_last_date__');
    if (!res) return null;
    const text = (await res.text()).trim();
    return text || null;
  } catch {
    return null;
  }
}

async function markNotifiedEverywhere(dateISO: string): Promise<void> {
  setLocalLastNotifiedDate(dateISO);
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(REMINDER_CACHE_NAME);
      await cache.put('/__reminder_last_date__', new Response(dateISO));
    } catch {
      // Ignore cache write errors
    }
  }
  const reg = await getSwRegistration();
  if (reg?.active) {
    reg.active.postMessage({ type: 'MARK_REMINDER_SENT', date: dateISO });
  }
}

export async function dispatchSystemNotification(
  payload: MorningNotificationPayload
): Promise<boolean> {
  if (getNotificationPermissionState() !== 'granted') return false;

  const options: NotificationOptions = {
    body: payload.body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: payload.tag,
    data: { url: '/' },
  };

  try {
    const reg = await getSwRegistration();
    if (reg) {
      await reg.showNotification(payload.title, options);
      return true;
    }
  } catch {
    // Fallback to Window Notification API below
  }

  try {
    new Notification(payload.title, options);
    return true;
  } catch {
    return false;
  }
}

export async function checkAndTriggerMorningReminder(
  reminder: ReminderSettings,
  schools: School[],
  sessions: TeachingSession[]
): Promise<boolean> {
  if (!reminder.enabled) return false;
  if (getNotificationPermissionState() !== 'granted') return false;

  const todayISO = getTodayISO();
  const targetTime = /^\d{2}:\d{2}$/.test(reminder.time) ? reminder.time : DEFAULT_REMINDER_TIME;
  const nowHHmm = getCurrentLocalTimeHHmm();
  if (nowHHmm < targetTime) return false;

  if (getLocalLastNotifiedDate() === todayISO) return false;
  const swLastDate = await getSwLastNotifiedDate();
  if (swLastDate === todayISO) {
    setLocalLastNotifiedDate(todayISO);
    return false;
  }

  const activeToday = getActiveSessionsForDate(sessions, todayISO);
  if (activeToday.length === 0) return false;

  // Mark sent before dispatching to avoid duplicate notifications from concurrent checks
  await markNotifiedEverywhere(todayISO);
  const payload = buildMorningNotificationPayload(activeToday, schools, todayISO, false);
  return await dispatchSystemNotification(payload);
}

export async function sendTestMorningReminder(
  schools: School[],
  sessions: TeachingSession[]
): Promise<{ sent: boolean; sessionCount: number; permission: NotificationPermission | 'unsupported' }> {
  let permission = getNotificationPermissionState();
  if (permission === 'default') {
    permission = await requestNotificationPermission();
  }
  if (permission !== 'granted') {
    return { sent: false, sessionCount: 0, permission };
  }

  const todayISO = getTodayISO();
  const activeToday = getActiveSessionsForDate(sessions, todayISO);
  const payload = buildMorningNotificationPayload(activeToday, schools, todayISO, true);
  const sent = await dispatchSystemNotification(payload);
  return { sent, sessionCount: activeToday.length, permission };
}
