import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { botText } from '../src/server/bot/language.js';
import { object } from '../src/server/http.js';
import { createXai } from '../src/server/bot/scoring-agent.js';
import { createTelegramRuntime } from '../src/server/bot/runtime.js';
import { telegramResult, telegramUpdate } from '../src/server/bot/schemas.js';
import { localConfig } from './local-config.js';

const config = localConfig();
const base = process.env.AUTH_API_URL || 'http://127.0.0.1:8766';
if (!config.TELEGRAM_BOT_TOKEN) throw new Error('Fill the Telegram credentials in .env');
async function telegram(method: string, data: Record<string, unknown> = {}) {
  const response = await fetch(
    'https://api.telegram.org/bot' + config.TELEGRAM_BOT_TOKEN + '/' + method,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(40_000),
    },
  );
  const result = telegramResult.parse(await response.json());
  if (!result.ok)
    throw Object.assign(new Error('Telegram ' + method + ' failed (' + result.error_code + ')'), {
      telegramCode: result.error_code,
    });
  return result.result;
}
async function api(path: string, data: Record<string, unknown>) {
  const started = Date.now();
  const response = await fetch(base + path, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + config.APP_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(20000),
  });
  const result = object(await response.json());
  if (!response.ok)
    throw Object.assign(
      new Error(
        'Backend ' +
          path +
          ' failed (' +
          response.status +
          '): ' +
          (typeof result.error === 'string' ? result.error : 'Server unavailable.'),
      ),
      { status: response.status },
    );
  console.log('Backend ' + path + ' ' + (Date.now() - started) + 'ms');
  return result;
}
const ai = createXai({
  key: process.env.XAI_API_KEY || '',
  model: process.env.XAI_MODEL || 'grok-4.7',
  routerModel: process.env.XAI_ROUTER_MODEL || 'grok-4.20-0309-non-reasoning',
});
const { handle: handleUpdate } = createTelegramRuntime({
  token: config.TELEGRAM_BOT_TOKEN,
  allowedIds: null,
  api,
  ai,
  publicUrl: base,
});
const me = z.object({ username: z.string() }).parse(await telegram('getMe'));
if (me.username.toLowerCase() !== config.TELEGRAM_BOT_USERNAME.replace(/^@/, '').toLowerCase()) {
  throw new Error('Configured Telegram username does not match the token.');
}
const webhook = z.object({ url: z.string() }).parse(await telegram('getWebhookInfo'));
if (webhook.url)
  throw new Error('This bot has an active webhook. Local polling cannot run alongside it.');
const statePath =
  '.telegram-auth-' +
  createHash('sha256').update(config.TELEGRAM_BOT_TOKEN).digest('hex').slice(0, 12);
const lockPath = statePath + '.lock';
const retryPath = statePath + '.retry';
if (existsSync(lockPath)) {
  const pid = Number(readFileSync(lockPath, 'utf8'));
  let live = false;
  try {
    process.kill(pid, 0);
    live = true;
  } catch {
    /* Missing or stale local state is safe to ignore here. */
  }
  if (live) throw new Error('This local bot is already running.');
  unlinkSync(lockPath);
}
const lock = openSync(lockPath, 'wx', 0o600);
writeFileSync(lock, String(process.pid));
closeSync(lock);
const release = () => {
  try {
    unlinkSync(lockPath);
  } catch {
    /* Missing or stale local state is safe to ignore here. */
  }
};
process.on('exit', release);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0));
let offset = existsSync(statePath) ? Number(readFileSync(statePath, 'utf8')) : 0;
console.log('Telegram auth bot @' + me.username + ' is listening locally.');
while (true) {
  try {
    const updates = z.array(telegramUpdate).parse(
      await telegram('getUpdates', {
        offset,
        timeout: 25,
        allowed_updates: ['message', 'callback_query'],
      }),
    );
    for (const update of updates) {
      try {
        await handleUpdate(update);
      } catch (error) {
        // Expired callbacks, removed messages and blocked chats cannot be retried.
        let retry = { id: update.update_id, attempts: 0 };
        if (existsSync(retryPath)) {
          try {
            const saved = z
              .object({ id: z.number(), attempts: z.number() })
              .parse(JSON.parse(readFileSync(retryPath, 'utf8')));
            if (saved.id === update.update_id) retry = saved;
          } catch {
            /* Missing or stale local state is safe to ignore here. */
          }
        }
        retry.attempts++;
        writeFileSync(retryPath, JSON.stringify(retry), { mode: 0o600 });
        if (
          ![400, 403].includes(
            error instanceof Error && 'telegramCode' in error ? Number(error.telegramCode) : 0,
          ) &&
          retry.attempts < 3
        )
          throw error;
        console.error('Skipping failed update after bounded retries.');
        const message = update.message ?? update.callback_query?.message;
        const from = update.callback_query?.from ?? update.message?.from;
        if (message?.chat?.type === 'private' && /^[1-9]\d{0,19}$/.test(String(from?.id))) {
          try {
            await telegram('sendMessage', {
              chat_id: message.chat.id,
              text: botText(from?.language_code, 21),
            });
          } catch {
            /* Missing or stale local state is safe to ignore here. */
          }
        }
      }
      if (existsSync(retryPath)) unlinkSync(retryPath);
      offset = update.update_id + 1;
      writeFileSync(statePath, String(offset), { mode: 0o600 });
    }
  } catch (error) {
    if (
      (error instanceof Error && 'telegramCode' in error ? Number(error.telegramCode) : 0) === 409
    )
      throw new Error(
        'Telegram is being polled by another process. Stop the other poller before restarting.',
        { cause: error },
      );
    console.error('Bot request failed; retrying.', {
      kind: error instanceof Error ? error.name : 'Unknown',
    });
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
}
