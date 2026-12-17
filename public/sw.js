const CACHE_NAME = 'lgd-hung-v3';
const REMINDER_CACHE_NAME = 'lgd-hung-reminder-v1';
const NAV_NETWORK_TIMEOUT_MS = 2200;
const STATIC_ASSETS = [
  '/',
  '/manifest.json',
  '/manifest.webmanifest',
  '/icon.svg',
  '/logo.png',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/apple-touch-icon.png',
];

const SHIFT_LABELS = {
  morning: 'Sáng',
  afternoon: 'Chiều',
  evening: 'Tối',
};

function getTodayLocalISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getCurrentLocalHHmm() {
  const now = new Date();
  const h = String(now.getHours()).padStart(2, '0');
  const m = String(now.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

function formatDateLabel(iso) {
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}`;
}

async function saveReminderState(payload) {
  try {
    const cache = await caches.open(REMINDER_CACHE_NAME);
    await cache.put(
      '/__reminder_state__',
      new Response(JSON.stringify(payload), {
        headers: { 'Content-Type': 'application/json' },
      })
    );
    if (payload && payload.lastNotifiedDate) {
      await cache.put('/__reminder_last_date__', new Response(String(payload.lastNotifiedDate)));
    }
  } catch {
    // Ignore storage errors
  }
}

async function markReminderSentInCache(dateISO) {
  try {
    const cache = await caches.open(REMINDER_CACHE_NAME);
    await cache.put('/__reminder_last_date__', new Response(String(dateISO)));
  } catch {
    // Ignore storage errors
  }
}

async function checkAndNotifyMorningSchedule() {
  try {
    if (typeof Notification !== 'undefined' && Notification.permission !== 'granted') {
      return;
    }
    const cache = await caches.open(REMINDER_CACHE_NAME);
    const stateRes = await cache.match('/__reminder_state__');
    if (!stateRes) return;
    const state = await stateRes.json();
    if (!state || !state.reminder || !state.reminder.enabled) return;

    const todayISO = getTodayLocalISO();
    const targetTime =
      typeof state.reminder.time === 'string' && /^\d{2}:\d{2}$/.test(state.reminder.time)
        ? state.reminder.time
        : '06:00';
    if (getCurrentLocalHHmm() < targetTime) return;

    const lastRes = await cache.match('/__reminder_last_date__');
    const lastDate = lastRes ? (await lastRes.text()).trim() : '';
    if (lastDate === todayISO) return;

    const activeToday = (Array.isArray(state.sessions) ? state.sessions : [])
      .filter((s) => s && s.date === todayISO && s.status !== 'off')
      .sort((a, b) => {
        if (a.startTime !== b.startTime) return String(a.startTime).localeCompare(String(b.startTime));
        return (a.startPeriod || 0) - (b.startPeriod || 0);
      });

    if (activeToday.length === 0) return;

    const schoolMap = new Map(
      (Array.isArray(state.schools) ? state.schools : []).map((sc) => [sc.id, sc.name])
    );

    const lines = activeToday.map((ses) => {
      const shiftName = SHIFT_LABELS[ses.shift] || 'Sáng';
      const periodText =
        ses.startPeriod === ses.endPeriod
          ? `Tiết ${ses.startPeriod}`
          : `Tiết ${ses.startPeriod}–${ses.endPeriod}`;
      const roomText = ses.room ? `Phòng ${ses.room}` : 'Chưa xếp phòng';
      const schoolName = schoolMap.get(ses.schoolId) || 'Chưa phân trường';
      return `• Ca ${shiftName} (${periodText}, ${ses.startTime}–${ses.endTime}): ${ses.courseName} (${ses.classCode}) · ${roomText} · ${schoolName}`;
    });

    await markReminderSentInCache(todayISO);

    await self.registration.showNotification(
      `Hôm nay có ${activeToday.length} ca dạy (${formatDateLabel(todayISO)})`,
      {
        body: lines.join('\n'),
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        tag: `morning-reminder-${todayISO}`,
        data: { url: '/' },
      }
    );

    const windowClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windowClients) {
      client.postMessage({ type: 'REMINDER_SENT', date: todayISO });
    }
  } catch {
    // Ignore background check failures silently
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS).catch(() => {});
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME && k !== REMINDER_CACHE_NAME)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;

  if (data.type === 'SYNC_REMINDER_DATA' && data.payload) {
    event.waitUntil(saveReminderState(data.payload));
  } else if (data.type === 'MARK_REMINDER_SENT' && data.date) {
    event.waitUntil(markReminderSentInCache(data.date));
  } else if (data.type === 'CHECK_REMINDER_NOW') {
    event.waitUntil(checkAndNotifyMorningSchedule());
  }
});

self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'morning-schedule-check') {
    event.waitUntil(checkAndNotifyMorningSchedule());
  }
});

self.addEventListener('notificationclick', (event) => {
  const tag = event.notification && event.notification.tag ? String(event.notification.tag) : '';
  if (tag && !tag.startsWith('morning-reminder-')) {
    return;
  }
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});

function isCacheableStaticResponse(response) {
  return Boolean(response && response.ok && response.status === 200 && response.type === 'basic');
}

async function handleNavigationRequest(request) {
  const cache = await caches.open(CACHE_NAME);

  const networkPromise = fetch(request)
    .then((response) => {
      if (response && response.ok) {
        const copy = response.clone();
        cache.put('/', copy.clone()).catch(() => {});
        cache.put(request, copy).catch(() => {});
      }
      return response;
    })
    .catch(() => null);

  const cachedFallback = async () =>
    (await cache.match(request)) || (await cache.match('/')) || (await caches.match('/'));

  // Fast fallback to cached App Shell if mobile network stalls on resume ("lie-fi")
  const timeoutPromise = new Promise((resolve) => {
    setTimeout(async () => {
      const cached = await cachedFallback();
      resolve(cached || null);
    }, NAV_NETWORK_TIMEOUT_MS);
  });

  const winner = await Promise.race([networkPromise, timeoutPromise]);
  if (winner) {
    return winner;
  }

  const networkRes = await networkPromise;
  if (networkRes) {
    return networkRes;
  }

  const cached = await cachedFallback();
  return cached || Response.error();
}

async function handleStaticAssetRequest(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);

  const revalidatePromise = fetch(request)
    .then((response) => {
      if (isCacheableStaticResponse(response)) {
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    })
    .catch(() => null);

  if (cached) {
    return cached;
  }

  const fresh = await revalidatePromise;
  return fresh || Response.error();
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  if (event.request.headers.has('range')) return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/__')) return;

  if (event.request.mode === 'navigate') {
    event.respondWith(handleNavigationRequest(event.request));
    return;
  }

  event.respondWith(handleStaticAssetRequest(event.request));
});
