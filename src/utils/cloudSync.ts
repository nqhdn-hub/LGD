import {
  doc,
  onSnapshot,
  setDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, isFirebaseConfigured, persistencePromise } from '../firebase';
import type { AppData } from '../types/schedule';
import { normalizeAppData } from './storage';

export const SCHEDULE_COLLECTION = 'schedules';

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

export function computeAppDataHash(data: AppData): string {
  const canonical = stripUndefinedDeep({
    version: 1,
    schools: data.schools,
    courses: data.courses,
    sessions: data.sessions,
    academicYears: data.academicYears ?? [],
    appLock: data.appLock,
    reminder: data.reminder,
  });
  return JSON.stringify(canonical);
}

export function formatFirestoreErrorMessage(err: unknown): {
  code: string;
  message: string;
} {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? 'unknown')
      : 'unknown';

  if (code === 'permission-denied') {
    return {
      code,
      message:
        'Firestore chưa cấp quyền đọc/ghi cho collection "schedules". Vui lòng kiểm tra Firestore Rules.',
    };
  }
  if (code === 'unavailable') {
    return {
      code,
      message:
        'Đang ngoại tuyến — thay đổi được lưu cục bộ và sẽ tự đồng bộ khi có mạng.',
    };
  }
  if (code === 'invalid-argument' || code === 'not-found') {
    return {
      code,
      message:
        'Cấu hình Firebase hoặc Mã đồng bộ không hợp lệ. Vui lòng kiểm tra lại.',
    };
  }
  return {
    code,
    message: 'Không thể đồng bộ Cloud lúc này. Dữ liệu vẫn được lưu an toàn trên máy.',
  };
}

export async function pushScheduleDoc(
  syncId: string,
  data: AppData,
  clientId: string
): Promise<void> {
  if (!isFirebaseConfigured || !db || !syncId) return;
  await persistencePromise;

  const docRef = doc(db, SCHEDULE_COLLECTION, syncId);
  const payload = stripUndefinedDeep({
    version: 1,
    schools: data.schools,
    courses: data.courses,
    sessions: data.sessions,
    academicYears: data.academicYears ?? [],
    appLock: data.appLock,
    reminder: data.reminder,
    updatedAt: Date.now(),
    updatedBy: clientId,
  });

  await setDoc(docRef, payload);
}

export interface SubscribeScheduleHandlers {
  onRemoteData: (data: AppData, hash: string) => void;
  onServerDocMissing: () => void;
  onError: (message: string, code: string) => void;
}

export function subscribeScheduleDoc(
  syncId: string,
  handlers: SubscribeScheduleHandlers
): () => void {
  if (!isFirebaseConfigured || !db || !syncId) {
    return () => {};
  }

  let cancelled = false;
  let unsubscribe: Unsubscribe | null = null;

  persistencePromise.then(() => {
    if (cancelled || !db) return;
    const docRef = doc(db, SCHEDULE_COLLECTION, syncId);
    unsubscribe = onSnapshot(
      docRef,
      { includeMetadataChanges: true },
      (snap) => {
        if (cancelled) return;
        if (snap.exists()) {
          if (snap.metadata.hasPendingWrites) return;
          const raw = snap.data();
          const normalized = normalizeAppData(raw);
          if (normalized) {
            handlers.onRemoteData(normalized, computeAppDataHash(normalized));
          }
        } else if (!snap.metadata.fromCache) {
          handlers.onServerDocMissing();
        }
      },
      (err) => {
        if (cancelled) return;
        const { code, message } = formatFirestoreErrorMessage(err);
        handlers.onError(message, code);
      }
    );
  });

  return () => {
    cancelled = true;
    if (unsubscribe) {
      unsubscribe();
      unsubscribe = null;
    }
  };
}
