import type { Env } from './types.js';

export function previewDomain(env: Env) {
  return env.PREVIEW_ALLOWED_EMAIL_DOMAIN?.trim().toLowerCase().replace(/^@/, '');
}

export function previewConfigured(env: Env): boolean {
  const domain = previewDomain(env);
  return (
    !!env.PREVIEW_GENERATION?.trim() &&
    !!domain &&
    /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(domain) &&
    /^[1-9]\d{0,19}$/.test(env.TELEGRAM_ADMIN_USER_ID ?? '')
  );
}

export function allowPreviewEmail(env: Env, email: string): boolean {
  if (env.DEPLOY_ENV !== 'preview') {
    return true;
  }
  const parts = email.trim().toLowerCase().split('@');
  return (
    previewConfigured(env) && parts.length === 2 && !!parts[0] && parts[1] === previewDomain(env)
  );
}

export function allowPreviewTelegram(env: Env, id: string): boolean {
  return (
    env.DEPLOY_ENV !== 'preview' || (previewConfigured(env) && id === env.TELEGRAM_ADMIN_USER_ID)
  );
}

export function queueGeneration(env: Env): string {
  if (env.DEPLOY_ENV !== 'preview') {
    return 'production';
  }
  if (!previewConfigured(env) || !env.PREVIEW_GENERATION) {
    throw Error('Missing preview configuration');
  }
  return env.PREVIEW_GENERATION;
}
