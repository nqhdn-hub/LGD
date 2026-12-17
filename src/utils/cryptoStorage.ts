export const PBKDF2_ITERATIONS = 150_000;
export const AES_GCM_IV_BYTES = 12;
export const ENCRYPTION_SALT_BYTES = 16;

export interface EncryptedStorageEnvelopeV1 {
  __lgdEncrypted: 1;
  alg: 'AES-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string; // hex-encoded random salt
  iv: string; // base64-encoded random 12-byte IV
  ciphertext: string; // base64-encoded AES-GCM ciphertext
}

export interface EncryptedStorageEnvelopeV2 {
  __lgdEncrypted: 2;
  alg: 'AES-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string; // hex-encoded random PBKDF2 salt for KEK
  wrapIv: string; // base64-encoded random 12-byte IV for wrapping DEK
  wrappedDek: string; // base64-encoded wrapped 256-bit DEK
  iv: string; // base64-encoded random 12-byte IV for encrypting AppData JSON with DEK
  ciphertext: string; // base64-encoded AES-GCM ciphertext
}

export type EncryptedStorageEnvelope =
  | EncryptedStorageEnvelopeV1
  | EncryptedStorageEnvelopeV2;

export interface WrappedDekSession {
  dek: CryptoKey; // non-extractable 256-bit AES-GCM DEK in RAM
  salt: string;
  iterations: number;
  wrapIv: string;
  wrappedDek: string;
}

export function isWebCryptoAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.crypto?.subtle) &&
    typeof window.crypto.getRandomValues === 'function'
  );
}

export function isEncryptedEnvelopeV1(raw: unknown): raw is EncryptedStorageEnvelopeV1 {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Partial<EncryptedStorageEnvelopeV1>;
  return (
    obj.__lgdEncrypted === 1 &&
    obj.alg === 'AES-GCM' &&
    obj.kdf === 'PBKDF2-SHA256' &&
    typeof obj.iterations === 'number' &&
    Number.isFinite(obj.iterations) &&
    obj.iterations >= 10_000 &&
    typeof obj.salt === 'string' &&
    obj.salt.length >= 16 &&
    typeof obj.iv === 'string' &&
    obj.iv.length > 0 &&
    typeof obj.ciphertext === 'string' &&
    obj.ciphertext.length > 0
  );
}

export function isEncryptedEnvelopeV2(raw: unknown): raw is EncryptedStorageEnvelopeV2 {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Partial<EncryptedStorageEnvelopeV2>;
  return (
    obj.__lgdEncrypted === 2 &&
    obj.alg === 'AES-GCM' &&
    obj.kdf === 'PBKDF2-SHA256' &&
    typeof obj.iterations === 'number' &&
    Number.isFinite(obj.iterations) &&
    obj.iterations >= 10_000 &&
    typeof obj.salt === 'string' &&
    obj.salt.length >= 16 &&
    typeof obj.wrapIv === 'string' &&
    obj.wrapIv.length > 0 &&
    typeof obj.wrappedDek === 'string' &&
    obj.wrappedDek.length > 0 &&
    typeof obj.iv === 'string' &&
    obj.iv.length > 0 &&
    typeof obj.ciphertext === 'string' &&
    obj.ciphertext.length > 0
  );
}

export function isEncryptedEnvelope(raw: unknown): raw is EncryptedStorageEnvelope {
  return isEncryptedEnvelopeV2(raw) || isEncryptedEnvelopeV1(raw);
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const len = Math.floor(clean.length / 2);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return window.btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buf).set(bytes);
  return buf;
}

async function importPbkdf2BaseKey(credential: string): Promise<CryptoKey> {
  if (!isWebCryptoAvailable()) {
    throw new Error('Web Crypto API is unavailable in this browser context.');
  }
  const encoded = new TextEncoder().encode(credential);
  return window.crypto.subtle.importKey(
    'raw',
    toArrayBuffer(encoded),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
}

/**
 * Legacy v1 helper: derives an AES-GCM encryption key directly from PIN/password
 * to decrypt v1 blobs during automatic migration to v2 DEK key wrapping.
 */
export async function deriveEncryptionKeyFromCredential(
  credential: string,
  saltHex: string,
  iterations = PBKDF2_ITERATIONS
): Promise<CryptoKey> {
  const baseKey = await importPbkdf2BaseKey(credential);
  const saltBytes = hexToBytes(saltHex);
  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(saltBytes),
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Derives a non-extractable 256-bit AES-GCM Key Encryption Key (KEK) from PIN/password
 * using PBKDF2-HMAC-SHA256. The KEK is only used to wrap/unwrap the random DEK.
 */
export async function deriveWrappingKeyFromCredential(
  credential: string,
  saltHex: string,
  iterations = PBKDF2_ITERATIONS
): Promise<CryptoKey> {
  const baseKey = await importPbkdf2BaseKey(credential);
  const saltBytes = hexToBytes(saltHex);
  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(saltBytes),
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['wrapKey', 'unwrapKey']
  );
}

/**
 * Generates a fresh random 256-bit AES-GCM DEK, wraps it using a KEK derived from the PIN,
 * and returns a non-extractable DEK handle alongside the wrapped DEK metadata.
 */
export async function generateAndWrapDek(
  credential: string,
  saltHex: string,
  iterations = PBKDF2_ITERATIONS
): Promise<WrappedDekSession> {
  if (!isWebCryptoAvailable()) {
    throw new Error('Web Crypto API is unavailable in this browser context.');
  }
  const kek = await deriveWrappingKeyFromCredential(credential, saltHex, iterations);
  const tempDek = await window.crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
  const wrapIv = new Uint8Array(AES_GCM_IV_BYTES);
  window.crypto.getRandomValues(wrapIv);

  const wrappedBuf = await window.crypto.subtle.wrapKey('raw', tempDek, kek, {
    name: 'AES-GCM',
    iv: toArrayBuffer(wrapIv),
  });
  const wrapIvB64 = bytesToBase64(wrapIv);
  const wrappedDekB64 = bytesToBase64(new Uint8Array(wrappedBuf));

  // Hold only a non-extractable CryptoKey handle in RAM / IndexedDB
  const dek = await unwrapDekWithKek(wrappedDekB64, wrapIvB64, kek, false);
  return {
    dek,
    salt: saltHex,
    iterations,
    wrapIv: wrapIvB64,
    wrappedDek: wrappedDekB64,
  };
}

/**
 * Unwraps a wrapped DEK using a KEK derived from PIN/password.
 */
export async function unwrapDekWithKek(
  wrappedDekB64: string,
  wrapIvB64: string,
  kek: CryptoKey,
  extractable = false
): Promise<CryptoKey> {
  if (!isWebCryptoAvailable()) {
    throw new Error('Web Crypto API is unavailable in this browser context.');
  }
  const wrappedBytes = base64ToBytes(wrappedDekB64);
  const wrapIvBytes = base64ToBytes(wrapIvB64);

  return window.crypto.subtle.unwrapKey(
    'raw',
    toArrayBuffer(wrappedBytes),
    kek,
    { name: 'AES-GCM', iv: toArrayBuffer(wrapIvBytes) },
    { name: 'AES-GCM', length: 256 },
    extractable,
    ['encrypt', 'decrypt']
  );
}

/**
 * Re-wraps an existing DEK with a new KEK derived from the new PIN without re-encrypting stored schedule data.
 */
export async function rewrapDekWithNewCredential(options: {
  wrappedDek: string;
  wrapIv: string;
  oldCredential: string;
  oldSalt: string;
  oldIterations: number;
  newCredential: string;
  newSalt: string;
  newIterations?: number;
}): Promise<WrappedDekSession> {
  const newIterations = options.newIterations ?? PBKDF2_ITERATIONS;
  const oldKek = await deriveWrappingKeyFromCredential(
    options.oldCredential,
    options.oldSalt,
    options.oldIterations
  );
  const tempDek = await unwrapDekWithKek(options.wrappedDek, options.wrapIv, oldKek, true);

  const newKek = await deriveWrappingKeyFromCredential(
    options.newCredential,
    options.newSalt,
    newIterations
  );
  const newWrapIv = new Uint8Array(AES_GCM_IV_BYTES);
  window.crypto.getRandomValues(newWrapIv);

  const newWrappedBuf = await window.crypto.subtle.wrapKey('raw', tempDek, newKek, {
    name: 'AES-GCM',
    iv: toArrayBuffer(newWrapIv),
  });
  const newWrapIvB64 = bytesToBase64(newWrapIv);
  const newWrappedDekB64 = bytesToBase64(new Uint8Array(newWrappedBuf));

  const dek = await unwrapDekWithKek(newWrappedDekB64, newWrapIvB64, newKek, false);
  return {
    dek,
    salt: options.newSalt,
    iterations: newIterations,
    wrapIv: newWrapIvB64,
    wrappedDek: newWrappedDekB64,
  };
}

/**
 * Encrypts a UTF-8 JSON string using the DEK (AES-GCM) with a fresh random 12-byte IV on every write.
 */
export async function encryptJsonWithDek(
  plaintextJson: string,
  session: WrappedDekSession
): Promise<EncryptedStorageEnvelopeV2> {
  if (!isWebCryptoAvailable()) {
    throw new Error('Web Crypto API is unavailable in this browser context.');
  }
  const iv = new Uint8Array(AES_GCM_IV_BYTES);
  window.crypto.getRandomValues(iv);

  const plaintextBytes = new TextEncoder().encode(plaintextJson);
  const encryptedBuffer = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    session.dek,
    toArrayBuffer(plaintextBytes)
  );

  return {
    __lgdEncrypted: 2,
    alg: 'AES-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations: session.iterations,
    salt: session.salt,
    wrapIv: session.wrapIv,
    wrappedDek: session.wrappedDek,
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuffer)),
  };
}

/**
 * Decrypts a v1 or v2 EncryptedStorageEnvelope back into its UTF-8 JSON string using AES-GCM.
 */
export async function decryptJsonWithKey(
  envelope: EncryptedStorageEnvelope,
  key: CryptoKey
): Promise<string> {
  if (!isWebCryptoAvailable()) {
    throw new Error('Web Crypto API is unavailable in this browser context.');
  }
  const iv = base64ToBytes(envelope.iv);
  const cipherBytes = base64ToBytes(envelope.ciphertext);
  const decryptedBuffer = await window.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(cipherBytes)
  );
  return new TextDecoder().decode(decryptedBuffer);
}
