import { expectReply, replies } from './helpers/replies.js';
import { accountReply } from '../src/server/use-cases/bot/account-commands.js';
import assert from 'node:assert/strict';
import type { Env } from '../src/server/core/types.js';
import {
  decideTelegramAuth,
  inspectTelegramAuth,
} from '../src/server/use-cases/auth/telegram-approval.js';
import { cookie, fixture, passwordRequest, type RequestOptions, tokenFrom } from './support.js';
const origin = 'https://ritm.test';

export function createHarness() {
  const { env, sqlite, emails, fetch, resetRateLimits } = fixture();

  async function request(
    path: string,
    { method = 'GET', data, cookie: sessionCookie, headers = {} }: RequestOptions = {},
  ) {
    const body =
      data === undefined ? undefined : JSON.stringify(await passwordRequest(env, path, data));
    return fetch(`${origin}${path}`, {
      method,
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        ...(sessionCookie ? { Cookie: sessionCookie } : {}),
        ...headers,
      },
      ...(body === undefined ? {} : { body }),
    });
  }

  async function emailApproval(path: string, options: RequestOptions) {
    const start = await request(path, options);
    assert.equal(start.status, 202);
    const info = await expectReply(start, replies.approval, 202);
    assert.equal(info.status, 'approval_required');
    const code = emails.at(-1)?.text.match(/[a-f0-9]{10}$/)?.[0];
    assert.ok(code, 'old email must receive an approval code');
    return { 'Daymerit-Approval': info.challenge, 'Daymerit-Code': code };
  }

  async function approvedEmailRequest(path: string, options: RequestOptions) {
    const headers = await emailApproval(path, options);
    return request(path, { ...options, headers });
  }

  async function unlinkApproval(cookie: string, id: string) {
    const start = await request('/api/account/telegram', { method: 'DELETE', cookie });
    assert.equal(start.status, 202);
    const { challenge } = await expectReply(start, replies.challenge, 202);
    assert.equal((await inspectTelegramAuth(env, challenge, id)).purpose, 'unlink');
    assert.equal((await decideTelegramAuth(env, challenge, id, 'approve')).status, 'approved');
    return { 'Daymerit-Approval': challenge };
  }
  async function rawPost(path: string, payload: unknown, sessionCookie?: string) {
    return fetch(`${origin}${path}`, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        ...(sessionCookie ? { Cookie: sessionCookie } : {}),
      },
      body: JSON.stringify(payload),
    });
  }

  async function form(path: string, data: Record<string, string>) {
    return fetch(`${origin}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(data),
    });
  }

  async function registerEmailAccount(email: string, password: string) {
    resetRateLimits();
    const started = await request('/api/auth/register', {
      method: 'POST',
      data: { email, language: 'en' },
    });
    assert.equal(started.status, 202);
    const token = tokenFrom(emails.at(-1)?.text ?? '');
    const completed = await request('/api/auth/email/complete', {
      method: 'POST',
      data: { token, password },
    });
    assert.equal(completed.status, 200);
    const sessionCookie = cookie(completed);
    const data = await expectReply(completed, replies.signedIn);
    return { sessionCookie, user: data.user };
  }

  async function loginWithTelegram(telegramId: string) {
    const started = await request('/api/auth/request', {
      method: 'POST',
      data: {},
    });
    assert.equal(started.status, 201);
    let sessionCookie = cookie(started);
    const startedData = await expectReply(started, replies.login, 201);
    const challenge = new URL(startedData.botUrl).searchParams.get('start')?.slice(5) ?? '';
    assert.ok(challenge);
    assert.equal((await inspectTelegramAuth(env, challenge, telegramId)).status, 'pending');
    assert.equal(
      (await decideTelegramAuth(env, challenge, telegramId, 'approve')).status,
      'approved',
    );
    const polled = await request('/api/auth/status', { cookie: sessionCookie });
    let status = await expectReply(polled, replies.status);
    if (status.status === 'agreement') {
      const { agreementId } = await expectReply(
        await request('/api/auth/options', { cookie: sessionCookie }),
        replies.options,
      );
      const accepted = await rawPost(
        '/api/auth/telegram/agreement',
        { termsAccepted: true, agreementId },
        sessionCookie,
      );
      assert.equal(accepted.status, 200);
      sessionCookie = cookie(accepted);
      status = await expectReply(
        await request('/api/auth/status', { cookie: sessionCookie }),
        replies.signedIn,
      );
    } else {
      sessionCookie = cookie(polled);
    }
    assert.equal(status.status, 'approved');
    return { sessionCookie, user: replies.signedIn.parse(status).user };
  }

  async function linkTelegramToAccount(sessionCookie: string, telegramId: string) {
    const started = await request('/api/account/telegram', {
      method: 'POST',
      cookie: sessionCookie,
      data: {},
    });
    assert.equal(started.status, 200);
    const { challenge } = await expectReply(started, replies.challenge);
    assert.equal((await inspectTelegramAuth(env, challenge, telegramId)).status, 'pending');
    assert.equal(
      (await decideTelegramAuth(env, challenge, telegramId, 'approve')).status,
      'approved',
    );
  }

  return {
    env,
    sqlite,
    emails,
    resetRateLimits,
    request,
    unlinkApproval,
    emailApproval,
    approvedEmailRequest,
    rawPost,
    form,
    registerEmailAccount,
    loginWithTelegram,
    linkTelegramToAccount,
  };
}

export function interceptNextBatch(env: Env, onBeforeBatch: () => void): () => boolean {
  const originalBatch = env.DB.batch.bind(env.DB);
  let intercepted = false;
  async function batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    if (!intercepted) {
      intercepted = true;
      onBeforeBatch();
    }
    return originalBatch<T>(statements);
  }
  env.DB.batch = batch;
  return () => {
    env.DB.batch = originalBatch;
    return intercepted;
  };
}

export async function confirmBotMerge(env: Env, sender: string) {
  const preview = await accountReply(env, sender, '/merge');
  const button = preview.buttons?.[0]?.id;
  assert.ok(button?.startsWith('dm:merge:') && button, preview.text);
  return (await accountReply(env, sender, button)).text;
}
