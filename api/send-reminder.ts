/// <reference types="node" />
import { createSign, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

interface ReminderSessionInput {
  id?: string;
  date?: string;
  startTime?: string;
  endTime?: string;
  courseName?: string;
  classCode?: string;
  room?: string;
  schoolId?: string;
  status?: string;
}

interface ReminderSchoolInput {
  id?: string;
  name?: string;
}

interface RequestWithParsedBody extends IncomingMessage {
  body?: unknown;
  query?: Record<string, string | string[] | undefined>;
}

const DEFAULT_TIMEZONE = 'Asia/Ho_Chi_Minh';
const DEFAULT_OWNER_EMAIL = 'ngoquanghungqn@gmail.com';
const LOOKAHEAD_MINUTES = 15;

function sendJson(res: ServerResponse, statusCode: number, payload: Record<string, unknown>): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function getHeaderString(req: IncomingMessage, name: string): string {
  const value = req.headers[name.toLowerCase()];
  if (Array.isArray(value)) return value[0]?.trim() || '';
  return typeof value === 'string' ? value.trim() : '';
}

function safeEqualSecret(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

async function readJsonBody(req: RequestWithParsedBody): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string' && req.body.trim()) {
    const parsed = JSON.parse(req.body) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  }

  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  const parsed = JSON.parse(raw) as unknown;
  return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
}

function getLocalClockParts(
  date: Date,
  timeZone: string
): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(date);
  const map = new Map(parts.map((p) => [p.type, p.value]));
  return {
    year: Number(map.get('year')),
    month: Number(map.get('month')),
    day: Number(map.get('day')),
    hour: Number(map.get('hour')),
    minute: Number(map.get('minute')),
    second: Number(map.get('second')),
  };
}

function parseSessionStartMs(dateStr: string, startTimeStr: string): number | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  const timeMatch = /^(\d{1,2}):(\d{2})$/.exec(startTimeStr.trim());
  if (!dateMatch || !timeMatch) return null;

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);

  if (
    !Number.isInteger(year) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59
  ) {
    return null;
  }

  return Date.UTC(year, month - 1, day, hour, minute, 0, 0);
}

function formatLocalTimestamp(parts: {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)} ${pad(parts.hour)}:${pad(parts.minute)}`;
}

// Firestore REST value decoder
function decodeFirestoreValue(val: unknown): unknown {
  if (!val || typeof val !== 'object') return undefined;
  const obj = val as Record<string, unknown>;
  if ('stringValue' in obj) return obj.stringValue;
  if ('integerValue' in obj) return Number(obj.integerValue);
  if ('doubleValue' in obj) return Number(obj.doubleValue);
  if ('booleanValue' in obj) return Boolean(obj.booleanValue);
  if ('nullValue' in obj) return null;
  if ('arrayValue' in obj) {
    const arrObj = obj.arrayValue as { values?: unknown[] } | undefined;
    return Array.isArray(arrObj?.values) ? arrObj.values.map(decodeFirestoreValue) : [];
  }
  if ('mapValue' in obj) {
    const mapObj = obj.mapValue as { fields?: Record<string, unknown> } | undefined;
    const out: Record<string, unknown> = {};
    if (mapObj?.fields) {
      for (const [k, v] of Object.entries(mapObj.fields)) {
        out[k] = decodeFirestoreValue(v);
      }
    }
    return out;
  }
  return undefined;
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function getGoogleAccessTokenFromServiceAccount(serviceAccountJson: string): Promise<string> {
  const sa = JSON.parse(serviceAccountJson) as {
    client_email?: string;
    private_key?: string;
    token_uri?: string;
  };
  if (!sa.client_email || !sa.private_key) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON thiếu client_email hoặc private_key.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/datastore',
      aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
      exp: nowSec + 3600,
      iat: nowSec,
    })
  );
  const unsigned = `${header}.${claim}`;
  const signer = createSign('RSA-SHA256');
  signer.update(unsigned);
  const signature = base64UrlEncode(signer.sign(sa.private_key));

  const tokenRes = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${signature}`,
    }),
  });
  const tokenJson = (await tokenRes.json()) as { access_token?: string; error_description?: string };
  if (!tokenRes.ok || !tokenJson.access_token) {
    throw new Error(tokenJson.error_description || 'Không thể xác thực Service Account Firestore.');
  }
  return tokenJson.access_token;
}

async function fetchScheduleFromFirestore(options: {
  projectId: string;
  uid?: string;
  bearerToken: string;
}): Promise<{ sessions: ReminderSessionInput[]; schools: ReminderSchoolInput[] }> {
  const headers = {
    Authorization: `Bearer ${options.bearerToken}`,
  };

  let targetUid = options.uid?.trim() || '';
  if (!targetUid) {
    const ownerEmail = (process.env.OWNER_EMAIL || DEFAULT_OWNER_EMAIL).trim().toLowerCase();
    const ownerDocUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      options.projectId
    )}/databases/(default)/documents/shared_owners/${encodeURIComponent(ownerEmail)}`;
    const ownerRes = await fetch(ownerDocUrl, { headers });
    if (ownerRes.ok) {
      const ownerDoc = (await ownerRes.json()) as { fields?: Record<string, unknown> };
      const decodedOwnerUid = ownerDoc.fields?.ownerUid
        ? decodeFirestoreValue(ownerDoc.fields.ownerUid)
        : undefined;
      if (typeof decodedOwnerUid === 'string' && decodedOwnerUid.trim()) {
        targetUid = decodedOwnerUid.trim();
      }
    }
  }

  if (!targetUid) {
    throw new Error('Chưa xác định được UID người dùng để đọc lịch từ Firestore.');
  }

  const stateUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    options.projectId
  )}/databases/(default)/documents/users/${encodeURIComponent(targetUid)}/data/lgd_state`;
  const stateRes = await fetch(stateUrl, { headers });
  if (!stateRes.ok) {
    throw new Error(`Không thể đọc lịch từ Firestore (HTTP ${stateRes.status}).`);
  }

  const docJson = (await stateRes.json()) as { fields?: Record<string, unknown> };
  const fields = docJson.fields ?? {};
  const sessions = fields.sessions ? decodeFirestoreValue(fields.sessions) : [];
  const schools = fields.schools ? decodeFirestoreValue(fields.schools) : [];

  return {
    sessions: Array.isArray(sessions) ? (sessions as ReminderSessionInput[]) : [],
    schools: Array.isArray(schools) ? (schools as ReminderSchoolInput[]) : [],
  };
}

async function sendOneSignalNotification(options: {
  appId: string;
  restApiKey: string;
  session: ReminderSessionInput;
  schoolName?: string;
  subscriptionId?: string;
  externalUserId?: string;
}): Promise<{ ok: boolean; id?: string; error?: string }> {
  const courseName = (options.session.courseName || 'Tiết giảng dạy').trim();
  const classCode = (options.session.classCode || '').trim();
  const startTime = (options.session.startTime || '').trim();
  const room = (options.session.room || '').trim();
  const sessionDate = (options.session.date || '').trim();

  const classPart = classCode ? ` (${classCode})` : '';
  const roomPart = room ? ` · Phòng ${room}` : '';
  const schoolPart = options.schoolName ? ` · ${options.schoolName}` : '';

  const titleVi = `Sắp đến giờ dạy · ${startTime}`;
  const bodyVi = `${courseName}${classPart} bắt đầu lúc ${startTime}${roomPart}${schoolPart}`;

  const payload: Record<string, unknown> = {
    app_id: options.appId,
    target_channel: 'push',
    headings: {
      vi: titleVi,
      en: titleVi,
    },
    contents: {
      vi: bodyVi,
      en: bodyVi,
    },
    data: {
      type: 'upcoming_session',
      sessionId: options.session.id || '',
      date: sessionDate,
      courseName,
      classCode,
      startTime,
    },
  };

  if (options.session.id && sessionDate) {
    payload.collapse_id = `lgd-reminder-${sessionDate}-${options.session.id}`;
  }

  if (options.subscriptionId?.trim()) {
    payload.include_subscription_ids = [options.subscriptionId.trim()];
  } else if (options.externalUserId?.trim()) {
    payload.include_aliases = { external_id: [options.externalUserId.trim()] };
  } else {
    payload.included_segments = ['Subscribed Users'];
  }

  const response = await fetch('https://api.onesignal.com/notifications', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      Authorization: `Key ${options.restApiKey}`,
    },
    body: JSON.stringify(payload),
  });

  const resJson = (await response.json().catch(() => ({}))) as {
    id?: string;
    errors?: unknown;
  };

  if (!response.ok) {
    return {
      ok: false,
      error: resJson.errors
        ? JSON.stringify(resJson.errors)
        : `OneSignal REST API trả về lỗi HTTP ${response.status}`,
    };
  }

  return { ok: true, id: resJson.id };
}

export default async function handler(req: RequestWithParsedBody, res: ServerResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
    return;
  }

  const appId = (
    process.env.ONESIGNAL_APP_ID ||
    process.env.VITE_ONESIGNAL_APP_ID ||
    process.env.NEXT_PUBLIC_ONESIGNAL_APP_ID ||
    ''
  ).trim();
  const restApiKey = (process.env.ONESIGNAL_REST_API_KEY || '').trim();

  if (!appId || !restApiKey) {
    sendJson(res, 500, {
      ok: false,
      error: 'Thiếu biến môi trường ONESIGNAL_APP_ID hoặc ONESIGNAL_REST_API_KEY trên máy chủ.',
    });
    return;
  }

  const reqUrl = new URL(req.url || '/api/send-reminder', 'http://localhost');
  const authHeader = getHeaderString(req, 'authorization');
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';

  const cronSecret = (process.env.CRON_SECRET || '').trim();
  if (cronSecret && req.method === 'GET') {
    if (!bearerToken || !safeEqualSecret(bearerToken, cronSecret)) {
      sendJson(res, 401, { ok: false, error: 'Unauthorized' });
      return;
    }
  }

  try {
    const body = req.method === 'POST' ? await readJsonBody(req) : {};
    if (cronSecret && req.method === 'POST' && !Array.isArray(body.sessions)) {
      if (!bearerToken || !safeEqualSecret(bearerToken, cronSecret)) {
        sendJson(res, 401, { ok: false, error: 'Unauthorized' });
        return;
      }
    }

    let sessions: ReminderSessionInput[] = Array.isArray(body.sessions)
      ? (body.sessions as ReminderSessionInput[])
      : [];
    let schools: ReminderSchoolInput[] = Array.isArray(body.schools)
      ? (body.schools as ReminderSchoolInput[])
      : [];

    if (sessions.length === 0) {
      const projectId = (
        process.env.FIREBASE_PROJECT_ID ||
        process.env.VITE_FIREBASE_PROJECT_ID ||
        ''
      ).trim();
      const targetUid =
        (typeof body.uid === 'string' ? body.uid : '') ||
        reqUrl.searchParams.get('uid') ||
        process.env.REMINDER_TARGET_UID ||
        process.env.VITE_OWNER_UID ||
        '';
      const serviceAccountJson = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();

      if (projectId && serviceAccountJson) {
        const saToken = await getGoogleAccessTokenFromServiceAccount(serviceAccountJson);
        const firestoreData = await fetchScheduleFromFirestore({
          projectId,
          uid: targetUid,
          bearerToken: saToken,
        });
        sessions = firestoreData.sessions;
        if (schools.length === 0) {
          schools = firestoreData.schools;
        }
      } else if (projectId && bearerToken && bearerToken !== cronSecret) {
        const firestoreData = await fetchScheduleFromFirestore({
          projectId,
          uid: targetUid,
          bearerToken,
        });
        sessions = firestoreData.sessions;
        if (schools.length === 0) {
          schools = firestoreData.schools;
        }
      } else if (req.method === 'GET') {
        sendJson(res, 400, {
          ok: false,
          error:
            'Chưa có dữ liệu lịch để kiểm tra. Hãy truyền danh sách sessions qua POST hoặc cấu hình FIREBASE_PROJECT_ID + FIREBASE_SERVICE_ACCOUNT_JSON cho Cron GET.',
        });
        return;
      }
    }

    const timeZone =
      (typeof body.timeZone === 'string' && body.timeZone.trim()) ||
      reqUrl.searchParams.get('timeZone') ||
      process.env.APP_TIMEZONE ||
      DEFAULT_TIMEZONE;

    const nowRaw =
      (typeof body.nowIso === 'string' && body.nowIso.trim()) ||
      reqUrl.searchParams.get('nowIso') ||
      '';
    const referenceDate = nowRaw ? new Date(nowRaw) : new Date();
    if (Number.isNaN(referenceDate.getTime())) {
      sendJson(res, 400, { ok: false, error: 'Tham số nowIso không hợp lệ.' });
      return;
    }

    const nowParts = getLocalClockParts(referenceDate, timeZone);
    const nowLocalMs = Date.UTC(
      nowParts.year,
      nowParts.month - 1,
      nowParts.day,
      nowParts.hour,
      nowParts.minute,
      nowParts.second,
      0
    );

    const upcomingSessions = sessions.filter((ses) => {
      if (!ses || typeof ses !== 'object') return false;
      if (ses.status === 'off' || ses.status === 'completed') return false;
      if (typeof ses.date !== 'string' || typeof ses.startTime !== 'string') return false;
      const startMs = parseSessionStartMs(ses.date, ses.startTime);
      if (startMs === null) return false;
      const diffMinutes = (startMs - nowLocalMs) / 60_000;
      return diffMinutes >= 0 && diffMinutes <= LOOKAHEAD_MINUTES;
    });

    const schoolMap = new Map<string, string>();
    for (const sc of schools) {
      if (sc?.id && sc?.name) {
        schoolMap.set(sc.id, sc.name);
      }
    }

    const subscriptionId =
      (typeof body.subscriptionId === 'string' ? body.subscriptionId.trim() : '') ||
      reqUrl.searchParams.get('subscriptionId')?.trim() ||
      '';
    const externalUserId =
      (typeof body.externalUserId === 'string' ? body.externalUserId.trim() : '') ||
      reqUrl.searchParams.get('externalUserId')?.trim() ||
      '';

    if (upcomingSessions.length === 0) {
      sendJson(res, 200, {
        ok: true,
        checkedAt: formatLocalTimestamp(nowParts),
        timeZone,
        totalSessions: sessions.length,
        upcomingCount: 0,
        sentCount: 0,
        message: 'Không có tiết học nào sắp bắt đầu trong vòng 15 phút tới.',
      });
      return;
    }

    const results: Array<{
      sessionId?: string;
      courseName: string;
      classCode: string;
      startTime: string;
      sent: boolean;
      oneSignalId?: string;
      error?: string;
    }> = [];

    for (const ses of upcomingSessions) {
      const schoolName = ses.schoolId ? schoolMap.get(ses.schoolId) : undefined;
      const pushRes = await sendOneSignalNotification({
        appId,
        restApiKey,
        session: ses,
        schoolName,
        subscriptionId,
        externalUserId,
      });
      results.push({
        sessionId: ses.id,
        courseName: ses.courseName || '',
        classCode: ses.classCode || '',
        startTime: ses.startTime || '',
        sent: pushRes.ok,
        ...(pushRes.id ? { oneSignalId: pushRes.id } : {}),
        ...(pushRes.error ? { error: pushRes.error } : {}),
      });
    }

    const sentCount = results.filter((r) => r.sent).length;
    sendJson(res, sentCount > 0 ? 200 : 502, {
      ok: sentCount > 0,
      checkedAt: formatLocalTimestamp(nowParts),
      timeZone,
      totalSessions: sessions.length,
      upcomingCount: upcomingSessions.length,
      sentCount,
      notifications: results,
      message:
        sentCount > 0
          ? `Đã gửi ${sentCount}/${upcomingSessions.length} thông báo đẩy qua OneSignal.`
          : 'Không thể gửi thông báo qua OneSignal REST API.',
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Lỗi xử lý kiểm tra lịch nhắc.';
    sendJson(res, 500, { ok: false, error: message });
  }
}
