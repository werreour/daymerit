import { z } from 'zod';
import { fail } from '../../shared/errors.js';
import { parse } from '../../shared/schemas.js';
import { timeZoneSchema } from '../../shared/time-zone.js';
import { languages, profileForUser, updateUserPreferences } from '../models/users.js';
import { json, readBody } from './responses.js';
import type { Env, User } from '../core/types.js';

const profileChange = z.strictObject({
  language: z.enum(languages).optional(),
  timeZone: timeZoneSchema.optional(),
});

export async function profileRoute(request: Request, env: Env, user: User) {
  if (request.method === 'GET') {
    return json(await profileForUser(env, user));
  }
  if (request.method !== 'PATCH') {
    fail('Method not allowed.', 405);
  }
  const input = parse(profileChange, await readBody(request));
  if (!input.language && !input.timeZone) {
    fail('Choose a language or time zone.');
  }
  const changes = {
    ...(input.language ? { language: input.language } : {}),
    ...(input.timeZone ? { time_zone: input.timeZone } : {}),
  };
  await updateUserPreferences(env, user.id, changes);
  return json(await profileForUser(env, { ...user, ...changes }));
}
