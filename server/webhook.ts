import { sameSecret } from './auth.js';
import { botText } from './bot-language.js';
import { object } from './http.js';
import { rateLimit } from './rate-limit.js';
import { createXai } from './scoring-agent.js';
import { createTelegramRuntime } from './telegram-runtime.js';
import { telegramUpdate } from './telegram-schemas.js';
import type { Dispatch, Env } from './types.js';

export async function telegramWebhook(
  request: Request,
  env: Env,
  dispatch: Dispatch,
  { fetcher = fetch }: { fetcher?: typeof fetch } = {},
) {
  const secret = request.headers.get('X-Telegram-Bot-Api-Secret-Token') ?? '';
  if (!env.TELEGRAM_WEBHOOK_SECRET || !sameSecret(secret, env.TELEGRAM_WEBHOOK_SECRET))
    return new Response('Forbidden', { status: 403 });
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  if (!env.TELEGRAM_BOT_TOKEN || !env.XAI_API_KEY || !env.APP_TOKEN)
    return new Response('Bot is not configured', { status: 503 });
  if (Number(request.headers.get('Content-Length') || 0) > 20000)
    return new Response('Too large', { status: 413 });
  let update: import('zod').infer<typeof telegramUpdate>;
  try {
    const reader = request.body?.getReader();
    if (!reader) return new Response('Missing body', { status: 400 });
    let size = 0;
    const chunks = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 20000) {
        await reader.cancel();
        return new Response('Too large', { status: 413 });
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    const decoded: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded))
      return new Response('Invalid update', { status: 400 });
    const parsed = telegramUpdate.safeParse(decoded);
    if (!parsed.success) return new Response('OK');
    update = parsed.data;
    if (!update || typeof update !== 'object' || Array.isArray(update))
      return new Response('Invalid update', { status: 400 });
  } catch {
    return new Response('Invalid JSON', { status: 400 });
  }
  const message = update.message ?? update.callback_query?.message;
  const from = update.callback_query?.from ?? update.message?.from;
  if (
    !Number.isSafeInteger(update.update_id) ||
    !from ||
    message?.chat?.type !== 'private' ||
    !/^[1-9]\d{0,19}$/.test(String(from.id))
  )
    return new Response('OK');
  if (!update.callback_query && typeof update.message?.text !== 'string') return new Response('OK');
  const now = () => Math.floor(Date.now() / 1000);
  const existing = await env.DB.prepare('SELECT * FROM telegram_deliveries WHERE update_id=?')
    .bind(update.update_id)
    .first<{ status: string; lease_until: number; attempts: number }>();
  if (existing && existing.status !== 'processing') return new Response('OK');
  if (existing && existing.lease_until > now()) return new Response('Busy', { status: 503 });
  if (existing && existing.attempts >= 3) {
    await env.DB.prepare(
      "UPDATE telegram_deliveries SET status='failed',updated_at=? WHERE update_id=? AND lease_until<=? AND status='processing'",
    )
      .bind(now(), update.update_id, now())
      .run();
    return new Response('OK');
  }
  const claimed = await env.DB.prepare(
    "INSERT INTO telegram_deliveries(update_id,lease_until,updated_at) VALUES(?,?,?) ON CONFLICT(update_id) DO UPDATE SET attempts=attempts+1,lease_until=excluded.lease_until,updated_at=excluded.updated_at WHERE status='processing' AND lease_until<=? AND attempts<3 RETURNING attempts",
  )
    .bind(update.update_id, now() + 180, now(), now())
    .first<{ attempts: number }>();
  if (!claimed) return new Response('Busy', { status: 503 });
  const attempt = claimed.attempts;
  async function renew() {
    const renewed = await env.DB.prepare(
      "UPDATE telegram_deliveries SET lease_until=?,updated_at=? WHERE update_id=? AND status='processing' AND attempts=? RETURNING update_id",
    )
      .bind(now() + 180, now(), update.update_id, attempt)
      .first();
    if (!renewed) throw Error('Telegram delivery lease was lost.');
  }
  const api = async (path: string, data: Record<string, unknown>) => {
    await renew();
    const response = await dispatch(
      new Request('https://internal.ritm' + path, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + env.APP_TOKEN, 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
      env,
    );
    const result = object(await response.json());
    if (!response.ok)
      throw Object.assign(
        new Error(typeof result.error === 'string' ? result.error : 'Internal API failed'),
        { status: response.status },
      );
    return result;
  };
  const ai = createXai({
    key: env.XAI_API_KEY,
    model: env.XAI_MODEL || 'grok-4.7',
    routerModel: env.XAI_ROUTER_MODEL || 'grok-4.20-0309-non-reasoning',
    fetcher,
    beforeRequest: renew,
  });
  const runtime = createTelegramRuntime({
    token: env.TELEGRAM_BOT_TOKEN,
    allowedIds: null,
    api,
    ai,
    fetcher,
    ...(env.PUBLIC_URL ? { publicUrl: env.PUBLIC_URL } : {}),
  });
  try {
    if (update.message?.text && !update.message.text.startsWith('/start'))
      await rateLimit(env, 'bot:' + from.id, 12, 60);
    await runtime.handle(update);
    await env.DB.prepare(
      "UPDATE telegram_deliveries SET status='done',updated_at=? WHERE update_id=? AND attempts=?",
    )
      .bind(now(), update.update_id, claimed.attempts)
      .run();
    return new Response('OK');
  } catch (error) {
    const terminal =
      claimed.attempts >= 3 ||
      [400, 403].includes(
        error instanceof Error && 'telegramCode' in error ? Number(error.telegramCode) : 0,
      );
    await env.DB.prepare(
      'UPDATE telegram_deliveries SET status=?,lease_until=0,updated_at=? WHERE update_id=? AND attempts=?',
    )
      .bind(terminal ? 'failed' : 'processing', now(), update.update_id, claimed.attempts)
      .run();
    console.error('Telegram update processing failed', {
      updateId: update.update_id,
      attempt: claimed.attempts,
      kind: error instanceof Error ? error.name : 'Unknown',
    });
    if (terminal) {
      try {
        await runtime.telegram('sendMessage', {
          chat_id: message.chat.id,
          text: botText(from.language_code, 21),
        });
      } catch {
        /* The terminal failure remains recorded even if notification delivery fails. */
      }
      return new Response('OK');
    }
    return new Response('Please retry', { status: 503 });
  }
}
