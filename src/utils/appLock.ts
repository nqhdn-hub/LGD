import type { AppLockConfig, AppLockMode } from '../types/schedule';
import {
  ENCRYPTION_SALT_BYTES,
  isWebCryptoAvailable,
  PBKDF2_ITERATIONS,
} from './cryptoStorage';

export const APP_LOCK_STORAGE_KEY = 'lgd_hung_app_lock_v1';
export const APP_LOCK_SESSION_KEY = 'lgd_hung_app_unlocked_session';
export const APP_LOCK_BIOMETRIC_CRED_KEY = 'lgd_hung_biometric_cred_v1';
export const LAST_HIDDEN_AT_KEY = 'lgd_last_hidden_at';
export const AUTO_LOCK_GRACE_MS = 60_000;

const RECOVERY_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// Deterministic pure-TS SHA-256 fallback for environments without Web Crypto SubtleCrypto (e.g. insecure LAN HTTP)
function sha256Fallback(message: string): string {
  const bytes = new TextEncoder().encode(message);
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);

  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);

  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let i = 0; i < paddedLen; i += 64) {
    for (let t = 0; t < 16; t++) {
      w[t] = view.getUint32(i + t * 4, false);
    }
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
      const s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
    }

    let a = H[0];
    let b = H[1];
    let c = H[2];
    let d = H[3];
    let e = H[4];
    let f = H[5];
    let g = H[6];
    let h = H[7];

    for (let t = 0; t < 64; t++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[t] + w[t]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }

  return Array.from(H)
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

export async function sha256Hex(message: string): Promise<string> {
  if (typeof window !== 'undefined' && window.crypto?.subtle) {
    try {
      const data = new TextEncoder().encode(message);
      const digest = await window.crypto.subtle.digest('SHA-256', data);
      return bytesToHex(new Uint8Array(digest));
    } catch {
      return sha256Fallback(message);
    }
  }
  return sha256Fallback(message);
}

export function generateRandomSalt(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLength; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytesToHex(bytes);
}

export function generateRecoveryCode(): string {
  const randomValues = new Uint8Array(12);
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(randomValues);
  } else {
    for (let i = 0; i < randomValues.length; i++) {
      randomValues[i] = Math.floor(Math.random() * 256);
    }
  }
  let chars = '';
  for (let i = 0; i < 12; i++) {
    chars += RECOVERY_CHARSET[randomValues[i] % RECOVERY_CHARSET.length];
  }
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

export function normalizeRecoveryCode(raw: string): string {
  return raw.replace(/[\s-]+/g, '').toUpperCase();
}

async function hashWithSalt(secret: string, salt: string): Promise<string> {
  return sha256Hex(`${salt}:${secret}`);
}

export async function createAppLockConfig(options: {
  mode: AppLockMode;
  credential: string;
  autoLockOnLeave: boolean;
  customRecoveryCode?: string;
}): Promise<{ config: AppLockConfig; recoveryCode: string }> {
  const credentialSalt = generateRandomSalt();
  const recoveryCodeSalt = generateRandomSalt();
  const encryptionSalt = generateRandomSalt(ENCRYPTION_SALT_BYTES);
  const trimmedCustom = options.customRecoveryCode?.trim();
  const recoveryCode = trimmedCustom ? trimmedCustom : generateRecoveryCode();

  const credentialHash = await hashWithSalt(options.credential, credentialSalt);
  const recoveryCodeHash = await hashWithSalt(
    normalizeRecoveryCode(recoveryCode),
    recoveryCodeSalt
  );

  return {
    config: {
      enabled: true,
      mode: options.mode,
      credentialHash,
      credentialSalt,
      recoveryCodeHash,
      recoveryCodeSalt,
      encryptionSalt,
      encryptionIterations: PBKDF2_ITERATIONS,
      autoLockOnLeave: options.autoLockOnLeave,
      updatedAt: new Date().toISOString(),
    },
    recoveryCode,
  };
}

export async function regenerateAppLockRecoveryCode(
  existing: AppLockConfig,
  customRecoveryCode?: string
): Promise<{ config: AppLockConfig; recoveryCode: string }> {
  const recoveryCodeSalt = generateRandomSalt();
  const trimmedCustom = customRecoveryCode?.trim();
  const recoveryCode = trimmedCustom ? trimmedCustom : generateRecoveryCode();
  const recoveryCodeHash = await hashWithSalt(
    normalizeRecoveryCode(recoveryCode),
    recoveryCodeSalt
  );

  return {
    config: {
      ...existing,
      recoveryCodeHash,
      recoveryCodeSalt,
      updatedAt: new Date().toISOString(),
    },
    recoveryCode,
  };
}

export async function verifyAppLockCredential(
  config: AppLockConfig,
  input: string
): Promise<boolean> {
  if (!config.credentialHash || !config.credentialSalt) return false;
  const candidate = await hashWithSalt(input, config.credentialSalt);
  return candidate === config.credentialHash;
}

export async function verifyAppLockRecoveryCode(
  config: AppLockConfig,
  input: string
): Promise<boolean> {
  if (!config.recoveryCodeHash || !config.recoveryCodeSalt) return false;
  const normalized = normalizeRecoveryCode(input);
  if (!normalized) return false;
  const candidate = await hashWithSalt(normalized, config.recoveryCodeSalt);
  return candidate === config.recoveryCodeHash;
}

export function getAppLockModeLabel(mode: AppLockMode): string {
  switch (mode) {
    case 'pin4':
      return 'Mã PIN 4 số';
    case 'pin6':
      return 'Mã PIN 6 số';
    case 'password':
      return 'Mật khẩu';
  }
}

export function normalizeAppLockConfig(raw: unknown): AppLockConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const mode = obj.mode;
  if (mode !== 'pin4' && mode !== 'pin6' && mode !== 'password') return undefined;
  if (typeof obj.credentialHash !== 'string' || !obj.credentialHash) return undefined;
  if (typeof obj.credentialSalt !== 'string' || !obj.credentialSalt) return undefined;
  if (typeof obj.recoveryCodeHash !== 'string' || !obj.recoveryCodeHash) return undefined;
  if (typeof obj.recoveryCodeSalt !== 'string' || !obj.recoveryCodeSalt) return undefined;

  return {
    enabled: Boolean(obj.enabled),
    mode,
    credentialHash: obj.credentialHash,
    credentialSalt: obj.credentialSalt,
    recoveryCodeHash: obj.recoveryCodeHash,
    recoveryCodeSalt: obj.recoveryCodeSalt,
    ...(typeof obj.encryptionSalt === 'string' && obj.encryptionSalt.length >= 16
      ? { encryptionSalt: obj.encryptionSalt }
      : {}),
    ...(typeof obj.encryptionIterations === 'number' &&
    Number.isFinite(obj.encryptionIterations) &&
    obj.encryptionIterations >= 10_000
      ? { encryptionIterations: obj.encryptionIterations }
      : {}),
    autoLockOnLeave: obj.autoLockOnLeave !== false,
    ...(obj.biometricEnabled !== undefined
      ? { biometricEnabled: Boolean(obj.biometricEnabled) }
      : {}),
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : new Date().toISOString(),
  };
}

export function loadStandaloneAppLock(): AppLockConfig | undefined {
  try {
    const raw = localStorage.getItem(APP_LOCK_STORAGE_KEY);
    if (!raw) return undefined;
    return normalizeAppLockConfig(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

export function saveStandaloneAppLock(config?: AppLockConfig): void {
  try {
    if (!config) {
      localStorage.removeItem(APP_LOCK_STORAGE_KEY);
    } else {
      localStorage.setItem(APP_LOCK_STORAGE_KEY, JSON.stringify(config));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function markAppUnlockedForSession(): void {
  try {
    sessionStorage.setItem(APP_LOCK_SESSION_KEY, '1');
  } catch {}
}

export function clearAppUnlockedForSession(): void {
  try {
    sessionStorage.removeItem(APP_LOCK_SESSION_KEY);
  } catch {}
}

export function isAppUnlockedInSession(): boolean {
  try {
    return sessionStorage.getItem(APP_LOCK_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

export function readAppHiddenTimestamp(): number | null {
  try {
    const raw = localStorage.getItem(LAST_HIDDEN_AT_KEY);
    if (!raw) return null;
    const ts = Number(raw);
    return Number.isFinite(ts) && ts > 0 ? ts : null;
  } catch {
    return null;
  }
}

export function recordAppHiddenTimestamp(now = Date.now()): void {
  try {
    const existing = readAppHiddenTimestamp();
    if (existing !== null) return;
    localStorage.setItem(LAST_HIDDEN_AT_KEY, String(now));
  } catch {}
}

export function clearAppHiddenTimestamp(): void {
  try {
    localStorage.removeItem(LAST_HIDDEN_AT_KEY);
  } catch {}
}

export function evaluateAutoLockOnMount(
  lock?: AppLockConfig,
  encryptedOnDisk = false,
  now = Date.now()
): boolean {
  if (!lock?.enabled || !lock.credentialHash) {
    clearAppHiddenTimestamp();
    return false;
  }

  // Since derived AES-GCM key is kept exclusively in RAM (never in localStorage/sessionStorage),
  // a fresh mount/reload requires entering PIN to re-derive the key and decrypt local data.
  if (encryptedOnDisk || isWebCryptoAvailable()) {
    clearAppHiddenTimestamp();
    clearAppUnlockedForSession();
    return true;
  }

  const hiddenAt = readAppHiddenTimestamp();
  clearAppHiddenTimestamp();

  if (!lock.autoLockOnLeave) {
    return !isAppUnlockedInSession();
  }

  if (hiddenAt !== null) {
    const elapsed = now - hiddenAt;
    if (elapsed >= AUTO_LOCK_GRACE_MS) {
      clearAppUnlockedForSession();
      return true;
    }
    markAppUnlockedForSession();
    return false;
  }

  return !isAppUnlockedInSession();
}

export function evaluateAutoLockOnResume(
  lock?: AppLockConfig,
  currentlyLocked = false,
  now = Date.now()
): boolean {
  if (!lock?.enabled || !lock.credentialHash) {
    clearAppHiddenTimestamp();
    return false;
  }

  const hiddenAt = readAppHiddenTimestamp();
  clearAppHiddenTimestamp();

  if (currentlyLocked) {
    return true;
  }

  if (!lock.autoLockOnLeave) {
    return false;
  }

  if (hiddenAt !== null) {
    const elapsed = now - hiddenAt;
    if (elapsed >= AUTO_LOCK_GRACE_MS) {
      clearAppUnlockedForSession();
      return true;
    }
    markAppUnlockedForSession();
    return false;
  }

  return false;
}

export const BIOMETRIC_UNSUPPORTED_MESSAGE =
  'Thiết bị hoặc môi trường hiện tại chưa hỗ trợ vân tay, vui lòng mở app ở chế độ HTTPS / cài đặt PWA.';

function arrayBufferToBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToArrayBuffer(base64url: string): ArrayBuffer {
  const padding = '='.repeat((4 - (base64url.length % 4)) % 4);
  const base64 = (base64url + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const view = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i++) {
    view[i] = raw.charCodeAt(i);
  }
  return buffer;
}

function createChallengeBuffer(byteLength = 32): ArrayBuffer {
  const buffer = new ArrayBuffer(byteLength);
  const view = new Uint8Array(buffer);
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(view);
  } else {
    for (let i = 0; i < byteLength; i++) {
      view[i] = Math.floor(Math.random() * 256);
    }
  }
  return buffer;
}

export function loadBiometricCredentialId(): string | null {
  try {
    const val = localStorage.getItem(APP_LOCK_BIOMETRIC_CRED_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function saveBiometricCredentialId(credentialId?: string | null): void {
  try {
    if (!credentialId) {
      localStorage.removeItem(APP_LOCK_BIOMETRIC_CRED_KEY);
    } else {
      localStorage.setItem(APP_LOCK_BIOMETRIC_CRED_KEY, credentialId);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function isBiometricReady(config?: AppLockConfig): boolean {
  return Boolean(config?.enabled && config?.biometricEnabled && loadBiometricCredentialId());
}

export async function isBiometricPlatformAvailable(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (!window.isSecureContext) return false;
  if (
    !window.PublicKeyCredential ||
    typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !== 'function'
  ) {
    return false;
  }
  if (!navigator.credentials || typeof navigator.credentials.create !== 'function') {
    return false;
  }
  try {
    return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

export async function registerBiometricCredential(): Promise<
  | { ok: true; credentialId: string }
  | { ok: false; message: string }
> {
  const available = await isBiometricPlatformAvailable();
  if (!available) {
    return { ok: false, message: BIOMETRIC_UNSUPPORTED_MESSAGE };
  }

  const inIframe = (() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();

  try {
    const userId = createChallengeBuffer(16);
    const challenge = createChallengeBuffer(32);

    const credential = (await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: {
          name: 'LGD HUNG',
        },
        user: {
          id: userId,
          name: 'lgd-hung-local',
          displayName: 'LGD HUNG',
        },
        pubKeyCredParams: [
          { alg: -7, type: 'public-key' },
          { alg: -257, type: 'public-key' },
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
        },
        timeout: 60000,
        attestation: 'none',
      },
    })) as PublicKeyCredential | null;

    if (!credential || !credential.rawId) {
      return { ok: false, message: BIOMETRIC_UNSUPPORTED_MESSAGE };
    }

    const credentialId = arrayBufferToBase64Url(credential.rawId);
    saveBiometricCredentialId(credentialId);
    return { ok: true, credentialId };
  } catch (err) {
    const name = err instanceof DOMException ? err.name : '';
    if (
      inIframe ||
      name === 'SecurityError' ||
      name === 'NotSupportedError' ||
      name === 'NotAllowedError'
    ) {
      return { ok: false, message: BIOMETRIC_UNSUPPORTED_MESSAGE };
    }
    return { ok: false, message: BIOMETRIC_UNSUPPORTED_MESSAGE };
  }
}

export async function verifyBiometricCredential(): Promise<{
  ok: boolean;
  cancelled?: boolean;
  message?: string;
}> {
  const credentialId = loadBiometricCredentialId();
  if (!credentialId) {
    return { ok: false, message: 'Chưa tìm thấy khóa vân tay trên thiết bị này.' };
  }
  if (
    typeof window === 'undefined' ||
    !window.PublicKeyCredential ||
    !navigator.credentials ||
    typeof navigator.credentials.get !== 'function'
  ) {
    return { ok: false, message: BIOMETRIC_UNSUPPORTED_MESSAGE };
  }

  try {
    const assertion = (await navigator.credentials.get({
      publicKey: {
        challenge: createChallengeBuffer(32),
        allowCredentials: [
          {
            id: base64UrlToArrayBuffer(credentialId),
            type: 'public-key',
          },
        ],
        userVerification: 'required',
        timeout: 60000,
      },
    })) as PublicKeyCredential | null;

    if (!assertion) {
      return { ok: false, cancelled: true };
    }
    return { ok: true };
  } catch (err) {
    const name = err instanceof DOMException ? err.name : '';
    if (name === 'AbortError' || name === 'NotAllowedError') {
      return { ok: false, cancelled: true };
    }
    return { ok: false, message: BIOMETRIC_UNSUPPORTED_MESSAGE };
  }
}
