import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithCredential,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { Capacitor } from '@capacitor/core';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  onSnapshot,
  setDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  clearFirebaseConfigOverride,
  db,
  FIREBASE_CONFIG_OVERRIDE_KEY,
  getFirebaseConfig,
  googleProvider,
  isFirebaseConfigured,
  parseFirebaseConfigSnippet,
  persistencePromise,
  reinitializeFirebase,
  saveFirebaseConfigOverride,
  type FirebaseRuntimeConfig,
  type ResolvedFirebaseConfig,
} from '../firebase';
import {
  getEffectiveOwnerUid,
  getNormalizedOwnerEmail,
  isOwnerUser,
  isStaticViewerEmail,
  normalizeEmail,
} from '../config/sharing';
import type { AppData } from '../types/schedule';
import { normalizeAppData } from './storage';
import {
  buildCloudSchedulePayload,
  computeAppDataHash,
  mergeRemoteAppData,
  stripUndefinedDeep,
  type MergeRemoteAppDataParams,
} from './cloudSyncHelpers';

export {
  buildCloudSchedulePayload,
  clearFirebaseConfigOverride,
  computeAppDataHash,
  FIREBASE_CONFIG_OVERRIDE_KEY,
  getFirebaseConfig,
  mergeRemoteAppData,
  parseFirebaseConfigSnippet,
  reinitializeFirebase,
  saveFirebaseConfigOverride,
  stripUndefinedDeep,
  type FirebaseRuntimeConfig,
  type MergeRemoteAppDataParams,
  type ResolvedFirebaseConfig,
};

export const USERS_COLLECTION = 'users';
export const USER_DATA_SUBCOLLECTION = 'data';
export const USER_STATE_DOC_ID = 'lgd_state';
export const SHARED_OWNERS_COLLECTION = 'shared_owners';
export const SHARED_VIEWERS_SUBCOLLECTION = 'viewers';

function getUserStateDocRef(uid: string) {
  if (!db) throw new Error('Firestore not initialized');
  return doc(db, USERS_COLLECTION, uid, USER_DATA_SUBCOLLECTION, USER_STATE_DOC_ID);
}

function getSharedOwnerDocRef(ownerEmail: string) {
  if (!db) throw new Error('Firestore not initialized');
  return doc(db, SHARED_OWNERS_COLLECTION, normalizeEmail(ownerEmail));
}

function getSharedViewerDocRef(ownerEmail: string, viewerEmail: string) {
  if (!db) throw new Error('Firestore not initialized');
  return doc(
    db,
    SHARED_OWNERS_COLLECTION,
    normalizeEmail(ownerEmail),
    SHARED_VIEWERS_SUBCOLLECTION,
    normalizeEmail(viewerEmail)
  );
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
        'Firestore chưa cấp quyền đọc/ghi cho đường dẫn dữ liệu hoặc chia sẻ lịch. Vui lòng cập nhật Firestore Security Rules.',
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
      message: 'Cấu hình Firebase không hợp lệ hoặc không tìm thấy dữ liệu.',
    };
  }
  return {
    code,
    message: 'Không thể đồng bộ Cloud lúc này. Dữ liệu vẫn được giữ an toàn.',
  };
}

export function extractAuthErrorDetails(err: unknown): {
  code: string;
  message: string;
} {
  if (typeof err === 'string') {
    return { code: '', message: err.trim() };
  }
  if (typeof err === 'object' && err !== null) {
    const obj = err as Record<string, unknown>;
    const rawCode = obj.code ?? obj.errorCode ?? obj.status;
    const code =
      rawCode !== undefined && rawCode !== null && String(rawCode).trim() !== ''
        ? String(rawCode).trim()
        : '';
    const rawMsg =
      obj.message ?? obj.errorMessage ?? obj.localizedDescription ?? obj.reason;
    const message =
      typeof rawMsg === 'string' && rawMsg.trim() !== '' ? rawMsg.trim() : '';
    if (!code && !message) {
      try {
        const serialized = JSON.stringify(err);
        if (serialized && serialized !== '{}') {
          return { code: '', message: serialized };
        }
      } catch {
        // Ignore unserializable error objects
      }
    }
    return { code, message };
  }
  return { code: '', message: err ? String(err).trim() : '' };
}

export function formatAuthErrorMessage(err: unknown): string {
  const { code, message: rawMessage } = extractAuthErrorDetails(err);
  const techDetail =
    code && rawMessage
      ? `[${code}] - ${rawMessage}`
      : code
      ? `[${code}]`
      : rawMessage
      ? rawMessage
      : 'Không có mã lỗi chi tiết';

  const inIframe = (() => {
    try {
      return typeof window !== 'undefined' && window.self !== window.top;
    } catch {
      return true;
    }
  })();

  if (
    code === 'auth/popup-blocked' ||
    code === 'auth/cancelled-popup-request'
  ) {
    return inIframe
      ? `Khung xem trước hoặc trình duyệt đang chặn popup đăng nhập Google: ${techDetail}. Vui lòng mở ứng dụng ở tab mới hoặc chế độ PWA.`
      : `Trình duyệt đang chặn cửa sổ đăng nhập Google: ${techDetail}. Vui lòng cho phép popup và thử lại.`;
  }
  if (
    code === 'auth/popup-closed-by-user' ||
    code === '12501' ||
    rawMessage.includes('12501') ||
    /cancel/i.test(rawMessage)
  ) {
    return `Bạn đã hủy đăng nhập Google: ${techDetail}`;
  }
  if (code === 'auth/unauthorized-domain') {
    return `Tên miền hiện tại chưa được cấp phép trong Firebase Authentication (Authorized domains): ${techDetail}`;
  }
  if (code === 'auth/operation-not-allowed') {
    return `Chưa bật phương thức đăng nhập Google trong Firebase Console: ${techDetail}`;
  }
  if (code === 'auth/network-request-failed' || rawMessage.includes('NETWORK_ERROR')) {
    return `Không có kết nối mạng khi đăng nhập Google: ${techDetail}`;
  }
  if (
    code === '10' ||
    rawMessage.includes('ApiException: 10') ||
    rawMessage.includes('DEVELOPER_ERROR') ||
    rawMessage.includes('WILL_BE_OVERRIDDEN')
  ) {
    return `Thiếu hoặc sai cấu hình Android Google Sign-In (SHA-1 fingerprint hoặc google-services.json): ${techDetail}`;
  }
  if (inIframe) {
    return `Không thể đăng nhập Google trong khung xem trước (iframe): ${techDetail}. Hãy mở ứng dụng ở tab mới nếu trình duyệt chặn popup.`;
  }
  return `Không thể đăng nhập Google: ${techDetail}`;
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
  | { ok: false; message: string; errorCode?: string; errorMessage?: string }
> {
  if (!isFirebaseConfigured || !auth || !googleProvider) {
    return {
      ok: false,
      message: 'Chưa cấu hình Firebase. Vui lòng nhập trong Cài đặt → Cấu hình Firebase (Cloud Sync) hoặc biến VITE_FIREBASE_*.',
    };
  }
  try {
    if (Capacitor.isNativePlatform()) {
      let nativeResult;
      try {
        nativeResult = await FirebaseAuthentication.signInWithGoogle();
      } catch (nativeErr) {
        console.error(
          '[GoogleSignIn][Native][FirebaseAuthentication.signInWithGoogle] Error:',
          nativeErr
        );
        const details = extractAuthErrorDetails(nativeErr);
        return {
          ok: false,
          message: formatAuthErrorMessage(nativeErr),
          ...(details.code ? { errorCode: details.code } : {}),
          ...(details.message ? { errorMessage: details.message } : {}),
        };
      }

      const idToken = nativeResult.credential?.idToken;
      if (!idToken) {
        console.error(
          '[GoogleSignIn][Native][FirebaseAuthentication.signInWithGoogle] Missing idToken in nativeResult:',
          nativeResult
        );
        return {
          ok: false,
          errorCode: 'NO_ID_TOKEN',
          errorMessage: 'FirebaseAuthentication.signInWithGoogle() không trả về credential.idToken',
          message:
            'Không thể đăng nhập Google: [NO_ID_TOKEN] - Không nhận được Google ID Token từ FirebaseAuthentication trên thiết bị.',
        };
      }

      try {
        const credential = GoogleAuthProvider.credential(idToken);
        const result = await signInWithCredential(auth, credential);
        return { ok: true, user: result.user };
      } catch (credErr) {
        console.error('[GoogleSignIn][Native][signInWithCredential] Error:', credErr);
        const details = extractAuthErrorDetails(credErr);
        return {
          ok: false,
          message: formatAuthErrorMessage(credErr),
          ...(details.code ? { errorCode: details.code } : {}),
          ...(details.message ? { errorMessage: details.message } : {}),
        };
      }
    }

    try {
      const result = await signInWithPopup(auth, googleProvider);
      return { ok: true, user: result.user };
    } catch (popupErr) {
      console.error('[GoogleSignIn][Web][signInWithPopup] Error:', popupErr);
      const details = extractAuthErrorDetails(popupErr);
      return {
        ok: false,
        message: formatAuthErrorMessage(popupErr),
        ...(details.code ? { errorCode: details.code } : {}),
        ...(details.message ? { errorMessage: details.message } : {}),
      };
    }
  } catch (err) {
    console.error('[GoogleSignIn] Unexpected error:', err);
    const details = extractAuthErrorDetails(err);
    return {
      ok: false,
      message: formatAuthErrorMessage(err),
      ...(details.code ? { errorCode: details.code } : {}),
      ...(details.message ? { errorMessage: details.message } : {}),
    };
  }
}

export async function signOutGoogle(): Promise<void> {
  if (!isFirebaseConfigured || !auth) return;
  await signOut(auth);
  if (Capacitor.isNativePlatform()) {
    await FirebaseAuthentication.signOut().catch(() => {});
  }
}

export async function publishSharedOwnerRecord(uid: string, email: string): Promise<void> {
  if (!isFirebaseConfigured || !db || !uid) return;
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail) return;
  await persistencePromise;

  const ownerDocRef = getSharedOwnerDocRef(cleanEmail);
  await setDoc(ownerDocRef, {
    ownerUid: uid,
    ownerEmail: cleanEmail,
    updatedAt: Date.now(),
  });
}

export async function listSharedViewers(ownerEmail: string): Promise<string[]> {
  if (!isFirebaseConfigured || !db) return [];
  const cleanOwner = normalizeEmail(ownerEmail);
  if (!cleanOwner) return [];
  await persistencePromise;

  const colRef = collection(db, SHARED_OWNERS_COLLECTION, cleanOwner, SHARED_VIEWERS_SUBCOLLECTION);
  const snap = await getDocs(colRef);
  const emails: string[] = [];
  snap.forEach((docSnap) => {
    const rawEmail =
      typeof docSnap.data()?.email === 'string' ? docSnap.data().email : docSnap.id;
    const clean = normalizeEmail(rawEmail);
    if (clean && clean !== cleanOwner) {
      emails.push(clean);
    }
  });
  return Array.from(new Set(emails)).sort((a, b) => a.localeCompare(b));
}

export async function addSharedViewer(
  ownerEmail: string,
  ownerUid: string,
  viewerEmail: string
): Promise<void> {
  if (!isFirebaseConfigured || !db || !ownerUid) {
    throw new Error('Firebase chưa sẵn sàng.');
  }
  const cleanOwner = normalizeEmail(ownerEmail);
  const cleanViewer = normalizeEmail(viewerEmail);
  if (!cleanOwner || !cleanViewer || cleanViewer === cleanOwner) {
    throw new Error('Email người xem không hợp lệ.');
  }
  await persistencePromise;

  await setDoc(getSharedViewerDocRef(cleanOwner, cleanViewer), {
    email: cleanViewer,
    ownerUid,
    addedAt: Date.now(),
  });
}

export async function removeSharedViewer(
  ownerEmail: string,
  viewerEmail: string
): Promise<void> {
  if (!isFirebaseConfigured || !db) return;
  const cleanOwner = normalizeEmail(ownerEmail);
  const cleanViewer = normalizeEmail(viewerEmail);
  if (!cleanOwner || !cleanViewer) return;
  await persistencePromise;

  await deleteDoc(getSharedViewerDocRef(cleanOwner, cleanViewer));
}

export interface ViewerAccessResult {
  isViewer: boolean;
  ownerUid: string | null;
}

async function lookupOwnerUidFromRegistry(ownerEmail: string): Promise<string | null> {
  if (!db || !ownerEmail) return null;
  const ref = getSharedOwnerDocRef(ownerEmail);
  try {
    const snap = await getDocFromServer(ref);
    if (snap.exists() && typeof snap.data()?.ownerUid === 'string') {
      return snap.data().ownerUid.trim() || null;
    }
  } catch {
    try {
      const cached = await getDoc(ref);
      if (cached.exists() && typeof cached.data()?.ownerUid === 'string') {
        return cached.data().ownerUid.trim() || null;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export async function resolveViewerAccess(user: User): Promise<ViewerAccessResult> {
  if (!isFirebaseConfigured || !db) {
    return { isViewer: false, ownerUid: null };
  }
  const cleanEmail = normalizeEmail(user.email);
  const cleanOwnerEmail = getNormalizedOwnerEmail();
  if (!cleanEmail || !cleanOwnerEmail || isOwnerUser(user)) {
    return { isViewer: false, ownerUid: null };
  }

  await persistencePromise;

  if (isStaticViewerEmail(cleanEmail)) {
    const ownerUid =
      getEffectiveOwnerUid() || (await lookupOwnerUidFromRegistry(cleanOwnerEmail));
    return { isViewer: true, ownerUid };
  }

  const inviteRef = getSharedViewerDocRef(cleanOwnerEmail, cleanEmail);
  try {
    const snap = await getDocFromServer(inviteRef);
    if (snap.exists()) {
      const inviteOwnerUid =
        typeof snap.data()?.ownerUid === 'string' ? snap.data().ownerUid.trim() : '';
      const resolvedOwnerUid =
        getEffectiveOwnerUid() ||
        inviteOwnerUid ||
        (await lookupOwnerUidFromRegistry(cleanOwnerEmail));
      return { isViewer: true, ownerUid: resolvedOwnerUid || null };
    }
  } catch {
    try {
      const cached = await getDoc(inviteRef);
      if (cached.exists()) {
        const inviteOwnerUid =
          typeof cached.data()?.ownerUid === 'string' ? cached.data().ownerUid.trim() : '';
        const resolvedOwnerUid =
          getEffectiveOwnerUid() ||
          inviteOwnerUid ||
          (await lookupOwnerUidFromRegistry(cleanOwnerEmail));
        return { isViewer: true, ownerUid: resolvedOwnerUid || null };
      }
    } catch {
      return { isViewer: false, ownerUid: null };
    }
  }

  return { isViewer: false, ownerUid: null };
}

export async function pushUserScheduleDoc(
  uid: string,
  data: AppData,
  clientId: string
): Promise<number> {
  if (!isFirebaseConfigured || !db || !uid) return 0;
  await persistencePromise;

  const updatedAt = Date.now();
  const docRef = getUserStateDocRef(uid);
  const payload = buildCloudSchedulePayload(data, clientId, updatedAt);

  await setDoc(docRef, payload);
  return updatedAt;
}

export interface RemoteDocMeta {
  updatedAt?: number;
  updatedBy?: string;
}

export interface SubscribeScheduleHandlers {
  onRemoteData: (
    data: AppData,
    hash: string,
    syncedAt: number,
    meta?: RemoteDocMeta
  ) => void;
  onServerDocMissing: () => void;
  onSyncedAt?: (syncedAt: number) => void;
  onError: (message: string, code: string) => void;
}

export function subscribeUserScheduleDoc(
  uid: string,
  handlers: SubscribeScheduleHandlers,
  options?: { readOnly?: boolean }
): () => void {
  if (!isFirebaseConfigured || !db || !uid) {
    return () => {};
  }

  const readOnly = Boolean(options?.readOnly);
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
          // Ignore local pending writes and stale IndexedDB cache snapshots for read-write owners
          // so encrypted localStorage + RAM state cannot be clobbered by unconfirmed cache data.
          if (!readOnly && (snap.metadata.hasPendingWrites || snap.metadata.fromCache)) {
            return;
          }
          const raw = snap.data() as Record<string, unknown> | undefined;
          const normalized = normalizeAppData(raw);
          if (normalized) {
            const meta: RemoteDocMeta = {
              updatedAt: typeof raw?.updatedAt === 'number' ? raw.updatedAt : undefined,
              updatedBy: typeof raw?.updatedBy === 'string' ? raw.updatedBy : undefined,
            };
            handlers.onRemoteData(normalized, computeAppDataHash(normalized), now, meta);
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

export async function fetchOwnerScheduleReadOnly(ownerUid: string): Promise<{
  data: AppData | null;
  hash: string | null;
  syncedAt: number;
}> {
  if (!isFirebaseConfigured || !db || !ownerUid) {
    throw new Error('Không xác định được tài khoản chủ sở hữu lịch.');
  }
  await persistencePromise;

  const docRef = getUserStateDocRef(ownerUid);
  const snap = await getDocFromServer(docRef);
  const syncedAt = Date.now();
  if (!snap.exists()) {
    return { data: null, hash: null, syncedAt };
  }

  const normalized = normalizeAppData(snap.data());
  if (!normalized) {
    return { data: null, hash: null, syncedAt };
  }

  return {
    data: normalized,
    hash: computeAppDataHash(normalized),
    syncedAt,
  };
}

export async function syncUserScheduleNow(
  uid: string,
  localData: AppData,
  lastCloudHash: string | null,
  clientId: string,
  options?: { hasPendingLocalChanges?: boolean }
): Promise<
  | { action: 'pushed'; hash: string; syncedAt: number }
  | { action: 'pulled'; data: AppData; hash: string; syncedAt: number; updatedAt?: number }
  | { action: 'noop'; hash: string; syncedAt: number }
> {
  if (!isFirebaseConfigured || !db || !uid) {
    throw new Error('Firebase chưa được cấu hình hoặc chưa đăng nhập.');
  }
  await persistencePromise;

  const docRef = getUserStateDocRef(uid);
  const localHash = computeAppDataHash(localData);

  // If local has unpushed edits (or hasn't pushed pending local edits yet), push local first.
  if (options?.hasPendingLocalChanges || (lastCloudHash !== null && localHash !== lastCloudHash)) {
    await pushUserScheduleDoc(uid, localData, clientId);
    return { action: 'pushed', hash: localHash, syncedAt: Date.now() };
  }

  const snap = await getDocFromServer(docRef);
  if (!snap.exists()) {
    await pushUserScheduleDoc(uid, localData, clientId);
    return { action: 'pushed', hash: localHash, syncedAt: Date.now() };
  }

  const raw = snap.data() as Record<string, unknown> | undefined;
  const normalized = normalizeAppData(raw);
  if (!normalized) {
    await pushUserScheduleDoc(uid, localData, clientId);
    return { action: 'pushed', hash: localHash, syncedAt: Date.now() };
  }

  const remoteHash = computeAppDataHash(normalized);
  const updatedAt = typeof raw?.updatedAt === 'number' ? raw.updatedAt : undefined;
  if (remoteHash !== localHash) {
    return { action: 'pulled', data: normalized, hash: remoteHash, syncedAt: Date.now(), updatedAt };
  }

  return { action: 'noop', hash: localHash, syncedAt: Date.now() };
}
