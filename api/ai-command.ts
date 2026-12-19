/// <reference types="node" />
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AiCommandRequestContext } from '../src/types/ai';
import { GEMINI_TIMEOUT_MS, parseCommandWithGeminiRest } from '../src/utils/geminiCommand.ts';

interface RequestWithParsedBody extends IncomingMessage {
  body?: unknown;
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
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

export default async function handler(
  req: RequestWithParsedBody,
  res: ServerResponse
): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
    return;
  }

  const headerKey = getHeaderString(req, 'x-gemini-api-key');
  const authHeader = getHeaderString(req, 'authorization');
  const bearerKey = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const apiKey = (headerKey || bearerKey || process.env.GEMINI_API_KEY || '').trim();

  if (!apiKey) {
    sendJson(res, 400, {
      ok: false,
      errorCode: 'MISSING_API_KEY',
      error: 'Bạn chưa cấu hình Gemini API Key cá nhân. Hãy nhập Key trong Tab 4 (Cài đặt).',
    });
    return;
  }

  try {
    const body = await readJsonBody(req);
    const command = typeof body.command === 'string' ? body.command.trim() : '';
    const context = (
      body.context && typeof body.context === 'object' ? body.context : {}
    ) as Partial<AiCommandRequestContext>;

    const result = await parseCommandWithGeminiRest({
      apiKey,
      command,
      context,
      timeoutMs: GEMINI_TIMEOUT_MS,
    });

    sendJson(res, result.statusCode, result.payload);
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Lỗi đọc dữ liệu yêu cầu.';
    sendJson(res, 400, {
      ok: false,
      errorCode: 'BAD_REQUEST',
      error: `Yêu cầu không hợp lệ: ${rawMsg}`,
    });
  }
}
