import { whatsappConfig, discordConfig } from './core/messenger.js';
import { discordCallback, completeDiscord } from './http/auth/discord.js';
import { arrivalPage } from './http/arrivals.js';
import { periodSchema } from '../shared/stats.js';
import { readCloudflare } from './use-cases/cloudflare.js';
import { readServiceStats } from './models/usage.js';
import { countVisit } from './models/campaign.js';
import { isCurrentGeneration } from './models/preview.js';
import { renewSession, readProofStatus } from './http/auth/reauth.js';
import { previewConfigured, queueGeneration } from './core/preview.js';
import { Hono, type MiddlewareHandler } from 'hono';
import { isAppShellRoute } from '../shared/app-routes.js';
import { fail, HttpError } from '../shared/errors.js';
import type { AppContext } from './core/context.js';
import type { Env } from './core/types.js';
import {
  readEmailPreview,
  sendRegistrationOrVerification,
  sendPasswordReset,
  readPasswordInit,
  loginWithEmail,
  inspectEmailChallenge,
  completeEmailChallenge,
} from './http/auth/email.js';
import {
  deleteCurrentAccount,
  removeEmail,
  startEmailAttachment,
  startEmailChange,
  startTelegramLink,
  readTelegramLinkStatus,
  disconnectTelegram,
} from './http/auth/linking.js';
import {
  submitTelegramAgreement,
  readAuthOptions,
  createLoginRequest,
  readAuthStatus,
  logoutSession,
} from './http/auth/telegram.js';
import {
  readCalendarOverview,
  readGuide,
  saveGuide,
  listActivities,
  createActivity,
  readActivity,
  updateActivity,
  deleteActivity,
} from './http/calendar.js';
import { mcpRoute } from './http/mcp/endpoint.js';
import {
  accountSession,
  verifiedEmailSession,
  statsSession,
  recentAccountSession,
} from './http/middlewares/access-gate.js';
import { mcpOAuth } from './http/middlewares/oauth.js';
import { rateLimitPolicy } from './http/middlewares/rate-limit.js';
import { apiOrigin, optionalSameOrigin } from './http/middlewares/same-origin.js';
import { shortcutBearer } from './http/middlewares/shortcut.js';
import {
  protectedResourceMetadata,
  authorizationServerMetadata,
  registerClient,
  authorizeRequest,
  revokeToken,
  issueToken,
  readConsent,
  submitConsent,
  listConnections,
  deleteConnection,
} from './http/oauth.js';
import { profileRoute } from './http/profile.js';
import { json, privateResponse, readBody } from './http/responses.js';
import {
  deleteShortcutToken,
  optionalWaitUntil,
  postShortcutMessage,
  rotateShortcutToken,
} from './http/shortcuts.js';
import { discordInteraction } from './http/discord.js';
import { whatsappWebhook } from './http/whatsapp.js';
import { telegramWebhook } from './http/telegram/webhook.js';
import { formatOAuthError } from './http/oauth-errors.js';

export const app = new Hono<AppContext>();
app.use('*', async (c, next) => {
  if (c.env.DEPLOY_ENV === 'preview' && c.req.path !== '/webhook') {
    const ready =
      previewConfigured(c.env) && (await isCurrentGeneration(c.env, queueGeneration(c.env)));
    if (!ready) {
      return json({ error: 'Preview is unavailable.' }, 503);
    }
  }
  await next();
});

app.onError((error, c) => {
  if (c.req.path.startsWith('/oauth/') || c.req.path.startsWith('/.well-known/')) {
    return formatOAuthError(error);
  }
  if (!(error instanceof HttpError)) {
    console.error('Request failed', { kind: error.name });
  }
  return json(
    {
      error: error instanceof HttpError ? error.message : 'Could not process the request.',
      ...(c.req.path.startsWith('/api/')
        ? { code: error instanceof HttpError ? error.applicationCode : 'REQUEST_FAILED' }
        : {}),
    },
    error instanceof HttpError ? error.status : 500,
    error instanceof HttpError ? error.headers : undefined,
  );
});

app.get('/landing', (c) => arrivalPage(c.req.raw, c.env, optionalWaitUntil(c)));

// Public protocol endpoints use their own bearer or webhook-secret authentication.
app.post('/mcp', rateLimitPolicy('mcpPreAuth'), mcpOAuth, rateLimitPolicy('mcpUser'), async (c) =>
  privateResponse(await mcpRoute(c.req.raw, c.env, c.get('mcpPrincipal'))),
);
app.all('/mcp', rateLimitPolicy('mcpPreAuth'), mcpOAuth, () =>
  privateResponse(new Response(null, { status: 405, headers: { Allow: 'POST' } })),
);
app.post(
  '/shortcuts/message',
  rateLimitPolicy('shortcutPreAuth'),
  shortcutBearer,
  // Burst protection only. Reserve usage after acquiring the account lease.
  rateLimitPolicy('shortcutUser'),
  (c) => postShortcutMessage(c.req.raw, c.env, c.get('shortcutPrincipal'), optionalWaitUntil(c)),
);
app.all('/shortcuts/message', rateLimitPolicy('shortcutPreAuth'), shortcutBearer, () =>
  privateResponse(new Response(null, { status: 405, headers: { Allow: 'POST' } })),
);
app.post('/webhook/discord', async (c) =>
  privateResponse(await discordInteraction(c.req.raw, c.env, optionalWaitUntil(c))),
);
app.all('/webhook/whatsapp', async (c) => privateResponse(await whatsappWebhook(c.req.raw, c.env)));
app.all('/webhook', (c) => telegramWebhook(c.req.raw, c.env));

const resourceMetadataPaths = [
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-protected-resource/*',
];
const authorizationMetadataPaths = [
  '/.well-known/oauth-authorization-server',
  '/.well-known/oauth-authorization-server/*',
  '/.well-known/openid-configuration',
  '/.well-known/openid-configuration/*',
];
for (const path of resourceMetadataPaths) {
  app.get(path, (c) => protectedResourceMetadata(c.req.raw));
  app.all(path, () => json({ error: 'invalid_request' }, 405, { Allow: 'GET' }));
}
for (const path of authorizationMetadataPaths) {
  app.get(path, (c) => authorizationServerMetadata(c.req.raw));
  app.all(path, () => json({ error: 'invalid_request' }, 405, { Allow: 'GET' }));
}

app.use('/oauth/*', optionalSameOrigin);
app.post('/oauth/register', rateLimitPolicy('oauthRegister'), (c) =>
  registerClient(c.req.raw, c.env),
);
app.get('/oauth/authorize', rateLimitPolicy('oauthAuthorize'), (c) =>
  authorizeRequest(c.req.raw, c.env),
);
app.post('/oauth/revoke', rateLimitPolicy('oauthToken'), (c) => revokeToken(c.req.raw, c.env));
app.post('/oauth/token', rateLimitPolicy('oauthToken'), (c) => issueToken(c.req.raw, c.env));
for (const path of ['/oauth/register', '/oauth/authorize', '/oauth/revoke', '/oauth/token']) {
  app.all(path, () =>
    json({ error: 'invalid_request' }, 405, {
      Allow: path === '/oauth/authorize' ? 'GET' : 'POST',
    }),
  );
}

// Every browser API checks Origin before public authentication or account handlers.
app.use('/api/*', apiOrigin);
app.post('/api/visit', rateLimitPolicy('visit'), async (c) => {
  await countVisit(c.env, await readBody(c.req.raw, 1024));
  return privateResponse(new Response(null, { status: 204 }));
});
app.get('/api/auth/email-preview', (c) => readEmailPreview(c.req.raw, c.env));
app.all('/api/auth/email-preview', () => fail('Method not allowed.', 405));
postOnly('/api/auth/register', sendRegistrationOrVerification, rateLimitPolicy('mailSendBurst'));
postOnly('/api/auth/resend', sendRegistrationOrVerification, rateLimitPolicy('mailSendBurst'));
postOnly('/api/auth/forgot-password', sendPasswordReset, rateLimitPolicy('mailSendBurst'));
postOnly('/api/auth/password-init', readPasswordInit, rateLimitPolicy('passwordInit'));
postOnly('/api/auth/login', loginWithEmail, rateLimitPolicy('authLoginBurst'));
postOnly('/api/auth/email/inspect', inspectEmailChallenge, rateLimitPolicy('emailToken'));
postOnly('/api/auth/email/complete', completeEmailChallenge, rateLimitPolicy('emailToken'));
app.get('/api/auth/options', rateLimitPolicy('authStatusPoll'), (c) =>
  readAuthOptions(c.req.raw, c.env),
);
postOnly('/api/auth/telegram/agreement', submitTelegramAgreement, rateLimitPolicy('telegramLogin'));
app.post('/api/auth/whatsapp/request', rateLimitPolicy('telegramLogin'), (c) =>
  createLoginRequest(c.req.raw, c.env, 'whatsapp'),
);
app.get('/api/auth/discord/callback', () => discordCallback());
postOnly('/api/auth/discord/complete', completeDiscord, rateLimitPolicy('telegramLogin'));
app.post('/api/auth/discord/request', rateLimitPolicy('telegramLogin'), (c) =>
  createLoginRequest(c.req.raw, c.env, 'discord'),
);
app.post('/api/auth/request', rateLimitPolicy('telegramLogin'), (c) =>
  createLoginRequest(c.req.raw, c.env),
);
app.get('/api/auth/status', rateLimitPolicy('authStatusPoll'), (c) =>
  readAuthStatus(c.req.raw, c.env),
);
app.post('/api/auth/logout', rateLimitPolicy('browserPreAuth'), (c) =>
  logoutSession(c.req.raw, c.env),
);
app.all('/api/auth/*', () => fail('Route not found.', 404));

// Resolve the account once. Email sessions must verify before accessing account data.
app.use('/api/*', rateLimitPolicy('browserPreAuth'));
const accountCookie = [accountSession, verifiedEmailSession] as const;
function statsPeriod(value: string | undefined) {
  const parsed = periodSchema.safeParse(value ?? '30');
  if (!parsed.success) {
    fail('Invalid report period.');
  }
  return parsed.data;
}
app.get('/api/stats/cloudflare', ...accountCookie, statsSession, async (c) =>
  json(await readCloudflare(c.env, statsPeriod(c.req.query('days')))),
);
app.get('/api/stats', ...accountCookie, statsSession, async (c) =>
  json(await readServiceStats(c.env, statsPeriod(c.req.query('days')))),
);
app.patch('/api/profile', ...accountCookie, rateLimitPolicy('browserWrite'), (c) =>
  profileRoute(c.req.raw, c.env, c.get('user')),
);
app.all('/api/profile', accountSession, (c) => profileRoute(c.req.raw, c.env, c.get('user')));

// Renewal reserves login limits only when checking a password proof.
// The initial challenge and Telegram-only flows have no password attempt.
app.post('/api/account/reauth', ...accountCookie, rateLimitPolicy('browserWrite'), (c) =>
  renewSession(c.req.raw, c.env, c.get('user'), c.get('session')),
);
app.get('/api/account/reauth/status', ...accountCookie, rateLimitPolicy('authStatusPoll'), (c) =>
  readProofStatus(c.req.raw, c.env, c.get('user'), c.get('session')),
);
app.get('/api/oauth/consent', ...accountCookie, (c) =>
  readConsent(c.req.raw, c.env, c.get('user').id),
);
// submitConsent requires recent authentication on approval. Denial remains available.
app.post('/api/oauth/consent', ...accountCookie, rateLimitPolicy('oauthConsent'), (c) =>
  submitConsent(c.req.raw, c.env, c.get('user').id, c.get('session')),
);
app.all('/api/oauth/consent', ...accountCookie, () => fail('Method not allowed.', 405));
app.get('/api/oauth/connections', ...accountCookie, (c) =>
  listConnections(c.req.raw, c.env, c.get('user').id),
);
app.delete('/api/oauth/connections/:id', ...accountCookie, rateLimitPolicy('browserWrite'), (c) =>
  deleteConnection(c.env, c.get('user').id, c.req.param('id')),
);
// The address-specific mail and attachment limits use validated addresses in the
// handlers. For changes, the destination reservation follows old-address approval.
app.post(
  '/api/account/email',
  ...accountCookie,
  rateLimitPolicy('emailAttachBurst'),
  recentAccountSession(),
  (c) => startEmailAttachment(c.req.raw, c.env, c.get('user')),
);
app.delete(
  '/api/account/email',
  ...accountCookie,
  rateLimitPolicy('browserWrite'),
  recentAccountSession(),
  (c) => removeEmail(c.req.raw, c.env, c.get('user'), c.get('session')),
);
app.post(
  '/api/account/email/change',
  ...accountCookie,
  rateLimitPolicy('emailAttachBurst'),
  recentAccountSession(),
  (c) => startEmailChange(c.req.raw, c.env, c.get('user'), c.get('session')),
);
app.post(
  '/api/account/telegram',
  ...accountCookie,
  rateLimitPolicy('telegramLink'),
  recentAccountSession(),
  (c) => startTelegramLink(c.req.raw, c.env, c.get('user'), c.get('session').cookie_hash),
);
app.get('/api/account/telegram/status', ...accountCookie, (c) =>
  readTelegramLinkStatus(c.req.raw, c.env, c.get('user').id),
);
app.delete(
  '/api/account/telegram',
  ...accountCookie,
  rateLimitPolicy('browserWrite'),
  recentAccountSession(),
  (c) => disconnectTelegram(c.req.raw, c.env, c.get('user'), c.get('session')),
);
app.post(
  '/api/account/whatsapp',
  ...accountCookie,
  rateLimitPolicy('telegramLink'),
  async (c, next) => {
    if (!whatsappConfig(c.env)) {
      fail('WhatsApp is not configured.', 503);
    }
    await next();
  },
  recentAccountSession(),
  (c) =>
    startTelegramLink(c.req.raw, c.env, c.get('user'), c.get('session').cookie_hash, 'whatsapp'),
);
app.get('/api/account/whatsapp/status', ...accountCookie, (c) =>
  readTelegramLinkStatus(c.req.raw, c.env, c.get('user').id, 'whatsapp'),
);
app.delete(
  '/api/account/whatsapp',
  ...accountCookie,
  rateLimitPolicy('browserWrite'),
  recentAccountSession(),
  (c) => disconnectTelegram(c.req.raw, c.env, c.get('user'), c.get('session'), 'whatsapp'),
);
app.post(
  '/api/account/discord',
  ...accountCookie,
  rateLimitPolicy('telegramLink'),
  async (c, next) => {
    if (!discordConfig(c.env)) {
      fail('Discord is not configured.', 503);
    }
    await next();
  },
  recentAccountSession(),
  (c) =>
    startTelegramLink(c.req.raw, c.env, c.get('user'), c.get('session').cookie_hash, 'discord'),
);
app.get('/api/account/discord/status', ...accountCookie, (c) =>
  readTelegramLinkStatus(c.req.raw, c.env, c.get('user').id, 'discord'),
);
app.delete(
  '/api/account/discord',
  ...accountCookie,
  rateLimitPolicy('browserWrite'),
  recentAccountSession(),
  (c) => disconnectTelegram(c.req.raw, c.env, c.get('user'), c.get('session'), 'discord'),
);
app.post(
  '/api/account/shortcut',
  ...accountCookie,
  rateLimitPolicy('shortcutTokenManage'),
  recentAccountSession(),
  (c) => rotateShortcutToken(c.env, c.get('user').id),
);
app.delete('/api/account/shortcut', ...accountCookie, rateLimitPolicy('browserWrite'), (c) =>
  deleteShortcutToken(c.env, c.get('user').id),
);
app.delete(
  '/api/account',
  ...accountCookie,
  rateLimitPolicy('browserWrite'),
  recentAccountSession('Sign in again before deleting your account.'),
  (c) => deleteCurrentAccount(c.req.raw, c.env, c.get('user')),
);
const calendarRead: MiddlewareHandler<AppContext> = async (c, next) => {
  await next();
  if (c.req.method === 'GET' && (c.res.status === 200 || c.res.status === 304)) {
    await c.get('calendar').usage.record('read');
  }
};
app.get('/api/calendar', ...accountCookie, calendarRead, (c) =>
  readCalendarOverview(c.req.raw, c.get('calendar')),
);
app.get('/api/rubric', ...accountCookie, (c) => readGuide(c.req.raw, c.get('calendar')));
app.put('/api/rubric', ...accountCookie, rateLimitPolicy('browserWrite'), (c) =>
  saveGuide(c.req.raw, c.get('calendar')),
);
app.get('/api/events', ...accountCookie, calendarRead, (c) =>
  listActivities(c.req.raw, c.get('calendar')),
);
app.post('/api/events', ...accountCookie, rateLimitPolicy('browserWrite'), (c) =>
  createActivity(c.req.raw, c.get('calendar')),
);
app.get('/api/events/:id', ...accountCookie, calendarRead, (c) =>
  readActivity(c.req.param('id'), c.get('calendar')),
);
app.patch('/api/events/:id', ...accountCookie, rateLimitPolicy('browserWrite'), (c) =>
  updateActivity(c.req.raw, c.req.param('id'), c.get('calendar')),
);
app.delete('/api/events/:id', ...accountCookie, rateLimitPolicy('browserWrite'), (c) =>
  deleteActivity(c.req.param('id'), c.req.query('version'), c.get('calendar')),
);

app.all('/api/*', ...accountCookie, () => fail('Route not found.', 404));
app.all('/oauth/*', () => fail('Route not found.', 404));
app.all('/.well-known/*', () => fail('Route not found.', 404));
app.all('*', (c) => {
  const method = c.req.method;
  const rawPathname = new URL(c.req.url).pathname;
  if ((method === 'GET' || method === 'HEAD') && isAppShellRoute(rawPathname)) {
    const shellUrl = new URL('/', c.req.url);
    return arrivalPage(c.req.raw, c.env, optionalWaitUntil(c), new Request(shellUrl, c.req.raw));
  }
  return c.env.ASSETS.fetch(c.req.raw);
});

function postOnly(
  path: string,
  handler: (request: Request, env: Env) => Promise<Response>,
  middleware: MiddlewareHandler<AppContext>,
) {
  app.post(path, middleware, (c) => handler(c.req.raw, c.env));
  app.all(path, () => fail('Method not allowed.', 405));
}
