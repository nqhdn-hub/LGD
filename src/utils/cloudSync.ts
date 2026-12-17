import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  onSnapshot,
  setDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db, googleProvider, isFirebaseConfigured, persistencePromise } from '../firebase';
import type { AppData } from '../types/schedule';
import { normalizeAppData } from './storage';

export const USERS_COLLECTION = 'users';
export const USER_DATA_SUBCOLLECTION = 'data';
export const USER_STATE_DOC_ID = 'lgd_state';

function getUserStateDocRef(uid: string) {
  if (!db) throw new Error('Firestore not initialized');
  return doc(db, USERS_COLLECTION, uid, USER_DATA_SUBCOLLECTION, USER_STATE_DOC_ID);
}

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

// Note: appLock (PIN & WebAuthn biometrics) is intentionally kept device-local and excluded from Cloud Sync.
export function computeAppDataHash(data: AppData): string {
  const canonical = stripUndefinedDeep({
    version: 1,
    schools: data.schools,
    courses: data.courses,
    sessions: data.sessions,
    academicYears: data.academicYears ?? [],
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
        'Firestore chưa cấp quyền đọc/ghi cho đường dẫn users/{uid}/data/lgd_state. Vui lòng cập nhật Firestore Security Rules theo uid.',
    };
  }
  if (code === 'unavailable') {
    return {
      code,
      message:
        'Đang ngoại tuyến — thay đổi được lưu cục bộ và sẽ tự đồng bộ khi có mạng.',
    };
  }
  if (code === 'unauthenticated') {
    return {
      code,
      message: 'Phiên đăng nhập Google đã hết hạn. Vui lòng đăng nhập lại.',
    };
  }
  if (code === 'invalid-argument' || code === 'not-found') {
    return {
      code,
      message: 'Cấu hình Firebase không hợp lệ. Vui lòng kiểm tra lại.',
    };
  }
  return {
    code,
    message: 'Không thể đồng bộ Cloud lúc này. Dữ liệu vẫn được lưu an toàn trên máy.',
  };
}

export function formatAuthErrorMessage(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';

  const inIframe = (() => {
    try {
      return typeof window !== 'undefined' && window.self !== window.top;
    } catch {
      return true;
    }
  })();

  if (code === 'auth/popup-blocked' || code === 'auth/cancelled-popup-request') {
    return inIframe
      ? 'Khung xem trước hoặc trình duyệt đang chặn popup đăng nhập Google. Vui lòng mở ứng dụng ở tab mới hoặc chế độ PWA.'
      : 'Trình duyệt đang chặn cửa sổ đăng nhập Google. Vui lòng cho phép popup và thử lại.';
  }
  if (code === 'auth/popup-closed-by-user') {
    return 'Bạn đã đóng cửa sổ đăng nhập Google.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'Tên miền hiện tại chưa được cấp phép trong Firebase Authentication (Authorized domains).';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'Chưa bật phương thức đăng nhập Google trong Firebase Console.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Không có kết nối mạng. Vui lòng kiểm tra Internet rồi thử lại.';
  }
  if (inIframe) {
    return 'Môi trường xem trước (iframe) có thể chặn popup đăng nhập Google. Hãy mở ứng dụng ở tab mới để đăng nhập.';
  }
  return 'Không thể đăng nhập Google lúc này. Vui lòng thử lại.';
}

export function subscribeAuthState(
  onUserChange: (user: User | null) => void
): () => void {
  if (!isFirebaseConfigured || !auth) {
    onUserChange(null);
    return () => {};
  }
  return onAuthStateChanged(auth, onUserChange);
}

export async function signInWithGooglePopup(): Promise<
  | { ok: true; user: User }
  | { ok: false; message: string }
> {
  if (!isFirebaseConfigured || !auth || !googleProvider) {
    return {
      ok: false,
      message: 'Chưa cấu hình biến môi trường Firebase (VITE_FIREBASE_*).',
    };
  }
  try {
    const result = await signInWithPopup(auth, googleProvider);
    return { ok: true, user: result.user };
  } catch (err) {
    return {
      ok: false,
      message: formatAuthErrorMessage(err),
    };
  }
}

export async function signOutGoogle(): Promise<void> {
  if (!isFirebaseConfigured || !auth) return;
  await signOut(auth);
}

export async function pushUserScheduleDoc(
  uid: string,
  data: AppData,
  clientId: string
): Promise<void> {
  if (!isFirebaseConfigured || !db || !uid) return;
  await persistencePromise;

  const docRef = getUserStateDocRef(uid);
  const payload = stripUndefinedDeep({
    version: 1,
    schools: data.schools,
    courses: data.courses,
    sessions: data.sessions,
    academicYears: data.academicYears ?? [],
    reminder: data.reminder,
    updatedAt: Date.now(),
    updatedBy: clientId,
  });

  await setDoc(docRef, payload);
}

export interface SubscribeScheduleHandlers {
  onRemoteData: (data: AppData, hash: string, syncedAt: number) => void;
  onServerDocMissing: () => void;
  onSyncedAt?: (syncedAt: number) => void;
  onError: (message: string, code: string) => void;
}

export function subscribeUserScheduleDoc(
  uid: string,
  handlers: SubscribeScheduleHandlers
): () => void {
  if (!isFirebaseConfigured || !db || !uid) {
    return () => {};
  }

  let cancelled = false;
  let unsubscribe: Unsubscribe | null = null;

  persistencePromise.then(() => {
    if (cancelled || !db) return;
    const docRef = getUserStateDocRef(uid);
    unsubscribe = onSnapshot(
      docRef,
      { includeMetadataChanges: true },
      (snap) => {
        if (cancelled) return;
        const now = Date.now();
        if (snap.exists()) {
          if (!snap.metadata.fromCache && !snap.metadata.hasPendingWrites) {
            handlers.onSyncedAt?.(now);
          }
          if (snap.metadata.hasPendingWrites) return;
          const raw = snap.data();
          const normalized = normalizeAppData(raw);
          if (normalized) {
            handlers.onRemoteData(normalized, computeAppDataHash(normalized), now);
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

export async function syncUserScheduleNow(
  uid: string,
  localData: AppData,
  lastCloudHash: string | null,
  clientId: string
): Promise<
  | { action: 'pushed'; hash: string; syncedAt: number }
  | { action: 'pulled'; data: AppData; hash: string; syncedAt: number }
  | { action: 'noop'; hash: string; syncedAt: number }
> {
  if (!isFirebaseConfigured || !db || !uid) {
    throw new Error('Firebase chưa được cấu hình hoặc chưa đăng nhập.');
  }
  await persistencePromise;

  const docRef = getUserStateDocRef(uid);
  const localHash = computeAppDataHash(localData);

  // If local has unpushed edits (or hasn't established a baseline hash yet), push local first.
  if (lastCloudHash !== null && localHash !== lastCloudHash) {
    await pushUserScheduleDoc(uid, localData, clientId);
    return { action: 'pushed', hash: localHash, syncedAt: Date.now() };
  }

  const snap = await getDocFromServer(docRef);
  if (!snap.exists()) {
    await pushUserScheduleDoc(uid, localData, clientId);
    return { action: 'pushed', hash: localHash, syncedAt: Date.now() };
  }

  const normalized = normalizeAppData(snap.data());
  if (!normalized) {
    await pushUserScheduleDoc(uid, localData, clientId);
    return { action: 'pushed', hash: localHash, syncedAt: Date.now() };
  }

  const remoteHash = computeAppDataHash(normalized);
  if (remoteHash !== localHash) {
    return { action: 'pulled', data: normalized, hash: remoteHash, syncedAt: Date.now() };
  }

  return { action: 'noop', hash: localHash, syncedAt: Date.now() };
}
