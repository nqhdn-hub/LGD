import type { School, TeachingSession } from '../types/schedule';

const ONESIGNAL_SDK_SRC = 'https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js';

export interface OneSignalStatus {
  configured: boolean;
  appId: string;
  supported: boolean;
  initialized: boolean;
  permission: NotificationPermission | 'unsupported';
  optedIn: boolean;
  subscriptionId: string | null;
}

export interface SendReminderApiResult {
  ok: boolean;
  upcomingCount: number;
  sentCount: number;
  message: string;
}

let sdkLoadPromise: Promise<boolean> | null = null;
let initPromise: Promise<boolean> | null = null;
let initializedSuccessfully = false;
let lastInitError: string | null = null;

export function getOneSignalAppId(): string {
  const raw =
    import.meta.env.VITE_ONESIGNAL_APP_ID ||
    import.meta.env.NEXT_PUBLIC_ONESIGNAL_APP_ID ||
    '';
  return typeof raw === 'string' ? raw.trim() : '';
}

export function isOneSignalBrowserSupported(): boolean {
  if (typeof window === 'undefined') return false;
  if (!window.isSecureContext) return false;
  return 'Notification' in window && 'serviceWorker' in navigator;
}

export function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

function loadOneSignalScript(): Promise<boolean> {
  if (typeof document === 'undefined' || !isOneSignalBrowserSupported()) {
    return Promise.resolve(false);
  }
  if (window.OneSignal) {
    return Promise.resolve(true);
  }
  if (sdkLoadPromise) {
    return sdkLoadPromise;
  }

  sdkLoadPromise = new Promise<boolean>((resolve) => {
    window.OneSignalDeferred = window.OneSignalDeferred || [];

    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${ONESIGNAL_SDK_SRC}"]`
    );
    if (existing) {
      if (window.OneSignal) {
        resolve(true);
        return;
      }
      const timeout = window.setTimeout(() => resolve(Boolean(window.OneSignal)), 6000);
      existing.addEventListener(
        'load',
        () => {
          window.clearTimeout(timeout);
          resolve(true);
        },
        { once: true }
      );
      existing.addEventListener(
        'error',
        () => {
          window.clearTimeout(timeout);
          resolve(false);
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.src = ONESIGNAL_SDK_SRC;
    script.defer = true;
    script.async = true;

    const timeout = window.setTimeout(() => resolve(Boolean(window.OneSignal)), 8000);
    script.onload = () => {
      window.clearTimeout(timeout);
      resolve(true);
    };
    script.onerror = () => {
      window.clearTimeout(timeout);
      resolve(false);
    };
    document.head.appendChild(script);
  });

  return sdkLoadPromise;
}

function runWithOneSignal<T>(
  fn: (oneSignal: NonNullable<Window['OneSignal']>) => Promise<T> | T,
  timeoutMs = 8000
): Promise<T | null> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') {
      resolve(null);
      return;
    }
    if (window.OneSignal) {
      Promise.resolve(fn(window.OneSignal))
        .then(resolve)
        .catch(() => resolve(null));
      return;
    }

    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(null);
    }, timeoutMs);

    window.OneSignalDeferred = window.OneSignalDeferred || [];
    window.OneSignalDeferred.push(async (OneSignal: any) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      try {
        const res = await fn(OneSignal);
        resolve(res);
      } catch {
        resolve(null);
      }
    });
  });
}

export async function initOneSignalIfConfigured(): Promise<boolean> {
  const appId = getOneSignalAppId();
  if (!appId || !isOneSignalBrowserSupported()) {
    return false;
  }
  if (initializedSuccessfully) {
    return true;
  }
  if (initPromise) {
    return initPromise;
  }

  initPromise = (async () => {
    lastInitError = null;
    const loaded = await loadOneSignalScript();
    if (!loaded) {
      lastInitError = 'Không thể tải OneSignal Web SDK. Vui lòng kiểm tra kết nối mạng.';
      initPromise = null;
      return false;
    }

    const ok = await runWithOneSignal(async (OneSignal) => {
      try {
        await OneSignal.init({
          appId,
          serviceWorkerPath: 'OneSignalSDKWorker.js',
          serviceWorkerParam: { scope: '/' },
          allowLocalhostAsSecureOrigin: true,
        });
        initializedSuccessfully = true;
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err ?? '');
        if (msg.toLowerCase().includes('already initialized')) {
          initializedSuccessfully = true;
          return true;
        }
        lastInitError =
          'Không thể khởi tạo OneSignal trên tên miền hiện tại (kiểm tra Site URL trong OneSignal Dashboard).';
        return false;
      }
    }, 10000);

    if (!ok) {
      initPromise = null;
      return false;
    }
    return true;
  })();

  return initPromise;
}

export async function getOneSignalStatus(): Promise<OneSignalStatus> {
  const appId = getOneSignalAppId();
  const supported = isOneSignalBrowserSupported();
  const permission = getBrowserNotificationPermission();

  if (!appId || !supported) {
    return {
      configured: Boolean(appId),
      appId,
      supported,
      initialized: false,
      permission,
      optedIn: false,
      subscriptionId: null,
    };
  }

  const os = window.OneSignal;
  if (!os || !initializedSuccessfully) {
    return {
      configured: true,
      appId,
      supported,
      initialized: initializedSuccessfully,
      permission,
      optedIn: false,
      subscriptionId: null,
    };
  }

  const sub = os.User?.PushSubscription;
  return {
    configured: true,
    appId,
    supported,
    initialized: initializedSuccessfully,
    permission,
    optedIn: Boolean(sub?.optedIn),
    subscriptionId: typeof sub?.id === 'string' && sub.id.trim() ? sub.id.trim() : null,
  };
}

export async function enableOneSignalPush(externalUserId?: string): Promise<{
  ok: boolean;
  message: string;
  status: OneSignalStatus;
}> {
  const appId = getOneSignalAppId();
  if (!appId) {
    return {
      ok: false,
      message:
        'Chưa cấu hình biến môi trường VITE_ONESIGNAL_APP_ID hoặc NEXT_PUBLIC_ONESIGNAL_APP_ID.',
      status: await getOneSignalStatus(),
    };
  }

  if (!isOneSignalBrowserSupported()) {
    return {
      ok: false,
      message:
        'Trình duyệt hoặc môi trường hiện tại chưa hỗ trợ Web Push (yêu cầu HTTPS / PWA).',
      status: await getOneSignalStatus(),
    };
  }

  const ready = await initOneSignalIfConfigured();
  if (!ready || !window.OneSignal) {
    return {
      ok: false,
      message:
        lastInitError ||
        'Không thể kết nối OneSignal lúc này. Vui lòng thử lại trên tên miền đã cấu hình.',
      status: await getOneSignalStatus(),
    };
  }

  const OneSignal = window.OneSignal;
  try {
    await OneSignal.Notifications.requestPermission();
  } catch {
    if (Notification.permission === 'default') {
      await Notification.requestPermission().catch(() => 'denied');
    }
  }

  const currentPerm = getBrowserNotificationPermission();
  if (currentPerm !== 'granted') {
    return {
      ok: false,
      message:
        currentPerm === 'denied'
          ? 'Trình duyệt đang chặn quyền Thông báo. Hãy bật lại quyền trong Cài đặt trang web.'
          : 'Bạn chưa cấp quyền hiển thị thông báo.',
      status: await getOneSignalStatus(),
    };
  }

  try {
    await OneSignal.User.PushSubscription.optIn();
    if (externalUserId?.trim()) {
      try {
        await OneSignal.login(externalUserId.trim());
      } catch {
        // Ignore login association failure if subscription itself succeeded
      }
    }
    // Give OneSignal SDK a brief moment to receive the assigned subscription ID
    if (!OneSignal.User.PushSubscription.id) {
      await new Promise((r) => window.setTimeout(r, 450));
    }
    const status = await getOneSignalStatus();
    return {
      ok: true,
      message: status.subscriptionId
        ? 'Đã bật thông báo nhắc lịch và đăng ký thiết bị với OneSignal.'
        : 'Đã cấp quyền thông báo và kích hoạt đăng ký OneSignal trên thiết bị.',
      status,
    };
  } catch {
    return {
      ok: false,
      message: 'Đã cấp quyền thông báo nhưng không thể hoàn tất đăng ký OneSignal lúc này.',
      status: await getOneSignalStatus(),
    };
  }
}

export async function syncOneSignalExternalUser(uid: string | null): Promise<void> {
  if (!initializedSuccessfully || !window.OneSignal) return;
  try {
    if (uid?.trim()) {
      await window.OneSignal.login(uid.trim());
    } else {
      await window.OneSignal.logout();
    }
  } catch {
    // Ignore non-fatal OneSignal identity sync errors
  }
}

export async function triggerUpcomingReminderCheck(options: {
  sessions: TeachingSession[];
  schools: School[];
  subscriptionId?: string | null;
  externalUserId?: string | null;
}): Promise<SendReminderApiResult> {
  try {
    const response = await fetch('/api/send-reminder', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sessions: options.sessions,
        schools: options.schools,
        subscriptionId: options.subscriptionId || undefined,
        externalUserId: options.externalUserId || undefined,
      }),
    });

    const data = (await response.json().catch(() => null)) as {
      ok?: boolean;
      upcomingCount?: number;
      sentCount?: number;
      message?: string;
      error?: string;
    } | null;

    if (!response.ok || !data?.ok) {
      return {
        ok: false,
        upcomingCount: data?.upcomingCount ?? 0,
        sentCount: data?.sentCount ?? 0,
        message:
          data?.error ||
          data?.message ||
          'Không thể gọi API /api/send-reminder (hãy kiểm tra biến môi trường OneSignal trên Vercel).',
      };
    }

    return {
      ok: true,
      upcomingCount: data.upcomingCount ?? 0,
      sentCount: data.sentCount ?? 0,
      message:
        data.message ||
        (data.sentCount && data.sentCount > 0
          ? `Đã gửi ${data.sentCount} thông báo đẩy cho tiết học sắp bắt đầu trong 15 phút tới.`
          : 'Hiện chưa có tiết học nào bắt đầu trong vòng 15 phút tới.'),
    };
  } catch {
    return {
      ok: false,
      upcomingCount: 0,
      sentCount: 0,
      message: 'Không thể kết nối máy chủ /api/send-reminder.',
    };
  }
}
