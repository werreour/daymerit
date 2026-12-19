import { eq } from 'drizzle-orm';
import { database } from './orm/client.js';
import { previewRelease } from './orm/schema.js';
import type { Env } from '../core/types.js';
import { queueGeneration } from '../core/preview.js';

export async function isCurrentGeneration(env: Env, generation: string): Promise<boolean> {
  if (generation !== queueGeneration(env)) {
    return false;
  }
  if (env.DEPLOY_ENV !== 'preview') {
    return true;
  }
  const active = await database(env)
    .select({ generation: previewRelease.generation })
    .from(previewRelease)
    .where(eq(previewRelease.id, 1))
    .get();
  return active?.generation === generation;
}
