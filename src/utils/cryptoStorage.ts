export const PBKDF2_ITERATIONS = 150_000;
export const AES_GCM_IV_BYTES = 12;
export const ENCRYPTION_SALT_BYTES = 16;

export interface EncryptedStorageEnvelope {
  __lgdEncrypted: 1;
  alg: 'AES-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string; // hex-encoded random salt
  iv: string; // base64-encoded random 12-byte IV
  ciphertext: string; // base64-encoded AES-GCM ciphertext
}

export function isWebCryptoAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.crypto?.subtle) &&
    typeof window.crypto.getRandomValues === 'function'
  );
}

export function isEncryptedEnvelope(raw: unknown): raw is EncryptedStorageEnvelope {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Partial<EncryptedStorageEnvelope>;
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

/**
 * Derives a non-extractable 256-bit AES-GCM CryptoKey from the user's PIN/password
 * using PBKDF2-HMAC-SHA256 and a random salt. The derived key stays in RAM only.
 */
export async function deriveEncryptionKeyFromCredential(
  credential: string,
  saltHex: string,
  iterations = PBKDF2_ITERATIONS
): Promise<CryptoKey> {
  if (!isWebCryptoAvailable()) {
    throw new Error('Web Crypto API is unavailable in this browser context.');
  }
  const encoded = new TextEncoder().encode(credential);
  const baseKey = await window.crypto.subtle.importKey(
    'raw',
    toArrayBuffer(encoded),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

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
    false, // Non-extractable: raw key material can never be exported
    ['encrypt', 'decrypt']
  );
}

/**
 * Encrypts a UTF-8 JSON string using AES-GCM with a fresh random 12-byte IV on every write.
 */
export async function encryptJsonWithKey(
  plaintextJson: string,
  key: CryptoKey,
  saltHex: string,
  iterations = PBKDF2_ITERATIONS
): Promise<EncryptedStorageEnvelope> {
  if (!isWebCryptoAvailable()) {
    throw new Error('Web Crypto API is unavailable in this browser context.');
  }
  const iv = new Uint8Array(AES_GCM_IV_BYTES);
  window.crypto.getRandomValues(iv);

  const plaintextBytes = new TextEncoder().encode(plaintextJson);
  const encryptedBuffer = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(plaintextBytes)
  );

  return {
    __lgdEncrypted: 1,
    alg: 'AES-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations,
    salt: saltHex,
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuffer)),
  };
}

/**
 * Decrypts an EncryptedStorageEnvelope back into its UTF-8 JSON string using AES-GCM.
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
