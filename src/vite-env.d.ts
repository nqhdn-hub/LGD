/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_FIREBASE_API_KEY?: string;
  readonly VITE_FIREBASE_APP_ID?: string;
  readonly VITE_FIREBASE_AUTH_DOMAIN?: string;
  readonly VITE_FIREBASE_PROJECT_ID?: string;
  readonly VITE_OWNER_UID?: string;
  readonly VITE_ONESIGNAL_APP_ID?: string;
  readonly NEXT_PUBLIC_ONESIGNAL_APP_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface OneSignalPushSubscription {
  id?: string | null;
  token?: string | null;
  optedIn?: boolean;
  optIn: () => Promise<void>;
  optOut: () => Promise<void>;
  addEventListener?: (event: 'change', listener: () => void) => void;
  removeEventListener?: (event: 'change', listener: () => void) => void;
}

interface OneSignalNotificationsNamespace {
  permission?: boolean;
  permissionNative?: NotificationPermission;
  requestPermission: () => Promise<void>;
  addEventListener?: (event: 'permissionChange', listener: (granted: boolean) => void) => void;
}

interface OneSignalInstance {
  init: (options: {
    appId: string;
    serviceWorkerPath?: string;
    serviceWorkerParam?: { scope: string };
    allowLocalhostAsSecureOrigin?: boolean;
    notifyButton?: { enable: boolean };
  }) => Promise<void>;
  login: (externalId: string) => Promise<void>;
  logout: () => Promise<void>;
  Notifications: OneSignalNotificationsNamespace;
  User: {
    PushSubscription: OneSignalPushSubscription;
  };
}

type OneSignalDeferredCallback = (OneSignal: OneSignalInstance) => void | Promise<void>;

interface Window {
  OneSignal?: OneSignalInstance;
  OneSignalDeferred?: OneSignalDeferredCallback[];
}
