import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync, unlinkSync, writeFileSync } from 'node:fs';
import { GrammyError, type Api } from 'grammy/web';
import type { Update } from 'grammy/types';
import { createTelegramApi } from '../../src/server/use-cases/bot/telegram-client.js';
import { z } from 'zod';

function isLivePid(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function acquireLock(lockPath: string): Promise<void> {
  if (existsSync(lockPath)) {
    const pid = Number(await readFile(lockPath, 'utf8'));
    if (isLivePid(pid)) {
      throw new Error('This local bot is already running.');
    }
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
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => process.exit(0));
  }
}

async function verifyBotConfiguration(api: Api, configuredUsername: string): Promise<string> {
  const me = await api.getMe();
  const expected = configuredUsername.replace(/^@/, '').toLowerCase();
  if (!me.username || me.username.toLowerCase() !== expected) {
    throw new Error('Configured Telegram username does not match the token.');
  }
  const webhook = await api.getWebhookInfo();
  if (webhook.url) {
    throw new Error('This bot has an active webhook. Local polling cannot run alongside it.');
  }
  return me.username;
}

async function forwardUpdate(update: Update, base: string, secret: string): Promise<void> {
  const response = await fetch(new URL('/webhook', base), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Telegram-Bot-Api-Secret-Token': secret,
    },
    body: JSON.stringify(update),
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) {
    throw Error(`Local webhook failed (${response.status}).`);
  }
}

async function pollLoop(api: Api, base: string, secret: string, statePath: string): Promise<void> {
  let offset = existsSync(statePath) ? Number(await readFile(statePath, 'utf8')) : 0;
  while (true) {
    try {
      const updates = await api.getUpdates({
        offset,
        timeout: 25,
        allowed_updates: ['message', 'callback_query'],
      });
      for (const update of updates) {
        await forwardUpdate(update, base, secret);
        offset = update.update_id + 1;
        writeFileSync(statePath, String(offset), { mode: 0o600 });
      }
    } catch (error) {
      if (error instanceof GrammyError && error.error_code === 409) {
        throw new Error(
          'Telegram is being polled by another process. Stop the other poller before restarting.',
          { cause: error },
        );
      }
      console.error('Bot request failed; retrying.', {
        kind: error instanceof Error ? error.name : 'Unknown',
      });
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }
}

const credential = z
  .string()
  .min(1)
  .refine(
    (value) => !/^@?(replace-|change-me)/i.test(value),
    'Replace example credentials with real development values.',
  );
const config = z
  .object({
    TELEGRAM_BOT_TOKEN: credential,
    TELEGRAM_BOT_USERNAME: credential,
    TELEGRAM_WEBHOOK_SECRET: credential.regex(/^[A-Za-z0-9_-]{32,256}$/),
  })
  .parse(process.env);
const base = process.env.AUTH_API_URL || 'http://127.0.0.1:8766';
const api = createTelegramApi(config.TELEGRAM_BOT_TOKEN, { timeoutSeconds: 40 });
const username = await verifyBotConfiguration(api, config.TELEGRAM_BOT_USERNAME);
const statePath = `.telegram-auth-${createHash('sha256')
  .update(config.TELEGRAM_BOT_TOKEN)
  .digest('hex')
  .slice(0, 12)}`;
await acquireLock(`${statePath}.lock`);
console.log(`Telegram bot @${username} is listening locally.`);
await pollLoop(api, base, config.TELEGRAM_WEBHOOK_SECRET, statePath);
