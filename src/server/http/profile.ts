import { z } from 'zod';
import { fail } from '../../shared/errors.js';
import { parse } from '../../shared/schemas.js';
import { timeZoneSchema } from '../../shared/time-zone.js';
import { THEMES } from '../../shared/theme.js';
import { pointTargetSchema } from '../../shared/targets.js';
import { TargetStore } from '../models/targets.js';
import { languages, profileForUser, updateUserPreferences } from '../models/users.js';
import { json, readBody } from './responses.js';
import type { Env, User } from '../core/types.js';

const profileChange = z.strictObject({
  language: z.enum(languages).optional(),
  theme: z.enum(THEMES).optional(),
  timeZone: timeZoneSchema.optional(),
  target: pointTargetSchema.optional(),
});

export async function profileRoute(request: Request, env: Env, user: User) {
  if (request.method === 'GET') {
    return json(await profileForUser(env, user));
  }
  if (request.method !== 'PATCH') {
    fail('Method not allowed.', 405);
  }
  const input = parse(profileChange, await readBody(request));
  if (!input.language && !input.theme && !input.timeZone && !input.target) {
    fail('Choose a language, theme, time zone or point target.');
  }
  const changes = {
    ...(input.language ? { language: input.language } : {}),
    ...(input.theme ? { theme: input.theme } : {}),
    ...(input.timeZone ? { time_zone: input.timeZone } : {}),
  };
  if (Object.keys(changes).length > 0) {
    await updateUserPreferences(env, user.id, changes);
  }
  if (input.target) {
    await new TargetStore(env, user.id).save(input.target);
  }
  return json(await profileForUser(env, { ...user, ...changes }));
}
