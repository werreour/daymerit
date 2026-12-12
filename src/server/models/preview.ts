import type { Env } from '../core/types.js';
import { queueGeneration } from '../core/preview.js';

export async function isCurrentGeneration(env: Env, generation: string): Promise<boolean> {
  if (generation !== queueGeneration(env)) {
    return false;
  }
  if (env.DEPLOY_ENV !== 'preview') {
    return true;
  }
  const active = await env.DB.prepare(
    'SELECT generation FROM preview_release WHERE id=1',
  ).first<string>('generation');
  return active === generation;
}
