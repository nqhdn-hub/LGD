const BIOMETRIC_IDB_NAME = 'lgd_hung_keystore_v1';
const BIOMETRIC_IDB_VERSION = 1;
const BIOMETRIC_STORE_NAME = 'keys';
const BIOMETRIC_DEK_RECORD_KEY = 'primary_dek';

export function isIndexedDbAvailable(): boolean {
  try {
    return typeof window !== 'undefined' && Boolean(window.indexedDB);
  } catch {
    return false;
  }
}

function openBiometricKeystore(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (!isIndexedDbAvailable()) {
      resolve(null);
      return;
    }
    let settled = false;
    let timerId: number | undefined;
    const finish = (db: IDBDatabase | null) => {
      if (settled) {
        if (db) {
          try {
            db.close();
          } catch {}
        }
        return;
      }
      settled = true;
      if (timerId !== undefined) {
        window.clearTimeout(timerId);
      }
      resolve(db);
    };

    try {
      timerId = window.setTimeout(() => finish(null), 3000);
      const req = window.indexedDB.open(BIOMETRIC_IDB_NAME, BIOMETRIC_IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(BIOMETRIC_STORE_NAME)) {
          db.createObjectStore(BIOMETRIC_STORE_NAME);
        }
      };
      req.onsuccess = () => finish(req.result);
      req.onerror = () => finish(null);
      req.onblocked = () => finish(null);
    } catch {
      finish(null);
    }
  });
}

function isValidNonExtractableAesKey(value: unknown): value is CryptoKey {
  if (typeof CryptoKey === 'undefined' || !(value instanceof CryptoKey)) {
    return false;
  }
  return (
    value.type === 'secret' &&
    value.extractable === false &&
    value.algorithm?.name === 'AES-GCM' &&
    value.usages.includes('encrypt') &&
    value.usages.includes('decrypt')
  );
}

/**
 * Persists the non-extractable DEK CryptoKey inside IndexedDB so WebAuthn biometric unlock
 * can load it into RAM without storing any raw key bytes in localStorage.
 */
export async function saveBiometricDek(dek: CryptoKey): Promise<boolean> {
  if (!isValidNonExtractableAesKey(dek)) {
    return false;
  }
  const db = await openBiometricKeystore();
  if (!db) {
    return false;
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(BIOMETRIC_STORE_NAME, 'readwrite');
      const store = tx.objectStore(BIOMETRIC_STORE_NAME);
      const putReq = store.put(dek, BIOMETRIC_DEK_RECORD_KEY);

      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        try {
          db.close();
        } catch {}
        resolve(ok);
      };

      putReq.onerror = () => finish(false);
      tx.oncomplete = () => finish(true);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch {
      try {
        db.close();
      } catch {}
      resolve(false);
    }
  });
}

/**
 * Loads the non-extractable DEK CryptoKey from IndexedDB if present and valid.
 */
export async function loadBiometricDek(): Promise<CryptoKey | null> {
  const db = await openBiometricKeystore();
  if (!db) {
    return null;
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(BIOMETRIC_STORE_NAME, 'readonly');
      const store = tx.objectStore(BIOMETRIC_STORE_NAME);
      const getReq = store.get(BIOMETRIC_DEK_RECORD_KEY);

      let settled = false;
      const finish = (key: CryptoKey | null) => {
        if (settled) return;
        settled = true;
        try {
          db.close();
        } catch {}
        resolve(key);
      };

      getReq.onsuccess = () => {
        const result = getReq.result;
        finish(isValidNonExtractableAesKey(result) ? result : null);
      };
      getReq.onerror = () => finish(null);
      tx.onerror = () => finish(null);
      tx.onabort = () => finish(null);
    } catch {
      try {
        db.close();
      } catch {}
      resolve(null);
    }
  });
}

export async function hasBiometricDek(): Promise<boolean> {
  const key = await loadBiometricDek();
  return key !== null;
}

/**
 * Deletes the DEK CryptoKey from IndexedDB (when disabling biometrics, signing out, or clearing data).
 */
export async function clearBiometricDek(): Promise<void> {
  const db = await openBiometricKeystore();
  if (!db) {
    return;
  }

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(BIOMETRIC_STORE_NAME, 'readwrite');
      const store = tx.objectStore(BIOMETRIC_STORE_NAME);
      const delReq = store.delete(BIOMETRIC_DEK_RECORD_KEY);

      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        try {
          db.close();
        } catch {}
        resolve();
      };

      delReq.onerror = () => finish();
      tx.oncomplete = () => finish();
      tx.onerror = () => finish();
      tx.onabort = () => finish();
    } catch {
      try {
        db.close();
      } catch {}
      resolve();
    }
  });
}
