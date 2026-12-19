import { Hono, type MiddlewareHandler } from 'hono';
import type { AppContext } from '../../server/core/context.js';
import { fail, failCode } from '../../shared/errors.js';
import { periodSchema, statsAccountId } from '../../shared/stats.js';
import { loginWithEmail, readPasswordInit } from '../../server/http/auth/email.js';
import { createLoginRequest, logoutSession } from '../../server/http/auth/telegram.js';
import { approvedAccountSession, claimLogin } from '../../server/http/middlewares/session.js';
import { apiOrigin } from '../../server/http/middlewares/same-origin.js';
import { rateLimitPolicy } from '../../server/http/middlewares/rate-limit.js';
import { requestError } from '../../server/http/request-error.js';
import { json } from '../../server/http/responses.js';
import type { StatsEnv } from './env.js';
import { readCloudflare } from './cloudflare.js';
import { previewConfigured } from '../../server/core/preview.js';
import { isStatsTelegramOwner, previewDashboard, readServiceStats } from './reports.js';

type Context = AppContext & { Bindings: StatsEnv };
const dashboard = new Hono<Context>();
const ownerOnly: MiddlewareHandler<Context> = async (c, next) => {
  const account = await approvedAccountSession(c.req.raw, c.env);
  if (!account) {
    failCode('SIGN_IN_REQUIRED', 401);
  }
  if (!account.user || account.user.id !== c.env.dashboard?.owner) {
    fail('Route not found.', 404);
  }
  const { auth_method, sender_id } = account.session;
  if (auth_method === 'email') {
    if (!account.emailVerified) {
      failCode('EMAIL_UNVERIFIED', 403);
    }
  } else {
    const linked = auth_method === 'telegram' && (await isStatsTelegramOwner(c.env, sender_id));
    if (!linked) {
      fail('Route not found.', 404);
    }
  }
  await next();
};

function period(value: string | undefined) {
  const parsed = periodSchema.safeParse(value ?? '30');
  if (!parsed.success) {
    fail('Invalid report period.');
  }
  return parsed.data;
}

dashboard.onError(requestError);
dashboard.use('/api/*', apiOrigin);
dashboard.post('/api/auth/password-init', rateLimitPolicy('passwordInit'), (c) =>
  readPasswordInit(c.req.raw, c.env),
);
dashboard.post('/api/auth/login', rateLimitPolicy('authLoginBurst'), (c) =>
  loginWithEmail(c.req.raw, c.env),
);
dashboard.post('/api/auth/request', rateLimitPolicy('telegramLogin'), (c) =>
  createLoginRequest(c.req.raw, c.env),
);
dashboard.get('/api/auth/status', rateLimitPolicy('authStatusPoll'), async (c) => {
  const { session, headers } = await claimLogin(c.req.raw, c.env);
  return json(
    {
      status: session ? ('status' in session ? session.status : 'approved') : 'expired',
    },
    200,
    headers,
  );
});
dashboard.post('/api/auth/logout', rateLimitPolicy('browserPreAuth'), (c) =>
  logoutSession(c.req.raw, c.env),
);
dashboard.get('/api/stats', rateLimitPolicy('browserPreAuth'), ownerOnly, async (c) =>
  json(await readServiceStats(c.env, period(c.req.query('days')))),
);
dashboard.get('/api/stats/cloudflare', rateLimitPolicy('browserPreAuth'), ownerOnly, async (c) =>
  json(await readCloudflare(c.env, period(c.req.query('days')))),
);
dashboard.all('/api/*', () => fail('Route not found.', 404));
dashboard.all('*', (c) => c.env.ASSETS.fetch(c.req.raw));

export default {
  async fetch(request: Request, env: StatsEnv) {
    if (env.DEPLOY_ENV === 'preview' && env.TELEGRAM_ADMIN_USER_ID) {
      if (!new URL(request.url).pathname.startsWith('/api/')) {
        return env.ASSETS.fetch(request);
      }
      const account = await previewDashboard(env, env.TELEGRAM_ADMIN_USER_ID);
      const preview = { ...env, PREVIEW_GENERATION: account?.generation ?? '' };
      if (!account || !previewConfigured(preview)) {
        return json(
          {
            error: 'Sign in to the preview app with Telegram first.',
            code: 'PREVIEW_SETUP_REQUIRED',
          },
          409,
        );
      }
      return dashboard.fetch(request, { ...preview, dashboard: { owner: account.owner } });
    }
    const owner = statsAccountId.safeParse(env.STATS_ACCOUNT_ID);
    if (!owner.success || env.DEPLOY_ENV === 'preview') {
      return json({ error: 'Route not found.', code: 'REQUEST_FAILED' }, 404);
    }
    return dashboard.fetch(request, { ...env, dashboard: { owner: owner.data } });
  },
};
