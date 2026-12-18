import {
  decryptJsonWithKey,
  encryptJsonWithDek,
  isEncryptedEnvelopeV2,
  isWebCryptoAvailable,
} from './cryptoStorage';
import type { RamEncryptionSession } from './storage';

const GEMINI_API_KEY_STORAGE = 'lgd_hung_gemini_api_key_v1';

interface PlainAiKeyPayload {
  __lgdPlainAiKey: 1;
  apiKey: string;
  updatedAt: string;
}

function parseRawEntry(): unknown {
  try {
    const raw = window.localStorage.getItem(GEMINI_API_KEY_STORAGE);
    if (!raw) return null;
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function isPlainPayload(raw: unknown): raw is PlainAiKeyPayload {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Partial<PlainAiKeyPayload>;
  return (
    obj.__lgdPlainAiKey === 1 &&
    typeof obj.apiKey === 'string' &&
    obj.apiKey.trim().length > 0
  );
}

export function hasStoredGeminiApiKey(): boolean {
  if (typeof window === 'undefined') return false;
  const parsed = parseRawEntry();
  return isEncryptedEnvelopeV2(parsed) || isPlainPayload(parsed);
}

export function isStoredGeminiApiKeyEncrypted(): boolean {
  if (typeof window === 'undefined') return false;
  return isEncryptedEnvelopeV2(parseRawEntry());
}

export function maskGeminiApiKey(apiKey: string | null | undefined): string {
  const clean = (apiKey ?? '').trim();
  if (!clean) return '';
  if (clean.length <= 10) return '••••••••';
  return `${clean.slice(0, 6)}••••••${clean.slice(-4)}`;
}

export async function saveGeminiApiKey(
  apiKey: string,
  ramSession: RamEncryptionSession | null
): Promise<void> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    deleteGeminiApiKey();
    return;
  }

  const updatedAt = new Date().toISOString();

  if (ramSession && isWebCryptoAvailable()) {
    const envelope = await encryptJsonWithDek(
      JSON.stringify({ apiKey: cleanKey, updatedAt }),
      ramSession
    );
    window.localStorage.setItem(GEMINI_API_KEY_STORAGE, JSON.stringify(envelope));
    return;
  }

  const plain: PlainAiKeyPayload = {
    __lgdPlainAiKey: 1,
    apiKey: cleanKey,
    updatedAt,
  };
  window.localStorage.setItem(GEMINI_API_KEY_STORAGE, JSON.stringify(plain));
}

export async function loadGeminiApiKey(
  ramSession: RamEncryptionSession | null
): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  const parsed = parseRawEntry();
  if (!parsed) return null;

  if (isEncryptedEnvelopeV2(parsed)) {
    if (!ramSession || !isWebCryptoAvailable()) {
      return null;
    }
    try {
      const jsonStr = await decryptJsonWithKey(parsed, ramSession.dek);
      const data = JSON.parse(jsonStr) as { apiKey?: unknown };
      return typeof data.apiKey === 'string' && data.apiKey.trim()
        ? data.apiKey.trim()
        : null;
    } catch {
      return null;
    }
  }

  if (isPlainPayload(parsed)) {
    const cleanKey = parsed.apiKey.trim();
    // Auto-upgrade plain key to Key Wrapping AES-GCM if DEK session is now active
    if (ramSession && isWebCryptoAvailable() && cleanKey) {
      try {
        await saveGeminiApiKey(cleanKey, ramSession);
      } catch {
        // Ignore non-fatal upgrade error
      }
    }
    return cleanKey || null;
  }

  return null;
}

export async function reencryptStoredGeminiApiKey(
  ramSession: RamEncryptionSession | null,
  knownPlaintextKey?: string | null
): Promise<void> {
  if (typeof window === 'undefined') return;
  const parsed = parseRawEntry();

  if (knownPlaintextKey && knownPlaintextKey.trim()) {
    await saveGeminiApiKey(knownPlaintextKey.trim(), ramSession);
    return;
  }

  if (isPlainPayload(parsed) && ramSession) {
    await saveGeminiApiKey(parsed.apiKey, ramSession);
  }
}

export function deleteGeminiApiKey(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(GEMINI_API_KEY_STORAGE);
}
