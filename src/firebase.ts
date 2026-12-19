import { deleteApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, type Auth } from 'firebase/auth';
import {
  enableIndexedDbPersistence,
  getFirestore,
  type Firestore,
} from 'firebase/firestore';

export const FIREBASE_CONFIG_OVERRIDE_KEY = 'lgd_firebase_config_override';

export interface FirebaseRuntimeConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
  ownerUid?: string;
}

export interface ResolvedFirebaseConfig extends FirebaseRuntimeConfig {
  source: 'localStorage' | 'env' | 'none';
}

function normalizeConfigFields(
  raw?: Partial<FirebaseRuntimeConfig> | null
): FirebaseRuntimeConfig {
  const ownerUid = typeof raw?.ownerUid === 'string' ? raw.ownerUid.trim() : '';
  return {
    apiKey: typeof raw?.apiKey === 'string' ? raw.apiKey.trim() : '',
    authDomain: typeof raw?.authDomain === 'string' ? raw.authDomain.trim() : '',
    projectId: typeof raw?.projectId === 'string' ? raw.projectId.trim() : '',
    appId: typeof raw?.appId === 'string' ? raw.appId.trim() : '',
    ...(ownerUid ? { ownerUid } : {}),
  };
}

export function isCompleteFirebaseConfig(
  cfg?: Partial<FirebaseRuntimeConfig> | null
): boolean {
  return Boolean(
    cfg?.apiKey?.trim() &&
      cfg?.authDomain?.trim() &&
      cfg?.projectId?.trim() &&
      cfg?.appId?.trim()
  );
}

export function getEnvFirebaseConfig(): FirebaseRuntimeConfig {
  const env = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;
  return normalizeConfigFields({
    apiKey: env?.VITE_FIREBASE_API_KEY,
    authDomain: env?.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: env?.VITE_FIREBASE_PROJECT_ID,
    appId: env?.VITE_FIREBASE_APP_ID,
    ownerUid: env?.VITE_OWNER_UID,
  });
}

export function loadFirebaseConfigOverride(): FirebaseRuntimeConfig | null {
  if (typeof window === 'undefined' || !window.localStorage) {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(FIREBASE_CONFIG_OVERRIDE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FirebaseRuntimeConfig>;
    const normalized = normalizeConfigFields(parsed);
    if (
      !normalized.apiKey &&
      !normalized.authDomain &&
      !normalized.projectId &&
      !normalized.appId &&
      !normalized.ownerUid
    ) {
      return null;
    }
    return normalized;
  } catch {
    return null;
  }
}

export function saveFirebaseConfigOverride(
  config: FirebaseRuntimeConfig
): FirebaseRuntimeConfig {
  const normalized = normalizeConfigFields(config);
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(
      FIREBASE_CONFIG_OVERRIDE_KEY,
      JSON.stringify(normalized)
    );
  }
  return normalized;
}

export function clearFirebaseConfigOverride(): void {
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.removeItem(FIREBASE_CONFIG_OVERRIDE_KEY);
  }
}

export function parseFirebaseConfigSnippet(
  input: string
): Partial<FirebaseRuntimeConfig> | null {
  const text = input.trim();
  if (!text) return null;

  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (parsed && typeof parsed === 'object') {
      const normalized = normalizeConfigFields({
        apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
        authDomain: typeof parsed.authDomain === 'string' ? parsed.authDomain : '',
        projectId: typeof parsed.projectId === 'string' ? parsed.projectId : '',
        appId: typeof parsed.appId === 'string' ? parsed.appId : '',
        ownerUid:
          typeof parsed.ownerUid === 'string'
            ? parsed.ownerUid
            : typeof parsed.VITE_OWNER_UID === 'string'
            ? parsed.VITE_OWNER_UID
            : '',
      });
      if (
        normalized.apiKey ||
        normalized.authDomain ||
        normalized.projectId ||
        normalized.appId ||
        normalized.ownerUid
      ) {
        return normalized;
      }
    }
  } catch {
    // Fallback to JS snippet / key-value extraction
  }

  const extractField = (keys: string[]): string => {
    for (const key of keys) {
      const regex = new RegExp(
        `(?:["'\`]?${key}["'\`]?\\s*[:=]\\s*["'\`])([^"'\`\\n]+)(?:["'\`])`,
        'i'
      );
      const match = text.match(regex);
      if (match?.[1]?.trim()) {
        return match[1].trim();
      }
    }
    return '';
  };

  const extracted = normalizeConfigFields({
    apiKey: extractField(['apiKey', 'VITE_FIREBASE_API_KEY']),
    authDomain: extractField(['authDomain', 'VITE_FIREBASE_AUTH_DOMAIN']),
    projectId: extractField(['projectId', 'VITE_FIREBASE_PROJECT_ID']),
    appId: extractField(['appId', 'VITE_FIREBASE_APP_ID']),
    ownerUid: extractField(['ownerUid', 'VITE_OWNER_UID']),
  });

  if (
    !extracted.apiKey &&
    !extracted.authDomain &&
    !extracted.projectId &&
    !extracted.appId &&
    !extracted.ownerUid
  ) {
    return null;
  }

  return extracted;
}

export function getFirebaseConfig(): ResolvedFirebaseConfig {
  const override = loadFirebaseConfigOverride();
  const env = getEnvFirebaseConfig();

  if (override && isCompleteFirebaseConfig(override)) {
    return {
      ...override,
      ...(override.ownerUid || env.ownerUid
        ? { ownerUid: override.ownerUid || env.ownerUid }
        : {}),
      source: 'localStorage',
    };
  }

  if (isCompleteFirebaseConfig(env)) {
    return {
      ...env,
      source: 'env',
    };
  }

  return {
    apiKey: override?.apiKey || env.apiKey,
    authDomain: override?.authDomain || env.authDomain,
    projectId: override?.projectId || env.projectId,
    appId: override?.appId || env.appId,
    ...(override?.ownerUid || env.ownerUid
      ? { ownerUid: override?.ownerUid || env.ownerUid }
      : {}),
    source: 'none',
  };
}

export let isFirebaseConfigured = false;
export let app: FirebaseApp | null = null;
export let db: Firestore | null = null;
export let auth: Auth | null = null;
export let googleProvider: GoogleAuthProvider | null = null;
export let persistencePromise: Promise<void> = Promise.resolve();

function initFirebaseInstancesSync(): void {
  const resolved = getFirebaseConfig();
  isFirebaseConfigured = resolved.source !== 'none';

  if (!isFirebaseConfigured) {
    app = null;
    db = null;
    auth = null;
    googleProvider = null;
    persistencePromise = Promise.resolve();
    return;
  }

  const firebaseConfig = {
    apiKey: resolved.apiKey,
    authDomain: resolved.authDomain,
    projectId: resolved.projectId,
    appId: resolved.appId,
  };

  app = getApps()[0] ?? initializeApp(firebaseConfig);
  db = getFirestore(app);
  auth = getAuth(app);
  googleProvider = new GoogleAuthProvider();
  googleProvider.setCustomParameters({ prompt: 'select_account' });

  persistencePromise = enableIndexedDbPersistence(db).catch(
    (err: { code?: string }) => {
      if (err?.code !== 'failed-precondition' && err?.code !== 'unimplemented') {
        console.warn('Firestore IndexedDB persistence unavailable:', err);
      }
    }
  );
}

initFirebaseInstancesSync();

export async function reinitializeFirebase(): Promise<boolean> {
  const existingApps = getApps();
  for (const existingApp of existingApps) {
    try {
      await deleteApp(existingApp);
    } catch (err) {
      console.warn('Unable to delete previous Firebase app instance:', err);
    }
  }
  app = null;
  db = null;
  auth = null;
  googleProvider = null;
  persistencePromise = Promise.resolve();
  isFirebaseConfigured = false;

  initFirebaseInstancesSync();
  return isFirebaseConfigured;
}
